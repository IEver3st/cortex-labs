import { parseDDSHeader } from "./dds-decode.js";
import {
  ddsLevelByteLength,
  encodeDdsNative,
  encodeDxt1,
  encodeDxt5,
  mipLevelSizes,
  rgbaToBgra,
  writeDds,
} from "./dds-encode.js";

export const LIVERY_COMPRESSION_FORMATS = ["BC7", "DXT5", "DXT1"];

const VALID_LIVERY_FORMATS = new Set(["BC7", "DXT5", "DXT1", "BGRA"]);
const DXGI_UNORM = { DXT1: 71, DXT3: 74, DXT5: 77, BC7: 98 };

export function normalizeLiveryFormat(value, options = undefined) {
  const upper = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (VALID_LIVERY_FORMATS.has(upper)) return upper;
  if (typeof options === "string") {
    const fallback = options.trim().toUpperCase();
    if (VALID_LIVERY_FORMATS.has(fallback)) return fallback;
  }
  return options?.native ? "BC7" : "DXT5";
}

export function formatSupportsSmoothAlpha(format) {
  return normalizeLiveryFormat(format) !== "DXT1";
}

function keepsAsIs(header) {
  if (["DXT1", "DXT3", "DXT5", "BC7", "BGRA"].includes(header.fmt)) return true;
  const masks = header.layout?.masks || [];
  return header.fmt === "MASKED" && header.layout.bitCount === 32
    && masks[0] === 0x00ff0000 && masks[1] === 0x0000ff00 && masks[2] === 0x000000ff && masks[3] === 0xff000000;
}

function holdsEveryLevel(bytes, header) {
  const count = Math.max(1, header.mipMapCount);
  const levels = mipLevelSizes(header.width, header.height, count);
  if (levels.length < count) return false;
  const block = header.blockSize > 1 ? header.blockSize : 1;
  const length = levels.reduce((sum, level) => sum + Math.ceil(level.width / block) * Math.ceil(level.height / block) * header.blockBytes, header.dataOffset);
  return bytes.length >= length;
}

export function hasTransparency(rgba) {
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] !== 255) return true;
  }
  return false;
}

export function hasPartialTransparency(rgba) {
  for (let i = 3; i < rgba.length; i += 4) {
    const alpha = rgba[i];
    if (alpha > 0 && alpha < 255) return true;
  }
  return false;
}

export function resolvedMipCount(width, height, count = 0) {
  const full = mipLevelSizes(width, height, 32);
  if (!full.length) return 0;
  const blocks = full.filter((size) => Math.min(size.width, size.height) >= 4).length || 1;
  return count > 0 ? Math.min(count, full.length) : blocks;
}

export function estimateDdsBytes(width, height, levels = 0, format = "DXT5") {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 16384 || height > 16384) {
    return 0;
  }
  const resolvedFormat = normalizeLiveryFormat(format);
  const count = resolvedMipCount(width, height, levels);
  const sizes = mipLevelSizes(width, height, count);
  let total = 0;
  for (const size of sizes) {
    total += ddsLevelByteLength(resolvedFormat, size.width, size.height);
  }
  return total;
}

function axisWeights(source, target) {
  const weights = [];
  if (target <= source) {
    const scale = source / target;
    for (let i = 0; i < target; i += 1) {
      const start = i * scale;
      const end = start + scale;
      const taps = [];
      for (let s = Math.floor(start); s < Math.min(source, Math.ceil(end)); s += 1) {
        const cover = Math.min(end, s + 1) - Math.max(start, s);
        if (cover > 1e-6) taps.push([s, cover / scale]);
      }
      weights.push(taps);
    }
  } else {
    const scale = source / target;
    for (let i = 0; i < target; i += 1) {
      const at = Math.min(source - 1, Math.max(0, (i + 0.5) * scale - 0.5));
      const low = Math.floor(at);
      const high = Math.min(source - 1, low + 1);
      const t = at - low;
      weights.push(high === low || t === 0 ? [[low, 1]] : [[low, 1 - t], [high, t]]);
    }
  }
  return weights;
}

function resamplePass(src, width, height, weights, horizontal) {
  const outW = horizontal ? weights.length : width;
  const outH = horizontal ? height : weights.length;
  const out = new Float32Array(outW * outH * 4);
  for (let y = 0; y < outH; y += 1) {
    for (let x = 0; x < outW; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (const [s, w] of weights[horizontal ? x : y]) {
        const i = horizontal ? (y * width + s) * 4 : (s * width + x) * 4;
        r += src[i] * w;
        g += src[i + 1] * w;
        b += src[i + 2] * w;
        a += src[i + 3] * w;
      }
      const o = (y * outW + x) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = a;
    }
  }
  return out;
}

function premultiplied(rgba) {
  const out = new Float32Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    out[i] = rgba[i] * a;
    out[i + 1] = rgba[i + 1] * a;
    out[i + 2] = rgba[i + 2] * a;
    out[i + 3] = rgba[i + 3];
  }
  return out;
}

function unpremultiplied(values) {
  const out = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i += 4) {
    const a = values[i + 3];
    const scale = a > 1e-3 ? 255 / a : 0;
    out[i] = Math.min(255, Math.round(values[i] * scale));
    out[i + 1] = Math.min(255, Math.round(values[i + 1] * scale));
    out[i + 2] = Math.min(255, Math.round(values[i + 2] * scale));
    out[i + 3] = Math.min(255, Math.round(a));
  }
  return out;
}

export function resizeRgba(rgba, width, height, toWidth, toHeight) {
  if (rgba?.length !== width * height * 4) throw new Error(`Expected ${width}x${height} RGBA pixels.`);
  if (width === toWidth && height === toHeight) return rgba;
  const horizontal = resamplePass(premultiplied(rgba), width, height, axisWeights(width, toWidth), true);
  return unpremultiplied(resamplePass(horizontal, toWidth, height, axisWeights(height, toHeight), false));
}

export function buildMipChain(rgba, width, height, count = 0) {
  const sizes = mipLevelSizes(width, height, resolvedMipCount(width, height, count));
  const levels = [{ width, height, data: rgba }];
  for (let index = 1; index < sizes.length; index += 1) {
    const previous = levels[index - 1];
    const { width: w, height: h } = sizes[index];
    const out = new Uint8Array(w * h * 4);
    const src = previous.data;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        for (let dy = 0; dy < 2; dy += 1) {
          const sy = Math.min(previous.height - 1, y * 2 + dy);
          for (let dx = 0; dx < 2; dx += 1) {
            const i = (sy * previous.width + Math.min(previous.width - 1, x * 2 + dx)) * 4;
            const alpha = src[i + 3];
            r += src[i] * alpha;
            g += src[i + 1] * alpha;
            b += src[i + 2] * alpha;
            a += alpha;
          }
        }
        const o = (y * w + x) * 4;
        if (a > 0) {
          out[o] = Math.round(r / a);
          out[o + 1] = Math.round(g / a);
          out[o + 2] = Math.round(b / a);
        }
        out[o + 3] = Math.round(a / 4);
      }
    }
    levels.push({ width: w, height: h, data: out });
  }
  return levels;
}

export function prepareLiveryRgba(source, { width, height, levels = 0, format, forceReencode = false }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 4 || height < 4 || width > 8192 || height > 8192) {
    throw new Error(`Cannot write a ${width}x${height} livery.`);
  }
  const mipCount = resolvedMipCount(width, height, levels);
  const resolvedFormat = normalizeLiveryFormat(format);
  if (source?.dds && !forceReencode) {
    const header = parseDDSHeader(source.dds);
    const storedFormat = header?.fmt === "MASKED" ? "BGRA" : header?.fmt;
    const matches = !format || (storedFormat === resolvedFormat && header.mipMapCount === mipCount);
    if (matches && header && header.width === width && header.height === height && keepsAsIs(header) && holdsEveryLevel(source.dds, header)) {
      let bytes = source.dds;
      if (format && header.srgb && DXGI_UNORM[storedFormat]) {
        bytes = new Uint8Array(source.dds);
        new DataView(bytes.buffer).setUint32(128, DXGI_UNORM[storedFormat], true);
      }
      return {
        passthrough: true,
        bytes,
        width,
        height,
        format: storedFormat,
        levels: header.mipMapCount,
        mipCount: header.mipMapCount,
        rgba: null,
        hasPartialTransparency: false,
      };
    }
  }
  if (!source?.rgba) throw new Error("The livery image has no pixels to write.");
  const fitted = resizeRgba(source.rgba, source.width, source.height, width, height);
  return {
    passthrough: false,
    bytes: null,
    width,
    height,
    format: resolvedFormat,
    levels: mipCount,
    mipCount,
    rgba: fitted,
    hasPartialTransparency: hasPartialTransparency(fitted),
  };
}

export function buildLiveryTexture(source, { width, height, levels = 0, format, forceReencode = false }) {
  const prepared = prepareLiveryRgba(source, { width, height, levels, format, forceReencode });
  if (prepared.passthrough) {
    return {
      bytes: prepared.bytes,
      width: prepared.width,
      height: prepared.height,
      format: prepared.format,
      levels: prepared.levels,
      passthrough: true,
    };
  }
  if (prepared.format === "BC7") throw new Error("BC7 encoding requires the desktop app. Choose DXT5 or DXT1 to continue.");
  const jsFormat = prepared.format;
  const chain = buildMipChain(prepared.rgba, width, height, prepared.mipCount);
  const encoded = chain.map((level) => {
    if (jsFormat === "DXT1") return encodeDxt1(level.data, level.width, level.height);
    if (jsFormat === "BGRA") return rgbaToBgra(level.data);
    return encodeDxt5(level.data, level.width, level.height);
  });
  const bytes = writeDds({
    format: jsFormat,
    width,
    height,
    levels: encoded,
  });
  return { bytes, width, height, format: jsFormat, levels: chain.length, passthrough: false };
}

export async function encodePreparedLiveryTarget(prepared, { invoke = null, fallbackEncode = null } = {}) {
  if (prepared.passthrough) {
    return {
      bytes: prepared.bytes,
      width: prepared.width,
      height: prepared.height,
      format: prepared.format,
      levels: prepared.levels,
      passthrough: true,
    };
  }
  if (typeof invoke === "function") {
    try {
      const bytes = await encodeDdsNative({
        invoke,
        format: prepared.format,
        width: prepared.width,
        height: prepared.height,
        mipCount: prepared.mipCount,
        rgba: prepared.rgba,
      });
      const header = parseDDSHeader(bytes);
      const format = header?.fmt === "MASKED" ? "BGRA" : header?.fmt;
      if (!header || format !== prepared.format || header.width !== prepared.width || header.height !== prepared.height
        || header.mipMapCount !== prepared.mipCount || !holdsEveryLevel(bytes, header)) {
        throw new Error("Native DDS output does not match the requested format, dimensions or mip count.");
      }
      return {
        bytes,
        width: header.width,
        height: header.height,
        format,
        levels: header.mipMapCount,
        passthrough: false,
      };
    } catch (error) {
      if (prepared.format === "BC7") throw new Error(`BC7 encoding failed. ${error?.message || error}`);
      if (typeof fallbackEncode === "function") return fallbackEncode(prepared, error);
    }
  }
  if (typeof fallbackEncode === "function") return fallbackEncode(prepared, null);
  return buildLiveryTexture(
    { width: prepared.width, height: prepared.height, rgba: prepared.rgba },
    {
      width: prepared.width,
      height: prepared.height,
      levels: prepared.mipCount,
      format: prepared.format,
      forceReencode: true,
    },
  );
}

export function thumbnailRgba(rgba, width, height, size = 96) {
  const scale = Math.min(1, size / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  return { width: w, height: h, data: resizeRgba(rgba, width, height, w, h) };
}
