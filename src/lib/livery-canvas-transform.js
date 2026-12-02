/*
 * Shared 2D affine transform math for Livery Canvas items.
 *
 * Used by both the offscreen worker (Canvas2D drawing and clip stats) and
 * LiveryCanvasStage (hit-testing, selection polygon, and handle drags) so
 * rendered pixels and interaction geometry never drift apart.
 *
 * Matrix order: T(cx, cy) · R(rotation) · F(flipX, flipY) · K(skew) · S.
 * Flip sits outside skew so mirroring an item (toggling flipX) mirrors its
 * slanted silhouette along with its pixels without negating `skew`.
 */

export const MAX_SKEW_DEG = 60;
export const MAX_SKEW_RAD = (MAX_SKEW_DEG * Math.PI) / 180;

export const HANDLE_AXES = {
  nw: [-1, -1],
  ne: [1, -1],
  se: [1, 1],
  sw: [-1, 1],
  n: [0, -1],
  e: [1, 0],
  s: [0, 1],
  w: [-1, 0],
};

export const CORNER_HANDLES = ["nw", "ne", "se", "sw"];
export const EDGE_HANDLES = ["n", "e", "s", "w"];

export function clampSkew(radians) {
  const number = Number(radians);
  if (!Number.isFinite(number)) return 0;
  return Math.min(MAX_SKEW_RAD, Math.max(-MAX_SKEW_RAD, number));
}

export function itemBox(item, sheet) {
  const t = item.uvTransform;
  return {
    cx: t.u * sheet.width,
    cy: t.v * sheet.height,
    w: t.width * sheet.width,
    h: t.height * sheet.height,
    rotation: Number.isFinite(t.rotation) ? t.rotation : 0,
    flipX: t.flipX === true,
    flipY: t.flipY === true,
    skew: clampSkew(t.skew),
  };
}

/** Returns the 2x3 Canvas2D `transform(a, b, c, d, e, f)` coefficients for T · R · F · K. */
export function itemMatrix(box) {
  const rot = Number.isFinite(box.rotation) ? box.rotation : 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const sx = box.flipX ? -1 : 1;
  const sy = box.flipY ? -1 : 1;
  const sh = Math.tan(clampSkew(box.skew));
  return {
    a: cos * sx,
    b: sin * sx,
    c: cos * sx * sh - sin * sy,
    d: sin * sx * sh + cos * sy,
    e: box.cx,
    f: box.cy,
  };
}

export function toSheet(local, box) {
  const m = itemMatrix(box);
  return {
    x: m.a * local.x + m.c * local.y + m.e,
    y: m.b * local.x + m.d * local.y + m.f,
  };
}

export function toLocal(point, box) {
  const rot = Number.isFinite(box.rotation) ? box.rotation : 0;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const sx = box.flipX ? -1 : 1;
  const sy = box.flipY ? -1 : 1;
  const sh = Math.tan(clampSkew(box.skew));
  const dx = point.x - box.cx;
  const dy = point.y - box.cy;
  // Undo R, then F, then K.
  const fx = dx * cos + dy * sin;
  const fy = -dx * sin + dy * cos;
  const kx = sx * fx;
  const ky = sy * fy;
  return {
    x: kx - sh * ky,
    y: ky,
  };
}

export function hitBox(box, point) {
  if (!(box.w > 0) || !(box.h > 0)) return false;
  const local = toLocal(point, box);
  return Math.abs(local.x) <= box.w / 2 && Math.abs(local.y) <= box.h / 2;
}

export function boxCorners(box) {
  return CORNER_HANDLES.map((id) => {
    const [hx, hy] = HANDLE_AXES[id];
    return toSheet({ x: (hx * box.w) / 2, y: (hy * box.h) / 2 }, box);
  });
}

export function boxHandles(box, { lockAspect = true, rotateGap = 26 } = {}) {
  const make = (id) => {
    const [hx, hy] = HANDLE_AXES[id];
    const point = toSheet({ x: (hx * box.w) / 2, y: (hy * box.h) / 2 }, box);
    return { id, hx, hy, x: point.x, y: point.y };
  };
  const corners = CORNER_HANDLES.map(make);
  const edges = lockAspect ? [] : EDGE_HANDLES.map(make);
  const rot = Number.isFinite(box.rotation) ? box.rotation : 0;
  const topLocalY = box.flipY ? box.h / 2 : -box.h / 2;
  const topMid = toSheet({ x: 0, y: topLocalY }, box);
  // Outward normal of the visual top edge in sheet space (Canvas Y-down).
  const nx = Math.sin(rot);
  const ny = -Math.cos(rot);
  const rotate = { x: topMid.x + nx * rotateGap, y: topMid.y + ny * rotateGap };
  return { corners, edges, topMid, rotate };
}

export function handleCursor(handleId, box) {
  const axes = HANDLE_AXES[handleId];
  if (!axes) return "grab";
  const [hx, hy] = axes;
  const point = toSheet({ x: (hx * box.w) / 2, y: (hy * box.h) / 2 }, box);
  const angle = Math.atan2(point.y - box.cy, point.x - box.cx);
  const sector = Math.round(angle / (Math.PI / 4));
  const mod = ((sector % 4) + 4) % 4;
  return ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][mod];
}

/**
 * Resizes a box from one of the 8 corner/edge handles.
 * Keeps the opposite corner/edge fixed in sheet space (or the centre when
 * `fromCenter` is true), even under arbitrary rotation, flips, and skew.
 */
export function resizeFromHandle(startBox, handleId, pointerSheet, options = {}) {
  const axes = HANDLE_AXES[handleId];
  if (!axes) return null;
  const [hx, hy] = axes;
  const minSize = Number.isFinite(options.minSize) && options.minSize > 0 ? options.minSize : 2;
  const maxSize = Number.isFinite(options.maxSize) && options.maxSize > minSize ? options.maxSize : Infinity;
  const corner = hx !== 0 && hy !== 0;
  const proportional = corner && options.proportional !== false;
  const fromCenter = options.fromCenter === true;

  const p = toLocal(pointerSheet, startBox);
  const startW = Math.max(1e-6, startBox.w);
  const startH = Math.max(1e-6, startBox.h);
  const clampSize = (value) => Math.min(maxSize, Math.max(minSize, value));

  let newW = startW;
  let newH = startH;

  if (fromCenter) {
    if (proportional) {
      const denom = startW * startW + startH * startH;
      const scale = ((2 * p.x) * (hx * startW) + (2 * p.y) * (hy * startH)) / denom;
      const minScale = Math.max(minSize / startW, minSize / startH);
      const maxScale = Math.min(maxSize / startW, maxSize / startH);
      const clamped = Math.min(maxScale, Math.max(minScale, scale));
      newW = startW * clamped;
      newH = startH * clamped;
    } else {
      if (hx !== 0) newW = clampSize(2 * hx * p.x);
      if (hy !== 0) newH = clampSize(2 * hy * p.y);
    }
    return { cx: startBox.cx, cy: startBox.cy, w: newW, h: newH };
  }

  const anchorX = (-hx * startW) / 2;
  const anchorY = (-hy * startH) / 2;
  const dx = p.x - anchorX;
  const dy = p.y - anchorY;

  if (proportional) {
    const denom = startW * startW + startH * startH;
    const scale = (dx * (hx * startW) + dy * (hy * startH)) / denom;
    const minScale = Math.max(minSize / startW, minSize / startH);
    const maxScale = Math.min(maxSize / startW, maxSize / startH);
    const clamped = Math.min(maxScale, Math.max(minScale, scale));
    newW = startW * clamped;
    newH = startH * clamped;
  } else {
    if (hx !== 0) newW = clampSize(hx * dx);
    if (hy !== 0) newH = clampSize(hy * dy);
  }

  // Because toSheet is affine (cx + L(local)), shifting the local centre by
  // ((newW - startW) * hx / 2, (newH - startH) * hy / 2) keeps the opposite
  // anchor pinned at its exact original sheet coordinate.
  const center = toSheet(
    {
      x: ((newW - startW) * hx) / 2,
      y: ((newH - startH) * hy) / 2,
    },
    startBox,
  );

  return { cx: center.x, cy: center.y, w: newW, h: newH };
}
