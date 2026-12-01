/**
 * Frame-exact Constant Frame Rate (CFR) H.264 MP4 encoder using WebCodecs
 * `VideoEncoder` + our progressive FastStart MP4 muxer (`mp4-container.js`).
 *
 * Unlike `MediaRecorder` (which writes fragmented MP4s with broken headers and
 * jittery variable frame rates), this encodes each rendered canvas frame with
 * exact mathematical timestamps (`i / fps`), a 1-second keyframe interval, and
 * a FastStart `moov` atom so Windows players, TikTok, Discord, and NLEs such
 * as DaVinci Resolve open the clip with its exact duration and frame count.
 *
 * Callers fall back to `MediaRecorder` + `finalizeRecordedVideoBlob` if
 * WebCodecs H.264 encoding is unavailable in the host runtime.
 */

import { buildProgressiveMp4 } from "./mp4-container.js";

const MICROSECONDS = 1_000_000;
const ENCODE_QUEUE_HIGH_WATER = 4;

const COLOR_PRIMARIES = Object.freeze({
  bt709: 1,
  bt470bg: 5,
  smpte170m: 6,
});

const COLOR_TRANSFER = Object.freeze({
  bt709: 1,
  smpte170m: 6,
  linear: 8,
  "iec61966-2-1": 13,
});

const COLOR_MATRIX = Object.freeze({
  rgb: 0,
  bt709: 1,
  fcc: 4,
  bt470bg: 5,
  smpte170m: 6,
});

/** Picks the minimum H.264 AVC level hex code that fits `width x height @ fps`. */
export function selectH264LevelHex(width, height, fps) {
  const mbW = Math.ceil(width / 16);
  const mbH = Math.ceil(height / 16);
  const frameMbs = mbW * mbH;
  const mbsPerSec = frameMbs * fps;
  if (frameMbs <= 8192 && mbsPerSec <= 245_760) return "28"; // Level 4.0 (1080p30)
  if (frameMbs <= 8704 && mbsPerSec <= 522_240) return "2a"; // Level 4.2 (1080p60)
  if (frameMbs <= 22080 && mbsPerSec <= 589_824) return "32"; // Level 5.0
  if (frameMbs <= 36864 && mbsPerSec <= 983_040) return "33"; // Level 5.1 (4K30)
  return "34"; // Level 5.2 (4K60)
}

/** Candidate WebCodecs H.264 encoder configs in preference order (High -> Main -> Baseline). */
export function buildH264EncoderCandidates(width, height, fps, bitrate) {
  const level = selectH264LevelHex(width, height, fps);
  // Try the exact level first, plus Level 5.1 as a wider ceiling for strict encoders.
  const levels = level === "33" || level === "34" ? [level] : [level, "33"];
  const codecs = [];
  for (const lv of levels) {
    codecs.push(`avc1.6400${lv}`, `avc1.4d00${lv}`, `avc1.4200${lv}`);
  }
  const base = {
    width,
    height,
    bitrate: Math.max(500_000, Math.round(bitrate)),
    framerate: fps,
    avc: { format: "avc" },
  };
  const candidates = [];
  for (const hardwareAcceleration of ["no-preference", "prefer-software"]) {
    for (const codec of codecs) {
      candidates.push({ ...base, codec, hardwareAcceleration });
    }
  }
  return candidates;
}

export function isWebCodecsAvailable() {
  return typeof VideoEncoder === "function" && typeof VideoFrame === "function";
}

/** Finds the first H.264 WebCodecs config supported by this host, or null. */
export async function pickWebCodecsH264Config(width, height, fps, bitrate) {
  if (!isWebCodecsAvailable() || typeof VideoEncoder.isConfigSupported !== "function") return null;
  for (const candidate of buildH264EncoderCandidates(width, height, fps, bitrate)) {
    try {
      const support = await VideoEncoder.isConfigSupported(candidate);
      if (support?.supported) return support.config || candidate;
    } catch {
      // Try next codec / profile.
    }
  }
  return null;
}

function toUint8Array(source) {
  if (!source) return null;
  if (source instanceof Uint8Array) return source.slice();
  if (ArrayBuffer.isView(source)) {
    return new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice();
  }
  if (source instanceof ArrayBuffer) return new Uint8Array(source).slice();
  return null;
}

function mapColorSpace(colorSpace) {
  if (!colorSpace || typeof colorSpace !== "object") {
    return { primaries: 1, transfer: 1, matrix: 1, fullRange: false };
  }
  return {
    primaries: COLOR_PRIMARIES[colorSpace.primaries] ?? 1,
    transfer: COLOR_TRANSFER[colorSpace.transfer] ?? 1,
    matrix: COLOR_MATRIX[colorSpace.matrix] ?? 1,
    fullRange: colorSpace.fullRange === true,
  };
}

function yieldTurn() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Encodes `count` rendered canvas frames into a strict-CFR progressive
 * FastStart MP4 using WebCodecs `VideoEncoder`.
 *
 * `renderFrame(index)` draws frame `index` (`0 .. count - 1`) onto the target
 * canvas and returns that canvas (or a Promise resolving to it).
 * Returns `{ bytes, blob, frames, fps, codec }` on success, `null` when
 * cancelled, or `{ unsupported: true }` when WebCodecs H.264 isn't supported.
 */
export async function encodeFramesToMp4({
  width,
  height,
  fps,
  count,
  bitrate = width * height * fps * 0.25,
  renderFrame,
  onProgress,
  isCancelled,
}) {
  const config = await pickWebCodecsH264Config(width, height, fps, bitrate);
  if (!config) return { unsupported: true };

  // Integer ticks per frame: timescale = fps * 1000 so every frame delta is
  // exactly 1000 ticks (zero rounding drift for any integer fps like 24/30/60).
  const timescale = fps * 1000;
  const frameTicks = 1000;
  const frameDurationUs = Math.round(MICROSECONDS / fps);

  const chunks = [];
  let avcC = null;
  let color = null;
  let encoderError = null;
  let encoder = null;
  let drainResolvers = [];
  const notifyDrain = () => {
    const waiting = drainResolvers;
    drainResolvers = [];
    for (const resolve of waiting) resolve();
  };

  try {
    encoder = new VideoEncoder({
      output: (chunk, metadata) => {
        if (!avcC && metadata?.decoderConfig?.description) {
          avcC = toUint8Array(metadata.decoderConfig.description);
        }
        if (!color && metadata?.decoderConfig?.colorSpace) {
          color = mapColorSpace(metadata.decoderConfig.colorSpace);
        }
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        chunks.push({
          data,
          timestamp: chunk.timestamp,
          isKey: chunk.type === "key",
        });
        if (encoder && encoder.encodeQueueSize <= 1) notifyDrain();
      },
      error: (error) => {
        encoderError = error instanceof Error ? error : new Error(String(error || "Video encoder failed"));
        notifyDrain();
      },
    });
    encoder.configure(config);

    let cancelled = false;
    for (let index = 0; index < count; index += 1) {
      if (isCancelled?.()) {
        cancelled = true;
        break;
      }
      if (encoderError) throw encoderError;

      while (encoder.encodeQueueSize >= ENCODE_QUEUE_HIGH_WATER && !encoderError && !isCancelled?.()) {
        await new Promise((resolve) => {
          drainResolvers.push(resolve);
          setTimeout(resolve, 16);
        });
      }
      if (isCancelled?.()) {
        cancelled = true;
        break;
      }
      if (encoderError) throw encoderError;

      const canvas = await renderFrame(index);
      if (isCancelled?.()) {
        cancelled = true;
        break;
      }
      const timestamp = Math.round((index * MICROSECONDS) / fps);
      const frame = new VideoFrame(canvas, { timestamp, duration: frameDurationUs });
      try {
        // Force a keyframe every 1 second for clean NLE scrubbing and playback.
        encoder.encode(frame, { keyFrame: index % fps === 0 });
      } finally {
        frame.close();
      }
      onProgress?.((index + 1) / count);
      // Keep the desktop UI responsive and cancelable during encoding.
      await yieldTurn();
    }

    if (cancelled) return null;
    if (encoderError) throw encoderError;

    await encoder.flush();
    if (isCancelled?.()) return null;
    if (encoderError) throw encoderError;
    if (chunks.length === 0) throw new Error("The video encoder produced no frames");
    if (!avcC) throw new Error("The video encoder produced no H.264 decoder configuration");

    // Map each encoded chunk to strict CFR ticks, preserving presentation
    // offset (ctts) if the encoder reordered frames (B-frames).
    const samples = chunks.map((chunk, decodeIndex) => {
      const ptsIndex = Math.round((chunk.timestamp * fps) / MICROSECONDS);
      const ctsOffset = (ptsIndex - decodeIndex) * frameTicks;
      return {
        data: chunk.data,
        duration: frameTicks,
        isKey: chunk.isKey,
        ctsOffset,
      };
    });

    const bytes = buildProgressiveMp4({
      width,
      height,
      timescale,
      samples,
      avcC,
      color: color || { primaries: 1, transfer: 1, matrix: 1, fullRange: false },
    });
    const blob = new Blob([bytes], { type: "video/mp4" });
    return { bytes, blob, frames: samples.length, fps, codec: config.codec };
  } finally {
    notifyDrain();
    if (encoder && encoder.state !== "closed") {
      try { encoder.close(); } catch { /* ignore close after error */ }
    }
  }
}
