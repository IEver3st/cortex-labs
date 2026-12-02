import test from "node:test";
import assert from "node:assert/strict";
import {
  addCanvasItem,
  buildDecalKit,
  canvasModelBlockReason,
  CANVAS_SCHEMA,
  CANVAS_VERSION,
  createCanvasDoc,
  itemLabel,
  KIT_SCHEMA,
  normalizeBackdrop,
  normalizeCanvasDoc,
  normalizeCanvasItem,
  parseCanvasDoc,
  parseDecalKit,
  planCanvasSlotWrite,
  requiredCanvasVersion,
  resolveFillTarget,
  serializeCanvasDoc,
  updateCanvasItem,
} from "./livery-canvas.js";
import {
  boxCorners,
  boxHandles,
  clampSkew,
  handleCursor,
  hitBox,
  itemBox,
  itemMatrix,
  MAX_SKEW_RAD,
  resizeFromHandle,
  toLocal,
  toSheet,
} from "./livery-canvas-transform.js";
import {
  buildCanvasIslands,
  buildFillMaskBuffer,
  islandBoundarySegments,
  islandPlacementIssue,
  islandsAtSheetPoint,
} from "./livery-canvas-geometry.js";

function approx(actual, expected, eps = 1e-6, label = "") {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label ? `${label}: ` : ""}expected ${actual} to be within ${eps} of ${expected}`,
  );
}

/* ─── Transform math ─── */

test("toSheet / toLocal round-trip and match itemMatrix across rotation, skew, flipX, and flipY", () => {
  const configs = [
    { cx: 512, cy: 256, w: 200, h: 100, rotation: 0, flipX: false, flipY: false, skew: 0 },
    { cx: 300, cy: 400, w: 180, h: 90, rotation: 0.7, flipX: false, flipY: false, skew: 0.5 },
    { cx: 640, cy: 480, w: 240, h: 120, rotation: -1.2, flipX: true, flipY: false, skew: -0.6 },
    { cx: 120, cy: 880, w: 150, h: 300, rotation: 2.3, flipX: false, flipY: true, skew: 0.45 },
    { cx: 900, cy: 700, w: 220, h: 80, rotation: -2.8, flipX: true, flipY: true, skew: MAX_SKEW_RAD },
  ];
  const samples = [
    { x: 0, y: 0 },
    { x: 45, y: -30 },
    { x: -72, y: 18 },
    { x: 100, y: 50 },
  ];
  for (const box of configs) {
    const m = itemMatrix(box);
    for (const local of samples) {
      const sheet = toSheet(local, box);
      approx(sheet.x, m.a * local.x + m.c * local.y + m.e, 1e-9, "matrix x");
      approx(sheet.y, m.b * local.x + m.d * local.y + m.f, 1e-9, "matrix y");
      const back = toLocal(sheet, box);
      approx(back.x, local.x, 1e-9, "round-trip x");
      approx(back.y, local.y, 1e-9, "round-trip y");
    }
  }
});

test("hitBox accurately tests skewed, rotated, and flipped parallelograms", () => {
  const box = {
    cx: 500,
    cy: 500,
    w: 200,
    h: 100,
    rotation: Math.PI / 6,
    flipX: false,
    flipY: true,
    skew: Math.PI / 4, // tan = 1
  };
  assert.equal(hitBox(box, { x: 500, y: 500 }), true);
  // Point near skewed corner inside local bounds (-95, -45)
  assert.equal(hitBox(box, toSheet({ x: -95, y: -45 }, box)), true);
  // Point just outside local width (+105, 0)
  assert.equal(hitBox(box, toSheet({ x: 105, y: 0 }, box)), false);
  // Point outside the slanted side even though it would sit inside an unskewed box
  const unskewedBox = { ...box, skew: 0 };
  const outsideCorner = toSheet({ x: 95, y: -45 }, unskewedBox);
  assert.equal(hitBox(box, outsideCorner), false);
});

test("toggling flipX with unchanged skew mirrors the skewed silhouette horizontally", () => {
  const base = { cx: 500, cy: 500, w: 200, h: 100, rotation: 0, flipX: false, flipY: false, skew: Math.PI / 6 };
  const mirrored = { ...base, flipX: true };
  const c0 = boxCorners(base);
  const c1 = boxCorners(mirrored);
  // Every corner of mirrored is the exact horizontal reflection of a corner of base across cx=500.
  for (let i = 0; i < 4; i += 1) {
    approx(c1[i].x, 2 * base.cx - c0[i].x, 1e-9, `mirror x[${i}]`);
    approx(c1[i].y, c0[i].y, 1e-9, `mirror y[${i}]`);
  }
});

test("boxHandles hides edge handles while locked and exposes 4 corners + 4 edges when unlocked", () => {
  const box = { cx: 500, cy: 500, w: 200, h: 100, rotation: 0, flipX: false, flipY: false, skew: 0 };
  const locked = boxHandles(box, { lockAspect: true, rotateGap: 26 });
  assert.equal(locked.corners.length, 4);
  assert.equal(locked.edges.length, 0);
  approx(locked.rotate.x, 500, 1e-9);
  approx(locked.rotate.y, 450 - 26, 1e-9);

  const unlocked = boxHandles(box, { lockAspect: false, rotateGap: 26 });
  assert.equal(unlocked.corners.length, 4);
  assert.equal(unlocked.edges.length, 4);

  // When flipY is true, visual top edge is at local +h/2 (sheet y = 450), rotate still points up.
  const flipped = boxHandles({ ...box, flipY: true }, { lockAspect: false, rotateGap: 26 });
  approx(flipped.topMid.y, 450, 1e-9);
  approx(flipped.rotate.y, 450 - 26, 1e-9);
  assert.equal(handleCursor("e", box), "ew-resize");
  assert.equal(handleCursor("n", box), "ns-resize");
});

test("resizeFromHandle keeps opposite edge/corner pinned under rotation, flips, and skew", () => {
  const start = {
    cx: 400,
    cy: 300,
    w: 200,
    h: 100,
    rotation: 0.4,
    flipX: true,
    flipY: false,
    skew: 0.35,
  };

  // 1. Edge drag ("e") stretches width only, keeping "w" edge pinned in sheet space.
  const westBefore = toSheet({ x: -start.w / 2, y: 0 }, start);
  const pointerE = toSheet({ x: start.w / 2 + 60, y: 25 }, start);
  const resE = resizeFromHandle(start, "e", pointerE, { proportional: false });
  approx(resE.w, 260, 1e-6, "edge width");
  approx(resE.h, 100, 1e-6, "edge height unchanged");
  const westAfter = toSheet({ x: -resE.w / 2, y: 0 }, { ...start, ...resE });
  approx(westAfter.x, westBefore.x, 1e-6, "west anchor x pinned");
  approx(westAfter.y, westBefore.y, 1e-6, "west anchor y pinned");

  // 2. Corner drag ("se", proportional) keeps "nw" corner pinned and preserves aspect ratio.
  const nwBefore = toSheet({ x: -start.w / 2, y: -start.h / 2 }, start);
  const pointerSE = toSheet({ x: start.w / 2 + 100, y: start.h / 2 + 50 }, start);
  const resSE = resizeFromHandle(start, "se", pointerSE, { proportional: true });
  approx(resSE.w / resSE.h, start.w / start.h, 1e-6, "aspect preserved");
  approx(resSE.w, 300, 1e-6, "proportional width");
  const nwAfter = toSheet({ x: -resSE.w / 2, y: -resSE.h / 2 }, { ...start, ...resSE });
  approx(nwAfter.x, nwBefore.x, 1e-6, "nw anchor x pinned");
  approx(nwAfter.y, nwBefore.y, 1e-6, "nw anchor y pinned");

  // 3. Corner drag ("nw", non-proportional, fromCenter) pins centre and stretches independently.
  const pointerCenter = toSheet({ x: -140, y: -30 }, start);
  const resCenter = resizeFromHandle(start, "nw", pointerCenter, { proportional: false, fromCenter: true });
  approx(resCenter.cx, start.cx, 1e-9);
  approx(resCenter.cy, start.cy, 1e-9);
  approx(resCenter.w, 280, 1e-6);
  approx(resCenter.h, 60, 1e-6);

  // 4. Dragging past centre clamps cleanly to minSize without inverting or jumping.
  const pastCenter = toSheet({ x: 80, y: 80 }, start);
  const resMin = resizeFromHandle(start, "nw", pastCenter, { proportional: false, fromCenter: true, minSize: 12 });
  approx(resMin.cx, start.cx, 1e-9);
  approx(resMin.cy, start.cy, 1e-9);
  approx(resMin.w, 12, 1e-6);
  approx(resMin.h, 12, 1e-6);

  const resMinProp = resizeFromHandle(start, "se", toSheet({ x: -100, y: -100 }, start), { proportional: true, fromCenter: true, minSize: 10 });
  assert.ok(resMinProp.w >= 10 && resMinProp.h >= 10);
  approx(resMinProp.w / resMinProp.h, start.w / start.h, 1e-6);

  assert.equal(clampSkew(10), MAX_SKEW_RAD);
  assert.equal(clampSkew(-10), -MAX_SKEW_RAD);
  assert.equal(resizeFromHandle(start, "unknown", { x: 0, y: 0 }), null);
});

/* ─── Geometry: Fill mask bleed subtraction & UV boundary edges ─── */

function makeQuadMesh(key, quads) {
  const positions = [];
  const uvs = [];
  const index = [];
  let v = 0;
  for (const q of quads) {
    const { u0, v0, u1, v1, x = 0, z = 0 } = q;
    positions.push(
      x, 0, z,
      x + 1, 0, z,
      x + 1, 1, z,
      x, 1, z,
    );
    uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    index.push(v, v + 1, v + 2, v, v + 2, v + 3);
    v += 4;
  }
  return {
    key,
    positions: new Float32Array(positions),
    uvs: new Float32Array(uvs),
    index: new Uint32Array(index),
    originTop: true,
  };
}

test("buildFillMaskBuffer subtracts bleed from islands 3px apart while keeping overlapping twins intact", () => {
  const sheetSide = 100;
  // Island 0: x in [10, 30], y in [20, 60]
  // Island 1: x in [33, 53], y in [20, 60] (only 3px away, inside 5px bleed!)
  const model = buildCanvasIslands(makeQuadMesh("body", [
    { u0: 0.10, v0: 0.20, u1: 0.30, v1: 0.60, x: 0 },
    { u0: 0.33, v0: 0.20, u1: 0.53, v1: 0.60, x: 5 },
  ]));
  assert.equal(model.islands.length, 2);
  const built = buildFillMaskBuffer([model], "body", 0, sheetSide, sheetSide, { bleed: 5, pad: 8 });
  assert.ok(built);

  const at = (sx, sy) => {
    const lx = sx - built.x;
    const ly = sy - built.y;
    if (lx < 0 || ly < 0 || lx >= built.width || ly >= built.height) return 0;
    return built.mask[ly * built.width + lx];
  };
  // Inside island 0 core -> filled.
  assert.equal(at(20, 40), 1);
  // In the 3px gutter between island 0 and island 1 -> bleed fills gutter.
  assert.equal(at(31, 40), 1);
  // Inside island 1 (3px away from island 0, would be hit by naive 5px dilation!) -> ZERO bleed!
  assert.equal(at(34, 40), 0);
  assert.equal(at(35, 40), 0);

  // Overlapping twin islands on identical UVs: island 0 core MUST remain 100% solid.
  const twinModelA = buildCanvasIslands(makeQuadMesh("left", [{ u0: 0.1, v0: 0.2, u1: 0.4, v1: 0.5, x: -1 }]));
  const twinModelB = buildCanvasIslands(makeQuadMesh("right", [{ u0: 0.1, v0: 0.2, u1: 0.4, v1: 0.5, x: 1 }]));
  const twinMask = buildFillMaskBuffer([twinModelA, twinModelB], "left", 0, sheetSide, sheetSide, { bleed: 5, pad: 8 });
  assert.ok(twinMask);
  const centerIdx = (35 - twinMask.y) * twinMask.width + (25 - twinMask.x);
  assert.equal(twinMask.mask[centerIdx], 1);
});

test("islandBoundarySegments returns only outer perimeter edges and excludes shared interior diagonals", () => {
  const model = buildCanvasIslands(makeQuadMesh("panel", [{ u0: 0.2, v0: 0.3, u1: 0.6, v1: 0.8 }]));
  const edges = islandBoundarySegments(model, 0);
  // A quad of 2 triangles has 5 unique edges: 4 boundary + 1 shared diagonal -> exactly 4 segments (16 floats).
  assert.equal(edges.length, 16);
  // Confirm no segment spans the diagonal (0.2, 0.3) <-> (0.6, 0.8).
  for (let i = 0; i < edges.length; i += 4) {
    const dx = Math.abs(edges[i + 2] - edges[i]);
    const dy = Math.abs(edges[i + 3] - edges[i + 1]);
    assert.ok(dx < 1e-5 || dy < 1e-5, "Only axis-aligned perimeter edges should remain");
  }
});

test("islandPlacementIssue handles fill items cleanly", () => {
  assert.equal(islandPlacementIssue({ shared: false, mirrored: true, mixed: false }, "fill").level, "");
  assert.equal(islandPlacementIssue({ shared: false, mirrored: false, mixed: true }, "fill").level, "");
  const shared = islandPlacementIssue({ shared: true, mirrored: false, mixed: false }, "fill");
  assert.equal(shared.level, "warn");
  assert.match(shared.text, /colours both sides/i);
});

/* ─── Schema v1/v2 compatibility, Backdrop, Fill, Sync, Write Gating & Kits ─── */

test("v1 canvas docs normalize cleanly and serialize back as v1 when no v2 features are used", () => {
  const v1Json = JSON.stringify({
    schema: CANVAS_SCHEMA,
    version: 1,
    model: "C:\\vehicles\\police.yft",
    sheet: { width: 2048, height: 2048 },
    items: [
      {
        id: "i1",
        kind: "text",
        name: "Callsign",
        source: { text: "POLICE", font: { id: "barlow-800i" }, color: "#ffffff", letterSpacing: 0 },
        island: { mesh: "0:chassis", index: 0 },
        anchor: null,
        uvTransform: { u: 0.5, v: 0.5, width: 0.3, height: 0.1, rotation: 0, flipX: false },
        opacity: 1,
        blend: "normal",
        clip: true,
        locked: false,
        hidden: false,
        symmetry: null,
      },
    ],
    written: [],
  });

  const { doc, dropped } = parseCanvasDoc(v1Json);
  assert.deepEqual(dropped, []);
  assert.deepEqual(doc.backdrop, { mode: "livery", color: "#ffffff" });
  assert.equal(doc.items[0].uvTransform.flipY, false);
  assert.equal(doc.items[0].uvTransform.skew, 0);
  assert.equal(doc.items[0].uvTransform.lockAspect, true);
  assert.equal(requiredCanvasVersion(doc), 1);

  const reserialized = JSON.parse(serializeCanvasDoc(doc));
  assert.equal(reserialized.version, 1);
  assert.equal("backdrop" in reserialized, false);
  assert.equal("skew" in reserialized.items[0].uvTransform, false);
});

test("v2 features bump serialized version to 2 and future versions throw an update error", () => {
  const baseDoc = createCanvasDoc({ sheet: { width: 2048, height: 2048 }, backdrop: { mode: "clear" } });
  assert.equal(requiredCanvasVersion(baseDoc), 2);
  const parsedClear = parseCanvasDoc(serializeCanvasDoc(baseDoc)).doc;
  assert.equal(parsedClear.backdrop.mode, "clear");

  // Fill item requires an island and forces clip: true.
  assert.equal(normalizeCanvasItem({ id: "f0", kind: "fill", source: { color: "#ff0000" }, island: null }, "f0"), null);
  const filled = addCanvasItem(
    createCanvasDoc({ backdrop: { mode: "livery" } }),
    { id: "f1", kind: "fill", source: { color: "#123456" }, island: { mesh: "0:body", index: 2 }, clip: false },
  );
  assert.equal(filled.items[0].clip, true);
  assert.equal(itemLabel(filled.items[0]), "Part fill");
  assert.equal(requiredCanvasVersion(filled), 2);
  assert.equal(JSON.parse(serializeCanvasDoc(filled)).version, 2);

  // Skew, flipY, or lockAspect: false also require v2.
  const skewed = addCanvasItem(
    createCanvasDoc({ backdrop: { mode: "livery" } }),
    { id: "s1", kind: "shape", source: { shape: "band", color: "#fff" }, uvTransform: { u: 0.5, v: 0.5, width: 0.2, height: 0.1, rotation: 0, flipX: false, skew: 0.25 } },
  );
  assert.equal(requiredCanvasVersion(skewed), 2);

  // Newer version rejects cleanly.
  assert.throws(
    () => parseCanvasDoc({ schema: CANVAS_SCHEMA, version: CANVAS_VERSION + 1, items: [] }),
    /newer Cortex Studio/i,
  );
});

test("syncCounterparts syncs look + skew/flipY/lockAspect to linked twins without clobbering placement", () => {
  let doc = createCanvasDoc();
  doc = addCanvasItem(doc, {
    id: "orig",
    kind: "shape",
    source: { shape: "band", color: "#ffffff", params: { slant: 0 } },
    uvTransform: { u: 0.2, v: 0.3, width: 0.2, height: 0.1, rotation: 0, flipX: false, flipY: false, skew: 0, lockAspect: true },
  });
  doc = addCanvasItem(doc, {
    id: "twin",
    kind: "shape",
    source: { shape: "band", color: "#ffffff", params: { slant: 0 } },
    uvTransform: { u: 0.8, v: 0.3, width: 0.2, height: 0.1, rotation: Math.PI, flipX: true, flipY: false, skew: 0, lockAspect: true },
    symmetry: { of: "orig", mode: "mirrored" },
  });

  doc = updateCanvasItem(doc, "orig", (item) => ({
    ...item,
    opacity: 0.65,
    source: { ...item.source, color: "#cc2222" },
    uvTransform: { ...item.uvTransform, skew: 0.3, flipY: true, lockAspect: false },
  }));

  const twin = doc.items.find((item) => item.id === "twin");
  assert.equal(twin.opacity, 0.65);
  assert.equal(twin.source.color, "#cc2222");
  approx(twin.uvTransform.skew, 0.3, 1e-9);
  assert.equal(twin.uvTransform.flipY, true);
  assert.equal(twin.uvTransform.lockAspect, false);
  // Twin's own placement & flipX remain intact.
  approx(twin.uvTransform.u, 0.8, 1e-9);
  assert.equal(twin.uvTransform.flipX, true);
});

test("planCanvasSlotWrite allows clear/color backdrops without an owned base while enforcing replace-only", () => {
  const dictionaries = [
    {
      name: "police.ytd",
      path: "C:\\vehicles\\police.ytd",
      textures: [{ name: "police_sign_1", width: 2048, height: 2048, path: "C:\\cache\\police_sign_1.dds" }],
    },
  ];
  const unownedBase = { kind: "none", owned: false, label: "", reason: "No base" };

  // Livery mode with unowned base -> blocked.
  const liveryBlocked = planCanvasSlotWrite({
    modelPath: "C:\\vehicles\\police.yft",
    dictionaries,
    number: 1,
    sheet: { width: 2048, height: 2048 },
    base: unownedBase,
    backdrop: { mode: "livery" },
  });
  assert.ok(liveryBlocked.blocked);

  // Clear mode with NO base -> allowed!
  const clearPlan = planCanvasSlotWrite({
    modelPath: "C:\\vehicles\\police.yft",
    dictionaries,
    number: 1,
    sheet: { width: 2048, height: 2048 },
    base: unownedBase,
    backdrop: { mode: "clear" },
  });
  assert.equal(clearPlan.blocked, null);
  assert.ok(clearPlan.plan);

  // Color mode with shared/unowned base -> allowed for existing slot 1, STILL blocked for non-existent slot 2!
  const colorSlot2 = planCanvasSlotWrite({
    modelPath: "C:\\vehicles\\police.yft",
    dictionaries,
    number: 2,
    sheet: { width: 2048, height: 2048 },
    base: unownedBase,
    backdrop: { mode: "color", color: "#112233" },
  });
  assert.match(colorSlot2.blocked, /only replaces a livery/i);
});

test("decal kits round-trip fill items and v2 transforms with minimum version", () => {
  let doc = createCanvasDoc({ sheet: { width: 2048, height: 2048 } });
  doc = addCanvasItem(doc, {
    id: "fill1",
    kind: "fill",
    name: "Door red",
    source: { color: "#b91c1c" },
    island: { mesh: "0:body", index: 1 },
  });
  doc = addCanvasItem(doc, {
    id: "shape1",
    kind: "shape",
    source: { shape: "stripe", color: "#ffffff", params: { count: 2, gap: 0.5, slant: 0 } },
    uvTransform: { u: 0.5, v: 0.5, width: 0.4, height: 0.1, rotation: 0, flipX: false, flipY: true, skew: 0.2, lockAspect: false },
  });

  const kit = buildDecalKit(doc, ["fill1", "shape1"], "Patrol kit");
  assert.equal(kit.schema, KIT_SCHEMA);
  assert.equal(kit.version, 2);

  const parsed = parseDecalKit(JSON.stringify(kit));
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].kind, "fill");
  assert.equal(parsed.items[0].source.color, "#b91c1c");
  assert.equal(parsed.items[1].flipY, true);
  approx(parsed.items[1].skew, 0.2, 1e-9);
  assert.equal(parsed.items[1].lockAspect, false);

  // Plain v1 kit writes version 1.
  const v1Doc = addCanvasItem(createCanvasDoc(), {
    id: "plain",
    kind: "shape",
    source: { shape: "band", color: "#ffffff" },
  });
  const v1Kit = buildDecalKit(v1Doc, ["plain"], "Plain");
  assert.equal(v1Kit.version, 1);

  assert.equal(normalizeBackdrop(null).mode, "livery");
  assert.equal(normalizeBackdrop({ mode: "bogus", color: "bad" }).color, "#ffffff");
  assert.equal(normalizeCanvasDoc({ schema: CANVAS_SCHEMA, version: 1, items: [] }).doc.backdrop.mode, "livery");
  assert.equal(itemBox(doc.items[1], { width: 2048, height: 2048 }).flipY, true);
});

test("canvasModelBlockReason blocks export when fills exist and model parts are missing or mismatched", () => {
  const fillItem = normalizeCanvasItem({ id: "f1", kind: "fill", source: { color: "#112233" }, island: { mesh: "0:body", index: 0 } }, "f1");
  const shapeItem = normalizeCanvasItem({ id: "s1", kind: "shape", source: { shape: "band", color: "#fff" }, island: { mesh: "0:body", index: 0 } }, "s1");

  // Non-fill items still export when model parts aren't readable (just unclipped).
  assert.equal(canvasModelBlockReason([shapeItem], "none"), "");
  assert.equal(canvasModelBlockReason([shapeItem], "error"), "");
  assert.match(canvasModelBlockReason([shapeItem], "loading"), /Wait for Cortex/i);

  // Fill items MUST block when model parts are unavailable or mismatched.
  assert.match(canvasModelBlockReason([fillItem], "none"), /part fills/i);
  assert.match(canvasModelBlockReason([fillItem], "error"), /part fills/i);
  assert.match(canvasModelBlockReason([fillItem], "idle", { modelReady: true }), /Wait for Cortex/i);
  assert.match(canvasModelBlockReason([fillItem], "loading"), /Wait for Cortex/i);
  assert.match(
    canvasModelBlockReason([fillItem], "ready", { hasIsland: () => null }),
    /another vehicle/i,
  );
  assert.equal(
    canvasModelBlockReason([fillItem], "ready", { hasIsland: (m, i) => (m === "0:body" && i === 0 ? { index: 0 } : null) }),
    "",
  );
});

test("resolveFillTarget recolours linked twins via original, matches overlapping UV twins, and inserts below decals", () => {
  let doc = createCanvasDoc();
  doc = addCanvasItem(doc, { id: "decal1", kind: "shape", source: { shape: "band", color: "#ffffff" } });

  // Inserting a new fill places it at index 0 (under decal1).
  const firstInsert = resolveFillTarget(doc.items, [{ mesh: "0:body", index: 0 }]);
  assert.deepEqual(firstInsert, { action: "insert", index: 0 });
  doc = addCanvasItem(doc, {
    id: "fillL",
    kind: "fill",
    source: { color: "#aa0000" },
    island: { mesh: "0:body", index: 0 },
  }, { index: firstInsert.index });
  assert.deepEqual(doc.items.map((e) => e.id), ["fillL", "decal1"]);

  // Adding a linked twin fill right after fillL stays below decal1.
  doc = addCanvasItem(doc, {
    id: "fillR",
    kind: "fill",
    source: { color: "#aa0000" },
    island: { mesh: "0:body", index: 1 },
    symmetry: { of: "fillL", mode: "readable" },
  }, { index: 1 });
  assert.deepEqual(doc.items.map((e) => e.id), ["fillL", "fillR", "decal1"]);

  // Clicking the linked twin routes recolour through fillL so the link stays intact and no duplicate stacks.
  const twinClick = resolveFillTarget(doc.items, [{ mesh: "0:body", index: 1 }]);
  assert.deepEqual(twinClick, { action: "recolor", id: "fillL", selectId: "fillR" });

  // Locking fillL makes clicking either fillL or fillR refuse instead of silently stacking over a locked fill.
  const lockedDoc = updateCanvasItem(doc, "fillL", { locked: true });
  const lockedDirect = resolveFillTarget(lockedDoc.items, [{ mesh: "0:body", index: 0 }]);
  assert.equal(lockedDirect.action, "refuse");
  assert.match(lockedDirect.reason, /Unlock/i);
  const lockedClick = resolveFillTarget(lockedDoc.items, [{ mesh: "0:body", index: 1 }]);
  assert.equal(lockedClick.action, "refuse");
  assert.match(lockedClick.reason, /Unlock/i);

  // Overlapping UV twins: islandsAtSheetPoint returns both meshes, and resolveFillTarget finds fillL without stacking!
  const twinA = buildCanvasIslands(makeQuadMesh("0:body", [{ u0: 0.1, v0: 0.1, u1: 0.4, v1: 0.4, x: -1 }]));
  const twinB = buildCanvasIslands(makeQuadMesh("1:mirror", [{ u0: 0.1, v0: 0.1, u1: 0.4, v1: 0.4, x: 1 }]));
  const hits = islandsAtSheetPoint([twinA, twinB], 25, 25, 100, 100);
  assert.equal(hits.length, 2);
  const overlapClick = resolveFillTarget(doc.items, hits.map((h) => ({ mesh: h.mesh, index: h.island })));
  assert.deepEqual(overlapClick, { action: "recolor", id: "fillL", selectId: "fillL" });

  // Duplicating a fill at origIndex + 1 stays below decals instead of jumping to top of stack.
  const dup = addCanvasItem(doc, {
    id: "fillL_dup",
    kind: "fill",
    source: { color: "#aa0000" },
    island: { mesh: "0:body", index: 0 },
  }, { index: 1 });
  assert.deepEqual(dup.items.map((e) => e.id), ["fillL", "fillL_dup", "fillR", "decal1"]);
});
