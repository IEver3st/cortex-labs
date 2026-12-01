import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { Bookmark, Camera, Check, ChevronDown, Copy, FileUp, Film, FolderOpen, ImagePlus, Pause, Play, RefreshCw, Search, Square, Trash2, X } from "lucide-react";
import { CLOTHING_PRESETS, bodyPresetsFor } from "../../lib/eup.js";
import { isGtaFolderError, openGtaFolderDialog, subscribeGtaFolderChanged } from "../../lib/gta-folder.js";
import { buildVehiclePaint } from "../../lib/vehicle-paint.js";
import { analyzeClipMotion, formatClipCritiqueMarkdown } from "../../lib/anim-critique.js";
import { listYcdFileClips } from "../eup/ped-files.js";
import { elsSwitchBlocks } from "../../lib/els-lights.js";
import { MISS_PATTERN_KEYS, MISS_PATTERN_LABELS } from "../../lib/els-vcf.js";
import { CARCOLS_EXTENSIONS, formatExtraLightTag, formatSirenOptionLabel } from "../../lib/siren-source.js";
import { loadPhotoElsVcf, readCarcolsFile } from "./photo-vehicle-setup.js";
import {
  CUSTOM_LIVERY_EXTENSIONS,
  LENS_MAX_MM,
  LENS_MIN_MM,
  LENS_PRESETS,
  OUTPUT_PRESETS,
  PHOTO_POSES,
  PHOTO_SHOT_LIMIT,
  PHOTO_SPOTLIGHT_LIMIT,
  STEERING_LIMIT,
  litObjectIds,
  objectLabel,
  resolvePhotoVehicleLightsState,
} from "../../lib/photo-mode.js";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Toggle } from "../ui/toggle";
import { ColorLine, ErrorText, FileCard, FloorField, InspectorTabs, Slider, StageSection } from "../workspace/parts";
import { STUDIO_LOOK_PRESETS, getStudioPresetPatch, matchStudioPreset } from "../../lib/studio-presets.js";
import PaintSlots from "../workspace/PaintSlots";
import { PaneResizer } from "../workspace/PaneResizer";
import VehiclePlatePanel from "../VehiclePlatePanel";

const KIND_NAMES = { vehicle: "Vehicle", ped: "Person", prop: "Prop" };
const STAGE_NOTES = {
  showroom: "A dark studio with a reflective floor. Every object has its own spotlight (Object tab); these set the direction and strength they start from.",
  workbench: "Your backdrop colour, with the grid and shadows from the deck.",
};

function errorText(error) {
  return (typeof error === "string" ? error : error?.message) || "Unknown error";
}

function Note({ tone = "idle", children }) {
  const showLocate = tone === "error" && typeof children === "string" && isGtaFolderError(children);
  return (
    <p className={`lv-slot-note is-${tone}`}>
      <span className="lv-dot" aria-hidden="true" />
      <span>
        {tone === "error" && typeof children === "string" ? <ErrorText error={children} /> : children}
        {showLocate ? (
          <>
            {" "}
            <button type="button" className="lv-link" onClick={() => openGtaFolderDialog()}>
              Select GTA V folder
            </button>
          </>
        ) : null}
      </span>
    </p>
  );
}

function Seg({ id, label, value, options, onChange }) {
  return (
    <div className="lv-field">
      {label ? <span className="cx-label" id={id}>{label}</span> : null}
      <div className="lv-seg" role="radiogroup" aria-labelledby={label ? id : undefined} aria-label={label ? undefined : id}>
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={value === option.id}
            className={`lv-seg-btn ${value === option.id ? "is-on" : ""}`}
            disabled={option.disabled}
            title={option.title}
            onClick={() => onChange(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function SelectRow({ label, value, onChange, options, placeholder }) {
  return (
    <div className="lv-field">
      <span className="cx-label">{label}</span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}><SelectValue placeholder={placeholder} /></SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id}>{option.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/* ── Custom animation: search the game's dictionaries, then pick a clip ── */

function CustomPose({ ped, desktop, onChange }) {
  const [source, setSource] = useState(ped.ycdPath ? "file" : "game");
  const [query, setQuery] = useState(ped.dict || "");
  const [dicts, setDicts] = useState({ status: "idle", list: [], error: "" });
  const [clips, setClips] = useState({ key: "", status: "idle", list: [], error: "" });
  const [gtaRev, setGtaRev] = useState(0);
  const trimmed = query.trim().toLowerCase();

  useEffect(() => subscribeGtaFolderChanged(() => setGtaRev((value) => value + 1)), []);

  useEffect(() => {
    setSource(ped.ycdPath ? "file" : "game");
  }, [ped.ycdPath]);

  useEffect(() => {
    if (!desktop || source !== "game" || trimmed.length < 3 || trimmed === ped.dict) {
      setDicts({ status: "idle", list: [], error: "" });
      return undefined;
    }
    if (!/^[a-z0-9_@.\- ]{3,64}$/.test(trimmed)) {
      setDicts({ status: "error", list: [], error: "Use letters, digits, _, @, . and -." });
      return undefined;
    }
    let cancelled = false;
    setDicts((prev) => ({ ...prev, status: "loading" }));
    const timer = setTimeout(() => {
      invoke("search_anim_dicts", { query: trimmed }).then(
        (result) => !cancelled && setDicts({ status: "ready", list: Array.isArray(result?.dicts) ? result.dicts : [], error: "" }),
        (error) => !cancelled && setDicts({ status: "error", list: [], error: errorText(error) }),
      );
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [desktop, ped.dict, source, trimmed, gtaRev]);

  const listKey = source === "file" ? (ped.ycdPath ? `file:${ped.ycdPath}` : "") : (ped.dict ? `game:${ped.dict}` : "");
  useEffect(() => {
    if (!desktop || !listKey) return undefined;
    let cancelled = false;
    setClips({ key: listKey, status: "loading", list: [], error: "" });
    const req = source === "file"
      ? listYcdFileClips(ped.ycdPath)
      : invoke("list_ped_clips", { dict: ped.dict });
    req.then(
      (result) => {
        if (cancelled) return;
        const list = (Array.isArray(result?.clips) ? result.clips : []).map((clip) => clip.name).filter(Boolean);
        setClips({ key: listKey, status: "ready", list, error: "" });
        if (source === "file" && list.length > 0 && !ped.clip) {
          onChange({ clip: list[0], time: 0 });
        }
      },
      (error) => !cancelled && setClips({ key: listKey, status: "error", list: [], error: errorText(error) }),
    );
    return () => {
      cancelled = true;
    };
  }, [desktop, listKey, ped.dict, ped.ycdPath, source, gtaRev]);

  const pickYcd = async () => {
    if (!desktop) return;
    const picked = await open({ multiple: false, filters: [{ name: "Animation dictionary", extensions: ["ycd"] }], title: "Choose a .ycd animation file" });
    if (typeof picked === "string" && picked) {
      setSource("file");
      onChange({ ycdPath: picked, dict: "", clip: "", time: 0 });
    }
  };

  return (
    <div className="pm-custom-pose">
      <div className="lv-seg" role="radiogroup" aria-label="Animation source">
        {[
          { id: "game", label: "Game files" },
          { id: "file", label: "My .ycd" },
        ].map((option) => (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={source === option.id}
            className={`lv-seg-btn ${source === option.id ? "is-on" : ""}`}
            onClick={() => {
              setSource(option.id);
              if (option.id === "game" && ped.ycdPath) onChange({ ycdPath: "", clip: "", time: 0 });
            }}
          >
            {option.label}
          </button>
        ))}
      </div>

      {source === "file" ? (
        <div className="pm-ycd-row">
          <button type="button" className="cx-btn lv-btn-sm" onClick={pickYcd} disabled={!desktop}>
            <FileUp aria-hidden="true" />
            {ped.ycdPath ? "Change .ycd…" : "Choose a .ycd…"}
          </button>
          {ped.ycdPath ? (
            <span className="pm-ycd-name" title={ped.ycdPath}>
              {ped.ycdPath.split(/[\\/]/).pop()}
            </span>
          ) : null}
        </div>
      ) : (
        <>
          <label className="pm-search">
            <Search aria-hidden="true" />
            <input
              type="search"
              value={query}
              spellCheck={false}
              placeholder="Animation dictionary, e.g. amb@world_human"
              aria-label="Search animation dictionaries"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {dicts.status === "loading" ? <Note>Searching the game&apos;s animations…</Note> : null}
          {dicts.status === "error" ? <Note tone="error">{dicts.error}</Note> : null}
          {dicts.status === "ready" ? (
            dicts.list.length ? (
              <div className="pm-pick-list custom-scrollbar" role="listbox" aria-label="Animation dictionaries">
                {dicts.list.map((dict) => (
                  <button
                    key={dict}
                    type="button"
                    role="option"
                    aria-selected={dict === ped.dict}
                    className={`pm-pick ${dict === ped.dict ? "is-on" : ""}`}
                    onClick={() => {
                      setQuery(dict);
                      onChange({ dict, ycdPath: "", clip: "", time: 0 });
                    }}
                  >
                    {dict}
                  </button>
                ))}
              </div>
            ) : (
              <Note>No dictionary matches.</Note>
            )
          ) : null}
        </>
      )}

      {listKey ? (
        clips.status === "loading" ? (
          <Note>Listing clips…</Note>
        ) : clips.status === "error" ? (
          <Note tone="error">{clips.error}</Note>
        ) : clips.list.length ? (
          <SelectRow
            label="Clip"
            value={ped.clip || ""}
            placeholder="Choose a clip…"
            onChange={(clip) => onChange({ clip, time: 0 })}
            options={clips.list.map((clip) => ({ id: clip, label: clip }))}
          />
        ) : clips.status === "ready" ? (
          <Note>This dictionary has no clips.</Note>
        ) : null
      ) : null}
    </div>
  );
}

/* ── Object tab ── */

function PlacementGroup({ object, onChange }) {
  const [x, lift, z] = object.position;
  const set = (index, value) => {
    const position = [...object.position];
    position[index] = Number(value.toFixed(3));
    onChange({ position });
  };
  return (
    <section className="lv-group">
      <div className="lv-group-head">
        <h3 className="lv-group-title">Placement</h3>
        <button
          type="button"
          className="lv-link"
          onClick={() => onChange({ position: [object.position[0], 0, object.position[2]], yaw: 0 })}
          disabled={lift === 0 && object.yaw === 0}
        >
          Level and face front
        </button>
      </div>
      <Slider id="pm-pos-x" label="Left and right" value={x} min={-30} max={30} step={0.05} format={(v) => `${v.toFixed(2)} m`} onChange={(v) => set(0, v)} />
      <Slider id="pm-pos-z" label="Back and forth" value={z} min={-30} max={30} step={0.05} format={(v) => `${v.toFixed(2)} m`} onChange={(v) => set(2, v)} />
      <Slider id="pm-pos-lift" label="Lift" value={lift} min={0} max={5} step={0.01} format={(v) => `${v.toFixed(2)} m`} onChange={(v) => set(1, v)} />
      <Slider id="pm-yaw" label="Turn" value={object.yaw} min={0} max={359} step={1} format={(v) => `${Math.round(v)}°`} onChange={(v) => onChange({ yaw: v })} />
    </section>
  );
}

function DoorsGroup({ object, rig, roof, onChange }) {
  const parts = rig?.parts || [];
  const doors = object.vehicle.doors;
  const setDoor = (id, amount) => {
    const next = { ...doors };
    if (amount > 0) next[id] = amount;
    else delete next[id];
    onChange({ vehicle: { ...object.vehicle, doors: next } });
  };
  const allOpen = parts.length > 0 && parts.every((part) => (doors[part.id] || 0) >= 1);
  return (
    <section className="lv-group">
      <div className="lv-group-head">
        <h3 className="lv-group-title">Doors</h3>
        {parts.length ? (
          <button
            type="button"
            className="lv-link"
            onClick={() => onChange({
              vehicle: { ...object.vehicle, doors: allOpen ? {} : Object.fromEntries(parts.map((part) => [part.id, 1])) },
            })}
          >
            {allOpen ? "Close all" : "Open all"}
          </button>
        ) : null}
      </div>
      {roof ? (
        <Slider
          id="pm-roof"
          label="Roof"
          value={object.vehicle.roof}
          min={0}
          max={1}
          step={0.01}
          format={(v) => (v <= 0 ? "Up" : v >= 1 ? "Down" : `${Math.round(v * 100)}% down`)}
          onChange={(roofValue) => onChange({ vehicle: { ...object.vehicle, roof: roofValue } })}
        />
      ) : null}
      {parts.length ? (
        parts.map((part) => (
          <Slider
            key={part.id}
            id={`pm-door-${part.id}`}
            label={part.label}
            value={doors[part.id] || 0}
            min={0}
            max={1}
            step={0.01}
            format={(v) => (v <= 0 ? "Shut" : `${Math.round(v * 100)}% open`)}
            onChange={(v) => setDoor(part.id, v)}
          />
        ))
      ) : !roof ? (
        <p className="lv-slot-note">This model has no doors, bonnet or boot that open.</p>
      ) : null}
      {parts.length || roof ? <p className="lv-slot-note">Click a door, the bonnet or the boot on the selected vehicle to open or close it.</p> : null}
    </section>
  );
}

function PersonGroups({ object, runtime, desktop, onChange, onTogglePlay }) {
  const ped = object.ped;
  const setPed = (patch) => onChange({ ped: { ...ped, ...patch } });
  const duration = runtime?.duration || 0;
  const [copiedQa, setCopiedQa] = useState(false);
  const [qaOpen, setQaOpen] = useState(false);
  const copyTimerRef = useRef(null);
  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);
  const clipReport = useMemo(
    () => (runtime?.controller?.clip ? analyzeClipMotion(runtime.controller.clip, runtime.controller.skeleton) : null),
    [runtime?.controller?.clip, runtime?.controller?.skeleton, duration],
  );
  const poseOptions = [...PHOTO_POSES.map((pose) => ({ id: pose.id, label: pose.label })), { id: "custom", label: "Custom / .ycd animation…" }];
  const copyClipQa = async () => {
    if (!clipReport) return;
    try {
      const md = formatClipCritiqueMarkdown(clipReport, {
        name: ped.clip || ped.pose,
        dict: ped.ycdPath ? ped.ycdPath.split(/[\\/]/).pop() : ped.dict,
      });
      await navigator.clipboard.writeText(md);
      setCopiedQa(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedQa(false);
      }, 1800);
    } catch {
      // Clipboard unavailable
    }
  };
  return (
    <>
      <section className="lv-group">
        <h3 className="lv-group-title">Appearance</h3>
        <Seg
          id="pm-ped-gender"
          label="Ped"
          value={ped.gender}
          onChange={(gender) => {
            if (gender === ped.gender) return;
            setPed({ gender, body: bodyPresetsFor(gender)[0].id, outfit: CLOTHING_PRESETS[gender][0].id });
          }}
          options={[
            { id: "male", label: "Male" },
            { id: "female", label: "Female" },
          ]}
        />
        <SelectRow label="Look" value={ped.body} onChange={(body) => setPed({ body })} options={bodyPresetsFor(ped.gender)} />
        <SelectRow label="Clothes" value={ped.outfit} onChange={(outfit) => setPed({ outfit })} options={CLOTHING_PRESETS[ped.gender]} />
      </section>
      <section className="lv-group">
        <h3 className="lv-group-title">Pose</h3>
        <SelectRow label="Animation" value={ped.pose} onChange={(pose) => setPed({ pose, time: 0, playing: false })} options={poseOptions} />
        {ped.pose === "custom" ? <CustomPose key={object.id} ped={ped} desktop={desktop} onChange={setPed} /> : null}
        {runtime?.poseStatus === "loading" ? <Note>Loading the animation…</Note> : null}
        {runtime?.poseStatus === "error" ? <Note tone="error">{runtime.poseError}</Note> : null}
        {duration > 0 ? (
          <div className="pm-pose-time">
            <button
              type="button"
              className="cx-icon-btn"
              onClick={onTogglePlay}
              aria-label={ped.playing ? "Pause the animation" : "Play the animation"}
              title={ped.playing ? "Pause (Space)" : "Play (Space)"}
            >
              {ped.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            </button>
            <Slider
              id="pm-pose-time"
              label="Frame"
              value={Math.min(ped.time, duration)}
              min={0}
              max={duration}
              step={1 / 30}
              format={(v) => `${v.toFixed(2)} s`}
              onChange={(time) => setPed({ time, playing: false })}
            />
          </div>
        ) : null}
        {clipReport ? (
          <div className="pm-clip-qa-box">
            <div className="pm-clip-qa">
              {clipReport.findings.length > 0 ? (
                <button
                  type="button"
                  className="pm-clip-qa-toggle"
                  aria-expanded={qaOpen}
                  onClick={() => setQaOpen((v) => !v)}
                >
                  <ChevronDown className={qaOpen ? "is-open" : undefined} aria-hidden="true" />
                  <span className="pm-clip-qa-meta">
                    Loop seam {clipReport.maxSeamDeg}° · {clipReport.findings.length} {clipReport.findings.length === 1 ? "note" : "notes"}
                  </span>
                </button>
              ) : (
                <span className="pm-clip-qa-meta">Loop seam {clipReport.maxSeamDeg}° · clean</span>
              )}
              <button type="button" className="lv-link" onClick={copyClipQa}>
                {copiedQa ? <Check className="pm-inline-icon" aria-hidden="true" /> : <Copy className="pm-inline-icon" aria-hidden="true" />}
                {copiedQa ? "Copied QA" : "Copy motion QA"}
              </button>
            </div>
            {qaOpen && clipReport.findings.length > 0 ? (
              <ul className="pm-clip-qa-list">
                {clipReport.findings.map((finding, idx) => (
                  <li key={`${finding.code}-${idx}`} className={`pm-clip-qa-item is-${finding.severity}`}>
                    <strong>{finding.message}</strong>
                    {finding.fix ? <span>{finding.fix}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </section>
    </>
  );
}

function ObjectTab({ object, runtime, desktop, lit, showroom, onChange, onTogglePlay }) {
  if (!object) {
    return <p className="pm-inspector-empty">Select something on set, in the list or the viewfinder, to place and adjust it.</p>;
  }
  const status = runtime?.status;
  const textures = runtime?.textures;
  return (
    <>
      <section className="lv-group">
        <h3 className="lv-group-title">{KIND_NAMES[object.kind]}</h3>
        <p className="pm-object-name" title={object.path || object.name}>{objectLabel(object)}</p>
        {status === "loading" ? <Note>{runtime.message || "Loading…"}</Note> : null}
        {status === "error" ? <Note tone="error">{runtime.error}</Note> : null}
        {status === "ready" && runtime.parser === "parser" ? <Note tone="warn">Geometry only: the CodeWalker bridge couldn&apos;t read this model.</Note> : null}
        {textures?.state === "loading" ? <Note>Loading textures {textures.loaded || 0} of {textures.planned || "…"}</Note> : null}
        {textures?.state === "ready" ? (
          <Note tone={textures.failed || textures.missing ? "warn" : "ok"}>
            {textures.loaded} {textures.loaded === 1 ? "texture" : "textures"}
            {textures.missing ? `, ${textures.missing} not found` : ""}
            {textures.failed ? `, ${textures.failed} couldn't load` : ""}
          </Note>
        ) : null}
        {textures?.state === "error" ? <Note tone="error">{`Textures didn't load: ${textures.error}`}</Note> : null}
        {(runtime?.warnings || []).slice(0, 3).map((warning) => <Note key={warning} tone="warn">{warning}</Note>)}
      </section>
      <PlacementGroup object={object} onChange={onChange} />
      <SpotlightGroup object={object} lit={lit} showroom={showroom} onChange={onChange} />
      {object.kind === "vehicle" ? (
        <p className="lv-slot-note">Livery, lights, extras, doors, mods, plate and paint are in the Vehicle tab.</p>
      ) : null}
      {object.kind === "ped" ? (
        <PersonGroups key={object.id} object={object} runtime={runtime} desktop={desktop} onChange={onChange} onTogglePlay={onTogglePlay} />
      ) : null}
    </>
  );
}

const SPOT_FROM = [
  { id: "__scene__", label: "Scene default" },
  { id: "top", label: "Top" },
  { id: "front", label: "Front" },
  { id: "back", label: "Rear" },
  { id: "left", label: "Left" },
  { id: "right", label: "Right" },
];
const STUDIO_WHITE = "#f4f6fa";

function SpotlightGroup({ object, lit, showroom, onChange }) {
  const light = object.light;
  const setLight = (patch) => onChange({ light: { ...light, ...patch } });
  return (
    <section className="lv-group">
      <div className="lv-group-head">
        <h3 className="lv-group-title">Spotlight</h3>
        <Toggle checked={light.on} onChange={(on) => setLight({ on })} ariaLabel="This object's own spotlight" />
      </div>
      {!showroom ? <p className="lv-slot-note">Spotlights light the showroom stage. Switch the stage to Showroom to see them.</p> : null}
      {light.on && !lit && !object.hidden ? (
        <Note tone="warn">Up to {PHOTO_SPOTLIGHT_LIMIT} objects can have a spotlight at once. Switch one off to light this one.</Note>
      ) : null}
      {light.on ? (
        <>
          <Slider
            id="pm-spot-strength"
            label="Strength"
            value={light.strength}
            min={0}
            max={3}
            step={0.05}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={(strength) => setLight({ strength })}
          />
          <SelectRow
            label="Light from"
            value={light.from || "__scene__"}
            onChange={(value) => setLight({ from: value === "__scene__" ? "" : value })}
            options={SPOT_FROM}
          />
          <p className="lv-slot-note">Directions are from this object&apos;s front; Scene follows the Scene tab.</p>
          <div className="lv-colors">
            <ColorLine
              label="Colour"
              value={light.color || STUDIO_WHITE}
              onChange={(color) => setLight({ color })}
              onReset={() => setLight({ color: null })}
            />
          </div>
          <div className="lv-toggle-row">
            <span>Beam</span>
            <Toggle checked={light.beam} onChange={(beam) => setLight({ beam })} ariaLabel="Show this spotlight's beam" />
          </div>
        </>
      ) : null}
    </section>
  );
}

/* ── Vehicle tab ── */

function ModKitGroup({ object, runtime, onChange }) {
  const setup = runtime?.setup;
  const mods = object.vehicle.mods;
  const setMods = (next) => onChange({ vehicle: { ...object.vehicle, mods: next } });
  if (!setup || setup.status === "loading") {
    return (
      <section className="lv-group">
        <h3 className="lv-group-title">Mod kit</h3>
        <Note>Reading the vehicle&apos;s mod kit…</Note>
      </section>
    );
  }
  if (setup.status === "error") {
    return (
      <section className="lv-group">
        <h3 className="lv-group-title">Mod kit</h3>
        <Note tone="error">{`The mod kit didn't load: ${setup.error}`}</Note>
      </section>
    );
  }
  const kits = setup.kits || [];
  if (!kits.length) {
    return (
      <section className="lv-group">
        <h3 className="lv-group-title">Mod kit</h3>
        <p className="lv-slot-note">This vehicle has no mod kit with visible parts.</p>
      </section>
    );
  }
  const kit = kits.find((item) => item.kitName === mods.kit) || kits[0];
  const picked = Object.keys(mods.slots).length;
  const status = runtime?.mods;
  const modCount = kit.slots.reduce((total, slot) => total + slot.mods.length, 0);
  return (
    <section className="lv-group">
      <div className="lv-group-head">
        <h3 className="lv-group-title">Mod kit</h3>
        {picked ? (
          <button type="button" className="lv-link" onClick={() => setMods({ kit: kit.kitName, slots: {} })}>
            All stock
          </button>
        ) : null}
      </div>
      {kits.length > 1 ? (
        <SelectRow
          label="Kit"
          value={kit.kitName}
          onChange={(kitName) => setMods({ kit: kitName, slots: {} })}
          options={kits.map((item, index) => ({ id: item.kitName, label: /^hash_/i.test(item.kitName) ? `Kit ${index + 1}` : item.kitName }))}
        />
      ) : null}
      <p className="lv-slot-note">{kit.slots.length} slots, {modCount} parts. Parts load the first time you pick one.</p>
      {status?.status === "preparing" ? <Note>Preparing the mod parts. The first time can take a few seconds.</Note> : null}
      {status?.status === "loading" ? <Note>Loading the chosen parts…</Note> : null}
      {status?.status === "error" ? <Note tone="error">{`The mod parts didn't load: ${status.error}`}</Note> : null}
      {status?.missing?.length ? <Note tone="warn">{status.missing.length} part models aren&apos;t in the files: {status.missing.slice(0, 3).map((item) => item.modelName || item).join(", ")}</Note> : null}
      {status?.failed?.length ? <Note tone="warn">{status.failed.length} parts didn&apos;t load: {status.failed[0].message}</Note> : null}
      {kit.slots.map((slot) => {
        const current = mods.slots[slot.type];
        const value = slot.mods.some((mod) => mod.index === current) ? String(current) : "stock";
        return (
          <SelectRow
            key={slot.type}
            label={slot.displayName}
            value={value}
            onChange={(next) => {
              const slots = { ...mods.slots };
              if (next === "stock") delete slots[slot.type];
              else slots[slot.type] = Number(next);
              setMods({ kit: kit.kitName, slots });
            }}
            options={[
              { id: "stock", label: "Stock" },
              ...slot.mods.map((mod) => ({ id: String(mod.index), label: mod.displayName || mod.modelName })),
            ]}
          />
        );
      })}
    </section>
  );
}

function LiveryGroup({ vehicle, runtime, controller, desktop, hasModLivery, onChange }) {
  const [pickError, setPickError] = useState("");
  const custom = vehicle.customLivery;
  const liveries = controller.liveries;
  const customStatus = runtime?.customLivery;
  const unavailable = !desktop
    ? "Custom livery images need the desktop app."
    : !controller.nativeAvailable
      ? "Custom liveries need the CodeWalker bridge (native materials didn't load)."
      : "";

  const pickImage = async () => {
    setPickError("");
    try {
      const picked = await open({
        multiple: false,
        directory: false,
        title: "Choose a livery image",
        filters: [{ name: "Livery image", extensions: [...CUSTOM_LIVERY_EXTENSIONS] }],
      });
      if (typeof picked === "string" && picked) {
        onChange({ customLivery: { path: picked, stamp: Date.now() } });
      }
    } catch (error) {
      setPickError(`Couldn't open the file picker: ${errorText(error)}`);
    }
  };

  return (
    <section className="lv-group">
      <h3 className="lv-group-title">Livery</h3>
      <div className="pm-livery-custom">
        <span className="cx-label">Custom image</span>
        {custom ? (
          <FileCard
            path={custom.path}
            actions={(
              <>
                <button
                  type="button"
                  className="cx-icon-btn"
                  onClick={() => onChange({ customLivery: { path: custom.path, stamp: Date.now() } })}
                  disabled={Boolean(unavailable) || customStatus?.state === "loading"}
                  aria-label="Reload livery image"
                  title="Reload livery image from disk"
                >
                  <RefreshCw aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="cx-icon-btn"
                  onClick={pickImage}
                  disabled={Boolean(unavailable)}
                  aria-label="Replace livery image"
                  title="Choose another livery image"
                >
                  <FolderOpen aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="cx-icon-btn"
                  onClick={() => {
                    setPickError("");
                    onChange({ customLivery: null });
                  }}
                  aria-label="Remove livery image"
                  title="Remove custom livery image"
                >
                  <X aria-hidden="true" />
                </button>
              </>
            )}
          />
        ) : (
          <button
            type="button"
            className="lv-drop lv-drop--inline"
            onClick={pickImage}
            disabled={Boolean(unavailable)}
            title={unavailable || "Apply a loose livery image without editing the .ytd"}
          >
            <span className="lv-drop-title">
              <ImagePlus aria-hidden="true" />
              Load a livery image
            </span>
            <span className="lv-drop-hint">PNG, PSD, PDN, DDS, JPG, WebP and more. Or drop one on the viewfinder.</span>
          </button>
        )}
        {unavailable ? <Note tone="warn">{unavailable}</Note> : null}
        {customStatus?.state === "loading" ? <Note>Loading livery image…</Note> : null}
        {customStatus?.state === "error" ? <Note tone="error">{customStatus.error}</Note> : null}
        {customStatus?.warning ? <Note tone="warn">{customStatus.warning}</Note> : null}
        {pickError ? <Note tone="error">{pickError}</Note> : null}
      </div>

      {liveries ? (
        <>
          <SelectRow
            label="Texture livery"
            value={vehicle.livery == null ? "model" : String(vehicle.livery)}
            onChange={(value) => onChange({ livery: value === "model" ? null : Number(value) })}
            options={[{ id: "model", label: "As modelled" }, ...liveries.map((number) => ({ id: String(number), label: `Livery ${number}` }))]}
          />
          {custom ? <p className="lv-slot-note">Your custom image overrides the vehicle&apos;s own and mod kit liveries until removed.</p> : null}
          {runtime.liveryError ? <Note tone="error">{runtime.liveryError}</Note> : null}
        </>
      ) : custom && hasModLivery ? (
        <p className="lv-slot-note">Your custom image overrides mod kit liveries until removed.</p>
      ) : null}
      {hasModLivery ? <p className="lv-slot-note">Mod kit liveries are in the Livery slot of the mod kit.</p> : null}
    </section>
  );
}

const ELS_DIALECT_LABELS = { "els-v8": "ELS V8", "miss-els": "MISS-ELS" };

function LightsGroup({ vehicle, runtime, controller, lightState, desktop, onChange }) {
  const [pickError, setPickError] = useState("");
  const lights = vehicle.lights;
  const setLights = (patch) => onChange({ lights: { ...lights, ...patch } });
  const setEls = (patch) => onChange({ els: { ...vehicle.els, ...patch } });
  const setElsPreview = (patch) => setEls({ preview: { ...vehicle.els.preview, ...patch } });
  const setup = runtime?.setup;
  const elsData = runtime?.els;
  const carcolsFile = runtime?.carcolsFile;
  const { sirenSelection, elsEnabled } = lightState;
  const sirenMeshCount = controller.modelLights?.sirens?.length || 0;
  const hasSirenMeshes = sirenMeshCount > 0;
  const hasSirenExtras = Object.values(controller.modelLights?.extras || {}).some((info) => info?.sirens?.length || info?.steady);
  const hasSirens = Boolean(sirenSelection.setting) && hasSirenMeshes;
  const hasElsControl = Boolean(elsData?.config || vehicle.els.mode === "els" || vehicle.els.vcfPath);
  const showEmergency = hasSirenMeshes
    || hasSirenExtras
    || hasElsControl
    || Boolean(vehicle.sirenSource)
    || Boolean(sirenSelection.setting)
    || sirenSelection.options.length > 0;
  const ulc = setup?.ulc || null;
  const hasReverse = (controller.modelLights?.lamps || []).some((name) => name.startsWith("reversinglight"));
  const ulcButtons = new Set(vehicle.ulc?.buttons || []);

  const pickCarcols = async () => {
    setPickError("");
    let picked;
    try {
      picked = await open({
        multiple: false,
        directory: false,
        title: "Choose a carcols.meta file",
        filters: [{ name: "carcols.meta", extensions: [...CARCOLS_EXTENSIONS] }],
      });
    } catch (error) {
      setPickError(`Couldn't open the file picker: ${errorText(error)}`);
      return;
    }
    if (typeof picked !== "string" || !picked) return;
    // Validate before switching so a bad file never drops a working siren setup.
    try {
      const parsed = await readCarcolsFile(picked);
      const sameFile = vehicle.sirenSource?.mode === "file"
        && vehicle.sirenSource.path.toLowerCase() === picked.toLowerCase();
      const keepId = sameFile && vehicle.sirenSource.settingId != null
        && parsed.sirens.some((entry) => entry.id === vehicle.sirenSource.settingId)
        ? vehicle.sirenSource.settingId
        : null;
      onChange({
        sirenSource: { mode: "file", path: picked, settingId: keepId, stamp: Date.now() },
        lights: { ...lights, sirens: true },
      });
    } catch (error) {
      setPickError(errorText(error));
    }
  };

  const pickVcf = async () => {
    setPickError("");
    let picked;
    try {
      picked = await open({
        multiple: false,
        directory: false,
        title: "Choose an ELS VCF (.xml)",
        filters: [{ name: "ELS vehicle configuration", extensions: ["xml"] }],
      });
    } catch (error) {
      setPickError(`Couldn't open the file picker: ${errorText(error)}`);
      return;
    }
    if (typeof picked !== "string" || !picked) return;
    try {
      const loaded = await loadPhotoElsVcf({ vcfPath: picked });
      if (!loaded?.config) throw new Error("Selected file is not a valid ELS VCF.");
      onChange({ els: { ...vehicle.els, mode: "els", vcfPath: picked, vcfStamp: Date.now() } });
    } catch (error) {
      setPickError(errorText(error));
    }
  };

  const toggleUlcButton = (extra) => {
    const current = vehicle.ulc?.buttons || [];
    const next = ulcButtons.has(extra) ? current.filter((item) => item !== extra) : [...current, extra];
    onChange({ ulc: { ...vehicle.ulc, buttons: next } });
  };

  const elsConfig = elsData?.config || null;
  const elsBlocks = elsConfig ? elsSwitchBlocks(elsConfig) : null;
  const elsPreview = vehicle.els.preview;
  const elsV8Blocked = elsConfig?.dialect === "els-v8"
    ? [
      ["Cruise", elsBlocks?.cruise],
      ["Takedowns", elsBlocks?.takedowns],
      ["Scene", elsBlocks?.scene],
    ].filter(([, reason]) => Boolean(reason))
    : [];
  const elsMissBlocked = elsConfig?.dialect === "miss-els"
    ? MISS_PATTERN_KEYS.map((key) => [MISS_PATTERN_LABELS[key], elsBlocks?.miss?.[key]]).filter(([, reason]) => Boolean(reason))
    : [];
  const showSettingPicker = !elsEnabled && hasSirenMeshes && (
    sirenSelection.options.length > 1
    || (sirenSelection.options.length === 1 && !sirenSelection.setting)
    || sirenSelection.origin === "file"
  );
  const sirenDisabledReason = !hasSirenMeshes
    ? "This model has no emissive meshes on sirenN bones."
    : setup?.status === "loading" && vehicle.sirenSource?.mode !== "file"
      ? "Reading the vehicle's carcols…"
      : sirenSelection.reason;

  return (
    <section className="lv-group">
      <h3 className="lv-group-title">Lights</h3>

      {showEmergency ? (
        <>
          {hasElsControl ? (
            <Seg
              id="pm-light-system"
              label="Lighting"
              value={elsEnabled ? "els" : "carcols"}
              onChange={(mode) => setEls({ mode })}
              options={[
                { id: "carcols", label: "Carcols" },
                { id: "els", label: "ELS" },
              ]}
            />
          ) : null}

          {elsEnabled ? (
            <div className="pm-light-source">
              {elsData?.path ? (
                <FileCard
                  path={elsData.path}
                  actions={(
                    <>
                      <button
                        type="button"
                        className="cx-icon-btn"
                        onClick={() => setEls({ vcfStamp: Date.now() })}
                        disabled={!desktop || elsData?.status === "loading"}
                        aria-label="Reload ELS VCF"
                        title="Reload ELS VCF from disk"
                      >
                        <RefreshCw aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="cx-icon-btn"
                        onClick={pickVcf}
                        disabled={!desktop}
                        aria-label="Change ELS VCF"
                        title="Choose another ELS VCF (.xml)"
                      >
                        <FolderOpen aria-hidden="true" />
                      </button>
                      {vehicle.els.vcfPath ? (
                        <button
                          type="button"
                          className="cx-icon-btn"
                          onClick={() => setEls({ vcfPath: "", vcfStamp: Date.now() })}
                          aria-label="Find ELS VCF automatically"
                          title="Find VCF automatically"
                        >
                          <X aria-hidden="true" />
                        </button>
                      ) : null}
                    </>
                  )}
                />
              ) : (
                <button type="button" className="cx-btn lv-btn-sm" onClick={pickVcf} disabled={!desktop}>
                  <FileUp aria-hidden="true" />
                  Open ELS VCF (.xml)…
                </button>
              )}
              {elsData?.status === "loading" ? <Note>Reading ELS configuration…</Note> : null}
              {elsData?.error ? <Note tone="error">{elsData.error}</Note> : null}
              {elsConfig ? (
                <>
                  <p className="lv-slot-note">{ELS_DIALECT_LABELS[elsConfig.dialect] || "ELS"} VCF active.</p>
                  {elsConfig.dialect === "els-v8" ? (
                    <>
                      <Seg
                        id="pm-els-stage"
                        label="Stage"
                        value={String(elsPreview.stage)}
                        onChange={(value) => setElsPreview({ stage: Number(value) })}
                        options={[
                          { id: "0", label: "Off" },
                          { id: "1", label: "1" },
                          { id: "2", label: "2" },
                          { id: "3", label: "3" },
                        ]}
                      />
                      <div className="lv-field">
                        <span className="cx-label">ELS switches</span>
                        <div className="vl-chips" role="group" aria-label="ELS switches">
                          {[
                            ["cruise", "Cruise", "Cruise lights: steady primaries"],
                            ["takedowns", "Takedowns", "Takedowns: extra 11"],
                            ["scene", "Scene", "Scene lights: extra 12"],
                          ].map(([key, label, tip]) => (
                            <button
                              key={key}
                              type="button"
                              className={`vl-chip ${elsPreview[key] && !elsBlocks[key] ? "is-on" : ""}`}
                              aria-pressed={Boolean(elsPreview[key] && !elsBlocks[key])}
                              disabled={Boolean(elsBlocks[key])}
                              title={elsBlocks[key] || tip}
                              onClick={() => setElsPreview({ [key]: !elsPreview[key] })}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        {elsV8Blocked.length ? (
                          <p className="lv-slot-note">
                            Unavailable: {elsV8Blocked.map(([label, reason]) => `${label} (${reason})`).join(" · ")}.
                          </p>
                        ) : null}
                      </div>
                      {!elsData?.pack ? (
                        <p className="lv-slot-note">Using approximate flash timing. Import ELS-FiveM pattern tables in Sirens for exact patterns.</p>
                      ) : null}
                    </>
                  ) : (
                    <div className="lv-field">
                      <span className="cx-label">ELS patterns</span>
                      <div className="vl-chips" role="group" aria-label="MISS-ELS pattern keys">
                        {MISS_PATTERN_KEYS.map((key) => {
                          const active = Boolean(elsPreview.miss?.[key] && !elsBlocks.miss[key]);
                          return (
                            <button
                              key={key}
                              type="button"
                              className={`vl-chip ${active ? "is-on" : ""}`}
                              aria-pressed={active}
                              disabled={Boolean(elsBlocks.miss[key])}
                              title={elsBlocks.miss[key] || undefined}
                              onClick={() => setElsPreview({ miss: { ...elsPreview.miss, [key]: !elsPreview.miss?.[key] } })}
                            >
                              {MISS_PATTERN_LABELS[key]}
                            </button>
                          );
                        })}
                      </div>
                      {elsMissBlocked.length ? (
                        <p className="lv-slot-note">
                          Unavailable: {elsMissBlocked.map(([label, reason]) => `${label} (${reason})`).join(" · ")}.
                        </p>
                      ) : null}
                    </div>
                  )}
                </>
              ) : null}
            </div>
          ) : (
            <div className="pm-light-source">
              <div className={`lv-toggle-row ${hasSirens ? "" : "pm-is-disabled"}`}>
                <span>Emergency lights</span>
                <Toggle
                  checked={lights.sirens && hasSirens}
                  onChange={(sirens) => setLights({ sirens })}
                  ariaLabel="Emergency lights"
                  disabled={!hasSirens}
                />
              </div>

              {hasSirens ? (
                <>
                  <p className="lv-slot-note">{formatSirenOptionLabel(sirenSelection.setting)}</p>
                  {sirenSelection.statusHint ? (
                    <Note tone={sirenSelection.unlinked ? "warn" : "idle"}>{sirenSelection.statusHint}</Note>
                  ) : null}
                </>
              ) : sirenDisabledReason ? (
                <Note tone={carcolsFile?.status === "error" ? "error" : "idle"}>{sirenDisabledReason}</Note>
              ) : null}

              {showSettingPicker ? (
                <SelectRow
                  label="Siren setting"
                  value={sirenSelection.setting ? String(sirenSelection.setting.id) : ""}
                  placeholder="Choose a siren setting…"
                  onChange={(value) => {
                    const settingId = Number(value);
                    if (vehicle.sirenSource?.mode === "file") {
                      onChange({ sirenSource: { ...vehicle.sirenSource, settingId } });
                    } else {
                      onChange({ sirenSource: { mode: "resource", path: "", settingId } });
                    }
                  }}
                  options={sirenSelection.options.map((entry) => ({
                    id: String(entry.id),
                    label: formatSirenOptionLabel(entry),
                  }))}
                />
              ) : null}

              {desktop && hasSirenMeshes ? (
                vehicle.sirenSource?.mode === "file" ? (
                  <FileCard
                    path={vehicle.sirenSource.path}
                    actions={(
                      <>
                        <button
                          type="button"
                          className="cx-icon-btn"
                          onClick={() => onChange({ sirenSource: { ...vehicle.sirenSource, stamp: Date.now() } })}
                          disabled={carcolsFile?.status === "loading"}
                          aria-label="Reload carcols.meta"
                          title="Reload carcols.meta from disk"
                        >
                          <RefreshCw aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="cx-icon-btn"
                          onClick={pickCarcols}
                          aria-label="Change carcols.meta"
                          title="Choose another carcols.meta"
                        >
                          <FolderOpen aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="cx-icon-btn"
                          onClick={() => {
                            setPickError("");
                            onChange({ sirenSource: null });
                          }}
                          aria-label="Use resource carcols.meta"
                          title="Clear file and use resource carcols.meta"
                        >
                          <X aria-hidden="true" />
                        </button>
                      </>
                    )}
                  />
                ) : !sirenSelection.setting ? (
                  <button type="button" className="cx-btn lv-btn-sm" onClick={pickCarcols}>
                    <FileUp aria-hidden="true" />
                    Load carcols.meta…
                  </button>
                ) : (
                  <div className="pm-light-links">
                    <button type="button" className="lv-link" onClick={pickCarcols}>
                      Load another carcols.meta…
                    </button>
                    {vehicle.sirenSource?.mode === "resource" ? (
                      <button type="button" className="lv-link" onClick={() => onChange({ sirenSource: null })}>
                        Reset to default
                      </button>
                    ) : null}
                  </div>
                )
              ) : null}

              {ulc?.park.enabled ? (
                <Seg
                  id="pm-ulc-motion"
                  label="ULC pattern"
                  value={vehicle.ulc?.motion || "drive"}
                  onChange={(motion) => onChange({ ulc: { ...vehicle.ulc, motion } })}
                  options={[
                    { id: "drive", label: "Driving" },
                    { id: "park", label: "Parked" },
                  ]}
                />
              ) : null}

              {ulc?.buttons.length ? (
                <div className="lv-field">
                  <span className="cx-label">ULC buttons</span>
                  <div className="vl-chips" role="group" aria-label="Lighting controller buttons">
                    {ulc.buttons.map((button) => {
                      const pressed = ulcButtons.has(button.extra);
                      return (
                        <button
                          key={button.extra}
                          type="button"
                          className={`vl-chip ${pressed ? "is-on" : ""}`}
                          aria-pressed={pressed}
                          onClick={() => toggleUlcButton(button.extra)}
                          title={`Extra ${button.extra}${button.key != null ? ` · ULC key ${button.key}` : ""}`}
                        >
                          <span>{button.label}</span>
                          {button.key != null ? <span className="vl-chip-key">{button.key}</span> : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {!hasElsControl && desktop && hasSirenExtras ? (
                <div className="pm-light-links">
                  <button type="button" className="lv-link" onClick={pickVcf}>
                    Using ELS? Open VCF (.xml)…
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </>
      ) : null}

      {pickError ? <Note tone="error">{pickError}</Note> : null}

      <Seg
        id="pm-headlights"
        label="Headlights"
        value={lights.headlights}
        onChange={(headlights) => setLights({ headlights })}
        options={[
          { id: "off", label: "Off" },
          { id: "on", label: "On" },
          { id: "full", label: "Full beam" },
        ]}
      />
      <Seg
        id="pm-indicators"
        label="Indicators"
        value={lights.indicators}
        onChange={(indicators) => setLights({ indicators })}
        options={[
          { id: "off", label: "Off" },
          { id: "left", label: "Left" },
          { id: "right", label: "Right" },
          { id: "hazard", label: "Hazards" },
        ]}
      />
      <div className="lv-toggle-row">
        <span>Brake lights</span>
        <Toggle checked={lights.brakes} onChange={(brakes) => setLights({ brakes })} ariaLabel="Brake lights" />
      </div>
      {hasReverse ? (
        <div className="lv-toggle-row">
          <span>Reverse lights</span>
          <Toggle checked={lights.reverse} onChange={(reverse) => setLights({ reverse })} ariaLabel="Reverse lights" />
        </div>
      ) : null}
      <div className="lv-toggle-row">
        <span>Extra lamps</span>
        <Toggle checked={lights.extras} onChange={(extras) => setLights({ extras })} ariaLabel="Extra lamps" />
      </div>
      <p className="lv-slot-note">Lit lamps glow and light the body, nearby objects and the floor. Dim the studio in the Scene tab to let them carry the shot.</p>
    </section>
  );
}

function ExtrasGroup({ vehicle, controller, lightState, onChange }) {
  const extras = controller.extras || [];
  if (!extras.length) return null;
  const lightExtras = controller.modelLights?.extras || {};
  const { extrasPlan, autoPlan, elsActive, elsLive } = lightState;
  const onSet = new Set(extrasPlan.on);
  const autoOnSet = new Set(autoPlan.on);
  const disabledSet = new Set(vehicle.extrasDisabled || []);
  const elsControlled = elsActive && elsLive?.config
    ? new Set((elsLive.config.lights || []).filter((light) => light.kind === "extra" && light.controlled).map((light) => light.id))
    : new Set();
  const hasManual = Object.keys(vehicle.extras || {}).length > 0 || disabledSet.size > 0;

  const toggleExtra = (index, nextOn) => {
    const nextExtras = { ...(vehicle.extras || {}) };
    const nextDisabled = new Set(vehicle.extrasDisabled || []);
    const wouldBeAuto = autoOnSet.has(index);
    if (nextOn) {
      nextDisabled.delete(index);
      if (wouldBeAuto) delete nextExtras[index];
      else nextExtras[index] = true;
    } else {
      delete nextExtras[index];
      if (wouldBeAuto) nextDisabled.add(index);
      else nextDisabled.delete(index);
    }
    onChange({
      extras: nextExtras,
      extrasDisabled: [...nextDisabled].sort((a, b) => a - b),
    });
  };

  return (
    <section className="lv-group">
      <div className="lv-group-head">
        <h3 className="lv-group-title">Extras</h3>
        {hasManual ? (
          <button
            type="button"
            className="lv-link"
            onClick={() => onChange({ extras: {}, extrasDisabled: [] })}
          >
            Reset
          </button>
        ) : null}
      </div>
      {elsActive ? <p className="lv-slot-note">ELS is switching the extras it controls.</p> : null}
      {extras.map((extra) => {
        const isElsControlled = elsControlled.has(extra.index);
        const isOn = onSet.has(extra.index);
        const lightTag = formatExtraLightTag(lightExtras[extra.index]);
        const reason = extrasPlan.reasons[extra.index];
        const statusText = isElsControlled
          ? "Controlled by ELS"
          : reason === "Manual"
            ? "Manual"
            : reason
              ? `Auto · ${reason}`
              : disabledSet.has(extra.index)
                ? "Overridden off"
                : "";
        const meta = [lightTag, statusText].filter(Boolean).join(" · ");
        return (
          <div key={extra.index} className={`lv-toggle-row pm-extra-row ${isElsControlled ? "pm-is-disabled" : ""}`}>
            <div className="pm-extra-text">
              <span>{extra.label}</span>
              {meta ? <span className="pm-extra-meta">{meta}</span> : null}
            </div>
            <Toggle
              checked={isOn}
              disabled={isElsControlled}
              title={isElsControlled ? "Controlled by the active ELS VCF" : undefined}
              onChange={(on) => toggleExtra(extra.index, on)}
              ariaLabel={`Show ${extra.label}`}
            />
          </div>
        );
      })}
    </section>
  );
}

function VehicleTab({ object, runtime, desktop, onChange }) {
  const controller = runtime?.controller;
  const vehicle = object.vehicle;
  const setVehicle = (patch) => onChange({ vehicle: { ...vehicle, ...patch } });
  const ready = runtime?.status === "ready" && controller;
  if (!ready) {
    return <p className="pm-inspector-empty">{runtime?.status === "error" ? runtime.error : "The vehicle is still loading."}</p>;
  }
  const setup = runtime.setup;
  const lock = setup?.steeringLock ?? STEERING_LIMIT;
  const extras = controller.extras || [];
  const lightState = resolvePhotoVehicleLightsState({
    object,
    setup,
    carcolsFile: runtime.carcolsFile,
    elsData: runtime.els,
    availableExtras: extras.map((extra) => extra.index),
    lightExtras: controller.modelLights?.extras || {},
  });
  const hasModLivery = (setup?.kits || []).some((kit) => (kit.slots || []).some((slot) => slot.type === "VMT_LIVERY_MOD"));
  return (
    <>
      <LiveryGroup
        vehicle={vehicle}
        runtime={runtime}
        controller={controller}
        desktop={desktop}
        hasModLivery={hasModLivery}
        onChange={setVehicle}
      />
      <LightsGroup
        vehicle={vehicle}
        runtime={runtime}
        controller={controller}
        lightState={lightState}
        desktop={desktop}
        onChange={setVehicle}
      />
      <ExtrasGroup vehicle={vehicle} controller={controller} lightState={lightState} onChange={setVehicle} />
      <DoorsGroup object={object} rig={controller.rig} roof={Boolean(setup?.roof)} onChange={onChange} />
      {setup?.roofError ? <Note tone="warn">{setup.roofError}</Note> : null}
      <section className="lv-group">
        <h3 className="lv-group-title">Wheels</h3>
        <Slider
          id="pm-steering"
          label="Steering"
          value={Math.max(-lock, Math.min(lock, vehicle.steering))}
          min={-lock}
          max={lock}
          step={0.5}
          format={(v) => (Math.abs(v) < 0.25 ? "Straight" : `${Math.abs(v).toFixed(1)}° ${v < 0 ? "left" : "right"}`)}
          onChange={(steering) => setVehicle({ steering })}
        />
      </section>
      <ModKitGroup object={object} runtime={runtime} onChange={onChange} />
      <VehiclePlatePanel
        plate={vehicle.plate}
        onChange={(patch) => setVehicle({ plate: { ...vehicle.plate, ...patch } })}
        status={runtime.plate}
        isTauriRuntime={desktop}
        hasPlate={controller.hasPlate}
      />
      <PaintSlots
        key={object.id}
        title="Paint"
        paint={vehicle.paint}
        onChange={(key, value) => value && setVehicle({ paint: { ...vehicle.paint, [key]: value } })}
        onReset={(key) => setVehicle({ paint: { ...vehicle.paint, [key]: buildVehiclePaint()[key] } })}
      />
    </>
  );
}

/* ── Camera tab ── */

function CameraTab({ settings, desktop, busy, dollyProgress, onLens, onSaveShot, onUseShot, onDeleteShot, onShootAllShots, onRecordDolly, onStopDolly, onOutput }) {
  const showroom = settings.scene.stage === "showroom";
  const shotsFull = settings.shots.length >= PHOTO_SHOT_LIMIT;
  return (
    <>
      <section className="lv-group">
        <h3 className="lv-group-title">Lens</h3>
        <Slider id="pm-lens" label="Focal length" value={settings.lens} min={LENS_MIN_MM} max={LENS_MAX_MM} step={1} format={(v) => `${Math.round(v)} mm`} onChange={onLens} />
        <div className="lv-chips" role="group" aria-label="Lens presets">
          {LENS_PRESETS.map((mm) => (
            <button
              key={mm}
              type="button"
              className={`lv-chip-btn ${Math.round(settings.lens) === mm ? "is-on" : ""}`}
              aria-pressed={Math.round(settings.lens) === mm}
              onClick={() => onLens(mm)}
            >
              {mm}
            </button>
          ))}
        </div>
        <p className="lv-slot-note">Wide lenses exaggerate depth; 85 mm and longer flatten it, as for portraits.</p>
      </section>

      <section className="lv-group">
        <div className="lv-group-head">
          <h3 className="lv-group-title">Saved views</h3>
          <button
            type="button"
            className="lv-link"
            onClick={onSaveShot}
            disabled={shotsFull}
            title={shotsFull ? `Up to ${PHOTO_SHOT_LIMIT} saved views per set` : "Save the current camera angle and lens"}
          >
            Save this view
          </button>
        </div>
        {settings.shots.length ? (
          <>
            <ul className="pm-shots">
              {settings.shots.map((shot) => (
                <li key={shot.id} className="pm-shot">
                  <button type="button" className="pm-shot-use" onClick={() => onUseShot(shot)} title="Return to this view">
                    <Bookmark aria-hidden="true" />
                    <span>{shot.name}</span>
                    <span className="pm-shot-lens">{Math.round(shot.lens)} mm</span>
                  </button>
                  <button type="button" className="cx-icon-btn" onClick={() => onDeleteShot(shot.id)} aria-label={`Delete ${shot.name}`} title="Delete">
                    <Trash2 aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {settings.shots.length >= 2 && desktop ? (
              <div className="pm-shot-actions">
                <button type="button" className="cx-btn lv-btn-sm" disabled={busy} onClick={onShootAllShots} title="Render every saved view into a folder as PNGs">
                  <Camera aria-hidden="true" />
                  Shoot all ({settings.shots.length})
                </button>
                {dollyProgress ? (
                  <button type="button" className="cx-btn lv-btn-sm is-danger" onClick={onStopDolly} title="Stop recording the dolly clip">
                    <Square aria-hidden="true" />
                    Stop ({dollyProgress.current}/{dollyProgress.total})
                  </button>
                ) : (
                  <button type="button" className="cx-btn lv-btn-sm" disabled={busy} onClick={onRecordDolly} title="Record a smooth 30 fps camera dolly clip through all saved views">
                    <Film aria-hidden="true" />
                    Dolly clip
                  </button>
                )}
              </div>
            ) : null}
          </>
        ) : (
          <p className="lv-slot-note">Save a camera angle and lens to come back to it — or save 2+ views to batch-shoot them all or record a smooth dolly clip.</p>
        )}
      </section>

      <section className="lv-group">
        <h3 className="lv-group-title">Photo</h3>
        <SelectRow
          label="Size"
          value={settings.output.preset}
          onChange={(preset) => onOutput({ preset })}
          options={OUTPUT_PRESETS.map((preset) => ({ id: preset.id, label: `${preset.label} px` }))}
        />
        <Seg
          id="pm-out-bg"
          label="Background"
          value={settings.output.transparent && !showroom ? "clear" : "scene"}
          onChange={(value) => onOutput({ transparent: value === "clear" })}
          options={[
            { id: "scene", label: "As shown" },
            {
              id: "clear",
              label: "Transparent",
              disabled: showroom,
              title: showroom ? "The showroom is the background; switch to the workbench for a cut-out" : undefined,
            },
          ]}
        />
        {showroom ? <p className="lv-slot-note">Transparent photos need the workbench stage.</p> : null}
        <div className="lv-toggle-row">
          <span>Frame guide</span>
          <Toggle checked={settings.output.guides} onChange={(guides) => onOutput({ guides })} ariaLabel="Show the photo's frame in the viewfinder" />
        </div>
      </section>
    </>
  );
}

/* ── Scene tab ── */

function SceneTab({ scene, onScene, defaultBackdrop }) {
  const activePreset = matchStudioPreset(scene, "photo");
  const stageControls = {
    stage: scene.stage,
    setStage: (stage) => onScene({ stage }),
    stageLight: scene.light,
    setStageLight: (light) => onScene({ light }),
    stageSpot: scene.spot,
    setStageSpot: (spot) => onScene({ spot }),
    stageReflect: scene.reflect,
    setStageReflect: (reflect) => onScene({ reflect }),
    stageBeam: scene.beam,
    setStageBeam: (beam) => onScene({ beam }),
  };
  return (
    <>
      <section className="lv-group">
        <h3 className="lv-group-title">Studio looks</h3>
        <div className="lv-chips" role="group" aria-label="Studio lighting presets">
          {STUDIO_LOOK_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`lv-chip-btn ${activePreset === preset.id ? "is-on" : ""}`}
              aria-pressed={activePreset === preset.id}
              title={preset.note}
              onClick={() => {
                const patch = getStudioPresetPatch(preset.id, "photo");
                if (patch) onScene(patch);
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </section>
      <StageSection s={stageControls} notes={STAGE_NOTES}>
        <FloorField id="pm-floor-label" value={scene.floor} onChange={(floor) => onScene({ floor })} />
      </StageSection>
      <section className="lv-group">
        <h3 className="lv-group-title">Light</h3>
        <Slider id="pm-light" label="Fill light" value={scene.lightLevel} min={0} max={3} step={0.05} format={(v) => `${v.toFixed(2)}×`} onChange={(lightLevel) => onScene({ lightLevel })} />
        <Slider id="pm-dark" label="Dark room" value={scene.dark} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(dark) => onScene({ dark })} />
        <p className="lv-slot-note">Dims the studio, spotlights included, so vehicle lights carry the shot.</p>
      </section>
      <section className="lv-group">
        <h3 className="lv-group-title">Vehicle lights</h3>
        <Slider id="pm-light-glow" label="Glow" value={scene.lightGlow} min={0} max={2} step={0.05} format={(v) => `${v.toFixed(2)}×`} onChange={(lightGlow) => onScene({ lightGlow })} />
        <Slider id="pm-light-spill" label="Light on surroundings" value={scene.lightSpill} min={0} max={3} step={0.05} format={(v) => `${v.toFixed(2)}×`} onChange={(lightSpill) => onScene({ lightSpill })} />
        <Slider id="pm-light-haze" label="Haze" value={scene.haze} min={0} max={2} step={0.05} format={(v) => (v <= 0 ? "Off" : `${v.toFixed(2)}×`)} onChange={(haze) => onScene({ haze })} />
      </section>
      {scene.stage !== "showroom" ? (
        <section className="lv-group">
          <h3 className="lv-group-title">Backdrop</h3>
          <div className="lv-colors">
            <ColorLine label="Background" value={scene.backdrop} onChange={(backdrop) => onScene({ backdrop })} onReset={() => onScene({ backdrop: defaultBackdrop })} />
          </div>
        </section>
      ) : null}
    </>
  );
}

export default function PhotoInspector({
  onResize,
  tab,
  onTab,
  inert,
  settings,
  selected,
  runtime,
  desktop,
  defaultBackdrop,
  onObject,
  onTogglePlay,
  onScene,
  onLens,
  onSaveShot,
  onUseShot,
  onDeleteShot,
  onShootAllShots,
  onRecordDolly,
  onStopDolly,
  dollyProgress = null,
  busy = false,
  onOutput,
}) {
  const isVehicle = selected?.kind === "vehicle";
  // The Vehicle tab exists while a vehicle is selected; otherwise its content falls back to Object.
  const shown = tab === "vehicle" && !isVehicle ? "object" : tab;
  return (
    <aside className="lv-inspector" aria-label="Inspector" inert={inert}>
      {onResize ? <PaneResizer side="insp" label="Resize the inspector" setWidth={onResize} /> : null}
      <InspectorTabs
        tabs={[
          { id: "object", label: "Object" },
          ...(isVehicle ? [{ id: "vehicle", label: "Vehicle" }] : []),
          { id: "camera", label: "Camera" },
          { id: "scene", label: "Scene" },
        ]}
        active={shown}
        onChange={onTab}
      />
      <div className="lv-inspector-scroll custom-scrollbar">
        {shown === "vehicle" ? <VehicleTab key={selected.id} object={selected} runtime={runtime} desktop={desktop} onChange={onObject} /> : null}
        {shown === "object" ? (
          <ObjectTab
            object={selected}
            runtime={runtime}
            desktop={desktop}
            lit={Boolean(selected && litObjectIds(settings.objects).includes(selected.id))}
            showroom={settings.scene.stage === "showroom"}
            onChange={onObject}
            onTogglePlay={onTogglePlay}
          />
        ) : null}
        {shown === "camera" ? (
          <CameraTab
            settings={settings}
            desktop={desktop}
            busy={busy}
            dollyProgress={dollyProgress}
            onLens={onLens}
            onSaveShot={onSaveShot}
            onUseShot={onUseShot}
            onDeleteShot={onDeleteShot}
            onShootAllShots={onShootAllShots}
            onRecordDolly={onRecordDolly}
            onStopDolly={onStopDolly}
            onOutput={onOutput}
          />
        ) : null}
        {shown === "scene" ? <SceneTab scene={settings.scene} onScene={onScene} defaultBackdrop={defaultBackdrop} /> : null}
      </div>
    </aside>
  );
}

