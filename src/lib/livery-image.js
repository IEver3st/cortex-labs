import { invoke } from "@tauri-apps/api/core";
import { readFile } from "@tauri-apps/plugin-fs";
import { createWorkerClient } from "./worker-client.js";
import { encodePreparedLiveryTarget, normalizeLiveryFormat } from "./livery-texture.js";
import { decodePdnRgba, decodePsdRgba } from "./viewer-utils.js";

let client = null;
function liveryWorker() {
  client ||= createWorkerClient(
    () => new Worker(new URL("./livery-worker.js", import.meta.url), { type: "module" }),
    { label: "Livery worker", timeoutMs: 180_000 },
  );
  return client;
}

function desktopInvoke() {
  if (typeof window === "undefined") return null;
  if (typeof window.__TAURI_INTERNALS__?.invoke !== "function") return null;
  return invoke;
}

function extensionOf(path) {
  return (/\.([^.\\/]+)$/.exec(String(path || ""))?.[1] || "").toLowerCase();
}

async function workerInput(path) {
  const ext = extensionOf(path);
  const bytes = await readFile(path);
  if (ext === "psd" || ext === "pdn") {
    const image = ext === "psd" ? await decodePsdRgba(bytes) : await decodePdnRgba(bytes, path);
    const rgba = image.data.byteLength === image.data.buffer.byteLength ? image.data : image.data.slice();
    return { payload: { rgba, width: image.width, height: image.height }, transfer: [rgba.buffer] };
  }
  return { payload: { bytes, ext }, transfer: [bytes.buffer] };
}

function failure(error) {
  return new Error(String(error?.message || error || "it could not be read").replace(/\.$/, ""));
}

function normalizeTargets(targets, options, isDesktop) {
  const fallbackFormat = options?.format;
  const fallbackForce = Boolean(options?.forceReencode);
  return (targets || []).map(({ width, height, levels, format, forceReencode }) => {
    const chosen = format ?? fallbackFormat;
    return {
      width,
      height,
      levels,
      ...(chosen ? { format: normalizeLiveryFormat(chosen, { native: isDesktop }) } : {}),
      ...(forceReencode || fallbackForce ? { forceReencode: true } : {}),
    };
  });
}

async function encodePreparedOutputs(preparedList, nativeInvoke) {
  let activeInvoke = nativeInvoke;
  const results = [];
  for (const prepared of preparedList) {
    const encoded = await encodePreparedLiveryTarget(prepared, {
      invoke: activeInvoke,
      fallbackEncode: async (item, error) => {
        if (error && activeInvoke) {
          console.warn("[liveries] Native DDS encoder failed, falling back to JS:", error);
          activeInvoke = null;
        }
        const rgba = new Uint8Array(item.rgba);
        const fallback = await liveryWorker().request(
          {
            op: "build",
            targets: [{
              width: item.width,
              height: item.height,
              levels: item.mipCount,
              format: item.format,
              forceReencode: true,
            }],
            rgba,
            width: item.width,
            height: item.height,
          },
          [rgba.buffer],
        );
        return fallback.outputs[0];
      },
    });
    results.push(encoded);
  }
  return results;
}

async function buildTargetsWithPayload(payload, transfer, targets, options) {
  const nativeInvoke = desktopInvoke();
  const normalizedTargets = normalizeTargets(targets, options, Boolean(nativeInvoke));
  if (nativeInvoke) {
    const prepared = await liveryWorker().request({ op: "prepare", targets: normalizedTargets, ...payload }, transfer);
    return encodePreparedOutputs(prepared.outputs, nativeInvoke);
  }
  const result = await liveryWorker().request({ op: "build", targets: normalizedTargets, ...payload }, transfer);
  return result.outputs;
}

export async function inspectLiveryImage(path) {
  try {
    const { payload, transfer } = await workerInput(path);
    const result = await liveryWorker().request({ op: "inspect", ...payload }, transfer);
    return { width: result.width, height: result.height, thumb: result.thumb };
  } catch (error) {
    throw failure(error);
  }
}

export async function buildLiveryTextures(path, targets, options) {
  try {
    const { payload, transfer } = await workerInput(path);
    return await buildTargetsWithPayload(payload, transfer, targets, options);
  } catch (error) {
    throw failure(error);
  }
}

export async function buildLiveryTexturesFromRgba(image, targets, options) {
  try {
    const rgba = new Uint8Array(image.rgba);
    return await buildTargetsWithPayload(
      { rgba, width: image.width, height: image.height },
      [rgba.buffer],
      targets,
      options,
    );
  } catch (error) {
    throw failure(error);
  }
}
