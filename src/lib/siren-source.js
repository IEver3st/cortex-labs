// Resolves which carcols siren setting drives a vehicle's light preview in
// Vehicle mode and Photo Mode: the carvariations-linked setting first, then an
// explicit pick from the resource's carcols.meta (or a single/name-matched
// unlinked setting), or a standalone carcols.meta the user loaded from disk.
// Pure and deterministic, so both workspaces share one contract and one suite.

export const CARCOLS_EXTENSIONS = Object.freeze(["meta", "xml"]);
export const MAX_CARCOLS_BYTES = 8 * 1024 * 1024;

function cleanText(value, max = 2048) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanId(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const num = Number(value);
  return Number.isInteger(num) && num >= 0 && num <= 2147483647 ? num : null;
}

function lower(value) {
  return cleanText(value).toLowerCase();
}

export function fileBaseName(path) {
  return String(path || "").split(/[\\/]/).pop() || "";
}

/** Actionable message when reading a persisted external file fails (e.g. scope reset after restart). */
export function formatExternalFileReadError(path, error) {
  const label = fileBaseName(path) || "file";
  const msg = String(error?.message || error || "");
  if (/forbidden|not allowed|permission|denied|scope/i.test(msg)) {
    return `Couldn't read ${label} after restart (access wasn't granted for this drive). Pick it again to reload.`;
  }
  return `Couldn't read ${label}: ${msg || "file unavailable"}`;
}

/**
 * Normalizes a persisted siren-source choice, or returns null for automatic
 * discovery. `mode`: "resource" (pick an id from the vehicle's resource
 * carcols.meta) or "file" (load a standalone carcols.meta from `path`).
 */
export function normalizeSirenSource(value) {
  if (!value || typeof value !== "object") return null;
  const mode = value.mode === "file" ? "file" : value.mode === "resource" ? "resource" : null;
  if (!mode) return null;
  const settingId = cleanId(value.settingId);
  if (mode === "file") {
    const path = cleanText(value.path);
    const ext = (/\.([^.\\/]+)$/.exec(path)?.[1] || "").toLowerCase();
    if (!path || !CARCOLS_EXTENSIONS.includes(ext)) return null;
    const stamp = Number.isFinite(value.stamp) && value.stamp > 0 ? Math.floor(value.stamp) : 0;
    return { mode: "file", path, settingId, stamp };
  }
  if (settingId == null) return null;
  return { mode: "resource", path: "", settingId, stamp: 0 };
}

/** Picks the best default entry from a list of carcols siren settings for `modelName`. */
export function matchSirenByModelName(sirens, modelName) {
  const list = Array.isArray(sirens) ? sirens : [];
  if (!list.length) return null;
  const key = lower(modelName);
  if (key) {
    const exact = list.find((entry) => lower(entry?.name) === key);
    if (exact) return exact;
  }
  return list.length === 1 ? list[0] : null;
}

/** Formats one siren option for a dropdown: "42 · police_cruiser" or "ID 42". */
export function formatSirenOptionLabel(siren) {
  if (!siren) return "";
  const id = siren.id != null ? String(siren.id) : "?";
  const name = cleanText(siren.name, 80);
  return name ? `${id} · ${name}` : `ID ${id}`;
}

/**
 * Resolves the active siren setting and UI state for a vehicle.
 *
 * Returns `{ setting, origin, options, unlinked, reason, statusHint }`:
 * - `origin`: "linked" | "resource" | "file" | "none"
 * - `options`: list of selectable settings in the current source
 * - `unlinked`: true when previewing a resource setting carvariations doesn't link
 * - `reason`: why sirens can't run yet (empty when a setting is active)
 * - `statusHint`: concise secondary context when a setting is active
 */
export function resolveVehicleSirenSelection({
  linkedSetting = null,
  linkedId = null,
  resourceSirens = [],
  customFile = "",
  customSirens = [],
  customError = "",
  source = null,
  modelName = "",
} = {}) {
  const normalized = normalizeSirenSource(source);
  const resList = Array.isArray(resourceSirens) ? resourceSirens.filter(Boolean) : [];
  const fileList = Array.isArray(customSirens) ? customSirens.filter(Boolean) : [];

  // 1. User explicitly loaded a standalone carcols.meta file.
  if (normalized?.mode === "file") {
    const label = fileBaseName(customFile || normalized.path) || "carcols.meta";
    if (customError) {
      return {
        setting: null,
        origin: "file",
        options: [],
        unlinked: false,
        reason: customError,
        statusHint: "",
      };
    }
    if (!fileList.length) {
      return {
        setting: null,
        origin: "file",
        options: [],
        unlinked: false,
        reason: `Loading ${label}…`,
        statusHint: "",
      };
    }
    const chosen = (normalized.settingId != null ? fileList.find((entry) => entry.id === normalized.settingId) : null)
      || matchSirenByModelName(fileList, modelName)
      || fileList[0];
    return {
      setting: chosen,
      origin: "file",
      options: fileList,
      unlinked: false,
      reason: "",
      statusHint: `From ${label} (preview only).`,
    };
  }

  // 2. User explicitly picked an id from the vehicle's resource carcols.meta.
  let vanishedId = null;
  if (normalized?.mode === "resource") {
    const chosen = resList.find((entry) => entry.id === normalized.settingId) || null;
    if (chosen) {
      const isLinked = linkedId != null && chosen.id === linkedId;
      return {
        setting: chosen,
        origin: isLinked ? "linked" : "resource",
        options: resList,
        unlinked: !isLinked,
        reason: "",
        statusHint: isLinked
          ? ""
          : "Not linked in carvariations.meta. Previewing here; link it in Sirens to use in game.",
      };
    }
    vanishedId = normalized.settingId;
  }

  const vanishedNote = vanishedId != null ? `Saved siren id ${vanishedId} is no longer in carcols.meta.` : "";

  // 3. Automatic: carvariations.meta links a setting defined in the resource.
  if (linkedSetting) {
    return {
      setting: linkedSetting,
      origin: "linked",
      options: resList,
      unlinked: false,
      reason: "",
      statusHint: vanishedNote,
    };
  }

  // 4. Unlinked resource carcols.meta: auto-preview only a single or name-matched
  // setting so we never silently guess the wrong vehicle's pattern in a pack.
  if (resList.length) {
    const suggested = matchSirenByModelName(resList, modelName);
    if (suggested) {
      const unlinkedHint = linkedId != null
        ? `carvariations.meta links id ${linkedId}, which isn't in carcols.meta. Previewing ${formatSirenOptionLabel(suggested)}.`
        : "Not linked in carvariations.meta. Previewing here; link it in Sirens to use in game.";
      return {
        setting: suggested,
        origin: "resource",
        options: resList,
        unlinked: true,
        reason: "",
        statusHint: [vanishedNote, unlinkedHint].filter(Boolean).join(" "),
      };
    }
    const baseReason = linkedId != null
      ? `carvariations.meta links siren id ${linkedId}, which isn't in this resource's carcols.meta. Pick one of the ${resList.length} settings below or load another file.`
      : `carvariations.meta doesn't link a siren setting. Pick one of the ${resList.length} settings from this resource's carcols.meta below.`;
    return {
      setting: null,
      origin: "none",
      options: resList,
      unlinked: true,
      reason: [vanishedNote, baseReason].filter(Boolean).join(" "),
      statusHint: "",
    };
  }

  // 5. No carcols siren settings found anywhere in the resource.
  const baseReason = linkedId != null
    ? `carvariations.meta links siren id ${linkedId}, which isn't in this resource's carcols.meta.`
    : "No carcols.meta siren settings found beside this vehicle.";
  return {
    setting: null,
    origin: "none",
    options: [],
    unlinked: false,
    reason: [vanishedNote, baseReason].filter(Boolean).join(" "),
    statusHint: "",
  };
}

/** Compact range label for sorted numbers: [1, 2, 3, 5] -> "1–3, 5". */
export function formatNumberRanges(numbers) {
  const sorted = [...new Set((numbers || []).filter(Number.isInteger))].sort((a, b) => a - b);
  if (!sorted.length) return "";
  const parts = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      parts.push(start === end ? String(start) : `${start}–${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  parts.push(start === end ? String(start) : `${start}–${end}`);
  return parts.join(", ");
}

/** Human-readable light summary for one vehicle extra: "Siren 1–12", "Steady light", etc. */
export function formatExtraLightTag(info) {
  if (!info || typeof info !== "object") return "";
  const parts = [];
  if (Array.isArray(info.sirens) && info.sirens.length) {
    const label = info.sirens.length === 1 ? "Siren" : "Sirens";
    parts.push(`${label} ${formatNumberRanges(info.sirens)}`);
  }
  if (info.steady) parts.push("Steady light");
  return parts.join(" · ");
}
