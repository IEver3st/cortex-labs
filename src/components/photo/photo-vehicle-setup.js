import { invoke } from "@tauri-apps/api/core";
import { readDir, readFile, readTextFile } from "@tauri-apps/plugin-fs";
import { listResourceModelFiles, readModelResourceMeta, readResourceTextEntries } from "../../lib/resource-meta-files.js";
import { parseCarcolsMeta, simulateVehicle } from "../../lib/vehicle-meta.js";
import { indexModelFiles, joaat, listVehicleModkits } from "../../lib/vehicle-modkits.js";
import { findUlcConfig } from "../../lib/ulc-config.js";
import { MAX_CARCOLS_BYTES, fileBaseName, formatExternalFileReadError } from "../../lib/siren-source.js";
import { decodeVcfBytes, findVcf, linkFor, loadElsFolders, loadElsLinks } from "../../lib/els-library.js";
import { parseVcf } from "../../lib/els-vcf.js";
import { loadPatternPack } from "../../lib/els-patterns.js";
import { vehicleModelName } from "../workspace/useVehicleModkits.js";

/* What a Photo Mode vehicle can change beyond paint and doors, read from its
   resource the way the All workspace reads one: mod kits, a convertible roof,
   the steering lock, carcols sirens, ULC extras and an optional ELS VCF. A
   game vehicle's resource is the cache folder export_game_vehicle lays out, so
   both kinds take the same path. */

const MAX_TEXT_LABELS = 2048;

function storage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

async function readDecodedVcf(path) {
  return decodeVcfBytes(await readFile(path));
}

/** Mod and slot labels the game has English text for, as joaat(label) -> text. */
async function gameTextFor(labels) {
  const hashes = [...new Set(labels.filter(Boolean).map((label) => joaat(label)))].slice(0, MAX_TEXT_LABELS);
  if (!hashes.length) return new Map();
  const result = await invoke("lookup_game_text", { hashes });
  return new Map(Object.entries(result?.texts || {}).map(([hash, text]) => [Number(hash), String(text)]));
}

function kitLabels(meta) {
  const labels = [];
  for (const kit of meta?.kits || []) {
    for (const mod of kit.visibleMods || []) labels.push(mod.modShopLabel);
    for (const entry of kit.slotNames || []) labels.push(entry.name);
  }
  return labels;
}

/**
 * Reads a loaded vehicle's resource. Returns { root, modelName, kits, roof,
 * steeringLock, sirenSetting, linkedSirenId, availableSirens, ulc, ulcPath,
 * ulcError, warnings }.
 */
export async function readVehicleSetup({ object, modelPath, signal }) {
  if (object.source === "file") await invoke("allow_model_resource", { path: modelPath });
  const { root, meta, ulcFiles = [] } = await readModelResourceMeta(modelPath, { readDir, readTextFile, signal });
  const modelName = object.source === "game" ? object.name : vehicleModelName(modelPath);
  const warnings = (meta.errors || []).map((error) => error.message).filter(Boolean);
  let { kits } = listVehicleModkits(meta, modelName);
  if (kits.length) {
    // Names: what the resource registers in its scripts, else the game's own text.
    let entries = new Map();
    try {
      entries = await gameTextFor(kitLabels(meta));
    } catch (error) {
      warnings.push(`Mod names from the game files are unavailable: ${error?.message || error}`);
    }
    if (object.source === "file") {
      const resourceText = await readResourceTextEntries(root, { readDir, readTextFile, signal });
      for (const [hash, text] of resourceText.entries) entries.set(hash, text);
    }
    if (entries.size) kits = listVehicleModkits(meta, modelName, { textEntries: entries }).kits;
  }
  const simulation = simulateVehicle(meta, modelName, {});
  const lock = Number(simulation?.steering?.lockDegrees);
  let ulc = null;
  let ulcPath = "";
  let ulcError = "";
  for (const file of ulcFiles) {
    try {
      const config = findUlcConfig(file.text, modelName);
      if (config) {
        ulc = config;
        ulcPath = file.path;
        break;
      }
    } catch (error) {
      ulcPath = file.path;
      ulcError = String(error?.message || error);
      break;
    }
  }
  return {
    root,
    modelName,
    kits,
    roof: simulation?.convertibleRoof?.dict && simulation.convertibleRoof.clip ? simulation.convertibleRoof : null,
    steeringLock: Number.isFinite(lock) && lock > 0 ? lock : null,
    // The carcols siren setting the vehicle's variation names, or null.
    sirenSetting: simulation?.sirenSetting || null,
    linkedSirenId: simulation?.ids?.sirenIds?.[0] ?? null,
    availableSirens: Array.isArray(meta.sirens) ? meta.sirens : [],
    ulc,
    ulcPath,
    ulcError,
    warnings,
  };
}

/** Reads and parses a standalone carcols.meta picked by the user. */
export async function readCarcolsFile(path) {
  const label = fileBaseName(path) || "carcols.meta";
  let text;
  try {
    text = await readTextFile(path);
  } catch (error) {
    throw new Error(formatExternalFileReadError(path, error));
  }
  if (text.length > MAX_CARCOLS_BYTES) {
    throw new Error(`${label} exceeds the 8 MiB scan limit.`);
  }
  const parsed = parseCarcolsMeta(text, path);
  if (!parsed.sirens.length) {
    throw new Error(`${label} contains no <Sirens> settings.`);
  }
  return { path, sirens: parsed.sirens };
}

/**
 * Finds or reads an ELS VCF for a Photo Mode vehicle, reusing the user's saved
 * ELS folders, per-vehicle links and imported pattern pack from Sirens.
 */
export async function loadPhotoElsVcf({ modelPath, source = "file", vcfPath = "", signal } = {}) {
  const pack = loadPatternPack(storage());
  if (vcfPath) {
    await invoke("allow_els_folder", { path: vcfPath }).catch(() => {});
    if (signal?.aborted) return null;
    let decoded;
    try {
      decoded = await readDecodedVcf(vcfPath);
    } catch (error) {
      throw new Error(formatExternalFileReadError(vcfPath, error));
    }
    if (signal?.aborted) return null;
    const config = parseVcf(decoded.text, vcfPath);
    return { path: vcfPath, config, pack, linkedEnabled: true };
  }
  if (source !== "file" || !modelPath) {
    return { path: "", config: null, pack, linkedEnabled: false };
  }
  // Ensure the model's resource folder is in fs scope before scanning it so
  // discovery never races with readVehicleSetup on folders outside $HOME.
  await invoke("allow_model_resource", { path: modelPath }).catch(() => {});
  const folders = loadElsFolders(storage());
  const links = loadElsLinks(storage());
  const link = linkFor(links, modelPath);
  for (const folder of folders) {
    await invoke("allow_els_folder", { path: folder.path }).catch(() => {});
  }
  if (link?.vcfPath) {
    await invoke("allow_els_folder", { path: link.vcfPath }).catch(() => {});
  }
  if (signal?.aborted) return null;
  const found = await findVcf({
    modelPath,
    linkedPath: link?.vcfPath || "",
    folders,
    readDir,
    readTextFile: readDecodedVcf,
  });
  if (signal?.aborted) return null;
  if (!found) {
    return { path: "", config: null, pack, linkedEnabled: link?.enabled === true };
  }
  const config = parseVcf(found.text, found.path);
  return { path: found.path, config, pack, linkedEnabled: link?.enabled === true };
}

/**
 * Indexes the vehicle's mod part models. A game vehicle's parts are extracted
 * into its cache folder first (once; tens of megabytes for a tuner car).
 */
export async function readVehicleModFiles({ object, root, modelPath, signal }) {
  let missing = [];
  if (object.source === "game") {
    const exported = await invoke("export_game_vehicle_mods", { name: object.name });
    missing = Array.isArray(exported?.missing) ? exported.missing : [];
  }
  const listing = await listResourceModelFiles(root, modelPath, { readDir, signal });
  return { modelIndex: indexModelFiles(listing.paths), missing, errors: listing.errors };
}

/** The convertible roof clip from the vehicle's resource, else the game. */
export function exportRoofClip({ modelPath, roof }) {
  return invoke("export_model_clip", { modelPath, dict: roof.dict, clip: roof.clip });
}
