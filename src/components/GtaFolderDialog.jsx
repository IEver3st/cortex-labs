import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, FileSearch, FolderOpen, RefreshCw, X } from "lucide-react";
import {
  OPEN_GTA_FOLDER_DIALOG_EVENT,
  describeGtaFolderStatus,
  fetchGtaFolderStatus,
  updateGtaFolder,
} from "../lib/gta-folder";
import "./GtaFolderDialog.css";

const LAUNCHER_TIPS = [
  {
    launcher: "Steam",
    steps: "Right-click Grand Theft Auto V Legacy → Manage → Browse local files.",
  },
  {
    launcher: "Epic Games",
    steps: "Usually C:\\Program Files\\Epic Games\\GTAV or your Epic library folder.",
  },
  {
    launcher: "Rockstar",
    steps: "Rockstar Games Launcher → Settings → Grand Theft Auto V → View installation folder.",
  },
];

/**
 * Guided GTA V Legacy folder picker mounted once at the Shell level.
 * Triggered from Settings → System or from any "Select GTA V folder" recovery
 * action when ped assets, game vehicles, plates, or shared textures fail to find
 * the game install.
 */
export default function GtaFolderDialog({ isTauriRuntime }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [validation, setValidation] = useState(null);
  const [pickError, setPickError] = useState("");
  const dialogRef = useRef(null);
  const openerRef = useRef(null);

  const refreshStatus = useCallback(async () => {
    if (!isTauriRuntime) return;
    setLoading(true);
    setPickError("");
    try {
      const next = await fetchGtaFolderStatus(invoke);
      setStatus(next);
    } catch (error) {
      setPickError(String(error?.message || error || "Couldn't check your GTA V installation."));
    } finally {
      setLoading(false);
    }
  }, [isTauriRuntime]);

  const close = useCallback(() => {
    setOpen(false);
    setValidation(null);
    setPickError("");
    requestAnimationFrame(() => openerRef.current?.focus?.());
  }, []);

  useEffect(() => {
    const handleOpen = () => {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setValidation(null);
      setPickError("");
      setOpen(true);
    };
    window.addEventListener(OPEN_GTA_FOLDER_DIALOG_EVENT, handleOpen);
    return () => window.removeEventListener(OPEN_GTA_FOLDER_DIALOG_EVENT, handleOpen);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    if (isTauriRuntime) refreshStatus();
    const timer = requestAnimationFrame(() => dialogRef.current?.focus());
    const onKeyDown = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelAnimationFrame(timer);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, isTauriRuntime, refreshStatus, close]);

  const applyPath = useCallback(
    async (candidatePath) => {
      if (!isTauriRuntime) return;
      setBusy(true);
      setPickError("");
      try {
        const outcome = await updateGtaFolder(invoke, candidatePath);
        if (outcome?.status) setStatus(outcome.status);
        if (outcome?.saved) {
          setValidation(null);
          close();
        } else if (outcome?.validation) {
          setValidation(outcome.validation);
        }
      } catch (error) {
        setPickError(String(error?.message || error || "Couldn't save that GTA V location."));
      } finally {
        setBusy(false);
      }
    },
    [isTauriRuntime, close],
  );

  const handlePickFolder = useCallback(async () => {
    if (!isTauriRuntime || busy) return;
    setPickError("");
    try {
      const selected = await openDialog({
        multiple: false,
        directory: true,
        title: "Choose your GTA V Legacy folder (contains GTA5.exe)",
        defaultPath: status?.activePath || status?.configuredPath || status?.detectedPath || undefined,
      });
      if (typeof selected === "string" && selected) {
        await applyPath(selected);
      }
    } catch (error) {
      setPickError(`Couldn't open the folder picker: ${error?.message || error}`);
    }
  }, [isTauriRuntime, busy, status, applyPath]);

  const handlePickExe = useCallback(async () => {
    if (!isTauriRuntime || busy) return;
    setPickError("");
    try {
      const selected = await openDialog({
        multiple: false,
        directory: false,
        title: "Select GTA5.exe inside your GTA V Legacy folder",
        defaultPath: status?.activePath || status?.configuredPath || status?.detectedPath || undefined,
        filters: [{ name: "GTA5.exe", extensions: ["exe"] }],
      });
      if (typeof selected === "string" && selected) {
        await applyPath(selected);
      }
    } catch (error) {
      setPickError(`Couldn't open the file picker: ${error?.message || error}`);
    }
  }, [isTauriRuntime, busy, status, applyPath]);

  const handleResetToAuto = useCallback(async () => {
    if (!isTauriRuntime || busy) return;
    setBusy(true);
    setValidation(null);
    setPickError("");
    try {
      const outcome = await updateGtaFolder(invoke, null);
      if (outcome?.status) setStatus(outcome.status);
    } catch (error) {
      setPickError(String(error?.message || error || "Couldn't reset the GTA V location."));
    } finally {
      setBusy(false);
    }
  }, [isTauriRuntime, busy]);

  if (!open || typeof document === "undefined") return null;

  const info = describeGtaFolderStatus(loading && !status ? null : status, { isTauriRuntime });
  const unsupported = !isTauriRuntime || status?.supported === false;

  return createPortal(
    <div
      className="gta-scrim"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={dialogRef}
        className="gta-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="gta-dialog-title"
        aria-describedby="gta-dialog-desc"
        tabIndex={-1}
      >
        <header className="gta-head">
          <div className="gta-head-copy">
            <h2 id="gta-dialog-title" className="cx-display gta-title">
              GTA V location
            </h2>
            <p id="gta-dialog-desc" className="gta-lead">
              Choose your GTA V Legacy folder (the one with <code className="gta-code">GTA5.exe</code>) so Cortex can load peds, vehicles, plates, animations, and shared textures.
            </p>
          </div>
          <button
            type="button"
            className="cx-icon-btn"
            onClick={close}
            aria-label="Close"
            title="Close (Esc)"
          >
            <X aria-hidden="true" />
          </button>
        </header>

        <div className="gta-body custom-scrollbar">
          <div className={`gta-status is-${info.tone}`} role="status">
            <span className="gta-dot" aria-hidden="true" />
            <div className="gta-status-copy">
              <div className="gta-status-title">{info.title}</div>
              {info.path ? (
                <div className="gta-path" title={info.path}>
                  {info.path}
                </div>
              ) : null}
              {info.needsAction || !info.path ? (
                <p className="gta-status-desc">{info.description}</p>
              ) : null}
              {info.suggestedPath ? (
                <div className="gta-suggest">
                  <span className="gta-path" title={info.suggestedPath}>
                    {info.suggestedPath}
                  </span>
                  <button
                    type="button"
                    className="cx-btn is-primary gta-btn-sm"
                    disabled={busy}
                    onClick={() => applyPath(info.suggestedPath)}
                  >
                    {info.suggestedLabel}
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          {validation ? (
            <div
              className={`gta-callout ${validation.suggestedPath ? "is-caution" : "is-error"}`}
              role="alert"
            >
              <AlertTriangle className="gta-callout-icon" aria-hidden="true" />
              <div className="gta-callout-copy">
                <p className="gta-callout-text">{validation.message}</p>
                {validation.suggestedPath ? (
                  <div className="gta-suggest">
                    <span className="gta-path" title={validation.suggestedPath}>
                      {validation.suggestedPath}
                    </span>
                    <button
                      type="button"
                      className="cx-btn is-primary gta-btn-sm"
                      disabled={busy}
                      onClick={() => applyPath(validation.suggestedPath)}
                    >
                      Use this folder
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {pickError ? (
            <div className="gta-callout is-error" role="alert">
              <AlertTriangle className="gta-callout-icon" aria-hidden="true" />
              <div className="gta-callout-copy">
                <p className="gta-callout-text">{pickError}</p>
              </div>
            </div>
          ) : null}

          <div className="gta-actions">
            <button
              type="button"
              className="cx-btn is-primary"
              disabled={unsupported || busy}
              title={unsupported ? "Choosing a GTA V folder requires the Windows desktop app." : "Pick your GTA V Legacy installation folder"}
              onClick={handlePickFolder}
            >
              <FolderOpen aria-hidden="true" />
              Choose GTA V folder…
            </button>
            <button
              type="button"
              className="cx-btn"
              disabled={unsupported || busy}
              title={unsupported ? "Picking GTA5.exe requires the Windows desktop app." : "Select GTA5.exe directly if Windows hides files in the folder picker"}
              onClick={handlePickExe}
            >
              <FileSearch aria-hidden="true" />
              Pick GTA5.exe…
            </button>
            <button
              type="button"
              className="cx-btn is-quiet"
              disabled={unsupported || busy || loading}
              title="Scan Steam, Epic Games, Rockstar, and FiveM again"
              onClick={refreshStatus}
            >
              <RefreshCw className={loading ? "gta-spin" : ""} aria-hidden="true" />
              Re-detect
            </button>
          </div>

          <section className="gta-help" aria-label="Where to find your GTA V folder">
            <div className="cx-label">Where to find it</div>
            <dl className="gta-tips">
              {LAUNCHER_TIPS.map((tip) => (
                <div className="gta-tip" key={tip.launcher}>
                  <dt>{tip.launcher}</dt>
                  <dd>{tip.steps}</dd>
                </div>
              ))}
            </dl>
            <p className="gta-note">
              Needs <strong>GTA V Legacy</strong> (<code className="gta-code">GTA5.exe</code>), the same install FiveM uses — not GTA V Enhanced. Cortex only reads game files and never modifies your install.
            </p>
          </section>
        </div>

        <footer className="gta-foot">
          {info.canReset ? (
            <button
              type="button"
              className="cx-btn is-quiet gta-reset"
              disabled={busy}
              onClick={handleResetToAuto}
            >
              Reset to auto-detect
            </button>
          ) : null}
          <div className="gta-foot-right">
            <button type="button" className="settings-secondary" onClick={close}>
              Close
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
