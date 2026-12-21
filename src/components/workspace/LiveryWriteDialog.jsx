import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { ToolDialog, StatusLines } from "../siren-editor/SirenToolDialogs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { buildLiveryTextures, inspectLiveryImage } from "../../lib/livery-image.js";
import { beforeTexture, checkLiveryReadback, imageDifference, liveryChangeRows, READBACK_MATCH_LIMIT, textureSizeText } from "../../lib/livery-readback.js";
import { Thumb, useLiveryImages } from "./liveryShared";
import { canWriteLiveries, fileNameOf, liveryWriteLabel, numberRuns } from "../../lib/livery-set.js";
import {
  estimateDdsBytes,
  formatSupportsSmoothAlpha,
  LIVERY_COMPRESSION_FORMATS,
  normalizeLiveryFormat,
} from "../../lib/livery-texture.js";
import { writeLiveries } from "../../lib/livery-write.js";
import { trackUsage } from "../../lib/usage.js";
import "../siren-editor/SirenEditor.css";
import "./LiveriesPanel.css";

const COMPRESSION_LABELS = {
  BC7: "BC7 (Best quality, native)",
  DXT5: "DXT5 (Standard)",
  DXT1: "DXT1 (Opaque, half VRAM)",
};

function hasDesktopNativeEncoder(state) {
  return Boolean(state?.isTauriRuntime)
    || (typeof window !== "undefined" && typeof window.__TAURI_INTERNALS__?.invoke === "function");
}

/* Confirms and runs a livery write: which of the vehicle's texture
   dictionaries change, how many textures each gains, replaces or loses and at
   what size, and the checks that need the user's eye. The write stages every
   texture, then the host rebuilds the dictionaries and replaces them after a
   backup, all or nothing. Stopping before that last step changes nothing. */

function joinList(items) {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function liveryWord(count) {
  return `${count} ${count === 1 ? "livery" : "liveries"}`;
}

// "livery 4", or "liveries 4 and 5".
function numberedLiveries(numbers) {
  return `${numbers.length === 1 ? "livery" : "liveries"} ${numberRuns(numbers)}`;
}

function textureCounts(file) {
  return [
    file.added ? `${file.added} new` : "",
    file.replaced ? `${file.replaced} replaced` : "",
    file.removed ? `${file.removed} removed` : "",
  ].filter(Boolean).join(", ");
}

function formatByteSize(bytes) {
  if (!bytes || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileEstimatedBytes(file, format) {
  let total = 0;
  for (const texture of file.textures || []) {
    if (texture.mode === "delete" || !texture.width || !texture.height) continue;
    total += estimateDdsBytes(texture.width, texture.height, texture.levels || 0, format);
  }
  return total;
}

function sizeText(file, format) {
  const written = file.textures.filter((texture) => texture.mode !== "delete");
  if (!written.length) return "";
  if (!written.every((texture) => texture.width)) return "…";
  const sizes = [...new Set(written.map((texture) => (texture.width === texture.height ? `${texture.width}` : `${texture.width} × ${texture.height}`)))];
  const levels = [...new Set(written.map((texture) => texture.levels))];
  const mips = levels.length === 1 && levels[0] === 1 ? "no mips" : "mips";
  const estimate = formatByteSize(fileEstimatedBytes(file, format));
  return estimate ? `${sizes.join(", ")} · ${mips} · ${estimate}` : `${sizes.join(", ")} · ${mips}`;
}

const TONES = { confirm: "is-confirm", caution: "is-caution", destructive: "is-destructive" };

const MODE_TEXT = { replace: "Replaces", insert: "New", delete: "Removed" };

function useDictionarySnapshot(modelPath) {
  const [snapshot, setSnapshot] = useState({ status: "loading", list: [], error: "" });
  useEffect(() => {
    let cancelled = false;
    invoke("livery_dictionaries", { modelPath })
      .then((result) => { if (!cancelled) setSnapshot({ status: "ready", list: result?.dictionaries || [], error: "" }); })
      .catch((error) => { if (!cancelled) setSnapshot({ status: "error", list: [], error: String(error?.message || error) }); });
    return () => { cancelled = true; };
  }, [modelPath]);
  return snapshot;
}

function readbackLine(check) {
  if (!check) return null;
  if (check.status === "checking") return { tone: "busy", text: "Reading the written textures back…" };
  if (check.status === "error") return { tone: "error", text: `The written files couldn't be read back: ${check.error}` };
  const failed = check.rows.filter((row) => row.tone === "error").length;
  const differs = check.rows.filter((row) => row.tone === "warn").length;
  const textures = check.results.length;
  const files = [...new Set(check.results.map((result) => result.file))];
  if (failed) return { tone: "error", text: `Read back ${textures} ${textures === 1 ? "texture" : "textures"} from ${joinList(files)}: ${failed} ${failed === 1 ? "livery doesn't" : "liveries don't"} match the plan.` };
  if (differs) return { tone: "warn", text: `Read back ${textures} ${textures === 1 ? "texture" : "textures"} from ${joinList(files)} at the planned sizes; ${differs} ${differs === 1 ? "looks" : "look"} different from your image.` };
  return { tone: "ok", text: `Read back ${joinList(files)}. ${check.results.every((entry) => entry.mode === "delete") ? "All removals verified." : "Texture sizes and compression match the plan."}` };
}

export default function LiveryWriteDialog({ s, plan: defaultPlan, items: liveItems, onClose, onWritten, build: buildItem }) {
  const isDesktop = hasDesktopNativeEncoder(s);
  const [format, setFormat] = useState(() => (isDesktop ? "BC7" : "DXT5"));
  const [sizing, setSizing] = useState("paired");
  const livePlan = sizing === "existing" && defaultPlan.existing ? defaultPlan.existing : defaultPlan;
  const [run, setRun] = useState({ phase: "ready", plan: null, items: null, format: null, progress: null, lines: [] });
  const [check, setCheck] = useState(null);
  const cancelled = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelled.current = true;
    };
  }, []);
  const plan = run.plan || livePlan;
  const items = run.items || liveItems;
  const activeFormat = run.format || format;
  const before = useDictionarySnapshot(s.modelPath);
  const rows = useMemo(() => liveryChangeRows(plan, before.list), [plan, before.list]);
  const totalEstimatedBytes = useMemo(
    () => plan.files.reduce((sum, file) => sum + fileEstimatedBytes(file, activeFormat), 0),
    [plan.files, activeFormat],
  );
  const itemPathOf = (itemId) => items.find((item) => item.id === itemId)?.path || "";
  const readbackPaths = check?.rows?.map((row) => row.path).filter(Boolean) || [];
  const imageOf = useLiveryImages([
    ...rows.map((row) => beforeTexture(row)?.path).filter(Boolean),
    ...rows.map((row) => itemPathOf(row.itemId)).filter(Boolean),
    ...readbackPaths,
  ]);
  const imageOfRef = useRef(imageOf);
  imageOfRef.current = imageOf;

  const readBack = useCallback(async (frozenPlan, frozenItems, frozenFormat) => {
    setCheck({ status: "checking", rows: [], results: [] });
    try {
      const result = await invoke("livery_dictionaries", { modelPath: s.modelPath });
      const results = checkLiveryReadback(frozenPlan, result?.dictionaries || [], frozenFormat);
      const byNumber = new Map();
      for (const entry of results) {
        if (!byNumber.has(entry.number)) byNumber.set(entry.number, []);
        byNumber.get(entry.number).push(entry);
      }
      const checked = [];
      for (const [number, entries] of byNumber) {
        const problem = entries.find((entry) => !entry.ok)?.problem || "";
        const written = entries.filter((entry) => entry.found && entry.mode !== "delete")
          .sort((a, b) => (b.found.width * b.found.height) - (a.found.width * a.found.height))[0];
        const sourcePath = frozenItems.find((item) => item.number === number)?.path || "";
        let difference = null;
        if (!problem && written && sourcePath) {
          try {
            const [readImage, sourceImage] = await Promise.all([
              inspectLiveryImage(written.found.path),
              Promise.resolve(imageOfRef.current(sourcePath)).then((image) => (image?.status === "ready" ? image : inspectLiveryImage(sourcePath))),
            ]);
            difference = await imageDifference(sourceImage.thumb, readImage.thumb);
          } catch {
            difference = null;
          }
        }
        const tone = problem ? "error" : difference != null && difference > READBACK_MATCH_LIMIT ? "warn" : "ok";
        const text = problem
          || (entries[0].mode === "delete" ? "Gone from every file"
            : difference == null ? "In place at the planned size"
              : tone === "warn" ? `Looks different from your image (${Math.round(difference)} levels apart)` : "Matches your image");
        checked.push({ number, tone, text, path: written?.found?.path || "" });
      }
        if (mountedRef.current) setCheck({ status: "ready", rows: checked, results });
      } catch (error) {
        if (mountedRef.current) setCheck({ status: "error", rows: [], results: [], error: String(error?.message || error) });
      }
  }, [s.modelPath]);
  const busy = run.phase === "building" || run.phase === "writing";
  const done = run.phase === "done";
  const ready = canWriteLiveries(livePlan);
  const count = items.length;
  const removals = plan.removals || [];

  const write = useCallback(async () => {
    if (!canWriteLiveries(livePlan) || busy) return;
    cancelled.current = false;
    const frozen = { plan: livePlan, items: liveItems, format };
    setRun({ phase: "building", ...frozen, progress: null, lines: [] });
    let result;
    try {
      result = await writeLiveries({
        invoke,
        plan: livePlan,
        items: liveItems,
        modelPath: s.modelPath,
        format,
        build: buildItem || ((item, targets) => buildLiveryTextures(item.path, targets)),
        isCancelled: () => cancelled.current,
        onProgress: (progress) => setRun((current) => ({
          ...current,
          phase: progress.done === progress.total ? "writing" : "building",
          progress,
        })),
      });
    } catch (error) {
      setRun({ phase: "error", plan: null, items: null, format: null, progress: null, lines: [{ tone: "error", text: String(error?.message || error) }] });
      return;
    }
    if (liveItems.length) trackUsage("livery", liveItems.length);
    const files = (result?.files || []).map((file) => String(file.path));
    const removed = livePlan.removals || [];
    const summary = [
      liveItems.length ? `wrote ${liveryWord(liveItems.length)}` : "",
      removed.length ? `removed ${numberedLiveries(removed)}` : "",
    ].filter(Boolean).join(" and ");
    setRun({
      phase: "done",
      ...frozen,
      progress: null,
      lines: [{ tone: "ok", text: `${summary.charAt(0).toUpperCase()}${summary.slice(1)}; each file has a .bak beside it`, path: files.join("\n") }],
    });
    try {
      await onWritten();
    } catch (error) {
      console.warn("[liveries] Reloading after the write failed:", error);
    }
    await readBack(frozen.plan, frozen.items, frozen.format);
  }, [buildItem, busy, format, liveItems, livePlan, onWritten, readBack, s.modelPath]);

  const progress = run.progress;
  const disabledReason = done || busy ? "" : plan.blocked || (!ready ? "Reading the images…" : "");
  const status = run.phase === "building" && progress
    ? `Preparing ${fileNameOf(progress.label)} (${progress.item} of ${progress.items})`
    : run.phase === "building" ? "Starting the write…"
      : run.phase === "writing" ? `Writing ${joinList(plan.files.map((file) => file.name))}…` : "";

  return (
    <ToolDialog title="Write liveries" titleId="lv-liv-write-title" busy={busy || check?.status === "checking"} onClose={onClose}>
      <div className="se-dialog-body">
        <p className="se-note">
          {count
            ? `Writes ${liveryWord(count)} to the texture ${plan.files.length === 1 ? "dictionary" : "dictionaries"} for ${fileNameOf(s.modelPath)}.${removals.length ? ` Removes ${numberedLiveries(removals)}.` : ""}`
            : `Removes ${numberedLiveries(removals)} from ${fileNameOf(s.modelPath)}'s own texture ${plan.files.length === 1 ? "dictionary" : "dictionaries"}.`}
        </p>

        {count > 0 && !done && (defaultPlan.existing || plan.files.length > 0) ? (
          <div className="lv-liv-names">
            {defaultPlan.existing ? (
              <>
                <span id="lv-liv-sizing-label" className="se-field-label">Texture sizes</span>
                <Select value={sizing} disabled={busy} onValueChange={setSizing}>
                  <SelectTrigger id="lv-liv-sizing" aria-labelledby="lv-liv-sizing-label" className="focus-visible:transition-none!">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="paired">4096 HI / 1024 LOW</SelectItem>
                    <SelectItem value="existing">Keep existing files and sizes</SelectItem>
                  </SelectContent>
                </Select>
              </>
            ) : null}
            <span id="lv-liv-compression-label" className="se-field-label">Compression</span>
            <div className="se-field-control">
              <Select
                value={format}
                disabled={busy}
                onValueChange={(value) => setFormat(normalizeLiveryFormat(value, { native: isDesktop }))}
              >
                <SelectTrigger id="lv-liv-compression" aria-labelledby="lv-liv-compression-label" className="focus-visible:transition-none!">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LIVERY_COMPRESSION_FORMATS.map((option) => (
                    <SelectItem key={option} value={option}>
                      {COMPRESSION_LABELS[option]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {totalEstimatedBytes > 0 ? (
                <span className="se-meta" title="Estimated DDS size and GPU memory for written liveries">
                  {`${formatByteSize(totalEstimatedBytes)} VRAM`}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
        {count > 0 && !done && !formatSupportsSmoothAlpha(format) ? (
          <p className="se-note">DXT1 turns semi-transparent edges into hard cutouts.</p>
        ) : null}

        {plan.files.length ? (
          <table className="lv-liv-plan">
            <thead>
              <tr>
                <th scope="col">Writes to</th>
                <th scope="col">Textures</th>
                <th scope="col">{count ? `Size · ${activeFormat}` : "Size"}</th>
              </tr>
            </thead>
            <tbody>
              {plan.files.map((file) => (
                <tr key={file.path}>
                  <td className="lv-liv-plan-file" title={file.path}>{file.name}</td>
                  <td>{textureCounts(file)}</td>
                  <td className="lv-liv-plan-size">{sizeText(file, activeFormat)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {rows.length ? (
          <section className="lv-liv-changes" aria-labelledby="lv-liv-changes-title">
            <h3 id="lv-liv-changes-title" className="cx-label">{done ? "Read back" : "Before and after"}</h3>
            {before.status === "error" ? <p className="se-note is-error">{`The current textures couldn't be read: ${before.error}`}</p> : null}
            <ul>
              {rows.map((row) => {
                const previous = beforeTexture(row);
                const sourcePath = itemPathOf(row.itemId);
                const verified = check?.rows?.find((entry) => entry.number === row.number) || null;
                const afterPath = verified?.path || sourcePath;
                return (
                  <li key={row.number} className={`lv-liv-change is-${row.mode}`}>
                    <span className="lv-liv-number cx-display">{row.number}</span>
                    <span className="lv-liv-change-pair">
                      {previous ? <Thumb image={imageOf(previous.path)} label={`Livery ${row.number} now`} /> : <span className="lv-liv-thumb is-none" aria-hidden="true" />}
                      <ArrowRight aria-hidden="true" className="lv-liv-change-arrow" />
                      {row.mode === "delete" ? <span className="lv-liv-thumb is-none" aria-hidden="true" />
                        : afterPath ? <Thumb image={imageOf(afterPath)} label={`Livery ${row.number} after`} />
                          : <span className="lv-liv-thumb is-loading" aria-hidden="true" />}
                    </span>
                    <span className="lv-liv-change-text">
                      <span className="lv-liv-change-head">
                        <span className="lv-liv-change-mode">{MODE_TEXT[row.mode] || row.mode}</span>
                        <span className="lv-liv-change-name" title={sourcePath || row.destinations[0]?.texture.name}>
                          {sourcePath ? fileNameOf(sourcePath) : row.destinations[0]?.texture.name}
                        </span>
                      </span>
                      {row.destinations.map((destination) => (
                        <span key={destination.path} className="lv-liv-change-dest" title={destination.path}>
                          <span>{destination.name}</span>
                          <span>{row.mode === "delete" ? textureSizeText(destination.before) || "removed" : textureSizeText(destination.texture) || "…"}</span>
                        </span>
                      ))}
                      {verified ? (
                        <span className={`lv-liv-change-check is-${verified.tone}`}>
                          <span className="lv-dot" aria-hidden="true" />
                          {verified.text}
                        </span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        {plan.checks.length && !done ? (
          <section className="lv-liv-checks" aria-labelledby="lv-liv-checks-title">
            <h3 id="lv-liv-checks-title" className="cx-label">Checks</h3>
            <ul>
              {plan.checks.map((check) => (
                <li key={check.text} className={TONES[check.tone] || ""}>
                  <span className="lv-dot" aria-hidden="true" />
                  <span>{check.text}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {plan.blocked && !busy && !done ? <p className="se-note is-error">{plan.blocked}</p> : null}
        {done ? null : <p className="se-note">If you bought or downloaded this vehicle, its licence decides whether you may change it.</p>}
        {done ? <p className="se-note">Restart the resource in game to load the changed liveries. Each .bak holds the file as it was.</p> : null}
      </div>
      <footer className="se-dialog-foot is-row lv-liv-write-foot">
        <div className="se-dialog-foot-status">
          <StatusLines lines={done && check ? [...run.lines, readbackLine(check)].filter(Boolean) : run.lines} />
          {status ? (
            <div className="lv-liv-progress" role="status">
              <p className="lv-slot-note is-busy"><span>{status}</span></p>
              {progress?.total ? (
                <div className="lv-progress" aria-hidden="true">
                  <span style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
                </div>
              ) : null}
            </div>
          ) : null}
          {!busy && !done && !run.lines.length ? (
            <p className="lv-liv-backup">Each .ytd gets a dated .bak copy first.</p>
          ) : null}
          {disabledReason && run.phase === "ready" ? <p className="se-note">{disabledReason}</p> : null}
        </div>
        <div className="se-dialog-actions">
          {run.phase === "building" ? (
            <button type="button" className="settings-secondary" disabled={run.stopping}
              onClick={() => {
                cancelled.current = true;
                setRun((current) => ({ ...current, stopping: true }));
              }}>
              {run.stopping ? "Stopping…" : "Stop"}
            </button>
          ) : (
            <button type="button" className="settings-secondary" onClick={onClose} disabled={busy}>{done ? "Close" : "Cancel"}</button>
          )}
          {done ? null : (
            <button type="button" className="settings-primary" onClick={write} disabled={Boolean(disabledReason) || busy || !ready}
              title={disabledReason || `Write into ${joinList(livePlan.files.map((file) => file.name))}`}>
              {busy ? "Writing…" : run.phase === "error" ? "Try again" : liveryWriteLabel(count, removals.length)}
            </button>
          )}
        </div>
      </footer>
    </ToolDialog>
  );
}
