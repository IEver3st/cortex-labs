// Shared client helpers for GTA V Legacy folder detection, status display,
// and cross-workspace notifications when the user sets or resets their location.

export const GTA_FOLDER_CHANGED_EVENT = "cortex:gta-folder-changed";
export const OPEN_GTA_FOLDER_DIALOG_EVENT = "cortex:open-gta-folder-dialog";

const GTA_FOLDER_ERROR_PATTERNS = [
  /gta\s*v\s+installation\s+was\s+not\s+found/i,
  /selected\s+gta\s*v\s+folder/i,
  /does\s+not\s+contain\s+gta5\.exe/i,
  /gta\s*v\s+legacy\s*\(gta5\.exe\)/i,
  /gta\s*v\s+archives\s+in\s+.+could\s+not\s+be\s+loaded/i,
  /gta\s*v\s+folder\s+was\s+not\s+detected/i,
  /needs\s+your\s+gta\s*v\s+folder/i,
  /choose\s+your\s+gta\s*v\s+folder/i,
];

function errorText(error) {
  if (!error) return "";
  return typeof error === "string" ? error : String(error.message || error);
}

/**
 * True when an error from the bridge or a workflow indicates a missing,
 * invalid, or Enhanced-only GTA V installation so the UI can offer the
 * Locate GTA V picker alongside Retry.
 */
export function isGtaFolderError(error) {
  const text = errorText(error);
  if (!text) return false;
  return GTA_FOLDER_ERROR_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Formats the native `GtaFolderStatus` payload for Settings and the Locate
 * GTA V dialog. Pure and deterministic so it can be unit-tested directly.
 */
export function describeGtaFolderStatus(status, { isTauriRuntime = true } = {}) {
  if (!isTauriRuntime) {
    return {
      tone: "idle",
      title: "Desktop app required",
      description: "Reading GTA V files requires the Cortex Studio desktop app.",
      path: "",
      needsAction: false,
      canReset: false,
      suggestedPath: "",
      suggestedLabel: "",
    };
  }

  if (!status || typeof status !== "object") {
    return {
      tone: "idle",
      title: "Checking GTA V location…",
      description: "Looking for your GTA V Legacy installation.",
      path: "",
      needsAction: false,
      canReset: false,
      suggestedPath: "",
      suggestedLabel: "",
    };
  }

  if (status.status === "unsupported" || status.supported === false) {
    return {
      tone: "idle",
      title: "Windows desktop build required",
      description: status.issue || "Reading GTA V game files requires the Windows desktop build.",
      path: "",
      needsAction: false,
      canReset: false,
      suggestedPath: "",
      suggestedLabel: "",
    };
  }

  if (status.status === "configured") {
    return {
      tone: "ok",
      title: "Using selected folder",
      description: "Used for EUP peds, game vehicles, license plates, animations, and shared textures.",
      path: status.activePath || status.configuredPath || "",
      needsAction: false,
      canReset: true,
      suggestedPath: "",
      suggestedLabel: "",
    };
  }

  if (status.status === "detected") {
    const source = status.detectedSource ? ` (${status.detectedSource})` : "";
    return {
      tone: "ok",
      title: `Detected automatically${source}`,
      description: "Used for EUP peds, game vehicles, license plates, animations, and shared textures.",
      path: status.activePath || status.detectedPath || "",
      needsAction: false,
      canReset: false,
      suggestedPath: "",
      suggestedLabel: "",
    };
  }

  if (status.status === "invalid") {
    const detected = status.detectedPath || "";
    const suggestedLabel = status.detectedSource
      ? `Use detected (${status.detectedSource})`
      : "Use detected folder";
    return {
      tone: "error",
      title: "Selected GTA V folder isn't valid",
      description: status.issue || "GTA5.exe wasn't found in the selected folder.",
      path: status.configuredPath || "",
      needsAction: true,
      canReset: true,
      suggestedPath: detected,
      suggestedLabel: detected ? suggestedLabel : "",
    };
  }

  if (status.status === "enhanced_only") {
    return {
      tone: "warn",
      title: "Found GTA V Enhanced, not Legacy",
      description:
        status.issue
        || "Only GTA V Enhanced (GTA5_Enhanced.exe) was found. Cortex needs GTA V Legacy (GTA5.exe) — the same version FiveM uses.",
      path: status.enhancedPath || "",
      needsAction: true,
      canReset: false,
      suggestedPath: "",
      suggestedLabel: "",
    };
  }

  return {
    tone: "warn",
    title: "GTA V Legacy folder not found",
    description:
      status.issue
      || "Select the folder containing GTA5.exe so Cortex can load peds, vehicles, plates, and shared textures.",
    path: "",
    needsAction: true,
    canReset: false,
    suggestedPath: "",
    suggestedLabel: "",
  };
}

export function emitGtaFolderChanged(status) {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  window.dispatchEvent(new CustomEvent(GTA_FOLDER_CHANGED_EVENT, { detail: status ?? null }));
}

export function openGtaFolderDialog(detail = {}) {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  window.dispatchEvent(new CustomEvent(OPEN_GTA_FOLDER_DIALOG_EVENT, { detail }));
}

export function subscribeGtaFolderChanged(listener) {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
    return () => {};
  }
  const handler = (event) => listener(event.detail ?? null);
  window.addEventListener(GTA_FOLDER_CHANGED_EVENT, handler);
  return () => window.removeEventListener(GTA_FOLDER_CHANGED_EVENT, handler);
}

export async function fetchGtaFolderStatus(invoke) {
  return invoke("get_gta_folder_status");
}

export async function updateGtaFolder(invoke, path) {
  const outcome = await invoke("set_gta_folder", { path: path || null });
  if (outcome?.saved) {
    emitGtaFolderChanged(outcome.status ?? null);
  }
  return outcome;
}
