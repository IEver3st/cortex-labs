/**
 * Pure-JS Photoshop color, blend, pattern tiling, gradient, distance-transform,
 * blur, layer-effects (`lfx2`/`lmfx`/`lrFX`), and adjustment-layer renderer.
 *
 * Works deterministically in Web Workers, the main thread, and plain Node
 * tests with no DOM dependency. All geometry runs at tight layer bounds
 * (padded by the max active effect radius) to keep 4K PSDs fast and bounded
 * in memory.
 */

import { resolvePsdPattern } from "./psd-patterns.js";

function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

function clamp255(v) {
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

/** Converts any ag-psd Color descriptor (RGB, FRGB, HSB, CMYK, Gray, Lab) to [r, g, b] in 0..255. */
export function psdColorToRgb(color) {
  if (!color || typeof color !== "object") return [0, 0, 0];

  if (Number.isFinite(color.r) && Number.isFinite(color.g) && Number.isFinite(color.b)) {
    return [clamp255(color.r), clamp255(color.g), clamp255(color.b)];
  }
  if (Number.isFinite(color.fr) && Number.isFinite(color.fg) && Number.isFinite(color.fb)) {
    return [
      clamp255(clamp01(color.fr) * 255),
      clamp255(clamp01(color.fg) * 255),
      clamp255(clamp01(color.fb) * 255),
    ];
  }
  if (Number.isFinite(color.h) && Number.isFinite(color.s) && Number.isFinite(color.b)) {
    const hRaw = color.h > 1 ? color.h / 360 : color.h;
    const h = ((hRaw % 1) + 1) % 1;
    const scale = Math.max(color.s, color.b) > 1 ? 100 : 1;
    const s = clamp01(color.s / scale);
    const v = clamp01(color.b / scale);
    const i = Math.floor(h * 6);
    const f = h * 6 - i;
    const p = v * (1 - s);
    const q = v * (1 - f * s);
    const t = v * (1 - (1 - f) * s);
    let r = v;
    let g = t;
    let b = p;
    switch (i % 6) {
      case 0: r = v; g = t; b = p; break;
      case 1: r = q; g = v; b = p; break;
      case 2: r = p; g = v; b = t; break;
      case 3: r = p; g = q; b = v; break;
      case 4: r = t; g = p; b = v; break;
      case 5: r = v; g = p; b = q; break;
    }
    return [clamp255(r * 255), clamp255(g * 255), clamp255(b * 255)];
  }
  if (Number.isFinite(color.c) && Number.isFinite(color.m) && Number.isFinite(color.y) && Number.isFinite(color.k)) {
    // Descriptor CMYK uses 0..100 ink percentages; legacy lrFX uses 0..255 inverted values.
    if (Math.max(color.c, color.m, color.y, color.k) > 100) {
      return [
        clamp255((color.c * color.k) / 255),
        clamp255((color.m * color.k) / 255),
        clamp255((color.y * color.k) / 255),
      ];
    }
    const c = clamp01(color.c / 100);
    const m = clamp01(color.m / 100);
    const y = clamp01(color.y / 100);
    const k = clamp01(color.k / 100);
    return [
      clamp255(255 * (1 - c) * (1 - k)),
      clamp255(255 * (1 - m) * (1 - k)),
      clamp255(255 * (1 - y) * (1 - k)),
    ];
  }
  if (Number.isFinite(color.l) && Number.isFinite(color.a) && Number.isFinite(color.b)) {
    const unitScale = color.l <= 1 && Math.abs(color.a) <= 1 && Math.abs(color.b) <= 1;
    const L = unitScale ? color.l * 100 : color.l;
    const a = unitScale ? color.a * 128 : color.a;
    const b = unitScale ? color.b * 128 : color.b;
    const fy = (L + 16) / 116;
    const fx = a / 500 + fy;
    const fz = fy - b / 200;
    const inv = (t) => (t > 0.206893034 ? t * t * t : (t - 16 / 116) / 7.787);
    const x = 0.95047 * inv(fx);
    const y = 1.0 * inv(fy);
    const z = 1.08883 * inv(fz);
    const linToSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055);
    const rl = 3.2406 * x - 1.5372 * y - 0.4986 * z;
    const gl = -0.9689 * x + 1.8758 * y + 0.0415 * z;
    const bl = 0.0557 * x - 0.2040 * y + 1.0570 * z;
    return [clamp255(linToSrgb(rl) * 255), clamp255(linToSrgb(gl) * 255), clamp255(linToSrgb(bl) * 255)];
  }
  if (Number.isFinite(color.k)) {
    const frac = color.k > 100 ? clamp01(color.k / 255) : clamp01(color.k / 100);
    const v = clamp255(255 * (1 - frac));
    return [v, v, v];
  }
  return [0, 0, 0];
}

/** Converts an ag-psd UnitsValue or numeric size to document pixels. */
export function unitsToPixels(val, ppi = 72) {
  if (val == null) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  const num = Number(val.value);
  if (!Number.isFinite(num)) return 0;
  const safePpi = Number.isFinite(ppi) && ppi > 0 ? ppi : 72;
  switch (val.units) {
    case "Pixels":
    case "None":
    default:
      return num;
    case "Points":
      return (num * safePpi) / 72;
    case "Inches":
      return num * safePpi;
    case "Millimeters":
      return (num * safePpi) / 25.4;
    case "Centimeters":
      return (num * safePpi) / 2.54;
    case "Picas":
      return (num * safePpi) / 6;
  }
}

/* ─── Pure-JS Photoshop Blend Modes ─── */

function lum(r, g, b) {
  return 0.3 * r + 0.59 * g + 0.11 * b;
}

function clipColor(r, g, b) {
  const l = lum(r, g, b);
  const n = Math.min(r, g, b);
  const x = Math.max(r, g, b);
  let nr = r;
  let ng = g;
  let nb = b;
  if (n < 0) {
    const d = l - n;
    if (d > 1e-6) {
      nr = l + ((nr - l) * l) / d;
      ng = l + ((ng - l) * l) / d;
      nb = l + ((nb - l) * l) / d;
    }
  }
  if (x > 1) {
    const d = x - l;
    if (d > 1e-6) {
      nr = l + ((nr - l) * (1 - l)) / d;
      ng = l + ((ng - l) * (1 - l)) / d;
      nb = l + ((nb - l) * (1 - l)) / d;
    }
  }
  return [clamp01(nr), clamp01(ng), clamp01(nb)];
}

function setLum(r, g, b, l) {
  const d = l - lum(r, g, b);
  return clipColor(r + d, g + d, b + d);
}

function sat(r, g, b) {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

function setSat(r, g, b, s) {
  const arr = [
    { c: r, i: 0 },
    { c: g, i: 1 },
    { c: b, i: 2 },
  ].sort((a, b2) => a.c - b2.c);
  if (arr[2].c > arr[0].c) {
    arr[1].c = ((arr[1].c - arr[0].c) * s) / (arr[2].c - arr[0].c);
    arr[2].c = s;
  } else {
    arr[1].c = 0;
    arr[2].c = 0;
  }
  arr[0].c = 0;
  const out = [0, 0, 0];
  out[arr[0].i] = arr[0].c;
  out[arr[1].i] = arr[1].c;
  out[arr[2].i] = arr[2].c;
  return out;
}

function blendChannel(mode, b, s) {
  switch (mode) {
    case "darken": return Math.min(b, s);
    case "multiply": return b * s;
    case "color burn": return b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s);
    case "linear burn": return Math.max(0, b + s - 1);
    case "lighten": return Math.max(b, s);
    case "screen": return b + s - b * s;
    case "color dodge": return b <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s));
    case "linear dodge": return Math.min(1, b + s);
    case "overlay": return b <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s);
    case "soft light": {
      if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
      const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
      return b + (2 * s - 1) * (d - b);
    }
    case "hard light": return s <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s);
    case "vivid light":
      return s <= 0.5
        ? (s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / (2 * s)))
        : (s >= 1 ? 1 : Math.min(1, b / (2 * (1 - s))));
    case "linear light": return clamp01(b + 2 * s - 1);
    case "pin light": return s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1);
    case "hard mix": return b + s >= 1 ? 1 : 0;
    case "difference": return Math.abs(b - s);
    case "exclusion": return b + s - 2 * b * s;
    case "subtract": return Math.max(0, b - s);
    case "divide": return s <= 0 ? 1 : Math.min(1, b / s);
    default: return s;
  }
}

function blendRgb(mode, br, bg, bb, sr, sg, sb) {
  if (mode === "normal" || mode === "dissolve" || mode === "pass through") {
    return [sr, sg, sb];
  }
  if (mode === "darker color") {
    return lum(sr, sg, sb) < lum(br, bg, bb) ? [sr, sg, sb] : [br, bg, bb];
  }
  if (mode === "lighter color") {
    return lum(sr, sg, sb) > lum(br, bg, bb) ? [sr, sg, sb] : [br, bg, bb];
  }
  if (mode === "hue") {
    const [hr, hg, hb] = setSat(sr, sg, sb, sat(br, bg, bb));
    return setLum(hr, hg, hb, lum(br, bg, bb));
  }
  if (mode === "saturation") {
    const [hr, hg, hb] = setSat(br, bg, bb, sat(sr, sg, sb));
    return setLum(hr, hg, hb, lum(br, bg, bb));
  }
  if (mode === "color") {
    return setLum(sr, sg, sb, lum(br, bg, bb));
  }
  if (mode === "luminosity") {
    return setLum(br, bg, bb, lum(sr, sg, sb));
  }
  return [
    blendChannel(mode, br, sr),
    blendChannel(mode, bg, sg),
    blendChannel(mode, bb, sb),
  ];
}

/**
 * Composites `src` onto `dst` using Photoshop blend modes.
 * - `placement = "over"`: standard Porter-Duff source-over
 * - `placement = "atop"`: preserves `dst` alpha (for interior effects & clipping)
 * - `placement = "under"`: draws `src` behind `dst` (destination-over)
 */
export function blendRgbaBuffers(
  dst,
  dstW,
  dstH,
  src,
  srcX,
  srcY,
  srcW,
  srcH,
  { opacity = 1, blendMode = "normal", placement = "over", backdrop = null } = {},
) {
  const op = clamp01(opacity);
  if (op <= 0 || srcW <= 0 || srcH <= 0) return;
  const mode = String(blendMode || "normal").toLowerCase();
  const isNormal = mode === "normal" || mode === "dissolve" || mode === "pass through";

  const x0 = Math.max(0, srcX);
  const y0 = Math.max(0, srcY);
  const x1 = Math.min(dstW, srcX + srcW);
  const y1 = Math.min(dstH, srcY + srcH);
  if (x0 >= x1 || y0 >= y1) return;

  for (let y = y0; y < y1; y += 1) {
    const sy = y - srcY;
    for (let x = x0; x < x1; x += 1) {
      const si = (sy * srcW + (x - srcX)) * 4;
      const sa = (src[si + 3] / 255) * op;
      if (sa <= 0) continue;

      const di = (y * dstW + x) * 4;
      const da = dst[di + 3] / 255;

      if (placement === "atop") {
        if (da <= 0) continue;
        const br = dst[di] / 255;
        const bg = dst[di + 1] / 255;
        const bb = dst[di + 2] / 255;
        const sr = src[si] / 255;
        const sg = src[si + 1] / 255;
        const sb = src[si + 2] / 255;
        const [cr, cg, cb] = isNormal ? [sr, sg, sb] : blendRgb(mode, br, bg, bb, sr, sg, sb);
        const inv = 1 - sa;
        dst[di] = clamp255((cr * sa + br * inv) * 255);
        dst[di + 1] = clamp255((cg * sa + bg * inv) * 255);
        dst[di + 2] = clamp255((cb * sa + bb * inv) * 255);
        continue;
      }

      if (placement === "under") {
        const outA = da + sa * (1 - da);
        if (outA <= 0) continue;
        const inv = (1 - da) * sa;
        dst[di] = clamp255((dst[di] * da + src[si] * inv) / outA);
        dst[di + 1] = clamp255((dst[di + 1] * da + src[si + 1] * inv) / outA);
        dst[di + 2] = clamp255((dst[di + 2] * da + src[si + 2] * inv) / outA);
        dst[di + 3] = clamp255(outA * 255);
        continue;
      }

      // placement === "over"
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;
      if ((da <= 0 && !backdrop) || isNormal) {
        const inv = (1 - sa) * da;
        dst[di] = clamp255((src[si] * sa + dst[di] * inv) / outA);
        dst[di + 1] = clamp255((src[si + 1] * sa + dst[di + 1] * inv) / outA);
        dst[di + 2] = clamp255((src[si + 2] * sa + dst[di + 2] * inv) / outA);
        dst[di + 3] = clamp255(outA * 255);
      } else {
        const br = dst[di] / 255;
        const bg = dst[di + 1] / 255;
        const bb = dst[di + 2] / 255;
        const sr = src[si] / 255;
        const sg = src[si + 1] / 255;
        const sb = src[si + 2] / 255;
        const under = backdrop ? (1 - da) * backdrop[di + 3] / 255 : 0;
        const coverage = da + under;
        const [cr, cg, cb] = under > 0
          ? blendRgb(mode,
              (br * da + under * backdrop[di] / 255) / coverage,
              (bg * da + under * backdrop[di + 1] / 255) / coverage,
              (bb * da + under * backdrop[di + 2] / 255) / coverage,
              sr, sg, sb)
          : blendRgb(mode, br, bg, bb, sr, sg, sb);
        const wBoth = sa * coverage;
        const wSrc = sa * (1 - coverage);
        const wDst = (1 - sa) * da;
        dst[di] = clamp255(((wSrc * sr + wDst * br + wBoth * cr) / outA) * 255);
        dst[di + 1] = clamp255(((wSrc * sg + wDst * bg + wBoth * cg) / outA) * 255);
        dst[di + 2] = clamp255(((wSrc * sb + wDst * bb + wBoth * cb) / outA) * 255);
        dst[di + 3] = clamp255(outA * 255);
      }
    }
  }
}

/* ─── Exact O(n) 2D Euclidean Distance Transform (Felzenszwalb & Huttenlocher) ─── */

const EDT_INF = 1e12;

function edt1d(f, n, out, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -EDT_INF;
  z[1] = EDT_INF;
  for (let q = 1; q < n; q += 1) {
    const fq = f[q];
    let s;
    while (true) {
      const vk = v[k];
      s = ((fq + q * q) - (f[vk] + vk * vk)) / (2 * (q - vk));
      if (s <= z[k] && k > 0) {
        k -= 1;
      } else {
        break;
      }
    }
    k += 1;
    v[k] = q;
    z[k] = s;
    z[k + 1] = EDT_INF;
  }
  k = 0;
  for (let q = 0; q < n; q += 1) {
    while (z[k + 1] < q) k += 1;
    const d = q - v[k];
    out[q] = d * d + f[v[k]];
  }
}

/**
 * Computes exact Euclidean distance to pixels where `targetMask[i] !== 0`.
 * Returns a `Float32Array(w * h)` with distance 0 on target pixels.
 */
export function computeEuclideanDistance(targetMask, w, h) {
  const n = w * h;
  const grid = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    grid[i] = targetMask[i] ? 0 : EDT_INF;
  }

  const maxDim = Math.max(w, h);
  const f = new Float32Array(maxDim);
  const d = new Float32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float32Array(maxDim + 1);

  // Columns
  for (let x = 0; x < w; x += 1) {
    for (let y = 0; y < h; y += 1) f[y] = grid[y * w + x];
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y += 1) grid[y * w + x] = d[y];
  }

  // Rows
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) f[x] = grid[row + x];
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x += 1) grid[row + x] = Math.sqrt(d[x]);
  }

  return grid;
}

/**
 * Computes signed distance from an anti-aliased alpha plane (`0..255`):
 * negative inside (`alpha >= 128`), positive outside (`alpha < 128`), with
 * sub-pixel edge precision on partial-alpha boundary pixels.
 */
function computeSignedDistance(alphaPlane, w, h, boxLeft, boxTop, sourceBounds) {
  const n = w * h;
  const insideMask = new Uint8Array(n);
  const outsideMask = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (alphaPlane[i] >= 128) insideMask[i] = 1;
    else outsideMask[i] = 1;
  }
  const distToInside = computeEuclideanDistance(insideMask, w, h);
  const distToOutside = computeEuclideanDistance(outsideMask, w, h);
  const outsideLeft = Math.min(0, sourceBounds.left - boxLeft) - 1;
  const outsideTop = Math.min(0, sourceBounds.top - boxTop) - 1;
  const outsideRight = Math.max(w, sourceBounds.left + sourceBounds.width - boxLeft);
  const outsideBottom = Math.max(h, sourceBounds.top + sourceBounds.height - boxTop);
  const sd = new Float32Array(n);
  for (let y = 0, i = 0; y < h; y += 1) {
    const vertical = Math.min(y - outsideTop, outsideBottom - y);
    for (let x = 0; x < w; x += 1, i += 1) {
      const a = alphaPlane[i];
      const inside = a >= 128;
      const distance = inside
        ? Math.min(distToOutside[i], x - outsideLeft, outsideRight - x, vertical)
        : distToInside[i];
      sd[i] = a > 0 && a < 255 && distance <= 1.5
        ? 0.5 - a / 255
        : (inside ? -1 : 1) * (distance - 0.5);
    }
  }
  return sd;
}

/* ─── Fast O(n) 3-Pass Separable Box Blur (Gaussian approximation) ─── */

function boxBlurH(src, dst, w, h, r) {
  const iarr = 1 / (r + r + 1);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let ti = row;
    let li = row;
    let ri = row + Math.min(r, w - 1);
    const fv = src[row];
    const lv = src[row + w - 1];
    let val = (r + 1) * fv;
    for (let j = 0; j < r; j += 1) val += src[row + Math.min(j, w - 1)];
    for (let j = 0; j <= r && j < w; j += 1) {
      val += src[Math.min(ri, row + w - 1)] - fv;
      ri += 1;
      dst[ti] = val * iarr;
      ti += 1;
    }
    for (let j = r + 1; j < w - r; j += 1) {
      val += src[ri] - src[li];
      ri += 1;
      li += 1;
      dst[ti] = val * iarr;
      ti += 1;
    }
    for (let j = Math.max(w - r, r + 1); j < w; j += 1) {
      val += lv - src[Math.min(li, row + w - 1)];
      li += 1;
      dst[ti] = val * iarr;
      ti += 1;
    }
  }
}

function boxBlurV(src, dst, w, h, r) {
  const iarr = 1 / (r + r + 1);
  for (let x = 0; x < w; x += 1) {
    let ti = x;
    let li = x;
    let ri = x + Math.min(r, h - 1) * w;
    const fv = src[x];
    const lv = src[x + (h - 1) * w];
    let val = (r + 1) * fv;
    for (let j = 0; j < r; j += 1) val += src[x + Math.min(j, h - 1) * w];
    for (let j = 0; j <= r && j < h; j += 1) {
      val += src[Math.min(ri, x + (h - 1) * w)] - fv;
      ri += w;
      dst[ti] = val * iarr;
      ti += w;
    }
    for (let j = r + 1; j < h - r; j += 1) {
      val += src[ri] - src[li];
      ri += w;
      li += w;
      dst[ti] = val * iarr;
      ti += w;
    }
    for (let j = Math.max(h - r, r + 1); j < h; j += 1) {
      val += lv - src[Math.min(li, x + (h - 1) * w)];
      li += w;
      dst[ti] = val * iarr;
      ti += w;
    }
  }
}

/** Blurs an 8-bit alpha plane using 3-pass separable box blur (~Gaussian). */
export function blurAlphaPlane(alpha, w, h, radius) {
  const r = Math.max(0, Math.round(radius));
  if (r <= 0 || w <= 0 || h <= 0) return new Uint8Array(alpha);
  const n = w * h;
  let a = new Float32Array(n);
  let b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) a[i] = alpha[i];

  // Convert approximate Photoshop blur size into 3 box-blur pass widths.
  const sigma = Math.max(0.5, radius * 0.42);
  const wIdeal = Math.sqrt((12 * sigma * sigma) / 3 + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl -= 1;
  wl = Math.max(1, wl);
  const wu = wl + 2;
  const mIdeal = (12 * sigma * sigma - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4);
  const m = Math.round(mIdeal);

  for (let pass = 0; pass < 3; pass += 1) {
    const passRadius = ((pass < m ? wl : wu) - 1) >> 1;
    if (passRadius <= 0) continue;
    boxBlurH(a, b, w, h, passRadius);
    boxBlurV(b, a, w, h, passRadius);
  }

  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) out[i] = clamp255(a[i]);
  return out;
}

/* ─── Pattern Tiler ─── */

function modPos(a, m) {
  const r = a % m;
  return r < 0 ? r + m : r;
}

/**
 * Renders a seamlessly tiled pattern into an RGBA buffer for document rect
 * `(rectX, rectY, width, height)`. Supports scale, rotation angle, phase,
 * and align origin with smooth bilinear sampling.
 */
export function renderPatternRgba(
  pattern,
  rectX,
  rectY,
  width,
  height,
  { scale = 1, angle = 0, phase = null, originX = 0, originY = 0 } = {},
) {
  const out = new Uint8ClampedArray(width * height * 4);
  if (!pattern || !pattern.data || pattern.width <= 0 || pattern.height <= 0 || width <= 0 || height <= 0) {
    return out;
  }

  const pw = pattern.width;
  const ph = pattern.height;
  const pData = pattern.data;
  const safeScale = Number.isFinite(scale) && scale > 0.001 ? scale : 1;
  const invScale = 1 / safeScale;
  const rad = ((Number(angle) || 0) * Math.PI) / 180;
  const pxOff = Number(phase?.x) || 0;
  const pyOff = Number(phase?.y) || 0;

  // Fast exact path for unscaled, unrotated pattern.
  if (Math.abs(safeScale - 1) < 1e-4 && Math.abs(rad) < 1e-4) {
    const ox = Math.round(originX + pxOff);
    const oy = Math.round(originY + pyOff);
    for (let y = 0; y < height; y += 1) {
      const sy = modPos(rectY + y - oy, ph);
      const srcRow = sy * pw;
      const dstRow = y * width * 4;
      for (let x = 0; x < width; x += 1) {
        const sx = modPos(rectX + x - ox, pw);
        const si = (srcRow + sx) * 4;
        const di = dstRow + x * 4;
        out[di] = pData[si];
        out[di + 1] = pData[si + 1];
        out[di + 2] = pData[si + 2];
        out[di + 3] = pData[si + 3];
      }
    }
    return out;
  }

  const cos = Math.cos(-rad) * invScale;
  const sin = Math.sin(-rad) * invScale;
  const ox = originX + pxOff;
  const oy = originY + pyOff;

  for (let y = 0; y < height; y += 1) {
    const dy = rectY + y - oy;
    const dstRow = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const dx = rectX + x - ox;
      const u = modPos(dx * cos - dy * sin, pw);
      const v = modPos(dx * sin + dy * cos, ph);

      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const x1 = (x0 + 1) % pw;
      const y1 = (y0 + 1) % ph;
      const fx = u - x0;
      const fy = v - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * pw + x0) * 4;
      const i10 = (y0 * pw + x1) * 4;
      const i01 = (y1 * pw + x0) * 4;
      const i11 = (y1 * pw + x1) * 4;
      const di = dstRow + x * 4;

      out[di] = clamp255(pData[i00] * w00 + pData[i10] * w10 + pData[i01] * w01 + pData[i11] * w11);
      out[di + 1] = clamp255(pData[i00 + 1] * w00 + pData[i10 + 1] * w10 + pData[i01 + 1] * w01 + pData[i11 + 1] * w11);
      out[di + 2] = clamp255(pData[i00 + 2] * w00 + pData[i10 + 2] * w10 + pData[i01 + 2] * w01 + pData[i11 + 2] * w11);
      out[di + 3] = clamp255(pData[i00 + 3] * w00 + pData[i10 + 3] * w10 + pData[i01 + 3] * w01 + pData[i11 + 3] * w11);
    }
  }
  return out;
}

/* ─── Gradient Renderer ─── */

function evalStops(stops, t, getVal, lerpVal) {
  if (!stops.length) return null;
  if (t <= stops[0].location) return getVal(stops[0]);
  const last = stops[stops.length - 1];
  if (t >= last.location) return getVal(last);
  for (let i = 0; i < stops.length - 1; i += 1) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t >= a.location && t <= b.location) {
      const span = b.location - a.location;
      if (span <= 1e-6) return getVal(b);
      let f = (t - a.location) / span;
      const mid = clamp01(Number.isFinite(a.midpoint) ? a.midpoint : 0.5);
      if (mid > 0.01 && mid < 0.99 && Math.abs(mid - 0.5) > 1e-3) {
        f = Math.pow(f, Math.log(0.5) / Math.log(mid));
      }
      return lerpVal(getVal(a), getVal(b), f);
    }
  }
  return getVal(last);
}

function buildGradientLut(gradient, reverse = false) {
  const lut = new Uint8ClampedArray(256 * 4);
  if (!gradient || gradient.type !== "solid") {
    for (let i = 0; i < 256; i += 1) {
      lut[i * 4] = i;
      lut[i * 4 + 1] = i;
      lut[i * 4 + 2] = i;
      lut[i * 4 + 3] = 255;
    }
    return lut;
  }

  const colorStops = [...(gradient.colorStops || [])]
    .map((s) => ({ location: clamp01(s.location), midpoint: s.midpoint ?? 0.5, rgb: psdColorToRgb(s.color) }))
    .sort((a, b) => a.location - b.location);
  const opacityStops = [...(gradient.opacityStops || [])]
    .map((s) => ({ location: clamp01(s.location), midpoint: s.midpoint ?? 0.5, opacity: clamp01(s.opacity ?? 1) }))
    .sort((a, b) => a.location - b.location);

  for (let i = 0; i < 256; i += 1) {
    const t = reverse ? 1 - i / 255 : i / 255;
    const rgb = evalStops(
      colorStops,
      t,
      (s) => s.rgb,
      (a, b, f) => [
        clamp255(a[0] + (b[0] - a[0]) * f),
        clamp255(a[1] + (b[1] - a[1]) * f),
        clamp255(a[2] + (b[2] - a[2]) * f),
      ],
    ) || [0, 0, 0];
    const op = evalStops(
      opacityStops,
      t,
      (s) => s.opacity,
      (a, b, f) => a + (b - a) * f,
    );
    lut[i * 4] = rgb[0];
    lut[i * 4 + 1] = rgb[1];
    lut[i * 4 + 2] = rgb[2];
    lut[i * 4 + 3] = clamp255((op ?? 1) * 255);
  }
  return lut;
}

/**
 * Renders a Photoshop gradient (linear, radial, angle, reflected, diamond)
 * into an RGBA buffer for document rect `(rectX, rectY, width, height)`.
 */
export function renderGradientRgba(
  gradient,
  rectX,
  rectY,
  width,
  height,
  { style = "linear", angle = 90, scale = 1, reverse = false, offset = null, bbox = null } = {},
) {
  const out = new Uint8ClampedArray(width * height * 4);
  if (!gradient || width <= 0 || height <= 0) return out;

  const lut = buildGradientLut(gradient, reverse);
  const bx = bbox ? bbox.left : rectX;
  const by = bbox ? bbox.top : rectY;
  const bw = Math.max(1, bbox ? bbox.width : width);
  const bh = Math.max(1, bbox ? bbox.height : height);
  const safeScale = Number.isFinite(scale) && scale > 0.01 ? scale : 1;
  const cx = bx + bw * (0.5 + (Number(offset?.x) || 0));
  const cy = by + bh * (0.5 + (Number(offset?.y) || 0));

  // Photoshop angle: 0° = right, 90° = up (screen -Y).
  const rad = ((Number(angle) || 0) * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = -Math.sin(rad);
  const halfProj = (Math.abs(ux) * bw + Math.abs(uy) * bh) * 0.5 * safeScale || 1;
  const radScale = Math.hypot(bw, bh) * 0.5 * safeScale || 1;

  const kind = String(style || "linear").toLowerCase();

  for (let y = 0; y < height; y += 1) {
    const dy = rectY + y - cy;
    const dstRow = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const dx = rectX + x - cx;
      let t = 0;
      if (kind === "radial") {
        t = Math.hypot(dx, dy) / radScale;
      } else if (kind === "reflected") {
        t = Math.abs(dx * ux + dy * uy) / halfProj;
      } else if (kind === "diamond") {
        const px = Math.abs(dx * ux + dy * uy);
        const py = Math.abs(-dx * uy + dy * ux);
        t = (px + py) / halfProj;
      } else if (kind === "angle") {
        const a = Math.atan2(-dy, dx) - rad;
        t = (((a / (2 * Math.PI)) % 1) + 1) % 1;
      } else {
        // linear
        t = 0.5 + (dx * ux + dy * uy) / (2 * halfProj);
      }
      const idx = clamp255(clamp01(t) * 255) * 4;
      const di = dstRow + x * 4;
      out[di] = lut[idx];
      out[di + 1] = lut[idx + 1];
      out[di + 2] = lut[idx + 2];
      out[di + 3] = lut[idx + 3];
    }
  }
  return out;
}

/* ─── Layer Effects (`lfx2` / `lmfx` / `lrFX`) ─── */

function isEffectActive(fx) {
  if (!fx || typeof fx !== "object") return false;
  if (fx.enabled === false || fx.opacity === 0) return false;
  if (fx.present === false) return false;
  return true;
}

function asArray(val) {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

/** True when a layer has at least one enabled Photoshop Layer Style. */
export function hasActiveEffects(effects) {
  if (!effects || effects.disabled) return false;
  if (asArray(effects.dropShadow).some(isEffectActive)) return true;
  if (asArray(effects.innerShadow).some(isEffectActive)) return true;
  if (isEffectActive(effects.outerGlow)) return true;
  if (isEffectActive(effects.innerGlow)) return true;
  if (asArray(effects.solidFill).some(isEffectActive)) return true;
  if (asArray(effects.gradientOverlay).some(isEffectActive)) return true;
  if (asArray(effects.patternOverlay).some(isEffectActive)) return true;
  if (asArray(effects.stroke).some(isEffectActive)) return true;
  if (isEffectActive(effects.bevel)) return true;
  if (isEffectActive(effects.satin)) return true;
  return false;
}

/** Computes required pixel padding around a layer's bounds for outward effects. */
export function computeEffectsPadding(effects, ppi = 72, includeInterior = false) {
  if (!effects || effects.disabled) return 0;
  let pad = 0;

  for (const s of asArray(effects.stroke)) {
    if (!isEffectActive(s)) continue;
    const sz = unitsToPixels(s.size, ppi);
    const pos = s.position || "outside";
    if (pos === "outside" || (includeInterior && pos === "inside")) pad = Math.max(pad, Math.ceil(sz) + 2);
    else if (pos === "center") pad = Math.max(pad, Math.ceil(sz * 0.5) + 2);
  }
  if (includeInterior) {
    for (const fx of [effects.innerGlow, ...asArray(effects.innerShadow)]) {
      if (!isEffectActive(fx)) continue;
      pad = Math.max(pad, Math.ceil(1.3 * unitsToPixels(fx.size, ppi) + Math.abs(unitsToPixels(fx.distance, ppi))) + 2);
    }
  }
  for (const ds of asArray(effects.dropShadow)) {
    if (!isEffectActive(ds)) continue;
    const sz = unitsToPixels(ds.size, ppi);
    const dist = unitsToPixels(ds.distance, ppi);
    pad = Math.max(pad, Math.ceil(sz * 1.3 + dist) + 2);
  }
  if (isEffectActive(effects.outerGlow)) {
    const sz = unitsToPixels(effects.outerGlow.size, ppi);
    pad = Math.max(pad, Math.ceil(sz * 1.3) + 2);
  }
  // Cap padding defensively to avoid runaway allocations on corrupted descriptors.
  return Math.min(pad, 256);
}

function makeSolidBuffer(w, h, rgb, alphaPlane = null) {
  const out = new Uint8ClampedArray(w * h * 4);
  const [r, g, b] = rgb;
  for (let i = 0, p = 0; i < out.length; i += 4, p += 1) {
    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
    out[i + 3] = alphaPlane ? alphaPlane[p] : 255;
  }
  return out;
}

function shiftAlphaPlane(src, w, h, dx, dy) {
  const sx = Math.round(dx);
  const sy = Math.round(dy);
  if (sx === 0 && sy === 0) return new Uint8Array(src);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const srcY = y - sy;
    if (srcY < 0 || srcY >= h) continue;
    const dstRow = y * w;
    const srcRow = srcY * w;
    for (let x = 0; x < w; x += 1) {
      const srcX = x - sx;
      if (srcX < 0 || srcX >= w) continue;
      out[dstRow + x] = src[srcRow + srcX];
    }
  }
  return out;
}

function dilateAlphaBySpread(alpha, sd, w, h, spreadPx) {
  if (spreadPx <= 0.25) return new Uint8Array(alpha);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i += 1) {
    const cov = clamp01(spreadPx - sd[i] + 0.5);
    out[i] = Math.max(alpha[i], clamp255(cov * 255));
  }
  return out;
}

/**
 * Renders a layer's interior pixels (already placed inside its padded box)
 * with all enabled Photoshop Layer Styles (`dropShadow`, `outerGlow`,
 * `patternOverlay`, `gradientOverlay`, `solidFill`, `innerGlow`,
 * `innerShadow`, `stroke`) in Photoshop's stacking order.
 *
 * Returns `{ data, left, top, width, height, behindEffects }` where:
 *  - `behindEffects` holds Drop Shadows and Outer Glows that should composite
 *    onto the backdrop using their own blend modes (e.g. `multiply` shadow)
 *    before the layer interior+stroke is drawn on top.
 *  - `data` holds the composited layer interior + interior overlays + stroke.
 */
export function renderLayerEffects({
  interiorRgba,
  shapeAlpha,
  boxLeft,
  boxTop,
  boxWidth,
  boxHeight,
  shapeBounds,
  docWidth,
  docHeight,
  readBackdrop = null,
  sourceBounds = { left: 0, top: 0, width: docWidth, height: docHeight },
  effects,
  fillOpacity = 1,
  patterns = null,
  globalAngle = 30,
  ppi = 72,
  warnings = null,
}) {
  const n = boxWidth * boxHeight;
  // Note: Photoshop writes top-level `lfx2['Scl ']` as `documentPPI / 72 * 100`
  // (e.g. 416.67% on every 300 PPI document) for cross-document style pasting,
  // while per-effect sizes and pattern scales are already in final document units.

  // Start with the layer's interior scaled by fillOpacity (fillOpacity does NOT
  // attenuate layer styles like Pattern Overlay, Color Overlay, Stroke, or Shadow).
  const out = new Uint8ClampedArray(n * 4);
  const fillOp = clamp01(fillOpacity);
  if (fillOp > 0 && interiorRgba) {
    for (let i = 0; i < out.length; i += 4) {
      out[i] = interiorRgba[i];
      out[i + 1] = interiorRgba[i + 1];
      out[i + 2] = interiorRgba[i + 2];
      out[i + 3] = fillOp >= 1 ? interiorRgba[i + 3] : clamp255(interiorRgba[i + 3] * fillOp);
    }
  }

  if (!effects || effects.disabled) {
    return { data: out, left: boxLeft, top: boxTop, width: boxWidth, height: boxHeight, behindEffects: [] };
  }

  // Lazy signed distance transform: computed once only if stroke, spread, or inner glow/shadow needs it.
  let sdCache = null;
  const getSd = () => {
    if (!sdCache) sdCache = computeSignedDistance(shapeAlpha, boxWidth, boxHeight, boxLeft, boxTop, sourceBounds);
    return sdCache;
  };

  const innerEffectAlpha = (size, choke, dx = 0, dy = 0) => {
    const spread = size * choke;
    const radius = size * (1 - choke);
    const sd = spread > 0.25 ? getSd() : null;
    const inverse = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      const coverage = sd ? clamp01(spread + sd[i] + 0.5) : 0;
      inverse[i] = Math.max(255 - shapeAlpha[i], clamp255(coverage * 255));
    }
    const sx = Math.round(dx);
    const sy = Math.round(dy);
    const pad = radius > 0.25 ? Math.min(256, Math.ceil(radius * 1.3) + 2) : 0;
    if (!pad && !sx && !sy) return inverse;
    const w = boxWidth + 2 * pad;
    const h = boxHeight + 2 * pad;
    const shifted = new Uint8Array(w * h).fill(255);
    const x0 = Math.max(-pad - sx, sourceBounds.left - boxLeft);
    const x1 = Math.min(boxWidth + pad - sx, sourceBounds.left + sourceBounds.width - boxLeft);
    const y0 = Math.max(-pad - sy, sourceBounds.top - boxTop);
    const y1 = Math.min(boxHeight + pad - sy, sourceBounds.top + sourceBounds.height - boxTop);
    for (let y = y0; y < y1; y += 1) {
      const sourceRow = Math.max(0, Math.min(boxHeight - 1, y)) * boxWidth;
      const destRow = (y + pad + sy) * w + pad + sx;
      for (let x = x0; x < x1; x += 1) {
        shifted[destRow + x] = inverse[sourceRow + Math.max(0, Math.min(boxWidth - 1, x))];
      }
    }
    if (!pad) return shifted;
    const blurred = blurAlphaPlane(shifted, w, h, radius);
    for (let y = 0; y < boxHeight; y += 1) {
      const start = (pad + y) * w + pad;
      inverse.set(blurred.subarray(start, start + boxWidth), y * boxWidth);
    }
    return inverse;
  };

  const behindEffects = [];

  // 1. Drop Shadows (bottom-to-top in array, rendered behind layer with own blendMode)
  for (const ds of asArray(effects.dropShadow)) {
    if (!isEffectActive(ds)) continue;
    const size = Math.max(0, unitsToPixels(ds.size, ppi));
    const dist = Math.max(0, unitsToPixels(ds.distance, ppi));
    const chokePct = clamp01((unitsToPixels(ds.choke, ppi) || 0) / 100);
    const angleDeg = ds.useGlobalLight ? (Number.isFinite(globalAngle) ? globalAngle : 30) : (Number(ds.angle) || 0);
    const rad = (angleDeg * Math.PI) / 180;
    const dx = -dist * Math.cos(rad);
    const dy = dist * Math.sin(rad);

    const spreadPx = size * chokePct;
    const blurPx = size * (1 - chokePct);
    const expanded = spreadPx > 0.25 ? dilateAlphaBySpread(shapeAlpha, getSd(), boxWidth, boxHeight, spreadPx) : shapeAlpha;
    const shifted = shiftAlphaPlane(expanded, boxWidth, boxHeight, dx, dy);
    const blurred = blurPx > 0.25 ? blurAlphaPlane(shifted, boxWidth, boxHeight, blurPx) : shifted;

    // Layer knocks out drop shadow by default (`layerConceals !== false`).
    if (ds.layerConceals !== false) {
      for (let i = 0; i < n; i += 1) {
        const a = shapeAlpha[i];
        if (a === 255) blurred[i] = 0;
        else if (a > 0) blurred[i] = clamp255((blurred[i] * (255 - a)) / 255);
      }
    }

    const rgb = psdColorToRgb(ds.color);
    behindEffects.push({
      data: makeSolidBuffer(boxWidth, boxHeight, rgb, blurred),
      left: boxLeft,
      top: boxTop,
      width: boxWidth,
      height: boxHeight,
      opacity: clamp01(ds.opacity ?? 0.75),
      blendMode: ds.blendMode || "multiply",
    });
  }

  // 2. Outer Glow (rendered behind layer)
  if (isEffectActive(effects.outerGlow)) {
    const og = effects.outerGlow;
    const size = Math.max(0, unitsToPixels(og.size, ppi));
    const chokePct = clamp01((unitsToPixels(og.choke, ppi) || 0) / 100);
    const spreadPx = size * chokePct;
    const blurPx = size * (1 - chokePct);
    const expanded = spreadPx > 0.25 ? dilateAlphaBySpread(shapeAlpha, getSd(), boxWidth, boxHeight, spreadPx) : shapeAlpha;
    const blurred = blurPx > 0.25 ? blurAlphaPlane(expanded, boxWidth, boxHeight, blurPx) : new Uint8Array(expanded);
    for (let i = 0; i < n; i += 1) {
      const a = shapeAlpha[i];
      if (a === 255) blurred[i] = 0;
      else if (a > 0) blurred[i] = clamp255((blurred[i] * (255 - a)) / 255);
    }
    const rgb = psdColorToRgb(og.color);
    behindEffects.push({
      data: makeSolidBuffer(boxWidth, boxHeight, rgb, blurred),
      left: boxLeft,
      top: boxTop,
      width: boxWidth,
      height: boxHeight,
      opacity: clamp01(og.opacity ?? 0.75),
      blendMode: og.blendMode || "screen",
    });
  }

  // Helper to composite an interior overlay onto `out` clipped by `shapeAlpha`.
  // Unlike `placement: "atop"`, this uses `shapeAlpha` (not `out` alpha) so
  // interior overlays still appear at full strength even when `fillOpacity === 0`!
  const applyInteriorOverlay = (overlayRgba, opacity, blendMode) => {
    const op = clamp01(opacity);
    if (op <= 0) return;
    const mode = String(blendMode || "normal").toLowerCase();
    const isNormal = mode === "normal" || mode === "dissolve";
    for (let i = 0, p = 0; i < out.length; i += 4, p += 1) {
      const maskA = shapeAlpha[p] / 255;
      if (maskA <= 0) continue;
      const sa = (overlayRgba[i + 3] / 255) * op * maskA;
      if (sa <= 0) continue;
      const da = out[i + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;
      if ((da <= 0 && !backdrop) || isNormal) {
        const inv = (1 - sa) * da;
        out[i] = clamp255((overlayRgba[i] * sa + out[i] * inv) / outA);
        out[i + 1] = clamp255((overlayRgba[i + 1] * sa + out[i + 1] * inv) / outA);
        out[i + 2] = clamp255((overlayRgba[i + 2] * sa + out[i + 2] * inv) / outA);
        out[i + 3] = clamp255(Math.min(shapeAlpha[p], outA * 255));
      } else {
        const br = out[i] / 255;
        const bg = out[i + 1] / 255;
        const bb = out[i + 2] / 255;
        const sr = overlayRgba[i] / 255;
        const sg = overlayRgba[i + 1] / 255;
        const sb = overlayRgba[i + 2] / 255;
        const under = backdrop ? (1 - da) * backdrop[di + 3] / 255 : 0;
        const coverage = da + under;
        const [cr, cg, cb] = under > 0
          ? blendRgb(mode,
              (br * da + under * backdrop[di] / 255) / coverage,
              (bg * da + under * backdrop[di + 1] / 255) / coverage,
              (bb * da + under * backdrop[di + 2] / 255) / coverage,
              sr, sg, sb)
          : blendRgb(mode, br, bg, bb, sr, sg, sb);
        const wBoth = sa * coverage;
        const wSrc = sa * (1 - coverage);
        const wDst = (1 - sa) * da;
        out[i] = clamp255(((wSrc * sr + wDst * br + wBoth * cr) / outA) * 255);
        out[i + 1] = clamp255(((wSrc * sg + wDst * bg + wBoth * cg) / outA) * 255);
        out[i + 2] = clamp255(((wSrc * sb + wDst * bb + wBoth * cb) / outA) * 255);
        out[i + 3] = clamp255(Math.min(shapeAlpha[p], outA * 255));
      }
    }
  };

  // 3. Pattern Overlay(s) (bottom of interior overlay stack)
  const patternOverlays = asArray(effects.patternOverlay);
  for (let pi = patternOverlays.length - 1; pi >= 0; pi -= 1) {
    const po = patternOverlays[pi];
    if (!isEffectActive(po)) continue;
    const pattern = resolvePsdPattern(patterns, po.pattern);
    if (pattern) {
      const linked = (po.linked ?? po.align) !== false;
      const originX = linked ? shapeBounds.left : 0;
      const originY = linked ? shapeBounds.top : 0;
      const patRgba = renderPatternRgba(pattern, boxLeft, boxTop, boxWidth, boxHeight, {
        scale: po.scale ?? 1,
        angle: po.angle ?? 0,
        phase: po.phase,
        originX,
        originY,
      });
      applyInteriorOverlay(patRgba, po.opacity ?? 1, po.blendMode || "normal");
    } else if (warnings) {
      warnings.push(`Missing embedded pattern "${po.pattern?.name || po.pattern?.id || "unknown"}" for Pattern Overlay`);
    }
  }

  // 4. Gradient Overlay(s) (above Pattern Overlay)
  for (const go of asArray(effects.gradientOverlay)) {
    if (!isEffectActive(go)) continue;
    const bbox = go.align === false
      ? { left: 0, top: 0, width: docWidth, height: docHeight }
      : shapeBounds;
    const gradRgba = renderGradientRgba(go.gradient, boxLeft, boxTop, boxWidth, boxHeight, {
      style: go.type || "linear",
      angle: go.angle ?? 90,
      scale: go.scale ?? 1,
      reverse: Boolean(go.reverse),
      offset: go.offset,
      bbox,
    });
    applyInteriorOverlay(gradRgba, go.opacity ?? 1, go.blendMode || "normal");
  }

  // 5. Color Overlay / Solid Fill (above Gradient & Pattern Overlay)
  for (const sf of asArray(effects.solidFill)) {
    if (!isEffectActive(sf)) continue;
    const rgb = psdColorToRgb(sf.color);
    const solid = makeSolidBuffer(boxWidth, boxHeight, rgb);
    applyInteriorOverlay(solid, sf.opacity ?? 1, sf.blendMode || "normal");
  }

  // 6. Inner Glow (clipped inside shape)
  if (isEffectActive(effects.innerGlow)) {
    const ig = effects.innerGlow;
    const size = Math.max(0, unitsToPixels(ig.size, ppi));
    const chokePct = clamp01((unitsToPixels(ig.choke, ppi) || 0) / 100);
    const glowAlpha = new Uint8Array(n);
    if (ig.source === "center") {
      const sd = getSd();
      // Distance inward from edge; center is darkest/deepest inside.
      for (let i = 0; i < n; i += 1) {
        if (shapeAlpha[i] === 0) continue;
        const depth = Math.max(0, -sd[i]);
        const frac = size > 0 ? clamp01(depth / size) : 1;
        glowAlpha[i] = clamp255(frac * shapeAlpha[i]);
      }
    } else {
      const blurred = innerEffectAlpha(size, chokePct);
      for (let i = 0; i < n; i += 1) {
        glowAlpha[i] = shapeAlpha[i] ? blurred[i] : 0;
      }
    }
    const rgb = psdColorToRgb(ig.color);
    applyInteriorOverlay(makeSolidBuffer(boxWidth, boxHeight, rgb, glowAlpha), ig.opacity ?? 0.75, ig.blendMode || "screen");
  }

  // 7. Inner Shadow(s) (clipped inside shape)
  for (const is of asArray(effects.innerShadow)) {
    if (!isEffectActive(is)) continue;
    const size = Math.max(0, unitsToPixels(is.size, ppi));
    const dist = Math.max(0, unitsToPixels(is.distance, ppi));
    const chokePct = clamp01((unitsToPixels(is.choke, ppi) || 0) / 100);
    const angleDeg = is.useGlobalLight ? (Number.isFinite(globalAngle) ? globalAngle : 30) : (Number(is.angle) || 0);
    const rad = (angleDeg * Math.PI) / 180;
    const dx = -dist * Math.cos(rad);
    const dy = dist * Math.sin(rad);

    const blurred = innerEffectAlpha(size, chokePct, dx, dy);
    const rgb = psdColorToRgb(is.color);
    applyInteriorOverlay(makeSolidBuffer(boxWidth, boxHeight, rgb, blurred), is.opacity ?? 0.75, is.blendMode || "multiply");
  }

  // 8. Stroke(s) (top of layer styles; index 0 is top-most in Photoshop's UI).
  // Outside strokes accumulate back-to-front in `outsideStrokeLayer` so stroke[0]
  // sits on top of stroke[1], then composite ONCE behind `out` so anti-aliased
  // interior edges sum cleanly with zero halo seam.
  const strokes = asArray(effects.stroke);
  let strokeBackdrop = null;
  let outsideStrokeLayer = null;
  for (let si = strokes.length - 1; si >= 0; si -= 1) {
    const st = strokes[si];
    if (!isEffectActive(st)) continue;
    const size = Math.max(0, unitsToPixels(st.size, ppi));
    if (size <= 0) continue;

    const sd = getSd();
    const pos = st.position || "outside";
    const fillType = st.fillType || "color";

    let fillRgba = null;
    if (fillType === "pattern" && st.pattern) {
      const pattern = resolvePsdPattern(patterns, st.pattern);
      if (pattern) {
        const linked = (st.pattern.linked ?? st.align) !== false;
        fillRgba = renderPatternRgba(pattern, boxLeft, boxTop, boxWidth, boxHeight, {
          scale: st.scale ?? st.pattern.scale ?? 1,
          angle: st.angle ?? st.pattern.angle ?? 0,
          phase: st.pattern.phase ?? st.phase,
          originX: linked ? shapeBounds.left : 0,
          originY: linked ? shapeBounds.top : 0,
        });
      } else if (warnings) {
        warnings.push(`Missing embedded pattern "${st.pattern?.name || st.pattern?.id || "unknown"}" for Stroke`);
      }
    } else if (fillType === "gradient" && st.gradient) {
      const gAlign = st.gradient.align ?? st.align;
      fillRgba = renderGradientRgba(st.gradient, boxLeft, boxTop, boxWidth, boxHeight, {
        style: st.gradient.style ?? st.type ?? "linear",
        angle: st.gradient.angle ?? st.angle ?? 90,
        scale: st.gradient.scale ?? st.scale ?? 1,
        reverse: Boolean(st.gradient.reverse ?? st.reverse),
        offset: st.gradient.offset ?? st.offset,
        bbox: gAlign === false
          ? { left: 0, top: 0, width: docWidth, height: docHeight }
          : shapeBounds,
      });
    }
    if (!fillRgba) {
      fillRgba = makeSolidBuffer(boxWidth, boxHeight, psdColorToRgb(st.color));
    }

    const strokeBuf = new Uint8ClampedArray(n * 4);
    if (pos === "inside") {
      for (let i = 0, p = 0; i < strokeBuf.length; i += 4, p += 1) {
        const a = shapeAlpha[p] / 255;
        if (a <= 0) continue;
        const cov = clamp01(size + sd[p] + 0.5);
        if (cov <= 0) continue;
        strokeBuf[i] = fillRgba[i];
        strokeBuf[i + 1] = fillRgba[i + 1];
        strokeBuf[i + 2] = fillRgba[i + 2];
        strokeBuf[i + 3] = clamp255((fillRgba[i + 3] / 255) * a * cov * 255);
      }
      blendRgbaBuffers(out, boxWidth, boxHeight, strokeBuf, 0, 0, boxWidth, boxHeight, {
        opacity: st.opacity ?? 1,
        blendMode: st.blendMode || "normal",
        placement: "over",
      });
    } else if (pos === "center") {
      const half = size * 0.5;
      for (let i = 0, p = 0; i < strokeBuf.length; i += 4, p += 1) {
        const cov = clamp01(half - Math.abs(sd[p]) + 0.5);
        if (cov <= 0) continue;
        strokeBuf[i] = fillRgba[i];
        strokeBuf[i + 1] = fillRgba[i + 1];
        strokeBuf[i + 2] = fillRgba[i + 2];
        strokeBuf[i + 3] = clamp255((fillRgba[i + 3] / 255) * cov * 255);
      }
      blendRgbaBuffers(out, boxWidth, boxHeight, strokeBuf, 0, 0, boxWidth, boxHeight, {
        opacity: st.opacity ?? 1,
        blendMode: st.blendMode || "normal",
        placement: "over",
      });
    } else {
      const stOp = clamp01(st.opacity ?? 1);
      for (let i = 0, p = 0; i < strokeBuf.length; i += 4, p += 1) {
        const outerCov = clamp01(size - sd[p] + 0.5);
        if (outerCov <= 0) continue;
        const a = shapeAlpha[p] / 255;
        const ia = out[i + 3] / 255;
        const hollow = Math.max(0, a - ia);
        const effCov = outerCov * (1 - hollow);
        if (effCov <= 0) continue;
        strokeBuf[i] = fillRgba[i];
        strokeBuf[i + 1] = fillRgba[i + 1];
        strokeBuf[i + 2] = fillRgba[i + 2];
        strokeBuf[i + 3] = clamp255((fillRgba[i + 3] / 255) * effCov * stOp * 255);
      }
      const stMode = String(st.blendMode || "normal").toLowerCase();
      if (!outsideStrokeLayer) outsideStrokeLayer = new Uint8ClampedArray(n * 4);
      if (!strokeBackdrop && readBackdrop && stMode !== "normal" && stMode !== "dissolve") {
        strokeBackdrop = readBackdrop(boxLeft, boxTop, boxWidth, boxHeight);
        for (const effect of behindEffects) {
          blendRgbaBuffers(strokeBackdrop, boxWidth, boxHeight, effect.data, 0, 0, boxWidth, boxHeight, effect);
        }
      }
      blendRgbaBuffers(outsideStrokeLayer, boxWidth, boxHeight, strokeBuf, 0, 0, boxWidth, boxHeight, {
        blendMode: stMode,
        backdrop: strokeBackdrop,
      });
    }
  }
  if (outsideStrokeLayer) {
    blendRgbaBuffers(out, boxWidth, boxHeight, outsideStrokeLayer, 0, 0, boxWidth, boxHeight, {
      opacity: 1,
      blendMode: "normal",
      placement: "under",
    });
  }

  // Warn on unsupported decorative styles rather than silently dropping them.
  if (warnings) {
    if (isEffectActive(effects.bevel)) warnings.push("Bevel & Emboss layer style is approximated");
    if (isEffectActive(effects.satin)) warnings.push("Satin layer style is approximated");
  }

  return { data: out, left: boxLeft, top: boxTop, width: boxWidth, height: boxHeight, behindEffects };
}

/* ─── Adjustment Layers ─── */

function rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h, s, l) {
  if (s <= 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [hue2rgb(h + 1 / 3), hue2rgb(h), hue2rgb(h - 1 / 3)];
}

function applyLevelsChannel(v, ch) {
  if (!ch) return v;
  const sIn = (ch.shadowInput ?? 0) / 255;
  const hIn = (ch.highlightInput ?? 255) / 255;
  const sOut = (ch.shadowOutput ?? 0) / 255;
  const hOut = (ch.highlightOutput ?? 255) / 255;
  const gamma = Number.isFinite(ch.midtoneInput) && ch.midtoneInput > 0 ? ch.midtoneInput : 1;
  const span = Math.max(1e-4, hIn - sIn);
  let t = clamp01((v - sIn) / span);
  if (Math.abs(gamma - 1) > 1e-3) t = Math.pow(t, 1 / gamma);
  return clamp01(sOut + t * (hOut - sOut));
}

/**
 * Applies supported Photoshop adjustment layers directly to an RGBA buffer,
 * modulated by `opacity` and optional `maskAlpha` (Uint8Array of length w*h).
 */
export function applyAdjustmentLayer(rgba, w, h, adjustment, { opacity = 1, maskAlpha = null } = {}) {
  if (!adjustment || !adjustment.type) return { applied: false };
  const op = clamp01(opacity);
  if (op <= 0) return { applied: true };
  const type = String(adjustment.type).toLowerCase();

  let fn = null;
  if (type === "invert") {
    fn = (r, g, b) => [1 - r, 1 - g, 1 - b];
  } else if (type === "threshold") {
    const level = clamp01((adjustment.level ?? 128) / 255);
    fn = (r, g, b) => {
      const v = lum(r, g, b) >= level ? 1 : 0;
      return [v, v, v];
    };
  } else if (type === "posterize") {
    const levels = Math.max(2, Math.min(255, Math.round(adjustment.levels ?? 4)));
    const step = levels - 1;
    fn = (r, g, b) => [
      Math.round(r * step) / step,
      Math.round(g * step) / step,
      Math.round(b * step) / step,
    ];
  } else if (type === "brightness/contrast") {
    const br = (adjustment.brightness ?? 0) / 150;
    const ct = (adjustment.contrast ?? 0) / 100;
    const factor = ct >= 0 ? 1 + ct : 1 / (1 - ct);
    fn = (r, g, b) => [
      clamp01((r + br - 0.5) * factor + 0.5),
      clamp01((g + br - 0.5) * factor + 0.5),
      clamp01((b + br - 0.5) * factor + 0.5),
    ];
  } else if (type === "exposure") {
    const mult = Math.pow(2, adjustment.exposure ?? 0);
    const off = adjustment.offset ?? 0;
    const invGamma = 1 / Math.max(0.01, adjustment.gamma ?? 1);
    fn = (r, g, b) => [
      clamp01(Math.pow(clamp01(r * mult + off), invGamma)),
      clamp01(Math.pow(clamp01(g * mult + off), invGamma)),
      clamp01(Math.pow(clamp01(b * mult + off), invGamma)),
    ];
  } else if (type === "levels") {
    const { rgb, red, green, blue } = adjustment;
    fn = (r, g, b) => [
      applyLevelsChannel(applyLevelsChannel(r, red), rgb),
      applyLevelsChannel(applyLevelsChannel(g, green), rgb),
      applyLevelsChannel(applyLevelsChannel(b, blue), rgb),
    ];
  } else if (type === "hue/saturation") {
    const master = adjustment.master || {};
    const dh = (master.hue ?? 0) / 360;
    const ds = (master.saturation ?? 0) / 100;
    const dl = (master.lightness ?? 0) / 100;
    fn = (r, g, b) => {
      const [h0, s0, l0] = rgbToHsl(r, g, b);
      const h1 = (((h0 + dh) % 1) + 1) % 1;
      const s1 = clamp01(ds >= 0 ? s0 + (1 - s0) * ds : s0 * (1 + ds));
      let [nr, ng, nb] = hslToRgb(h1, s1, l0);
      if (dl > 0) {
        nr += (1 - nr) * dl;
        ng += (1 - ng) * dl;
        nb += (1 - nb) * dl;
      } else if (dl < 0) {
        const f = 1 + dl;
        nr *= f;
        ng *= f;
        nb *= f;
      }
      return [clamp01(nr), clamp01(ng), clamp01(nb)];
    };
  } else if (type === "black & white") {
    const tint = adjustment.useTint && adjustment.tintColor ? psdColorToRgb(adjustment.tintColor) : null;
    fn = (r, g, b) => {
      const v = clamp01(0.3 * r + 0.59 * g + 0.11 * b);
      if (!tint) return [v, v, v];
      return [
        clamp01(v * (tint[0] / 255)),
        clamp01(v * (tint[1] / 255)),
        clamp01(v * (tint[2] / 255)),
      ];
    };
  } else if (type === "photo filter") {
    const [fr, fg, fb] = psdColorToRgb(adjustment.color);
    const density = clamp01((adjustment.density ?? 25) / 100);
    fn = (r, g, b) => {
      const nr = r * (1 - density) + (r * (fr / 255)) * density;
      const ng = g * (1 - density) + (g * (fg / 255)) * density;
      const nb = b * (1 - density) + (b * (fb / 255)) * density;
      if (adjustment.preserveLuminosity) {
        return setLum(nr, ng, nb, lum(r, g, b));
      }
      return [clamp01(nr), clamp01(ng), clamp01(nb)];
    };
  } else if (type === "color balance") {
    const sh = adjustment.shadows || {};
    const mt = adjustment.midtones || {};
    const hi = adjustment.highlights || {};
    const dr = ((sh.cyanRed || 0) * 0.3 + (mt.cyanRed || 0) * 0.5 + (hi.cyanRed || 0) * 0.2) / 100;
    const dg = ((sh.magentaGreen || 0) * 0.3 + (mt.magentaGreen || 0) * 0.5 + (hi.magentaGreen || 0) * 0.2) / 100;
    const db = ((sh.yellowBlue || 0) * 0.3 + (mt.yellowBlue || 0) * 0.5 + (hi.yellowBlue || 0) * 0.2) / 100;
    fn = (r, g, b) => {
      const nr = clamp01(r + dr);
      const ng = clamp01(g + dg);
      const nb = clamp01(b + db);
      return adjustment.preserveLuminosity ? setLum(nr, ng, nb, lum(r, g, b)) : [nr, ng, nb];
    };
  } else {
    return { applied: false, warning: `Adjustment layer "${adjustment.type}" is not supported without Maximize Compatibility` };
  }

  const n = w * h;
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    const da = rgba[i + 3];
    if (da === 0) continue;
    const m = maskAlpha ? (maskAlpha[p] / 255) * op : op;
    if (m <= 0) continue;
    const r = rgba[i] / 255;
    const g = rgba[i + 1] / 255;
    const b = rgba[i + 2] / 255;
    const [nr, ng, nb] = fn(r, g, b);
    const inv = 1 - m;
    rgba[i] = clamp255((nr * m + r * inv) * 255);
    rgba[i + 1] = clamp255((ng * m + g * inv) * 255);
    rgba[i + 2] = clamp255((nb * m + b * inv) * 255);
  }
  return { applied: true };
}
