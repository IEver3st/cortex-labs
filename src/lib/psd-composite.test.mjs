import test from "node:test";
import assert from "node:assert/strict";
import { deflate } from "pako";
import { initializeCanvas, readPsd, writePsdUint8Array } from "ag-psd";
import {
  compositePsdLayersToImageData,
  decodePsdImage,
  hasRealMergedComposite,
  inspectPsdHeader,
  psdTreeNeedsPatterns,
  shouldStripCompositeAlpha,
} from "./psd-composite.js";
import { extractPsdPatterns, resolvePsdPattern } from "./psd-patterns.js";
import { psdColorToRgb } from "./psd-effects.js";

initializeCanvas(
  (width, height) => ({ width, height }),
  (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
);

function solidRgba(width, height, r, g, b, a = 255) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return { width, height, data };
}

function forcePositiveLayerCount(bytes) {
  const copy = bytes.slice();
  const dv = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
  let off = 26;
  off += 4 + dv.getUint32(off, false); // Color Mode Data
  off += 4 + dv.getUint32(off, false); // Image Resources
  off += 4; // Layer and Mask Info length
  off += 4; // Layer Info length
  const layerCount = dv.getInt16(off, false);
  if (layerCount < 0) dv.setInt16(off, -layerCount, false);
  return copy;
}

/* ─── Synthetic PSD binary `Patt`/`Pat2`/`Pat3` builder ─── */

function concatBytes(chunks) {
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function u16be(v) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, v, false);
  return b;
}

function u32be(v) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v, false);
  return b;
}

function i32be(v) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, v, false);
  return b;
}

function asciiBytes(s) {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) b[i] = s.charCodeAt(i);
  return b;
}

function utf16beWithLen(s) {
  const withNul = s + "\0";
  const b = new Uint8Array(4 + withNul.length * 2);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, withNul.length, false);
  for (let i = 0; i < withNul.length; i += 1) {
    dv.setUint16(4 + i * 2, withNul.charCodeAt(i), false);
  }
  return b;
}

function encodePackBitsRow(row) {
  // Simple literal-run PackBits encoder for test fixtures.
  const out = [];
  let i = 0;
  while (i < row.length) {
    const chunk = Math.min(128, row.length - i);
    out.push(chunk - 1);
    for (let j = 0; j < chunk; j += 1) out.push(row[i + j]);
    i += chunk;
  }
  return new Uint8Array(out);
}

function encodeChannelPlane(plane, width, height, compression = 0) {
  if (compression === 0) return plane;
  if (compression === 1) {
    const rows = [];
    const lens = new Uint8Array(height * 2);
    const ldv = new DataView(lens.buffer);
    for (let y = 0; y < height; y += 1) {
      const enc = encodePackBitsRow(plane.subarray(y * width, (y + 1) * width));
      ldv.setUint16(y * 2, enc.byteLength, false);
      rows.push(enc);
    }
    return concatBytes([lens, ...rows]);
  }
  if (compression === 2) {
    return deflate(plane);
  }
  if (compression === 3) {
    const predicted = new Uint8Array(plane.length);
    for (let y = 0; y < height; y += 1) {
      const base = y * width;
      predicted[base] = plane[base];
      for (let x = 1; x < width; x += 1) {
        predicted[base + x] = (plane[base + x] - plane[base + x - 1]) & 0xff;
      }
    }
    return deflate(predicted);
  }
  throw new Error(`Unexpected test compression: ${compression}`);
}

function buildPatternRecord({
  id,
  name,
  width,
  height,
  rgba = null,
  colorMode = 3,
  compression = 0,
  channelsCount = 24,
  includeAlpha = false,
  palette = null,
  transparentIndex = 256,
}) {
  const chunks = [
    u32be(1), // version
    u32be(colorMode),
    u16be(height),
    u16be(width),
    utf16beWithLen(name),
    new Uint8Array([id.length]),
    asciiBytes(id),
  ];

  if (colorMode === 2) {
    const pal = palette || new Uint8Array(768);
    chunks.push(pal, u16be(256), u16be(transparentIndex & 0xffff));
  }

  const totalSlots = channelsCount + 2;
  const slotPlanes = new Map();
  if (colorMode === 3) {
    const r = new Uint8Array(width * height);
    const g = new Uint8Array(width * height);
    const b = new Uint8Array(width * height);
    const a = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i += 1) {
      r[i] = rgba[i * 4];
      g[i] = rgba[i * 4 + 1];
      b[i] = rgba[i * 4 + 2];
      a[i] = rgba[i * 4 + 3];
    }
    slotPlanes.set(0, r);
    slotPlanes.set(1, g);
    slotPlanes.set(2, b);
    if (includeAlpha) slotPlanes.set(channelsCount + 1, a);
  } else if (colorMode === 1) {
    const k = new Uint8Array(width * height);
    const a = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i += 1) {
      k[i] = rgba[i * 4];
      a[i] = rgba[i * 4 + 3];
    }
    slotPlanes.set(0, k);
    if (includeAlpha) slotPlanes.set(channelsCount + 1, a);
  } else if (colorMode === 2) {
    slotPlanes.set(0, rgba); // caller passes index plane directly
  }

  const vmalBody = [i32be(0), i32be(0), i32be(height), i32be(width), u32be(channelsCount)];
  for (let slot = 0; slot < totalSlots; slot += 1) {
    const plane = slotPlanes.get(slot);
    if (!plane) {
      vmalBody.push(u32be(0));
      continue;
    }
    const encoded = encodeChannelPlane(plane, width, height, compression);
    const arrBody = concatBytes([
      u32be(8), // pixelDepth
      i32be(0),
      i32be(0),
      i32be(height),
      i32be(width),
      u16be(8), // pixelDepth2
      new Uint8Array([compression]),
      encoded,
    ]);
    vmalBody.push(u32be(1), u32be(arrBody.byteLength), arrBody);
  }
  const vmalBytes = concatBytes(vmalBody);
  chunks.push(u32be(3), u32be(vmalBytes.byteLength), vmalBytes);

  const rec = concatBytes(chunks);
  const pad = (4 - (rec.byteLength % 4)) % 4;
  return concatBytes([u32be(rec.byteLength), rec, new Uint8Array(pad)]);
}

/** Splices a global Additional Layer Info block (e.g. `Patt`) at the end of a PSD's LMI section. */
function injectGlobalAdditionalBlock(psdBytes, key, payload, { sig = "8BIM", use64 = false } = {}) {
  const dv = new DataView(psdBytes.buffer, psdBytes.byteOffset, psdBytes.byteLength);
  const isPsb = dv.getUint16(4, false) === 2;
  const sizeBytes = isPsb ? 8 : 4;
  let off = 26;
  off += 4 + dv.getUint32(off, false); // Color Mode Data
  off += 4 + dv.getUint32(off, false); // Image Resources
  const lmiLenOffset = off;
  const lmiLen = isPsb
    ? dv.getUint32(off, false) * 2 ** 32 + dv.getUint32(off + 4, false)
    : dv.getUint32(off, false);
  const lmiEnd = off + sizeBytes + lmiLen;

  const padLen = payload.byteLength & 1;
  const lenHeader = use64
    ? concatBytes([u32be(0), u32be(payload.byteLength)])
    : u32be(payload.byteLength);
  const block = concatBytes([asciiBytes(sig), asciiBytes(key), lenHeader, payload, new Uint8Array(padLen)]);

  const before = psdBytes.subarray(0, lmiEnd);
  const after = psdBytes.subarray(lmiEnd);
  const combined = concatBytes([before, block, after]);
  const outDv = new DataView(combined.buffer, combined.byteOffset, combined.byteLength);
  const newLmiLen = lmiLen + block.byteLength;
  if (isPsb) {
    outDv.setUint32(lmiLenOffset, Math.floor(newLmiLen / 2 ** 32), false);
    outDv.setUint32(lmiLenOffset + 4, newLmiLen >>> 0, false);
  } else {
    outDv.setUint32(lmiLenOffset, newLmiLen, false);
  }
  return combined;
}

/* ─── Existing regression tests ─── */

test("decodes actual layers instead of white placeholder when Maximize Compatibility is off", () => {
  const w = 4;
  const h = 4;
  const bytes = writePsdUint8Array({
    width: w,
    height: h,
    imageData: solidRgba(w, h, 255, 255, 255, 255),
    imageResources: {
      versionInfo: {
        hasRealMergedData: false,
        writerName: "Adobe Photoshop",
        readerName: "Adobe Photoshop",
        fileVersion: 1,
      },
    },
    children: [
      { name: "Base", top: 0, left: 0, bottom: h, right: w, imageData: solidRgba(w, h, 180, 20, 20, 255) },
      { name: "Hidden", hidden: true, top: 0, left: 0, bottom: h, right: w, imageData: solidRgba(w, h, 0, 255, 0, 255) },
      { name: "Stripe", top: 0, left: 2, bottom: h, right: w, imageData: solidRgba(2, h, 240, 200, 30, 255) },
    ],
  });

  // Single-pass check: inspectPsdHeader detects hasRealMergedData === false upfront.
  const header = inspectPsdHeader(bytes);
  assert.equal(header.hasRealMergedData, false);

  let readCalls = 0;
  const decoded = decodePsdImage(bytes, (b, opts) => {
    readCalls += 1;
    return readPsd(b, opts);
  });
  assert.equal(readCalls, 1, "Maximize Compatibility off should parse in a single readPsd pass");
  assert.equal(decoded.source, "layers");
  assert.equal(decoded.width, w);
  assert.equal(decoded.height, h);
  assert.deepEqual(Array.from(decoded.data.slice(0, 4)), [180, 20, 20, 255]);
  assert.deepEqual(Array.from(decoded.data.slice(8, 12)), [240, 200, 30, 255]);
});

test("layered PSD keeps inside strokes on tight edges without outlining document or clipping crops", () => {
  const effects = {
    stroke: [{
      enabled: true, position: "inside", size: { units: "Pixels", value: 2 },
      opacity: 1, blendMode: "normal", fillType: "color", color: { r: 245, g: 191, b: 89 },
    }],
  };
  const bytes = writePsdUint8Array({
    width: 20,
    height: 20,
    imageResources: { versionInfo: { version: 1, hasRealMergedData: false, writerName: "PS", readerName: "PS", fileVersion: 1 } },
    children: [
      { left: -1, top: 0, imageData: solidRgba(18, 8, 42, 208, 207), effects },
      { left: 4, top: 10, imageData: solidRgba(12, 8, 255, 255, 255) },
      { left: 1, top: 10, imageData: solidRgba(18, 8, 42, 208, 207), effects, clipping: true },
    ],
  });
  const decoded = decodePsdImage(bytes, readPsd);
  assert.equal(decoded.source, "layers");
  const red = (x, y) => decoded.data[(y * decoded.width + x) * 4];
  for (let y = 0; y < 8; y += 1) {
    const horizontal = y < 2 || y >= 6;
    for (let x = 0; x < 17; x += 1) {
      assert.equal(red(x, y), horizontal || x === 0 || x >= 15 ? 245 : 42, `stripe at ${x},${y}`);
    }
    for (let x = 4; x < 16; x += 1) {
      assert.equal(red(x, y + 10), horizontal ? 245 : 42, `clipped stripe at ${x},${y + 10}`);
    }
  }
});

test("layered PSD keeps shape strokes, clipped effects and layer opacity through a binary round trip", () => {
  const px = (value) => ({ units: "Pixels", value });
  const gold = { r: 245, g: 170, b: 40 };
  const teal = { r: 32, g: 157, b: 184 };
  const pixel = (data, x, y) => Array.from(data.subarray((y * 48 + x) * 4, (y * 48 + x + 1) * 4));
  const render = (...children) => {
    const bytes = writePsdUint8Array({
      width: 48, height: 32, children,
      imageResources: { versionInfo: { version: 1, hasRealMergedData: false, writerName: "PS", readerName: "PS", fileVersion: 1 } },
    });
    const result = decodePsdImage(bytes, readPsd);
    assert.equal(result.source, "layers");
    return result.data;
  };
  const path = {
    open: false, fillRule: "non-zero", operation: "combine",
    knots: [[10, 8], [38, 8], [38, 24], [10, 24]].map(([x, y]) => ({ linked: false, points: [x, y, x, y, x, y] })),
  };
  const shape = {
    vectorFill: { type: "color", color: teal },
    vectorMask: { paths: [path] },
    vectorStroke: { strokeEnabled: true, fillEnabled: false, lineWidth: px(3), lineAlignment: "inside", content: { type: "color", color: gold } },
  };
  const outline = render(shape);
  assert.deepEqual(pixel(outline, 10, 15), [245, 170, 40, 255]);
  for (const x of [9, 13, 24, 34, 38]) assert.equal(pixel(outline, x, 15)[3], 0);
  const body = { left: 10, top: 8, imageData: solidRgba(28, 16, 32, 157, 184) };
  const stroke = { enabled: true, size: px(4), position: "outside", color: gold, fillType: "color", opacity: 1 };
  const black = { ...stroke, size: px(2), color: { r: 0, g: 0, b: 0 }, blendMode: "multiply" };
  const stack = render({ ...body, opacity: 0.5, effects: { stroke: [black, stroke] } });
  assert.deepEqual(pixel(stack, 9, 15), [0, 0, 0, 128]);
  assert.deepEqual(pixel(stack, 7, 15), [245, 170, 40, 128]);
  assert.deepEqual(pixel(stack, 24, 15), [32, 157, 184, 128]);
  const child = { ...body, left: 39, clipping: true, effects: { stroke: [stroke] } };
  assert.deepEqual(pixel(render(body, child), 37, 15), [245, 170, 40, 255]);
  const inside = { ...stroke, position: "inside" };
  const invisibleGlow = { enabled: true, opacity: 0, size: px(0), color: gold };
  const visible = render({ ...body, effects: { stroke: [inside] } });
  assert.deepEqual(render({ ...body, effects: { stroke: [inside], outerGlow: invisibleGlow } }), visible);
});

test("uses merged composite fast path when Maximize Compatibility is on", () => {
  const w = 2;
  const h = 2;
  const bytes = writePsdUint8Array({
    width: w,
    height: h,
    imageData: solidRgba(w, h, 30, 90, 210, 255),
    imageResources: {
      versionInfo: {
        hasRealMergedData: true,
        writerName: "Adobe Photoshop",
        readerName: "Adobe Photoshop",
        fileVersion: 1,
      },
    },
    children: [
      { name: "Layer 1", top: 0, left: 0, bottom: h, right: w, imageData: solidRgba(w, h, 30, 90, 210, 255) },
    ],
  });

  const decoded = decodePsdImage(bytes, readPsd);
  assert.equal(decoded.source, "composite");
  assert.deepEqual(Array.from(decoded.data.slice(0, 4)), [30, 90, 210, 255]);
});

test("strips non-transparency extra alpha channel on opaque PSD (positive layerCount)", () => {
  const w = 2;
  const h = 2;
  const raw = writePsdUint8Array({
    width: w,
    height: h,
    channels: 4,
    imageData: solidRgba(w, h, 200, 40, 30, 0),
    children: [
      { name: "Background", top: 0, left: 0, bottom: h, right: w, imageData: solidRgba(w, h, 200, 40, 30, 255) },
    ],
  });
  const opaqueWithExtraChannel = forcePositiveLayerCount(raw);
  const header = inspectPsdHeader(opaqueWithExtraChannel);
  assert.equal(header.isPsd, true);
  assert.equal(header.channels, 4);
  assert.equal(header.hasMergedTransparency, false);

  const decoded = decodePsdImage(opaqueWithExtraChannel, readPsd);
  assert.equal(decoded.source, "composite");
  assert.deepEqual(Array.from(decoded.data.slice(0, 4)), [200, 40, 30, 255]);
});

test("preserves real transparency on PSD with negative layerCount", () => {
  const w = 4;
  const h = 2;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    const opaque = ((i / 4) % 2) === 1;
    data[i] = opaque ? 10 : 0;
    data[i + 1] = opaque ? 80 : 0;
    data[i + 2] = opaque ? 220 : 0;
    data[i + 3] = opaque ? 255 : 0;
  }
  const bytes = writePsdUint8Array({
    width: w,
    height: h,
    channels: 4,
    imageData: { width: w, height: h, data },
    children: [
      { name: "Decal", top: 0, left: 0, bottom: h, right: w, imageData: { width: w, height: h, data } },
    ],
  });
  const header = inspectPsdHeader(bytes);
  assert.equal(header.hasMergedTransparency, true);

  const decoded = decodePsdImage(bytes, readPsd);
  assert.equal(decoded.data[3], 0);
  assert.equal(decoded.data[7], 255);
});

test("shouldStripCompositeAlpha handles flat PSD with named alpha channels", () => {
  const header = { isPsd: true, channels: 4, colorMode: 3, hasMergedTransparency: null };
  assert.equal(shouldStripCompositeAlpha(header, { imageResources: { alphaChannelNames: ["Alpha 1"] } }), true);
  assert.equal(shouldStripCompositeAlpha(header, { imageResources: {} }), false);
  assert.equal(hasRealMergedComposite({ imageResources: { versionInfo: { hasRealMergedData: false } } }), false);
  assert.equal(hasRealMergedComposite({}), true);
});

test("compositor respects layer masks, clipping masks, nested groups and solid color fills", () => {
  const w = 4;
  const h = 1;
  const basePixels = new Uint8ClampedArray([
    0, 0, 0, 0,
    100, 100, 100, 128,
    100, 100, 100, 255,
    0, 0, 0, 0,
  ]);
  const maskPixels = new Uint8ClampedArray([
    255, 255, 255, 255,
    0, 0, 0, 255,
  ]);
  const psd = {
    width: w,
    height: h,
    children: [
      {
        name: "BgFill",
        vectorFill: { type: "color", color: { r: 20, g: 40, b: 60 } },
        mask: { left: 0, top: 0, right: 2, bottom: 1, defaultColor: 0, imageData: { width: 2, height: 1, data: maskPixels } },
      },
      {
        name: "BadgeGroup",
        blendMode: "pass through",
        children: [
          { name: "Shape", left: 0, top: 0, imageData: { width: w, height: h, data: basePixels } },
          { name: "ClippedRed", clipping: true, left: 0, top: 0, imageData: solidRgba(w, h, 200, 0, 0, 255) },
          { name: "ClippedGreenHalf", clipping: true, opacity: 0.5, left: 0, top: 0, imageData: solidRgba(w, h, 0, 200, 0, 255) },
        ],
      },
    ],
  };

  const out = compositePsdLayersToImageData(psd);
  assert.ok(out);
  assert.deepEqual(Array.from(out.data.slice(0, 4)), [20, 40, 60, 255]);
  assert.equal(out.data[4 + 3], 128);
  assert.ok(out.data[4] > 80 && out.data[5] > 80, "red+green blend inside clipped base");
  assert.equal(out.data[8 + 3], 255);
  assert.equal(out.data[12 + 3], 0);
});

/* ─── New tests: Zach's bug (Pattern Overlay + Stroke + Drop Shadow), Patterns, Effects, Masks, Fills ─── */

test("renders black text layer with embedded Patt Pattern Overlay, outside Stroke, and Drop Shadow (Zach regression)", () => {
  const w = 32;
  const h = 32;
  // 2x2 silver/dark-grey diamond checker pattern
  const patRgba = new Uint8ClampedArray([
    210, 210, 210, 255, 120, 120, 120, 255,
    120, 120, 120, 255, 210, 210, 210, 255,
  ]);
  const patId = "diamond-plate-uuid-001";

  // Solid black 12x12 glyph block centered at (10, 10) on white background
  const basePsd = writePsdUint8Array({
    width: w,
    height: h,
    imageData: solidRgba(w, h, 255, 255, 255, 255),
    imageResources: {
      versionInfo: {
        hasRealMergedData: false,
        writerName: "Adobe Photoshop",
        readerName: "Adobe Photoshop",
        fileVersion: 1,
      },
      globalAngle: 135, // light from top-left -> shadow casts down-right (+dx, +dy)
    },
    children: [
      { name: "WhiteBody", top: 0, left: 0, bottom: h, right: w, imageData: solidRgba(w, h, 250, 250, 250, 255) },
      {
        name: "ENGINE 4",
        top: 10,
        left: 10,
        bottom: 22,
        right: 22,
        imageData: solidRgba(12, 12, 0, 0, 0, 255),
        effects: {
          patternOverlay: {
            enabled: true,
            blendMode: "normal",
            opacity: 1,
            scale: 1,
            align: true,
            pattern: { id: patId, name: "Diamond Plate" },
          },
          stroke: [
            {
              enabled: true,
              position: "outside",
              fillType: "color",
              blendMode: "normal",
              opacity: 1,
              size: { units: "Pixels", value: 2 },
              color: { r: 10, g: 10, b: 10 },
            },
          ],
          dropShadow: [
            {
              enabled: true,
              useGlobalLight: true,
              distance: { units: "Pixels", value: 4 },
              size: { units: "Pixels", value: 2 },
              opacity: 0.6,
              blendMode: "multiply",
              color: { r: 0, g: 0, b: 0 },
            },
          ],
        },
      },
    ],
  });

  const pattPayload = buildPatternRecord({
    id: patId,
    name: "Diamond Plate",
    width: 2,
    height: 2,
    rgba: patRgba,
    compression: 1, // PackBits RLE (Photoshop's default)
  });
  const psdWithPattern = injectGlobalAdditionalBlock(basePsd, "Patt", pattPayload);

  const decoded = decodePsdImage(psdWithPattern, readPsd);
  assert.equal(decoded.source, "layers");
  assert.deepEqual(decoded.warnings, []);

  const px = (x, y) => Array.from(decoded.data.slice((y * w + x) * 4, (y * w + x) * 4 + 4));

  // Inside the glyph: silver diamond-plate checker (NOT solid black!)
  assert.deepEqual(px(10, 10), [210, 210, 210, 255]);
  assert.deepEqual(px(11, 10), [120, 120, 120, 255]);
  assert.deepEqual(px(11, 11), [210, 210, 210, 255]);

  // Just outside the glyph (1 px left at x=9, y=15): crisp dark outside stroke!
  assert.ok(px(9, 15)[0] < 30, `Expected black outside stroke at (9,15), got ${px(9, 15)}`);

  // Down-right of the glyph at (24, 24): darkened by drop shadow (angle 135° -> dx>0, dy>0)!
  assert.ok(px(24, 24)[0] < 245, `Expected drop shadow darkening at (24,24), got ${px(24, 24)}`);

  // Far top-left corner (1, 1): untouched white body.
  assert.deepEqual(px(1, 1), [250, 250, 250, 255]);
});

test("extractPsdPatterns decodes Raw, RLE, ZIP, ZIP+prediction, alpha, Grayscale, Indexed, Pat2/Pat3, PSB, and rejects malformed blocks", () => {
  const patA = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 64, 255, 255, 0, 0]);
  const patB = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255]);
  const gray = new Uint8ClampedArray([80, 80, 80, 255, 200, 200, 200, 100]);
  const palette = new Uint8Array(768);
  palette[0] = 220; palette[1] = 40; palette[2] = 10;
  palette[3] = 10; palette[4] = 180; palette[5] = 240;
  const idxPlane = new Uint8Array([0, 1]);

  const base = writePsdUint8Array({
    width: 4,
    height: 4,
    imageData: solidRgba(4, 4, 0, 0, 0, 255),
    children: [{ name: "L", top: 0, left: 0, bottom: 4, right: 4, imageData: solidRgba(4, 4, 0, 0, 0, 255) }],
  });

  const patt1 = concatBytes([
    buildPatternRecord({ id: "id-zip-alpha", name: "SameName", width: 2, height: 2, rgba: patA, compression: 2, includeAlpha: true }),
    buildPatternRecord({ id: "id-zip-pred", name: "SameName", width: 2, height: 2, rgba: patB, compression: 3 }),
  ]);
  const pat2 = buildPatternRecord({ id: "id-gray", name: "Gray", width: 2, height: 1, rgba: gray, colorMode: 1, compression: 0, includeAlpha: true });
  const pat3 = buildPatternRecord({ id: "id-idx", name: "Idx", width: 2, height: 1, rgba: idxPlane, colorMode: 2, palette, transparentIndex: 1 });

  let psd = injectGlobalAdditionalBlock(base, "Patt", patt1);
  psd = injectGlobalAdditionalBlock(psd, "Pat2", pat2);
  psd = injectGlobalAdditionalBlock(psd, "Pat3", pat3);

  const store = extractPsdPatterns(psd);
  assert.equal(store.warnings.length, 0);
  assert.equal(store.list.length, 4);

  // Two patterns with the same name resolve distinctly by id.
  const pZip = resolvePsdPattern(store, { id: "id-zip-alpha", name: "SameName" });
  const pPred = resolvePsdPattern(store, { id: "id-zip-pred", name: "SameName" });
  assert.deepEqual(Array.from(pZip.data.slice(4, 8)), [0, 255, 0, 128]);
  assert.equal(pZip.data[15], 0, "pattern alpha channel preserved");
  assert.deepEqual(Array.from(pPred.data.slice(0, 4)), [10, 20, 30, 255]);
  assert.deepEqual(Array.from(pPred.data.slice(12, 16)), [100, 110, 120, 255]);

  const pGray = resolvePsdPattern(store, { id: "id-gray" });
  assert.deepEqual(Array.from(pGray.data.slice(0, 4)), [80, 80, 80, 255]);
  assert.deepEqual(Array.from(pGray.data.slice(4, 8)), [200, 200, 200, 100]);

  const pIdx = resolvePsdPattern(store, { id: "id-idx" });
  assert.deepEqual(Array.from(pIdx.data.slice(0, 4)), [220, 40, 10, 255]);
  assert.equal(pIdx.data[7], 0, "indexed transparent index respected");

  // PSB with 8B64 Patt block
  const psbBase = writePsdUint8Array(
    {
      width: 2,
      height: 2,
      imageData: solidRgba(2, 2, 0, 0, 0, 255),
      children: [{ name: "L", top: 0, left: 0, bottom: 2, right: 2, imageData: solidRgba(2, 2, 0, 0, 0, 255) }],
    },
    { psb: true },
  );
  const psbWithPatt = injectGlobalAdditionalBlock(psbBase, "Patt", pat2, { sig: "8B64", use64: true });
  const psbStore = extractPsdPatterns(psbWithPatt);
  assert.equal(psbStore.list.length, 1);
  assert.equal(psbStore.byId.get("id-gray").width, 2);

  // Malformed Patt claiming absurd dimensions must reject without allocating.
  const evilRec = concatBytes([
    u32be(1), u32be(3), u16be(1), u16be(1), utf16beWithLen("Bad"), new Uint8Array([3]), asciiBytes("bad"),
    u32be(3), u32be(24), i32be(0), i32be(0), i32be(999999), i32be(999999), u32be(24),
  ]);
  const badPatt = concatBytes([u32be(evilRec.byteLength), evilRec]);
  const psdBad = injectGlobalAdditionalBlock(base, "Patt", badPatt);
  const badStore = extractPsdPatterns(psdBad);
  assert.equal(badStore.list.length, 0);
  assert.ok(badStore.warnings.length > 0, "malformed pattern emits warning instead of throwing or OOM");
});

test("fillOpacity 0% keeps layer styles (stroke & overlay) and clipped layers visible", () => {
  const w = 16;
  const h = 16;
  const psd = {
    width: w,
    height: h,
    children: [
      { name: "Bg", left: 0, top: 0, imageData: solidRgba(w, h, 240, 240, 240, 255) },
      {
        name: "HollowText",
        left: 4,
        top: 4,
        opacity: 1,
        fillOpacity: 0,
        imageData: solidRgba(8, 8, 0, 0, 0, 255),
        effects: {
          stroke: [
            {
              enabled: true,
              position: "outside",
              fillType: "color",
              opacity: 1,
              size: { units: "Pixels", value: 2 },
              color: { r: 220, g: 20, b: 20 },
            },
          ],
        },
      },
    ],
  };

  const out = compositePsdLayersToImageData(psd);
  const px = (x, y) => Array.from(out.data.slice((y * w + x) * 4, (y * w + x) * 4 + 4));
  // Interior stays hollow (background shows through because fillOpacity is 0).
  assert.deepEqual(px(8, 8), [240, 240, 240, 255]);
  // Outside stroke at (3, 8) renders crisp red despite fillOpacity === 0!
  assert.equal(px(3, 8)[0], 220);
  assert.ok(px(3, 8)[1] < 30);

  // Fill 0% with a clipped texture layer + Color Overlay on base.
  const psdClipped = {
    width: w,
    height: h,
    children: [
      { name: "Bg", left: 0, top: 0, imageData: solidRgba(w, h, 240, 240, 240, 255) },
      { name: "Base", left: 4, top: 4, opacity: 1, fillOpacity: 0, imageData: solidRgba(8, 8, 0, 0, 0, 255) },
      { name: "ClippedBlue", clipping: true, left: 0, top: 0, opacity: 1, imageData: solidRgba(w, h, 20, 80, 230, 255) },
    ],
  };
  const outClip = compositePsdLayersToImageData(psdClipped);
  const pxC = (x, y) => Array.from(outClip.data.slice((y * w + x) * 4, (y * w + x) * 4 + 4));
  assert.deepEqual(pxC(8, 8), [20, 80, 230, 255]);
  assert.deepEqual(pxC(1, 1), [240, 240, 240, 255]);
});

test("supports realMask (-3) combined with mask (-2), userMaskDensity, and vectorMask-only fill layers (PtFl, GdFl, HSB/CMYK/Gray)", () => {
  const w = 8;
  const h = 4;
  // mask (-2) allows left half (x=0..3); realMask (-3) allows top half (y=0..1) at 50% density.
  const m2Data = new Uint8ClampedArray(w * h * 4);
  const m3Data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v2 = x < 4 ? 255 : 0;
      const v3 = y < 2 ? 255 : 0;
      m2Data[i] = m2Data[i + 1] = m2Data[i + 2] = v2; m2Data[i + 3] = 255;
      m3Data[i] = m3Data[i + 1] = m3Data[i + 2] = v3; m3Data[i + 3] = 255;
    }
  }
  const psd = {
    width: w,
    height: h,
    children: [
      {
        name: "DualMasked",
        left: 0,
        top: 0,
        imageData: solidRgba(w, h, 200, 40, 40, 255),
        mask: { left: 0, top: 0, right: w, bottom: h, defaultColor: 0, imageData: { width: w, height: h, data: m2Data } },
        realMask: { left: 0, top: 0, right: w, bottom: h, defaultColor: 0, userMaskDensity: 0.5, imageData: { width: w, height: h, data: m3Data } },
      },
    ],
  };
  const out = compositePsdLayersToImageData(psd);
  const alphaAt = (x, y) => out.data[(y * w + x) * 4 + 3];
  assert.equal(alphaAt(1, 0), 255, "inside both masks -> opaque");
  assert.ok(alphaAt(1, 3) >= 126 && alphaAt(1, 3) <= 129, `50% realMask density leaves ~128 alpha, got ${alphaAt(1, 3)}`);
  assert.equal(alphaAt(6, 0), 0, "outside mask (-2) -> transparent");

  // Pattern Fill (PtFl) + vectorMask only (no raster mask)
  const pat = { id: "p1", name: "P", width: 2, height: 1, data: new Uint8ClampedArray([10, 200, 50, 255, 200, 10, 50, 255]) };
  const patternStore = { byId: new Map([["p1", pat]]), byName: new Map([["P", pat]]), list: [pat], warnings: [] };
  const psdVec = {
    width: 8,
    height: 8,
    children: [
      {
        name: "PtFlShape",
        vectorFill: { type: "pattern", id: "p1", name: "P", linked: false },
        vectorMask: {
          paths: [
            {
              open: false,
              fillRule: "non-zero",
              knots: [
                { linked: true, points: [2, 2, 2, 2, 2, 2] },
                { linked: true, points: [6, 2, 6, 2, 6, 2] },
                { linked: true, points: [6, 6, 6, 6, 6, 6] },
                { linked: true, points: [2, 6, 2, 6, 2, 6] },
              ],
            },
          ],
        },
      },
    ],
  };
  const outVec = compositePsdLayersToImageData(psdVec, { patterns: patternStore });
  assert.equal(outVec.data[(0 * 8 + 0) * 4 + 3], 0, "outside vectorMask is transparent");
  assert.deepEqual(Array.from(outVec.data.slice((3 * 8 + 2) * 4, (3 * 8 + 2) * 4 + 4)), [10, 200, 50, 255]);
  assert.deepEqual(Array.from(outVec.data.slice((3 * 8 + 3) * 4, (3 * 8 + 3) * 4 + 4)), [200, 10, 50, 255]);

  // Gradient Fill (GdFl) + Color space conversions (HSB, CMYK, Gray, Lab)
  const psdGrad = {
    width: 10,
    height: 2,
    children: [
      {
        name: "GradFill",
        vectorFill: {
          type: "solid",
          style: "linear",
          angle: 0,
          colorStops: [
            { location: 0, midpoint: 0.5, color: { r: 0, g: 0, b: 0 } },
            { location: 1, midpoint: 0.5, color: { r: 255, g: 255, b: 255 } },
          ],
          opacityStops: [{ location: 0, midpoint: 0.5, opacity: 1 }, { location: 1, midpoint: 0.5, opacity: 1 }],
        },
      },
    ],
  };
  const outGrad = compositePsdLayersToImageData(psdGrad);
  assert.ok(outGrad.data[0] < 40, "left side of 0-deg gradient is dark");
  assert.ok(outGrad.data[9 * 4] > 215, "right side of 0-deg gradient is bright");

  assert.deepEqual(psdColorToRgb({ h: 0, s: 100, b: 100 }), [255, 0, 0]);
  assert.deepEqual(psdColorToRgb({ c: 0, m: 100, y: 100, k: 0 }), [255, 0, 0]);
  assert.deepEqual(psdColorToRgb({ k: 50 }), [128, 128, 128]);
  assert.ok(psdColorToRgb({ l: 100, a: 0, b: 0 })[0] >= 254);
});

test("masked pass-through group preserves multiply blending against backdrop, and adjustments + warnings work", () => {
  const w = 4;
  const h = 2;
  const maskData = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v = x < 2 ? 255 : 0;
      maskData[i] = maskData[i + 1] = maskData[i + 2] = v; maskData[i + 3] = 255;
    }
  }
  const warnings = [];
  const psd = {
    width: w,
    height: h,
    children: [
      { name: "Bg", left: 0, top: 0, imageData: solidRgba(w, h, 200, 100, 50, 255) },
      {
        name: "DirtPassThrough",
        blendMode: "pass through",
        mask: { left: 0, top: 0, right: w, bottom: h, defaultColor: 0, imageData: { width: w, height: h, data: maskData } },
        children: [
          { name: "MultiplyHalf", blendMode: "multiply", left: 0, top: 0, imageData: solidRgba(w, h, 128, 128, 128, 255) },
        ],
      },
      // Disabled effects must not draw; bevel emits warning instead of silently dropping.
      {
        name: "DisabledFx",
        left: 0,
        top: 0,
        imageData: solidRgba(1, 1, 0, 0, 0, 0),
        effects: {
          disabled: true,
          solidFill: [{ enabled: true, color: { r: 255, g: 0, b: 0 }, opacity: 1 }],
        },
      },
      {
        name: "BevelWarn",
        left: 0,
        top: 0,
        imageData: solidRgba(1, 1, 10, 10, 10, 255),
        effects: {
          bevel: { enabled: true, size: { units: "Pixels", value: 2 } },
        },
      },
    ],
  };

  const out = compositePsdLayersToImageData(psd, { warnings });
  // Inside mask (x=1, y=0): multiply(200, 128) ≈ 100 (blended against backdrop, NOT transparency!)
  assert.ok(out.data[4] >= 95 && out.data[4] <= 105, `Expected ~100 from multiply against backdrop, got ${out.data[4]}`);
  // Outside mask (x=3, y=0): original backdrop 200 untouched.
  assert.equal(out.data[12], 200);
  assert.ok(warnings.some((msg) => /Bevel/i.test(msg)), "unsupported bevel emits explicit warning");

  // Clipped Invert adjustment layer on a base shape.
  const psdAdj = {
    width: 4,
    height: 1,
    children: [
      { name: "Bg", left: 0, top: 0, imageData: solidRgba(4, 1, 20, 40, 60, 255) },
      { name: "Box", left: 1, top: 0, imageData: solidRgba(2, 1, 50, 100, 200, 255) },
      { name: "Inv", clipping: true, adjustment: { type: "invert" } },
    ],
  };
  const outAdj = compositePsdLayersToImageData(psdAdj);
  assert.deepEqual(Array.from(outAdj.data.slice(0, 4)), [20, 40, 60, 255]);
  assert.deepEqual(Array.from(outAdj.data.slice(4, 8)), [205, 155, 55, 255]);
});

test("clipped Pattern Fill (PtFl), multi-stroke, group Layer Styles, pattern scale/phase/align, canvas pool cleanup, and 4K tight-bounds speed", () => {
  // 2x2 pattern: top-left red, top-right green, bottom-left blue, bottom-right yellow.
  const patRgba = new Uint8ClampedArray([
    250, 20, 20, 255, 20, 250, 20, 255,
    20, 20, 250, 255, 250, 250, 20, 255,
  ]);
  const pat = { id: "pat-quad", name: "Quad", width: 2, height: 2, data: patRgba };
  const patternStore = { byId: new Map([["pat-quad", pat]]), byName: new Map([["Quad", pat]]), list: [pat], warnings: [] };

  // 1. Clipped PtFl layer onto black text + base layer outside stroke.
  const w = 20;
  const h = 20;
  const psdClippedPtFl = {
    width: w,
    height: h,
    children: [
      { name: "Bg", left: 0, top: 0, imageData: solidRgba(w, h, 245, 245, 245, 255) },
      {
        name: "Text",
        left: 6,
        top: 6,
        imageData: solidRgba(8, 8, 0, 0, 0, 255),
        effects: {
          stroke: [
            { enabled: true, position: "outside", fillType: "color", opacity: 1, size: { units: "Pixels", value: 1 }, color: { r: 0, g: 0, b: 0 } },
            { enabled: true, position: "outside", fillType: "color", opacity: 1, size: { units: "Pixels", value: 3 }, color: { r: 220, g: 180, b: 20 } },
          ],
        },
      },
      {
        name: "DiamondPtFl",
        clipping: true,
        vectorFill: { type: "pattern", id: "pat-quad\0", name: "Quad", linked: false },
      },
    ],
  };
  const outClipped = compositePsdLayersToImageData(psdClippedPtFl, { patterns: patternStore });
  const pxC = (x, y) => Array.from(outClipped.data.slice((y * w + x) * 4, (y * w + x) * 4 + 4));
  // Inside text: clipped pattern pixels (trailing NUL in id resolved cleanly!)
  assert.deepEqual(pxC(6, 6), [250, 20, 20, 255]);
  assert.deepEqual(pxC(7, 6), [20, 250, 20, 255]);
  // Multi-stroke: inner stroke (1px black) at x=5, outer stroke (3px gold) at x=4!
  assert.ok(pxC(5, 10)[0] < 30, `Expected inner black stroke at (5,10), got ${pxC(5, 10)}`);
  assert.ok(pxC(4, 10)[0] > 180 && pxC(4, 10)[1] > 140, `Expected outer gold stroke at (4,10), got ${pxC(4, 10)}`);

  // 2. Group-level Pattern Overlay with scale=2 (200%) + align=true vs phase offset.
  const psdGroupFx = {
    width: 12,
    height: 12,
    children: [
      {
        name: "TextGroup",
        blendMode: "pass through",
        effects: {
          patternOverlay: {
            enabled: true,
            opacity: 1,
            scale: 2,
            align: true,
            phase: { x: 0, y: 0 },
            pattern: { id: "pat-quad", name: "Quad" },
          },
        },
        children: [
          { name: "Word", left: 2, top: 2, imageData: solidRgba(6, 6, 0, 0, 0, 255) },
        ],
      },
    ],
  };
  const outGrp = compositePsdLayersToImageData(psdGroupFx, { patterns: patternStore });
  // At (2,2) origin of 200%-scaled pattern -> red; at (4,2) (u=1) -> green!
  assert.ok(outGrp.data[(2 * 12 + 2) * 4] > 200);
  assert.ok(outGrp.data[(2 * 12 + 4) * 4 + 1] > 200);

  // 3. Canvas pool leak verification: every created canvas must be zeroed on exit.
  const createdCanvases = [];
  const fakeCreateCanvas = (cw, ch) => {
    const c = { width: cw, height: ch, getContext: () => null };
    createdCanvases.push(c);
    return c;
  };
  compositePsdLayersToImageData(psdGroupFx, { createCanvas: fakeCreateCanvas, patterns: patternStore });
  for (const c of createdCanvases) {
    assert.equal(c.width, 0, "pooled canvas width zeroed on exit");
    assert.equal(c.height, 0, "pooled canvas height zeroed on exit");
  }

  // 4. 4K document with tight 200x60 text layer + Pattern Overlay + Stroke + Drop Shadow stays fast.
  const t0 = performance.now();
  const psd4k = {
    width: 4096,
    height: 4096,
    children: [
      {
        name: "Engine4Text",
        left: 1000,
        top: 1000,
        imageData: solidRgba(200, 60, 0, 0, 0, 255),
        effects: {
          patternOverlay: { enabled: true, opacity: 1, scale: 1, pattern: { id: "pat-quad", name: "Quad" } },
          stroke: [{ enabled: true, position: "outside", fillType: "color", opacity: 1, size: { units: "Pixels", value: 4 }, color: { r: 0, g: 0, b: 0 } }],
          dropShadow: [{ enabled: true, distance: { units: "Pixels", value: 6 }, size: { units: "Pixels", value: 6 }, opacity: 0.5, color: { r: 0, g: 0, b: 0 } }],
        },
      },
    ],
  };
  const out4k = compositePsdLayersToImageData(psd4k, { patterns: patternStore });
  const elapsedMs = performance.now() - t0;
  assert.ok(out4k && out4k.width === 4096 && out4k.height === 4096);
  // Text pixel inside 4K canvas got the red pattern pixel!
  assert.equal(out4k.data[(1000 * 4096 + 1000) * 4], 250);
  assert.ok(elapsedMs < 3000, `4K tight-bounds effect composite should be fast, took ${elapsedMs.toFixed(1)} ms`);
});

test("Opus review regressions: zero clipped edge fringe, gradient stroke props, hidden variant patterns, premultiplied pass-through mix, and bounded ZIP inflate", () => {
  // 1. White base at 50% alpha + opaque red clipped on top -> pure red at 50% alpha (NO pink fringe!).
  const fringePsd = {
    width: 2,
    height: 1,
    children: [
      { name: "Base", left: 0, top: 0, imageData: { width: 2, height: 1, data: new Uint8ClampedArray([255, 255, 255, 128, 255, 255, 255, 255]) } },
      { name: "Red", clipping: true, left: 0, top: 0, imageData: solidRgba(2, 1, 255, 0, 0, 255) },
    ],
  };
  const outFringe = compositePsdLayersToImageData(fringePsd);
  assert.deepEqual(Array.from(outFringe.data.slice(0, 4)), [255, 0, 0, 128]);
  assert.deepEqual(Array.from(outFringe.data.slice(4, 8)), [255, 0, 0, 255]);

  // 2. Gradient stroke reading angle/reverse from stroke object itself.
  const gradStrokePsd = {
    width: 16,
    height: 16,
    children: [
      {
        name: "Box",
        left: 5,
        top: 5,
        imageData: solidRgba(6, 6, 0, 0, 0, 255),
        effects: {
          stroke: [
            {
              enabled: true,
              position: "outside",
              fillType: "gradient",
              opacity: 1,
              size: { units: "Pixels", value: 3 },
              type: "linear",
              angle: 0,
              reverse: false,
              gradient: {
                type: "solid",
                colorStops: [
                  { location: 0, midpoint: 0.5, color: { r: 255, g: 0, b: 0 } },
                  { location: 1, midpoint: 0.5, color: { r: 0, g: 0, b: 255 } },
                ],
                opacityStops: [{ location: 0, midpoint: 0.5, opacity: 1 }, { location: 1, midpoint: 0.5, opacity: 1 }],
              },
            },
          ],
        },
      },
    ],
  };
  const outGradStroke = compositePsdLayersToImageData(gradStrokePsd);
  // Left stroke pixel at (3, 8) is red; right stroke pixel at (12, 8) is blue.
  assert.ok(outGradStroke.data[(8 * 16 + 3) * 4] > 200 && outGradStroke.data[(8 * 16 + 3) * 4 + 2] < 60);
  assert.ok(outGradStroke.data[(8 * 16 + 12) * 4 + 2] > 200 && outGradStroke.data[(8 * 16 + 12) * 4] < 60);

  // 3. Variant Builder pattern scan includes hidden layers when includeHidden is true.
  const hiddenTree = [
    { name: "HiddenVar", hidden: true, vectorFill: { type: "pattern", id: "p1", name: "P1" } },
  ];
  assert.equal(psdTreeNeedsPatterns(hiddenTree), false);
  assert.equal(psdTreeNeedsPatterns(hiddenTree, { includeHidden: true }), true);

  // 4. Pass-through group with opacity 0.5 over transparent backdrop mixes in premultiplied space (pure red, NOT dark red!).
  const premulPsd = {
    width: 2,
    height: 1,
    children: [
      {
        name: "PT",
        blendMode: "pass through",
        opacity: 0.5,
        children: [
          { name: "MulChild", blendMode: "multiply", left: 0, top: 0, imageData: solidRgba(2, 1, 255, 0, 0, 255) },
        ],
      },
    ],
  };
  const outPremul = compositePsdLayersToImageData(premulPsd);
  assert.equal(outPremul.data[0], 255, "premultiplied mix keeps full red RGB over transparent backdrop");
  assert.equal(outPremul.data[1], 0);
  assert.equal(outPremul.data[2], 0);
  assert.ok(outPremul.data[3] >= 127 && outPremul.data[3] <= 128);

  // 5. ZIP-bomb pattern (decompressed size exceeds claimed channel rect) is rejected cleanly.
  const base = writePsdUint8Array({
    width: 2,
    height: 2,
    imageData: solidRgba(2, 2, 0, 0, 0, 255),
    children: [{ name: "L", top: 0, left: 0, bottom: 2, right: 2, imageData: solidRgba(2, 2, 0, 0, 0, 255) }],
  });
  const oversizedZip = deflate(new Uint8Array(4096)); // claims 1x1 (1 byte) but inflates to 4096 bytes
  const arrBody = concatBytes([
    u32be(8), i32be(0), i32be(0), i32be(1), i32be(1), u16be(8), new Uint8Array([2]), oversizedZip,
  ]);
  const vmalBody = concatBytes([
    i32be(0), i32be(0), i32be(1), i32be(1), u32be(1),
    u32be(1), u32be(arrBody.byteLength), arrBody,
    u32be(0), u32be(0),
  ]);
  const rec = concatBytes([
    u32be(1), u32be(1), u16be(1), u16be(1), utf16beWithLen("Bomb"), new Uint8Array([4]), asciiBytes("bomb"),
    u32be(3), u32be(vmalBody.byteLength), vmalBody,
  ]);
  const pad = (4 - (rec.byteLength % 4)) % 4;
  const psdBomb = injectGlobalAdditionalBlock(base, "Patt", concatBytes([u32be(rec.byteLength), rec, new Uint8Array(pad)]));
  const bombStore = extractPsdPatterns(psdBomb);
  assert.equal(bombStore.list.length, 0);
  assert.ok(bombStore.warnings.some((w) => /exceeds expected bounds/i.test(w)));
});

test("inspectPsdHeader rejects non-PSD and truncated buffers without throwing", () => {
  assert.equal(inspectPsdHeader(null).isPsd, false);
  assert.equal(inspectPsdHeader(new Uint8Array([0x89, 0x50, 0x4e, 0x47])).isPsd, false);
  assert.equal(inspectPsdHeader(new Uint8Array([0x38, 0x42, 0x50, 0x53])).isPsd, false);
  const tiny = new Uint8Array(30);
  tiny.set([0x38, 0x42, 0x50, 0x53, 0, 1]);
  const dv = new DataView(tiny.buffer);
  dv.setUint16(12, 4, false);
  dv.setUint32(14, 16, false);
  dv.setUint32(18, 16, false);
  dv.setUint16(22, 8, false);
  dv.setUint16(24, 3, false);
  dv.setUint32(26, 99999, false);
  const info = inspectPsdHeader(tiny);
  assert.equal(info.isPsd, true);
  assert.equal(info.layerCount, null);
  assert.equal(info.hasMergedTransparency, null);
});

/* ─── Real-Photoshop binary descriptor & Path B regressions ─── */

function f64be(v) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v, false);
  return b;
}

function descKey(key) {
  if (key.length === 4) return concatBytes([u32be(0), asciiBytes(key)]);
  return concatBytes([u32be(key.length), asciiBytes(key)]);
}

function descObj(classId, entries) {
  const parts = [utf16beWithLen(""), descKey(classId), u32be(entries.length)];
  for (const [k, type, valBytes] of entries) {
    parts.push(descKey(k), asciiBytes(type), valBytes);
  }
  return concatBytes(parts);
}

const descBool = (v) => new Uint8Array([v ? 1 : 0]);
const descUntF = (unit4, val) => concatBytes([asciiBytes(unit4), f64be(val)]);
const descEnum = (typeId, code) => concatBytes([descKey(typeId), descKey(code)]);
const descText = (s) => utf16beWithLen(s);
const descList = (items) => concatBytes([u32be(items.length), ...items.map(([t, b]) => concatBytes([asciiBytes(t), b]))]);
const descRgb = (r, g, b) => descObj("RGBC", [["Rd  ", "doub", f64be(r)], ["Grn ", "doub", f64be(g)], ["Bl  ", "doub", f64be(b)]]);

/** Appends a raw `8BIM<key>` additional info block to layer `layerIndex` inside a PSD buffer. */
function injectLayerAdditionalBlock(psdBytes, layerIndex, key, payload) {
  const dv = new DataView(psdBytes.buffer, psdBytes.byteOffset, psdBytes.byteLength);
  let off = 26;
  off += 4 + dv.getUint32(off, false); // Color Mode Data
  off += 4 + dv.getUint32(off, false); // Image Resources
  const lmiLenOff = off;
  const lmiLen = dv.getUint32(off, false);
  const layerInfoLenOff = off + 4;
  const layerInfoLen = dv.getUint32(layerInfoLenOff, false);
  let cur = layerInfoLenOff + 4;
  const rawCount = dv.getInt16(cur, false);
  cur += 2;
  const layerCount = Math.abs(rawCount);
  assert.ok(layerIndex < layerCount, "layerIndex within layerCount");

  let targetExtraLenOff = -1;
  let targetExtraEnd = -1;
  for (let i = 0; i < layerCount; i += 1) {
    cur += 16; // rect
    const chCount = dv.getUint16(cur, false);
    cur += 2 + chCount * 6;
    cur += 12; // 8BIM + blend + flags
    const extraLenOff = cur;
    const extraLen = dv.getUint32(extraLenOff, false);
    const extraEnd = extraLenOff + 4 + extraLen;
    if (i === layerIndex) {
      targetExtraLenOff = extraLenOff;
      targetExtraEnd = extraEnd;
      break;
    }
    cur = extraEnd;
  }
  assert.ok(targetExtraEnd > 0, "found target layer record");

  const pad = payload.byteLength & 1;
  const block = concatBytes([asciiBytes("8BIM"), asciiBytes(key), u32be(payload.byteLength), payload, new Uint8Array(pad)]);
  const combined = concatBytes([psdBytes.subarray(0, targetExtraEnd), block, psdBytes.subarray(targetExtraEnd)]);
  const outDv = new DataView(combined.buffer, combined.byteOffset, combined.byteLength);
  const oldExtraLen = dv.getUint32(targetExtraLenOff, false);
  outDv.setUint32(targetExtraLenOff, oldExtraLen + block.byteLength, false);
  outDv.setUint32(layerInfoLenOff, layerInfoLen + block.byteLength, false);
  outDv.setUint32(lmiLenOff, lmiLen + block.byteLength, false);
  return combined;
}

test("tolerant descriptor recovery rescues silver-leaf Pattern Overlay + Stroke when ag-psd throws on Ckmt Percent, Clry.FrgC, Stripes, or Book color", () => {
  const w = 24;
  const h = 24;
  const patId = "real-ps-silver";
  const silverPat = buildPatternRecord({
    id: patId,
    name: "Silver Leaf",
    width: 2,
    height: 2,
    rgba: solidRgba(2, 2, 205, 210, 218, 255).data,
  });

  // Base Maximize-Compatibility-OFF PSD with white background + centered black text glyph box.
  const basePsd = writePsdUint8Array({
    width: w,
    height: h,
    imageResources: { versionInfo: { version: 1, hasRealMergedData: false, writerName: "PS", readerName: "PS", fileVersion: 1 } },
    imageData: solidRgba(w, h, 255, 255, 255, 255),
    children: [
      { name: "BG", top: 0, left: 0, bottom: h, right: w, imageData: solidRgba(w, h, 255, 255, 255, 255) },
      { name: "ENGINE 4", top: 6, left: 6, bottom: 18, right: 18, imageData: solidRgba(12, 12, 0, 0, 0, 255) },
    ],
  });
  const withPatt = injectGlobalAdditionalBlock(basePsd, "Patt", silverPat);

  // Craft a real-Photoshop `lfx2` containing:
  //  - Top-level `Scl ` = 416.6667% (300 PPI document!)
  //  - `patternFill` (Silver Leaf @ 100%)
  //  - `FrFX` (2px black inside stroke + stale default Grad with `Clry.FrgC` missing `Clr `!)
  //  - `DrSh` with `Ckmt` in `#Prc` (Percent — throws inside ag-psd!)
  //  - `GrFl` (disabled) with `gs99: Stripes` (`GImt.Strp` — throws inside ag-psd!)
  //  - `SoFi` (disabled) with Pantone `BkCl` (no RGB keys — throws inside ag-psd!)
  const lfx2Desc = descObj("Lefx", [
    ["Scl ", "UntF", descUntF("#Prc", 416.6666667)],
    ["masterFXSwitch", "bool", descBool(true)],
    ["patternFill", "Objc", descObj("patternFill", [
      ["enab", "bool", descBool(true)],
      ["present", "bool", descBool(true)],
      ["Md  ", "enum", descEnum("BlnM", "Nrml")],
      ["Opct", "UntF", descUntF("#Prc", 100)],
      ["Ptrn", "Objc", descObj("Ptrn", [["Nm  ", "TEXT", descText("Silver Leaf")], ["Idnt", "TEXT", descText(patId)]])],
      ["Scl ", "UntF", descUntF("#Prc", 100)],
      ["Algn", "bool", descBool(true)],
    ])],
    ["FrFX", "Objc", descObj("FrFX", [
      ["enab", "bool", descBool(true)],
      ["present", "bool", descBool(true)],
      ["Styl", "enum", descEnum("FStl", "InsF")],
      ["PntT", "enum", descEnum("FrFl", "SClr")],
      ["Md  ", "enum", descEnum("BlnM", "Nrml")],
      ["Opct", "UntF", descUntF("#Prc", 100)],
      ["Sz  ", "UntF", descUntF("#Pxl", 2)],
      ["Clr ", "Objc", descRgb(10, 10, 10)],
      ["Grad", "Objc", descObj("Grdn", [
        ["Nm  ", "TEXT", descText("FG to BG")],
        ["GrdF", "enum", descEnum("GrdF", "CstS")],
        ["Intr", "doub", f64be(4096)],
        ["Clrs", "VlLs", descList([
          ["Objc", descObj("Clrt", [["Type", "enum", descEnum("Clry", "FrgC")], ["Lctn", "long", i32be(0)], ["Mdpn", "long", i32be(50)]])],
          ["Objc", descObj("Clrt", [["Type", "enum", descEnum("Clry", "BckC")], ["Lctn", "long", i32be(4096)], ["Mdpn", "long", i32be(50)]])],
        ])],
      ])],
    ])],
    ["DrSh", "Objc", descObj("DrSh", [
      ["enab", "bool", descBool(true)],
      ["present", "bool", descBool(true)],
      ["Md  ", "enum", descEnum("BlnM", "Mltp")],
      ["Clr ", "Objc", descRgb(0, 0, 0)],
      ["Opct", "UntF", descUntF("#Prc", 60)],
      ["lagl", "UntF", descUntF("#Ang", 135)],
      ["Dstn", "UntF", descUntF("#Pxl", 2)],
      ["Ckmt", "UntF", descUntF("#Prc", 20)],
      ["blur", "UntF", descUntF("#Pxl", 2)],
    ])],
    ["GrFl", "Objc", descObj("GrFl", [
      ["enab", "bool", descBool(false)],
      ["present", "bool", descBool(true)],
      ["gs99", "enum", descEnum("GImt", "Strp")],
    ])],
    ["SoFi", "Objc", descObj("SoFi", [
      ["enab", "bool", descBool(false)],
      ["present", "bool", descBool(true)],
      ["Clr ", "Objc", descObj("BkCl", [["Bk  ", "TEXT", descText("PANTONE")], ["Nm  ", "TEXT", descText("PANTONE 877 C")]])],
    ])],
  ]);
  const lfx2Payload = concatBytes([u32be(0), u32be(16), lfx2Desc]);
  const realPsd = injectLayerAdditionalBlock(withPatt, 1, "lfx2", lfx2Payload);

  // Confirm raw ag-psd silently drops ALL effects on this layer!
  const rawParsed = readPsd(realPsd, { skipThumbnail: true, skipCompositeImageData: true, useImageData: true });
  assert.equal(rawParsed.children[1].effects, undefined, "raw ag-psd silently drops the entire lfx2 block");

  // Confirm our decoder rescues Pattern Overlay + 2px inside Stroke (NOT blown up 4.17x by 300 PPI Scl)!
  const decoded = decodePsdImage(realPsd, readPsd);
  assert.equal(decoded.source, "layers");

  // Center of letter box (12, 12) MUST be silver leaf (205, 210, 218), NOT solid black!
  const centerIdx = (12 * w + 12) * 4;
  assert.equal(decoded.data[centerIdx], 205);
  assert.equal(decoded.data[centerIdx + 1], 210);
  assert.equal(decoded.data[centerIdx + 2], 218);

  // Inside edge of letter box (6, 12) MUST be the 2px black stroke (10, 10, 10), proving stroke stayed 2px at 300 PPI!
  const edgeIdx = (12 * w + 6) * 4;
  assert.ok(decoded.data[edgeIdx] < 40 && decoded.data[edgeIdx + 1] < 40 && decoded.data[edgeIdx + 2] < 40);

  // Drop shadow just outside bottom-right (19, 19) darkened white background!
  const shadowIdx = (19 * w + 19) * 4;
  assert.ok(decoded.data[shadowIdx] < 250, `drop shadow should darken background, got ${decoded.data[shadowIdx]}`);

  // Pantone book color emitted a visible warning rather than failing silently.
  assert.ok(decoded.warnings.some((msg) => /PANTONE 877 C/i.test(msg)));
});

test("lmfx multi-effects are preserved even when lfx2 appears later on the same layer, and omitted masterFXSwitch stays enabled", () => {
  const w = 24;
  const h = 24;
  const basePsd = writePsdUint8Array({
    width: w,
    height: h,
    imageResources: { versionInfo: { version: 1, hasRealMergedData: false, writerName: "PS", readerName: "PS", fileVersion: 1 } },
    imageData: solidRgba(w, h, 255, 255, 255, 255),
    children: [
      { name: "BG", top: 0, left: 0, bottom: h, right: w, imageData: solidRgba(w, h, 255, 255, 255, 255) },
      { name: "Badge", top: 8, left: 8, bottom: 16, right: 16, imageData: solidRgba(8, 8, 255, 255, 255, 255) },
    ],
  });

  // lmfx has TWO outside strokes: inner 2px red, outer 5px blue, and intentionally omits masterFXSwitch.
  const mkStroke = (sizePx, r, g, b) => descObj("FrFX", [
    ["enab", "bool", descBool(true)],
    ["present", "bool", descBool(true)],
    ["Styl", "enum", descEnum("FStl", "OutF")],
    ["PntT", "enum", descEnum("FrFl", "SClr")],
    ["Md  ", "enum", descEnum("BlnM", "Nrml")],
    ["Opct", "UntF", descUntF("#Prc", 100)],
    ["Sz  ", "UntF", descUntF("#Pxl", sizePx)],
    ["Clr ", "Objc", descRgb(r, g, b)],
  ]);
  const lmfxPayload = concatBytes([
    u32be(0),
    u32be(16),
    descObj("Lefx", [
      ["frameFXMulti", "VlLs", descList([["Objc", mkStroke(2, 230, 20, 20)], ["Objc", mkStroke(5, 20, 40, 230)]])],
    ]),
  ]);
  // Legacy lfx2 written AFTER lmfx with only the single red stroke.
  const lfx2Payload = concatBytes([
    u32be(0),
    u32be(16),
    descObj("Lefx", [
      ["masterFXSwitch", "bool", descBool(true)],
      ["FrFX", "Objc", mkStroke(2, 230, 20, 20)],
    ]),
  ]);

  let psd = injectLayerAdditionalBlock(basePsd, 1, "lmfx", lmfxPayload);
  psd = injectLayerAdditionalBlock(psd, 1, "lfx2", lfx2Payload);

  const decoded = decodePsdImage(psd, readPsd);
  // 1px outside box (7, 12) = red inner stroke
  const innerRing = (12 * w + 7) * 4;
  assert.ok(decoded.data[innerRing] > 180 && decoded.data[innerRing + 2] < 60);
  // 4px outside box (4, 12) = blue outer stroke preserved from lmfx (not wiped by trailing lfx2!)
  const outerRing = (12 * w + 4) * 4;
  assert.ok(decoded.data[outerRing + 2] > 180 && decoded.data[outerRing] < 60);
});

test("PtFl pattern fill preserves Scl (scale) and Angl (angle) dropped by ag-psd", () => {
  const w = 8;
  const h = 8;
  // 4x4 pattern: left half (x=0,1) red, right half (x=2,3) blue.
  const patRgba = new Uint8ClampedArray(4 * 4 * 4);
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      const i = (y * 4 + x) * 4;
      patRgba[i] = x < 2 ? 255 : 0;
      patRgba[i + 2] = x < 2 ? 0 : 255;
      patRgba[i + 3] = 255;
    }
  }
  const patId = "ptfl-scale-test";
  const patRec = buildPatternRecord({ id: patId, name: "Split", width: 4, height: 4, rgba: patRgba });

  const basePsd = writePsdUint8Array({
    width: w,
    height: h,
    imageResources: { versionInfo: { version: 1, hasRealMergedData: false, writerName: "PS", readerName: "PS", fileVersion: 1 } },
    imageData: solidRgba(w, h, 255, 255, 255, 255),
    children: [
      { name: "PatternFill", top: 0, left: 0, bottom: 0, right: 0 },
    ],
  });
  const ptflDesc = descObj("patternLayer", [
    ["Ptrn", "Objc", descObj("Ptrn", [["Nm  ", "TEXT", descText("Split")], ["Idnt", "TEXT", descText(patId)]])],
    ["Scl ", "UntF", descUntF("#Prc", 200)],
    ["Angl", "UntF", descUntF("#Ang", 0)],
    ["Lnkd", "bool", descBool(true)],
  ]);
  let psd = injectLayerAdditionalBlock(basePsd, 0, "PtFl", concatBytes([u32be(16), ptflDesc]));
  psd = injectGlobalAdditionalBlock(psd, "Patt", patRec);

  const decoded = decodePsdImage(psd, readPsd);
  // At 200% scale, the 2px-wide red half spans x=0..2 (at 100% scale x=2 would already be blue).
  assert.ok(decoded.data[0] > 200 && decoded.data[2] < 50, "x=0 should be red");
  assert.ok(decoded.data[8] > 200 && decoded.data[10] < 50, "x=2 should still be red at 200% scale");
  assert.ok(decoded.data[16] < 50 && decoded.data[18] > 200, "x=4 should switch to blue");

  // Also verify 90° rotation rotates the vertical split into a horizontal split.
  const ptflRotDesc = descObj("patternLayer", [
    ["Ptrn", "Objc", descObj("Ptrn", [["Nm  ", "TEXT", descText("Split")], ["Idnt", "TEXT", descText(patId)]])],
    ["Scl ", "UntF", descUntF("#Prc", 100)],
    ["Angl", "UntF", descUntF("#Ang", 90)],
    ["Lnkd", "bool", descBool(true)],
  ]);
  let psdRot = injectLayerAdditionalBlock(basePsd, 0, "PtFl", concatBytes([u32be(16), ptflRotDesc]));
  psdRot = injectGlobalAdditionalBlock(psdRot, "Patt", patRec);
  const decodedRot = decodePsdImage(psdRot, readPsd);
  // Along x=0: y=0 and y=2 differ (horizontal stripes), whereas x=0 and x=2 at y=0 match!
  const p00 = decodedRot.data[0];
  const p20 = decodedRot.data[2 * 4];
  const p02 = decodedRot.data[(2 * w) * 4];
  assert.equal(p00, p20, "rotated 90° pattern should stay uniform along x");
  assert.notEqual(p00, p02, "rotated 90° pattern should alternate along y");
});

test("post-order descriptor matching pairs nested groups and duplicate layer names 1-to-1", () => {
  const w = 12;
  const h = 12;
  const basePsd = writePsdUint8Array({
    width: w,
    height: h,
    imageResources: { versionInfo: { version: 1, hasRealMergedData: false, writerName: "PS", readerName: "PS", fileVersion: 1 } },
    imageData: solidRgba(w, h, 255, 255, 255, 255),
    children: [
      { name: "BG", top: 0, left: 0, bottom: h, right: w, imageData: solidRgba(w, h, 255, 255, 255, 255) },
      {
        name: "EmptyFolder",
        opened: true,
        children: [],
      },
      {
        name: "TextGroup",
        opened: true,
        children: [
          { name: "Label", top: 0, left: 0, bottom: 6, right: 6, imageData: solidRgba(6, 6, 0, 0, 0, 255) },
          { name: "Label", top: 6, left: 6, bottom: 12, right: 12, imageData: solidRgba(6, 6, 0, 0, 0, 255) },
        ],
      },
    ],
  });
  // Binary layer order written by ag-psd:
  // 0: BG, 1: </EmptyFolder>, 2: EmptyFolder, 3: </TextGroup>, 4: Label(top-left), 5: Label(bottom-right), 6: TextGroup
  // Attach green Color Overlay with Ckmt Percent (crashes ag-psd) to record 5 (second "Label" only!).
  const lfx2Payload = concatBytes([
    u32be(0),
    u32be(16),
    descObj("Lefx", [
      ["masterFXSwitch", "bool", descBool(true)],
      ["SoFi", "Objc", descObj("SoFi", [
        ["enab", "bool", descBool(true)],
        ["present", "bool", descBool(true)],
        ["Md  ", "enum", descEnum("BlnM", "Nrml")],
        ["Opct", "UntF", descUntF("#Prc", 100)],
        ["Clr ", "Objc", descRgb(30, 220, 60)],
      ])],
      ["DrSh", "Objc", descObj("DrSh", [
        ["enab", "bool", descBool(false)],
        ["Ckmt", "UntF", descUntF("#Prc", 15)],
      ])],
    ]),
  ]);
  const psd = injectLayerAdditionalBlock(basePsd, 5, "lfx2", lfx2Payload);
  const decoded = decodePsdImage(psd, readPsd);
  // First "Label" at (2, 2) stays black (0, 0, 0); second "Label" at (8, 8) gets green (30, 220, 60).
  const firstIdx = (2 * w + 2) * 4;
  const secondIdx = (8 * w + 8) * 4;
  assert.equal(decoded.data[firstIdx], 0);
  assert.equal(decoded.data[firstIdx + 1], 0);
  assert.equal(decoded.data[secondIdx], 30);
  assert.equal(decoded.data[secondIdx + 1], 220);
  assert.equal(decoded.data[secondIdx + 2], 60);
});

test("extractPsdPatterns recovers Patt block even after a corrupt/misaligned preceding global block", () => {
  const basePsd = writePsdUint8Array({
    width: 4,
    height: 4,
    imageData: solidRgba(4, 4, 0, 0, 0, 255),
    children: [{ name: "L", top: 0, left: 0, bottom: 4, right: 4, imageData: solidRgba(4, 4, 0, 0, 0, 255) }],
  });
  const patRec = buildPatternRecord({
    id: "after-corrupt",
    name: "Resilient Silver",
    width: 2,
    height: 2,
    rgba: solidRgba(2, 2, 212, 216, 222, 255).data,
  });

  // Inject a preceding bogus block with 3 bytes of non-zero trailing garbage (breaking strict offset walking),
  // followed by a valid `8BIMPatt` block!
  const bogusAndPatt = concatBytes([
    asciiBytes("8BIMXXXX"),
    u32be(999999), // bogus length exceeding section -> forces structured walker to stop
    new Uint8Array([0xaa, 0xbb, 0xcc]),
    asciiBytes("8BIMPatt"),
    u32be(patRec.byteLength),
    patRec,
  ]);
  const dv = new DataView(basePsd.buffer, basePsd.byteOffset, basePsd.byteLength);
  let off = 26;
  off += 4 + dv.getUint32(off, false);
  off += 4 + dv.getUint32(off, false);
  const lmiLenOff = off;
  const lmiLen = dv.getUint32(off, false);
  const lmiEnd = off + 4 + lmiLen;
  const spliced = concatBytes([basePsd.subarray(0, lmiEnd), bogusAndPatt, basePsd.subarray(lmiEnd)]);
  new DataView(spliced.buffer).setUint32(lmiLenOff, lmiLen + bogusAndPatt.byteLength, false);

  const store = extractPsdPatterns(spliced);
  const hit = resolvePsdPattern(store, { id: "AFTER-CORRUPT" }); // also tests case-insensitive ID match
  assert.ok(hit, "fallback scanner should still find Patt after a corrupt preceding global block");
  assert.equal(hit.data[0], 212);
  assert.equal(hit.data[1], 216);
  assert.equal(hit.data[2], 222);
});

test("corrupt lfx2 descriptor emits a visible warning instead of failing silently", () => {
  const basePsd = writePsdUint8Array({
    width: 8,
    height: 8,
    imageResources: { versionInfo: { version: 1, hasRealMergedData: false, writerName: "PS", readerName: "PS", fileVersion: 1 } },
    imageData: solidRgba(8, 8, 255, 255, 255, 255),
    children: [
      { name: "BrokenFX", top: 0, left: 0, bottom: 8, right: 8, imageData: solidRgba(8, 8, 10, 10, 10, 255) },
    ],
  });
  // Valid fxVersion=0, invalid descriptor version=99 -> must warn, never crash or stay silent.
  const badLfx2 = concatBytes([u32be(0), u32be(99), new Uint8Array(8)]);
  const psd = injectLayerAdditionalBlock(basePsd, 0, "lfx2", badLfx2);

  const decoded = decodePsdImage(psd, readPsd);
  assert.equal(decoded.source, "layers");
  assert.ok(decoded.warnings.some((w) => /BrokenFX.*lfx2/i.test(w)));
});

test("inspectPsdHeader + scanPsdLayerDescriptors read layers stored in global Lr16 block (16-bit PSD layout)", () => {
  const basePsd = writePsdUint8Array({
    width: 8,
    height: 8,
    imageResources: { versionInfo: { version: 1, hasRealMergedData: false, writerName: "PS", readerName: "PS", fileVersion: 1 } },
    imageData: solidRgba(8, 8, 255, 255, 255, 255),
    children: [
      { name: "Styled16", top: 0, left: 0, bottom: 8, right: 8, imageData: solidRgba(8, 8, 0, 0, 0, 255) },
    ],
  });
  const lfx2Payload = concatBytes([
    u32be(0),
    u32be(16),
    descObj("Lefx", [
      ["masterFXSwitch", "bool", descBool(true)],
      ["SoFi", "Objc", descObj("SoFi", [
        ["enab", "bool", descBool(true)],
        ["present", "bool", descBool(true)],
        ["Md  ", "enum", descEnum("BlnM", "Nrml")],
        ["Opct", "UntF", descUntF("#Prc", 100)],
        ["Clr ", "Objc", descRgb(180, 190, 200)],
      ])],
      ["DrSh", "Objc", descObj("DrSh", [
        ["enab", "bool", descBool(false)],
        ["Ckmt", "UntF", descUntF("#Prc", 10)],
      ])],
    ]),
  ]);
  const styled8 = injectLayerAdditionalBlock(basePsd, 0, "lfx2", lfx2Payload);

  // Move Layer Info payload out of the main section (layerInfoLen = 0) into a global `Lr16` block.
  const dv = new DataView(styled8.buffer, styled8.byteOffset, styled8.byteLength);
  let off = 26;
  off += 4 + dv.getUint32(off, false); // Color Mode Data
  off += 4 + dv.getUint32(off, false); // Image Resources
  const lmiStart = off;
  const lmiLen = dv.getUint32(lmiStart, false);
  const lmiEnd = lmiStart + 4 + lmiLen;
  const layerInfoLen = dv.getUint32(lmiStart + 4, false);
  const layerInfoBytes = styled8.subarray(lmiStart + 8, lmiStart + 8 + layerInfoLen);
  const pad = layerInfoBytes.byteLength & 1;
  const lr16Block = concatBytes([
    asciiBytes("8BIMLr16"),
    u32be(layerInfoBytes.byteLength),
    layerInfoBytes,
    new Uint8Array(pad),
  ]);
  // New LMI: empty main Layer Info (0) + empty Global Mask (0) + `Lr16` block
  const newLmiBody = concatBytes([u32be(0), u32be(0), lr16Block]);
  const psd16Layout = concatBytes([
    styled8.subarray(0, lmiStart),
    u32be(newLmiBody.byteLength),
    newLmiBody,
    styled8.subarray(lmiEnd),
  ]);

  const header = inspectPsdHeader(psd16Layout);
  assert.ok(header.layerInfoStart > 0 && header.layerInfoEnd > header.layerInfoStart, "inspectPsdHeader locates Lr16 body");
  assert.equal(Math.abs(header.layerCount), 1);

  const decoded = decodePsdImage(psd16Layout, readPsd);
  assert.equal(decoded.source, "layers");
  assert.equal(decoded.data[0], 180);
  assert.equal(decoded.data[1], 190);
  assert.equal(decoded.data[2], 200);
});

test("gradient stop locations divide by 4096 regardless of Intr smoothness", () => {
  const w = 16;
  const h = 4;
  const basePsd = writePsdUint8Array({
    width: w,
    height: h,
    imageResources: { versionInfo: { version: 1, hasRealMergedData: false, writerName: "PS", readerName: "PS", fileVersion: 1 } },
    imageData: solidRgba(w, h, 255, 255, 255, 255),
    children: [
      { name: "GradBox", top: 0, left: 0, bottom: h, right: w, imageData: solidRgba(w, h, 0, 0, 0, 255) },
    ],
  });
  // Horizontal linear gradient (angle 0°) at 50% smoothness (Intr = 2048):
  // stop 0 (red) at Lctn=0, stop 1 (green) at Lctn=2048 (50%), stop 2 (blue) at Lctn=4096 (100%).
  const lfx2Payload = concatBytes([
    u32be(0),
    u32be(16),
    descObj("Lefx", [
      ["masterFXSwitch", "bool", descBool(true)],
      ["GrFl", "Objc", descObj("GrFl", [
        ["enab", "bool", descBool(true)],
        ["present", "bool", descBool(true)],
        ["Md  ", "enum", descEnum("BlnM", "Nrml")],
        ["Opct", "UntF", descUntF("#Prc", 100)],
        ["Type", "enum", descEnum("GrdT", "Lnr ")],
        ["Angl", "UntF", descUntF("#Ang", 0)],
        ["Scl ", "UntF", descUntF("#Prc", 100)],
        ["Algn", "bool", descBool(true)],
        ["Grad", "Objc", descObj("Grdn", [
          ["Nm  ", "TEXT", descText("HalfSmooth")],
          ["GrdF", "enum", descEnum("GrdF", "CstS")],
          ["Intr", "doub", f64be(2048)],
          ["Clrs", "VlLs", descList([
            ["Objc", descObj("Clrt", [["Clr ", "Objc", descRgb(255, 0, 0)], ["Type", "enum", descEnum("Clry", "UsrS")], ["Lctn", "long", i32be(0)], ["Mdpn", "long", i32be(50)]])],
            ["Objc", descObj("Clrt", [["Clr ", "Objc", descRgb(0, 255, 0)], ["Type", "enum", descEnum("Clry", "UsrS")], ["Lctn", "long", i32be(2048)], ["Mdpn", "long", i32be(50)]])],
            ["Objc", descObj("Clrt", [["Clr ", "Objc", descRgb(0, 0, 255)], ["Type", "enum", descEnum("Clry", "UsrS")], ["Lctn", "long", i32be(4096)], ["Mdpn", "long", i32be(50)]])],
          ])],
          ["Trns", "VlLs", descList([
            ["Objc", descObj("TrnS", [["Opct", "UntF", descUntF("#Prc", 100)], ["Lctn", "long", i32be(0)], ["Mdpn", "long", i32be(50)]])],
            ["Objc", descObj("TrnS", [["Opct", "UntF", descUntF("#Prc", 100)], ["Lctn", "long", i32be(4096)], ["Mdpn", "long", i32be(50)]])],
          ])],
        ])],
      ])],
    ]),
  ]);
  const psd = injectLayerAdditionalBlock(basePsd, 0, "lfx2", lfx2Payload);
  const decoded = decodePsdImage(psd, readPsd);
  // At x=8 (midpoint), green should dominate (if Lctn had been divided by Intr=2048, x=8 would already be clamped to blue!).
  const midIdx = (1 * w + 8) * 4;
  assert.ok(decoded.data[midIdx + 1] > 180 && decoded.data[midIdx + 2] < 80, `midpoint should be green, got rgb(${decoded.data[midIdx]},${decoded.data[midIdx + 1]},${decoded.data[midIdx + 2]})`);
  // At x=15 (right edge), blue should dominate!
  const endIdx = (1 * w + 15) * 4;
  assert.ok(decoded.data[endIdx + 2] > 200 && decoded.data[endIdx + 1] < 80, `right edge should be blue, got rgb(${decoded.data[endIdx]},${decoded.data[endIdx + 1]},${decoded.data[endIdx + 2]})`);
});
