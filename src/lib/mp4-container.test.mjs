import assert from "node:assert/strict";
import test from "node:test";
import { buildProgressiveMp4, finalizeRecordedVideoBlob, remuxFragmentedMp4 } from "./mp4-container.js";
import { buildH264EncoderCandidates, selectH264LevelHex } from "./video-encoder.js";

function fourcc(text) {
  return new Uint8Array([text.charCodeAt(0), text.charCodeAt(1), text.charCodeAt(2), text.charCodeAt(3)]);
}

function u32(value) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, value >>> 0, false);
  return b;
}

function u64(value) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(value), false);
  return b;
}

function concat(parts) {
  const len = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function box(type, ...parts) {
  const payload = concat(parts);
  return concat([u32(8 + payload.byteLength), fourcc(type), payload]);
}

function fullBox(type, version, flags, ...parts) {
  const vf = new Uint8Array([version, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff]);
  return box(type, vf, ...parts);
}

function readTopBoxes(bytes) {
  const out = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 0;
  while (off + 8 <= bytes.byteLength) {
    const size = view.getUint32(off, false);
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    out.push({ type, start: off, dataStart: off + 8, end: off + size, size });
    off += size;
  }
  return out;
}

function findChildBox(bytes, parent, type) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = parent.dataStart;
  while (off + 8 <= parent.end) {
    const size = view.getUint32(off, false);
    const name = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    const entry = { type: name, start: off, dataStart: off + 8, end: off + size, size };
    if (name === type) return entry;
    off += size;
  }
  return null;
}

// Minimal valid AVCDecoderConfigurationRecord (version=1, High Profile Level 4.0, 4-byte NAL lengths).
const FAKE_AVCC = new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x64, 0x00, 0x28, 0x01, 0x00, 0x02, 0x68, 0xee]);

function idrSample(fill, size = 16) {
  const data = new Uint8Array(size);
  new DataView(data.buffer).setUint32(0, size - 4, false);
  data[4] = 0x65; // IDR slice (NAL type 5)
  data.fill(fill, 5);
  return data;
}

function pSample(fill, size = 12) {
  const data = new Uint8Array(size);
  new DataView(data.buffer).setUint32(0, size - 4, false);
  data[4] = 0x41; // Non-IDR slice (NAL type 1)
  data.fill(fill, 5);
  return data;
}

/** Synthesises a broken Chromium-style fMP4 (mvhd=0, tkhd=first fragment, empty stbl, moof+mdat). */
function buildBrokenChromiumFmp4({ width = 1080, height = 1920, timescale = 30000, fragments }) {
  const ftyp = box("ftyp", fourcc("isom"), u32(512), fourcc("isom"), fourcc("iso6"), fourcc("avc1"), fourcc("mp41"));
  const mvhdTail = new Uint8Array(80);
  const mvhd = fullBox("mvhd", 1, 0, u64(0), u64(0), u32(1000), u64(0), mvhdTail);

  const tkhdTail = new Uint8Array(60);
  new DataView(tkhdTail.buffer).setUint32(52, width << 16, false);
  new DataView(tkhdTail.buffer).setUint32(56, height << 16, false);
  // Chromium bug: tkhd freezes at first fragment's ~3.3s duration in ms!
  const tkhd = fullBox("tkhd", 1, 3, u64(0), u64(0), u32(1), u32(0), u64(3396), tkhdTail);
  // Chromium bug: mdhd also gets 3396 instead of full media ticks.
  const mdhd = fullBox("mdhd", 1, 0, u64(0), u64(0), u32(timescale), u64(3396), new Uint8Array(4));
  const hdlr = fullBox("hdlr", 0, 0, u32(0), fourcc("vide"), new Uint8Array(12), new TextEncoder().encode("VideoHandler\0"));
  const vmhd = fullBox("vmhd", 0, 1, new Uint8Array(8));
  const dinf = box("dinf", fullBox("dref", 0, 0, u32(1), fullBox("url ", 0, 1)));

  const avc1Head = new Uint8Array(78);
  const avcView = new DataView(avc1Head.buffer);
  avcView.setUint16(6, 1, false);
  avcView.setUint16(24, width, false);
  avcView.setUint16(26, height, false);
  const stsd = fullBox("stsd", 0, 0, u32(1), box("avc1", avc1Head, box("avcC", FAKE_AVCC)));
  const stbl = box(
    "stbl",
    stsd,
    fullBox("stts", 0, 0, u32(0)),
    fullBox("stsc", 0, 0, u32(0)),
    fullBox("stsz", 0, 0, u32(0), u32(0)),
    fullBox("stco", 0, 0, u32(0)),
  );
  const trak = box("trak", tkhd, box("mdia", mdhd, hdlr, box("minf", vmhd, dinf, stbl)));
  const mvex = box("mvex", fullBox("trex", 0, 0, u32(1), u32(1), u32(0), u32(0), u32(0x01010000)));
  const moov = box("moov", mvhd, trak, mvex);

  const parts = [ftyp, moov];
  let decodeTime = 0;
  fragments.forEach((fragSamples, fragIndex) => {
    const mdatBody = concat(fragSamples.map((s) => s.data));
    const tfhd = fullBox("tfhd", 0, 0x020000, u32(1)); // default-base-is-moof
    const tfdt = fullBox("tfdt", 1, 0, u64(decodeTime));
    const mfhd = fullBox("mfhd", 0, 0, u32(fragIndex + 1));

    const trunEntries = concat(fragSamples.map((s) => concat([u32(s.duration), u32(s.data.byteLength)])));
    // flags 0x305 = data_offset | first_sample_flags | sample_duration | sample_size
    const makeMoof = (dataOffset) => {
      const trun = fullBox("trun", 0, 0x000305, u32(fragSamples.length), u32(dataOffset), u32(0x02000000), trunEntries);
      return box("moof", mfhd, box("traf", tfhd, tfdt, trun));
    };
    const probeMoof = makeMoof(0);
    const moof = makeMoof(probeMoof.byteLength + 8);
    const mdat = box("mdat", mdatBody);
    parts.push(moof, mdat);
    for (const s of fragSamples) decodeTime += s.duration;
  });

  return concat(parts);
}

test("buildProgressiveMp4 writes FastStart moov before mdat with exact CFR duration and sync table", () => {
  const fps = 30;
  const count = 360; // 12 seconds
  const samples = Array.from({ length: count }, (_, i) => ({
    data: i % fps === 0 ? idrSample(i & 0xff, 20) : pSample(i & 0xff, 12),
    duration: 1000,
    isKey: i % fps === 0,
  }));
  const mp4 = buildProgressiveMp4({
    width: 1080,
    height: 1920,
    timescale: fps * 1000,
    samples,
    avcC: FAKE_AVCC,
    color: { primaries: 1, transfer: 13, matrix: 1, fullRange: false },
  });

  const top = readTopBoxes(mp4);
  assert.deepEqual(top.map((b) => b.type), ["ftyp", "moov", "mdat"]);
  const moov = top[1];
  const mdat = top[2];

  const view = new DataView(mp4.buffer, mp4.byteOffset, mp4.byteLength);
  const mvhd = findChildBox(mp4, moov, "mvhd");
  assert.equal(mp4[mvhd.dataStart], 0, "mvhd v0 for standard durations");
  assert.equal(view.getUint32(mvhd.dataStart + 12, false), 1000);
  assert.equal(view.getUint32(mvhd.dataStart + 16, false), 12000, "exact 12.000 s movie duration");

  const trak = findChildBox(mp4, moov, "trak");
  const tkhd = findChildBox(mp4, trak, "tkhd");
  assert.equal(view.getUint32(tkhd.dataStart + 20, false), 12000, "exact 12.000 s track duration");
  assert.equal(view.getUint32(tkhd.dataStart + 76, false) >>> 16, 1080);
  assert.equal(view.getUint32(tkhd.dataStart + 80, false) >>> 16, 1920);

  const mdia = findChildBox(mp4, trak, "mdia");
  const mdhd = findChildBox(mp4, mdia, "mdhd");
  assert.equal(view.getUint32(mdhd.dataStart + 12, false), 30000);
  assert.equal(view.getUint32(mdhd.dataStart + 16, false), 360000, "exact 12.000 s media duration");

  const stbl = findChildBox(mp4, findChildBox(mp4, mdia, "minf"), "stbl");
  const stts = findChildBox(mp4, stbl, "stts");
  assert.equal(view.getUint32(stts.dataStart + 4, false), 1, "strict CFR collapses to 1 stts entry");
  assert.equal(view.getUint32(stts.dataStart + 8, false), 360);
  assert.equal(view.getUint32(stts.dataStart + 12, false), 1000);

  const stss = findChildBox(mp4, stbl, "stss");
  assert.equal(view.getUint32(stss.dataStart + 4, false), 12, "12 keyframes at 1-second GOP");
  assert.equal(view.getUint32(stss.dataStart + 8, false), 1);
  assert.equal(view.getUint32(stss.dataStart + 12, false), 31);

  const stco = findChildBox(mp4, stbl, "stco");
  assert.equal(view.getUint32(stco.dataStart + 8, false), mdat.dataStart, "stco points to mdat payload");

  const stsz = findChildBox(mp4, stbl, "stsz");
  assert.equal(view.getUint32(stsz.dataStart + 8, false), 360);
  // First sample bytes sit verbatim at mdat.dataStart.
  assert.deepEqual(mp4.subarray(mdat.dataStart, mdat.dataStart + 20), samples[0].data);
});

test("remuxFragmentedMp4 repairs Chromium 3-second fMP4 into progressive 12-second FastStart MP4", () => {
  // 4 fragments x 90 frames x 1000 ticks (at 30000 Hz) = 360 frames = 12.000 s,
  // with the trailing frame having 0 duration to exercise duration fixup.
  const fragments = Array.from({ length: 4 }, (_, f) =>
    Array.from({ length: 90 }, (_, i) => ({
      data: i === 0 ? idrSample(f + 1, 24) : pSample(i + 1, 10),
      duration: f === 3 && i === 89 ? 0 : 1000,
    })),
  );
  const broken = buildBrokenChromiumFmp4({ fragments });
  const fixed = remuxFragmentedMp4(broken, { fallbackFps: 30 });

  const top = readTopBoxes(fixed);
  assert.deepEqual(top.map((b) => b.type), ["ftyp", "moov", "mdat"], "no mvex/moof fragments remain");
  const moov = top[1];
  const mdat = top[2];
  assert.equal(findChildBox(fixed, moov, "mvex"), null);

  const view = new DataView(fixed.buffer, fixed.byteOffset, fixed.byteLength);
  const mvhd = findChildBox(fixed, moov, "mvhd");
  assert.equal(view.getUint32(mvhd.dataStart + 16, false), 12000, "full 12 s duration restored");

  const trak = findChildBox(fixed, moov, "trak");
  const tkhd = findChildBox(fixed, trak, "tkhd");
  assert.equal(view.getUint32(tkhd.dataStart + 20, false), 12000, "track duration fixed from 3396 ms to 12000 ms");

  const mdia = findChildBox(fixed, trak, "mdia");
  const mdhd = findChildBox(fixed, mdia, "mdhd");
  assert.equal(view.getUint32(mdhd.dataStart + 16, false), 360000);

  const stbl = findChildBox(fixed, findChildBox(fixed, mdia, "minf"), "stbl");
  const stsz = findChildBox(fixed, stbl, "stsz");
  assert.equal(view.getUint32(stsz.dataStart + 8, false), 360);

  const stss = findChildBox(fixed, stbl, "stss");
  assert.equal(view.getUint32(stss.dataStart + 4, false), 4);
  assert.deepEqual(
    [0, 1, 2, 3].map((idx) => view.getUint32(stss.dataStart + 8 + idx * 4, false)),
    [1, 91, 181, 271],
  );

  // Verify every sample payload copied verbatim into mdat.
  const expectedPayload = concat(fragments.flat().map((s) => s.data));
  assert.deepEqual(fixed.subarray(mdat.dataStart, mdat.end), expectedPayload);
});

test("remuxFragmentedMp4 leaves progressive MP4s and WebM inputs untouched and rejects corrupt offsets", async () => {
  const progressive = buildProgressiveMp4({
    width: 640,
    height: 360,
    timescale: 30000,
    samples: [{ data: idrSample(7, 16), duration: 1000, isKey: true }],
    avcC: FAKE_AVCC,
  });
  assert.equal(remuxFragmentedMp4(progressive), progressive);

  const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]);
  assert.equal(remuxFragmentedMp4(webm), webm);
  const webmRes = await finalizeRecordedVideoBlob(new Blob([webm], { type: "video/webm" }), "video/webm");
  assert.deepEqual(webmRes.bytes, webm);

  // Corrupt trun data_offset pointing past EOF throws cleanly.
  const broken = buildBrokenChromiumFmp4({ fragments: [[{ data: idrSample(1, 16), duration: 1000 }]] });
  const moof = readTopBoxes(broken).find((b) => b.type === "moof");
  const traf = findChildBox(broken, moof, "traf");
  const trun = findChildBox(broken, traf, "trun");
  new DataView(broken.buffer, broken.byteOffset, broken.byteLength).setInt32(trun.dataStart + 8, 999999, false);
  assert.throws(() => remuxFragmentedMp4(broken), /outside the file/);
});

test("H.264 level selection scales cleanly from 1080p portrait to 4K60", () => {
  assert.equal(selectH264LevelHex(1080, 1920, 30), "28");
  assert.equal(selectH264LevelHex(1920, 1080, 60), "2a");
  assert.equal(selectH264LevelHex(3840, 2160, 30), "33");
  assert.equal(selectH264LevelHex(3840, 2160, 60), "34");
  const candidates = buildH264EncoderCandidates(1080, 1920, 30, 15_552_000);
  assert.equal(candidates[0].codec, "avc1.640028");
  assert.equal(candidates[0].avc.format, "avc");
  assert.ok(candidates.some((c) => c.hardwareAcceleration === "prefer-software"));
});
