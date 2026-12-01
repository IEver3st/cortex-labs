/**
 * Pure binary scanner for PSD/PSB header metadata (resource 1057 Version Info,
 * global lighting, resolution) and embedded pattern bitmaps (`Patt` / `Pat2` /
 * `Pat3` blocks in Layer & Mask Additional Layer Information).
 *
 * `ag-psd` intentionally skips `Patt` blocks and does not register `Pat2` or
 * `Pat3`. Parsing them directly enables Pattern Overlay, Pattern Fill (`PtFl`),
 * and pattern-filled Stroke rendering when compositing layered PSDs.
 */

import { Inflate } from "pako";

const MAX_PATTERN_DIM = 8192;
const MAX_PATTERN_PIXELS = 32_000_000;
const MAX_TOTAL_PATTERN_PIXELS = 128_000_000;
const MAX_PATTERN_CHANNELS = 64;

// Keys that use 8-byte lengths in PSB even when tagged with `8BIM`.
const PSB_LARGE_KEYS = new Set([
  "LMsk",
  "Lr16",
  "Lr32",
  "Layr",
  "Mt16",
  "Mt32",
  "Mtrn",
  "Alph",
  "FMsk",
  "lnk2",
  "FEid",
  "FXid",
  "PxSD",
  "cinf",
]);

function readSig(bytes, offset) {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

function readU64Safe(view, offset) {
  const hi = view.getUint32(offset, false);
  const lo = view.getUint32(offset + 4, false);
  if (hi > 0x1fffff) return Number.MAX_SAFE_INTEGER;
  return hi * 2 ** 32 + lo;
}

function readSectionSize(view, offset, sizeBytes) {
  if (sizeBytes === 8) return readU64Safe(view, offset);
  return view.getUint32(offset, false);
}

/**
 * Inspects a PSD/PSB header, Image Resources (Version Info 1057, Global Light
 * 1037/1049, Resolution 1005), and Layer Info header without decoding pixels.
 *
 * Also locates the global Additional Layer Info byte range so pattern blocks
 * can be parsed lazily in one pass without re-scanning the file.
 */
export function inspectPsdHeader(bytes) {
  const empty = {
    isPsd: false,
    isPsb: false,
    channels: 0,
    width: 0,
    height: 0,
    bitsPerChannel: 0,
    colorMode: -1,
    layerCount: null,
    hasMergedTransparency: null,
    hasRealMergedData: null,
    globalAngle: null,
    globalAltitude: null,
    ppi: 72,
    layerInfoStart: 0,
    layerInfoEnd: 0,
    globalAdditionalInfoStart: 0,
    globalAdditionalInfoEnd: 0,
  };
  if (!bytes || bytes.byteLength < 26) return empty;
  if (bytes[0] !== 0x38 || bytes[1] !== 0x42 || bytes[2] !== 0x50 || bytes[3] !== 0x53) {
    return empty;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = bytes.byteLength;
  const version = view.getUint16(4, false);
  if (version !== 1 && version !== 2) return empty;
  const isPsb = version === 2;

  const info = {
    ...empty,
    isPsd: true,
    isPsb,
    channels: view.getUint16(12, false),
    height: view.getUint32(14, false),
    width: view.getUint32(18, false),
    bitsPerChannel: view.getUint16(22, false),
    colorMode: view.getUint16(24, false),
  };

  let offset = 26;
  // Color Mode Data section
  if (offset + 4 > length) return info;
  const colorModeLen = view.getUint32(offset, false);
  offset += 4 + colorModeLen;
  if (offset > length) return info;

  // Image Resources section
  if (offset + 4 > length) return info;
  const resourcesLen = view.getUint32(offset, false);
  const resourcesStart = offset + 4;
  const resourcesEnd = resourcesStart + resourcesLen;
  if (resourcesEnd > length) return info;

  let resOff = resourcesStart;
  while (resOff + 12 <= resourcesEnd) {
    const sig = readSig(bytes, resOff);
    if (sig !== "8BIM" && sig !== "8B64") break;
    resOff += 4;
    const id = view.getUint16(resOff, false);
    resOff += 2;
    const nameLen = bytes[resOff];
    const nameTotal = 1 + nameLen + ((1 + nameLen) & 1);
    resOff += nameTotal;
    if (resOff + 4 > resourcesEnd) break;
    const dataLen = view.getUint32(resOff, false);
    resOff += 4;
    const dataEnd = resOff + dataLen;
    if (dataEnd > resourcesEnd) break;

    if (id === 1057 && dataLen >= 5) {
      const ver = view.getUint32(resOff, false);
      if (ver === 1) {
        info.hasRealMergedData = bytes[resOff + 4] !== 0;
      }
    } else if (id === 1037 && dataLen >= 4) {
      info.globalAngle = view.getInt32(resOff, false);
    } else if (id === 1049 && dataLen >= 4) {
      info.globalAltitude = view.getUint32(resOff, false);
    } else if (id === 1005 && dataLen >= 4) {
      // Resource 1005 always stores horizontalResolution in pixels/inch; the unit field is display-only.
      const hRes = view.getUint32(resOff, false) / 65536;
      if (Number.isFinite(hRes) && hRes > 0) {
        info.ppi = hRes;
      }
    }

    resOff = dataEnd + (dataLen & 1);
  }
  offset = resourcesEnd;

  // Layer and Mask Information section
  const sizeBytes = isPsb ? 8 : 4;
  if (offset + sizeBytes > length) return info;
  const lmiLen = readSectionSize(view, offset, sizeBytes);
  const lmiStart = offset + sizeBytes;
  const lmiEnd = lmiStart + lmiLen;
  if (lmiLen === 0 || lmiEnd > length || lmiStart + sizeBytes > lmiEnd) return info;

  const layerInfoLen = readSectionSize(view, lmiStart, sizeBytes);
  const layerInfoStart = lmiStart + sizeBytes;
  const layerInfoEnd = Math.min(lmiEnd, layerInfoStart + layerInfoLen);
  if (layerInfoLen >= 2 && layerInfoStart + 2 <= lmiEnd) {
    const layerCount = view.getInt16(layerInfoStart, false);
    info.layerCount = layerCount;
    info.hasMergedTransparency = layerCount === 0 ? null : layerCount < 0;
    info.layerInfoStart = layerInfoStart;
    info.layerInfoEnd = layerInfoEnd;
  }

  let extraOff = layerInfoStart + layerInfoLen + (layerInfoLen & 1);
  if (extraOff + 4 <= lmiEnd) {
    const maybeSig = readSig(bytes, extraOff);
    if (maybeSig === "8BIM" || maybeSig === "8B64") {
      // Some third-party PSD writers omit the Global Layer Mask Info section.
      info.globalAdditionalInfoStart = extraOff;
      info.globalAdditionalInfoEnd = lmiEnd;
    } else {
      const globalMaskLen = view.getUint32(extraOff, false);
      extraOff += 4 + globalMaskLen;
      if (extraOff <= lmiEnd) {
        info.globalAdditionalInfoStart = extraOff;
        info.globalAdditionalInfoEnd = lmiEnd;
      }
    }
  }

  // 16-bit and 32-bit PSDs store layer records inside global `Lr16` / `Lr32`
  // (or `Layr`) Additional Layer Info blocks with an empty main Layer Info.
  if (
    !info.layerInfoStart &&
    info.globalAdditionalInfoStart > 0 &&
    info.globalAdditionalInfoStart < info.globalAdditionalInfoEnd
  ) {
    let gOff = info.globalAdditionalInfoStart;
    const gEnd = info.globalAdditionalInfoEnd;
    while (gOff + 12 <= gEnd) {
      while (gOff < gEnd && bytes[gOff] === 0) gOff += 1;
      if (gOff + 12 > gEnd) break;
      const aligned = realignToBlockSignature(bytes, gOff, info.globalAdditionalInfoStart, gEnd);
      if (!aligned) break;
      gOff = aligned.offset;
      const sig = aligned.sig;
      const key = readSig(bytes, gOff + 4);
      gOff += 8;
      const is64 = sig === "8B64" || (isPsb && PSB_LARGE_KEYS.has(key));
      const lenBytes = is64 ? 8 : 4;
      if (gOff + lenBytes > gEnd) break;
      const blockLen = readSectionSize(view, gOff, lenBytes);
      gOff += lenBytes;
      const blockEnd = gOff + blockLen;
      if (blockEnd > gEnd || blockEnd < gOff) break;
      if ((key === "Lr16" || key === "Lr32" || key === "Layr") && blockLen >= 2) {
        const layerCount = view.getInt16(gOff, false);
        info.layerCount = layerCount;
        info.hasMergedTransparency = layerCount === 0 ? null : layerCount < 0;
        info.layerInfoStart = gOff;
        info.layerInfoEnd = blockEnd;
        break;
      }
      gOff = blockEnd + (blockLen & 1);
    }
  }
  return info;
}

function decodeUtf16Be(bytes, start, charCount) {
  let out = "";
  for (let i = 0; i < charCount; i += 1) {
    const code = (bytes[start + i * 2] << 8) | bytes[start + i * 2 + 1];
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function decodeLatin1(bytes, start, len) {
  let out = "";
  for (let i = 0; i < len; i += 1) {
    const code = bytes[start + i];
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function decodePackBitsRle(bytes, dataStart, dataEnd, width, height, bytesPerSample) {
  const rowBytes = width * bytesPerSample;
  const countTableLen = height * 2;
  if (dataStart + countTableLen > dataEnd) {
    throw new Error("Truncated pattern RLE row table");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rowLengths = new Uint16Array(height);
  for (let y = 0; y < height; y += 1) {
    rowLengths[y] = view.getUint16(dataStart + y * 2, false);
  }
  const out = new Uint8Array(rowBytes * height);
  let src = dataStart + countTableLen;
  for (let y = 0; y < height; y += 1) {
    const rowEnd = src + rowLengths[y];
    if (rowEnd > dataEnd) throw new Error("Truncated pattern RLE row data");
    let dst = y * rowBytes;
    const dstEnd = dst + rowBytes;
    while (src < rowEnd && dst < dstEnd) {
      const header = view.getInt8(src);
      src += 1;
      if (header >= 0) {
        const count = header + 1;
        if (src + count > rowEnd || dst + count > dstEnd) {
          const copyCount = Math.min(count, rowEnd - src, dstEnd - dst);
          if (copyCount > 0) out.set(bytes.subarray(src, src + copyCount), dst);
          src += count;
          dst += count;
        } else {
          out.set(bytes.subarray(src, src + count), dst);
          src += count;
          dst += count;
        }
      } else if (header !== -128) {
        const count = 1 - header;
        if (src >= rowEnd) break;
        const val = bytes[src];
        src += 1;
        const fillEnd = Math.min(dst + count, dstEnd);
        out.fill(val, dst, fillEnd);
        dst = fillEnd;
      }
    }
    src = rowEnd;
  }
  return out;
}

function inflateBounded(compressed, maxOutputBytes) {
  const inflator = new Inflate();
  const out = new Uint8Array(maxOutputBytes);
  let written = 0;
  let overflow = false;
  inflator.onData = (chunk) => {
    if (overflow) return;
    if (written + chunk.byteLength > maxOutputBytes) {
      overflow = true;
      return;
    }
    out.set(chunk, written);
    written += chunk.byteLength;
  };
  const CHUNK_SIZE = 32768;
  for (let pos = 0; pos < compressed.byteLength; pos += CHUNK_SIZE) {
    const end = Math.min(pos + CHUNK_SIZE, compressed.byteLength);
    inflator.push(compressed.subarray(pos, end), end >= compressed.byteLength);
    if (overflow) throw new Error("ZIP pattern channel exceeds expected bounds");
    if (inflator.err) throw new Error(inflator.msg || "Corrupt ZIP pattern channel");
  }
  if (written < maxOutputBytes) {
    throw new Error("Truncated ZIP pattern channel");
  }
  return out;
}

function decodeChannelPlane(bytes, dataStart, dataEnd, width, height, depth, compression) {
  if (depth === 1) {
    const rowBytes = Math.ceil(width / 8);
    const expectedBytes = rowBytes * height;
    if (expectedBytes === 0) return new Uint8Array(0);
    let raw;
    if (compression === 0) {
      if (dataStart + expectedBytes > dataEnd) throw new Error("Truncated raw 1-bit pattern channel");
      raw = bytes.subarray(dataStart, dataStart + expectedBytes);
    } else if (compression === 1) {
      raw = decodePackBitsRle(bytes, dataStart, dataEnd, rowBytes, height, 1);
    } else if (compression === 2 || compression === 3) {
      raw = inflateBounded(bytes.subarray(dataStart, dataEnd), expectedBytes);
      if (compression === 3) {
        for (let y = 0; y < height; y += 1) {
          const base = y * rowBytes;
          for (let x = 1; x < rowBytes; x += 1) {
            raw[base + x] = (raw[base + x] + raw[base + x - 1]) & 0xff;
          }
        }
      }
    } else {
      throw new Error(`Unsupported pattern compression mode: ${compression}`);
    }
    const plane8 = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      const srcRow = y * rowBytes;
      const dstRow = y * width;
      for (let x = 0; x < width; x += 1) {
        const bit = (raw[srcRow + (x >> 3)] >> (7 - (x & 7))) & 1;
        // Photoshop 1-bit Bitmap: 1 = black ink (0), 0 = white paper (255).
        plane8[dstRow + x] = bit ? 0 : 255;
      }
    }
    return plane8;
  }

  const bytesPerSample = depth === 32 ? 4 : depth === 16 ? 2 : 1;
  const expectedBytes = width * height * bytesPerSample;
  if (expectedBytes === 0) return new Uint8Array(0);

  let raw;
  if (compression === 0) {
    if (dataStart + expectedBytes > dataEnd) {
      throw new Error("Truncated raw pattern channel");
    }
    raw = bytes.subarray(dataStart, dataStart + expectedBytes);
  } else if (compression === 1) {
    raw = decodePackBitsRle(bytes, dataStart, dataEnd, width, height, bytesPerSample);
  } else if (compression === 2 || compression === 3) {
    const compressed = bytes.subarray(dataStart, dataEnd);
    raw = inflateBounded(compressed, expectedBytes);
    if (compression === 3) {
      // Undo horizontal delta prediction per scanline.
      const rowBytes = width * bytesPerSample;
      if (bytesPerSample === 1) {
        for (let y = 0; y < height; y += 1) {
          const base = y * rowBytes;
          for (let x = 1; x < rowBytes; x += 1) {
            raw[base + x] = (raw[base + x] + raw[base + x - 1]) & 0xff;
          }
        }
      } else if (bytesPerSample === 2) {
        for (let y = 0; y < height; y += 1) {
          const base = y * rowBytes;
          let prev = (raw[base] << 8) | raw[base + 1];
          for (let x = 2; x < rowBytes; x += 2) {
            const cur = ((raw[base + x] << 8) | raw[base + x + 1]) + prev;
            prev = cur & 0xffff;
            raw[base + x] = (prev >> 8) & 0xff;
            raw[base + x + 1] = prev & 0xff;
          }
        }
      } else {
        // 32-bit float prediction stores byte-planes per scanline, delta-coded.
        for (let y = 0; y < height; y += 1) {
          const base = y * rowBytes;
          for (let x = 1; x < rowBytes; x += 1) {
            raw[base + x] = (raw[base + x] + raw[base + x - 1]) & 0xff;
          }
          const copy = raw.slice(base, base + rowBytes);
          for (let x = 0; x < width; x += 1) {
            raw[base + x * 4] = copy[x];
            raw[base + x * 4 + 1] = copy[width + x];
            raw[base + x * 4 + 2] = copy[width * 2 + x];
            raw[base + x * 4 + 3] = copy[width * 3 + x];
          }
        }
      }
    }
  } else {
    throw new Error(`Unsupported pattern compression mode: ${compression}`);
  }

  if (bytesPerSample === 1) return raw;
  const plane8 = new Uint8Array(width * height);
  if (bytesPerSample === 2) {
    for (let i = 0; i < plane8.length; i += 1) {
      plane8[i] = raw[i * 2];
    }
    return plane8;
  }
  const fView = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  for (let i = 0; i < plane8.length; i += 1) {
    const f = fView.getFloat32(i * 4, false);
    const clamped = Number.isFinite(f) ? Math.max(0, Math.min(1, f)) : 0;
    const srgb = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
    plane8[i] = Math.max(0, Math.min(255, Math.round(srgb * 255)));
  }
  return plane8;
}

function copyPlaneToRgba(plane, cw, ch, ox, oy, rgba, width, height, channelOffset) {
  const x0 = Math.max(0, -ox);
  const y0 = Math.max(0, -oy);
  const x1 = Math.min(cw, width - ox);
  const y1 = Math.min(ch, height - oy);
  for (let y = y0; y < y1; y += 1) {
    const dstRow = ((oy + y) * width + ox) * 4 + channelOffset;
    const srcRow = y * cw;
    for (let x = x0; x < x1; x += 1) {
      rgba[dstRow + x * 4] = plane[srcRow + x];
    }
  }
}

function copyAlphaPlaneToRgba(plane, cw, ch, ox, oy, rgba, width, height) {
  // If the transparency channel covers only a sub-rect, pixels outside it are transparent.
  if (ox !== 0 || oy !== 0 || cw < width || ch < height) {
    for (let i = 3; i < rgba.length; i += 4) rgba[i] = 0;
  }
  copyPlaneToRgba(plane, cw, ch, ox, oy, rgba, width, height, 3);
}

function labChannelBytesToRgb(lByte, aByte, bByte) {
  // Photoshop Lab uses CIE D50 white point; convert via Bradford D50 -> sRGB D65.
  const L = (lByte * 100) / 255;
  const a = aByte - 128;
  const b = bByte - 128;
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;
  const inv = (t) => (t > 0.206893034 ? t * t * t : (t - 16 / 116) / 7.787);
  const x = 0.96422 * inv(fx);
  const y = 1.0 * inv(fy);
  const z = 0.82521 * inv(fz);
  const toSrgb = (c) => {
    const clamped = Math.max(0, Math.min(1, c));
    const v = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(v * 255)));
  };
  return [
    toSrgb(3.1338561 * x - 1.6168667 * y - 0.4906146 * z),
    toSrgb(-0.9787684 * x + 1.9161415 * y + 0.033454 * z),
    toSrgb(0.0719453 * x - 0.2289914 * y + 1.4052427 * z),
  ];
}

function parseSinglePatternRecord(bytes, view, recordStart, recordEnd, budget) {
  let off = recordStart;
  if (off + 12 > recordEnd) throw new Error("Truncated pattern header");

  const version = view.getUint32(off, false);
  off += 4;
  if (version !== 1) throw new Error(`Unsupported pattern version: ${version}`);

  const colorMode = view.getUint32(off, false);
  off += 4;
  if (
    colorMode !== 0 &&
    colorMode !== 1 &&
    colorMode !== 2 &&
    colorMode !== 3 &&
    colorMode !== 4 &&
    colorMode !== 9
  ) {
    throw new Error(`Unsupported pattern color mode: ${colorMode}`);
  }

  // Point (vertical, horizontal) — informational; real bounds live in VMAL.
  off += 4;

  // Unicode name
  if (off + 4 > recordEnd) throw new Error("Truncated pattern name length");
  const nameChars = view.getUint32(off, false);
  off += 4;
  const nameBytes = nameChars * 2;
  if (nameChars > 65536 || off + nameBytes > recordEnd) {
    throw new Error("Truncated pattern name");
  }
  const name = decodeUtf16Be(bytes, off, nameChars);
  off += nameBytes;

  // Pascal ID (1-byte aligned)
  if (off + 1 > recordEnd) throw new Error("Truncated pattern id");
  const idLen = bytes[off];
  off += 1;
  if (off + idLen > recordEnd) throw new Error("Truncated pattern id string");
  const id = decodeLatin1(bytes, off, idLen);
  off += idLen;

  let palette = null;
  let transparentIndex = -1;
  if (colorMode === 2) {
    if (off + 772 > recordEnd) throw new Error("Truncated indexed pattern palette");
    palette = bytes.subarray(off, off + 768);
    off += 768;
    const colorCount = view.getUint16(off, false);
    off += 2;
    const rawTransparentIndex = view.getInt16(off, false);
    off += 2;
    if (rawTransparentIndex >= 0 && rawTransparentIndex < 256 && !(colorCount === 0 && rawTransparentIndex === 0)) {
      transparentIndex = rawTransparentIndex;
    }
  }

  // Virtual Memory Array List (VMAL)
  if (off + 28 > recordEnd) throw new Error("Truncated pattern VMAL header");
  const vmalVersion = view.getUint32(off, false);
  off += 4;
  if (vmalVersion !== 3) throw new Error(`Unsupported pattern VMAL version: ${vmalVersion}`);

  const vmalLen = view.getUint32(off, false);
  off += 4;
  const vmalEnd = Math.min(recordEnd, off + vmalLen);
  if (off + 20 > vmalEnd) throw new Error("Truncated pattern VMAL bounds");

  const top = view.getInt32(off, false);
  const left = view.getInt32(off + 4, false);
  const bottom = view.getInt32(off + 8, false);
  const right = view.getInt32(off + 12, false);
  const channelsCount = view.getUint32(off + 16, false);
  off += 20;

  const width = right - left;
  const height = bottom - top;
  const pixelCount = width * height;
  if (
    width <= 0 ||
    height <= 0 ||
    width > MAX_PATTERN_DIM ||
    height > MAX_PATTERN_DIM ||
    pixelCount > MAX_PATTERN_PIXELS ||
    (budget && budget.usedPixels + pixelCount > MAX_TOTAL_PATTERN_PIXELS) ||
    channelsCount > MAX_PATTERN_CHANNELS
  ) {
    throw new Error(`Invalid pattern dimensions (${width}x${height}, channels=${channelsCount})`);
  }
  if (budget) budget.usedPixels += pixelCount;

  const rgba = new Uint8ClampedArray(pixelCount * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;

  const cmykPlanes = colorMode === 4 ? [null, null, null, null] : null;
  const labPlanes = colorMode === 9 ? [null, null, null] : null;
  // Collect transparency/mask candidates and apply the highest-priority alpha
  // plane once so a second alpha write never clears an earlier inset alpha.
  let alphaCandidate = null;
  const recordAlpha = (priority, plane, cw, ch, ox, oy) => {
    if (!alphaCandidate || priority > alphaCandidate.priority) {
      alphaCandidate = { priority, plane, cw, ch, ox, oy };
    }
  };
  const totalSlots = channelsCount + 2;

  for (let slot = 0; slot < totalSlots && off + 4 <= vmalEnd; slot += 1) {
    const written = view.getUint32(off, false);
    off += 4;
    if (!written) continue;

    if (off + 4 > vmalEnd) throw new Error("Truncated pattern VMAL channel length");
    const arrLen = view.getUint32(off, false);
    off += 4;
    if (arrLen === 0) continue;
    const arrEnd = off + arrLen;
    if (arrLen < 23 || arrEnd > vmalEnd) {
      throw new Error("Invalid pattern VMAL channel bounds");
    }

    const pixelDepth = view.getUint32(off, false);
    const ctop = view.getInt32(off + 4, false);
    const cleft = view.getInt32(off + 8, false);
    const cbottom = view.getInt32(off + 12, false);
    const cright = view.getInt32(off + 16, false);
    const pixelDepth2 = view.getUint16(off + 20, false);
    const compression = bytes[off + 22];
    const dataStart = off + 23;
    off = arrEnd;

    if (
      (pixelDepth !== 1 && pixelDepth !== 8 && pixelDepth !== 16 && pixelDepth !== 32) ||
      pixelDepth2 !== pixelDepth
    ) {
      throw new Error(`Unsupported pattern channel bit depth: ${pixelDepth}/${pixelDepth2}`);
    }

    const cw = cright - cleft;
    const ch = cbottom - ctop;
    if (cw < 0 || ch < 0 || cw > MAX_PATTERN_DIM || ch > MAX_PATTERN_DIM || cw * ch > MAX_PATTERN_PIXELS) {
      throw new Error(`Invalid pattern channel bounds (${cw}x${ch})`);
    }
    if (cw === 0 || ch === 0) continue;

    const plane = decodeChannelPlane(bytes, dataStart, arrEnd, cw, ch, pixelDepth, compression);
    const ox = cleft - left;
    const oy = ctop - top;

    if (colorMode === 3) {
      if (slot < 3) {
        copyPlaneToRgba(plane, cw, ch, ox, oy, rgba, width, height, slot);
      } else if (slot === channelsCount + 1) {
        recordAlpha(3, plane, cw, ch, ox, oy);
      } else if (slot === 3 && channelsCount === 4) {
        recordAlpha(2, plane, cw, ch, ox, oy);
      } else if (slot === channelsCount) {
        recordAlpha(1, plane, cw, ch, ox, oy);
      }
    } else if (colorMode === 0 || colorMode === 1) {
      if (slot === 0) {
        copyPlaneToRgba(plane, cw, ch, ox, oy, rgba, width, height, 0);
        copyPlaneToRgba(plane, cw, ch, ox, oy, rgba, width, height, 1);
        copyPlaneToRgba(plane, cw, ch, ox, oy, rgba, width, height, 2);
      } else if (slot === channelsCount + 1) {
        recordAlpha(3, plane, cw, ch, ox, oy);
      } else if (slot === 1 && channelsCount === 2) {
        recordAlpha(2, plane, cw, ch, ox, oy);
      } else if (slot === channelsCount) {
        recordAlpha(1, plane, cw, ch, ox, oy);
      }
    } else if (colorMode === 2) {
      if (slot === 0 && palette) {
        const x0 = Math.max(0, -ox);
        const y0 = Math.max(0, -oy);
        const x1 = Math.min(cw, width - ox);
        const y1 = Math.min(ch, height - oy);
        for (let y = y0; y < y1; y += 1) {
          const dstRow = ((oy + y) * width + ox) * 4;
          const srcRow = y * cw;
          for (let x = x0; x < x1; x += 1) {
            const idx = plane[srcRow + x];
            const dst = dstRow + x * 4;
            rgba[dst] = palette[idx * 3];
            rgba[dst + 1] = palette[idx * 3 + 1];
            rgba[dst + 2] = palette[idx * 3 + 2];
            if (idx === transparentIndex) rgba[dst + 3] = 0;
          }
        }
      } else if (slot === channelsCount + 1) {
        recordAlpha(3, plane, cw, ch, ox, oy);
      } else if (slot === 1 && channelsCount === 2) {
        recordAlpha(2, plane, cw, ch, ox, oy);
      } else if (slot === channelsCount) {
        recordAlpha(1, plane, cw, ch, ox, oy);
      }
    } else if (colorMode === 4) {
      if (slot < 4) {
        const full = new Uint8Array(width * height);
        full.fill(255);
        const x0 = Math.max(0, -ox);
        const y0 = Math.max(0, -oy);
        const x1 = Math.min(cw, width - ox);
        const y1 = Math.min(ch, height - oy);
        for (let y = y0; y < y1; y += 1) {
          const dstRow = (oy + y) * width + ox;
          const srcRow = y * cw;
          for (let x = x0; x < x1; x += 1) {
            full[dstRow + x] = plane[srcRow + x];
          }
        }
        cmykPlanes[slot] = full;
      } else if (slot === channelsCount + 1) {
        recordAlpha(3, plane, cw, ch, ox, oy);
      } else if (slot === 4 && channelsCount === 5) {
        recordAlpha(2, plane, cw, ch, ox, oy);
      } else if (slot === channelsCount) {
        recordAlpha(1, plane, cw, ch, ox, oy);
      }
    } else if (colorMode === 9) {
      if (slot < 3) {
        const full = new Uint8Array(width * height);
        full.fill(slot === 0 ? 0 : 128);
        const x0 = Math.max(0, -ox);
        const y0 = Math.max(0, -oy);
        const x1 = Math.min(cw, width - ox);
        const y1 = Math.min(ch, height - oy);
        for (let y = y0; y < y1; y += 1) {
          const dstRow = (oy + y) * width + ox;
          const srcRow = y * cw;
          for (let x = x0; x < x1; x += 1) {
            full[dstRow + x] = plane[srcRow + x];
          }
        }
        labPlanes[slot] = full;
      } else if (slot === channelsCount + 1) {
        recordAlpha(3, plane, cw, ch, ox, oy);
      } else if (slot === 3 && channelsCount === 4) {
        recordAlpha(2, plane, cw, ch, ox, oy);
      } else if (slot === channelsCount) {
        recordAlpha(1, plane, cw, ch, ox, oy);
      }
    }
  }

  if (alphaCandidate) {
    copyAlphaPlaneToRgba(
      alphaCandidate.plane,
      alphaCandidate.cw,
      alphaCandidate.ch,
      alphaCandidate.ox,
      alphaCandidate.oy,
      rgba,
      width,
      height,
    );
  }

  if (cmykPlanes) {
    const cP = cmykPlanes[0];
    const mP = cmykPlanes[1];
    const yP = cmykPlanes[2];
    const kP = cmykPlanes[3];
    const count = width * height;
    for (let i = 0; i < count; i += 1) {
      const c = cP ? cP[i] : 255;
      const m = mP ? mP[i] : 255;
      const y = yP ? yP[i] : 255;
      const k = kP ? kP[i] : 255;
      const dst = i * 4;
      rgba[dst] = ((c * k) / 255) | 0;
      rgba[dst + 1] = ((m * k) / 255) | 0;
      rgba[dst + 2] = ((y * k) / 255) | 0;
    }
  } else if (labPlanes) {
    const lP = labPlanes[0];
    const aP = labPlanes[1];
    const bP = labPlanes[2];
    const count = width * height;
    for (let i = 0; i < count; i += 1) {
      const [r, g, b] = labChannelBytesToRgb(lP ? lP[i] : 0, aP ? aP[i] : 128, bP ? bP[i] : 128);
      const dst = i * 4;
      rgba[dst] = r;
      rgba[dst + 1] = g;
      rgba[dst + 2] = b;
    }
  }

  return { id, name, width, height, data: rgba };
}

const SIGNATURE_REALIGN_OFFSETS = [0, 1, -1, 2, -2, 3, -3, 4, -4];

function realignToBlockSignature(bytes, off, minOff, end) {
  for (const delta of SIGNATURE_REALIGN_OFFSETS) {
    const candidate = off + delta;
    if (candidate < minOff || candidate + 12 > end) continue;
    const sig = readSig(bytes, candidate);
    if (sig === "8BIM" || sig === "8B64") return { offset: candidate, sig };
  }
  return null;
}

function parsePatternBlockBody(bytes, view, blockStart, blockEnd, key, { list, byId, byName, warnings, budget }) {
  let pOff = blockStart;
  while (pOff + 4 <= blockEnd) {
    const recLen = view.getUint32(pOff, false);
    pOff += 4;
    if (recLen === 0) break;
    const recEnd = pOff + recLen;
    if (recEnd > blockEnd) {
      warnings.push(`Truncated pattern record in ${key}`);
      break;
    }
    try {
      const pattern = parseSinglePatternRecord(bytes, view, pOff, recEnd, budget);
      list.push(pattern);
      if (pattern.id) byId.set(pattern.id, pattern);
      if (pattern.name && !byName.has(pattern.name)) byName.set(pattern.name, pattern);
    } catch (err) {
      warnings.push(`Skipped unreadable pattern in ${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
    const paddedLen = (recLen + 3) & ~3;
    pOff += paddedLen;
  }
}

/**
 * Extracts all embedded patterns from `Patt`, `Pat2`, and `Pat3` Additional
 * Layer Info blocks in a PSD/PSB buffer.
 */
export function extractPsdPatterns(bytes, precomputedHeader = null) {
  const byId = new Map();
  const byName = new Map();
  const list = [];
  const warnings = [];

  const header = precomputedHeader?.isPsd ? precomputedHeader : inspectPsdHeader(bytes);
  if (!header.isPsd) return { byId, byName, list, warnings };

  const start = header.globalAdditionalInfoStart;
  const end = header.globalAdditionalInfoEnd;
  if (!start || start >= end || end > bytes.byteLength) {
    return { byId, byName, list, warnings };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const budget = { usedPixels: 0 };
  const visitedPatternBlocks = new Set();
  const ctx = { list, byId, byName, warnings, budget };
  let off = start;
  let walkCompletedCleanly = true;

  while (off + 12 <= end) {
    while (off < end && bytes[off] === 0) off += 1;
    if (off + 12 > end) break;

    const aligned = realignToBlockSignature(bytes, off, start, end);
    if (!aligned) {
      walkCompletedCleanly = false;
      break;
    }
    off = aligned.offset;
    const sig = aligned.sig;
    const key = readSig(bytes, off + 4);
    const blockHeaderOff = off;
    off += 8;

    const is64 = sig === "8B64" || (header.isPsb && PSB_LARGE_KEYS.has(key));
    const lenBytes = is64 ? 8 : 4;
    if (off + lenBytes > end) {
      walkCompletedCleanly = false;
      break;
    }
    const blockLen = readSectionSize(view, off, lenBytes);
    off += lenBytes;
    const blockEnd = off + blockLen;
    if (blockEnd > end || blockEnd < off) {
      warnings.push(`Malformed ${key} block length in PSD`);
      walkCompletedCleanly = false;
      break;
    }

    if (key === "Patt" || key === "Pat2" || key === "Pat3") {
      visitedPatternBlocks.add(blockHeaderOff);
      parsePatternBlockBody(bytes, view, off, blockEnd, key, ctx);
    }

    off = blockEnd + (blockLen & 1);
  }

  // Fallback signature scan when a preceding unknown global block used non-standard
  // padding or a corrupt length, so embedded Patt/Pat2/Pat3 blocks are never skipped.
  if (!walkCompletedCleanly && off < end) {
    for (let pos = start; pos + 16 <= end; pos += 1) {
      // Fast check for '8' (0x38) and 'B' (0x42) before building strings.
      if (bytes[pos] !== 0x38 || bytes[pos + 1] !== 0x42) continue;
      if (visitedPatternBlocks.has(pos)) continue;
      const sig = readSig(bytes, pos);
      if (sig !== "8BIM" && sig !== "8B64") continue;
      const key = readSig(bytes, pos + 4);
      if (key !== "Patt" && key !== "Pat2" && key !== "Pat3") continue;
      const is64 = sig === "8B64";
      const lenBytes = is64 ? 8 : 4;
      const lenOff = pos + 8;
      if (lenOff + lenBytes > end) continue;
      const blockLen = readSectionSize(view, lenOff, lenBytes);
      const bodyStart = lenOff + lenBytes;
      const bodyEnd = bodyStart + blockLen;
      if (blockLen < 20 || bodyEnd > end || bodyEnd < bodyStart) continue;
      // Validate first pattern record header (`recLen` + `version === 1`) before parsing.
      const firstRecLen = view.getUint32(bodyStart, false);
      if (firstRecLen < 20 || bodyStart + 4 + firstRecLen > bodyEnd) continue;
      if (view.getUint32(bodyStart + 4, false) !== 1) continue;
      visitedPatternBlocks.add(pos);
      parsePatternBlockBody(bytes, view, bodyStart, bodyEnd, key, ctx);
      pos = bodyEnd - 1;
    }
  }

  return { byId, byName, list, warnings };
}

/** Resolves a Photoshop `{ id, name }` pattern reference against extracted patterns. */
export function resolvePsdPattern(patternStore, ref) {
  if (!patternStore || !ref) return null;
  const rawId = typeof ref.id === "string" ? ref.id.replace(/\0+$/g, "") : "";
  if (rawId) {
    const exact = patternStore.byId?.get(rawId);
    if (exact) return exact;
    const trimmed = rawId.trim();
    if (trimmed && trimmed !== rawId) {
      const hit = patternStore.byId?.get(trimmed);
      if (hit) return hit;
    }
    const lowerId = trimmed.toLowerCase();
    if (lowerId && patternStore.byId) {
      for (const [k, v] of patternStore.byId.entries()) {
        if (k.trim().toLowerCase() === lowerId) return v;
      }
    }
  }
  const rawName = typeof ref.name === "string" ? ref.name.replace(/\0+$/g, "") : "";
  if (rawName) {
    const trimmedName = rawName.trim();
    const byName = patternStore.byName?.get(rawName) || patternStore.byName?.get(trimmedName);
    if (byName) return byName;
    const lowerName = trimmedName.toLowerCase();
    if (lowerName && patternStore.byName) {
      for (const [k, v] of patternStore.byName.entries()) {
        if (k.trim().toLowerCase() === lowerName) return v;
      }
    }
  }
  return null;
}
