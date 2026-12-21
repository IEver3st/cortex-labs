/**
 * PSD composite inspection, extra-alpha-channel sanitization, and full
 * Photoshop layer compositing (groups, masks, realMask, vectorMask, clipping
 * masks, fillOpacity vs opacity, solid/gradient/pattern fill layers, Layer
 * Styles with embedded Patt/Pat2/Pat3 patterns, and adjustment layers).
 *
 * Pure enough to run in the PSD Web Worker, on the main thread, in Variant
 * Builder, and under plain Node tests.
 */

import {
  extractPsdPatterns,
  inspectPsdHeader,
  resolvePsdPattern,
} from "./psd-patterns.js";
import { applyTolerantPsdDescriptors } from "./psd-descriptors.js";
import {
  applyAdjustmentLayer,
  blendRgbaBuffers,
  blurAlphaPlane,
  computeEffectsPadding,
  hasActiveEffects,
  psdColorToRgb,
  renderGradientRgba,
  renderLayerEffects,
  renderPatternRgba,
  unitsToPixels,
} from "./psd-effects.js";

export { inspectPsdHeader };

// Photoshop blend modes that match Canvas 2D globalCompositeOperation exactly.
const CANVAS_EXACT_BLENDS = {
  normal: "source-over",
  dissolve: "source-over",
  darken: "darken",
  multiply: "multiply",
  "color burn": "color-burn",
  lighten: "lighten",
  screen: "screen",
  "color dodge": "color-dodge",
  overlay: "overlay",
  "soft light": "soft-light",
  "hard light": "hard-light",
  difference: "difference",
  exclusion: "exclusion",
  hue: "hue",
  saturation: "saturation",
  color: "color",
  luminosity: "luminosity",
};

/** False when Photoshop wrote a placeholder composite (Maximize Compatibility off). */
export function hasRealMergedComposite(psd) {
  return psd?.imageResources?.versionInfo?.hasRealMergedData !== false;
}

/**
 * True when channel 3 (RGB) or channel 1 (Grayscale) in the merged composite
 * is an extra user channel rather than transparency.
 */
export function shouldStripCompositeAlpha(headerInfo, psd) {
  if (!headerInfo?.isPsd) return false;
  const baseChannels = headerInfo.colorMode === 3 ? 3 : headerInfo.colorMode === 1 ? 1 : 0;
  if (!baseChannels || headerInfo.channels <= baseChannels) return false;
  if (headerInfo.hasMergedTransparency === true) return false;
  if (headerInfo.hasMergedTransparency === false) return true;
  const extraCount = headerInfo.channels - baseChannels;
  const namedAlphas = psd?.imageResources?.alphaChannelNames;
  return Array.isArray(namedAlphas) && namedAlphas.length >= extraCount;
}

/** Forces every pixel in an RGBA ImageData-like object to opaque alpha. */
export function applyOpaqueCompositeAlpha(imageData) {
  const data = imageData?.data;
  if (!data?.length) return imageData;
  const opaque = data instanceof Float32Array ? 1 : data instanceof Uint16Array ? 65535 : 255;
  for (let i = 3; i < data.length; i += 4) {
    data[i] = opaque;
  }
  return imageData;
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 1;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function clamp255(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 255) return 255;
  return Math.round(value);
}

function getOpacityScaleDivisor(layers) {
  let max = 0;
  const scan = (list) => {
    if (!Array.isArray(list)) return;
    for (const layer of list) {
      if (Number.isFinite(layer?.opacity)) max = Math.max(max, layer.opacity);
      if (Number.isFinite(layer?.fillOpacity)) max = Math.max(max, layer.fillOpacity);
      if (layer?.children?.length) scan(layer.children);
    }
  };
  scan(layers);
  if (max <= 1) return 1;
  if (max <= 100) return 100;
  return 255;
}

function normalizeOpacityValue(raw, divisor) {
  if (!Number.isFinite(raw)) return 1;
  return clamp01(divisor === 1 ? raw : raw / divisor);
}

/** True when any layer in the tree references a PSD pattern. */
export function psdTreeNeedsPatterns(layers, { includeHidden = false } = {}) {
  if (!Array.isArray(layers)) return false;
  for (const layer of layers) {
    if (!layer || (!includeHidden && layer.hidden)) continue;
    if (layer.vectorFill?.type === "pattern" || layer.vectorStroke?.content?.type === "pattern") return true;
    const fx = layer.effects;
    if (fx && !fx.disabled) {
      const pos = Array.isArray(fx.patternOverlay)
        ? fx.patternOverlay
        : (fx.patternOverlay ? [fx.patternOverlay] : []);
      if (pos.some((po) => po && po.enabled !== false && po.present !== false)) return true;
      if (Array.isArray(fx.stroke) && fx.stroke.some((s) => s && s.enabled !== false && s.present !== false && s.fillType === "pattern")) {
        return true;
      }
    }
    if (layer.children?.length && psdTreeNeedsPatterns(layer.children, { includeHidden })) return true;
  }
  return false;
}

/* ─── Canvas Pool & Unified Surface ─── */

function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function makeImageDataObj(data, width, height) {
  const clamped = data instanceof Uint8ClampedArray
    ? data
    : new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
  if (typeof ImageData === "function") return new ImageData(clamped, width, height);
  return { data: clamped, width, height };
}

function createCanvasPool(createCanvas) {
  if (typeof createCanvas !== "function") return null;
  const free = [];
  const all = new Set();

  function acquire(width, height) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    // Prefer an exact-size pooled canvas so doc-size buffers are not shrunk to
    // tiny layer rects and reallocated repeatedly.
    let matchIdx = -1;
    for (let i = free.length - 1; i >= 0; i -= 1) {
      if (free[i].canvas.width === w && free[i].canvas.height === h) {
        matchIdx = i;
        break;
      }
    }
    let item = matchIdx >= 0 ? free.splice(matchIdx, 1)[0] : (free.length > 0 && free.length >= 6 ? free.shift() : null);
    if (!item) {
      try {
        const canvas = createCanvas(w, h);
        const ctx = canvas?.getContext?.("2d", { willReadFrequently: true }) || canvas?.getContext?.("2d");
        if (!ctx || typeof ctx.putImageData !== "function" || typeof ctx.getImageData !== "function" || typeof ctx.drawImage !== "function") {
          releaseCanvas(canvas);
          return null;
        }
        item = { canvas, ctx };
        all.add(item);
      } catch {
        return null;
      }
    }
    if (item.canvas.width !== w || item.canvas.height !== h) {
      item.canvas.width = w;
      item.canvas.height = h;
    } else {
      item.ctx.clearRect(0, 0, w, h);
    }
    return item;
  }

  function release(item) {
    if (!item) return;
    if (free.length < 6) {
      free.push(item);
    } else {
      all.delete(item);
      releaseCanvas(item.canvas);
    }
  }

  function disposeAll() {
    for (const item of all) {
      releaseCanvas(item.canvas);
    }
    free.length = 0;
    all.clear();
  }

  return { acquire, release, disposeAll };
}

function createSurface(width, height, pool) {
  if (pool) {
    const entry = pool.acquire(width, height);
    if (entry) {
      const { canvas, ctx } = entry;
      return {
        kind: "canvas",
        width,
        height,
        canvas,
        ctx,
        blitRgba(rgba, x, y, w, h, { opacity = 1, blendMode = "normal" } = {}) {
          const op = clamp01(opacity);
          if (op <= 0 || w <= 0 || h <= 0) return;
          const mode = String(blendMode || "normal").toLowerCase();
          const canvasOp = CANVAS_EXACT_BLENDS[mode];
          if (canvasOp) {
            const tmp = pool.acquire(w, h);
            if (tmp) {
              try {
                tmp.ctx.putImageData(makeImageDataObj(rgba, w, h), 0, 0);
                ctx.save();
                ctx.globalAlpha = op;
                ctx.globalCompositeOperation = canvasOp;
                ctx.drawImage(tmp.canvas, x, y);
                ctx.restore();
              } finally {
                pool.release(tmp);
              }
              return;
            }
          }
          // Non-Canvas2D blend mode: blend on the overlapping tight rect in JS.
          const x0 = Math.max(0, x);
          const y0 = Math.max(0, y);
          const x1 = Math.min(width, x + w);
          const y1 = Math.min(height, y + h);
          const rw = x1 - x0;
          const rh = y1 - y0;
          if (rw <= 0 || rh <= 0) return;
          const patch = ctx.getImageData(x0, y0, rw, rh);
          blendRgbaBuffers(patch.data, rw, rh, rgba, x - x0, y - y0, w, h, { opacity: op, blendMode: mode });
          ctx.putImageData(patch, x0, y0);
        },
        blitCanvas(srcCanvas, x, y, { opacity = 1, blendMode = "normal" } = {}) {
          const op = clamp01(opacity);
          if (op <= 0 || !srcCanvas || srcCanvas.width <= 0 || srcCanvas.height <= 0) return;
          const mode = String(blendMode || "normal").toLowerCase();
          const canvasOp = CANVAS_EXACT_BLENDS[mode];
          if (canvasOp) {
            ctx.save();
            ctx.globalAlpha = op;
            ctx.globalCompositeOperation = canvasOp;
            ctx.drawImage(srcCanvas, x, y);
            ctx.restore();
            return;
          }
          const srcCtx = srcCanvas.getContext?.("2d");
          if (!srcCtx) return;
          const img = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
          this.blitRgba(img.data, x, y, img.width, img.height, { opacity: op, blendMode: mode });
        },
        readRect(x, y, w, h) {
          const out = new Uint8ClampedArray(w * h * 4);
          const x0 = Math.max(0, x);
          const y0 = Math.max(0, y);
          const x1 = Math.min(width, x + w);
          const y1 = Math.min(height, y + h);
          const rw = x1 - x0;
          const rh = y1 - y0;
          if (rw <= 0 || rh <= 0) return out;
          const img = ctx.getImageData(x0, y0, rw, rh).data;
          if (x0 === x && y0 === y && rw === w && rh === h) return new Uint8ClampedArray(img);
          for (let row = 0; row < rh; row += 1) {
            const srcStart = row * rw * 4;
            const dstStart = ((y0 - y + row) * w + (x0 - x)) * 4;
            out.set(img.subarray(srcStart, srcStart + rw * 4), dstStart);
          }
          return out;
        },
        writeRect(rgba, x, y, w, h) {
          const x0 = Math.max(0, x);
          const y0 = Math.max(0, y);
          const x1 = Math.min(width, x + w);
          const y1 = Math.min(height, y + h);
          const rw = x1 - x0;
          const rh = y1 - y0;
          if (rw <= 0 || rh <= 0) return;
          if (x0 === x && y0 === y && rw === w && rh === h) {
            ctx.putImageData(makeImageDataObj(rgba, w, h), x, y);
            return;
          }
          const cropped = new Uint8ClampedArray(rw * rh * 4);
          for (let row = 0; row < rh; row += 1) {
            const srcStart = ((y0 - y + row) * w + (x0 - x)) * 4;
            cropped.set(rgba.subarray(srcStart, srcStart + rw * 4), row * rw * 4);
          }
          ctx.putImageData(makeImageDataObj(cropped, rw, rh), x0, y0);
        },
        toImageData() {
          const img = ctx.getImageData(0, 0, width, height);
          return { width: img.width, height: img.height, data: img.data };
        },
        dispose() {
          pool.release(entry);
        },
      };
    }
  }

  const data = new Uint8ClampedArray(width * height * 4);
  return {
    kind: "rgba",
    width,
    height,
    data,
    blitRgba(rgba, x, y, w, h, { opacity = 1, blendMode = "normal" } = {}) {
      blendRgbaBuffers(data, width, height, rgba, x, y, w, h, { opacity, blendMode, placement: "over" });
    },
    blitCanvas(srcCanvas, x, y, opts = {}) {
      const srcCtx = srcCanvas?.getContext?.("2d");
      if (!srcCtx || srcCanvas.width <= 0 || srcCanvas.height <= 0) return;
      const img = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
      blendRgbaBuffers(data, width, height, img.data, x, y, img.width, img.height, { ...opts, placement: "over" });
    },
    readRect(x, y, w, h) {
      const out = new Uint8ClampedArray(w * h * 4);
      const x0 = Math.max(0, x);
      const y0 = Math.max(0, y);
      const x1 = Math.min(width, x + w);
      const y1 = Math.min(height, y + h);
      const rw = x1 - x0;
      const rh = y1 - y0;
      if (rw <= 0 || rh <= 0) return out;
      if (x0 === x && y0 === y && rw === w && rh === h) return new Uint8ClampedArray(data);
      for (let row = 0; row < rh; row += 1) {
        const srcStart = ((y0 + row) * width + x0) * 4;
        const dstStart = ((y0 - y + row) * w + (x0 - x)) * 4;
        out.set(data.subarray(srcStart, srcStart + rw * 4), dstStart);
      }
      return out;
    },
    writeRect(rgba, x, y, w, h) {
      const x0 = Math.max(0, x);
      const y0 = Math.max(0, y);
      const x1 = Math.min(width, x + w);
      const y1 = Math.min(height, y + h);
      const rw = x1 - x0;
      const rh = y1 - y0;
      if (rw <= 0 || rh <= 0) return;
      for (let row = 0; row < rh; row += 1) {
        const srcStart = ((y0 - y + row) * w + (x0 - x)) * 4;
        const dstStart = ((y0 + row) * width + x0) * 4;
        data.set(rgba.subarray(srcStart, srcStart + rw * 4), dstStart);
      }
    },
    toImageData() {
      return { width, height, data };
    },
    dispose() {},
  };
}

/* ─── Masks (`mask`, `realMask`, density, feather, `vectorMask`) ─── */

function readSingleMaskRaw(mask) {
  if (!mask || mask.disabled) return null;
  let data = mask.imageData?.data || null;
  let width = mask.imageData?.width || 0;
  let height = mask.imageData?.height || 0;
  if (!data && mask.canvas && typeof mask.canvas.getContext === "function" && mask.canvas.width > 0 && mask.canvas.height > 0) {
    const ctx = mask.canvas.getContext("2d");
    if (ctx) {
      const img = ctx.getImageData(0, 0, mask.canvas.width, mask.canvas.height);
      data = img.data;
      width = img.width;
      height = img.height;
    }
  }
  const density = mask.fromVectorData
    ? (Number.isFinite(mask.vectorMaskDensity) ? clamp01(mask.vectorMaskDensity) : 1)
    : (Number.isFinite(mask.userMaskDensity) ? clamp01(mask.userMaskDensity) : 1);
  const feather = mask.fromVectorData
    ? (Number.isFinite(mask.vectorMaskFeather) ? Math.max(0, mask.vectorMaskFeather) : 0)
    : (Number.isFinite(mask.userMaskFeather) ? Math.max(0, mask.userMaskFeather) : 0);

  return {
    left: Math.round(mask.left || 0),
    top: Math.round(mask.top || 0),
    width,
    height,
    data,
    defaultColor: Number.isFinite(mask.defaultColor) ? clamp255(mask.defaultColor) : 0,
    density,
    feather,
  };
}

function sampleSingleMaskPlane(maskInfo, rectX, rectY, rectW, rectH) {
  const n = rectW * rectH;
  const plane = new Uint8Array(n);
  const { left: mx, top: my, width: mw, height: mh, data: mData, defaultColor, density, feather } = maskInfo;

  for (let y = 0; y < rectH; y += 1) {
    const dy = rectY + y;
    const inY = mData && dy >= my && dy < my + mh;
    const dstRow = y * rectW;
    for (let x = 0; x < rectW; x += 1) {
      const dx = rectX + x;
      let val = defaultColor;
      if (inY && dx >= mx && dx < mx + mw) {
        val = mData[((dy - my) * mw + (dx - mx)) * 4];
      }
      plane[dstRow + x] = val;
    }
  }

  let out = feather > 0.25 ? blurAlphaPlane(plane, rectW, rectH, feather * 2) : plane;
  if (density < 1) {
    if (out === plane) out = new Uint8Array(plane);
    for (let i = 0; i < n; i += 1) {
      out[i] = clamp255(255 - density * (255 - out[i]));
    }
  }
  return out;
}

function flattenBezierSubpath(knots, open) {
  if (!Array.isArray(knots) || knots.length < 2) return [];
  const pts = [];
  const segCount = open ? knots.length - 1 : knots.length;
  const steps = 12;
  for (let i = 0; i < segCount; i += 1) {
    const a = knots[i].points;
    const b = knots[(i + 1) % knots.length].points;
    const x0 = a[2], y0 = a[3];
    const cx1 = a[4], cy1 = a[5];
    const cx2 = b[0], cy2 = b[1];
    const x1 = b[2], y1 = b[3];
    if (i === 0) pts.push([x0, y0]);
    const isLine = Math.abs(cx1 - x0) < 1e-3 && Math.abs(cy1 - y0) < 1e-3 && Math.abs(cx2 - x1) < 1e-3 && Math.abs(cy2 - y1) < 1e-3;
    if (isLine) {
      pts.push([x1, y1]);
    } else {
      for (let s = 1; s <= steps; s += 1) {
        const t = s / steps;
        const mt = 1 - t;
        const px = mt * mt * mt * x0 + 3 * mt * mt * t * cx1 + 3 * mt * t * t * cx2 + t * t * t * x1;
        const py = mt * mt * mt * y0 + 3 * mt * mt * t * cy1 + 3 * mt * t * t * cy2 + t * t * t * y1;
        pts.push([px, py]);
      }
    }
  }
  return pts;
}

function rasterizePolygonScanline(poly, rectX, rectY, rectW, rectH, fillRule) {
  const plane = new Uint8Array(rectW * rectH);
  if (poly.length < 3) return plane;
  const evenOdd = fillRule === "even-odd";
  for (let y = 0; y < rectH; y += 1) {
    const py = rectY + y + 0.5;
    const hits = [];
    for (let i = 0; i < poly.length; i += 1) {
      const [x0, y0] = poly[i];
      const [x1, y1] = poly[(i + 1) % poly.length];
      if ((y0 <= py && y1 > py) || (y1 <= py && y0 > py)) {
        const ix = x0 + ((py - y0) / (y1 - y0)) * (x1 - x0);
        hits.push({ x: ix, dir: y1 > y0 ? 1 : -1 });
      }
    }
    if (hits.length < 2) continue;
    hits.sort((a, b) => a.x - b.x);
    const rowOff = y * rectW;
    if (evenOdd) {
      for (let i = 0; i + 1 < hits.length; i += 2) {
        const sx = Math.max(0, Math.ceil(hits[i].x - rectX - 0.5));
        const ex = Math.min(rectW, Math.ceil(hits[i + 1].x - rectX - 0.5));
        for (let x = sx; x < ex; x += 1) plane[rowOff + x] = 255;
      }
    } else {
      let winding = 0;
      for (let i = 0; i + 1 < hits.length; i += 1) {
        winding += hits[i].dir;
        if (winding !== 0) {
          const sx = Math.max(0, Math.ceil(hits[i].x - rectX - 0.5));
          const ex = Math.min(rectW, Math.ceil(hits[i + 1].x - rectX - 0.5));
          for (let x = sx; x < ex; x += 1) plane[rowOff + x] = 255;
        }
      }
    }
  }
  return plane;
}

function traceVectorPath(ctx, path, rectX, rectY) {
  const knots = path.knots;
  if (!Array.isArray(knots) || knots.length < 2) return false;
  ctx.beginPath();
  ctx.moveTo(knots[0].points[2] - rectX, knots[0].points[3] - rectY);
  const segCount = path.open ? knots.length - 1 : knots.length;
  for (let i = 0; i < segCount; i += 1) {
    const a = knots[i].points;
    const b = knots[(i + 1) % knots.length].points;
    ctx.bezierCurveTo(a[4] - rectX, a[5] - rectY, b[0] - rectX, b[1] - rectY, b[2] - rectX, b[3] - rectY);
  }
  if (!path.open) ctx.closePath();
  return true;
}

function rasterizeVectorMaskPlane(vectorMask, rectX, rectY, rectW, rectH, pool) {
  if (!vectorMask || vectorMask.disable || !Array.isArray(vectorMask.paths) || vectorMask.paths.length === 0) {
    return null;
  }
  const n = rectW * rectH;
  const out = new Uint8Array(n);
  if (vectorMask.fillStartsWithAllPixels) out.fill(255);

  for (const path of vectorMask.paths) {
    let sub = null;
    if (pool) {
      const buf = pool.acquire(rectW, rectH);
      if (buf) {
        try {
          if (traceVectorPath(buf.ctx, path, rectX, rectY)) {
            buf.ctx.fillStyle = "#fff";
            buf.ctx.fill(path.fillRule === "even-odd" ? "evenodd" : "nonzero");
            const img = buf.ctx.getImageData(0, 0, rectW, rectH).data;
            sub = new Uint8Array(n);
            for (let i = 0, p = 0; p < n; i += 4, p += 1) sub[p] = img[i + 3];
          }
        } finally {
          pool.release(buf);
        }
      }
    }
    if (!sub) {
      const poly = flattenBezierSubpath(path.knots, Boolean(path.open));
      sub = rasterizePolygonScanline(poly, rectX, rectY, rectW, rectH, path.fillRule);
    }

    const op = path.operation || "combine";
    if (op === "subtract") {
      for (let i = 0; i < n; i += 1) out[i] = Math.max(0, out[i] - sub[i]);
    } else if (op === "intersect") {
      for (let i = 0; i < n; i += 1) out[i] = Math.min(out[i], sub[i]);
    } else if (op === "exclude") {
      for (let i = 0; i < n; i += 1) {
        const a = out[i] / 255;
        const b = sub[i] / 255;
        out[i] = clamp255((a + b - 2 * a * b) * 255);
      }
    } else {
      for (let i = 0; i < n; i += 1) out[i] = Math.max(out[i], sub[i]);
    }
  }

  if (vectorMask.invert) {
    for (let i = 0; i < n; i += 1) out[i] = 255 - out[i];
  }
  return out;
}

function vectorStrokeWidth(layer, ppi) {
  const stroke = layer.vectorStroke;
  if (!stroke?.strokeEnabled || stroke.opacity === 0 || layer.vectorMask?.disable || !layer.vectorMask?.paths?.length) return 0;
  return Math.max(0, unitsToPixels(stroke.lineWidth, ppi));
}

function independentMasks(layer) {
  return {
    mask: layer.mask?.fromVectorData ? null : layer.mask,
    realMask: layer.realMask?.fromVectorData ? null : layer.realMask,
  };
}

function rasterizeStrokeSegments(path, diameter, rectX, rectY, w, h) {
  const pixels = new Uint8Array(w * h);
  const poly = flattenBezierSubpath(path.knots, path.open);
  const radius = diameter / 2;
  for (let i = 1; i < poly.length; i += 1) {
    const [ax, ay] = poly[i - 1];
    const [bx, by] = poly[i];
    const dx = bx - ax;
    const dy = by - ay;
    const length2 = dx * dx + dy * dy;
    if (!length2) continue;
    const left = Math.max(0, Math.floor(Math.min(ax, bx) - radius - rectX));
    const top = Math.max(0, Math.floor(Math.min(ay, by) - radius - rectY));
    const right = Math.min(w, Math.ceil(Math.max(ax, bx) + radius - rectX));
    const bottom = Math.min(h, Math.ceil(Math.max(ay, by) + radius - rectY));
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const u = rectX + x + 0.5 - ax;
        const v = rectY + y + 0.5 - ay;
        const t = clamp01((u * dx + v * dy) / length2);
        const coverage = clamp01(radius + 0.5 - Math.hypot(u - t * dx, v - t * dy));
        pixels[y * w + x] = Math.max(pixels[y * w + x], clamp255(coverage * 255));
      }
    }
  }
  return pixels;
}

function rasterizeVectorStroke(layer, width, mask, rectX, rectY, w, h, pool, ppi, warnings) {
  const stroke = layer.vectorStroke;
  const alignment = stroke.lineAlignment || "center";
  const out = new Uint8Array(w * h);
  const buf = pool?.acquire(w, h);
  const ctx = buf?.ctx;
  const dash = (stroke.lineDashSet || []).map((unit) => Math.max(0, unitsToPixels(unit, ppi)));
  if (ctx) ctx.save();
  else warnings?.push("Vector stroke joins and dashes are approximated without a canvas");
  try {
    for (const path of layer.vectorMask.paths) {
      const centered = path.open || alignment === "center";
      const diameter = centered ? width : width * 2;
      let pixels;
      if (ctx) {
        ctx.clearRect(0, 0, w, h);
        if (!traceVectorPath(ctx, path, rectX, rectY)) continue;
        ctx.lineWidth = diameter;
        ctx.lineCap = stroke.lineCapType || "butt";
        ctx.lineJoin = stroke.lineJoinType || "miter";
        ctx.miterLimit = stroke.miterLimit || 10;
        ctx.setLineDash(dash);
        ctx.lineDashOffset = unitsToPixels(stroke.lineDashOffset, ppi);
        ctx.stroke();
        pixels = ctx.getImageData(0, 0, w, h).data;
      } else {
        pixels = rasterizeStrokeSegments(path, diameter, rectX, rectY, w, h);
      }
      for (let p = 0; p < out.length; p += 1) {
        const alpha = ctx ? pixels[p * 4 + 3] : pixels[p];
        const clip = centered ? 255 : alignment === "inside" ? mask[p] : 255 - mask[p];
        out[p] = Math.max(out[p], clamp255(alpha * clip / 255));
      }
    }
  } finally {
    if (ctx) {
      ctx.restore();
      pool.release(buf);
    }
  }
  return out;
}

function getLayerActiveMasks(layer) {
  const m1 = readSingleMaskRaw(layer?.mask);
  const m2 = readSingleMaskRaw(layer?.realMask);
  const hasRasterMask = Boolean(m1 || m2);
  const hasVectorMask = Boolean(!hasRasterMask && layer?.vectorMask && !layer.vectorMask.disable && layer.vectorMask.paths?.length);
  return { m1, m2, hasVectorMask, any: hasRasterMask || hasVectorMask };
}

function sampleCombinedMaskPlane(layer, rectX, rectY, rectW, rectH, pool) {
  const { m1, m2, hasVectorMask, any } = getLayerActiveMasks(layer);
  if (!any) return null;
  let combined = null;
  const combineWith = (plane) => {
    if (!plane) return;
    if (!combined) {
      combined = plane;
    } else {
      for (let i = 0; i < combined.length; i += 1) {
        combined[i] = clamp255((combined[i] * plane[i]) / 255);
      }
    }
  };
  if (m1) combineWith(sampleSingleMaskPlane(m1, rectX, rectY, rectW, rectH));
  if (m2) combineWith(sampleSingleMaskPlane(m2, rectX, rectY, rectW, rectH));
  if (hasVectorMask) combineWith(rasterizeVectorMaskPlane(layer.vectorMask, rectX, rectY, rectW, rectH, pool));
  return combined;
}

function applyMaskPlaneToRgba(rgba, maskPlane) {
  if (!maskPlane) return;
  for (let i = 3, p = 0; i < rgba.length; i += 4, p += 1) {
    const m = maskPlane[p];
    if (m === 255) continue;
    rgba[i] = m === 0 ? 0 : Math.round((rgba[i] * m) / 255);
  }
}

/* ─── Layer Content Readers & Tight Bounds ─── */

function readDirectPixelSource(layer) {
  if (layer?.imageData?.data && layer.imageData.width > 0 && layer.imageData.height > 0) {
    return {
      left: Math.round(layer.left || 0),
      top: Math.round(layer.top || 0),
      width: layer.imageData.width,
      height: layer.imageData.height,
      data: layer.imageData.data,
      canvas: null,
    };
  }
  if (layer?.canvas && typeof layer.canvas.getContext === "function" && layer.canvas.width > 0 && layer.canvas.height > 0) {
    const ctx = layer.canvas.getContext("2d");
    if (ctx) {
      const img = ctx.getImageData(0, 0, layer.canvas.width, layer.canvas.height);
      return {
        left: Math.round(layer.left || 0),
        top: Math.round(layer.top || 0),
        width: img.width,
        height: img.height,
        data: img.data,
        canvas: layer.canvas,
      };
    }
  }
  return null;
}

function computeVectorMaskBounds(vectorMask, docW, docH) {
  if (!vectorMask || vectorMask.disable || !vectorMask.paths?.length) return null;
  if (vectorMask.invert || vectorMask.fillStartsWithAllPixels) {
    return { left: 0, top: 0, width: docW, height: docH };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const path of vectorMask.paths) {
    for (const knot of path.knots || []) {
      const pts = knot.points || [];
      for (let i = 0; i + 1 < pts.length; i += 2) {
        if (pts[i] < minX) minX = pts[i];
        if (pts[i] > maxX) maxX = pts[i];
        if (pts[i + 1] < minY) minY = pts[i + 1];
        if (pts[i + 1] > maxY) maxY = pts[i + 1];
      }
    }
  }
  if (!Number.isFinite(minX)) return { left: 0, top: 0, width: docW, height: docH };
  const l = Math.max(0, Math.floor(minX) - 1);
  const t = Math.max(0, Math.floor(minY) - 1);
  const r = Math.min(docW, Math.ceil(maxX) + 1);
  const b = Math.min(docH, Math.ceil(maxY) + 1);
  return { left: l, top: t, width: Math.max(0, r - l), height: Math.max(0, b - t) };
}

function computeFillBounds(layer, docW, docH) {
  const { m1, m2, hasVectorMask } = getLayerActiveMasks(layer);
  // If an active mask has defaultColor === 0, the fill cannot be visible outside its rect.
  for (const m of [m1, m2]) {
    if (m && m.defaultColor === 0 && m.density === 1 && m.width > 0 && m.height > 0) {
      const featherPad = Math.ceil(m.feather * 3);
      const l = Math.max(0, m.left - featherPad);
      const t = Math.max(0, m.top - featherPad);
      const r = Math.min(docW, m.left + m.width + featherPad);
      const b = Math.min(docH, m.top + m.height + featherPad);
      return { left: l, top: t, width: Math.max(0, r - l), height: Math.max(0, b - t) };
    }
  }
  if (hasVectorMask) {
    const vb = computeVectorMaskBounds(layer.vectorMask, docW, docH);
    if (vb) return vb;
  }
  return { left: 0, top: 0, width: docW, height: docH };
}

function renderVectorFillInRect(layer, rectX, rectY, rectW, rectH, docW, docH, patterns, warnings, fill = layer.vectorFill) {
  if (!fill || rectW <= 0 || rectH <= 0) return null;

  if (fill.type === "color") {
    const rgb = psdColorToRgb(fill.color);
    const out = new Uint8ClampedArray(rectW * rectH * 4);
    for (let i = 0; i < out.length; i += 4) {
      out[i] = rgb[0];
      out[i + 1] = rgb[1];
      out[i + 2] = rgb[2];
      out[i + 3] = 255;
    }
    return out;
  }
  if (fill.type === "pattern") {
    const pattern = resolvePsdPattern(patterns, fill);
    if (!pattern) {
      warnings?.push(`Missing embedded pattern "${fill.name || fill.id || "unknown"}" for Pattern Fill layer`);
      return null;
    }
    return renderPatternRgba(pattern, rectX, rectY, rectW, rectH, {
      scale: fill.scale ?? 1,
      angle: fill.angle ?? 0,
      phase: fill.phase,
      originX: 0,
      originY: 0,
    });
  }
  if (fill.type === "solid" || fill.type === "noise") {
    const bbox = fill.align === false
      ? { left: 0, top: 0, width: docW, height: docH }
      : computeFillBounds(layer, docW, docH);
    return renderGradientRgba(fill, rectX, rectY, rectW, rectH, {
      style: fill.style || "linear",
      angle: fill.angle ?? 90,
      scale: fill.scale ?? 1,
      reverse: Boolean(fill.reverse),
      offset: fill.offset,
      bbox,
    });
  }
  return null;
}

function extractAlphaPlane(rgba) {
  const n = rgba.length >> 2;
  const alpha = new Uint8Array(n);
  for (let p = 0, i = 3; p < n; p += 1, i += 4) alpha[p] = rgba[i];
  return alpha;
}

function measureNonZeroBounds(alpha, boxLeft, boxTop, boxW, boxH) {
  let minX = boxW, minY = boxH, maxX = -1, maxY = -1;
  for (let y = 0; y < boxH; y += 1) {
    const row = y * boxW;
    for (let x = 0; x < boxW; x += 1) {
      if (alpha[row + x] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX) return { left: boxLeft, top: boxTop, width: boxW, height: boxH };
  return {
    left: boxLeft + minX,
    top: boxTop + minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

function placeRgbaIntoBox(src, srcLeft, srcTop, srcW, srcH, boxLeft, boxTop, boxW, boxH) {
  const out = new Uint8ClampedArray(boxW * boxH * 4);
  const dx0 = Math.max(0, srcLeft - boxLeft);
  const dy0 = Math.max(0, srcTop - boxTop);
  const dx1 = Math.min(boxW, srcLeft + srcW - boxLeft);
  const dy1 = Math.min(boxH, srcTop + srcH - boxTop);
  const copyW = dx1 - dx0;
  if (copyW <= 0 || dy1 <= dy0) return out;
  for (let y = dy0; y < dy1; y += 1) {
    const sy = y + boxTop - srcTop;
    const sx = dx0 + boxLeft - srcLeft;
    const srcStart = (sy * srcW + sx) * 4;
    const dstStart = (y * boxW + dx0) * 4;
    out.set(src.subarray(srcStart, srcStart + copyW * 4), dstStart);
  }
  return out;
}

function hasBlendModeChildren(layers) {
  if (!Array.isArray(layers)) return false;
  for (const child of layers) {
    if (!child || child.hidden) continue;
    if (child.adjustment) return true;
    const strokes = child.effects?.stroke;
    if (strokes && [strokes].flat().some((stroke) => stroke?.blendMode && stroke.blendMode !== "normal")) return true;
    const mode = String(child.blendMode || "normal").toLowerCase();
    if (mode !== "normal" && mode !== "pass through") return true;
    if (child.children?.length && hasBlendModeChildren(child.children)) return true;
  }
  return false;
}

/**
 * Flattens a parsed `ag-psd` layer tree into RGBA pixels. Uses Canvas 2D via a
 * pooled canvas cache when `createCanvas` is provided and falls back seamlessly
 * to pure-JS RGBA buffers otherwise.
 */
export function compositePsdLayersToImageData(
  psd,
  { createCanvas = null, patterns = null, globalAngle = null, ppi = null, warnings = null } = {},
) {
  const docW = Math.floor(Number(psd?.width || 0));
  const docH = Math.floor(Number(psd?.height || 0));
  if (docW <= 0 || docH <= 0 || !Array.isArray(psd?.children) || psd.children.length === 0) {
    return null;
  }

  const divisor = getOpacityScaleDivisor(psd.children);
  const resolvedAngle = Number.isFinite(globalAngle)
    ? globalAngle
    : (Number.isFinite(psd?.imageResources?.globalAngle) ? psd.imageResources.globalAngle : 30);
  const resolvedPpi = Number.isFinite(ppi) && ppi > 0
    ? ppi
    : (Number.isFinite(psd?.imageResources?.resolutionInfo?.horizontalResolution)
      ? psd.imageResources.resolutionInfo.horizontalResolution
      : 72);
  const pool = createCanvasPool(createCanvas);
  const root = createSurface(docW, docH, pool);

  // Renders a layer's un-effected, masked pixels into a tight box padded by `pad`.
  const renderBaseContentInBox = (layer, pad, forceBox = null) => {
    const isGroup = Array.isArray(layer.children) && layer.children.length > 0;
    if (isGroup) {
      const boxLeft = forceBox ? forceBox.left : 0;
      const boxTop = forceBox ? forceBox.top : 0;
      const boxW = forceBox ? forceBox.width : docW;
      const boxH = forceBox ? forceBox.height : docH;
      const groupSurf = createSurface(docW, docH, pool);
      try {
        drawList(layer.children, groupSurf);
        const rgba = groupSurf.readRect(boxLeft, boxTop, boxW, boxH);
        const maskPlane = sampleCombinedMaskPlane(layer, boxLeft, boxTop, boxW, boxH, pool);
        applyMaskPlaneToRgba(rgba, maskPlane);
        const shapeAlpha = extractAlphaPlane(rgba);
        const shapeBounds = measureNonZeroBounds(shapeAlpha, boxLeft, boxTop, boxW, boxH);
        return { rgba, shapeAlpha, boxLeft, boxTop, boxW, boxH, shapeBounds };
      } finally {
        groupSurf.dispose();
      }
    }

    const direct = readDirectPixelSource(layer);
    if (direct) {
      const rawLeft = direct.left;
      const rawTop = direct.top;
      const rawRight = rawLeft + direct.width;
      const rawBottom = rawTop + direct.height;

      const boxLeft = forceBox ? forceBox.left : Math.max(0, rawLeft - pad);
      const boxTop = forceBox ? forceBox.top : Math.max(0, rawTop - pad);
      const boxRight = forceBox ? forceBox.left + forceBox.width : Math.min(docW, rawRight + pad);
      const boxBottom = forceBox ? forceBox.top + forceBox.height : Math.min(docH, rawBottom + pad);
      const boxW = boxRight - boxLeft;
      const boxH = boxBottom - boxTop;
      if (boxW <= 0 || boxH <= 0) return null;

      const rgba = placeRgbaIntoBox(direct.data, rawLeft, rawTop, direct.width, direct.height, boxLeft, boxTop, boxW, boxH);
      const masks = vectorStrokeWidth(layer, resolvedPpi) ? independentMasks(layer) : layer;
      const maskPlane = sampleCombinedMaskPlane(masks, boxLeft, boxTop, boxW, boxH, pool);
      applyMaskPlaneToRgba(rgba, maskPlane);
      const shapeAlpha = extractAlphaPlane(rgba);
      const shapeBounds = { left: rawLeft, top: rawTop, width: direct.width, height: direct.height };
      return { rgba, shapeAlpha, boxLeft, boxTop, boxW, boxH, shapeBounds, sourceBounds: direct };
    }

    const lineWidth = vectorStrokeWidth(layer, resolvedPpi);
    const fillEnabled = layer.vectorFill && layer.vectorStroke?.fillEnabled !== false;
    if (fillEnabled || lineWidth) {
      const stroke = layer.vectorStroke;
      const fb = lineWidth ? computeVectorMaskBounds(layer.vectorMask, docW, docH) : computeFillBounds(layer, docW, docH);
      if (lineWidth) {
        const hasOpen = layer.vectorMask.paths.some((path) => path.open);
        const outset = stroke.lineAlignment === "outside" ? lineWidth
          : stroke.lineAlignment === "inside" && !hasOpen ? 0 : lineWidth / 2;
        const miter = stroke.lineJoinType === "miter" ? Math.max(1, stroke.miterLimit || 10) : 1;
        pad += Math.ceil(outset * Math.max(1.42, miter));
      }
      const boxLeft = forceBox ? forceBox.left : Math.max(0, fb.left - pad);
      const boxTop = forceBox ? forceBox.top : Math.max(0, fb.top - pad);
      const boxRight = forceBox ? forceBox.left + forceBox.width : Math.min(docW, fb.left + fb.width + pad);
      const boxBottom = forceBox ? forceBox.top + forceBox.height : Math.min(docH, fb.top + fb.height + pad);
      const boxW = boxRight - boxLeft;
      const boxH = boxBottom - boxTop;
      if (boxW <= 0 || boxH <= 0) return null;

      const fill = (content) => renderVectorFillInRect(layer, boxLeft, boxTop, boxW, boxH, docW, docH, patterns, warnings, content);
      let rgba = fillEnabled ? fill(layer.vectorFill) : null;
      if (!lineWidth && !rgba) return null;
      if (lineWidth) {
        const mask = rasterizeVectorMaskPlane(layer.vectorMask, boxLeft, boxTop, boxW, boxH, pool);
        if (rgba) applyMaskPlaneToRgba(rgba, mask);
        else rgba = new Uint8ClampedArray(boxW * boxH * 4);
        const line = stroke.content && fill(stroke.content);
        if (line) {
          const coverage = rasterizeVectorStroke(layer, lineWidth, mask, boxLeft, boxTop, boxW, boxH, pool, resolvedPpi, warnings);
          applyMaskPlaneToRgba(line, coverage);
          blendRgbaBuffers(rgba, boxW, boxH, line, 0, 0, boxW, boxH, {
            opacity: stroke.opacity ?? 1,
            blendMode: stroke.blendMode || "normal",
          });
        } else {
          warnings?.push("Missing or unsupported vector stroke content");
        }
      }
      const masks = lineWidth ? independentMasks(layer) : layer;
      applyMaskPlaneToRgba(rgba, sampleCombinedMaskPlane(masks, boxLeft, boxTop, boxW, boxH, pool));
      const shapeAlpha = extractAlphaPlane(rgba);
      const shapeBounds = lineWidth ? measureNonZeroBounds(shapeAlpha, boxLeft, boxTop, boxW, boxH) : fb;
      return { rgba, shapeAlpha, boxLeft, boxTop, boxW, boxH, shapeBounds, sourceBounds: shapeBounds };
    }

    return null;
  };

  // Draws one layer (without clipping children) onto `target`.
  const drawSingleLayer = (layer, target) => {
    const opacity = normalizeOpacityValue(layer.opacity, divisor);
    if (opacity <= 0) return;

    const fillOp = normalizeOpacityValue(layer.fillOpacity, divisor);
    const blendMode = String(layer.blendMode || "normal").toLowerCase();
    const effectsActive = hasActiveEffects(layer.effects);
    const isGroup = Array.isArray(layer.children) && layer.children.length > 0;
    const masks = getLayerActiveMasks(layer);

    // Adjustment layer (standalone)
    if (layer.adjustment && !isGroup) {
      const fb = computeFillBounds(layer, docW, docH);
      if (fb.width <= 0 || fb.height <= 0) return;
      const rectData = target.readRect(fb.left, fb.top, fb.width, fb.height);
      const maskPlane = sampleCombinedMaskPlane(layer, fb.left, fb.top, fb.width, fb.height, pool);
      const res = applyAdjustmentLayer(rectData, fb.width, fb.height, layer.adjustment, {
        opacity,
        maskAlpha: maskPlane,
      });
      if (res.applied) {
        target.writeRect(rectData, fb.left, fb.top, fb.width, fb.height);
      } else if (res.warning && warnings) {
        warnings.push(res.warning);
      }
      return;
    }

    // Group layer
    if (isGroup) {
      const isPassThrough = blendMode === "pass through" && !effectsActive;
      if (isPassThrough && opacity >= 1 && !masks.any) {
        drawList(layer.children, target);
        return;
      }

      // Pass-through group with mask or opacity < 1 that contains non-normal
      // children: render against a copy of the backdrop, then lerp back.
      if (isPassThrough && hasBlendModeChildren(layer.children)) {
        const backdrop = target.readRect(0, 0, docW, docH);
        const groupSurf = createSurface(docW, docH, pool);
        try {
          groupSurf.writeRect(backdrop, 0, 0, docW, docH);
          drawList(layer.children, groupSurf);
          const rendered = groupSurf.readRect(0, 0, docW, docH);
          const maskPlane = sampleCombinedMaskPlane(layer, 0, 0, docW, docH, pool);
          for (let i = 0, p = 0; i < rendered.length; i += 4, p += 1) {
            const m = maskPlane ? (maskPlane[p] / 255) * opacity : opacity;
            if (m <= 0) {
              rendered[i] = backdrop[i];
              rendered[i + 1] = backdrop[i + 1];
              rendered[i + 2] = backdrop[i + 2];
              rendered[i + 3] = backdrop[i + 3];
            } else if (m < 1) {
              // Mix in premultiplied-alpha space so transparent backdrops never darken colors toward black.
              const inv = 1 - m;
              const rA = (rendered[i + 3] / 255) * m;
              const bA = (backdrop[i + 3] / 255) * inv;
              const outA = rA + bA;
              if (outA <= 0) {
                rendered[i] = 0;
                rendered[i + 1] = 0;
                rendered[i + 2] = 0;
                rendered[i + 3] = 0;
              } else {
                rendered[i] = clamp255((rendered[i] * rA + backdrop[i] * bA) / outA);
                rendered[i + 1] = clamp255((rendered[i + 1] * rA + backdrop[i + 1] * bA) / outA);
                rendered[i + 2] = clamp255((rendered[i + 2] * rA + backdrop[i + 2] * bA) / outA);
                rendered[i + 3] = clamp255(outA * 255);
              }
            }
          }
          target.writeRect(rendered, 0, 0, docW, docH);
        } finally {
          groupSurf.dispose();
        }
        return;
      }

      if (!effectsActive) {
        const groupSurf = createSurface(docW, docH, pool);
        try {
          drawList(layer.children, groupSurf);
          const effectiveMode = blendMode === "pass through" ? "normal" : blendMode;
          if (!masks.any && groupSurf.kind === "canvas" && target.kind === "canvas") {
            target.blitCanvas(groupSurf.canvas, 0, 0, { opacity, blendMode: effectiveMode });
          } else {
            const img = groupSurf.readRect(0, 0, docW, docH);
            const maskPlane = sampleCombinedMaskPlane(layer, 0, 0, docW, docH, pool);
            applyMaskPlaneToRgba(img, maskPlane);
            target.blitRgba(img, 0, 0, docW, docH, { opacity, blendMode: effectiveMode });
          }
        } finally {
          groupSurf.dispose();
        }
        return;
      }

      // Group with active Layer Effects: composite children, mask, apply effects.
      const base = renderBaseContentInBox(layer, 0);
      if (!base) return;
      const fxResult = renderLayerEffects({
        readBackdrop: target.readRect,
        interiorRgba: base.rgba,
        shapeAlpha: base.shapeAlpha,
        boxLeft: base.boxLeft,
        boxTop: base.boxTop,
        boxWidth: base.boxW,
        boxHeight: base.boxH,
        shapeBounds: base.shapeBounds,
        docWidth: docW,
        docHeight: docH,
        effects: layer.effects,
        fillOpacity: fillOp,
        patterns,
        globalAngle: resolvedAngle,
        ppi: resolvedPpi,
        warnings,
      });
      const effectiveMode = blendMode === "pass through" ? "normal" : blendMode;
      for (const behind of fxResult.behindEffects) {
        target.blitRgba(behind.data, behind.left, behind.top, behind.width, behind.height, {
          opacity: behind.opacity * opacity,
          blendMode: behind.blendMode,
        });
      }
      target.blitRgba(fxResult.data, fxResult.left, fxResult.top, fxResult.width, fxResult.height, {
        opacity,
        blendMode: effectiveMode,
      });
      return;
    }

    // Fast path for plain leaf pixel layers with no effects, no masks, and full fillOpacity.
    if (!effectsActive && !masks.any && fillOp >= 1) {
      if (layer.canvas && target.kind === "canvas" && layer.canvas.width > 0 && layer.canvas.height > 0) {
        target.blitCanvas(layer.canvas, Math.round(layer.left || 0), Math.round(layer.top || 0), { opacity, blendMode });
        return;
      }
      if (layer.imageData?.data && layer.imageData.width > 0 && layer.imageData.height > 0) {
        target.blitRgba(
          layer.imageData.data,
          Math.round(layer.left || 0),
          Math.round(layer.top || 0),
          layer.imageData.width,
          layer.imageData.height,
          { opacity, blendMode },
        );
        return;
      }
    }

    // Fast path for unmasked solid-color fill layer with no effects.
    if (!effectsActive && !masks.any && !layer.imageData && !layer.canvas && !layer.vectorStroke && layer.vectorFill?.type === "color") {
      const effectiveOp = opacity * fillOp;
      if (effectiveOp <= 0) return;
      const rgb = psdColorToRgb(layer.vectorFill.color);
      if (target.kind === "canvas" && CANVAS_EXACT_BLENDS[blendMode]) {
        target.ctx.save();
        target.ctx.globalAlpha = effectiveOp;
        target.ctx.globalCompositeOperation = CANVAS_EXACT_BLENDS[blendMode];
        target.ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
        target.ctx.fillRect(0, 0, docW, docH);
        target.ctx.restore();
        return;
      }
    }

    // If fillOpacity is 0 and no effects exist, nothing is visible.
    if (!effectsActive && fillOp <= 0) return;

    const pad = effectsActive ? computeEffectsPadding(layer.effects, resolvedPpi) : 0;
    const base = renderBaseContentInBox(layer, pad);
    if (!base) return;

    if (!effectsActive) {
      target.blitRgba(base.rgba, base.boxLeft, base.boxTop, base.boxW, base.boxH, {
        opacity: opacity * fillOp,
        blendMode,
      });
      return;
    }

    const fxResult = renderLayerEffects({
      readBackdrop: target.readRect,
      interiorRgba: base.rgba,
      shapeAlpha: base.shapeAlpha,
      boxLeft: base.boxLeft,
      boxTop: base.boxTop,
      boxWidth: base.boxW,
      boxHeight: base.boxH,
      shapeBounds: base.shapeBounds,
      sourceBounds: base.sourceBounds,
      docWidth: docW,
      docHeight: docH,
      effects: layer.effects,
      fillOpacity: fillOp,
      patterns,
      globalAngle: resolvedAngle,
      ppi: resolvedPpi,
      warnings,
    });

    for (const behind of fxResult.behindEffects) {
      target.blitRgba(behind.data, behind.left, behind.top, behind.width, behind.height, {
        opacity: behind.opacity * opacity,
        blendMode: behind.blendMode,
      });
    }
    target.blitRgba(fxResult.data, fxResult.left, fxResult.top, fxResult.width, fxResult.height, {
      opacity,
      blendMode,
    });
  };

  // Draws a clipped layer stack (`layers[i]` base + `layers[i+1..clipEnd]` clipped).
  const drawClippedStack = (layers, i, clipEnd, target) => {
    const baseLayer = layers[i];
    const baseOpacity = normalizeOpacityValue(baseLayer.opacity, divisor);
    if (baseOpacity <= 0) return;

    const baseFillOp = normalizeOpacityValue(baseLayer.fillOpacity, divisor);
    const baseEffectsActive = hasActiveEffects(baseLayer.effects);
    let pad = baseEffectsActive ? computeEffectsPadding(baseLayer.effects, resolvedPpi) : 0;
    for (let j = i + 1; j <= clipEnd; j += 1) {
      if (!layers[j]?.hidden) pad = Math.max(pad, computeEffectsPadding(layers[j]?.effects, resolvedPpi, true));
    }
    const base = renderBaseContentInBox(baseLayer, pad);
    if (!base) return;

    const { boxLeft, boxTop, boxW, boxH, shapeAlpha, shapeBounds } = base;
    const boxRect = { left: boxLeft, top: boxTop, width: boxW, height: boxH };

    // Build interior starting from base pixels scaled by baseFillOp.
    const interior = new Uint8ClampedArray(boxW * boxH * 4);
    if (baseFillOp > 0) {
      for (let k = 0; k < interior.length; k += 4) {
        interior[k] = base.rgba[k];
        interior[k + 1] = base.rgba[k + 1];
        interior[k + 2] = base.rgba[k + 2];
        interior[k + 3] = baseFillOp >= 1 ? base.rgba[k + 3] : clamp255(base.rgba[k + 3] * baseFillOp);
      }
    }

    const applyClippedLayer = (clipped) => {
      if (!clipped || clipped.hidden) return;
      const cOp = normalizeOpacityValue(clipped.opacity, divisor);
      if (cOp <= 0) return;

      // Clipped adjustment layer modifies the clipped interior in place.
      if (clipped.adjustment && !(clipped.children?.length > 0)) {
        const cMask = sampleCombinedMaskPlane(clipped, boxLeft, boxTop, boxW, boxH, pool);
        let effMask = shapeAlpha;
        if (cMask) {
          effMask = new Uint8Array(shapeAlpha.length);
          for (let p = 0; p < effMask.length; p += 1) {
            effMask[p] = clamp255((shapeAlpha[p] * cMask[p]) / 255);
          }
        }
        const res = applyAdjustmentLayer(interior, boxW, boxH, clipped.adjustment, {
          opacity: cOp,
          maskAlpha: effMask,
        });
        if (!res.applied && res.warning && warnings) warnings.push(res.warning);
        return;
      }

      const cFillOp = normalizeOpacityValue(clipped.fillOpacity, divisor);
      const cFxActive = hasActiveEffects(clipped.effects);
      const cMode = String(clipped.blendMode || "normal").toLowerCase();
      if (!cFxActive && cFillOp <= 0) return;

      const cBase = renderBaseContentInBox(clipped, 0, boxRect);
      if (!cBase) return;

      let cPixels = cBase.rgba;
      let cBehind = [];
      let cEffectiveOp = cOp;
      if (cFxActive) {
        const cFx = renderLayerEffects({
          readBackdrop: () => interior.slice(),
          interiorRgba: cBase.rgba,
          shapeAlpha: cBase.shapeAlpha,
          boxLeft,
          boxTop,
          boxWidth: boxW,
          boxHeight: boxH,
          shapeBounds: cBase.shapeBounds,
          sourceBounds: cBase.sourceBounds,
          docWidth: docW,
          docHeight: docH,
          effects: clipped.effects,
          fillOpacity: cFillOp,
          patterns,
          globalAngle: resolvedAngle,
          ppi: resolvedPpi,
          warnings,
        });
        cPixels = cFx.data;
        cBehind = cFx.behindEffects;
      } else {
        cEffectiveOp = cOp * cFillOp;
      }

      // Composite clipped layer onto interior, clipped cleanly to base `shapeAlpha`
      // without doubling alpha on anti-aliased edges (even when baseFillOp === 0).
      const compositeOntoInterior = (srcRgba, op, mode) => {
        const clampedOp = clamp01(op);
        if (clampedOp <= 0) return;
        // When `baseFillOp >= 1`, `interior` already carries `shapeAlpha` as its
        // destination alpha, and `placement: "atop"` preserves `interior` alpha
        // without double-applying `shapeAlpha` (preventing 1px anti-aliased fringes).
        if (baseFillOp >= 1) {
          blendRgbaBuffers(interior, boxW, boxH, srcRgba, 0, 0, boxW, boxH, {
            opacity: clampedOp,
            blendMode: mode,
            placement: "atop",
          });
          return;
        }
        // When base fill is translucent/hollow (e.g. fillOpacity === 0), mask the
        // clipped source by `shapeAlpha` and blend over `interior`, preserving any
        // pre-existing outside stroke alpha outside `shapeAlpha`.
        const masked = new Uint8ClampedArray(srcRgba.length);
        for (let k = 0, p = 0; k < masked.length; k += 4, p += 1) {
          const sa = srcRgba[k + 3];
          const ba = shapeAlpha[p];
          if (sa === 0 || ba === 0) continue;
          masked[k] = srcRgba[k];
          masked[k + 1] = srcRgba[k + 1];
          masked[k + 2] = srcRgba[k + 2];
          masked[k + 3] = ba === 255 ? sa : clamp255((sa * ba) / 255);
        }
        const prevAlphas = new Uint8Array(shapeAlpha.length);
        for (let k = 3, p = 0; k < interior.length; k += 4, p += 1) prevAlphas[p] = interior[k];
        blendRgbaBuffers(interior, boxW, boxH, masked, 0, 0, boxW, boxH, {
          opacity: clampedOp,
          blendMode: mode,
          placement: "over",
        });
        for (let k = 3, p = 0; k < interior.length; k += 4, p += 1) {
          const cap = prevAlphas[p] > shapeAlpha[p] ? prevAlphas[p] : shapeAlpha[p];
          if (interior[k] > cap) interior[k] = cap;
        }
      };

      for (const b of cBehind) {
        compositeOntoInterior(b.data, b.opacity * cOp, b.blendMode);
      }
      compositeOntoInterior(cPixels, cEffectiveOp, cMode === "pass through" ? "normal" : cMode);
    };

    const blendClippedAsGroup = baseLayer.blendClippendElements !== false && baseLayer.blendClippedElements !== false;

    if (!baseEffectsActive) {
      for (let j = i + 1; j <= clipEnd; j += 1) applyClippedLayer(layers[j]);
      const baseMode = String(baseLayer.blendMode || "normal").toLowerCase();
      target.blitRgba(interior, boxLeft, boxTop, boxW, boxH, {
        opacity: baseOpacity,
        blendMode: baseMode === "pass through" ? "normal" : baseMode,
      });
      return;
    }

    if (blendClippedAsGroup) {
      // Photoshop default ("Blend Clipped Layers as Group" ON): clipped layers
      // blend into the base interior first, then base layer styles apply over/around it.
      for (let j = i + 1; j <= clipEnd; j += 1) applyClippedLayer(layers[j]);
    }

    const fxResult = renderLayerEffects({
      readBackdrop: target.readRect,
      interiorRgba: interior,
      shapeAlpha,
      boxLeft,
      boxTop,
      boxWidth: boxW,
      boxHeight: boxH,
      shapeBounds,
      sourceBounds: base.sourceBounds,
      docWidth: docW,
      docHeight: docH,
      effects: baseLayer.effects,
      // `interior` already had `baseFillOp` applied above.
      fillOpacity: 1,
      patterns,
      globalAngle: resolvedAngle,
      ppi: resolvedPpi,
      warnings,
    });

    if (!blendClippedAsGroup) {
      // Blend Clipped Layers as Group OFF: clipped layers sit on top of base interior effects.
      const prevInterior = fxResult.data;
      for (let k = 0; k < interior.length; k += 1) interior[k] = prevInterior[k];
      for (let j = i + 1; j <= clipEnd; j += 1) applyClippedLayer(layers[j]);
      fxResult.data = interior;
    }

    const baseMode = String(baseLayer.blendMode || "normal").toLowerCase();
    for (const behind of fxResult.behindEffects) {
      target.blitRgba(behind.data, behind.left, behind.top, behind.width, behind.height, {
        opacity: behind.opacity * baseOpacity,
        blendMode: behind.blendMode,
      });
    }
    target.blitRgba(fxResult.data, fxResult.left, fxResult.top, fxResult.width, fxResult.height, {
      opacity: baseOpacity,
      blendMode: baseMode === "pass through" ? "normal" : baseMode,
    });
  };

  const drawList = (layers, target) => {
    if (!Array.isArray(layers)) return;
    for (let i = 0; i < layers.length; i += 1) {
      const layer = layers[i];
      if (!layer) continue;

      let clipEnd = i;
      while (clipEnd + 1 < layers.length && layers[clipEnd + 1]?.clipping) {
        clipEnd += 1;
      }

      if (layer.hidden) {
        i = clipEnd;
        continue;
      }

      if (clipEnd === i) {
        drawSingleLayer(layer, target);
      } else {
        drawClippedStack(layers, i, clipEnd, target);
        i = clipEnd;
      }
    }
  };

  try {
    drawList(psd.children, root);
    return root.toImageData();
  } finally {
    root.dispose();
    pool?.disposeAll();
  }
}

/**
 * Decodes PSD bytes into final RGBA pixels, using the merged composite when
 * Photoshop wrote real merged data, stripping non-transparency extra alpha
 * channels, and compositing layers (with patterns, effects, masks, and fills)
 * in a single pass when Maximize Compatibility was off or no composite exists.
 */
export function decodePsdImage(bytes, readPsdFn, { createCanvas } = {}) {
  const headerInfo = inspectPsdHeader(bytes);
  const warnings = [];

  const compositeFromLayers = (fallbackCompositePsd = null) => {
    let full = null;
    try {
      full = readPsdFn(bytes, {
        skipThumbnail: true,
        skipCompositeImageData: true,
        skipLayerImageData: false,
        useImageData: true,
      });
    } catch {
      full = null;
    }

    if (full?.children?.length) {
      applyTolerantPsdDescriptors(full, bytes, headerInfo, warnings);
      let patterns = null;
      if (psdTreeNeedsPatterns(full.children)) {
        patterns = extractPsdPatterns(bytes, headerInfo);
        if (patterns.warnings?.length) warnings.push(...patterns.warnings);
      }
      const composited = compositePsdLayersToImageData(full, {
        createCanvas,
        patterns,
        globalAngle: headerInfo.globalAngle,
        ppi: headerInfo.ppi,
        warnings,
      });
      if (composited) {
        return {
          width: composited.width,
          height: composited.height,
          data: composited.data,
          bitsPerChannel: full.bitsPerChannel || fallbackCompositePsd?.bitsPerChannel || headerInfo.bitsPerChannel || 8,
          source: "layers",
          warnings: [...new Set(warnings)],
        };
      }
    }
    return null;
  };

  // Single-pass fast path when resource 1057 already tells us Maximize Compatibility is off.
  if (headerInfo.isPsd && headerInfo.hasRealMergedData === false) {
    const layered = compositeFromLayers(null);
    if (layered) return layered;
  }

  let psd = null;
  try {
    psd = readPsdFn(bytes, {
      skipThumbnail: true,
      skipLayerImageData: true,
      useImageData: true,
    });
  } catch {
    psd = null;
  }

  const rawComposite = psd?.imageData;
  const hasCompositePixels = Boolean(rawComposite?.data && rawComposite.width > 0 && rawComposite.height > 0);
  if (hasCompositePixels && hasRealMergedComposite(psd)) {
    if (shouldStripCompositeAlpha(headerInfo, psd)) {
      applyOpaqueCompositeAlpha(rawComposite);
    }
    return {
      width: rawComposite.width,
      height: rawComposite.height,
      data: rawComposite.data,
      bitsPerChannel: psd.bitsPerChannel,
      source: "composite",
      warnings: [],
    };
  }

  // Fallback when composite was missing or versionInfo was only discovered via ag-psd.
  if (!(headerInfo.isPsd && headerInfo.hasRealMergedData === false)) {
    const layered = compositeFromLayers(psd);
    if (layered) return layered;
  }

  if (hasCompositePixels) {
    if (shouldStripCompositeAlpha(headerInfo, psd)) {
      applyOpaqueCompositeAlpha(rawComposite);
    }
    return {
      width: rawComposite.width,
      height: rawComposite.height,
      data: rawComposite.data,
      bitsPerChannel: psd.bitsPerChannel,
      source: "composite-fallback",
      warnings: [...new Set(warnings)],
    };
  }

  return {
    missingComposite: true,
    width: psd?.width || headerInfo.width || 0,
    height: psd?.height || headerInfo.height || 0,
    warnings: [...new Set(warnings)],
  };
}
