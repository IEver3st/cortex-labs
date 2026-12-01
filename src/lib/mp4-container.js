/**
 * ISO BMFF (MP4) progressive FastStart muxer and fragmented-MP4 remuxer.
 *
 * Chromium / Edge WebView2's `MediaRecorder` emits fragmented MP4s (`mvex` +
 * `moof`/`mdat`) with an un-updated `moov` header (`mvhd.duration = 0`,
 * `tkhd`/`mdhd` frozen at the first ~3 s fragment, empty sample tables).
 * Windows players read the wrong clip length and NLEs such as DaVinci Resolve
 * refuse to open them. This module builds a clean progressive FastStart MP4
 * (`ftyp` + `moov` + `mdat`) from either raw WebCodecs H.264 chunks or a
 * fragmented MP4 byte stream. Pure JS with zero dependencies so Node tests can
 * exercise it directly.
 */

const MP4_EPOCH_OFFSET = 2082844800; // Seconds between 1904-01-01 and 1970-01-01.
const MAX_U32 = 0xffffffff;
const MOVIE_TIMESCALE = 1000;

const IDENTITY_MATRIX = new Uint32Array([
  0x00010000, 0, 0,
  0, 0x00010000, 0,
  0, 0, 0x40000000,
]);

function fourcc(text) {
  return new Uint8Array([
    text.charCodeAt(0) & 0xff,
    text.charCodeAt(1) & 0xff,
    text.charCodeAt(2) & 0xff,
    text.charCodeAt(3) & 0xff,
  ]);
}

function readFourcc(bytes, offset) {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

function u16(value) {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, value >>> 0, false);
  return out;
}

function u32(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, false);
  return out;
}

function u64(value) {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(Math.max(0, Math.round(value))), false);
  return out;
}

function concatBytes(parts) {
  let total = 0;
  for (const part of parts) total += part.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function box(type, ...parts) {
  let payloadSize = 0;
  for (const part of parts) payloadSize += part.byteLength;
  const total = 8 + payloadSize;
  if (total <= MAX_U32) {
    return concatBytes([u32(total), fourcc(type), ...parts]);
  }
  return concatBytes([u32(1), fourcc(type), u64(16 + payloadSize), ...parts]);
}

function fullBox(type, version, flags, ...parts) {
  const vf = new Uint8Array([
    version & 0xff,
    (flags >>> 16) & 0xff,
    (flags >>> 8) & 0xff,
    flags & 0xff,
  ]);
  return box(type, vf, ...parts);
}

function matrixBytes() {
  const out = new Uint8Array(36);
  const view = new DataView(out.buffer);
  for (let i = 0; i < 9; i += 1) view.setUint32(i * 4, IDENTITY_MATRIX[i], false);
  return out;
}

function buildFtyp() {
  return box(
    "ftyp",
    fourcc("isom"),
    u32(512),
    fourcc("isom"),
    fourcc("iso2"),
    fourcc("avc1"),
    fourcc("mp41"),
  );
}

function buildMvhd(creationSeconds, movieDuration) {
  const useV1 = creationSeconds > MAX_U32 || movieDuration > MAX_U32;
  const times = useV1
    ? concatBytes([u64(creationSeconds), u64(creationSeconds), u32(MOVIE_TIMESCALE), u64(movieDuration)])
    : concatBytes([u32(creationSeconds), u32(creationSeconds), u32(MOVIE_TIMESCALE), u32(movieDuration)]);
  const tail = new Uint8Array(80);
  const view = new DataView(tail.buffer);
  view.setUint32(0, 0x00010000, false); // rate = 1.0
  view.setUint16(4, 0x0100, false);     // volume = 1.0
  // 10 reserved bytes at 6..16 stay 0
  tail.set(matrixBytes(), 16);
  // 24 pre_defined bytes at 52..76 stay 0
  view.setUint32(76, 2, false);         // next_track_ID = 2
  return fullBox("mvhd", useV1 ? 1 : 0, 0, times, tail);
}

function buildTkhd(creationSeconds, movieDuration, width, height) {
  const useV1 = creationSeconds > MAX_U32 || movieDuration > MAX_U32;
  const header = useV1
    ? concatBytes([u64(creationSeconds), u64(creationSeconds), u32(1), u32(0), u64(movieDuration)])
    : concatBytes([u32(creationSeconds), u32(creationSeconds), u32(1), u32(0), u32(movieDuration)]);
  const tail = new Uint8Array(60);
  const view = new DataView(tail.buffer);
  // 8 reserved + layer(2) + alternate_group(2) + volume(2) + reserved(2) = 16 zero bytes
  tail.set(matrixBytes(), 16);
  view.setUint32(52, (width & 0xffff) << 16, false);
  view.setUint32(56, (height & 0xffff) << 16, false);
  // flags = 0x000003: track_enabled | track_in_movie
  return fullBox("tkhd", useV1 ? 1 : 0, 0x000003, header, tail);
}

function buildMdhd(creationSeconds, timescale, mediaDuration) {
  const useV1 = creationSeconds > MAX_U32 || mediaDuration > MAX_U32;
  const times = useV1
    ? concatBytes([u64(creationSeconds), u64(creationSeconds), u32(timescale), u64(mediaDuration)])
    : concatBytes([u32(creationSeconds), u32(creationSeconds), u32(timescale), u32(mediaDuration)]);
  // language = "und" (0x55c4), pre_defined = 0
  return fullBox("mdhd", useV1 ? 1 : 0, 0, times, u16(0x55c4), u16(0));
}

function buildHdlr() {
  const name = new TextEncoder().encode("VideoHandler\0");
  return fullBox(
    "hdlr",
    0,
    0,
    u32(0),           // pre_defined
    fourcc("vide"),
    new Uint8Array(12), // reserved
    name,
  );
}

function buildVmhd() {
  return fullBox("vmhd", 0, 1, new Uint8Array(8));
}

function buildDinf() {
  const url = fullBox("url ", 0, 1);
  const dref = fullBox("dref", 0, 0, u32(1), url);
  return box("dinf", dref);
}

function unwrapAvcC(bytes) {
  // Accept either raw AVCDecoderConfigurationRecord bytes (WebCodecs
  // decoderConfig.description) or a pre-wrapped `avcC` box.
  if (bytes.byteLength >= 8 && readFourcc(bytes, 4) === "avcC") {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(0, false) === bytes.byteLength) {
      return bytes.subarray(8);
    }
  }
  return bytes;
}

function buildStsdFromAvcC(width, height, avcCBytes, color = null) {
  const rawAvcC = unwrapAvcC(avcCBytes);
  const entryHead = new Uint8Array(78);
  const view = new DataView(entryHead.buffer);
  view.setUint16(6, 1, false);           // data_reference_index = 1
  view.setUint16(24, width & 0xffff, false);
  view.setUint16(26, height & 0xffff, false);
  view.setUint32(28, 0x00480000, false); // horizresolution = 72 dpi
  view.setUint32(32, 0x00480000, false); // vertresolution = 72 dpi
  view.setUint16(40, 1, false);          // frame_count = 1
  view.setUint16(74, 0x0018, false);     // depth = 24
  view.setInt16(76, -1, false);          // pre_defined = -1

  const children = [box("avcC", rawAvcC)];
  if (color) {
    const primaries = Number.isInteger(color.primaries) ? color.primaries : 1; // BT.709
    const transfer = Number.isInteger(color.transfer) ? color.transfer : 1;    // BT.709
    const matrix = Number.isInteger(color.matrix) ? color.matrix : 1;          // BT.709
    const fullRange = color.fullRange ? 0x80 : 0x00;
    children.push(box("colr", fourcc("nclx"), u16(primaries), u16(transfer), u16(matrix), new Uint8Array([fullRange])));
  }
  children.push(box("pasp", u32(1), u32(1)));
  const avc1 = box("avc1", entryHead, ...children);
  return fullBox("stsd", 0, 0, u32(1), avc1);
}

function buildStts(samples) {
  const runs = [];
  for (const sample of samples) {
    const delta = Math.max(1, Math.round(sample.duration));
    const prev = runs[runs.length - 1];
    if (prev && prev.delta === delta) prev.count += 1;
    else runs.push({ count: 1, delta });
  }
  const body = new Uint8Array(4 + runs.length * 8);
  const view = new DataView(body.buffer);
  view.setUint32(0, runs.length, false);
  for (let i = 0; i < runs.length; i += 1) {
    view.setUint32(4 + i * 8, runs[i].count, false);
    view.setUint32(8 + i * 8, runs[i].delta, false);
  }
  return fullBox("stts", 0, 0, body);
}

function buildCtts(samples) {
  let anyNonZero = false;
  let anyNegative = false;
  const runs = [];
  for (const sample of samples) {
    const offset = Math.round(sample.ctsOffset || 0);
    if (offset !== 0) anyNonZero = true;
    if (offset < 0) anyNegative = true;
    const prev = runs[runs.length - 1];
    if (prev && prev.offset === offset) prev.count += 1;
    else runs.push({ count: 1, offset });
  }
  if (!anyNonZero) return null;
  const body = new Uint8Array(4 + runs.length * 8);
  const view = new DataView(body.buffer);
  view.setUint32(0, runs.length, false);
  for (let i = 0; i < runs.length; i += 1) {
    view.setUint32(4 + i * 8, runs[i].count, false);
    if (anyNegative) view.setInt32(8 + i * 8, runs[i].offset, false);
    else view.setUint32(8 + i * 8, runs[i].offset, false);
  }
  return fullBox("ctts", anyNegative ? 1 : 0, 0, body);
}

function buildStss(samples) {
  const keys = [];
  for (let i = 0; i < samples.length; i += 1) {
    if (samples[i].isKey) keys.push(i + 1);
  }
  if (keys.length === 0 || keys.length === samples.length) return null;
  const body = new Uint8Array(4 + keys.length * 4);
  const view = new DataView(body.buffer);
  view.setUint32(0, keys.length, false);
  for (let i = 0; i < keys.length; i += 1) view.setUint32(4 + i * 4, keys[i], false);
  return fullBox("stss", 0, 0, body);
}

function buildStsc(sampleCount) {
  return fullBox("stsc", 0, 0, u32(1), u32(1), u32(sampleCount), u32(1));
}

function buildStsz(samples) {
  const body = new Uint8Array(8 + samples.length * 4);
  const view = new DataView(body.buffer);
  view.setUint32(0, 0, false); // variable sample sizes
  view.setUint32(4, samples.length, false);
  for (let i = 0; i < samples.length; i += 1) {
    view.setUint32(8 + i * 4, samples[i].data.byteLength, false);
  }
  return fullBox("stsz", 0, 0, body);
}

function buildChunkOffset(offset, use64) {
  return use64
    ? fullBox("co64", 0, 0, u32(1), u64(offset))
    : fullBox("stco", 0, 0, u32(1), u32(offset));
}

/**
 * Builds a standard progressive FastStart MP4 (`ftyp` + `moov` + `mdat`).
 *
 * `samples` is an array of `{ data: Uint8Array, duration: number, isKey?: boolean, ctsOffset?: number }`.
 * Provide either `stsd` (a complete `stsd` box from a source container) or
 * `avcC` (raw `AVCDecoderConfigurationRecord` bytes from WebCodecs).
 */
export function buildProgressiveMp4({
  width,
  height,
  timescale,
  samples,
  avcC = null,
  stsd = null,
  color = null,
  creationTime = Date.now(),
}) {
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  const ts = Math.round(Number(timescale));
  if (!Number.isFinite(w) || w < 2 || !Number.isFinite(h) || h < 2) {
    throw new Error("MP4 muxer needs positive video dimensions");
  }
  if (!Number.isFinite(ts) || ts <= 0) {
    throw new Error("MP4 muxer needs a positive timescale");
  }
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new Error("MP4 muxer needs at least one video sample");
  }
  if (!stsd && (!avcC || avcC.byteLength < 7)) {
    throw new Error("MP4 muxer needs an avcC decoder configuration or stsd box");
  }

  let totalMediaDuration = 0;
  let mdatPayloadSize = 0;
  for (const sample of samples) {
    if (!(sample?.data instanceof Uint8Array)) throw new Error("MP4 sample data must be a Uint8Array");
    totalMediaDuration += Math.max(1, Math.round(sample.duration));
    mdatPayloadSize += sample.data.byteLength;
  }

  const movieDuration = Math.max(1, Math.round((totalMediaDuration * MOVIE_TIMESCALE) / ts));
  const creationSeconds = Math.max(0, Math.floor(creationTime / 1000) + MP4_EPOCH_OFFSET);

  const ftyp = buildFtyp();
  const stsdBox = stsd || buildStsdFromAvcC(w, h, avcC, color);
  const sttsBox = buildStts(samples);
  const cttsBox = buildCtts(samples);
  const stssBox = buildStss(samples);
  const stscBox = buildStsc(samples.length);
  const stszBox = buildStsz(samples);

  const mvhdBox = buildMvhd(creationSeconds, movieDuration);
  const tkhdBox = buildTkhd(creationSeconds, movieDuration, w, h);
  const mdhdBox = buildMdhd(creationSeconds, ts, totalMediaDuration);
  const hdlrBox = buildHdlr();
  const vmhdBox = buildVmhd();
  const dinfBox = buildDinf();

  const buildMoov = (offset, use64) => {
    const stblParts = [stsdBox, sttsBox];
    if (cttsBox) stblParts.push(cttsBox);
    if (stssBox) stblParts.push(stssBox);
    stblParts.push(stscBox, stszBox, buildChunkOffset(offset, use64));
    const stbl = box("stbl", ...stblParts);
    const minf = box("minf", vmhdBox, dinfBox, stbl);
    const mdia = box("mdia", mdhdBox, hdlrBox, minf);
    const trak = box("trak", tkhdBox, mdia);
    return box("moov", mvhdBox, trak);
  };

  const mdatHeaderSize = mdatPayloadSize + 8 <= MAX_U32 ? 8 : 16;
  const probeMoov = buildMoov(0, false);
  let dataOffset = ftyp.byteLength + probeMoov.byteLength + mdatHeaderSize;
  const use64 = dataOffset > MAX_U32;
  if (use64) dataOffset += 4;
  const moov = buildMoov(dataOffset, use64);

  const mdatHeader = mdatHeaderSize === 8
    ? concatBytes([u32(8 + mdatPayloadSize), fourcc("mdat")])
    : concatBytes([u32(1), fourcc("mdat"), u64(16 + mdatPayloadSize)]);

  const totalBytes = ftyp.byteLength + moov.byteLength + mdatHeader.byteLength + mdatPayloadSize;
  const out = new Uint8Array(totalBytes);
  let cursor = 0;
  out.set(ftyp, cursor); cursor += ftyp.byteLength;
  out.set(moov, cursor); cursor += moov.byteLength;
  out.set(mdatHeader, cursor); cursor += mdatHeader.byteLength;
  for (const sample of samples) {
    out.set(sample.data, cursor);
    cursor += sample.data.byteLength;
  }
  return out;
}

// ── Fragmented MP4 reader & remuxer ──

function iterBoxes(bytes, start, end) {
  const boxes = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = start;
  while (offset + 8 <= end) {
    const rawSize = view.getUint32(offset, false);
    const type = readFourcc(bytes, offset + 4);
    let size = rawSize;
    let headerSize = 8;
    if (rawSize === 1) {
      if (offset + 16 > end) break;
      const big = view.getBigUint64(offset + 8, false);
      if (big > BigInt(end - offset)) break;
      size = Number(big);
      headerSize = 16;
    } else if (rawSize === 0) {
      size = end - offset;
    }
    if (size < headerSize || offset + size > end) break;
    boxes.push({ type, start: offset, dataStart: offset + headerSize, end: offset + size, size });
    offset += size;
  }
  return boxes;
}

function findBox(bytes, start, end, type) {
  return iterBoxes(bytes, start, end).find((entry) => entry.type === type) || null;
}

function parseTkhd(bytes, b) {
  if (b.end - b.dataStart < 84) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = bytes[b.dataStart];
  const base = b.dataStart + 4;
  let trackId;
  let dimOffset;
  if (version === 1) {
    if (b.end - base < 92) return null;
    trackId = view.getUint32(base + 16, false);
    dimOffset = base + 84;
  } else {
    if (b.end - base < 80) return null;
    trackId = view.getUint32(base + 8, false);
    dimOffset = base + 72;
  }
  const width = view.getUint32(dimOffset, false) >>> 16;
  const height = view.getUint32(dimOffset + 4, false) >>> 16;
  return { trackId, width, height };
}

function parseMdhd(bytes, b) {
  if (b.end - b.dataStart < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = bytes[b.dataStart];
  const base = b.dataStart + 4;
  if (version === 1) {
    if (b.end - base < 28) return null;
    return {
      timescale: view.getUint32(base + 16, false),
      duration: Number(view.getBigUint64(base + 20, false)),
    };
  }
  return {
    timescale: view.getUint32(base + 8, false),
    duration: view.getUint32(base + 12, false),
  };
}

function parseHdlr(bytes, b) {
  if (b.end - b.dataStart < 12) return "";
  return readFourcc(bytes, b.dataStart + 8);
}

function parseStsdDimensionsAndNalLength(bytes, stsdBox) {
  // stsd fullbox: version/flags(4) + entry_count(4) + sample entry
  let width = 0;
  let height = 0;
  let nalLengthSize = 4;
  if (stsdBox.end - stsdBox.dataStart < 16) return { width, height, nalLengthSize };
  const entries = iterBoxes(bytes, stsdBox.dataStart + 8, stsdBox.end);
  const entry = entries[0];
  if (!entry || entry.end - entry.dataStart < 78) return { width, height, nalLengthSize };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  width = view.getUint16(entry.dataStart + 24, false);
  height = view.getUint16(entry.dataStart + 26, false);
  const avcC = findBox(bytes, entry.dataStart + 78, entry.end, "avcC");
  if (avcC && avcC.end - avcC.dataStart >= 5) {
    nalLengthSize = (bytes[avcC.dataStart + 4] & 0x03) + 1;
  }
  return { width, height, nalLengthSize };
}

function parseTrexDefaults(bytes, moovBox, trackId) {
  const defaults = { duration: 0, size: 0, flags: 0 };
  const mvex = findBox(bytes, moovBox.dataStart, moovBox.end, "mvex");
  if (!mvex) return defaults;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const child of iterBoxes(bytes, mvex.dataStart, mvex.end)) {
    if (child.type !== "trex" || child.end - child.dataStart < 24) continue;
    const id = view.getUint32(child.dataStart + 4, false);
    if (id !== trackId) continue;
    defaults.duration = view.getUint32(child.dataStart + 12, false);
    defaults.size = view.getUint32(child.dataStart + 16, false);
    defaults.flags = view.getUint32(child.dataStart + 20, false);
    break;
  }
  return defaults;
}

function hasIdrNal(data, nalLengthSize) {
  const lenSize = nalLengthSize >= 1 && nalLengthSize <= 4 ? nalLengthSize : 4;
  let pos = 0;
  while (pos + lenSize < data.byteLength) {
    let nalLen = 0;
    for (let i = 0; i < lenSize; i += 1) nalLen = (nalLen * 256) + data[pos + i];
    pos += lenSize;
    if (nalLen <= 0 || pos + nalLen > data.byteLength) break;
    const nalType = data[pos] & 0x1f;
    if (nalType === 5) return true;
    pos += nalLen;
  }
  return false;
}

function isSampleSync(flags, hasExplicitFlags, data, nalLengthSize) {
  if (hasExplicitFlags) {
    const isNonSync = (flags >>> 16) & 0x1;
    if (isNonSync) return false;
    const dependsOn = (flags >>> 24) & 0x3;
    if (dependsOn === 2) return true;
    if (dependsOn === 1) return false;
    // isNonSync == 0 and dependsOn == 0 (unknown): trust non-sync bit unless
    // the flags word was completely zero, in which case check the bitstream.
    if (flags !== 0) return true;
  }
  return hasIdrNal(data, nalLengthSize);
}

/**
 * Remuxes a fragmented MP4 (such as Chromium's `MediaRecorder` MP4 output)
 * into a standard progressive FastStart MP4 with exact movie/track durations
 * and full sample & keyframe tables.
 *
 * Returns `bytes` unchanged if the input is not a fragmented MP4 (e.g. WebM or
 * an already progressive MP4). Throws only if a fragmented MP4 has damaged
 * offsets or zero readable samples.
 */
export function remuxFragmentedMp4(bytes, { fallbackFps = 30 } = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 16) return bytes;
  const top = iterBoxes(bytes, 0, bytes.byteLength);
  const ftyp = top.find((b) => b.type === "ftyp");
  const moov = top.find((b) => b.type === "moov");
  const moofs = top.filter((b) => b.type === "moof");
  if (!ftyp || !moov || moofs.length === 0) return bytes;

  // Locate the video track inside moov.
  let videoTrack = null;
  for (const child of iterBoxes(bytes, moov.dataStart, moov.end)) {
    if (child.type !== "trak") continue;
    const mdia = findBox(bytes, child.dataStart, child.end, "mdia");
    if (!mdia) continue;
    const hdlr = findBox(bytes, mdia.dataStart, mdia.end, "hdlr");
    if (!hdlr || parseHdlr(bytes, hdlr) !== "vide") continue;
    const tkhdBox = findBox(bytes, child.dataStart, child.end, "tkhd");
    const mdhdBox = findBox(bytes, mdia.dataStart, mdia.end, "mdhd");
    const minf = findBox(bytes, mdia.dataStart, mdia.end, "minf");
    const stbl = minf ? findBox(bytes, minf.dataStart, minf.end, "stbl") : null;
    const stsdBox = stbl ? findBox(bytes, stbl.dataStart, stbl.end, "stsd") : null;
    if (!tkhdBox || !mdhdBox || !stsdBox) continue;
    const tkhd = parseTkhd(bytes, tkhdBox);
    const mdhd = parseMdhd(bytes, mdhdBox);
    if (!tkhd || !mdhd || mdhd.timescale <= 0) continue;
    const stsdInfo = parseStsdDimensionsAndNalLength(bytes, stsdBox);
    videoTrack = {
      trackId: tkhd.trackId,
      width: tkhd.width || stsdInfo.width,
      height: tkhd.height || stsdInfo.height,
      timescale: mdhd.timescale,
      stsd: bytes.slice(stsdBox.start, stsdBox.end),
      nalLengthSize: stsdInfo.nalLengthSize,
    };
    break;
  }
  if (!videoTrack || !videoTrack.width || !videoTrack.height) return bytes;

  const trex = parseTrexDefaults(bytes, moov, videoTrack.trackId);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples = [];
  const defaultFrameDuration = Math.max(1, Math.round(videoTrack.timescale / (fallbackFps > 0 ? fallbackFps : 30)));

  for (let topIndex = 0; topIndex < top.length; topIndex += 1) {
    const moof = top[topIndex];
    if (moof.type !== "moof") continue;
    // Next mdat after this moof (fallback when trun has no data_offset).
    let nextMdat = null;
    for (let j = topIndex + 1; j < top.length; j += 1) {
      if (top[j].type === "mdat") { nextMdat = top[j]; break; }
      if (top[j].type === "moof") break;
    }

    for (const traf of iterBoxes(bytes, moof.dataStart, moof.end)) {
      if (traf.type !== "traf") continue;
      const tfhd = findBox(bytes, traf.dataStart, traf.end, "tfhd");
      if (!tfhd || tfhd.end - tfhd.dataStart < 8) continue;

      const tfhdFlags = (bytes[tfhd.dataStart + 1] << 16)
        | (bytes[tfhd.dataStart + 2] << 8)
        | bytes[tfhd.dataStart + 3];
      let cursor = tfhd.dataStart + 4;
      const trackId = view.getUint32(cursor, false); cursor += 4;
      if (trackId !== videoTrack.trackId) continue;

      let baseDataOffset = null;
      if (tfhdFlags & 0x000001) {
        if (cursor + 8 > tfhd.end) throw new Error("Truncated tfhd base_data_offset");
        baseDataOffset = Number(view.getBigUint64(cursor, false));
        cursor += 8;
      }
      if (tfhdFlags & 0x000002) cursor += 4; // sample_description_index
      const defaultDuration = (tfhdFlags & 0x000008) && cursor + 4 <= tfhd.end
        ? (cursor += 4, view.getUint32(cursor - 4, false))
        : trex.duration;
      const defaultSize = (tfhdFlags & 0x000010) && cursor + 4 <= tfhd.end
        ? (cursor += 4, view.getUint32(cursor - 4, false))
        : trex.size;
      const hasDefaultFlags = Boolean(tfhdFlags & 0x000020);
      const defaultFlags = hasDefaultFlags && cursor + 4 <= tfhd.end
        ? (cursor += 4, view.getUint32(cursor - 4, false))
        : trex.flags;
      const hasTrexFlags = trex.flags !== 0;

      // Implicit base offset when base_data_offset is absent: moof start when
      // default-base-is-moof is set or when trun carries a data_offset.
      const defaultBaseIsMoof = Boolean(tfhdFlags & 0x020000);
      let implicitCursor = baseDataOffset ?? (defaultBaseIsMoof ? moof.start : (nextMdat ? nextMdat.dataStart : moof.start));

      for (const trun of iterBoxes(bytes, traf.dataStart, traf.end)) {
        if (trun.type !== "trun" || trun.end - trun.dataStart < 8) continue;
        const trunVersion = bytes[trun.dataStart];
        const trunFlags = (bytes[trun.dataStart + 1] << 16)
          | (bytes[trun.dataStart + 2] << 8)
          | bytes[trun.dataStart + 3];
        let pos = trun.dataStart + 4;
        const sampleCount = view.getUint32(pos, false); pos += 4;

        let dataOffset = null;
        if (trunFlags & 0x000001) {
          if (pos + 4 > trun.end) throw new Error("Truncated trun data_offset");
          dataOffset = view.getInt32(pos, false);
          pos += 4;
        }
        let firstSampleFlags = null;
        if (trunFlags & 0x000004) {
          if (pos + 4 > trun.end) throw new Error("Truncated trun first_sample_flags");
          firstSampleFlags = view.getUint32(pos, false);
          pos += 4;
        }

        const hasDuration = Boolean(trunFlags & 0x000100);
        const hasSize = Boolean(trunFlags & 0x000200);
        const hasFlags = Boolean(trunFlags & 0x000400);
        const hasCts = Boolean(trunFlags & 0x000800);
        const entryBytes = (hasDuration ? 4 : 0) + (hasSize ? 4 : 0) + (hasFlags ? 4 : 0) + (hasCts ? 4 : 0);
        if (pos + sampleCount * entryBytes > trun.end) {
          throw new Error("Truncated trun sample table");
        }

        let sampleFileOffset = dataOffset !== null
          ? (baseDataOffset ?? moof.start) + dataOffset
          : implicitCursor;

        for (let i = 0; i < sampleCount; i += 1) {
          const duration = hasDuration ? (pos += 4, view.getUint32(pos - 4, false)) : defaultDuration;
          const size = hasSize ? (pos += 4, view.getUint32(pos - 4, false)) : defaultSize;
          const flags = hasFlags
            ? (pos += 4, view.getUint32(pos - 4, false))
            : (i === 0 && firstSampleFlags !== null ? firstSampleFlags : defaultFlags);
          const hasExplicitFlags = hasFlags || (i === 0 && firstSampleFlags !== null) || hasDefaultFlags || hasTrexFlags;
          const ctsOffset = hasCts
            ? (pos += 4, trunVersion === 0 ? view.getUint32(pos - 4, false) : view.getInt32(pos - 4, false))
            : 0;

          if (size === 0) continue;
          if (sampleFileOffset < 0 || sampleFileOffset + size > bytes.byteLength) {
            throw new Error("MP4 fragment sample points outside the file");
          }
          const data = bytes.subarray(sampleFileOffset, sampleFileOffset + size);
          const isKey = isSampleSync(flags, hasExplicitFlags, data, videoTrack.nalLengthSize);
          samples.push({ data, duration, isKey, ctsOffset });
          sampleFileOffset += size;
        }
        implicitCursor = sampleFileOffset;
      }
    }
  }

  if (samples.length === 0) {
    throw new Error("Fragmented MP4 contained no readable video samples");
  }

  // Replace any zero sample duration (common on the trailing sample) with the
  // last valid duration or the fallback frame step so players never stall.
  let lastValid = defaultFrameDuration;
  for (const sample of samples) {
    if (sample.duration > 0) lastValid = sample.duration;
    else sample.duration = lastValid;
  }

  return buildProgressiveMp4({
    width: videoTrack.width,
    height: videoTrack.height,
    timescale: videoTrack.timescale,
    stsd: videoTrack.stsd,
    samples,
  });
}

/**
 * Post-processes a recorded `MediaRecorder` Blob so MP4 files become standard
 * progressive FastStart MP4s with accurate duration and keyframe tables.
 * Non-MP4 blobs (such as WebM) pass through unchanged.
 */
export async function finalizeRecordedVideoBlob(blob, mimeType = "", { fallbackFps = 30 } = {}) {
  const raw = new Uint8Array(await blob.arrayBuffer());
  const isMp4 = /mp4/i.test(String(mimeType || blob.type || ""))
    || (raw.byteLength >= 8 && readFourcc(raw, 4) === "ftyp");
  if (!isMp4) return { bytes: raw, blob };
  const fixed = remuxFragmentedMp4(raw, { fallbackFps });
  if (fixed === raw) return { bytes: raw, blob };
  return { bytes: fixed, blob: new Blob([fixed], { type: "video/mp4" }) };
}
