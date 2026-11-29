import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Search, X, Settings, Car, AlertTriangle, Monitor, Keyboard, Palette, Info, RefreshCw, RotateCcw, Download, CheckCircle2, AlertCircle, Loader, Stamp, Bug, Lightbulb, Sparkles, Aperture, UserRound, ShieldCheck } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { exists as fsExists } from "@tauri-apps/plugin-fs";
import HotkeyInput from "./HotkeyInput";
import WatermarkSettings from "./WatermarkSettings";
import StudioDefaultsSettings from "./StudioDefaultsSettings";
import CortexAccountSettings from "./CortexAccountSettings";
import UsageStatsSettings from "./UsageStatsSettings";
import { ColorField } from "./SettingsColorField";
import { Toggle } from "./ui/toggle";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import cortexLogo from "../assets/brand/mark.png";
import "./SettingsMenu.css";
import {
  DEFAULT_HOTKEYS,
  HOTKEY_CATEGORIES,
  HOTKEY_LABELS,
  findDuplicateHotkeys,
  findHotkeyConflict,
  formatHotkey,
  mergeHotkeys,
} from "../lib/hotkeys";
import { emitPrefsUpdated, loadPrefs, sanitizeStoredDefaults, savePrefs } from "../lib/prefs";
import {
  THEME_PRESETS,
  applyAppearance,
  applyColorScheme,
  applyThemePreset,
  normalizeColorScheme,
  normalizeThemePreset,
  resolveColorScheme,
} from "../lib/theme";
import { hasSeenWhatsNew, hasNotesForAppVersion, getAppVersion } from "../lib/changelog";
import { useUpdateChecker } from "../lib/updater";
import { normalizeWatermarkConfig } from "../lib/watermark";
import {
  normalizeLightDefaults,
  normalizePlateDefault,
  normalizeShowroomDefaults,
  normalizeSteeringDefault,
} from "../lib/studio-defaults";
import { BUILT_IN_DEFAULTS } from "../lib/settings-defaults";
import {
  CAPTURE_ANGLES,
  CAPTURE_SIZES,
  CAPTURE_ZOOM_MAX,
  CAPTURE_ZOOM_MIN,
  normalizeCaptureAngles,
  normalizeCaptureSize,
  normalizeCaptureZoom,
} from "../lib/capture-settings";
import { PREVIEW_DETAIL_LEVELS, normalizePreviewDetail } from "../lib/preview-detail";
import { OUTPUT_PRESETS, normalizeOutputPreset } from "../lib/photo-mode";
import {
  describeGtaFolderStatus,
  fetchGtaFolderStatus,
  openGtaFolderDialog,
  subscribeGtaFolderChanged,
  updateGtaFolder,
} from "../lib/gta-folder";


const HOME_SORT_OPTIONS = [
  ["recent", "Last opened"],
  ["name", "Name"],
  ["type", "Type"],
];

const MIN_UI_SCALE = 0.5;
const MAX_UI_SCALE = 1.4;

function clampUiScale(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return BUILT_IN_DEFAULTS.uiScale;
  return Math.min(MAX_UI_SCALE, Math.max(MIN_UI_SCALE, num));
}

function normalizeAutoTemplateExportFormat(value) {
  if (value === "png" || value === "psd_png") return value;
  return BUILT_IN_DEFAULTS.autoTemplateExportFormat;
}

function normalizeCaptureDefaults(source) {
  return {
    captureAngles: normalizeCaptureAngles(source.captureAngles),
    captureZoom: normalizeCaptureZoom(source.captureZoom),
    captureSize: normalizeCaptureSize(source.captureSize),
    photoOutput: normalizeOutputPreset(source.photoOutput),
    previewDetail: normalizePreviewDetail(source.previewDetail),
  };
}

// Studio defaults (Settings > Studio) clamped to values the workspaces accept.
function normalizeStudioDefaults(source) {
  const light = normalizeLightDefaults(source);
  return {
    lightIntensity: light.intensity,
    lightAzimuth: light.azimuth,
    lightElevation: light.elevation,
    showroom: normalizeShowroomDefaults(source.showroom),
    licensePlate: normalizePlateDefault(source.licensePlate),
    steeringAngle: normalizeSteeringDefault(source.steeringAngle),
  };
}

function getStoredDefaults() {
  const prefs = loadPrefs();
  const stored = sanitizeStoredDefaults(prefs?.defaults);
  const merged = { ...BUILT_IN_DEFAULTS, ...stored };
  const colorScheme = normalizeColorScheme(merged.colorScheme, merged.darkMode);
  return {
    ...merged,
    colorScheme,
    themePreset: normalizeThemePreset(merged.themePreset),
    darkMode: resolveColorScheme(colorScheme) === "dark",
    uiScale: clampUiScale(merged.uiScale),
    autoTemplateExportFormat: normalizeAutoTemplateExportFormat(merged.autoTemplateExportFormat),
    watermark: normalizeWatermarkConfig(merged.watermark),
    ...normalizeStudioDefaults(merged),
    ...normalizeCaptureDefaults(merged),
    homeSort: HOME_SORT_OPTIONS.some(([id]) => id === merged.homeSort) ? merged.homeSort : "recent",
    reduceMotion: merged.reduceMotion === "always" ? "always" : "system",
  };
}

// An imported watermark logo can be megabytes of base64; compare a short
// fingerprint instead of re-serializing it on every slider move.
function signatureReplacer(key, value) {
  if (key === "dataUrl" && typeof value === "string") return `${value.length}:${value.slice(-48)}`;
  return value;
}

function settingsSignature(defaults, hotkeys) {
  return JSON.stringify({ defaults, hotkeys }, signatureReplacer);
}

function getStoredHotkeys() {
  const prefs = loadPrefs();
  const stored = prefs?.hotkeys && typeof prefs.hotkeys === "object" ? prefs.hotkeys : {};
  return mergeHotkeys(stored, DEFAULT_HOTKEYS);
}

const THEME_OPTIONS = [
  { id: "system", label: "System", description: "Match your operating system" },
  { id: "light", label: "Light", description: "Bright, neutral studio surfaces" },
  { id: "dark", label: "Dark", description: "Lower-glare workspace surfaces" },
];

const SETTINGS_SECTION_GROUPS = [
  {
    id: "workspace",
    label: "Workspace",
    items: [
      {
        id: "general",
        label: "System",
        description: "Interface scaling, GTA V location, folders, and capture defaults.",
        icon: Monitor,
        keywords: ["UI scale", "Interface size>UI scale", "Zoom>UI scale", "Show projects", "Home>Show projects", "Default order", "Sort>Default order", "Confirm before deleting", "Reopen tabs on launch", "Restore>Reopen tabs on launch", "Session>Reopen tabs on launch", "GTA V", "GTA V folder", "GTA V location>GTA V folder", "Game files>GTA V folder", "GTA5.exe>GTA V folder", "Ped assets>GTA V folder", "Capture folder", "Screenshots>Capture folder", "Variant and template folder", "Export folder>Variant and template folder", "Template export format", "Auto template format>Template export format", "PSD>Template export format", "PNG>Template export format", "Overwrite existing files", "Replace existing files>Overwrite existing files", "Capture size", "Resolution>Capture size", "4K>Capture size", "Capture angles", "Capture framing", "Zoom>Capture framing", "Photo Mode size", "Reset all settings"],
      },
      {
        id: "viewer",
        label: "Viewer",
        description: "Workspace defaults, camera zoom, sharpness, and 3D effects.",
        icon: Car,
        keywords: ["Start in exterior only", "Auto-load EUP textures", "Load EUP textures>Auto-load EUP textures", "Standard model warning", "_hi>Standard model warning", "Camera presets in the panel", "Variant Builder layers at the bottom", "Layers>Variant Builder layers at the bottom", "Preview detail", "Performance>Preview detail", "Resolution>Preview detail", "Sharp>Preview detail", "Zoom toward cursor", "Scroll>Zoom toward cursor", "Render effects", "3D grid", "Ground shadows", "Ambient occlusion"],
      },
      {
        id: "studio",
        label: "Studio",
        description: "Starting showroom, lighting, license plate, and wheel angle for new workspaces.",
        icon: Aperture,
        keywords: ["Showroom", "Open in", "Workbench>Open in", "Light from", "Spotlight", "Floor reflections", "Light beam", "Floor", "Rim light", "Dark room", "Light intensity", "Light direction", "Light height", "Plate style", "License plate>Plate style", "Number plate>Plate style", "Plate text", "Front wheel angle", "Steering>Front wheel angle"],
      },
      {
        id: "appearance",
        label: "Appearance",
        description: "Theme, palette, window buttons, motion, and starting colours.",
        icon: Palette,
        keywords: ["Colour scheme", "Color scheme>Colour scheme", "Theme>Colour scheme", "Dark mode>Colour scheme", "Light mode>Colour scheme", "Studio palette", "Preset>Studio palette", "3D stage", "Showroom tone", "Light showroom>Showroom tone", "Window controls", "macOS>Window controls", "Traffic lights>Window controls", "Elegant>Window controls", "Standard>Window controls", "Reduce motion", "Animations>Reduce motion", "Show shortcut keys", "Keycaps>Show shortcut keys", "Starting colours", "Starting colors>Starting colours", "Base body>Starting colours", "Base background>Starting colours", "Auto template fill>Starting colours", "Auto template background>Starting colours"],
      },
      {
        id: "watermark",
        label: "Watermark",
        description: "Stamp exported captures with your text or logo.",
        icon: Stamp,
        keywords: ["Stamp captures", "Presets", "Content", "Text", "Logo", "Logo size", "Match watermark colour", "Match watermark color>Match watermark colour", "Font", "Weight", "Italic", "Capitals", "Letter spacing", "Finish", "Colour>Style", "Color>Style", "Tint colour>Style", "Tint color>Style", "Plate colour>Style", "Plate color>Style", "Opacity", "Size", "Rotation", "Placement", "Position", "Edge margin", "Tile spacing"],
      },
    ],
  },
  {
    id: "input",
    label: "Input",
    items: [
      {
        id: "hotkeys",
        label: "Shortcuts",
        description: "Keyboard shortcuts for tabs, camera views, and file actions.",
        icon: Keyboard,
        keywords: ["Keyboard", "Hotkeys", "Keybindings", ...Object.values(HOTKEY_LABELS)],
      },
    ],
  },
  {
    id: "account",
    label: "Account",
    items: [
      {
        id: "account",
        label: "Cortex account",
        description: "Optional free account for Juno siren generation and Cortex Forge.",
        icon: UserRound,
        keywords: ["Sign in>Not signed in", "Sign out", "Discord", "Forge>Not signed in", "Juno", "Status>Juno", "Ready>Juno", "Plan>Monthly allowance", "This month>Monthly allowance", "Allowance>Monthly allowance", "Usage>Monthly allowance", "Used>Monthly allowance", "Resets>Monthly allowance", "Monthly allowance", "Sends>Juno", "Never sends>Juno", "Kept>Juno", "Retention>Juno", "Terms>Juno", "Data>Juno"],
      },
    ],
  },
  {
    id: "support",
    label: "Support",
    items: [
      {
        id: "privacy",
        label: "Privacy",
        description: "Anonymous usage counts and what they send.",
        icon: ShieldCheck,
        keywords: ["Usage stats>Share usage stats", "Share usage stats", "Analytics>Share usage stats", "Telemetry>Share usage stats", "Tracking>Share usage stats", "Usage ID", "New ID>Usage ID", "Privacy policy>Usage stats"],
      },
      {
        id: "about",
        label: "About",
        description: "Version, updates, release notes, and feedback.",
        icon: Info,
        keywords: ["Version>Updates", "Software update>Updates", "Check for updates>Check automatically", "Check automatically", "Changelog", "Release notes>Changelog", "Show after updates", "Feedback", "Send feedback", "Report a bug>Send feedback", "Request a feature>Send feedback", "Console logs>Attach console logs by default"],
      },
    ],
  },
];

const SETTINGS_SECTIONS = SETTINGS_SECTION_GROUPS.flatMap((group) => group.items);

const SAVE_DELAY_MS = 350;

const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

function formatLastChecked(timestamp) {
  if (!timestamp) return null;
  return `Last checked ${new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function describeUpdateStatus(updater, autoCheckOn) {
  const lastChecked = formatLastChecked(updater.lastChecked);
  const checked = Boolean(updater.lastChecked) && updater.statusKind !== "idle";
  const settledLabel = updater.error ? "Retry" : checked ? "Check again" : "Check now";

  if (updater.checking) {
    return { tone: "busy", Icon: Loader, title: "Checking for updates…", desc: lastChecked, actionLabel: "Checking…" };
  }
  if (updater.error) {
    return { tone: "error", Icon: AlertCircle, title: "Update check failed", desc: updater.error, actionLabel: settledLabel };
  }
  if (checked && updater.statusKind === "ahead") {
    return {
      tone: "warn",
      Icon: AlertTriangle,
      title: "Newer than the latest public release",
      desc: updater.statusNote || lastChecked,
      actionLabel: settledLabel,
    };
  }
  if (checked) {
    return { tone: "ok", Icon: CheckCircle2, title: "You're up to date", desc: lastChecked, actionLabel: settledLabel };
  }
  return {
    tone: "idle",
    Icon: null,
    title: "Not checked yet",
    desc: autoCheckOn ? "Checks automatically every 30 minutes." : "Automatic update checks are turned off.",
    actionLabel: settledLabel,
  };
}

function normalizeQuery(value) {
  return String(value || "").trim().toLowerCase();
}

function searchSections(query) {
  const needle = normalizeQuery(query);
  if (!needle) return [];
  return SETTINGS_SECTIONS.flatMap((section) => {
    const hits = [...new Set(
      section.keywords
        .map((keyword) => keyword.split(">"))
        .filter(([term]) => term.toLowerCase().includes(needle))
        .map(([term, target]) => target ?? term),
    )];
    const named = section.label.toLowerCase().includes(needle);
    if (!named && !hits.length) return [];
    return [{ section, hits }];
  });
}

function isTypingTarget(target) {
  return Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"]'));
}

function ThemeChoice({ option, selected, onSelect }) {
  return (
    <button
      type="button"
      className={`settings-theme-choice ${selected ? "is-selected" : ""}`}
      aria-pressed={selected}
      title={option.description}
      onClick={() => onSelect(option.id)}
    >
      <span className={`settings-theme-preview is-${option.id}`} aria-hidden="true">
        <span className="settings-theme-preview-rail">
          <span />
          <span />
          <span />
        </span>
        <span className="settings-theme-preview-canvas">
          <span className="settings-theme-preview-toolbar" />
          <span className="settings-theme-preview-line is-wide" />
          <span className="settings-theme-preview-line" />
          <span className="settings-theme-preview-control" />
        </span>
      </span>
      <span className="settings-theme-choice-label">{option.label}</span>
    </button>
  );
}

function ThemePresetChoice({ option, scheme, selected, onSelect }) {
  const mode = option.modes[scheme] ?? option.modes.dark;
  const previewStyle = {
    "--theme-preset-bg": mode.background,
    "--theme-preset-surface": mode.surface,
    "--theme-preset-ink": mode.foreground,
    "--theme-preset-accent": mode.primary,
  };

  return (
    <label
      className={`settings-preset-choice ${selected ? "is-selected" : ""}`}
      style={previewStyle}
      title={option.description}
    >
      <input
        type="radio"
        name="theme-preset"
        value={option.id}
        checked={selected}
        onChange={() => onSelect(option.id)}
      />
      <span className="settings-preset-preview" aria-hidden="true">
        <span className="settings-preset-preview-rail">
          <span />
          <span />
          <span />
        </span>
        <span className="settings-preset-preview-workspace">
          <span className="settings-preset-preview-title" />
          <span className="settings-preset-preview-line is-wide" />
          <span className="settings-preset-preview-line" />
          <span className="settings-preset-preview-action" />
        </span>
      </span>
      <span className="settings-preset-choice-label">{option.name}</span>
    </label>
  );
}

/**
 * SettingsMenu — self-contained settings panel.
 * Reads/writes prefs directly via loadPrefs()/savePrefs().
 * Shell renders this in the chrome bar; it emits onSettingsSaved when prefs are persisted.
 */
export default function SettingsMenu({
  pageOpen = false,
  onOpenChange,
  onSettingsSaved,
  onOpenReleaseNotes,
}) {
  const open = Boolean(pageOpen);
  const [hoveringIcon, setHoveringIcon] = useState(false);
  const [activeSection, setActiveSection] = useState("general");
  const [confirmReset, setConfirmReset] = useState(false);
  const [previewFolderExists, setPreviewFolderExists] = useState(true);
  const [gtaStatus, setGtaStatus] = useState(null);
  const [gtaBusy, setGtaBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [query, setQuery] = useState("");
  const [uiScaleInput, setUiScaleInput] = useState(null);
  const updater = useUpdateChecker();
  const prefersReducedMotion = useReducedMotion();

  const [draft, setDraft] = useState(() => getStoredDefaults());
  const [hotkeysDraft, setHotkeysDraft] = useState(() => getStoredHotkeys());
  const [savedSignature, setSavedSignature] = useState(() =>
    settingsSignature(getStoredDefaults(), getStoredHotkeys()),
  );
  const dialogRef = useRef(null);
  const bodyRef = useRef(null);
  const searchRef = useRef(null);
  const settingsButtonRef = useRef(null);
  const returnFocusRef = useRef(null);
  const resetButtonRef = useRef(null);
  const wasOpenRef = useRef(false);
  const closeAnywayRef = useRef(false);
  const savedSignatureRef = useRef(savedSignature);
  savedSignatureRef.current = savedSignature;
  const latestRef = useRef({ draft, hotkeysDraft });
  latestRef.current = {
    draft: uiScaleInput === null ? draft : { ...draft, uiScale: clampUiScale(uiScaleInput) },
    hotkeysDraft,
  };

  const setOpen = useCallback((nextOpen) => {
    onOpenChange?.(Boolean(nextOpen));
  }, [onOpenChange]);

  const isTauriRuntime =
    typeof window !== "undefined" &&
    typeof window.__TAURI_INTERNALS__ !== "undefined";

  const persist = useCallback((nextDraft, nextHotkeys) => {
    const normalizedUiScale = clampUiScale(nextDraft.uiScale);
    const normalizedDraft = {
      ...nextDraft,
      colorScheme: normalizeColorScheme(nextDraft.colorScheme, nextDraft.darkMode),
      themePreset: normalizeThemePreset(nextDraft.themePreset),
      uiScale: normalizedUiScale,
      autoTemplateExportFormat: normalizeAutoTemplateExportFormat(nextDraft.autoTemplateExportFormat),
      watermark: normalizeWatermarkConfig(nextDraft.watermark),
      ...normalizeStudioDefaults(nextDraft),
      ...normalizeCaptureDefaults(nextDraft),
    };
    normalizedDraft.darkMode = resolveColorScheme(normalizedDraft.colorScheme) === "dark";
    const prefs = loadPrefs() || {};
    if (!savePrefs({ ...prefs, defaults: normalizedDraft, hotkeys: nextHotkeys })) {
      setSaveError(
        normalizedDraft.watermark?.image
          ? "Couldn't save. Storage may be full; try a smaller watermark logo. Closing will discard unsaved changes."
          : "Couldn't save. Storage may be full or unavailable. Closing will discard unsaved changes.",
      );
      closeAnywayRef.current = true;
      return false;
    }
    closeAnywayRef.current = false;
    savedSignatureRef.current = settingsSignature(nextDraft, nextHotkeys);
    setSaveError("");
    emitPrefsUpdated();
    document.documentElement.style.setProperty("--es-ui-scale", String(normalizedUiScale));
    window.dispatchEvent(
      new CustomEvent("cortex:ui-scale-changed", { detail: { scale: normalizedUiScale } }),
    );
    setSavedSignature(settingsSignature(nextDraft, nextHotkeys));
    onSettingsSaved?.();
    return true;
  }, [onSettingsSaved]);

  const draftSignature = useMemo(
    () => settingsSignature(draft, hotkeysDraft),
    [draft, hotkeysDraft],
  );
  const hasChanges = draftSignature !== savedSignature;

  useEffect(() => {
    if (!open || !hasChanges) return undefined;
    const timer = window.setTimeout(() => persist(draft, hotkeysDraft), SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft, hotkeysDraft, hasChanges, open, persist]);

  const flushPending = useCallback(() => {
    const { draft: latestDraft, hotkeysDraft: latestHotkeys } = latestRef.current;
    if (settingsSignature(latestDraft, latestHotkeys) === savedSignatureRef.current) return true;
    return persist(latestDraft, latestHotkeys);
  }, [persist]);

  const closeSettings = useCallback(() => {
    const discardArmed = closeAnywayRef.current;
    if (!flushPending() && !discardArmed) return;
    setOpen(false);
  }, [flushPending, setOpen]);

  useEffect(() => {
    if (open) {
      const nextDraft = getStoredDefaults();
      const nextHotkeys = getStoredHotkeys();
      setDraft(nextDraft);
      setHotkeysDraft(nextHotkeys);
      setSavedSignature(settingsSignature(nextDraft, nextHotkeys));
      setConfirmReset(false);
      setSaveError("");
      setQuery("");
      setUiScaleInput(null);
      closeAnywayRef.current = false;
      returnFocusRef.current = document.activeElement;
      window.setTimeout(() => dialogRef.current?.focus({ preventScroll: true }), 0);
    } else if (wasOpenRef.current) {
      flushPending();
      const stored = getStoredDefaults();
      applyAppearance({
        colorScheme: stored.colorScheme,
        themePreset: stored.themePreset,
        legacyDarkMode: stored.darkMode,
      });
      const previous = returnFocusRef.current;
      const dialogNode = dialogRef.current;
      window.setTimeout(() => {
        const active = document.activeElement;
        if (active && active !== document.body && !dialogNode?.contains(active)) return;
        const target = previous?.isConnected ? previous : settingsButtonRef.current;
        target?.focus?.({ preventScroll: true });
      }, 0);
    }
    wasOpenRef.current = open;
  }, [flushPending, open]);

  const focusResetButton = () => {
    window.requestAnimationFrame(() => resetButtonRef.current?.focus({ preventScroll: true }));
  };

  const cancelReset = useCallback(() => {
    setConfirmReset(false);
    window.requestAnimationFrame(() => resetButtonRef.current?.focus({ preventScroll: true }));
  }, []);

  const performReset = () => {
    setDraft({ ...BUILT_IN_DEFAULTS });
    setHotkeysDraft({ ...DEFAULT_HOTKEYS });
    setUiScaleInput(null);
    setConfirmReset(false);
    focusResetButton();
    applyAppearance({
      colorScheme: BUILT_IN_DEFAULTS.colorScheme,
      themePreset: BUILT_IN_DEFAULTS.themePreset,
      legacyDarkMode: BUILT_IN_DEFAULTS.darkMode,
    });
  };

  const selectColorScheme = useCallback((colorScheme) => {
    const normalized = normalizeColorScheme(colorScheme);
    const { resolvedTheme } = applyColorScheme(normalized);
    setDraft((prev) => ({
      ...prev,
      colorScheme: normalized,
      darkMode: resolvedTheme === "dark",
    }));
  }, []);

  const selectThemePreset = useCallback((themePreset) => {
    const normalized = normalizeThemePreset(themePreset);
    applyThemePreset(normalized);
    setDraft((prev) => ({ ...prev, themePreset: normalized }));
  }, []);

  const updateStudioDefaults = useCallback((patch) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateWatermark = useCallback((watermark) => {
    setDraft((prev) => ({ ...prev, watermark }));
  }, []);

  const commitUiScale = useCallback(() => {
    if (uiScaleInput === null) return;
    setDraft((prev) => ({ ...prev, uiScale: clampUiScale(uiScaleInput) }));
    setUiScaleInput(null);
  }, [uiScaleInput]);

  const openFromSettings = useCallback((eventName, detail) => {
    closeSettings();
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent(eventName, detail ? { detail } : undefined));
    }, 220);
  }, [closeSettings]);

  const results = useMemo(() => searchSections(query), [query]);
  const searching = normalizeQuery(query).length > 0;

  const changeQuery = useCallback((value) => {
    setQuery(value);
    const matches = searchSections(value);
    if (matches.length && !matches.some((match) => match.section.id === activeSection)) {
      setActiveSection(matches[0].section.id);
    }
  }, [activeSection]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      const { key, target } = event;
      if (key === "Escape") {
        if (event.defaultPrevented) return;
        event.preventDefault();
        if (target === searchRef.current && searchRef.current.value) {
          changeQuery("");
          return;
        }
        if (confirmReset) {
          cancelReset();
          return;
        }
        closeSettings();
        return;
      }
      if (key === "Tab") {
        const focusable = [...dialog.querySelectorAll(FOCUSABLE)].filter((node) => node.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!dialog.contains(document.activeElement) || document.activeElement === dialog) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      if (key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !isTypingTarget(target)) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [cancelReset, changeQuery, closeSettings, confirmReset, open]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!open || !body) return;
    const needle = normalizeQuery(query);
    const hits = needle
      ? (searchSections(query).find((result) => result.section.id === activeSection)?.hits ?? []).map(normalizeQuery)
      : [];
    const matches = (text) => {
      const value = normalizeQuery(text);
      return Boolean(needle) && (value.includes(needle) || hits.includes(value));
    };
    let first = null;
    body.querySelectorAll(".settings-panel-title, .settings-row").forEach((node) => {
      const hit = node.classList.contains("settings-row")
        ? matches(node.querySelector(".settings-row-title")?.textContent) ||
          (Boolean(needle) && normalizeQuery(node.querySelector(".settings-row-desc")?.textContent).includes(needle))
        : matches(node.textContent);
      node.toggleAttribute("data-match", hit);
      if (hit && !first) first = node;
    });
    first?.scrollIntoView({ block: "nearest" });
  }, [activeSection, open, query]);

  useEffect(() => {
    if (!open || !isTauriRuntime) return;

    const previewFolder = typeof draft.previewFolder === "string" ? draft.previewFolder.trim() : "";
    if (!previewFolder) {
      setPreviewFolderExists(true);
      return;
    }

    let cancelled = false;
    const checkPreviewFolder = async () => {
      try {
        const exists = await fsExists(previewFolder);
        if (!cancelled) setPreviewFolderExists(Boolean(exists));
      } catch {
        // A failed check is not proof the folder is gone; only warn on a definite "no".
        if (!cancelled) setPreviewFolderExists(true);
      }
    };

    checkPreviewFolder();
    return () => {
      cancelled = true;
    };
  }, [draft.previewFolder, isTauriRuntime, open]);

  useEffect(() => {
    if (!isTauriRuntime) return undefined;
    const unsubscribe = subscribeGtaFolderChanged((next) => {
      if (next) setGtaStatus(next);
    });
    if (!open) return unsubscribe;
    let cancelled = false;
    fetchGtaFolderStatus(invoke)
      .then((next) => {
        if (!cancelled) setGtaStatus(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [isTauriRuntime, open]);

  useEffect(() => {
    const handleOpen = () => setOpen(true);
    const handleClose = () => closeSettings();
    const handleNav = (e) => {
      if (e.detail?.section) {
        setActiveSection(e.detail.section === "experimental" ? "about" : e.detail.section);
      }
    };

    window.addEventListener("cortex:open-settings", handleOpen);
    window.addEventListener("cortex:close-settings", handleClose);
    window.addEventListener("cortex:nav-settings", handleNav);

    return () => {
      window.removeEventListener("cortex:open-settings", handleOpen);
      window.removeEventListener("cortex:close-settings", handleClose);
      window.removeEventListener("cortex:nav-settings", handleNav);
    };
  }, [closeSettings, setOpen]);

  const activeMeta = SETTINGS_SECTIONS.find((section) => section.id === activeSection) ?? SETTINGS_SECTIONS[0];

  // Keys already bound to another action wait here until the user swaps or
  // cancels. The offer belongs to the draft it was made against, so reopening
  // Settings or changing another shortcut drops it.
  const [hotkeyConflict, setHotkeyConflict] = useState(null);
  const pendingConflict = hotkeyConflict?.draft === hotkeysDraft ? hotkeyConflict : null;
  const duplicateHotkeys = useMemo(() => findDuplicateHotkeys(hotkeysDraft), [hotkeysDraft]);

  const updateHotkey = (action, hotkey) => {
    const other = findHotkeyConflict(hotkeysDraft, action, hotkey);
    if (other) {
      setHotkeyConflict({ action, hotkey, other, draft: hotkeysDraft });
      return;
    }
    setHotkeyConflict(null);
    setHotkeysDraft((prev) => ({ ...prev, [action]: hotkey }));
  };

  const swapHotkey = () => {
    if (!pendingConflict) return;
    const { action, hotkey, other } = pendingConflict;
    setHotkeysDraft((prev) => ({
      ...prev,
      [action]: hotkey,
      [other]: prev[action]?.key ? { ...prev[action] } : { key: "", ctrl: false, alt: false, shift: false },
    }));
    setHotkeyConflict(null);
  };

  const clearHotkey = (action) => {
    setHotkeysDraft((prev) => ({
      ...prev,
      [action]: { key: "", ctrl: false, alt: false, shift: false },
    }));
  };

  const resetAllHotkeys = () => {
    setHotkeysDraft({ ...DEFAULT_HOTKEYS });
  };

  const toggleOpen = () => {
    if (open) closeSettings();
    else setOpen(true);
  };

  const handleSelectPreviewFolder = useCallback(async () => {
    if (!isTauriRuntime) return;
    try {
      const selected = await openDialog({ directory: true, title: "Select Capture Folder" });
      if (typeof selected === "string") {
        setDraft((p) => ({ ...p, previewFolder: selected }));
      }
    } catch {}
  }, [isTauriRuntime]);

  const handleSelectVariantExportFolder = useCallback(async () => {
    if (!isTauriRuntime) return;
    try {
      const selected = await openDialog({ directory: true, title: "Select Variant and Template Folder" });
      if (typeof selected === "string") {
        setDraft((p) => ({ ...p, variantExportFolder: selected }));
      }
    } catch {}
  }, [isTauriRuntime]);

  const handleResetGtaFolder = useCallback(async () => {
    if (!isTauriRuntime || gtaBusy) return;
    setGtaBusy(true);
    try {
      const outcome = await updateGtaFolder(invoke, null);
      if (outcome?.status) setGtaStatus(outcome.status);
    } catch {
      // Leave the current status visible; opening the dialog surfaces full diagnostics.
    } finally {
      setGtaBusy(false);
    }
  }, [isTauriRuntime, gtaBusy]);

  const gtaInfo = useMemo(
    () => describeGtaFolderStatus(gtaStatus, { isTauriRuntime }),
    [gtaStatus, isTauriRuntime],
  );

  const uiScaleValue = clampUiScale(uiScaleInput ?? draft.uiScale);
  const dialogTransition = { duration: prefersReducedMotion ? 0 : 0.18, ease: [0.2, 0.8, 0.2, 1] };

  const renderNavItem = (section, hint) => {
    const Icon = section.icon;
    const isActive = activeSection === section.id;
    return (
      <button
        key={section.id}
        type="button"
        className={`settings-nav-item ${isActive ? "is-active" : ""}`}
        onClick={() => setActiveSection(section.id)}
        aria-current={isActive ? "page" : undefined}
      >
        <Icon className="settings-nav-item-icon" aria-hidden="true" />
        <span className="settings-nav-item-copy">
          <span className="settings-nav-item-label">{section.label}</span>
          {hint ? <span className="settings-nav-item-hint">{hint}</span> : null}
        </span>
        {section.id === "about" && updater.available ? (
          <span className="settings-nav-item-dot" title="Update available" />
        ) : null}
      </button>
    );
  };

  return (
    <div className="settings-anchor">
      <motion.button
        ref={settingsButtonRef}
        type="button"
        className={`settings-cog ${open ? "is-active" : ""}`}
        aria-label="Settings"
        aria-pressed={open}
        title="Settings"
        onClick={toggleOpen}
        onMouseEnter={() => setHoveringIcon(true)}
        onMouseLeave={() => setHoveringIcon(false)}
      >
        <motion.span
          className="settings-cog-icon"
          animate={prefersReducedMotion ? { rotate: 0 } : hoveringIcon ? { rotate: 90 } : { rotate: 0 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.14, ease: [0.22, 1, 0.36, 1] }}
        >
          <Settings className="settings-cog-svg" />
        </motion.span>
      </motion.button>

      {typeof document !== "undefined"
        ? createPortal(
            <AnimatePresence>
              {open ? (
                <motion.div
                  key="settings"
                  className="settings-page"
                  initial={prefersReducedMotion ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0 }}
                  transition={dialogTransition}
                >
                  <div className="settings-scrim" aria-hidden="true" onPointerDown={closeSettings} />
                  <div className="settings-center">
                    <motion.div
                      ref={dialogRef}
                      className="settings-dialog"
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="settings-page-title"
                      tabIndex={-1}
                      initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.985, y: 6 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.985, y: 6 }}
                      transition={dialogTransition}
                    >
                      <aside className="settings-nav">
                        <label className="settings-search">
                          <Search className="settings-search-icon" aria-hidden="true" />
                          <input
                            ref={searchRef}
                            className="settings-search-input"
                            type="text"
                            value={query}
                            placeholder="Search settings"
                            aria-label="Search settings"
                            spellCheck={false}
                            autoComplete="off"
                            onChange={(event) => changeQuery(event.currentTarget.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" && results.length) {
                                event.preventDefault();
                                setActiveSection(results[0].section.id);
                              }
                            }}
                          />
                          {query ? (
                            <button
                              type="button"
                              className="settings-search-clear"
                              aria-label="Clear search"
                              onClick={() => {
                                changeQuery("");
                                searchRef.current?.focus();
                              }}
                            >
                              <X aria-hidden="true" />
                            </button>
                          ) : (
                            <kbd className="cx-keycap" aria-hidden="true">/</kbd>
                          )}
                        </label>

                        <nav className="settings-nav-list custom-scrollbar" aria-label="Settings sections">
                          {searching ? (
                            results.length ? (
                              <div className="settings-nav-group">
                                <div className="settings-nav-group-label" aria-live="polite">
                                  {results.length === 1 ? "1 section" : `${results.length} sections`}
                                </div>
                                {results.map(({ section, hits }) =>
                                  renderNavItem(section, hits.slice(0, 2).join(" · ")),
                                )}
                              </div>
                            ) : (
                              <p className="settings-nav-empty" aria-live="polite">
                                Nothing matches “{query.trim()}”.
                              </p>
                            )
                          ) : (
                            SETTINGS_SECTION_GROUPS.map((group) => (
                              <div className="settings-nav-group" key={group.id}>
                                <div className="settings-nav-group-label">{group.label}</div>
                                {group.items.map((section) => renderNavItem(section))}
                              </div>
                            ))
                          )}
                        </nav>

                      </aside>

                      <main className="settings-content">
                        <header className="settings-content-header">
                          <div className="settings-crumbs">
                            <span className="settings-crumb" id="settings-page-title">Settings</span>
                            <span className="settings-crumb-sep" aria-hidden="true">/</span>
                            <h2 className="settings-content-title cx-display">{activeMeta.label}</h2>
                          </div>

                          {saveError ? (
                            <span className="settings-save-state has-error" role="alert">
                              <AlertCircle className="settings-save-icon" aria-hidden="true" />
                              {saveError}
                            </span>
                          ) : null}
                        </header>
                        <button
                          type="button"
                          className="cx-icon-btn settings-close"
                          onClick={closeSettings}
                          aria-label="Close settings"
                          title="Close (Esc)"
                        >
                          <X aria-hidden="true" />
                        </button>

                        <div
                          key={activeSection}
                          ref={bodyRef}
                          className="settings-content-body custom-scrollbar"
                        >
                            {activeSection === "account" ? (
                              <div className="settings-stack">
                                <CortexAccountSettings isTauriRuntime={isTauriRuntime} />
                              </div>
                            ) : null}

                            {/* ─── General (System) ─── */}
                            {activeSection === "general" ? (
                              <div className="settings-stack">
                                <section className="settings-panel">
                                  <div className="settings-panel-title">Interface</div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">UI scale</div>
                                      <div className="settings-row-desc">Scales all panels, menus, and text (50%–140%). Applies when you release the slider. Default 100%.</div>
                                    </div>
                                    <div className="settings-slider-field">
                                      <input
                                        type="range"
                                        className="settings-slider"
                                        min={MIN_UI_SCALE}
                                        max={MAX_UI_SCALE}
                                        step={0.05}
                                        value={uiScaleValue}
                                        aria-label="UI scale"
                                        onChange={(e) => setUiScaleInput(clampUiScale(parseFloat(e.target.value)))}
                                        onPointerUp={commitUiScale}
                                        onPointerCancel={commitUiScale}
                                        onKeyUp={commitUiScale}
                                        onBlur={commitUiScale}
                                      />
                                      <span className="settings-slider-value">{Math.round(uiScaleValue * 100)}%</span>
                                    </div>
                                  </div>
                                </section>

                                <section className="settings-panel">
                                  <div className="settings-panel-title">Home</div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Show projects</div>
                                      <div className="settings-row-desc">Show saved projects on the Home screen so you can pick up where you left off</div>
                                    </div>
                                    <Toggle
                                      checked={draft.showRecents !== false}
                                      onChange={(v) => setDraft((p) => ({ ...p, showRecents: v }))}
                                      ariaLabel="Show projects on Home"
                                    />
                                  </div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Default order</div>
                                      <div className="settings-row-desc">How saved projects on Home are sorted when you open the app</div>
                                    </div>
                                    <div className="settings-seg" role="radiogroup" aria-label="Default project order">
                                      {HOME_SORT_OPTIONS.map(([value, label]) => (
                                        <button
                                          key={value}
                                          type="button"
                                          role="radio"
                                          aria-checked={draft.homeSort === value}
                                          className={`settings-seg-btn ${draft.homeSort === value ? "is-on" : ""}`}
                                          onClick={() => setDraft((p) => ({ ...p, homeSort: value }))}
                                        >
                                          {label}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Confirm before deleting</div>
                                      <div className="settings-row-desc">Ask before removing a saved project from Home. Your files on disk are never deleted.</div>
                                    </div>
                                    <Toggle
                                      checked={draft.confirmProjectDelete !== false}
                                      onChange={(v) => setDraft((p) => ({ ...p, confirmProjectDelete: v }))}
                                      ariaLabel="Confirm before deleting projects"
                                    />
                                  </div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Reopen tabs on launch</div>
                                      <div className="settings-row-desc">Restore the tabs you had open when you last closed Cortex Studio. Turn off to always start on Home.</div>
                                    </div>
                                    <Toggle
                                      checked={draft.reopenTabs !== false}
                                      onChange={(v) => setDraft((p) => ({ ...p, reopenTabs: v }))}
                                      ariaLabel="Reopen tabs on launch"
                                    />
                                  </div>
                                </section>

                                  <section className="settings-panel">
                                    <div className="settings-panel-title">GTA V</div>
                                    <p className="settings-panel-description">
                                      Used to load EUP base peds, game vehicles, props, animations, license plates, and shared textures. Cortex only reads this folder.
                                    </p>
                                    <div className="settings-row">
                                      <div className="settings-row-label">
                                        <div className="settings-row-title">GTA V folder</div>
                                        {!isTauriRuntime ? (
                                          <div className="settings-row-desc">Reading GTA V files requires the Cortex Studio desktop app.</div>
                                        ) : gtaInfo.needsAction ? (
                                          <div className={`settings-row-desc ${gtaInfo.path ? "settings-path" : ""}`.trim()} title={gtaInfo.path || undefined}>
                                            {gtaInfo.path || "Not found automatically. Select your GTA V Legacy folder (contains GTA5.exe)."}
                                          </div>
                                        ) : (
                                          <>
                                            <div className="settings-row-desc settings-gta-state">
                                              {gtaInfo.tone === "ok" ? <span className="settings-gta-dot" aria-hidden="true" /> : null}
                                              <span>{gtaInfo.title}</span>
                                            </div>
                                            {gtaInfo.path ? (
                                              <div className="settings-row-desc settings-path" title={gtaInfo.path}>
                                                {gtaInfo.path}
                                              </div>
                                            ) : null}
                                          </>
                                        )}
                                      </div>
                                      {isTauriRuntime && gtaInfo.needsAction ? null : (
                                        <div className="settings-row-actions">
                                          <button
                                            type="button"
                                            className="settings-mini"
                                            disabled={!isTauriRuntime || gtaStatus?.supported === false}
                                            title={!isTauriRuntime ? "Choosing a GTA V folder requires the desktop app." : "Choose or inspect your GTA V Legacy folder"}
                                            onClick={() => openGtaFolderDialog()}
                                          >
                                            {gtaInfo.path ? "Change…" : "Locate…"}
                                          </button>
                                          {gtaInfo.canReset ? (
                                            <button
                                              type="button"
                                              className="settings-mini"
                                              disabled={gtaBusy}
                                              onClick={handleResetGtaFolder}
                                            >
                                              Reset to auto
                                            </button>
                                          ) : null}
                                        </div>
                                      )}
                                    </div>
                                    {isTauriRuntime && gtaInfo.needsAction ? (
                                      <div className="settings-callout is-warning" role="alert">
                                        <AlertTriangle className="settings-callout-icon" aria-hidden="true" />
                                        <div className="settings-callout-copy">
                                          <div className="settings-callout-title">{gtaInfo.title}</div>
                                          <div className="settings-callout-text">{gtaInfo.description}</div>
                                        </div>
                                        <div className="settings-callout-actions">
                                          <button
                                            type="button"
                                            className="cx-btn is-primary"
                                            onClick={() => openGtaFolderDialog()}
                                          >
                                            Select GTA V folder…
                                          </button>
                                          {gtaInfo.canReset ? (
                                            <button
                                              type="button"
                                              className="cx-btn is-quiet"
                                              disabled={gtaBusy}
                                              onClick={handleResetGtaFolder}
                                            >
                                              Reset to auto
                                            </button>
                                          ) : null}
                                        </div>
                                      </div>
                                    ) : null}
                                  </section>

                                  <section className="settings-panel">
                                    <div className="settings-panel-title">Exports</div>
                                    <div className="settings-row">
                                      <div className="settings-row-label">
                                        <div className="settings-row-title">Capture folder</div>
                                        <div className={`settings-row-desc ${draft.previewFolder ? "settings-path" : ""}`.trim()}>
                                          {draft.previewFolder || "Not set — you'll be asked where to save each capture."}
                                        </div>
                                      </div>
                                      {draft.previewFolder && !previewFolderExists ? null : (
                                        <div className="settings-row-actions">
                                          <button
                                            type="button"
                                            className="settings-mini"
                                            disabled={!isTauriRuntime}
                                            title={!isTauriRuntime ? "Choosing a folder requires the desktop app." : undefined}
                                            onClick={handleSelectPreviewFolder}
                                          >
                                            Browse
                                          </button>
                                          {draft.previewFolder && (
                                            <button
                                              type="button"
                                              className="settings-mini is-danger"
                                              onClick={() => setDraft((p) => ({ ...p, previewFolder: "" }))}
                                            >
                                              Clear
                                            </button>
                                          )}
                                        </div>
                                        )}
                                      </div>
                                      {draft.previewFolder && !previewFolderExists ? (
                                        <div className="settings-callout is-warning" role="alert">
                                          <AlertTriangle className="settings-callout-icon" aria-hidden="true" />
                                          <div className="settings-callout-copy">
                                            <div className="settings-callout-title">Capture folder not found</div>
                                            <div className="settings-callout-text">
                                              This folder no longer exists. Choose a new folder, or clear this setting to be asked each time you save.
                                            </div>
                                          </div>
                                          <div className="settings-callout-actions">
                                            <button
                                              type="button"
                                              className="cx-btn is-primary"
                                              disabled={!isTauriRuntime}
                                              title={!isTauriRuntime ? "Choosing a folder requires the desktop app." : undefined}
                                              onClick={handleSelectPreviewFolder}
                                            >
                                              Choose folder
                                            </button>
                                            <button
                                              type="button"
                                              className="cx-btn is-quiet"
                                              onClick={() => setDraft((p) => ({ ...p, previewFolder: "" }))}
                                            >
                                              Clear
                                            </button>
                                          </div>
                                        </div>
                                      ) : null}

                                      <div className="settings-row">
                                        <div className="settings-row-label">
                                          <div className="settings-row-title">Variant and template folder</div>
                                          <div className={`settings-row-desc ${draft.variantExportFolder ? "settings-path" : ""}`.trim()}>{draft.variantExportFolder || "Not set — Variant Builder and Template Generator will ask for a folder on each export."}</div>
                                        </div>
                                        <div className="settings-row-actions">
                                          <button
                                            type="button"
                                            className="settings-mini"
                                            disabled={!isTauriRuntime}
                                            title={!isTauriRuntime ? "Choosing a folder requires the desktop app." : undefined}
                                            onClick={handleSelectVariantExportFolder}
                                          >
                                            Browse
                                          </button>
                                        {draft.variantExportFolder && (
                                          <button
                                            type="button"
                                            className="settings-mini is-danger"
                                            onClick={() => setDraft((p) => ({ ...p, variantExportFolder: "" }))}
                                          >
                                            Clear
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    <div className="settings-row">
                                      <div className="settings-row-label">
                                        <div className="settings-row-title">Template export format</div>
                                        <div className="settings-row-desc">File format written by Template Generator when saving or auto-saving templates</div>
                                      </div>
                                    <div className="settings-seg" role="radiogroup" aria-label="Template export format">
                                        <button
                                          type="button"
                                          role="radio"
                                          aria-checked={draft.autoTemplateExportFormat === "psd"}
                                          className={`settings-seg-btn ${draft.autoTemplateExportFormat === "psd" ? "is-on" : ""}`}
                                          onClick={() => setDraft((p) => ({ ...p, autoTemplateExportFormat: "psd" }))}
                                        >
                                          PSD
                                        </button>
                                        <button
                                          type="button"
                                          role="radio"
                                          aria-checked={draft.autoTemplateExportFormat === "png"}
                                          className={`settings-seg-btn ${draft.autoTemplateExportFormat === "png" ? "is-on" : ""}`}
                                          onClick={() => setDraft((p) => ({ ...p, autoTemplateExportFormat: "png" }))}
                                        >
                                          PNG
                                        </button>
                                        <button
                                          type="button"
                                          role="radio"
                                          aria-checked={draft.autoTemplateExportFormat === "psd_png"}
                                          className={`settings-seg-btn ${draft.autoTemplateExportFormat === "psd_png" ? "is-on" : ""}`}
                                          onClick={() => setDraft((p) => ({ ...p, autoTemplateExportFormat: "psd_png" }))}
                                        >
                                          PSD + PNG
                                        </button>
                                      </div>
                                    </div>

                                    <div className="settings-row">
                                      <div className="settings-row-label">
                                        <div className="settings-row-title">Overwrite existing files</div>
                                        <div className="settings-row-desc">Overwrite files with the same name without asking during angle captures, variant exports, EUP shots, and EUP thumbnails</div>
                                      </div>
                                      <Toggle
                                        checked={draft.replaceExports === true}
                                        onChange={(v) => setDraft((p) => ({ ...p, replaceExports: v }))}
                                        ariaLabel="Overwrite existing files without asking"
                                      />
                                    </div>
                                  </section>

                                  <section className="settings-panel">
                                    <div className="settings-panel-title">Captures</div>
                                    <div className="settings-row">
                                      <div className="settings-row-label">
                                        <div className="settings-row-title">Capture size</div>
                                        <div className="settings-row-desc">Resolution for multi-angle captures and Save this view. Window matches your current viewport; Multi lineups always use Window.</div>
                                      </div>
                                      <Select value={draft.captureSize} onValueChange={(value) => setDraft((p) => ({ ...p, captureSize: value }))}>
                                        <SelectTrigger className="settings-select" aria-label="Capture size"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                          {CAPTURE_SIZES.map((size) => (
                                            <SelectItem key={size.id} value={size.id}>{size.label}</SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                    </div>
                                    <div className="settings-row">
                                      <div className="settings-row-label">
                                        <div className="settings-row-title">Capture angles</div>
                                        <div className="settings-row-desc">Camera angles pre-selected when you open a new Vehicle or EUP workspace</div>
                                      </div>
                                      <div className="settings-chips" role="group" aria-label="Default capture angles">
                                        {CAPTURE_ANGLES.map((angle) => {
                                          const on = draft.captureAngles.includes(angle.key);
                                          const last = on && draft.captureAngles.length === 1;
                                          return (
                                            <button
                                              key={angle.key}
                                              type="button"
                                              aria-pressed={on}
                                              aria-disabled={last || undefined}
                                              title={last ? "At least one angle stays on" : undefined}
                                              className={`settings-chip ${on ? "is-on" : ""}`}
                                              onClick={() => {
                                                if (last) return;
                                                setDraft((p) => ({
                                                  ...p,
                                                  captureAngles: normalizeCaptureAngles(
                                                    on ? p.captureAngles.filter((key) => key !== angle.key) : [...p.captureAngles, angle.key],
                                                  ),
                                                }));
                                              }}
                                            >
                                              {angle.label}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                    <div className="settings-row">
                                      <div className="settings-row-label">
                                        <div className="settings-row-title">Capture framing</div>
                                        <div className="settings-row-desc">Starting zoom for multi-angle captures in new workspaces. Higher zooms closer; lower pulls back (default 1.00×).</div>
                                      </div>
                                      <div className="settings-slider-field">
                                        <input
                                          type="range"
                                          className="settings-slider"
                                          min={CAPTURE_ZOOM_MIN}
                                          max={CAPTURE_ZOOM_MAX}
                                          step={0.02}
                                          value={draft.captureZoom}
                                          aria-label="Default capture framing"
                                          onChange={(e) => setDraft((p) => ({ ...p, captureZoom: normalizeCaptureZoom(e.target.value) }))}
                                        />
                                        <span className="settings-slider-value">{draft.captureZoom.toFixed(2)}×</span>
                                      </div>
                                    </div>
                                    <div className="settings-row">
                                      <div className="settings-row-label">
                                        <div className="settings-row-title">Photo Mode size</div>
                                        <div className="settings-row-desc">Starting canvas resolution for new Photo Mode scenes. Saved scenes keep their own size.</div>
                                      </div>
                                      <Select value={draft.photoOutput} onValueChange={(value) => setDraft((p) => ({ ...p, photoOutput: value }))}>
                                        <SelectTrigger className="settings-select" aria-label="Photo Mode output size"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                          {OUTPUT_PRESETS.map((preset) => (
                                            <SelectItem key={preset.id} value={preset.id}>{preset.label}</SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                    </div>
                                  </section>

                                <section className="settings-panel">
                                  <div className="settings-panel-title">Reset</div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Reset all settings</div>
                                      <div className="settings-row-desc">
                                        {confirmReset
                                          ? "Confirm reset? Every setting and keyboard shortcut across all sections will return to its default."
                                          : "Restore every setting and keyboard shortcut to its default. Saved projects, your GTA V location, and files on disk are not touched."}
                                      </div>
                                    </div>
                                    {confirmReset ? (
                                      <div className="settings-row-actions" role="group" aria-label="Confirm reset">
                                        <button type="button" className="settings-mini" onClick={cancelReset} autoFocus>
                                          Cancel
                                        </button>
                                        <button type="button" className="settings-mini is-danger is-solid" onClick={performReset}>
                                          Reset all
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        ref={resetButtonRef}
                                        type="button"
                                        className="settings-mini is-danger"
                                        onClick={() => setConfirmReset(true)}
                                      >
                                        Reset all
                                      </button>
                                    )}
                                  </div>
                                </section>
                              </div>
                            ) : null}

                            {/* ─── Viewer ─── */}
                            {activeSection === "viewer" ? (
                              <div className="settings-stack">
                                <section className="settings-panel">
                                  <div className="settings-panel-title">Workspaces</div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Start in exterior only</div>
                                      <div className="settings-row-desc">Open new Vehicle workspaces with the interior, glass, and wheels hidden. You can still toggle this on the camera bar per workspace.</div>
                                    </div>
                                    <Toggle
                                      checked={draft.liveryExteriorOnly === true}
                                      onChange={(v) => setDraft((p) => ({ ...p, liveryExteriorOnly: v }))}
                                      ariaLabel="Start new Vehicle workspaces in Exterior Only"
                                    />
                                  </div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Auto-load EUP textures</div>
                                      <div className="settings-row-desc">When you open a clothing model in EUP mode, automatically load the matching _diff_ .ytd texture beside it. Textures you pick yourself are never overwritten.</div>
                                    </div>
                                    <Toggle
                                      checked={draft.eupAutoTextures !== false}
                                      onChange={(v) => setDraft((p) => ({ ...p, eupAutoTextures: v }))}
                                      ariaLabel="Auto-load a clothing model's own textures in EUP"
                                    />
                                  </div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Standard model warning</div>
                                      <div className="settings-row-desc">Warn when you open a standard vehicle .yft instead of its _hi.yft, and offer to switch if the _hi file is in the same folder. Up close, GTA V renders the _hi model.</div>
                                    </div>
                                    <Toggle
                                      checked={draft.warnStandardModel !== false}
                                      onChange={(v) => setDraft((p) => ({ ...p, warnStandardModel: v }))}
                                      ariaLabel="Warn when a vehicle model isn't the _hi model"
                                    />
                                  </div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Camera presets in the panel</div>
                                      <div className="settings-row-desc">Move the Front, Rear, Side, 3/4, and Top camera buttons into the side panel in Vehicle, EUP, Multi, and Sirens. Axis rotation buttons stay on the bottom bar.</div>
                                    </div>
                                    <Toggle
                                      checked={draft.cameraControlsInPanel}
                                      onChange={(v) => setDraft((p) => ({ ...p, cameraControlsInPanel: v }))}
                                      ariaLabel="Toggle panel camera controls"
                                    />
                                  </div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Variant Builder layers at the bottom</div>
                                      <div className="settings-row-desc">Place the Variant Builder layers panel below the 3D viewport instead of on the right</div>
                                    </div>
                                    <Toggle
                                      checked={draft.legacyLayersLayout}
                                      onChange={(v) => setDraft((p) => ({ ...p, legacyLayersLayout: v }))}
                                      ariaLabel="Toggle legacy layers layout"
                                    />
                                  </div>
                                </section>

                                <section className="settings-panel">
                                  <div className="settings-panel-title">Camera and detail</div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Preview detail</div>
                                      <div className="settings-row-desc">3D rendering sharpness on high-DPI or scaled displays. Performance keeps orbiting smoother; Sharp renders finer edges using more GPU.</div>
                                    </div>
                                    <div className="settings-seg" role="radiogroup" aria-label="Preview detail">
                                      {PREVIEW_DETAIL_LEVELS.map((level) => (
                                        <button
                                          key={level.id}
                                          type="button"
                                          role="radio"
                                          aria-checked={draft.previewDetail === level.id}
                                          className={`settings-seg-btn ${draft.previewDetail === level.id ? "is-on" : ""}`}
                                          onClick={() => setDraft((p) => ({ ...p, previewDetail: level.id }))}
                                        >
                                          {level.label}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Zoom toward cursor</div>
                                      <div className="settings-row-desc">Scroll-wheel zoom moves toward the point under your mouse cursor instead of the centre of the viewport</div>
                                    </div>
                                    <Toggle
                                      checked={draft.zoomToCursor === true}
                                      onChange={(v) => setDraft((p) => ({ ...p, zoomToCursor: v }))}
                                      ariaLabel="Zoom toward cursor"
                                    />
                                  </div>
                                </section>

                                <section className="settings-panel">
                                  <div className="settings-panel-title">Render effects</div>
                                  <p className="settings-panel-description">
                                    Shared across Vehicle, EUP, Multi, and Sirens tabs. EUP Studio, Prop Studio, and Photo Mode save their own effects per workspace.
                                  </p>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">3D grid</div>
                                      <div className="settings-row-desc">Show the floor reference grid on the workbench (hidden in Showroom)</div>
                                    </div>
                                    <Toggle
                                      checked={draft.showGrid}
                                      onChange={(v) => setDraft((p) => ({ ...p, showGrid: v }))}
                                      ariaLabel="Toggle 3D grid"
                                    />
                                  </div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Ground shadows</div>
                                      <div className="settings-row-desc">Cast a floor shadow under the model on the workbench. Showroom always includes shadows.</div>
                                    </div>
                                    <Toggle
                                      checked={draft.showShadows}
                                      onChange={(v) => setDraft((p) => ({ ...p, showShadows: v }))}
                                      ariaLabel="Toggle ground shadows"
                                    />
                                  </div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Ambient occlusion</div>
                                      <div className="settings-row-desc">Add soft contact shading in creases, panel gaps, and wheel wells. Uses more GPU while orbiting.</div>
                                    </div>
                                    <Toggle
                                      checked={draft.ambientOcclusion}
                                      onChange={(v) => setDraft((p) => ({ ...p, ambientOcclusion: v }))}
                                      ariaLabel="Toggle ambient occlusion"
                                    />
                                  </div>
                                </section>
                              </div>
                            ) : null}

                            {/* ─── Hotkeys ─── */}
                            {activeSection === "hotkeys" ? (
                              <div className="settings-stack">
                                {Object.entries(HOTKEY_CATEGORIES).map(([categoryId, category]) => (
                                  <section key={categoryId} className="settings-panel">
                                    <div className="settings-panel-title">{category.label}</div>
                                    {category.actions.flatMap((action) => [
                                      <div key={action} className="settings-row settings-hotkey-row">
                                        <div className="settings-row-label">
                                          <div className="settings-row-title">{HOTKEY_LABELS[action]}</div>
                                          {duplicateHotkeys[action] ? (
                                            <div className="settings-row-desc">
                                              Also assigned to {duplicateHotkeys[action].map((other) => HOTKEY_LABELS[other]).join(", ")}
                                            </div>
                                          ) : null}
                                        </div>
                                        <HotkeyInput
                                          value={hotkeysDraft[action]}
                                          pending={pendingConflict?.action === action ? pendingConflict.hotkey : null}
                                          onChange={(hotkey) => updateHotkey(action, hotkey)}
                                          onClear={() => clearHotkey(action)}
                                        />
                                      </div>,
                                      pendingConflict?.action === action ? (
                                        <div key={`${action}-conflict`} className="settings-callout is-warning" role="alert">
                                          <AlertTriangle className="settings-callout-icon" aria-hidden="true" />
                                          <div className="settings-callout-copy">
                                            <div className="settings-callout-title">
                                              {formatHotkey(pendingConflict.hotkey)} is already assigned to {HOTKEY_LABELS[pendingConflict.other]}
                                            </div>
                                            <div className="settings-callout-text">
                                              {hotkeysDraft[action]?.key
                                                ? `Swap gives ${HOTKEY_LABELS[pendingConflict.other]} ${formatHotkey(hotkeysDraft[action])} and assigns ${formatHotkey(pendingConflict.hotkey)} here.`
                                                : `Swap moves ${formatHotkey(pendingConflict.hotkey)} here and clears the shortcut from ${HOTKEY_LABELS[pendingConflict.other]}.`}
                                            </div>
                                          </div>
                                          <div className="settings-callout-actions">
                                            <button type="button" className="cx-btn is-primary" onClick={swapHotkey}>
                                              Swap
                                            </button>
                                            <button type="button" className="cx-btn is-quiet" onClick={() => setHotkeyConflict(null)}>
                                              Cancel
                                            </button>
                                          </div>
                                        </div>
                                      ) : null,
                                    ])}
                                  </section>
                                ))}
                                <div className="settings-hotkey-foot">
                                  <div className="settings-row-desc">Click any shortcut box, then press a new key combination. Press Esc to cancel, or hover and click × to clear it.</div>
                                  <button type="button" className="settings-mini" onClick={resetAllHotkeys}>
                                    Restore default shortcuts
                                  </button>
                                </div>
                              </div>
                            ) : null}

                            {/* ─── Appearance (Design) ─── */}
                            {activeSection === "appearance" ? (
                              <div className="settings-appearance-stack">
                                <section className="settings-panel settings-theme-panel">
                                  <div className="settings-panel-title">Colour scheme</div>
                                  <div className="settings-theme-grid" role="group" aria-label="Colour scheme">
                                    {THEME_OPTIONS.map((option) => (
                                      <ThemeChoice
                                        key={option.id}
                                        option={option}
                                        selected={draft.colorScheme === option.id}
                                        onSelect={selectColorScheme}
                                      />
                                    ))}
                                  </div>
                                </section>

                                <section className="settings-panel settings-preset-panel">
                                  <div className="settings-panel-heading-row">
                                    <div>
                                      <div className="settings-panel-title">Studio palette</div>
                                      <p className="settings-panel-description">
                                        Choose a colour palette for the entire interface. Every palette supports both Light and Dark mode.
                                      </p>
                                    </div>
                                    <span className="settings-panel-count">{THEME_PRESETS.length} presets</span>
                                  </div>
                                  <fieldset className="settings-preset-grid">
                                    <legend className="sr-only">Studio palette</legend>
                                    {THEME_PRESETS.map((option) => (
                                      <ThemePresetChoice
                                        key={option.id}
                                        option={option}
                                        scheme={resolveColorScheme(draft.colorScheme)}
                                        selected={draft.themePreset === option.id}
                                        onSelect={selectThemePreset}
                                      />
                                    ))}
                                  </fieldset>
                                </section>

                                <section className="settings-panel">
                                  <div className="settings-panel-title">3D stage</div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Showroom tone</div>
                                      <div className="settings-row-desc">Choose whether the showroom floor and backdrop follow your theme or stay fixed in Dark or Light. Photo Mode keeps its own scene.</div>
                                    </div>
                                    <div className="settings-seg" role="radiogroup" aria-label="Showroom tone">
                                      {[
                                        ["theme", "Match theme"],
                                        ["dark", "Dark"],
                                        ["light", "Light"],
                                      ].map(([value, label]) => (
                                        <button
                                          key={value}
                                          type="button"
                                          role="radio"
                                          aria-checked={(draft.stageTone || "theme") === value}
                                          className={`settings-seg-btn ${(draft.stageTone || "theme") === value ? "is-on" : ""}`}
                                          onClick={() => setDraft((p) => ({ ...p, stageTone: value }))}
                                        >
                                          {label}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </section>

                                <section className="settings-panel">
                                  <div className="settings-panel-title">Window</div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Window controls</div>
                                      <div className="settings-row-desc">Button style for minimise, maximise, and close in the top-right corner</div>
                                    </div>
                                    <div className="settings-seg" role="radiogroup" aria-label="Window controls">
                                      <button
                                        type="button"
                                        role="radio"
                                        aria-checked={draft.windowControlsStyle !== "mac"}
                                        className={`settings-seg-btn ${draft.windowControlsStyle !== "mac" ? "is-on" : ""}`}
                                        onClick={() => setDraft((p) => ({ ...p, windowControlsStyle: "windows" }))}
                                      >
                                        Windows
                                      </button>
                                      <button
                                        type="button"
                                        role="radio"
                                        aria-checked={draft.windowControlsStyle === "mac"}
                                        className={`settings-seg-btn ${draft.windowControlsStyle === "mac" ? "is-on" : ""}`}
                                        onClick={() => setDraft((p) => ({ ...p, windowControlsStyle: "mac" }))}
                                      >
                                        macOS dots
                                      </button>
                                    </div>
                                  </div>
                                </section>

                                <section className="settings-panel">
                                  <div className="settings-panel-title">Motion and hints</div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Reduce motion</div>
                                      <div className="settings-row-desc">Disable interface animations and camera glides, or follow your Windows setting</div>
                                    </div>
                                    <div className="settings-seg" role="radiogroup" aria-label="Reduce motion">
                                      {[
                                        ["system", "Follow system"],
                                        ["always", "Always reduce"],
                                      ].map(([value, label]) => (
                                        <button
                                          key={value}
                                          type="button"
                                          role="radio"
                                          aria-checked={draft.reduceMotion === value}
                                          className={`settings-seg-btn ${draft.reduceMotion === value ? "is-on" : ""}`}
                                          onClick={() => setDraft((p) => ({ ...p, reduceMotion: value }))}
                                        >
                                          {label}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Show shortcut keys</div>
                                      <div className="settings-row-desc">Show keyboard shortcut badges next to actions on Home, menus, and toolbars. Shortcuts still work when hidden.</div>
                                    </div>
                                    <Toggle
                                      checked={draft.showKeycaps !== false}
                                      onChange={(v) => setDraft((p) => ({ ...p, showKeycaps: v }))}
                                      ariaLabel="Show shortcut keys"
                                    />
                                  </div>
                                </section>

                                <section className="settings-panel">
                                  <div className="settings-panel-title">Starting colours</div>
                                  <p className="settings-panel-description">
                                    Default colours used when opening new viewers or building UV templates.
                                  </p>
                                   <div className="settings-color-grid">
                                    <ColorField
                                      label="Base body"
                                      desc="Default paint colour on unpainted models"
                                      value={draft.bodyColor}
                                      onChange={(value) => setDraft((p) => ({ ...p, bodyColor: value }))}
                                      onReset={() => setDraft((p) => ({ ...p, bodyColor: BUILT_IN_DEFAULTS.bodyColor }))}
                                    />
                                    <ColorField
                                      label="Base background"
                                      desc="Workbench viewport background outside Showroom"
                                      value={draft.backgroundColor}
                                      onChange={(value) => setDraft((p) => ({ ...p, backgroundColor: value }))}
                                      onReset={() => setDraft((p) => ({ ...p, backgroundColor: BUILT_IN_DEFAULTS.backgroundColor }))}
                                    />
                                    <ColorField
                                      label="Auto template fill"
                                      desc="Fill colour for UV mesh islands in Template Generator"
                                      value={draft.autoTemplateColor}
                                      onChange={(value) => setDraft((p) => ({ ...p, autoTemplateColor: value }))}
                                      onReset={() => setDraft((p) => ({ ...p, autoTemplateColor: BUILT_IN_DEFAULTS.autoTemplateColor }))}
                                    />
                                    <ColorField
                                      label="Auto template background"
                                      desc="Canvas colour behind UV islands in Template Generator"
                                      value={draft.autoTemplateBackgroundColor}
                                      onChange={(value) => setDraft((p) => ({ ...p, autoTemplateBackgroundColor: value }))}
                                      onReset={() =>
                                        setDraft((p) => ({
                                          ...p,
                                          autoTemplateBackgroundColor: BUILT_IN_DEFAULTS.autoTemplateBackgroundColor,
                                        }))
                                      }
                                    />
                                  </div>
                                </section>
                              </div>
                            ) : null}

                            {/* ─── Studio defaults ─── */}
                            {activeSection === "studio" ? (
                              <StudioDefaultsSettings value={draft} onChange={updateStudioDefaults} />
                            ) : null}

                            {/* ─── Watermark ─── */}
                            {activeSection === "watermark" ? (
                              <WatermarkSettings value={draft.watermark} onChange={updateWatermark} />
                            ) : null}

                            {activeSection === "privacy" ? (
                              <div className="settings-stack">
                                <UsageStatsSettings
                                  enabled={draft.usageStats !== false}
                                  onChange={(v) => setDraft((p) => ({ ...p, usageStats: v }))}
                                />
                              </div>
                            ) : null}

                            {/* ─── About ─── */}
                            {activeSection === "about" ? (
                              <div className="settings-about-stack">
                                <section className="settings-about-intro" aria-labelledby="settings-about-product">
                                  <img src={cortexLogo} alt="" className="settings-about-logo" draggable={false} />
                                  <div className="settings-about-copy">
                                    <h3 className="settings-about-product cx-display" id="settings-about-product">Cortex Studio</h3>
                                    <p>Windows-first vehicle, EUP, prop, and audio studio for GTA V and FiveM.</p>
                                  </div>
                                  <div className="settings-about-version-block">
                                    <span>Installed version</span>
                                    <strong>v{getAppVersion()}</strong>
                                  </div>
                                </section>

                                {/* ─── Update Panel ─── */}
                                <section className="settings-panel settings-update-panel">
                                  <div className="settings-panel-title">Updates</div>

                                  {!updater.available ? (() => {
                                    const status = describeUpdateStatus(updater, draft.autoCheckUpdates !== false);
                                    const { Icon } = status;
                                    return (
                                      <div className={`settings-row settings-update-status is-${status.tone}`}>
                                        <div className="settings-row-label" role="status">
                                          <div className="settings-row-title settings-status-title">
                                            {Icon && status.tone === "busy" && !prefersReducedMotion ? (
                                              <motion.span
                                                className="settings-status-spin"
                                                animate={{ rotate: 360 }}
                                                transition={{ repeat: Infinity, duration: 1, ease: "linear" }}
                                              >
                                                <Icon className="settings-status-icon" aria-hidden="true" />
                                              </motion.span>
                                            ) : Icon ? (
                                              <Icon className="settings-status-icon" aria-hidden="true" />
                                            ) : null}
                                            {status.title}
                                          </div>
                                          {status.desc ? <div className="settings-row-desc">{status.desc}</div> : null}
                                        </div>
                                        <button
                                          type="button"
                                          className="settings-mini settings-about-action"
                                          onClick={updater.checking ? undefined : updater.checkNow}
                                          aria-disabled={updater.checking || undefined}
                                        >
                                          <RefreshCw aria-hidden="true" />
                                          {status.actionLabel}
                                        </button>
                                      </div>
                                    );
                                  })() : null}

                                  {/* Update available */}
                                  {updater.available ? (
                                    <div className="settings-update-available">
                                      <div
                                        className={`settings-row settings-update-available-header${
                                          updater.installing ? "" : updater.error ? " is-error" : updater.downloaded || updater.installed ? " is-ready" : ""
                                        }`}
                                      >
                                        <div className="settings-row-label" role="status">
                                          <div className="settings-row-title settings-status-title">
                                            {updater.installing && !prefersReducedMotion ? (
                                              <motion.span
                                                className="settings-status-spin"
                                                animate={{ rotate: 360 }}
                                                transition={{ repeat: Infinity, duration: 1, ease: "linear" }}
                                              >
                                                <Loader className="settings-status-icon" aria-hidden="true" />
                                              </motion.span>
                                            ) : updater.installing ? (
                                              <Loader className="settings-status-icon" aria-hidden="true" />
                                            ) : updater.error ? (
                                              <AlertCircle className="settings-status-icon" aria-hidden="true" />
                                            ) : updater.downloaded || updater.installed ? (
                                              <CheckCircle2 className="settings-status-icon" aria-hidden="true" />
                                            ) : (
                                              <Download className="settings-status-icon" aria-hidden="true" />
                                            )}
                                            {updater.installing
                                              ? `Installing v${updater.latest}`
                                              : updater.error && !updater.installed
                                                ? `Update failed: v${updater.latest}`
                                                : `Update available: v${updater.latest}`}
                                          </div>
                                          <div className="settings-row-desc">
                                            {updater.installing
                                              ? "Updating and reopening Cortex Studio…"
                                              : updater.error
                                                ? updater.error
                                                : updater.installed
                                                  ? "Installed. Restart Cortex Studio to finish."
                                                  : updater.downloaded
                                                    ? "Downloaded and ready to install"
                                                    : "Downloading in the background…"}
                                          </div>
                                        </div>
                                        {!updater.installing && (updater.downloaded || updater.installed) ? (
                                          <button
                                            type="button"
                                            className={`settings-mini settings-about-action${updater.error ? "" : " is-primary"}`}
                                            onClick={updater.install}
                                          >
                                            <RotateCcw aria-hidden="true" />
                                            {updater.installed ? "Restart" : updater.error ? "Retry update" : "Restart to update"}
                                          </button>
                                        ) : updater.error && !updater.downloading ? (
                                          <button
                                            type="button"
                                            className="settings-mini settings-about-action"
                                            onClick={updater.download}
                                          >
                                            <Download aria-hidden="true" />
                                            Retry download
                                          </button>
                                        ) : null}
                                      </div>

                                      {updater.downloading ? (
                                        <div
                                          className="settings-update-progress"
                                          role="progressbar"
                                          aria-label={`Downloading Cortex Studio v${updater.latest}`}
                                          aria-valuemin={0}
                                          aria-valuemax={100}
                                          aria-valuenow={updater.progressKnown ? updater.progressPercent : undefined}
                                          aria-valuetext={updater.progressKnown ? `${updater.progressPercent}% downloaded` : "Downloading update"}
                                        >
                                          <div className="settings-update-progress-track">
                                            <div
                                              className={`settings-update-progress-fill ${updater.progressKnown ? "" : "is-indeterminate"}`.trim()}
                                              style={{ width: updater.progressKnown ? `${updater.progressPercent}%` : "38%" }}
                                            />
                                          </div>
                                          <span className="settings-update-progress-pct">
                                            {updater.progressKnown ? `${updater.progressPercent}%` : "···"}
                                          </span>
                                        </div>
                                      ) : null}

                                      {updater.notes ? (
                                        <div className="settings-update-notes">
                                          <div className="cx-label settings-update-notes-label">Release notes</div>
                                          <div className="settings-update-notes-body">{updater.notes}</div>
                                        </div>
                                      ) : null}
                                    </div>
                                  ) : null}

                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Check automatically</div>
                                      <div className="settings-row-desc">Check for new versions every 30 minutes and download updates in the background</div>
                                    </div>
                                    <Toggle
                                      checked={draft.autoCheckUpdates !== false}
                                      onChange={(v) => setDraft((p) => ({ ...p, autoCheckUpdates: v }))}
                                      ariaLabel="Check for updates automatically"
                                    />
                                  </div>
                                </section>

                                <section className="settings-panel">
                                  <div className="settings-panel-title">Release notes</div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Changelog</div>
                                      <div className="settings-row-desc">
                                        View every release and what changed on one timeline.{hasNotesForAppVersion() && !hasSeenWhatsNew() ? " This version has notes you haven't read." : ""}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      className="settings-mini settings-about-action"
                                      onClick={() => {
                                        closeSettings();
                                        setTimeout(() => onOpenReleaseNotes?.(), 220);
                                      }}
                                    >
                                      <Sparkles aria-hidden="true" />
                                      Open changelog
                                    </button>
                                  </div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Show after updates</div>
                                      <div className="settings-row-desc">Automatically open What's New once after Cortex Studio installs an update</div>
                                    </div>
                                    <Toggle
                                      checked={draft.showWhatsNewOnUpdate !== false}
                                      onChange={(v) => setDraft((p) => ({ ...p, showWhatsNewOnUpdate: v }))}
                                      ariaLabel="Show the changelog after updates"
                                    />
                                  </div>
                                </section>

                                <section className="settings-panel">
                                  <div className="settings-panel-title">Feedback</div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Send feedback</div>
                                      <div className="settings-row-desc">Submit a bug report or feature request directly to the Cortex Labs issue tracker</div>
                                    </div>
                                    <div className="settings-row-actions">
                                      <button
                                        type="button"
                                        className="settings-mini"
                                        onClick={() => openFromSettings("cortex:open-feedback", { type: "bug" })}
                                      >
                                        <Bug aria-hidden="true" />
                                        Report a bug
                                      </button>
                                      <button
                                        type="button"
                                        className="settings-mini"
                                        onClick={() => openFromSettings("cortex:open-feedback", { type: "feature" })}
                                      >
                                        <Lightbulb aria-hidden="true" />
                                        Request a feature
                                      </button>
                                    </div>
                                  </div>
                                  <div className="settings-row">
                                    <div className="settings-row-label">
                                      <div className="settings-row-title">Attach console logs by default</div>
                                      <div className="settings-row-desc">Pre-check recent app diagnostic logs on bug reports. You can still uncheck this before sending.</div>
                                    </div>
                                    <Toggle
                                      checked={draft.feedbackIncludeLogs === true}
                                      onChange={(v) => setDraft((p) => ({ ...p, feedbackIncludeLogs: v }))}
                                      ariaLabel="Attach console logs to bug reports by default"
                                    />
                                  </div>
                                </section>
                              </div>
                            ) : null}
                        </div>
                      </main>
                    </motion.div>
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>,
            document.body,
          )
        : null}
    </div>
  );
}
