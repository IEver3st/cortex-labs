import test from "node:test";
import assert from "node:assert/strict";
import { initializeCanvas, readPsd, writePsdUint8Array } from "ag-psd";
import {
  compositePsdLayersToImageData,
  decodePsdImage,
  hasRealMergedComposite,
  inspectPsdHeader,
  shouldStripCompositeAlpha,
} from "./psd-composite.js";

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

test("decodes actual layers instead of white placeholder when Maximize Compatibility is off", () => {
  const w = 4;
  const h = 4;
  const bytes = writePsdUint8Array({
    width: w,
    height: h,
    // White dummy composite Photoshop writes when Maximize Compatibility is off.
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

  const decoded = decodePsdImage(bytes, readPsd);
  assert.equal(decoded.source, "layers");
  assert.equal(decoded.width, w);
  assert.equal(decoded.height, h);
  // Left half is red base (hidden green layer stayed hidden).
  assert.deepEqual(Array.from(decoded.data.slice(0, 4)), [180, 20, 20, 255]);
  // Right half has the yellow stripe painted over the red base.
  const stripeOffset = 2 * 4;
  assert.deepEqual(Array.from(decoded.data.slice(stripeOffset, stripeOffset + 4)), [240, 200, 30, 255]);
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
    // Channel 3 is all-zero (black saved selection "Alpha 1").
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
  // Base shape occupies pixels x=1 and x=2 with half opacity; clipping layers paint red then blue tint over it.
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
      // Solid color fill masked to x=0 only (mask defaultColor 0 hides x=1..3).
      {
        name: "BgFill",
        vectorFill: { type: "color", color: { r: 20, g: 40, b: 60 } },
        mask: { left: 0, top: 0, right: 2, bottom: 1, defaultColor: 0, imageData: { width: 2, height: 1, data: maskPixels } },
      },
      // Group with base + two clipped layers.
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
  // x=0: solid fill only (clipped layers did NOT leak outside base shape).
  assert.deepEqual(Array.from(out.data.slice(0, 4)), [20, 40, 60, 255]);
  // x=1: base had alpha 128; stacking 2 clipped layers must keep alpha 128 (not squared!).
  assert.equal(out.data[4 + 3], 128);
  assert.ok(out.data[4] > 80 && out.data[5] > 80, "red+green blend inside clipped base");
  // x=2: opaque clipped blend.
  assert.equal(out.data[8 + 3], 255);
  // x=3: outside both mask and base shape -> transparent.
  assert.equal(out.data[12 + 3], 0);
});

test("inspectPsdHeader rejects non-PSD and truncated buffers without throwing", () => {
  assert.equal(inspectPsdHeader(null).isPsd, false);
  assert.equal(inspectPsdHeader(new Uint8Array([0x89, 0x50, 0x4e, 0x47])).isPsd, false);
  assert.equal(inspectPsdHeader(new Uint8Array([0x38, 0x42, 0x50, 0x53])).isPsd, false);
  // Valid 26-byte header with truncated sections after it.
  const tiny = new Uint8Array(30);
  tiny.set([0x38, 0x42, 0x50, 0x53, 0, 1]);
  const dv = new DataView(tiny.buffer);
  dv.setUint16(12, 4, false);
  dv.setUint32(14, 16, false);
  dv.setUint32(18, 16, false);
  dv.setUint16(22, 8, false);
  dv.setUint16(24, 3, false);
  dv.setUint32(26, 99999, false); // claims color mode section past EOF
  const info = inspectPsdHeader(tiny);
  assert.equal(info.isPsd, true);
  assert.equal(info.layerCount, null);
  assert.equal(info.hasMergedTransparency, null);
});
