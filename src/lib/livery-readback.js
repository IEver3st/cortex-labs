function sameName(a, b) {
  return String(a || "").toLowerCase() === String(b || "").toLowerCase();
}

function samePath(a, b) {
  return Boolean(a) && Boolean(b) && String(a).replace(/\//g, "\\").toLowerCase() === String(b).replace(/\//g, "\\").toLowerCase();
}

export function dictionaryAt(dictionaries, path) {
  return (dictionaries || []).find((dictionary) => samePath(dictionary?.path, path)) || null;
}

export function textureIn(dictionary, name) {
  return (dictionary?.textures || []).find((texture) => sameName(texture?.name, name)) || null;
}

export function liveryChangeRows(plan, dictionaries) {
  const rows = new Map();
  for (const file of plan?.files || []) {
    const dictionary = dictionaryAt(dictionaries, file.path);
    for (const texture of file.textures || []) {
      if (!rows.has(texture.number)) rows.set(texture.number, { number: texture.number, itemId: texture.itemId, mode: texture.mode, destinations: [] });
      const row = rows.get(texture.number);
      if (texture.mode === "replace" || (texture.mode === "delete" && row.mode !== "replace")) row.mode = texture.mode;
      row.destinations.push({ path: file.path, name: file.name, texture, before: textureIn(dictionary, texture.name) });
    }
  }
  return [...rows.values()].sort((a, b) => a.number - b.number);
}

export function beforeTexture(row) {
  return (row?.destinations || []).reduce((best, destination) => {
    const texture = destination.before;
    if (!texture) return best;
    if (!best) return texture;
    return (texture.width || 0) * (texture.height || 0) > (best.width || 0) * (best.height || 0) ? texture : best;
  }, null);
}

export function checkLiveryReadback(plan, dictionaries, format) {
  const results = [];
  for (const file of plan?.files || []) {
    const dictionary = dictionaryAt(dictionaries, file.path);
    for (const texture of file.textures || []) {
      const found = dictionary ? textureIn(dictionary, texture.name) : null;
      const base = { number: texture.number, path: file.path, file: file.name, name: texture.name, mode: texture.mode, found };
      if (!dictionary) {
        results.push({ ...base, ok: false, problem: `${file.name} could not be read back.` });
      } else if (texture.mode === "delete") {
        results.push({ ...base, ok: !found, problem: found ? `${texture.name} is still in ${file.name}.` : "" });
      } else if (!found) {
        results.push({ ...base, ok: false, problem: `${texture.name} is missing from ${file.name}.` });
      } else if (found.width !== texture.width || found.height !== texture.height) {
        results.push({ ...base, ok: false, problem: `${texture.name} in ${file.name} is ${found.width} × ${found.height}, not ${texture.width} × ${texture.height}.` });
      } else if (format && !sameName(found.format, format)) {
        results.push({ ...base, ok: false, problem: `${texture.name} in ${file.name} expected ${format} but read back ${found.format || "an unknown format"}.` });
      } else if (texture.levels && found.levels !== texture.levels) {
        results.push({ ...base, ok: false, problem: `${texture.name} in ${file.name} has ${found.levels} mips, not ${texture.levels}.` });
      } else {
        results.push({ ...base, ok: true, problem: "" });
      }
    }
  }
  return results;
}

export function textureSizeText(texture) {
  if (!texture?.width || !texture?.height) return "";
  const size = texture.width === texture.height ? `${texture.width}` : `${texture.width} × ${texture.height}`;
  if (!texture.levels) return `${size} · mips`;
  return `${size} · ${texture.levels === 1 ? "no mips" : `${texture.levels} mips`}`;
}

export function rgbaDifference(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return null;
  let total = 0;
  for (let index = 0; index < a.length; index += 1) total += Math.abs(a[index] - b[index]);
  return total / a.length;
}

async function sampleImage(url, size) {
  if (!(size > 0)) return null;
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  try {
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, size, size);
    return context.getImageData(0, 0, size, size).data;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function imageDifference(urlA, urlB, size = 24) {
  if (!urlA || !urlB) return null;
  const [a, b] = await Promise.all([sampleImage(urlA, size), sampleImage(urlB, size)]);
  return rgbaDifference(a, b);
}

export const READBACK_MATCH_LIMIT = 14;
