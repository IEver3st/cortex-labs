import * as THREE from "three";
import {
  MIP_DECODE_THRESHOLD,
  decodeDDSLevels,
  describeDdsPixelFormat,
  parseDDSHeader,
  readCompressedMipmaps,
  shouldDecodeMipChain,
} from "./dds-decode.js";
import { createWorkerPool, WORKER_TIMEOUT } from "./worker-client.js";

export { MIP_DECODE_THRESHOLD, parseDDSHeader, shouldDecodeMipChain };

const S3TC_EXTENSION = "WEBGL_compressed_texture_s3tc";
const BPTC_EXTENSION = "EXT_texture_compression_bptc";
const RGTC_EXTENSION = "EXT_texture_compression_rgtc";

export function getCompressedTextureSupport(renderer) {
  const has = (name) => {
    try {
      return Boolean(renderer?.extensions?.has?.(name));
    } catch {
      return false;
    }
  };
  if (!renderer) return { s3tc: false, bptc: false, rgtc: false };
  return { s3tc: has(S3TC_EXTENSION), bptc: has(BPTC_EXTENSION), rgtc: has(RGTC_EXTENSION) };
}

/**
 * GPU format for a raw upload, or null when the decode path must be used.
 * BC4/BC5 intentionally stay on the decode path: the decoder expands them to
 * grey / reconstructed-normal RGB, which an RGTC upload would not reproduce.
 */
export function selectCompressedFormat(fmt, support) {
  switch (fmt) {
    case "DXT1": return support?.s3tc ? THREE.RGBA_S3TC_DXT1_Format : null;
    case "DXT3": return support?.s3tc ? THREE.RGBA_S3TC_DXT3_Format : null;
    case "DXT5": return support?.s3tc ? THREE.RGBA_S3TC_DXT5_Format : null;
    case "BC7": return support?.bptc ? THREE.RGBA_BPTC_Format : null;
    default: return null;
  }
}

function applyCommonSettings(texture) {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.userData = { ...(texture.userData || {}), ddsDecoded: true };
  texture.needsUpdate = true;
  return texture;
}

function createCompressedTexture(mipmaps, width, height, format, flipY) {
  if (!mipmaps.length) return null;
  const texture = new THREE.CompressedTexture(mipmaps, width, height, format);
  applyCommonSettings(texture);
  texture.generateMipmaps = false;
  texture.minFilter = mipmaps.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  // Compressed blocks cannot be row-flipped like the decoded path, so the
  // vertical flip is applied through the per-texture UV transform instead.
  if (flipY) {
    texture.repeat.set(1, -1);
    texture.offset.set(0, 1);
  }
  texture.userData.ddsCompressed = true;
  return texture;
}

function createDecodedTexture(decoded) {
  if (!decoded?.levels?.length) return null;
  const [base, ...rest] = decoded.levels;
  const texture = new THREE.DataTexture(base.data, decoded.width, decoded.height, THREE.RGBAFormat);
  texture.type = THREE.UnsignedByteType;
  applyCommonSettings(texture);
  if (rest.length > 0) {
    texture.mipmaps = decoded.levels;
    texture.generateMipmaps = false;
  } else {
    texture.generateMipmaps = true;
  }
  texture.needsUpdate = true;
  return texture;
}

function tryCompressed(buffer, header, options) {
  if (!options?.renderer) return null;
  const format = selectCompressedFormat(header.fmt, getCompressedTextureSupport(options.renderer));
  if (!format) return null;
  return createCompressedTexture(readCompressedMipmaps(buffer, header), header.width, header.height, format, options.flipY !== false);
}

export async function loadDdsTexture(buffer, renderer, flipY = true) {
  const header = parseDDSHeader(buffer, { allowGpuOnly: true });
  if (!header) throw new Error("Unsupported or incomplete DDS texture (" + describeDdsPixelFormat(buffer) + ").");
  const gpuFormat = {
    ETC1: THREE.RGB_ETC1_Format,
    BC6H_UF16: THREE.RGB_BPTC_UNSIGNED_Format,
    BC6H_SF16: THREE.RGB_BPTC_SIGNED_Format,
  }[header.fmt];
  if (gpuFormat) {
    const extension = header.fmt === "ETC1" ? "WEBGL_compressed_texture_etc" : BPTC_EXTENSION;
    if (!renderer?.extensions?.has?.(extension)) throw new Error("GPU does not support DDS " + header.fmt + ".");
    return createCompressedTexture(readCompressedMipmaps(buffer, header), header.width, header.height, gpuFormat, flipY);
  }
  return decodeDdsTexture(buffer, header, { renderer, flipY });
}

function logHeader(header, options, mode) {
  if (options.log === false) return;
  console.log(`[DDS] Parsing: ${header.width}x${header.height}, format=${header.fmt}, mips=${header.mipMapCount}, ${mode}`);
}

/**
 * Synchronous parse. Pass `{ renderer }` to upload supported block formats
 * without decoding; otherwise the pixels are decoded on the calling thread.
 */
export function parseDDS(buffer, options = {}) {
  const header = parseDDSHeader(buffer);
  if (!header) return null;

  const compressed = tryCompressed(buffer, header, options);
  if (compressed) {
    logHeader(header, options, "gpu-compressed");
    return compressed;
  }

  const decodeMips = options.decodeMips ?? shouldDecodeMipChain(header.width, header.height);
  logHeader(header, options, decodeMips ? "decode+mips" : "decode");
  return createDecodedTexture(decodeDDSLevels(buffer, { decodeMips, header, flipY: options.flipY !== false }));
}

let ddsWorkerPool = null;
function getDdsWorkerPool() {
  if (typeof Worker === "undefined") return null;
  if (!ddsWorkerPool) {
    const cores = typeof navigator !== "undefined" && Number.isFinite(navigator.hardwareConcurrency)
      ? navigator.hardwareConcurrency
      : 4;
    const size = Math.max(2, Math.min(8, cores - 1));
    ddsWorkerPool = createWorkerPool(
      () => new Worker(new URL("./dds-worker.js", import.meta.url), { type: "module" }),
      { size, label: "DDS worker", timeoutMs: 45_000 },
    );
  }
  return ddsWorkerPool;
}

/**
 * Async parse for the viewers: compressed upload when the renderer supports
 * the format, otherwise the decode runs in a worker pool. It falls back to the
 * main thread when no worker is available or the worker fails; a timed-out
 * decode is rejected. Pass `{ transfer: true }` when the caller no longer
 * needs `buffer` to avoid a main-thread copy before posting to the worker.
 */
export async function parseDDSAsync(buffer, options = {}) {
  const header = parseDDSHeader(buffer);
  return header ? decodeDdsTexture(buffer, header, options) : null;
}

async function decodeDdsTexture(buffer, header, options) {
  const compressed = tryCompressed(buffer, header, options);
  if (compressed) {
    logHeader(header, options, "gpu-compressed");
    return compressed;
  }

  const decodeMips = options.decodeMips ?? shouldDecodeMipChain(header.width, header.height);
  const flipY = options.flipY !== false;
  logHeader(header, options, decodeMips ? "worker-decode+mips" : "worker-decode");

  const pool = getDdsWorkerPool();
  if (pool) {
    try {
      const payload = options.transfer === true ? buffer : buffer.slice(0);
      const result = await pool.request({ buffer: payload, decodeMips, flipY }, [payload]);
      if (result?.levels?.length) {
        return createDecodedTexture({
          width: result.width,
          height: result.height,
          fmt: result.fmt,
          levels: result.levels.map((level) => ({
            data: level.data instanceof Uint8Array ? level.data : new Uint8Array(level.data),
            width: level.width,
            height: level.height,
          })),
        });
      }
    } catch (error) {
      // A decode that used up its time in the worker would block the UI at
      // least as long here, so it fails instead.
      if (error?.code === WORKER_TIMEOUT) throw error;
      if (buffer.byteLength === 0) throw error;
      console.warn("[DDS] Worker decode failed, decoding on the main thread:", error);
    }
  }

  if (buffer.byteLength === 0) return null;
  return createDecodedTexture(decodeDDSLevels(buffer, { decodeMips, header, flipY }));
}
