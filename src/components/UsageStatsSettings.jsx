import { useEffect, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { Toggle } from "./ui/toggle";
import { USAGE_CHANGED_EVENT, holdUsageStats, resetUsageInstallId, usageInstallId, usageStatsAvailable } from "../lib/usage";

const USAGE_FACTS = [
  ["Sends", "A random ID created on this PC, your Cortex Studio version, and basic event counts (app opened, plus how many liveries, templates, EUP packs, photos, or siren setups you saved)."],
  ["Never sends", "Your files, filenames, folder paths, PC specs, or your Cortex account."],
  ["Kept", "Events tied to your Usage ID are kept for 400 days. Anonymous totals without the ID stay."],
];

export default function UsageStatsSettings({ enabled, onChange }) {
  const available = usageStatsAvailable();
  const [installId, setInstallId] = useState(() => (available ? usageInstallId() : null));
  const [resetFailed, setResetFailed] = useState(false);

  useEffect(() => {
    if (!available) return undefined;
    const sync = () => setInstallId(usageInstallId());
    window.addEventListener(USAGE_CHANGED_EVENT, sync);
    return () => window.removeEventListener(USAGE_CHANGED_EVENT, sync);
  }, [available]);

  useEffect(() => holdUsageStats(!enabled), [enabled]);

  const newId = () => {
    const next = resetUsageInstallId();
    setResetFailed(!next);
    if (next) setInstallId(next);
  };

  return (
    <section className="settings-panel">
      <div className="settings-panel-title">Usage stats</div>
      <div className="settings-row">
        <div className="settings-row-label">
          <div className="settings-row-title">Share usage stats</div>
          <div className="settings-row-desc">
            {available
              ? "Send anonymous launch and save counts so we know how Cortex Studio is used. Turning this off stops all counts immediately."
              : "Only the desktop app sends usage counts. This browser preview sends nothing."}
          </div>
        </div>
        <Toggle checked={enabled} onChange={onChange} ariaLabel="Share anonymous usage stats" />
      </div>
      {available ? (
        <div className="settings-row">
          <div className="settings-row-label">
            <div className="settings-row-title">Usage ID</div>
            <div className="settings-row-desc">
              {resetFailed
                ? "Couldn't save a new ID — storage may be full, so the current ID stays."
                : "A random ID made on this PC — never linked to your identity, hardware, or Cortex account. Generating a new ID counts this PC as a fresh install."}
            </div>
          </div>
          <div className="settings-row-actions">
            <code className="settings-usage-id" title={installId || ""}>{installId || "None"}</code>
            <button type="button" className="settings-mini" onClick={newId}>
              <RefreshCw aria-hidden="true" />
              New ID
            </button>
          </div>
        </div>
      ) : null}
      <div className="settings-juno-facts">
        <dl>
          {USAGE_FACTS.map(([term, text]) => (
            <div key={term}>
              <dt className="cx-label">{term}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        {available ? (
          <p className="settings-juno-legal">
            <button type="button" className="settings-juno-link" onClick={() => invoke("juno_open", { page: "privacy" }).catch(() => {})}>
              Privacy policy
              <ExternalLink aria-hidden="true" />
            </button>
          </p>
        ) : null}
      </div>
    </section>
  );
}
