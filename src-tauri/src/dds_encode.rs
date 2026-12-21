use serde::Deserialize;

const DDS_MAGIC: u32 = 0x2053_4444;
const DDS_HEADER_SIZE: u32 = 124;
const DDS_PIXELFORMAT_SIZE: u32 = 32;
const DDSD_CAPS: u32 = 0x1;
const DDSD_HEIGHT: u32 = 0x2;
const DDSD_WIDTH: u32 = 0x4;
const DDSD_PITCH: u32 = 0x8;
const DDSD_PIXELFORMAT: u32 = 0x1000;
const DDSD_MIPMAPCOUNT: u32 = 0x2_0000;
const DDSD_LINEARSIZE: u32 = 0x8_0000;
const DDPF_ALPHAPIXELS: u32 = 0x1;
const DDPF_FOURCC: u32 = 0x4;
const DDPF_RGB: u32 = 0x40;
const DDSCAPS_COMPLEX: u32 = 0x8;
const DDSCAPS_TEXTURE: u32 = 0x1000;
const DDSCAPS_MIPMAP: u32 = 0x40_0000;

const DXGI_FORMAT_BC7_UNORM: u32 = 98;
const D3D10_RESOURCE_DIMENSION_TEXTURE2D: u32 = 3;

const MAX_DIMENSION: u32 = 16384;
const MAX_HEADER_JSON_BYTES: usize = 64 * 1024;
const PARALLEL_BLOCK_THRESHOLD: usize = 256;
const PARALLEL_ROW_THRESHOLD: usize = 64;

const BC7_W4: [u32; 16] = [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64];

const NEAREST_BC7_W4: [usize; 65] = [
    0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 6, 6, 7, 7, 7,
    7, 8, 8, 8, 8, 9, 9, 9, 9, 10, 10, 10, 10, 11, 11, 11, 11, 12, 12, 12, 12, 13, 13, 13, 13, 13,
    14, 14, 14, 14, 15, 15, 15,
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DdsFormat {
    Bc7,
    Dxt5,
    Dxt1,
    Bgra,
}

impl DdsFormat {
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_uppercase().as_str() {
            "BC7" => Ok(Self::Bc7),
            "DXT5" => Ok(Self::Dxt5),
            "DXT1" => Ok(Self::Dxt1),
            "BGRA" => Ok(Self::Bgra),
            other => Err(format!(
                "Unsupported DDS format `{other}`: expected BC7, DXT5, DXT1, or BGRA."
            )),
        }
    }

    fn header_len(self) -> usize {
        match self {
            Self::Bc7 => 148,
            Self::Dxt5 | Self::Dxt1 | Self::Bgra => 128,
        }
    }

    fn is_compressed(self) -> bool {
        !matches!(self, Self::Bgra)
    }

    fn block_bytes(self) -> usize {
        match self {
            Self::Bc7 | Self::Dxt5 => 16,
            Self::Dxt1 => 8,
            Self::Bgra => 4,
        }
    }

    fn level_byte_len(self, width: u32, height: u32) -> usize {
        match self {
            Self::Bgra => (width as usize) * (height as usize) * 4,
            Self::Dxt1 => (width.div_ceil(4) as usize) * (height.div_ceil(4) as usize) * 8,
            Self::Dxt5 | Self::Bc7 => {
                (width.div_ceil(4) as usize) * (height.div_ceil(4) as usize) * 16
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EncodeHeader {
    format: String,
    width: u32,
    height: u32,
    #[serde(default)]
    mip_count: u32,
}

pub fn mip_level_sizes(width: u32, height: u32, mip_count: u32) -> Vec<(u32, u32)> {
    let mut full = Vec::new();
    let mut w = width;
    let mut h = height;
    loop {
        full.push((w, h));
        if w == 1 && h == 1 {
            break;
        }
        w = (w >> 1).max(1);
        h = (h >> 1).max(1);
    }
    let target = if mip_count == 0 {
        full.iter()
            .filter(|&&(mw, mh)| mw.min(mh) >= 4)
            .count()
            .max(1)
    } else {
        (mip_count as usize).min(full.len())
    };
    full.truncate(target);
    full
}

fn downsample_rgba_2x2(src: &[u8], prev_w: u32, prev_h: u32, out_w: u32, out_h: u32) -> Vec<u8> {
    let pw = prev_w as usize;
    let ph = prev_h as usize;
    let ow = out_w as usize;
    let oh = out_h as usize;
    let mut out = vec![0u8; ow * oh * 4];
    let workers = available_workers();

    let process_rows = |start_y: usize, slice: &mut [u8]| {
        let row_bytes = ow * 4;
        for (local_y, row) in slice.chunks_exact_mut(row_bytes).enumerate() {
            let y = start_y + local_y;
            let sy0 = (y * 2).min(ph - 1);
            let sy1 = (y * 2 + 1).min(ph - 1);
            let row0 = sy0 * pw;
            let row1 = sy1 * pw;
            for x in 0..ow {
                let sx0 = (x * 2).min(pw - 1);
                let sx1 = (x * 2 + 1).min(pw - 1);
                let idx = [
                    (row0 + sx0) * 4,
                    (row0 + sx1) * 4,
                    (row1 + sx0) * 4,
                    (row1 + sx1) * 4,
                ];
                let mut r = 0u32;
                let mut g = 0u32;
                let mut b = 0u32;
                let mut a = 0u32;
                for i in idx {
                    let alpha = u32::from(src[i + 3]);
                    r += u32::from(src[i]) * alpha;
                    g += u32::from(src[i + 1]) * alpha;
                    b += u32::from(src[i + 2]) * alpha;
                    a += alpha;
                }
                let o = x * 4;
                if let Some(denom) = std::num::NonZeroU32::new(a) {
                    let half = a / 2;
                    row[o] = ((r + half) / denom).min(255) as u8;
                    row[o + 1] = ((g + half) / denom).min(255) as u8;
                    row[o + 2] = ((b + half) / denom).min(255) as u8;
                }
                row[o + 3] = ((a + 2) / 4).min(255) as u8;
            }
        }
    };

    if oh >= PARALLEL_ROW_THRESHOLD && workers > 1 {
        let rows_per_chunk = oh.div_ceil(workers);
        let chunk_bytes = rows_per_chunk * ow * 4;
        std::thread::scope(|scope| {
            for (chunk_idx, chunk) in out.chunks_mut(chunk_bytes).enumerate() {
                let start_y = chunk_idx * rows_per_chunk;
                scope.spawn(move || process_rows(start_y, chunk));
            }
        });
    } else {
        process_rows(0, &mut out);
    }
    out
}

fn available_workers() -> usize {
    std::thread::available_parallelism()
        .map(std::num::NonZeroUsize::get)
        .unwrap_or(1)
}

fn extract_block_rgba(src: &[u8], width: usize, height: usize, bx: usize, by: usize) -> [u8; 64] {
    let mut block = [0u8; 64];
    for py in 0..4 {
        let y = (by * 4 + py).min(height - 1);
        let row_base = y * width;
        for px in 0..4 {
            let x = (bx * 4 + px).min(width - 1);
            let from = (row_base + x) * 4;
            let to = (py * 4 + px) * 4;
            block[to..to + 4].copy_from_slice(&src[from..from + 4]);
        }
    }
    block
}

fn encode_bgra_level(src: &[u8], width: u32, height: u32, out: &mut [u8]) {
    let w = width as usize;
    let h = height as usize;
    let workers = available_workers();
    let convert_slice = |src_chunk: &[u8], dst_chunk: &mut [u8]| {
        for (s, d) in src_chunk
            .as_chunks::<4>()
            .0
            .iter()
            .zip(dst_chunk.as_chunks_mut::<4>().0.iter_mut())
        {
            d[0] = s[2];
            d[1] = s[1];
            d[2] = s[0];
            d[3] = s[3];
        }
    };
    if h >= PARALLEL_ROW_THRESHOLD && workers > 1 {
        let rows_per_chunk = h.div_ceil(workers);
        let chunk_bytes = rows_per_chunk * w * 4;
        std::thread::scope(|scope| {
            for (src_chunk, dst_chunk) in src.chunks(chunk_bytes).zip(out.chunks_mut(chunk_bytes)) {
                scope.spawn(move || convert_slice(src_chunk, dst_chunk));
            }
        });
    } else {
        convert_slice(src, out);
    }
}

fn encode_blocks_parallel(
    src: &[u8],
    width: u32,
    height: u32,
    block_bytes: usize,
    out: &mut [u8],
    encode_block: fn(&[u8; 64], &mut [u8]),
) {
    let w = width as usize;
    let h = height as usize;
    let blocks_x = w.div_ceil(4);
    let blocks_y = h.div_ceil(4);
    let total_blocks = blocks_x * blocks_y;
    let workers = available_workers();

    let run_block_rows = |start_by: usize, slice: &mut [u8]| {
        let row_bytes = blocks_x * block_bytes;
        for (local_by, row_out) in slice.chunks_exact_mut(row_bytes).enumerate() {
            let by = start_by + local_by;
            for bx in 0..blocks_x {
                let block = extract_block_rgba(src, w, h, bx, by);
                let offset = bx * block_bytes;
                encode_block(&block, &mut row_out[offset..offset + block_bytes]);
            }
        }
    };

    if total_blocks >= PARALLEL_BLOCK_THRESHOLD && workers > 1 {
        let block_rows_per_chunk = blocks_y.div_ceil(workers);
        let chunk_bytes = block_rows_per_chunk * blocks_x * block_bytes;
        std::thread::scope(|scope| {
            for (chunk_idx, chunk) in out.chunks_mut(chunk_bytes).enumerate() {
                let start_by = chunk_idx * block_rows_per_chunk;
                scope.spawn(move || run_block_rows(start_by, chunk));
            }
        });
    } else {
        run_block_rows(0, out);
    }
}

fn to_rgb565(r: f32, g: f32, b: f32) -> u16 {
    let r5 = ((r * 31.0 / 255.0).round().clamp(0.0, 31.0)) as u16;
    let g6 = ((g * 63.0 / 255.0).round().clamp(0.0, 63.0)) as u16;
    let b5 = ((b * 31.0 / 255.0).round().clamp(0.0, 31.0)) as u16;
    (r5 << 11) | (g6 << 5) | b5
}

fn from_rgb565(value: u16) -> [i32; 3] {
    let r = i32::from((value >> 11) & 31);
    let g = i32::from((value >> 5) & 63);
    let b = i32::from(value & 31);
    [
        (r << 3) | (r >> 2),
        (g << 2) | (g >> 4),
        (b << 3) | (b >> 2),
    ]
}

fn pca_rgb_endpoints(block: &[u8; 64], mask: [bool; 16]) -> (u16, u16) {
    let mut count = 0.0f32;
    let mut mr = 0.0f32;
    let mut mg = 0.0f32;
    let mut mb = 0.0f32;
    for (i, &include) in mask.iter().enumerate() {
        if !include {
            continue;
        }
        mr += f32::from(block[i * 4]);
        mg += f32::from(block[i * 4 + 1]);
        mb += f32::from(block[i * 4 + 2]);
        count += 1.0;
    }
    if count == 0.0 {
        return (0, 0);
    }
    mr /= count;
    mg /= count;
    mb /= count;

    let mut crr = 0.0f32;
    let mut crg = 0.0f32;
    let mut crb = 0.0f32;
    let mut cgg = 0.0f32;
    let mut cgb = 0.0f32;
    let mut cbb = 0.0f32;
    for (i, &include) in mask.iter().enumerate() {
        if !include {
            continue;
        }
        let r = f32::from(block[i * 4]) - mr;
        let g = f32::from(block[i * 4 + 1]) - mg;
        let b = f32::from(block[i * 4 + 2]) - mb;
        crr += r * r;
        crg += r * g;
        crb += r * b;
        cgg += g * g;
        cgb += g * b;
        cbb += b * b;
    }

    let len0 = crr * crr + crg * crg + crb * crb;
    let len1 = crg * crg + cgg * cgg + cgb * cgb;
    let len2 = crb * crb + cgb * cgb + cbb * cbb;
    let (mut ar, mut ag, mut ab) = if len1 >= len0 && len1 >= len2 {
        (crg, cgg, cgb)
    } else if len2 >= len0 && len2 >= len1 {
        (crb, cgb, cbb)
    } else {
        (crr, crg, crb)
    };

    for _ in 0..6 {
        let nr = crr * ar + crg * ag + crb * ab;
        let ng = crg * ar + cgg * ag + cgb * ab;
        let nb = crb * ar + cgb * ag + cbb * ab;
        let length = (nr * nr + ng * ng + nb * nb).sqrt();
        if length < 1e-6 {
            break;
        }
        ar = nr / length;
        ag = ng / length;
        ab = nb / length;
    }

    let mut lo = f32::INFINITY;
    let mut hi = f32::NEG_INFINITY;
    for (i, &include) in mask.iter().enumerate() {
        if !include {
            continue;
        }
        let t = (f32::from(block[i * 4]) - mr) * ar
            + (f32::from(block[i * 4 + 1]) - mg) * ag
            + (f32::from(block[i * 4 + 2]) - mb) * ab;
        if t < lo {
            lo = t;
        }
        if t > hi {
            hi = t;
        }
    }
    let c0 = to_rgb565(mr + ar * hi, mg + ag * hi, mb + ab * hi);
    let c1 = to_rgb565(mr + ar * lo, mg + ag * lo, mb + ab * lo);
    (c0, c1)
}

fn encode_dxt_color_four(block: &[u8; 64], out: &mut [u8]) {
    let (mut c0, mut c1) = pca_rgb_endpoints(block, [true; 16]);
    if c0 < c1 {
        std::mem::swap(&mut c0, &mut c1);
    }
    out[0..2].copy_from_slice(&c0.to_le_bytes());
    out[2..4].copy_from_slice(&c1.to_le_bytes());
    if c0 == c1 {
        out[4..8].fill(0);
        return;
    }

    let p0 = from_rgb565(c0);
    let p1 = from_rgb565(c1);
    let palette = [
        p0,
        p1,
        [
            (2 * p0[0] + p1[0]) / 3,
            (2 * p0[1] + p1[1]) / 3,
            (2 * p0[2] + p1[2]) / 3,
        ],
        [
            (p0[0] + 2 * p1[0]) / 3,
            (p0[1] + 2 * p1[1]) / 3,
            (p0[2] + 2 * p1[2]) / 3,
        ],
    ];

    let mut bits = 0u32;
    for i in 0..16 {
        let r = i32::from(block[i * 4]);
        let g = i32::from(block[i * 4 + 1]);
        let b = i32::from(block[i * 4 + 2]);
        let mut best = 0u32;
        let mut best_err = i32::MAX;
        for (p_idx, pal) in palette.iter().enumerate() {
            let dr = pal[0] - r;
            let dg = pal[1] - g;
            let db = pal[2] - b;
            let err = dr * dr + dg * dg + db * db;
            if err < best_err {
                best_err = err;
                best = p_idx as u32;
            }
        }
        bits |= best << (i * 2);
    }
    out[4..8].copy_from_slice(&bits.to_le_bytes());
}

fn encode_dxt1_block(block: &[u8; 64], out: &mut [u8]) {
    let mut opaque_mask = [false; 16];
    let mut has_transparent = false;
    let mut opaque_count = 0usize;
    for (i, slot) in opaque_mask.iter_mut().enumerate() {
        if block[i * 4 + 3] < 128 {
            has_transparent = true;
        } else {
            *slot = true;
            opaque_count += 1;
        }
    }

    if !has_transparent {
        encode_dxt_color_four(block, out);
        return;
    }

    if opaque_count == 0 {
        out[0..4].fill(0);
        out[4..8].fill(0xFF);
        return;
    }

    let (mut c0, mut c1) = pca_rgb_endpoints(block, opaque_mask);
    if c0 > c1 {
        std::mem::swap(&mut c0, &mut c1);
    }
    out[0..2].copy_from_slice(&c0.to_le_bytes());
    out[2..4].copy_from_slice(&c1.to_le_bytes());

    let p0 = from_rgb565(c0);
    let p1 = from_rgb565(c1);
    let palette = [
        p0,
        p1,
        [
            (p0[0] + p1[0]) / 2,
            (p0[1] + p1[1]) / 2,
            (p0[2] + p1[2]) / 2,
        ],
    ];

    let mut bits = 0u32;
    for (i, &is_opaque) in opaque_mask.iter().enumerate() {
        let best = if !is_opaque {
            3u32
        } else {
            let r = i32::from(block[i * 4]);
            let g = i32::from(block[i * 4 + 1]);
            let b = i32::from(block[i * 4 + 2]);
            let mut idx = 0u32;
            let mut best_err = i32::MAX;
            for (p_idx, pal) in palette.iter().enumerate() {
                let dr = pal[0] - r;
                let dg = pal[1] - g;
                let db = pal[2] - b;
                let err = dr * dr + dg * dg + db * db;
                if err < best_err {
                    best_err = err;
                    idx = p_idx as u32;
                }
            }
            idx
        };
        bits |= best << (i * 2);
    }
    out[4..8].copy_from_slice(&bits.to_le_bytes());
}

fn eval_dxt5_alpha(block: &[u8; 64], a0: u8, a1: u8) -> (u32, u32, u32) {
    let mut palette = [0i32; 8];
    let p0 = i32::from(a0);
    let p1 = i32::from(a1);
    palette[0] = p0;
    palette[1] = p1;
    if a0 > a1 {
        for i in 1..7 {
            palette[i + 1] = ((7 - i as i32) * p0 + (i as i32) * p1) / 7;
        }
    } else {
        for i in 1..5 {
            palette[i + 1] = ((5 - i as i32) * p0 + (i as i32) * p1) / 5;
        }
        palette[6] = 0;
        palette[7] = 255;
    }

    let mut low = 0u32;
    let mut high = 0u32;
    let mut total_err = 0u32;
    for i in 0..16 {
        let a = i32::from(block[i * 4 + 3]);
        let mut best = 0u32;
        let mut best_err = i32::MAX;
        for (p_idx, &pv) in palette.iter().enumerate() {
            let d = pv - a;
            let err = d * d;
            if err < best_err {
                best_err = err;
                best = p_idx as u32;
            }
        }
        total_err += best_err as u32;
        if i < 8 {
            low |= best << (i * 3);
        } else {
            high |= best << ((i - 8) * 3);
        }
    }
    (total_err, low, high)
}

fn encode_dxt5_alpha(block: &[u8; 64], out: &mut [u8]) {
    let mut min_a = 255u8;
    let mut max_a = 0u8;
    let mut min_inner = 255u8;
    let mut max_inner = 0u8;
    for i in 0..16 {
        let a = block[i * 4 + 3];
        if a < min_a {
            min_a = a;
        }
        if a > max_a {
            max_a = a;
        }
        if a > 0 && a < 255 {
            if a < min_inner {
                min_inner = a;
            }
            if a > max_inner {
                max_inner = a;
            }
        }
    }

    if max_a == min_a {
        out[0] = max_a;
        out[1] = min_a;
        out[2..8].fill(0);
        return;
    }

    let (err8, low8, high8) = eval_dxt5_alpha(block, max_a, min_a);
    let (best_a0, best_a1, best_low, best_high) =
        if min_inner <= max_inner && (min_a == 0 || max_a == 255) {
            let (err6, low6, high6) = eval_dxt5_alpha(block, min_inner, max_inner);
            if err6 < err8 {
                (min_inner, max_inner, low6, high6)
            } else {
                (max_a, min_a, low8, high8)
            }
        } else {
            (max_a, min_a, low8, high8)
        };

    out[0] = best_a0;
    out[1] = best_a1;
    out[2] = (best_low & 0xFF) as u8;
    out[3] = ((best_low >> 8) & 0xFF) as u8;
    out[4] = ((best_low >> 16) & 0xFF) as u8;
    out[5] = (best_high & 0xFF) as u8;
    out[6] = ((best_high >> 8) & 0xFF) as u8;
    out[7] = ((best_high >> 16) & 0xFF) as u8;
}

fn encode_dxt5_block(block: &[u8; 64], out: &mut [u8]) {
    encode_dxt5_alpha(block, &mut out[0..8]);
    encode_dxt_color_four(block, &mut out[8..16]);
}

fn pack_bc7_mode6(
    mut q0: [u8; 4],
    mut q1: [u8; 4],
    mut p0: u8,
    mut p1: u8,
    mut idx: [u8; 16],
) -> [u8; 16] {
    if idx[0] >= 8 {
        std::mem::swap(&mut q0, &mut q1);
        std::mem::swap(&mut p0, &mut p1);
        for v in &mut idx {
            *v = 15 - *v;
        }
    }

    let mut bits = 1u128 << 6;
    bits |= u128::from(q0[0] & 0x7F) << 7;
    bits |= u128::from(q1[0] & 0x7F) << 14;
    bits |= u128::from(q0[1] & 0x7F) << 21;
    bits |= u128::from(q1[1] & 0x7F) << 28;
    bits |= u128::from(q0[2] & 0x7F) << 35;
    bits |= u128::from(q1[2] & 0x7F) << 42;
    bits |= u128::from(q0[3] & 0x7F) << 49;
    bits |= u128::from(q1[3] & 0x7F) << 56;
    bits |= u128::from(p0 & 1) << 63;
    bits |= u128::from(p1 & 1) << 64;
    bits |= u128::from(idx[0] & 0x07) << 65;
    for (i, &val) in idx.iter().enumerate().skip(1) {
        bits |= u128::from(val & 0x0F) << (68 + (i - 1) * 4);
    }
    bits.to_le_bytes()
}

fn encode_bc7_mode6_solid(rgba: [u8; 4]) -> [u8; 16] {
    let mut best_err = u32::MAX;
    let mut best = ([0u8; 4], [0u8; 4], 0u8, 0u8, 0u8);

    for (p0, p1) in [(0u8, 0u8), (1, 1), (0, 1), (1, 0)] {
        if p0 == p1 {
            let mut q = [0u8; 4];
            let mut err = 0u32;
            for c in 0..4 {
                let target = i32::from(rgba[c]);
                let cand = (((target - i32::from(p0)) as f32 * 0.5)
                    .round()
                    .clamp(0.0, 127.0)) as u8;
                let decoded = i32::from((cand << 1) | p0);
                let d = decoded - target;
                err += (d * d) as u32;
                q[c] = cand;
            }
            if err < best_err {
                best_err = err;
                best = (q, q, p0, p1, 0);
                if best_err == 0 {
                    break;
                }
            }
        } else {
            let idx_val = 7u8;
            let w = BC7_W4[usize::from(idx_val)];
            let iw = 64 - w;
            let mut q0 = [0u8; 4];
            let mut q1 = [0u8; 4];
            let mut err = 0u32;
            for c in 0..4 {
                let target = i32::from(rgba[c]);
                let center = i32::from(rgba[c] >> 1);
                let lo = (center - 2).max(0) as u8;
                let hi = (center + 2).min(127) as u8;
                let mut ch_best = u32::MAX;
                let mut ch_q0 = lo;
                let mut ch_q1 = lo;
                for c0 in lo..=hi {
                    let d0 = u32::from((c0 << 1) | p0);
                    for c1 in lo..=hi {
                        let d1 = u32::from((c1 << 1) | p1);
                        let interp = ((d0 * iw + d1 * w + 32) >> 6) as i32;
                        let diff = interp - target;
                        let e = (diff * diff) as u32;
                        if e < ch_best {
                            ch_best = e;
                            ch_q0 = c0;
                            ch_q1 = c1;
                            if e == 0 {
                                break;
                            }
                        }
                    }
                    if ch_best == 0 {
                        break;
                    }
                }
                q0[c] = ch_q0;
                q1[c] = ch_q1;
                err += ch_best;
            }
            if err < best_err {
                best_err = err;
                best = (q0, q1, p0, p1, idx_val);
                if best_err == 0 {
                    break;
                }
            }
        }
    }

    pack_bc7_mode6(best.0, best.1, best.2, best.3, [best.4; 16])
}

fn refine_channel_endpoints(
    block: &[u8; 64],
    channel: usize,
    indices: &[u8; 16],
    q0_init: u8,
    q1_init: u8,
    p0: u8,
    p1: u8,
) -> (u8, u8) {
    let lo0 = q0_init.saturating_sub(1);
    let hi0 = (q0_init + 1).min(127);
    let lo1 = q1_init.saturating_sub(1);
    let hi1 = (q1_init + 1).min(127);
    let mut best_q0 = q0_init;
    let mut best_q1 = q1_init;
    let mut best_err = u32::MAX;
    for c0 in lo0..=hi0 {
        let d0 = u32::from((c0 << 1) | p0);
        for c1 in lo1..=hi1 {
            let d1 = u32::from((c1 << 1) | p1);
            let mut err = 0u32;
            for (i, &k) in indices.iter().enumerate() {
                let w = BC7_W4[usize::from(k)];
                let interp = ((d0 * (64 - w) + d1 * w + 32) >> 6) as i32;
                let diff = interp - i32::from(block[i * 4 + channel]);
                err += (diff * diff) as u32;
            }
            if err < best_err {
                best_err = err;
                best_q0 = c0;
                best_q1 = c1;
            }
        }
    }
    (best_q0, best_q1)
}

fn assign_bc7_mode6_indices(
    block: &[u8; 64],
    q0: [u8; 4],
    q1: [u8; 4],
    p0: u8,
    p1: u8,
) -> (u32, [u8; 16]) {
    let mut d0 = [0u32; 4];
    let mut d1 = [0u32; 4];
    for c in 0..4 {
        d0[c] = u32::from((q0[c] << 1) | p0);
        d1[c] = u32::from((q1[c] << 1) | p1);
    }
    let mut palette = [[0i32; 4]; 16];
    for k in 0..16 {
        let w = BC7_W4[k];
        let iw = 64 - w;
        for c in 0..4 {
            palette[k][c] = ((d0[c] * iw + d1[c] * w + 32) >> 6) as i32;
        }
    }
    let mut indices = [0u8; 16];
    let mut total_err = 0u32;
    for (i, slot) in indices.iter_mut().enumerate() {
        let r = i32::from(block[i * 4]);
        let g = i32::from(block[i * 4 + 1]);
        let b = i32::from(block[i * 4 + 2]);
        let a = i32::from(block[i * 4 + 3]);
        let mut best_k = 0u8;
        let mut best_err = i32::MAX;
        for (k, pal) in palette.iter().enumerate() {
            let dr = pal[0] - r;
            let dg = pal[1] - g;
            let db = pal[2] - b;
            let da = pal[3] - a;
            let err = dr * dr + dg * dg + db * db + da * da;
            if err < best_err {
                best_err = err;
                best_k = k as u8;
            }
        }
        *slot = best_k;
        total_err = total_err.saturating_add(best_err as u32);
    }
    (total_err, indices)
}

fn eval_bc7_mode6_pbits(
    block: &[u8; 64],
    ep0: [f32; 4],
    ep1: [f32; 4],
    p0: u8,
    p1: u8,
) -> (u32, [u8; 4], [u8; 4], [u8; 16]) {
    let mut q0 = [0u8; 4];
    let mut q1 = [0u8; 4];
    for c in 0..4 {
        q0[c] = ((ep0[c] - f32::from(p0)) * 0.5).round().clamp(0.0, 127.0) as u8;
        q1[c] = ((ep1[c] - f32::from(p1)) * 0.5).round().clamp(0.0, 127.0) as u8;
    }
    let (_, initial_indices) = assign_bc7_mode6_indices(block, q0, q1, p0, p1);
    for c in 0..4 {
        let (r0, r1) = refine_channel_endpoints(block, c, &initial_indices, q0[c], q1[c], p0, p1);
        q0[c] = r0;
        q1[c] = r1;
    }
    let (total_err, indices) = assign_bc7_mode6_indices(block, q0, q1, p0, p1);
    (total_err, q0, q1, indices)
}

fn encode_bc7_mode6_block(block: &[u8; 64], out: &mut [u8]) {
    let first = [block[0], block[1], block[2], block[3]];
    if block.as_chunks::<4>().0.iter().all(|px| px == &first) {
        out.copy_from_slice(&encode_bc7_mode6_solid(first));
        return;
    }

    let mut mean = [0.0f32; 4];
    for i in 0..16 {
        for c in 0..4 {
            mean[c] += f32::from(block[i * 4 + c]);
        }
    }
    for m in &mut mean {
        *m /= 16.0;
    }

    let mut cov = [[0.0f32; 4]; 4];
    for i in 0..16 {
        let d = [
            f32::from(block[i * 4]) - mean[0],
            f32::from(block[i * 4 + 1]) - mean[1],
            f32::from(block[i * 4 + 2]) - mean[2],
            f32::from(block[i * 4 + 3]) - mean[3],
        ];
        for r in 0..4 {
            for c in 0..4 {
                cov[r][c] += d[r] * d[c];
            }
        }
    }

    let mut best_row = 0usize;
    let mut best_energy = -1.0f32;
    for (r, row) in cov.iter().enumerate() {
        let energy = row.iter().map(|v| v * v).sum::<f32>();
        if energy > best_energy {
            best_energy = energy;
            best_row = r;
        }
    }
    let mut axis = cov[best_row];
    for _ in 0..8 {
        let mut next = [0.0f32; 4];
        for r in 0..4 {
            next[r] = cov[r][0] * axis[0]
                + cov[r][1] * axis[1]
                + cov[r][2] * axis[2]
                + cov[r][3] * axis[3];
        }
        let len =
            (next[0] * next[0] + next[1] * next[1] + next[2] * next[2] + next[3] * next[3]).sqrt();
        if len < 1e-6 {
            break;
        }
        for c in 0..4 {
            axis[c] = next[c] / len;
        }
    }

    let mut lo = f32::INFINITY;
    let mut hi = f32::NEG_INFINITY;
    for i in 0..16 {
        let t = (f32::from(block[i * 4]) - mean[0]) * axis[0]
            + (f32::from(block[i * 4 + 1]) - mean[1]) * axis[1]
            + (f32::from(block[i * 4 + 2]) - mean[2]) * axis[2]
            + (f32::from(block[i * 4 + 3]) - mean[3]) * axis[3];
        if t < lo {
            lo = t;
        }
        if t > hi {
            hi = t;
        }
    }

    let mut ep0 = [0.0f32; 4];
    let mut ep1 = [0.0f32; 4];
    for c in 0..4 {
        ep0[c] = (mean[c] + axis[c] * lo).clamp(0.0, 255.0);
        ep1[c] = (mean[c] + axis[c] * hi).clamp(0.0, 255.0);
    }

    for _ in 0..2 {
        let dir = [
            ep1[0] - ep0[0],
            ep1[1] - ep0[1],
            ep1[2] - ep0[2],
            ep1[3] - ep0[3],
        ];
        let dir_sq = dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2] + dir[3] * dir[3];
        if dir_sq < 1e-6 {
            break;
        }

        let mut aa = 0.0f32;
        let mut ab = 0.0f32;
        let mut bb = 0.0f32;
        let mut xa = [0.0f32; 4];
        let mut xb = [0.0f32; 4];

        for i in 0..16 {
            let p = [
                f32::from(block[i * 4]),
                f32::from(block[i * 4 + 1]),
                f32::from(block[i * 4 + 2]),
                f32::from(block[i * 4 + 3]),
            ];
            let proj = ((p[0] - ep0[0]) * dir[0]
                + (p[1] - ep0[1]) * dir[1]
                + (p[2] - ep0[2]) * dir[2]
                + (p[3] - ep0[3]) * dir[3])
                / dir_sq;
            let t = proj.clamp(0.0, 1.0);
            let k = NEAREST_BC7_W4[(t * 64.0).round() as usize];
            let w = BC7_W4[k] as f32 / 64.0;
            let a = 1.0 - w;
            aa += a * a;
            ab += a * w;
            bb += w * w;
            for c in 0..4 {
                xa[c] += a * p[c];
                xb[c] += w * p[c];
            }
        }

        let det = aa * bb - ab * ab;
        if det > 1e-6 {
            for c in 0..4 {
                ep0[c] = ((bb * xa[c] - ab * xb[c]) / det).clamp(0.0, 255.0);
                ep1[c] = ((aa * xb[c] - ab * xa[c]) / det).clamp(0.0, 255.0);
            }
        }
    }

    let mut best_err = u32::MAX;
    let mut best_q0 = [0u8; 4];
    let mut best_q1 = [0u8; 4];
    let mut best_p0 = 0u8;
    let mut best_p1 = 0u8;
    let mut best_idx = [0u8; 16];

    for (p0, p1) in [(0u8, 0u8), (0, 1), (1, 0), (1, 1)] {
        let (err, q0, q1, indices) = eval_bc7_mode6_pbits(block, ep0, ep1, p0, p1);
        if err < best_err {
            best_err = err;
            best_q0 = q0;
            best_q1 = q1;
            best_p0 = p0;
            best_p1 = p1;
            best_idx = indices;
            if best_err == 0 {
                break;
            }
        }
    }

    out.copy_from_slice(&pack_bc7_mode6(
        best_q0, best_q1, best_p0, best_p1, best_idx,
    ));
}

fn write_dds_header(out: &mut [u8], format: DdsFormat, width: u32, height: u32, mip_count: u32) {
    let mipped = mip_count > 1;
    let compressed = format.is_compressed();
    let flags = DDSD_CAPS
        | DDSD_HEIGHT
        | DDSD_WIDTH
        | DDSD_PIXELFORMAT
        | if compressed {
            DDSD_LINEARSIZE
        } else {
            DDSD_PITCH
        }
        | if mipped { DDSD_MIPMAPCOUNT } else { 0 };
    let pitch_or_linear = if compressed {
        format.level_byte_len(width, height) as u32
    } else {
        width * 4
    };
    let caps = DDSCAPS_TEXTURE
        | if mipped {
            DDSCAPS_COMPLEX | DDSCAPS_MIPMAP
        } else {
            0
        };

    out[0..4].copy_from_slice(&DDS_MAGIC.to_le_bytes());
    out[4..8].copy_from_slice(&DDS_HEADER_SIZE.to_le_bytes());
    out[8..12].copy_from_slice(&flags.to_le_bytes());
    out[12..16].copy_from_slice(&height.to_le_bytes());
    out[16..20].copy_from_slice(&width.to_le_bytes());
    out[20..24].copy_from_slice(&pitch_or_linear.to_le_bytes());
    out[28..32].copy_from_slice(&mip_count.to_le_bytes());
    out[76..80].copy_from_slice(&DDS_PIXELFORMAT_SIZE.to_le_bytes());

    match format {
        DdsFormat::Bgra => {
            out[80..84].copy_from_slice(&(DDPF_RGB | DDPF_ALPHAPIXELS).to_le_bytes());
            out[88..92].copy_from_slice(&32u32.to_le_bytes());
            out[92..96].copy_from_slice(&0x00FF_0000u32.to_le_bytes());
            out[96..100].copy_from_slice(&0x0000_FF00u32.to_le_bytes());
            out[100..104].copy_from_slice(&0x0000_00FFu32.to_le_bytes());
            out[104..108].copy_from_slice(&0xFF00_0000u32.to_le_bytes());
        }
        DdsFormat::Dxt1 => {
            out[80..84].copy_from_slice(&DDPF_FOURCC.to_le_bytes());
            out[84..88].copy_from_slice(b"DXT1");
        }
        DdsFormat::Dxt5 => {
            out[80..84].copy_from_slice(&DDPF_FOURCC.to_le_bytes());
            out[84..88].copy_from_slice(b"DXT5");
        }
        DdsFormat::Bc7 => {
            out[80..84].copy_from_slice(&DDPF_FOURCC.to_le_bytes());
            out[84..88].copy_from_slice(b"DX10");
            out[128..132].copy_from_slice(&DXGI_FORMAT_BC7_UNORM.to_le_bytes());
            out[132..136].copy_from_slice(&D3D10_RESOURCE_DIMENSION_TEXTURE2D.to_le_bytes());
            out[136..140].copy_from_slice(&0u32.to_le_bytes());
            out[140..144].copy_from_slice(&1u32.to_le_bytes());
            out[144..148].copy_from_slice(&0u32.to_le_bytes());
        }
    }
    out[108..112].copy_from_slice(&caps.to_le_bytes());
}

pub fn encode_rgba_to_dds(
    format: DdsFormat,
    width: u32,
    height: u32,
    mip_count: u32,
    rgba: &[u8],
) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 || width > MAX_DIMENSION || height > MAX_DIMENSION {
        return Err(format!(
            "Invalid DDS dimensions {width}x{height}: must be within 1..={MAX_DIMENSION}."
        ));
    }
    let expected_len = (width as usize)
        .checked_mul(height as usize)
        .and_then(|pixels| pixels.checked_mul(4))
        .ok_or_else(|| format!("Dimensions {width}x{height} overflow pixel buffer size."))?;
    if rgba.len() != expected_len {
        return Err(format!(
            "Expected {expected_len} RGBA bytes for {width}x{height}, got {}.",
            rgba.len()
        ));
    }

    let levels = mip_level_sizes(width, height, mip_count);
    let header_len = format.header_len();
    let payload_len: usize = levels
        .iter()
        .map(|&(w, h)| format.level_byte_len(w, h))
        .sum();
    let mut output = vec![0u8; header_len + payload_len];
    write_dds_header(
        &mut output[..header_len],
        format,
        width,
        height,
        levels.len() as u32,
    );

    let mut offset = header_len;
    let mut current_owned: Option<Vec<u8>> = None;
    let mut prev_dims = (width, height);

    for (level_idx, &(lw, lh)) in levels.iter().enumerate() {
        let level_rgba: &[u8] = if level_idx == 0 {
            rgba
        } else {
            let prev_slice = current_owned.as_deref().unwrap_or(rgba);
            let downsampled = downsample_rgba_2x2(prev_slice, prev_dims.0, prev_dims.1, lw, lh);
            current_owned = Some(downsampled);
            prev_dims = (lw, lh);
            current_owned.as_deref().unwrap()
        };

        let level_bytes = format.level_byte_len(lw, lh);
        let dst = &mut output[offset..offset + level_bytes];
        match format {
            DdsFormat::Bgra => encode_bgra_level(level_rgba, lw, lh, dst),
            DdsFormat::Dxt1 => {
                encode_blocks_parallel(
                    level_rgba,
                    lw,
                    lh,
                    format.block_bytes(),
                    dst,
                    encode_dxt1_block,
                );
            }
            DdsFormat::Dxt5 => {
                encode_blocks_parallel(
                    level_rgba,
                    lw,
                    lh,
                    format.block_bytes(),
                    dst,
                    encode_dxt5_block,
                );
            }
            DdsFormat::Bc7 => {
                encode_blocks_parallel(
                    level_rgba,
                    lw,
                    lh,
                    format.block_bytes(),
                    dst,
                    encode_bc7_mode6_block,
                );
            }
        }
        offset += level_bytes;
    }

    Ok(output)
}

pub fn encode_dds_frame(body: &[u8]) -> Result<Vec<u8>, String> {
    let header_len = body
        .get(..4)
        .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
        .ok_or_else(|| "DDS encode request is empty.".to_string())?;
    if header_len == 0 || header_len > MAX_HEADER_JSON_BYTES {
        return Err("DDS encode request header length is invalid.".to_string());
    }
    let header_end = 4usize
        .checked_add(header_len)
        .filter(|&end| end <= body.len())
        .ok_or_else(|| "DDS encode request header is truncated.".to_string())?;
    let header: EncodeHeader = serde_json::from_slice(&body[4..header_end])
        .map_err(|e| format!("Invalid DDS encode request header JSON: {e}"))?;
    let format = DdsFormat::parse(&header.format)?;
    encode_rgba_to_dds(
        format,
        header.width,
        header.height,
        header.mip_count,
        &body[header_end..],
    )
}

#[tauri::command]
pub async fn encode_dds(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err("DDS encode request must be sent as raw bytes.".to_string());
    };
    let body = body.clone();
    tauri::async_runtime::spawn_blocking(move || encode_dds_frame(&body))
        .await
        .map_err(|e| format!("Failed to join DDS encode task: {e}"))?
        .map(tauri::ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::livery_write::dds_info;

    fn read_bits(block: &[u8], pos: usize, count: usize) -> u32 {
        if count == 0 {
            return 0;
        }
        let byte = pos >> 3;
        let shift = pos & 7;
        let mut word = u32::from(block[byte]);
        if shift + count > 8 {
            word |= u32::from(block[byte + 1]) << 8;
        }
        (word >> shift) & ((1u32 << count) - 1)
    }

    fn decode_bc7_mode6_block(block: &[u8]) -> [u8; 64] {
        let mut mode = 0usize;
        while mode < 8 && ((block[0] >> mode) & 1) == 0 {
            mode += 1;
        }
        assert_eq!(mode, 6, "expected BC7 mode 6");

        let mut bp = 7usize;
        let mut ep = [[0u32; 4]; 2];
        for c in 0..4 {
            for ep_item in &mut ep {
                ep_item[c] = read_bits(block, bp, 7);
                bp += 7;
            }
        }
        let p0 = read_bits(block, bp, 1);
        bp += 1;
        let p1 = read_bits(block, bp, 1);
        bp += 1;
        let pbits = [p0, p1];
        for (ep_item, &pbit) in ep.iter_mut().zip(pbits.iter()) {
            for ch in ep_item.iter_mut() {
                *ch = (*ch << 1) | pbit;
            }
        }

        let mut idx = [0usize; 16];
        for (i, slot) in idx.iter_mut().enumerate() {
            let bits = if i == 0 { 3 } else { 4 };
            *slot = read_bits(block, bp, bits) as usize;
            bp += bits;
        }
        assert_eq!(bp, 128);

        let mut out = [0u8; 64];
        for i in 0..16 {
            let w = BC7_W4[idx[i]];
            let iw = 64 - w;
            for c in 0..4 {
                out[i * 4 + c] = ((ep[0][c] * iw + ep[1][c] * w + 32) >> 6) as u8;
            }
        }
        out
    }

    fn decode_dxt1_block(block: &[u8]) -> [u8; 64] {
        let c0 = u16::from_le_bytes([block[0], block[1]]);
        let c1 = u16::from_le_bytes([block[2], block[3]]);
        let idx = u32::from_le_bytes([block[4], block[5], block[6], block[7]]);
        let p0 = from_rgb565(c0);
        let p1 = from_rgb565(c1);
        let mut pal = [[0u8; 4]; 4];
        pal[0] = [p0[0] as u8, p0[1] as u8, p0[2] as u8, 255];
        pal[1] = [p1[0] as u8, p1[1] as u8, p1[2] as u8, 255];
        if c0 > c1 {
            pal[2] = [
                ((2 * p0[0] + p1[0]) / 3) as u8,
                ((2 * p0[1] + p1[1]) / 3) as u8,
                ((2 * p0[2] + p1[2]) / 3) as u8,
                255,
            ];
            pal[3] = [
                ((p0[0] + 2 * p1[0]) / 3) as u8,
                ((p0[1] + 2 * p1[1]) / 3) as u8,
                ((p0[2] + 2 * p1[2]) / 3) as u8,
                255,
            ];
        } else {
            pal[2] = [
                ((p0[0] + p1[0]) / 2) as u8,
                ((p0[1] + p1[1]) / 2) as u8,
                ((p0[2] + p1[2]) / 2) as u8,
                255,
            ];
            pal[3] = [0, 0, 0, 0];
        }
        let mut out = [0u8; 64];
        for i in 0..16 {
            let p = pal[((idx >> (i * 2)) & 3) as usize];
            out[i * 4..i * 4 + 4].copy_from_slice(&p);
        }
        out
    }

    fn decode_dxt5_block(block: &[u8]) -> [u8; 64] {
        let a0 = i32::from(block[0]);
        let a1 = i32::from(block[1]);
        let ab_lo = u32::from(block[2]) | (u32::from(block[3]) << 8) | (u32::from(block[4]) << 16);
        let ab_hi = u32::from(block[5]) | (u32::from(block[6]) << 8) | (u32::from(block[7]) << 16);
        let mut ap = [0u8; 8];
        ap[0] = a0 as u8;
        ap[1] = a1 as u8;
        if a0 > a1 {
            for i in 1..7 {
                ap[i + 1] = (((7 - i as i32) * a0 + (i as i32) * a1) / 7) as u8;
            }
        } else {
            for i in 1..5 {
                ap[i + 1] = (((5 - i as i32) * a0 + (i as i32) * a1) / 5) as u8;
            }
            ap[6] = 0;
            ap[7] = 255;
        }
        let mut out = decode_dxt1_block(&block[8..16]);
        for i in 0..16 {
            let ab = if i < 8 { ab_lo } else { ab_hi };
            let shift = if i < 8 { i * 3 } else { (i - 8) * 3 };
            out[i * 4 + 3] = ap[((ab >> shift) & 7) as usize];
        }
        out
    }

    fn build_request_frame(header: &str, rgba: &[u8]) -> Vec<u8> {
        let mut buf = (header.len() as u32).to_le_bytes().to_vec();
        buf.extend_from_slice(header.as_bytes());
        buf.extend_from_slice(rgba);
        buf
    }

    #[test]
    fn bc7_mode6_encodes_solid_gradient_and_alpha_blended_blocks_accurately() {
        for color in [
            [0u8, 0, 0, 255],
            [255, 255, 255, 255],
            [123, 44, 201, 255],
            [64, 128, 192, 128],
            [0, 255, 17, 130],
        ] {
            let mut src = [0u8; 64];
            for px in src.as_chunks_mut::<4>().0 {
                px.copy_from_slice(&color);
            }
            let mut encoded = [0u8; 16];
            encode_bc7_mode6_block(&src, &mut encoded);
            let decoded = decode_bc7_mode6_block(&encoded);
            for i in 0..64 {
                let diff = (i32::from(src[i]) - i32::from(decoded[i])).abs();
                assert!(diff <= 1, "solid color {color:?} channel {i}: diff {diff}");
            }
        }

        let mut full_axis_ramp = [0u8; 64];
        for py in 0..4 {
            for px in 0..4 {
                let i = py * 4 + px;
                full_axis_ramp[i * 4] = (px * 85) as u8;
                full_axis_ramp[i * 4 + 1] = (255 - px * 85) as u8;
                full_axis_ramp[i * 4 + 2] = (30 + px * 60) as u8;
                full_axis_ramp[i * 4 + 3] = 255;
            }
        }
        let mut enc_axis = [0u8; 16];
        encode_bc7_mode6_block(&full_axis_ramp, &mut enc_axis);
        let dec_axis = decode_bc7_mode6_block(&enc_axis);
        let max_axis_err = full_axis_ramp
            .iter()
            .zip(dec_axis.iter())
            .map(|(&a, &b)| (i32::from(a) - i32::from(b)).abs())
            .max()
            .unwrap();
        assert!(
            max_axis_err < 2,
            "full-range 4-step RGB ramp max channel error was {max_axis_err}"
        );

        let mut rgb_ramp = [0u8; 64];
        for i in 0..16 {
            rgb_ramp[i * 4] = (20 + i * 8) as u8;
            rgb_ramp[i * 4 + 1] = (210 - i * 8) as u8;
            rgb_ramp[i * 4 + 2] = (40 + i * 6) as u8;
            rgb_ramp[i * 4 + 3] = 255;
        }
        let mut enc_rgb = [0u8; 16];
        encode_bc7_mode6_block(&rgb_ramp, &mut enc_rgb);
        let dec_rgb = decode_bc7_mode6_block(&enc_rgb);
        let max_rgb_err = rgb_ramp
            .iter()
            .zip(dec_rgb.iter())
            .map(|(&a, &b)| (i32::from(a) - i32::from(b)).abs())
            .max()
            .unwrap();
        assert!(
            max_rgb_err < 2,
            "16-step RGB ramp max channel error was {max_rgb_err}"
        );

        let mut alpha_ramp = [0u8; 64];
        for i in 0..16 {
            alpha_ramp[i * 4] = (200 - i * 8) as u8;
            alpha_ramp[i * 4 + 1] = (45 + i * 8) as u8;
            alpha_ramp[i * 4 + 2] = (90 + i * 6) as u8;
            alpha_ramp[i * 4 + 3] = (40 + i * 8) as u8;
        }
        let mut enc_alpha = [0u8; 16];
        encode_bc7_mode6_block(&alpha_ramp, &mut enc_alpha);
        let dec_alpha = decode_bc7_mode6_block(&enc_alpha);
        let max_alpha_err = alpha_ramp
            .iter()
            .zip(dec_alpha.iter())
            .map(|(&a, &b)| (i32::from(a) - i32::from(b)).abs())
            .max()
            .unwrap();
        assert!(
            max_alpha_err < 2,
            "RGBA alpha-blended ramp max channel error was {max_alpha_err}"
        );

        let mut opposing_full_ramp = [0u8; 64];
        for i in 0..16 {
            opposing_full_ramp[i * 4] = (i * 17) as u8;
            opposing_full_ramp[i * 4 + 1] = (255 - i * 17) as u8;
            opposing_full_ramp[i * 4 + 2] = (32 + i * 12) as u8;
            opposing_full_ramp[i * 4 + 3] = 255;
        }
        let mut enc_full = [0u8; 16];
        encode_bc7_mode6_block(&opposing_full_ramp, &mut enc_full);
        let dec_full = decode_bc7_mode6_block(&enc_full);
        let max_full_err = opposing_full_ramp
            .iter()
            .zip(dec_full.iter())
            .map(|(&a, &b)| (i32::from(a) - i32::from(b)).abs())
            .max()
            .unwrap();
        assert!(
            max_full_err <= 3,
            "opposing full-range 0..255 ramp max channel error was {max_full_err}"
        );
    }

    #[test]
    fn dxt1_and_dxt5_and_bgra_headers_and_pixels_round_trip() {
        let mut opaque = [0u8; 64];
        for i in 0..16 {
            opaque[i * 4] = (i * 16) as u8;
            opaque[i * 4 + 1] = 128;
            opaque[i * 4 + 2] = (255 - i * 16) as u8;
            opaque[i * 4 + 3] = 255;
        }

        let dds_dxt1 = encode_rgba_to_dds(DdsFormat::Dxt1, 4, 4, 1, &opaque).unwrap();
        assert_eq!(dds_dxt1.len(), 128 + 8);
        let info1 = dds_info(&dds_dxt1).unwrap();
        assert_eq!(
            (
                info1.width,
                info1.height,
                info1.levels,
                info1.format.as_str()
            ),
            (4, 4, 1, "DXT1")
        );
        let c0 = u16::from_le_bytes([dds_dxt1[128], dds_dxt1[129]]);
        let c1 = u16::from_le_bytes([dds_dxt1[130], dds_dxt1[131]]);
        assert!(c0 > c1);
        let dec1 = decode_dxt1_block(&dds_dxt1[128..136]);
        for i in 0..16 {
            assert_eq!(dec1[i * 4 + 3], 255);
        }

        let mut punchthrough = opaque;
        punchthrough[3] = 0;
        punchthrough[15] = 64;
        let dds_dxt1_alpha = encode_rgba_to_dds(DdsFormat::Dxt1, 4, 4, 1, &punchthrough).unwrap();
        let ac0 = u16::from_le_bytes([dds_dxt1_alpha[128], dds_dxt1_alpha[129]]);
        let ac1 = u16::from_le_bytes([dds_dxt1_alpha[130], dds_dxt1_alpha[131]]);
        assert!(ac0 <= ac1);
        let dec1a = decode_dxt1_block(&dds_dxt1_alpha[128..136]);
        assert_eq!(dec1a[3], 0);
        assert_eq!(dec1a[15], 0);
        assert_eq!(dec1a[7], 255);

        let mut dxt5_src = opaque;
        for i in 0..16 {
            dxt5_src[i * 4 + 3] = (i * 17) as u8;
        }
        let dds_dxt5 = encode_rgba_to_dds(DdsFormat::Dxt5, 4, 4, 1, &dxt5_src).unwrap();
        assert_eq!(dds_dxt5.len(), 128 + 16);
        let info5 = dds_info(&dds_dxt5).unwrap();
        assert_eq!(
            (
                info5.width,
                info5.height,
                info5.levels,
                info5.format.as_str()
            ),
            (4, 4, 1, "DXT5")
        );
        let dec5 = decode_dxt5_block(&dds_dxt5[128..144]);
        for i in 0..16 {
            let alpha_err = (i32::from(dxt5_src[i * 4 + 3]) - i32::from(dec5[i * 4 + 3])).abs();
            assert!(alpha_err <= 22, "DXT5 alpha err {alpha_err}");
        }

        let dds_bgra = encode_rgba_to_dds(DdsFormat::Bgra, 4, 4, 1, &dxt5_src).unwrap();
        assert_eq!(dds_bgra.len(), 128 + 64);
        let info_bgra = dds_info(&dds_bgra).unwrap();
        assert_eq!(
            (
                info_bgra.width,
                info_bgra.height,
                info_bgra.levels,
                info_bgra.format.as_str()
            ),
            (4, 4, 1, "BGRA")
        );
        for i in 0..16 {
            assert_eq!(dds_bgra[128 + i * 4], dxt5_src[i * 4 + 2]);
            assert_eq!(dds_bgra[128 + i * 4 + 1], dxt5_src[i * 4 + 1]);
            assert_eq!(dds_bgra[128 + i * 4 + 2], dxt5_src[i * 4]);
            assert_eq!(dds_bgra[128 + i * 4 + 3], dxt5_src[i * 4 + 3]);
        }
    }

    #[test]
    fn bc7_dx10_header_mip_chain_and_parallel_encoding_match_contract() {
        assert_eq!(
            mip_level_sizes(64, 32, 0),
            vec![(64, 32), (32, 16), (16, 8), (8, 4)]
        );
        assert_eq!(
            mip_level_sizes(8, 8, 99),
            vec![(8, 8), (4, 4), (2, 2), (1, 1)]
        );
        assert_eq!(mip_level_sizes(2, 2, 0), vec![(2, 2)]);

        let w = 128u32;
        let h = 128u32;
        let mut rgba = vec![0u8; (w * h * 4) as usize];
        for y in 0..h {
            for x in 0..w {
                let i = ((y * w + x) * 4) as usize;
                rgba[i] = (x * 2) as u8;
                rgba[i + 1] = (y * 2) as u8;
                rgba[i + 2] = 180;
                rgba[i + 3] = 255;
            }
        }
        let frame = build_request_frame(
            r#"{"format":"BC7","width":128,"height":128,"mipCount":0}"#,
            &rgba,
        );
        let dds = encode_dds_frame(&frame).unwrap();
        let info = dds_info(&dds).unwrap();
        assert_eq!(
            (info.width, info.height, info.levels, info.format.as_str()),
            (128, 128, 6, "BC7")
        );
        assert_eq!(&dds[84..88], b"DX10");
        assert_eq!(u32::from_le_bytes(dds[128..132].try_into().unwrap()), 98);
        assert_eq!(u32::from_le_bytes(dds[132..136].try_into().unwrap()), 3);
        assert_eq!(u32::from_le_bytes(dds[136..140].try_into().unwrap()), 0);
        assert_eq!(u32::from_le_bytes(dds[140..144].try_into().unwrap()), 1);
        assert_eq!(u32::from_le_bytes(dds[144..148].try_into().unwrap()), 0);

        let expected_payload: usize = mip_level_sizes(128, 128, 0)
            .iter()
            .map(|&(mw, mh)| DdsFormat::Bc7.level_byte_len(mw, mh))
            .sum();
        assert_eq!(dds.len(), 148 + expected_payload);
    }

    #[test]
    fn premultiplied_mip_downsampling_avoids_transparent_color_bleed() {
        let mut src = vec![0u8; 4 * 4 * 4];
        for i in 0..16 {
            src[i * 4] = 0;
            src[i * 4 + 1] = 255;
            src[i * 4 + 2] = 0;
            src[i * 4 + 3] = 0;
        }
        src[0] = 200;
        src[1] = 10;
        src[2] = 20;
        src[3] = 255;
        let down = downsample_rgba_2x2(&src, 4, 4, 2, 2);
        assert_eq!(&down[0..4], &[200, 10, 20, 64]);
        assert_eq!(&down[4..8], &[0, 0, 0, 0]);
    }

    #[test]
    fn framing_rejects_malformed_requests_and_mismatched_buffers() {
        assert!(encode_dds_frame(&[]).is_err());
        assert!(encode_dds_frame(&[10, 0, 0, 0, b'{']).is_err());
        assert!(encode_dds_frame(&build_request_frame("{bad", &[])).is_err());
        assert!(encode_dds_frame(&build_request_frame(
            r#"{"format":"BC9","width":4,"height":4,"mipCount":1}"#,
            &[0u8; 64]
        ))
        .is_err());
        assert!(encode_dds_frame(&build_request_frame(
            r#"{"format":"BC7","width":0,"height":4,"mipCount":1}"#,
            &[]
        ))
        .is_err());
        assert!(encode_dds_frame(&build_request_frame(
            r#"{"format":"BC7","width":16385,"height":4,"mipCount":1}"#,
            &[]
        ))
        .is_err());
        assert!(encode_dds_frame(&build_request_frame(
            r#"{"format":"BC7","width":4,"height":4,"mipCount":1}"#,
            &[0u8; 60]
        ))
        .is_err());
    }
}
