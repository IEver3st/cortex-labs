import { initializeCanvas, readPsd } from "ag-psd";
import { decodePsdImage } from "./psd-composite.js";

const createWorkerCanvas = (width, height) => new OffscreenCanvas(width, height);

// ag-psd needs a canvas factory even for image-data reads; workers have
// OffscreenCanvas and ImageData but no document.
initializeCanvas(
  createWorkerCanvas,
  (width, height) => new ImageData(width, height),
);

self.onmessage = (event) => {
  const payload = event?.data || {};
  const { id } = payload;
  try {
    const raw = payload.bytes;
    const bytes = raw instanceof Uint8Array
      ? raw
      : raw instanceof ArrayBuffer
        ? new Uint8Array(raw)
        : null;
    if (!bytes || bytes.length === 0) {
      self.postMessage({ id, error: "PSD worker received invalid bytes." });
      return;
    }

    if (payload.mode === "tree") {
      const psd = readPsd(bytes, { ...payload.options, useImageData: true });
      const transfers = new Set();
      const visit = (value) => {
        if (ArrayBuffer.isView(value)) transfers.add(value.buffer);
        else if (value && typeof value === "object") for (const child of Object.values(value)) visit(child);
      };
      visit(psd);
      self.postMessage({ id, psd }, [...transfers]);
      return;
    }
    const decoded = decodePsdImage(bytes, readPsd, { createCanvas: createWorkerCanvas });
    if (decoded?.missingComposite || !decoded?.data || !decoded.width || !decoded.height) {
      self.postMessage({ id, missingComposite: true, width: decoded?.width || 0, height: decoded?.height || 0 });
      return;
    }
    const rawData = decoded.data;
    const data = rawData instanceof Uint8ClampedArray || rawData instanceof Uint8Array
      ? (rawData.byteOffset === 0 && rawData.byteLength === rawData.buffer.byteLength ? rawData : rawData.slice())
      : new Uint8ClampedArray(rawData);
    self.postMessage(
      {
        id,
        width: decoded.width,
        height: decoded.height,
        bitsPerChannel: decoded.bitsPerChannel,
        source: decoded.source || "composite",
        warnings: decoded.warnings || [],
        data,
      },
      [data.buffer],
    );
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
