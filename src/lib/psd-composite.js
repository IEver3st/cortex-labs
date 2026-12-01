/**
 * PSD composite inspection, extra-alpha-channel sanitization, and fallback
 * layer compositing. Pure enough to run in the PSD Web Worker, on the main
 * thread, and under plain Node tests.
 *
 * Two Photoshop edge cases break naive `ag-psd` composite reads into showing
 * a blank white livery:
 *  1. Saving a PSD with "Maximize Compatibility" turned off (common on Save As
 *     / rename) writes `versionInfo.hasRealMergedData === false` along with a
 *     white placeholder composite. We detect that flag and composite the
 *     visible layers instead.
 *  2. An opaque PSD (`layerCount > 0`, or flat with named alpha channels) that
 *     also holds an extra channel (e.g. a saved selection "Alpha 1") causes
 *     `ag-psd` to copy channel 3 into RGBA alpha. If that extra channel is
 *     black, every pixel gets alpha 0 and the livery vanishes.
 */

const BLEND_MAP = {
  normal: "source-over",
  dissolve: "source-over",
  darken: "darken",
  multiply: "multiply",
  "color burn": "color-burn",
  "linear burn": "multiply",
  "darker color": "darken",
  lighten: "lighten",
  screen: "screen",
  "color dodge": "color-dodge",
  "linear dodge": "lighten",
  "lighter color": "lighten",
  overlay: "overlay",
  "soft light": "soft-light",
  "hard light": "hard-light",
  "vivid light": "hard-light",
  "linear light": "hard-light",
  "pin light": "hard-light",
  "hard mix": "hard-light",
  difference: "difference",
  exclusion: "exclusion",
  subtract: "difference",
  divide: "source-over",
  hue: "hue",
  saturation: "saturation",
  color: "color",
  luminosity: "luminosity",
};

function readSectionSize(view, offset, sizeBytes) {
  if (sizeBytes === 8) {
    return view.getUint32(offset, false) * 2 ** 32 + view.getUint32(offset + 4, false);
  }
  return view.getUint32(offset, false);
}

/**
 * Inspects a PSD/PSB header and Layer Info header without decoding pixels.
 * Per the Adobe PSD specification, a negative `layerCount` means channel 3 (or
 * channel 1 in Grayscale) holds transparency for the merged composite; a
 * positive `layerCount` means the merged composite is opaque and any extra
 * channels are user alpha/mask/spot channels.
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
    isPsd: true,
    isPsb,
    channels: view.getUint16(12, false),
    height: view.getUint32(14, false),
    width: view.getUint32(18, false),
    bitsPerChannel: view.getUint16(22, false),
    colorMode: view.getUint16(24, false),
    layerCount: null,
    hasMergedTransparency: null,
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
  offset += 4 + resourcesLen;
  if (offset > length) return info;

  // Layer and Mask Information section
  const sizeBytes = isPsb ? 8 : 4;
  if (offset + sizeBytes > length) return info;
  const lmiLen = readSectionSize(view, offset, sizeBytes);
  offset += sizeBytes;
  if (lmiLen === 0 || offset + sizeBytes > length) return info;

  const layerInfoLen = readSectionSize(view, offset, sizeBytes);
  offset += sizeBytes;
  if (layerInfoLen >= 2 && offset + 2 <= length) {
    const layerCount = view.getInt16(offset, false);
    info.layerCount = layerCount;
    info.hasMergedTransparency = layerCount === 0 ? null : layerCount < 0;
  }
  return info;
}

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

function layerOpacity(layer, divisor) {
  const op = Number.isFinite(layer?.opacity) ? clamp01(divisor === 1 ? layer.opacity : layer.opacity / divisor) : 1;
  const fill = Number.isFinite(layer?.fillOpacity) ? clamp01(divisor === 1 ? layer.fillOpacity : layer.fillOpacity / divisor) : 1;
  return op * fill;
}

function getCompositeOp(blendMode) {
  if (!blendMode) return "source-over";
  return BLEND_MAP[String(blendMode).toLowerCase()] || "source-over";
}

function extractVectorFillRgb(layer) {
  const fill = layer?.vectorFill;
  if (!fill || fill.type !== "color" || !fill.color) return null;
  const c = fill.color;
  if (Number.isFinite(c.r) && Number.isFinite(c.g) && Number.isFinite(c.b)) {
    return [
      Math.max(0, Math.min(255, Math.round(c.r))),
      Math.max(0, Math.min(255, Math.round(c.g))),
      Math.max(0, Math.min(255, Math.round(c.b))),
    ];
  }
  if (Number.isFinite(c.fr) && Number.isFinite(c.fg) && Number.isFinite(c.fb)) {
    return [
      Math.max(0, Math.min(255, Math.round(clamp01(c.fr) * 255))),
      Math.max(0, Math.min(255, Math.round(clamp01(c.fg) * 255))),
      Math.max(0, Math.min(255, Math.round(clamp01(c.fb) * 255))),
    ];
  }
  return null;
}

function readLayerImageData(layer, docWidth, docHeight) {
  if (layer?.imageData?.data && layer.imageData.width > 0 && layer.imageData.height > 0) {
    return {
      left: Math.round(layer.left || 0),
      top: Math.round(layer.top || 0),
      width: layer.imageData.width,
      height: layer.imageData.height,
      data: layer.imageData.data,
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
      };
    }
  }
  const rgb = extractVectorFillRgb(layer);
  if (rgb && docWidth > 0 && docHeight > 0) {
    const data = new Uint8ClampedArray(docWidth * docHeight * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = rgb[0];
      data[i + 1] = rgb[1];
      data[i + 2] = rgb[2];
      data[i + 3] = 255;
    }
    return { left: 0, top: 0, width: docWidth, height: docHeight, data };
  }
  return null;
}

function readMaskImageData(mask) {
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
  return {
    left: Math.round(mask.left || 0),
    top: Math.round(mask.top || 0),
    width,
    height,
    data,
    defaultColor: Number.isFinite(mask.defaultColor) ? Math.max(0, Math.min(255, Math.round(mask.defaultColor))) : 0,
  };
}

function applyMaskToPixels(pixels, maskInfo) {
  if (!maskInfo) return pixels;
  const out = new Uint8ClampedArray(pixels.data);
  const { left: lx, top: ly, width: lw, height: lh } = pixels;
  const { left: mx, top: my, width: mw, height: mh, data: mData, defaultColor } = maskInfo;
  for (let y = 0; y < lh; y += 1) {
    const dy = ly + y;
    const inY = mData && dy >= my && dy < my + mh;
    for (let x = 0; x < lw; x += 1) {
      const dx = lx + x;
      let maskVal = defaultColor;
      if (inY && dx >= mx && dx < mx + mw) {
        maskVal = mData[((dy - my) * mw + (dx - mx)) * 4];
      }
      if (maskVal === 255) continue;
      const idx = (y * lw + x) * 4 + 3;
      out[idx] = maskVal === 0 ? 0 : Math.round((out[idx] * maskVal) / 255);
    }
  }
  return { ...pixels, data: out };
}

function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function tryCreateCanvas2d(createCanvas, width, height) {
  if (typeof createCanvas !== "function") return null;
  try {
    const canvas = createCanvas(width, height);
    const ctx = canvas?.getContext?.("2d");
    if (ctx && typeof ctx.putImageData === "function" && typeof ctx.getImageData === "function" && typeof ctx.drawImage === "function") {
      return { canvas, ctx };
    }
    releaseCanvas(canvas);
  } catch {
    return null;
  }
  return null;
}

function makeImageDataObj(data, width, height) {
  const clamped = data instanceof Uint8ClampedArray
    ? data
    : new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
  if (typeof ImageData === "function") return new ImageData(clamped, width, height);
  return { data: clamped, width, height };
}

function compositeViaCanvas2d(psd, createCanvas, divisor) {
  const docW = psd.width;
  const docH = psd.height;
  const root = tryCreateCanvas2d(createCanvas, docW, docH);
  if (!root) return null;

  const drawSingleLayer = (layer, targetCtx, overrideOpacity = null, overrideComposite = null) => {
    const opacity = overrideOpacity ?? layerOpacity(layer, divisor);
    if (opacity <= 0) return;
    const blendMode = String(layer.blendMode || "normal").toLowerCase();
    const compositeOp = overrideComposite ?? getCompositeOp(blendMode);
    const maskInfo = readMaskImageData(layer.mask);

    if (Array.isArray(layer.children) && layer.children.length > 0) {
      const isPassThrough = blendMode === "pass through" && !maskInfo && overrideComposite === null;
      if (isPassThrough && opacity >= 1) {
        drawList(layer.children, targetCtx);
        return;
      }
      const groupBuf = tryCreateCanvas2d(createCanvas, docW, docH);
      if (!groupBuf) return;
      try {
        drawList(layer.children, groupBuf.ctx);
        if (maskInfo) {
          const masked = applyMaskToPixels(
            { left: 0, top: 0, width: docW, height: docH, data: groupBuf.ctx.getImageData(0, 0, docW, docH).data },
            maskInfo,
          );
          groupBuf.ctx.putImageData(makeImageDataObj(masked.data, docW, docH), 0, 0);
        }
        targetCtx.save();
        targetCtx.globalAlpha = opacity;
        targetCtx.globalCompositeOperation = compositeOp;
        targetCtx.drawImage(groupBuf.canvas, 0, 0);
        targetCtx.restore();
      } finally {
        releaseCanvas(groupBuf.canvas);
      }
      return;
    }

    const raw = readLayerImageData(layer, docW, docH);
    if (!raw) return;
    const pixels = maskInfo ? applyMaskToPixels(raw, maskInfo) : raw;
    const layerBuf = tryCreateCanvas2d(createCanvas, pixels.width, pixels.height);
    if (!layerBuf) return;
    try {
      layerBuf.ctx.putImageData(makeImageDataObj(pixels.data, pixels.width, pixels.height), 0, 0);
      targetCtx.save();
      targetCtx.globalAlpha = opacity;
      targetCtx.globalCompositeOperation = compositeOp;
      targetCtx.drawImage(layerBuf.canvas, pixels.left, pixels.top);
      targetCtx.restore();
    } finally {
      releaseCanvas(layerBuf.canvas);
    }
  };

  const drawList = (layers, targetCtx) => {
    if (!Array.isArray(layers)) return;
    for (let i = 0; i < layers.length; i += 1) {
      const layer = layers[i];
      if (!layer) continue;

      // Collect any consecutive clipping layers attached to this base layer.
      let clipEnd = i;
      while (clipEnd + 1 < layers.length && layers[clipEnd + 1]?.clipping) {
        clipEnd += 1;
      }

      if (layer.hidden) {
        i = clipEnd;
        continue;
      }

      if (clipEnd === i) {
        drawSingleLayer(layer, targetCtx);
        continue;
      }

      const baseOpacity = layerOpacity(layer, divisor);
      if (baseOpacity <= 0) {
        i = clipEnd;
        continue;
      }

      const baseBuf = tryCreateCanvas2d(createCanvas, docW, docH);
      const clipBuf = tryCreateCanvas2d(createCanvas, docW, docH);
      if (!baseBuf || !clipBuf) {
        releaseCanvas(baseBuf?.canvas);
        releaseCanvas(clipBuf?.canvas);
        drawSingleLayer(layer, targetCtx);
        i = clipEnd;
        continue;
      }

      try {
        drawSingleLayer(layer, baseBuf.ctx, 1, "source-over");
        clipBuf.ctx.drawImage(baseBuf.canvas, 0, 0);
        for (let j = i + 1; j <= clipEnd; j += 1) {
          const clipped = layers[j];
          if (!clipped || clipped.hidden) continue;
          const op = getCompositeOp(clipped.blendMode);
          if (op === "source-over") {
            drawSingleLayer(clipped, clipBuf.ctx, null, "source-atop");
          } else {
            const cBuf = tryCreateCanvas2d(createCanvas, docW, docH);
            if (cBuf) {
              try {
                drawSingleLayer(clipped, cBuf.ctx, null, "source-over");
                cBuf.ctx.save();
                cBuf.ctx.globalAlpha = 1;
                cBuf.ctx.globalCompositeOperation = "destination-in";
                cBuf.ctx.drawImage(baseBuf.canvas, 0, 0);
                cBuf.ctx.restore();
                clipBuf.ctx.save();
                clipBuf.ctx.globalAlpha = 1;
                clipBuf.ctx.globalCompositeOperation = op;
                clipBuf.ctx.drawImage(cBuf.canvas, 0, 0);
                clipBuf.ctx.restore();
              } finally {
                releaseCanvas(cBuf.canvas);
              }
            }
          }
        }
        targetCtx.save();
        targetCtx.globalAlpha = baseOpacity;
        targetCtx.globalCompositeOperation = getCompositeOp(layer.blendMode);
        targetCtx.drawImage(clipBuf.canvas, 0, 0);
        targetCtx.restore();
      } finally {
        releaseCanvas(baseBuf.canvas);
        releaseCanvas(clipBuf.canvas);
      }
      i = clipEnd;
    }
  };

  try {
    drawList(psd.children, root.ctx);
    const out = root.ctx.getImageData(0, 0, docW, docH);
    return { width: out.width, height: out.height, data: out.data };
  } finally {
    releaseCanvas(root.canvas);
  }
}

function blendOverBuffer(dst, docW, docH, src, opacity) {
  const { left, top, width, height, data } = src;
  const x0 = Math.max(0, left);
  const y0 = Math.max(0, top);
  const x1 = Math.min(docW, left + width);
  const y1 = Math.min(docH, top + height);
  for (let y = y0; y < y1; y += 1) {
    const sy = y - top;
    for (let x = x0; x < x1; x += 1) {
      const si = (sy * width + (x - left)) * 4;
      const sa = (data[si + 3] / 255) * opacity;
      if (sa <= 0) continue;
      const di = (y * docW + x) * 4;
      const da = dst[di + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;
      const inv = (1 - sa) * da;
      dst[di] = Math.round((data[si] * sa + dst[di] * inv) / outA);
      dst[di + 1] = Math.round((data[si + 1] * sa + dst[di + 1] * inv) / outA);
      dst[di + 2] = Math.round((data[si + 2] * sa + dst[di + 2] * inv) / outA);
      dst[di + 3] = Math.round(outA * 255);
    }
  }
}

function compositeViaSoftware(psd, divisor) {
  const docW = psd.width;
  const docH = psd.height;

  const renderSingle = (layer, dst, overrideOpacity = null) => {
    const opacity = overrideOpacity ?? layerOpacity(layer, divisor);
    if (opacity <= 0) return;
    const maskInfo = readMaskImageData(layer.mask);

    if (Array.isArray(layer.children) && layer.children.length > 0) {
      if (opacity >= 1 && !maskInfo) {
        renderList(layer.children, dst);
        return;
      }
      const groupPixels = new Uint8ClampedArray(docW * docH * 4);
      renderList(layer.children, groupPixels);
      const masked = maskInfo
        ? applyMaskToPixels({ left: 0, top: 0, width: docW, height: docH, data: groupPixels }, maskInfo)
        : { left: 0, top: 0, width: docW, height: docH, data: groupPixels };
      blendOverBuffer(dst, docW, docH, masked, opacity);
      return;
    }

    const raw = readLayerImageData(layer, docW, docH);
    if (!raw) return;
    const pixels = maskInfo ? applyMaskToPixels(raw, maskInfo) : raw;
    blendOverBuffer(dst, docW, docH, pixels, opacity);
  };

  const renderList = (layers, dst) => {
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
        renderSingle(layer, dst);
        continue;
      }

      const baseOpacity = layerOpacity(layer, divisor);
      if (baseOpacity <= 0) {
        i = clipEnd;
        continue;
      }

      const basePixels = new Uint8ClampedArray(docW * docH * 4);
      renderSingle(layer, basePixels, 1);
      const clipPixels = new Uint8ClampedArray(basePixels);
      for (let j = i + 1; j <= clipEnd; j += 1) {
        const clipped = layers[j];
        if (!clipped || clipped.hidden) continue;
        const cPixels = new Uint8ClampedArray(docW * docH * 4);
        renderSingle(clipped, cPixels);
        for (let k = 0; k < clipPixels.length; k += 4) {
          const da = basePixels[k + 3];
          if (da === 0) continue;
          const sa = cPixels[k + 3] / 255;
          if (sa <= 0) continue;
          const inv = 1 - sa;
          clipPixels[k] = Math.round(cPixels[k] * sa + clipPixels[k] * inv);
          clipPixels[k + 1] = Math.round(cPixels[k + 1] * sa + clipPixels[k + 1] * inv);
          clipPixels[k + 2] = Math.round(cPixels[k + 2] * sa + clipPixels[k + 2] * inv);
          clipPixels[k + 3] = da;
        }
      }
      blendOverBuffer(dst, docW, docH, { left: 0, top: 0, width: docW, height: docH, data: clipPixels }, baseOpacity);
      i = clipEnd;
    }
  };

  const out = new Uint8ClampedArray(docW * docH * 4);
  renderList(psd.children, out);
  return { width: docW, height: docH, data: out };
}

/**
 * Flattens a parsed `ag-psd` layer tree into RGBA pixels. Uses Canvas 2D when
 * available (for Photoshop blend modes) and falls back to software blending.
 */
export function compositePsdLayersToImageData(psd, { createCanvas } = {}) {
  const width = Math.floor(Number(psd?.width || 0));
  const height = Math.floor(Number(psd?.height || 0));
  if (width <= 0 || height <= 0 || !Array.isArray(psd?.children) || psd.children.length === 0) {
    return null;
  }
  const divisor = getOpacityScaleDivisor(psd.children);
  return compositeViaCanvas2d(psd, createCanvas, divisor) || compositeViaSoftware(psd, divisor);
}

/**
 * Decodes PSD bytes into final RGBA pixels, using the merged composite when
 * Photoshop wrote real merged data, stripping non-transparency extra alpha
 * channels, and compositing layers when Maximize Compatibility was off or no
 * composite is present.
 */
export function decodePsdImage(bytes, readPsdFn, { createCanvas } = {}) {
  const headerInfo = inspectPsdHeader(bytes);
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
    };
  }

  // Either Maximize Compatibility was off (placeholder composite) or no merged
  // image was present: read and composite the layers instead.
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
    const composited = compositePsdLayersToImageData(full, { createCanvas });
    if (composited) {
      return {
        width: composited.width,
        height: composited.height,
        data: composited.data,
        bitsPerChannel: full.bitsPerChannel || psd?.bitsPerChannel || 8,
        source: "layers",
      };
    }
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
    };
  }

  return {
    missingComposite: true,
    width: psd?.width || full?.width || 0,
    height: psd?.height || full?.height || 0,
  };
}
