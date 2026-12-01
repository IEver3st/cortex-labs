/**
 * Tolerant binary scanner and Action Descriptor reader for Photoshop Layer
 * Styles (`lmfx` / `lfx2`) and Fill Layers (`PtFl` / `GdFl` / `SoCo` / `vscg`).
 *
 * `ag-psd` wraps every Additional Layer Info handler in a silent `try/catch`
 * and parses an entire `lfx2`/`lmfx` block all-or-nothing. A single strict
 * throw (such as `Ckmt` stored as Percent, a `Clry.FrgC` gradient stop with no
 * `Clr `, a `Stripes` gradient interpolation enum, a Pantone/Book color, a
 * missing contour `Crv `, or `lfx2` overwriting `lmfx`) drops EVERY layer
 * style on that layer with zero warning. `ag-psd` also drops `Scl ` and `Angl`
 * from `PtFl` pattern fill layers and pattern strokes.
 *
 * Reading those descriptors directly from the PSD/PSB bytes with per-key
 * isolation guarantees that an exotic property on one style never wipes out
 * Pattern Overlay, Stroke, Drop Shadow, or Pattern Fill on the same layer, and
 * emits explicit warnings whenever anything is approximated or unreadable.
 */

import { inspectPsdHeader } from "./psd-patterns.js";

const MAX_LAYERS = 16384;
const MAX_DESC_DEPTH = 64;
const MAX_DESC_ITEMS = 65536;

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

const UNITS_MAP = {
  "#Ang": "Angle",
  "#Rsl": "Density",
  "#Rlt": "Distance",
  "#Nne": "None",
  "#Prc": "Percent",
  "#Pxl": "Pixels",
  "#Mlm": "Millimeters",
  "#Pnt": "Points",
  RrPi: "Picas",
  RrIn: "Inches",
  RrCm: "Centimeters",
};

const BLEND_MODE_MAP = {
  Nrml: "normal",
  Dslv: "dissolve",
  Drkn: "darken",
  Mltp: "multiply",
  CBrn: "color burn",
  linearBurn: "linear burn",
  darkerColor: "darker color",
  Lghn: "lighten",
  Scrn: "screen",
  CDdg: "color dodge",
  linearDodge: "linear dodge",
  lighterColor: "lighter color",
  Ovrl: "overlay",
  SftL: "soft light",
  HrdL: "hard light",
  vividLight: "vivid light",
  linearLight: "linear light",
  pinLight: "pin light",
  hardMix: "hard mix",
  Dfrn: "difference",
  Xclu: "exclusion",
  blendSubtraction: "subtract",
  Sbtr: "subtract",
  blendDivide: "divide",
  "H   ": "hue",
  Strt: "saturation",
  "Clr ": "color",
  Lmns: "luminosity",
};

const STROKE_POSITION_MAP = {
  OutF: "outside",
  CtrF: "center",
  InsF: "inside",
};

const STROKE_FILL_MAP = {
  SClr: "color",
  GrFl: "gradient",
  Ptrn: "pattern",
};

const GRADIENT_TYPE_MAP = {
  "Lnr ": "linear",
  "Rdl ": "radial",
  Angl: "angle",
  Rflc: "reflected",
  Dmnd: "diamond",
};

const BEVEL_STYLE_MAP = {
  InrB: "inner bevel",
  OtrB: "outer bevel",
  Embs: "emboss",
  PlEb: "pillow emboss",
  strokeEmboss: "stroke emboss",
};

const BEVEL_TECHNIQUE_MAP = {
  SfBL: "smooth",
  PrBL: "chisel hard",
  Slmt: "chisel soft",
};

const BEVEL_DIRECTION_MAP = {
  "In  ": "up",
  "Out ": "down",
};

const GLOW_TECHNIQUE_MAP = {
  SfBL: "softer",
  PrBL: "precise",
};

const INNER_GLOW_SOURCE_MAP = {
  SrcE: "edge",
  SrcC: "center",
};

const NOISE_COLOR_SPACE_MAP = {
  RGBC: "rgb",
  HSBl: "hsb",
  LbCl: "lab",
  HSLC: "hsl",
};

const REALIGN_OFFSETS = [0, 1, -1, 2, -2, 3, -3, 4, -4];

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
  return sizeBytes === 8 ? readU64Safe(view, offset) : view.getUint32(offset, false);
}

function decodeUtf16Be(bytes, start, charCount) {
  let out = "";
  for (let i = 0; i < charCount; i += 1) {
    const code = (bytes[start + i * 2] << 8) | bytes[start + i * 2 + 1];
    if (code === 0 && i === charCount - 1) break;
    if (code !== 0) out += String.fromCharCode(code);
  }
  return out;
}

function decodeAscii(bytes, start, len) {
  let out = "";
  for (let i = 0; i < len; i += 1) {
    out += String.fromCharCode(bytes[start + i]);
  }
  return out;
}

/* ─── Bounds-Checked Photoshop Action Descriptor Reader ─── */

function ensureBytes(cur, count) {
  if (count < 0 || cur.off + count > cur.end) {
    throw new Error("Truncated Photoshop descriptor");
  }
}

function readU8(cur) {
  ensureBytes(cur, 1);
  const v = cur.bytes[cur.off];
  cur.off += 1;
  return v;
}

function readI32(cur) {
  ensureBytes(cur, 4);
  const v = cur.view.getInt32(cur.off, false);
  cur.off += 4;
  return v;
}

function readU32(cur) {
  ensureBytes(cur, 4);
  const v = cur.view.getUint32(cur.off, false);
  cur.off += 4;
  return v;
}

function readF32(cur) {
  ensureBytes(cur, 4);
  const v = cur.view.getFloat32(cur.off, false);
  cur.off += 4;
  return v;
}

function readF64(cur) {
  ensureBytes(cur, 8);
  const v = cur.view.getFloat64(cur.off, false);
  cur.off += 8;
  return v;
}

function readTag(cur) {
  ensureBytes(cur, 4);
  const s = readSig(cur.bytes, cur.off);
  cur.off += 4;
  return s;
}

function readUnicodeStr(cur) {
  const chars = readU32(cur);
  if (chars > 1_000_000) throw new Error("Oversized descriptor string");
  ensureBytes(cur, chars * 2);
  const text = decodeUtf16Be(cur.bytes, cur.off, chars);
  cur.off += chars * 2;
  return text;
}

function readClassId(cur) {
  const len = readI32(cur);
  const byteLen = len === 0 ? 4 : len;
  if (byteLen < 0 || byteLen > 65536) throw new Error("Invalid descriptor key length");
  ensureBytes(cur, byteLen);
  const text = decodeAscii(cur.bytes, cur.off, byteLen);
  cur.off += byteLen;
  return text;
}

function readClassStruct(cur) {
  const name = readUnicodeStr(cur);
  const classID = readClassId(cur);
  return { name, classID };
}

function readReferenceStruct(cur) {
  const count = readU32(cur);
  if (count > MAX_DESC_ITEMS) throw new Error("Oversized descriptor reference");
  const items = [];
  for (let i = 0; i < count; i += 1) {
    const refType = readTag(cur);
    switch (refType) {
      case "prop":
        readClassStruct(cur);
        items.push(readClassId(cur));
        break;
      case "Clss":
        items.push(readClassStruct(cur));
        break;
      case "Enmr": {
        readClassStruct(cur);
        const typeId = readClassId(cur);
        const val = readClassId(cur);
        items.push(`${typeId}.${val}`);
        break;
      }
      case "rele":
        readClassStruct(cur);
        items.push(readU32(cur));
        break;
      case "Idnt":
      case "indx":
        items.push(readI32(cur));
        break;
      case "name":
        readClassStruct(cur);
        items.push(readUnicodeStr(cur));
        break;
      default:
        throw new Error(`Unsupported descriptor reference type: ${refType}`);
    }
  }
  return items;
}

function readDescriptorStruct(cur) {
  if (cur.depth >= MAX_DESC_DEPTH) throw new Error("Descriptor nesting depth exceeded");
  cur.depth += 1;
  try {
    const cls = readClassStruct(cur);
    const count = readU32(cur);
    if (count > MAX_DESC_ITEMS) throw new Error("Oversized descriptor object");
    const obj = { _name: cls.name, _classID: cls.classID };
    for (let i = 0; i < count; i += 1) {
      const key = readClassId(cur);
      const osType = readTag(cur);
      obj[key] = readOsValue(cur, osType);
    }
    return obj;
  } finally {
    cur.depth -= 1;
  }
}

function readOsValue(cur, osType) {
  switch (osType) {
    case "Objc":
    case "GlbO":
      return readDescriptorStruct(cur);
    case "VlLs": {
      if (cur.depth >= MAX_DESC_DEPTH) throw new Error("Descriptor list nesting depth exceeded");
      cur.depth += 1;
      try {
        const count = readU32(cur);
        if (count > MAX_DESC_ITEMS) throw new Error("Oversized descriptor list");
        const list = [];
        for (let i = 0; i < count; i += 1) {
          const itemType = readTag(cur);
          list.push(readOsValue(cur, itemType));
        }
        return list;
      } finally {
        cur.depth -= 1;
      }
    }
    case "doub":
      return readF64(cur);
    case "UntF": {
      const rawUnit = readTag(cur);
      const value = readF64(cur);
      return { units: UNITS_MAP[rawUnit] || rawUnit, value };
    }
    case "UnFl": {
      const rawUnit = readTag(cur);
      const value = readF32(cur);
      return { units: UNITS_MAP[rawUnit] || rawUnit, value };
    }
    case "TEXT":
      return readUnicodeStr(cur);
    case "enum": {
      const enumType = readClassId(cur);
      const value = readClassId(cur);
      return `${enumType}.${value}`;
    }
    case "long":
      return readI32(cur);
    case "comp": {
      const high = readU32(cur);
      const low = readU32(cur);
      return { high, low };
    }
    case "bool":
      return readU8(cur) !== 0;
    case "type":
    case "GlbC":
      return readClassStruct(cur);
    case "alis":
    case "tdta": {
      const len = readU32(cur);
      ensureBytes(cur, len);
      const slice = cur.bytes.subarray(cur.off, cur.off + len);
      cur.off += len;
      return slice;
    }
    case "obj ":
      return readReferenceStruct(cur);
    case "Pth ": {
      const len = readU32(cur);
      ensureBytes(cur, len);
      const slice = cur.bytes.subarray(cur.off, cur.off + len);
      cur.off += len;
      return slice;
    }
    case "ObAr": {
      readI32(cur); // version (16)
      readUnicodeStr(cur);
      readClassId(cur);
      const count = readU32(cur);
      if (count > MAX_DESC_ITEMS) throw new Error("Oversized ObAr descriptor");
      const items = [];
      for (let i = 0; i < count; i += 1) {
        const key = readClassId(cur);
        const typeTag = readTag(cur);
        if (typeTag === "UnFl" || typeTag === "UntF") {
          readTag(cur); // unit tag
        }
        const valCount = readU32(cur);
        if (valCount > MAX_DESC_ITEMS) throw new Error("Oversized ObAr values");
        const values = [];
        for (let j = 0; j < valCount; j += 1) {
          values.push(readF64(cur));
        }
        items.push({ type: key, values });
      }
      return items;
    }
    default:
      throw new Error(`Unsupported descriptor OSType: ${osType}`);
  }
}

export function readVersionAndDescriptorSlice(bytes, view, start, end) {
  const cur = { bytes, view, off: start, end, depth: 0 };
  const descVersion = readU32(cur);
  if (descVersion !== 16) {
    throw new Error(`Unsupported descriptor version: ${descVersion}`);
  }
  return readDescriptorStruct(cur);
}

function readEffectsBlockDescriptor(bytes, view, start, end) {
  const cur = { bytes, view, off: start, end, depth: 0 };
  const fxVersion = readU32(cur);
  if (fxVersion !== 0) {
    throw new Error(`Unsupported layer effects version: ${fxVersion}`);
  }
  const descVersion = readU32(cur);
  if (descVersion !== 16) {
    throw new Error(`Unsupported layer effects descriptor version: ${descVersion}`);
  }
  return readDescriptorStruct(cur);
}

/* ─── Tolerant Value Converters ─── */

function decodeEnumTolerant(map, val, fallback) {
  if (typeof val !== "string" || !val) return fallback;
  const dot = val.indexOf(".");
  const code = dot >= 0 ? val.slice(dot + 1) : val;
  return map[code] ?? map[val] ?? fallback;
}

function parsePercentTolerant(val, fallback = 1) {
  if (val == null) return fallback;
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return fallback;
    return val > 1 ? val / 100 : val;
  }
  if (typeof val === "object" && Number.isFinite(val.value)) {
    if (val.units === "Percent" || val.units === "#Prc") return val.value / 100;
    if (val.units === "Angle" || val.units === "#Ang") return val.value / 360;
    return val.value > 1 ? val.value / 100 : val.value;
  }
  return fallback;
}

function parseAngleTolerant(val, fallback = 0) {
  if (val == null) return fallback;
  if (typeof val === "number") return Number.isFinite(val) ? val : fallback;
  if (typeof val === "object" && Number.isFinite(val.value)) return val.value;
  return fallback;
}

function parseUnitsTolerant(val, fallbackValue = 0, fallbackUnits = "Pixels") {
  if (val == null) return { value: fallbackValue, units: fallbackUnits };
  if (typeof val === "number") {
    return { value: Number.isFinite(val) ? val : fallbackValue, units: fallbackUnits };
  }
  if (typeof val === "object" && Number.isFinite(val.value)) {
    return { value: val.value, units: val.units || fallbackUnits };
  }
  return { value: fallbackValue, units: fallbackUnits };
}

function parseColorTolerant(raw, warn) {
  if (!raw || typeof raw !== "object") {
    return { r: 0, g: 0, b: 0 };
  }
  if ("Rd  " in raw && Number.isFinite(raw["Rd  "])) {
    return {
      r: Number(raw["Rd  "]) || 0,
      g: Number(raw["Grn "]) || 0,
      b: Number(raw["Bl  "]) || 0,
    };
  }
  if ("redFloat" in raw && Number.isFinite(raw.redFloat)) {
    return {
      fr: Number(raw.redFloat) || 0,
      fg: Number(raw.greenFloat) || 0,
      fb: Number(raw.blueFloat) || 0,
    };
  }
  if ("Lmnc" in raw && Number.isFinite(raw.Lmnc)) {
    return {
      l: Number(raw.Lmnc) || 0,
      a: Number(raw["A   "]) || 0,
      b: Number(raw["B   "]) || 0,
    };
  }
  if ("H   " in raw) {
    return {
      h: parsePercentTolerant(raw["H   "], 0),
      s: Number(raw.Strt) || 0,
      b: Number(raw.Brgh) || 0,
    };
  }
  if ("Cyn " in raw && Number.isFinite(raw["Cyn "])) {
    return {
      c: Number(raw["Cyn "]) || 0,
      m: Number(raw.Mgnt) || 0,
      y: Number(raw["Ylw "]) || 0,
      k: Number(raw.Blck) || 0,
    };
  }
  if ("Gry " in raw && Number.isFinite(raw["Gry "])) {
    return { k: Number(raw["Gry "]) || 0 };
  }
  // Book / Pantone / Spot color without embedded numeric fallback channels.
  const label = raw["Nm  "] || raw["Bk  "] || raw._classID || "custom";
  warn?.(`Unsupported book/spot color "${String(label).trim()}" approximated`);
  return { r: 128, g: 128, b: 128 };
}

function parseGradientTolerant(grad, warn) {
  if (!grad || typeof grad !== "object") return null;
  const form = typeof grad.GrdF === "string" ? grad.GrdF : "GrdF.CstS";
  if (form.endsWith("ClNs")) {
    return {
      type: "noise",
      name: grad["Nm  "] || "",
      roughness: Number.isFinite(grad.Smth) ? grad.Smth / 4096 : 0.5,
      colorModel: decodeEnumTolerant(NOISE_COLOR_SPACE_MAP, grad.ClrS, "rgb"),
      randomSeed: Number(grad.RndS) || 0,
      restrictColors: Boolean(grad.VctC),
      addTransparency: Boolean(grad.ShTr),
      min: Array.isArray(grad["Mnm "]) ? grad["Mnm "].map((x) => (Number(x) || 0) / 100) : [0, 0, 0, 0],
      max: Array.isArray(grad["Mxm "]) ? grad["Mxm "].map((x) => (Number(x) || 0) / 100) : [1, 1, 1, 1],
    };
  }

  const smoothnessRaw = Number.isFinite(grad.Intr) && grad.Intr > 0 ? grad.Intr : 4096;
  const rawClrs = Array.isArray(grad.Clrs) ? grad.Clrs : [];
  const colorStops = rawClrs.map((stop) => {
    let color;
    if (stop && stop["Clr "] && typeof stop["Clr "] === "object") {
      color = parseColorTolerant(stop["Clr "], warn);
    } else if (typeof stop?.Type === "string" && stop.Type.endsWith("BckC")) {
      color = { r: 255, g: 255, b: 255 };
    } else {
      // Clry.FrgC (Foreground color stop) or missing Clr: default to Photoshop black foreground.
      color = { r: 0, g: 0, b: 0 };
    }
    return {
      color,
      // Photoshop gradient stop Lctn always spans 0..4096 regardless of Intr smoothness.
      location: Number.isFinite(stop?.Lctn) ? stop.Lctn / 4096 : 0,
      midpoint: Number.isFinite(stop?.Mdpn) ? stop.Mdpn / 100 : 0.5,
    };
  });

  const rawTrns = Array.isArray(grad.Trns) ? grad.Trns : [];
  const opacityStops = rawTrns.length > 0
    ? rawTrns.map((stop) => ({
      opacity: parsePercentTolerant(stop?.Opct, 1),
      location: Number.isFinite(stop?.Lctn) ? stop.Lctn / 4096 : 0,
      midpoint: Number.isFinite(stop?.Mdpn) ? stop.Mdpn / 100 : 0.5,
    }))
    : [
      { opacity: 1, location: 0, midpoint: 0.5 },
      { opacity: 1, location: 1, midpoint: 0.5 },
    ];

  return {
    type: "solid",
    name: grad["Nm  "] || "",
    smoothness: smoothnessRaw / 4096,
    colorStops,
    opacityStops,
  };
}

function parsePatternRefTolerant(descriptor) {
  const ptrn = descriptor?.Ptrn;
  if (!ptrn || typeof ptrn !== "object") return null;
  const out = {
    name: typeof ptrn["Nm  "] === "string" ? ptrn["Nm  "] : "",
    id: typeof ptrn.Idnt === "string" ? ptrn.Idnt : "",
  };
  if (descriptor.Lnkd !== undefined) out.linked = Boolean(descriptor.Lnkd);
  if (descriptor.Algn !== undefined) out.align = Boolean(descriptor.Algn);
  if (descriptor["Scl "] !== undefined) out.scale = parsePercentTolerant(descriptor["Scl "], 1);
  if (descriptor.Angl !== undefined) out.angle = parseAngleTolerant(descriptor.Angl, 0);
  if (descriptor.phase && typeof descriptor.phase === "object") {
    out.phase = {
      x: Number(descriptor.phase.Hrzn) || 0,
      y: Number(descriptor.phase.Vrtc) || 0,
    };
  }
  return out;
}

function parseGradientFillFields(descriptor, warn) {
  const grad = parseGradientTolerant(descriptor.Grad, warn);
  if (!grad) return null;
  grad.style = decodeEnumTolerant(GRADIENT_TYPE_MAP, descriptor.Type, "linear");
  if (descriptor.Dthr !== undefined) grad.dither = Boolean(descriptor.Dthr);
  if (descriptor.Rvrs !== undefined) grad.reverse = Boolean(descriptor.Rvrs);
  if (descriptor.Angl !== undefined) grad.angle = parseAngleTolerant(descriptor.Angl, 90);
  if (descriptor["Scl "] !== undefined) grad.scale = parsePercentTolerant(descriptor["Scl "], 1);
  if (descriptor.Algn !== undefined) grad.align = Boolean(descriptor.Algn);
  if (descriptor.Ofst && typeof descriptor.Ofst === "object") {
    grad.offset = {
      x: parsePercentTolerant(descriptor.Ofst.Hrzn, 0),
      y: parsePercentTolerant(descriptor.Ofst.Vrtc, 0),
    };
  }
  return grad;
}

function parseEffectObjectTolerant(obj, warn) {
  if (!obj || typeof obj !== "object") return null;
  const result = {};
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    try {
      switch (key) {
        case "enab":
          result.enabled = Boolean(val);
          break;
        case "uglg":
          result.useGlobalLight = Boolean(val);
          break;
        case "AntA":
          result.antialiased = Boolean(val);
          break;
        case "Algn":
          result.align = Boolean(val);
          break;
        case "Lnkd":
          result.linked = Boolean(val);
          break;
        case "Dthr":
          result.dither = Boolean(val);
          break;
        case "Invr":
          result.invert = Boolean(val);
          break;
        case "Rvrs":
          result.reverse = Boolean(val);
          break;
        case "Clr ":
          result.color = parseColorTolerant(val, warn);
          break;
        case "hglC":
          result.highlightColor = parseColorTolerant(val, warn);
          break;
        case "sdwC":
          result.shadowColor = parseColorTolerant(val, warn);
          break;
        case "Styl":
          result.position = decodeEnumTolerant(STROKE_POSITION_MAP, val, "outside");
          break;
        case "Md  ":
          result.blendMode = decodeEnumTolerant(BLEND_MODE_MAP, val, "normal");
          break;
        case "hglM":
          result.highlightBlendMode = decodeEnumTolerant(BLEND_MODE_MAP, val, "screen");
          break;
        case "sdwM":
          result.shadowBlendMode = decodeEnumTolerant(BLEND_MODE_MAP, val, "multiply");
          break;
        case "bvlS":
          result.style = decodeEnumTolerant(BEVEL_STYLE_MAP, val, "inner bevel");
          break;
        case "bvlD":
          result.direction = decodeEnumTolerant(BEVEL_DIRECTION_MAP, val, "up");
          break;
        case "bvlT":
          result.technique = decodeEnumTolerant(BEVEL_TECHNIQUE_MAP, val, "smooth");
          break;
        case "GlwT":
          result.technique = decodeEnumTolerant(GLOW_TECHNIQUE_MAP, val, "softer");
          break;
        case "glwS":
          result.source = decodeEnumTolerant(INNER_GLOW_SOURCE_MAP, val, "edge");
          break;
        case "Type":
          result.type = decodeEnumTolerant(GRADIENT_TYPE_MAP, val, "linear");
          break;
        case "Opct":
          result.opacity = parsePercentTolerant(val, 1);
          break;
        case "hglO":
          result.highlightOpacity = parsePercentTolerant(val, 0.75);
          break;
        case "sdwO":
          result.shadowOpacity = parsePercentTolerant(val, 0.75);
          break;
        case "lagl":
        case "Angl":
          result.angle = parseAngleTolerant(val, 0);
          break;
        case "Lald":
          result.altitude = parseAngleTolerant(val, 30);
          break;
        case "Sftn":
          result.soften = parseUnitsTolerant(val, 0, "Pixels");
          break;
        case "srgR":
          result.strength = parsePercentTolerant(val, 1);
          break;
        case "blur":
          result.size = parseUnitsTolerant(val, 0, "Pixels");
          break;
        case "Nose":
          result.noise = parsePercentTolerant(val, 0);
          break;
        case "Inpr":
          result.range = parsePercentTolerant(val, 0.5);
          break;
        case "Ckmt":
          // Photoshop stores Spread/Choke as Percent (#Prc) or Pixels (#Pxl).
          result.choke = parseUnitsTolerant(val, 0, "Percent");
          break;
        case "ShdN":
          result.jitter = parsePercentTolerant(val, 0);
          break;
        case "Dstn":
          result.distance = parseUnitsTolerant(val, 0, "Pixels");
          break;
        case "Scl ":
          result.scale = parsePercentTolerant(val, 1);
          break;
        case "Ptrn":
          if (val && typeof val === "object") {
            result.pattern = {
              name: typeof val["Nm  "] === "string" ? val["Nm  "] : "",
              id: typeof val.Idnt === "string" ? val.Idnt : "",
            };
          }
          break;
        case "phase":
          if (val && typeof val === "object") {
            result.phase = { x: Number(val.Hrzn) || 0, y: Number(val.Vrtc) || 0 };
          }
          break;
        case "Ofst":
          if (val && typeof val === "object") {
            result.offset = {
              x: parsePercentTolerant(val.Hrzn, 0),
              y: parsePercentTolerant(val.Vrtc, 0),
            };
          }
          break;
        case "MpgS":
        case "TrnS":
          if (val && typeof val === "object") {
            const curve = Array.isArray(val["Crv "])
              ? val["Crv "].map((p) => ({ x: Number(p?.Hrzn) || 0, y: Number(p?.Vrtc) || 0 }))
              : [];
            result.contour = { name: typeof val["Nm  "] === "string" ? val["Nm  "] : "", curve };
          }
          break;
        case "Grad":
          result.gradient = parseGradientTolerant(val, warn);
          break;
        case "useTexture":
        case "useShape":
        case "layerConceals":
        case "present":
        case "showInDialog":
        case "antialiasGloss":
          result[key] = Boolean(val);
          break;
        default:
          break;
      }
    } catch {
      // Isolate individual property failures so sibling properties still apply.
    }
  }
  return result;
}

function parseStrokeObjectTolerant(fx, warn) {
  if (!fx || typeof fx !== "object") return null;
  const fillType = decodeEnumTolerant(STROKE_FILL_MAP, fx.PntT, "color");
  const stroke = {
    enabled: Boolean(fx.enab),
    position: decodeEnumTolerant(STROKE_POSITION_MAP, fx.Styl, "outside"),
    fillType,
    blendMode: decodeEnumTolerant(BLEND_MODE_MAP, fx["Md  "], "normal"),
    opacity: parsePercentTolerant(fx.Opct, 1),
    size: parseUnitsTolerant(fx["Sz  "], 1, "Pixels"),
  };
  if (fx.present !== undefined) stroke.present = Boolean(fx.present);
  if (fx.showInDialog !== undefined) stroke.showInDialog = Boolean(fx.showInDialog);
  if (fx.overprint !== undefined) stroke.overprint = Boolean(fx.overprint);
  if (fx.Algn !== undefined) stroke.align = Boolean(fx.Algn);
  if (fx.Lnkd !== undefined) stroke.linked = Boolean(fx.Lnkd);
  if (fx["Scl "] !== undefined) stroke.scale = parsePercentTolerant(fx["Scl "], 1);
  if (fx.Angl !== undefined) stroke.angle = parseAngleTolerant(fx.Angl, 90);
  if (fx.Type !== undefined) stroke.type = decodeEnumTolerant(GRADIENT_TYPE_MAP, fx.Type, "linear");
  if (fx.Rvrs !== undefined) stroke.reverse = Boolean(fx.Rvrs);
  if (fx.Ofst && typeof fx.Ofst === "object") {
    stroke.offset = {
      x: parsePercentTolerant(fx.Ofst.Hrzn, 0),
      y: parsePercentTolerant(fx.Ofst.Vrtc, 0),
    };
  }
  if (fx.phase && typeof fx.phase === "object") {
    stroke.phase = { x: Number(fx.phase.Hrzn) || 0, y: Number(fx.phase.Vrtc) || 0 };
  }

  if (fx["Clr "] && typeof fx["Clr "] === "object") {
    stroke.color = parseColorTolerant(fx["Clr "], fillType === "color" ? warn : null);
  }
  if (fx.Grad && typeof fx.Grad === "object") {
    try {
      stroke.gradient = parseGradientFillFields(fx, fillType === "gradient" ? warn : null);
    } catch {
      if (fillType === "gradient") warn?.("Gradient stroke descriptor could not be fully parsed");
    }
  }
  if (fx.Ptrn && typeof fx.Ptrn === "object") {
    stroke.pattern = parsePatternRefTolerant(fx);
  }
  return stroke;
}

export function parseEffectsDescriptorTolerant(desc, warn = null) {
  if (!desc || typeof desc !== "object") return null;
  const effects = {};
  // Only treat effects as disabled when masterFXSwitch is explicitly false.
  if (desc.masterFXSwitch === false) effects.disabled = true;
  if (desc["Scl "] !== undefined) effects.scale = parsePercentTolerant(desc["Scl "], 1);

  const safeAssign = (label, fn) => {
    try {
      fn();
    } catch (err) {
      warn?.(`Skipped unreadable ${label} style: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const parseArrayOrSingle = (multiVal, singleVal, parser) => {
    if (Array.isArray(multiVal) && multiVal.length > 0) {
      return multiVal.map((item) => parser(item, warn)).filter(Boolean);
    }
    if (singleVal && typeof singleVal === "object") {
      const parsed = parser(singleVal, warn);
      return parsed ? [parsed] : null;
    }
    return null;
  };

  safeAssign("Drop Shadow", () => {
    const v = parseArrayOrSingle(desc.dropShadowMulti, desc.DrSh, parseEffectObjectTolerant);
    if (v?.length) effects.dropShadow = v;
  });
  safeAssign("Inner Shadow", () => {
    const v = parseArrayOrSingle(desc.innerShadowMulti, desc.IrSh, parseEffectObjectTolerant);
    if (v?.length) effects.innerShadow = v;
  });
  safeAssign("Outer Glow", () => {
    if (desc.OrGl && typeof desc.OrGl === "object") {
      const v = parseEffectObjectTolerant(desc.OrGl, warn);
      if (v) effects.outerGlow = v;
    }
  });
  safeAssign("Inner Glow", () => {
    if (desc.IrGl && typeof desc.IrGl === "object") {
      const v = parseEffectObjectTolerant(desc.IrGl, warn);
      if (v) effects.innerGlow = v;
    }
  });
  safeAssign("Bevel & Emboss", () => {
    if (desc.ebbl && typeof desc.ebbl === "object") {
      const v = parseEffectObjectTolerant(desc.ebbl, warn);
      if (v) effects.bevel = v;
    }
  });
  safeAssign("Color Overlay", () => {
    const v = parseArrayOrSingle(desc.solidFillMulti, desc.SoFi, parseEffectObjectTolerant);
    if (v?.length) effects.solidFill = v;
  });
  safeAssign("Pattern Overlay", () => {
    if (Array.isArray(desc.patternFillMulti) && desc.patternFillMulti.length > 0) {
      const list = desc.patternFillMulti.map((item) => parseEffectObjectTolerant(item, warn)).filter(Boolean);
      if (list.length) effects.patternOverlay = list;
    } else if (desc.patternFill && typeof desc.patternFill === "object") {
      const v = parseEffectObjectTolerant(desc.patternFill, warn);
      if (v) effects.patternOverlay = v;
    }
  });
  safeAssign("Gradient Overlay", () => {
    const v = parseArrayOrSingle(desc.gradientFillMulti, desc.GrFl, parseEffectObjectTolerant);
    if (v?.length) effects.gradientOverlay = v;
  });
  safeAssign("Satin", () => {
    if (desc.ChFX && typeof desc.ChFX === "object") {
      const v = parseEffectObjectTolerant(desc.ChFX, warn);
      if (v) effects.satin = v;
    }
  });
  safeAssign("Stroke", () => {
    const v = parseArrayOrSingle(desc.frameFXMulti, desc.FrFX, parseStrokeObjectTolerant);
    if (v?.length) effects.stroke = v;
  });

  return effects;
}

export function parseVectorFillDescriptorTolerant(desc, warn = null) {
  if (!desc || typeof desc !== "object") return null;
  if ("Grad" in desc && desc.Grad && typeof desc.Grad === "object") {
    return parseGradientFillFields(desc, warn);
  }
  if ("Ptrn" in desc && desc.Ptrn && typeof desc.Ptrn === "object") {
    const ref = parsePatternRefTolerant(desc);
    return ref ? { type: "pattern", ...ref } : null;
  }
  if ("Clr " in desc && desc["Clr "] && typeof desc["Clr "] === "object") {
    return { type: "color", color: parseColorTolerant(desc["Clr "], warn) };
  }
  return null;
}

/* ─── Binary Layer Record Scanner ─── */

function realignSignature(bytes, off, minOff, end) {
  for (const delta of REALIGN_OFFSETS) {
    const candidate = off + delta;
    if (candidate < minOff || candidate + 12 > end) continue;
    const sig = readSig(bytes, candidate);
    if (sig === "8BIM" || sig === "8B64") return { offset: candidate, sig };
  }
  return null;
}

/**
 * Walks the PSD/PSB Layer Info binary section and returns raw slices for
 * `lmfx`, `lfx2`, `PtFl`, `GdFl`, `SoCo`, and `vscg` per layer record.
 */
export function scanPsdLayerDescriptors(bytes, precomputedHeader = null) {
  const header = precomputedHeader?.isPsd ? precomputedHeader : inspectPsdHeader(bytes);
  if (!header.isPsd || !header.layerInfoStart || header.layerInfoStart >= header.layerInfoEnd) {
    return [];
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start = header.layerInfoStart;
  const end = Math.min(header.layerInfoEnd, bytes.byteLength);
  let off = start;
  if (off + 2 > end) return [];

  const rawCount = view.getInt16(off, false);
  off += 2;
  const layerCount = Math.abs(rawCount);
  if (layerCount === 0 || layerCount > MAX_LAYERS) return [];

  const channelEntrySize = header.isPsb ? 10 : 6;
  const records = [];

  for (let i = 0; i < layerCount; i += 1) {
    if (off + 18 > end) break;
    off += 16; // top, left, bottom, right
    const channelCount = view.getUint16(off, false);
    off += 2;
    const channelsBytes = channelCount * channelEntrySize;
    if (off + channelsBytes + 16 > end) break;
    off += channelsBytes;

    const blendSig = readSig(bytes, off);
    if (blendSig !== "8BIM") break;
    off += 12; // 8BIM (4) + blendMode (4) + opacity/clipping/flags/filler (4)

    const extraLen = view.getUint32(off, false);
    off += 4;
    const extraStart = off;
    const extraEnd = extraStart + extraLen;
    if (extraEnd > end || extraEnd < extraStart) break;

    const rec = {
      index: i,
      name: "",
      layerId: null,
      dividerType: 0,
      lmfx: null,
      lfx2: null,
      fillKey: null,
      fillSlice: null,
    };

    let cur = extraStart;
    let validExtra = true;
    // Layer mask data
    if (cur + 4 <= extraEnd) {
      const maskLen = view.getUint32(cur, false);
      cur += 4 + maskLen;
    } else {
      validExtra = false;
    }
    // Layer blending ranges
    if (validExtra && cur + 4 <= extraEnd) {
      const blendLen = view.getUint32(cur, false);
      cur += 4 + blendLen;
    } else {
      validExtra = false;
    }
    // Layer name (Pascal string padded to 4 bytes, matching Photoshop & ag-psd)
    let nameEnd = cur;
    if (validExtra && cur + 1 <= extraEnd) {
      const nameLen = bytes[cur];
      const nameStart = cur + 1;
      nameEnd = Math.min(extraEnd, nameStart + nameLen);
      if (nameStart + nameLen <= extraEnd) {
        rec.name = decodeAscii(bytes, nameStart, nameLen);
      }
      const paddedName = (1 + nameLen + 3) & ~3;
      cur += paddedName;
    } else {
      validExtra = false;
    }

    // Allow realigning backward up to nameEnd if a writer skipped 4-byte name padding.
    const blocksStart = Math.min(nameEnd, extraEnd);
    let blockMinOff = blocksStart;
    while (validExtra && cur + 12 <= extraEnd) {
      while (cur < extraEnd && bytes[cur] === 0) cur += 1;
      if (cur + 12 > extraEnd) break;
      const aligned = realignSignature(bytes, cur, blockMinOff, extraEnd);
      if (!aligned) break;
      cur = aligned.offset;
      const sig = aligned.sig;
      const key = readSig(bytes, cur + 4);
      cur += 8;

      const is64 = sig === "8B64" || (header.isPsb && PSB_LARGE_KEYS.has(key));
      const lenBytes = is64 ? 8 : 4;
      if (cur + lenBytes > extraEnd) break;
      const blockLen = readSectionSize(view, cur, lenBytes);
      cur += lenBytes;
      const blockEnd = cur + blockLen;
      if (blockEnd > extraEnd || blockEnd < cur) break;

      if ((key === "lsct" || key === "lsdk") && blockLen >= 4) {
        rec.dividerType = view.getUint32(cur, false);
      } else if (key === "lyid" && blockLen >= 4) {
        rec.layerId = view.getUint32(cur, false);
      } else if (key === "luni" && blockLen >= 4) {
        const chars = view.getUint32(cur, false);
        if (chars <= 65536 && 4 + chars * 2 <= blockLen) {
          rec.name = decodeUtf16Be(bytes, cur + 4, chars);
        }
      } else if (key === "lmfx" && blockLen >= 8) {
        rec.lmfx = [cur, blockEnd];
      } else if (key === "lfx2" && blockLen >= 8) {
        rec.lfx2 = [cur, blockEnd];
      } else if ((key === "PtFl" || key === "GdFl" || key === "SoCo") && blockLen >= 4) {
        rec.fillKey = key;
        rec.fillSlice = [cur, blockEnd];
      } else if (key === "vscg" && blockLen >= 8) {
        rec.fillKey = "vscg";
        rec.fillSlice = [cur + 4, blockEnd]; // skip 4-byte fill type key
      }

      cur = blockEnd + (blockLen & 1);
      blockMinOff = blockEnd;
    }

    records.push(rec);
    off = extraEnd;
  }

  return records;
}

function collectPostOrderNodes(children, out, ancestorHidden = false) {
  if (!Array.isArray(children)) return;
  for (const node of children) {
    if (!node) continue;
    const effectiveHidden = ancestorHidden || Boolean(node.hidden);
    if (Array.isArray(node.children)) {
      collectPostOrderNodes(node.children, out, effectiveHidden);
    }
    out.push({ node, hidden: effectiveHidden });
  }
}

function mergeEffectsLmfxOverLfx2(lmfxEffects, lfx2Effects) {
  if (!lmfxEffects) return lfx2Effects;
  if (!lfx2Effects) return lmfxEffects;
  const merged = { ...lfx2Effects, ...lmfxEffects };
  // Respect lmfx's masterFXSwitch if lmfx explicitly enabled effects.
  if (!lmfxEffects.disabled) delete merged.disabled;
  return merged;
}

/**
 * Enriches an `ag-psd` parsed layer tree with tolerantly parsed `lmfx`/`lfx2`
 * Layer Styles and `PtFl`/`GdFl`/`SoCo`/`vscg` fills straight from the PSD
 * bytes, so `ag-psd` silent descriptor exceptions never drop effects or fills.
 */
export function applyTolerantPsdDescriptors(psd, bytes, precomputedHeader = null, warnings = null) {
  if (!psd || !Array.isArray(psd.children) || psd.children.length === 0 || !bytes?.byteLength) {
    return;
  }

  const records = scanPsdLayerDescriptors(bytes, precomputedHeader);
  if (records.length === 0) return;

  const nonDividers = records.filter((rec) => rec.dividerType !== 3);
  const treeEntries = [];
  collectPostOrderNodes(psd.children, treeEntries, false);

  const pairs = [];
  if (nonDividers.length === treeEntries.length) {
    for (let i = 0; i < nonDividers.length; i += 1) {
      pairs.push([nonDividers[i], treeEntries[i]]);
    }
  } else {
    // Fallback matching by layer ID (`lyid`) when a malformed file has unbalanced dividers.
    const byId = new Map();
    for (const entry of treeEntries) {
      if (Number.isInteger(entry.node.id) && !byId.has(entry.node.id)) byId.set(entry.node.id, entry);
    }
    for (const rec of nonDividers) {
      if (rec.layerId != null && byId.has(rec.layerId)) {
        pairs.push([rec, byId.get(rec.layerId)]);
      }
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  for (const [rec, entry] of pairs) {
    const { node, hidden } = entry;
    const layerLabel = rec.name || node.name || "Unnamed";
    // Still parse hidden layers so Variant Builder can toggle them on, but only
    // surface user-facing warnings for layers that are currently visible.
    const warn = warnings && !hidden ? (msg) => warnings.push(`${layerLabel}: ${msg}`) : null;

    if (rec.lmfx || rec.lfx2) {
      let lmfxParsed = null;
      let lfx2Parsed = null;
      let hadError = false;

      if (rec.lmfx) {
        try {
          const rawDesc = readEffectsBlockDescriptor(bytes, view, rec.lmfx[0], rec.lmfx[1]);
          lmfxParsed = parseEffectsDescriptorTolerant(rawDesc, warn);
        } catch (err) {
          hadError = true;
          warn?.(`Layer style (lmfx) could not be read: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (rec.lfx2) {
        try {
          const rawDesc = readEffectsBlockDescriptor(bytes, view, rec.lfx2[0], rec.lfx2[1]);
          lfx2Parsed = parseEffectsDescriptorTolerant(rawDesc, warn);
        } catch (err) {
          if (!lmfxParsed) {
            hadError = true;
            warn?.(`Layer style (lfx2) could not be read: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }

      const merged = mergeEffectsLmfxOverLfx2(lmfxParsed, lfx2Parsed);
      if (merged) {
        node.effects = merged;
      } else if (!hadError && !node.effects) {
        warn?.("Layer style block was empty or unreadable");
      }
    }

    if (rec.fillSlice) {
      try {
        const rawFill = readVersionAndDescriptorSlice(bytes, view, rec.fillSlice[0], rec.fillSlice[1]);
        const parsedFill = parseVectorFillDescriptorTolerant(rawFill, warn);
        if (parsedFill) {
          node.vectorFill = parsedFill;
        }
      } catch (err) {
        if (!node.vectorFill) {
          warn?.(`Fill layer (${rec.fillKey}) could not be read: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }
}
