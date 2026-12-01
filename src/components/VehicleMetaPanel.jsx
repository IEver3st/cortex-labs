import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { readDir, readTextFile } from "@tauri-apps/plugin-fs";
import { createEmptyResourceMeta, parseCarcolsMeta } from "../lib/vehicle-meta.js";
import { readModelResourceMeta } from "../lib/resource-meta-files.js";
import { readModelTextures, simulateModel } from "./workspace/useVehicleDoctor";
import { findUlcConfig } from "../lib/ulc-config.js";
import { CARCOLS_EXTENSIONS, MAX_CARCOLS_BYTES, fileBaseName, formatExternalFileReadError, resolveVehicleSirenSelection } from "../lib/siren-source.js";
import MetaPanel from "./MetaPanel";
import PackDoctorHealth from "./PackDoctorHealth";
import VehicleLightsPanel from "./VehicleLightsPanel";
import VehiclePlatePanel from "./VehiclePlatePanel";
import VehiclePartsPanel from "./VehiclePartsPanel";

export default function VehicleMetaPanel({ modelPath, modelInfo, isTauriRuntime, onApplyLivery, onApplyColors, onToggleExtra, steeringAngle = 0, onSteeringChange, vehicleParts = null, vehiclePartControls = null, roofClip = null, lights, onLightsChange, getLightTime, plate, onPlateChange, plateStatus, extrasPlan, extrasState, onExtrasStateChange, els = null, active = true, meshStats = null, onCountGeometry }) {
  const [scan, setScan] = useState(() => ({ path: "", status: "idle", root: "", meta: createEmptyResourceMeta() }));
  const [revision, setRevision] = useState(0);
  const [textures, setTextures] = useState(null);
  const [liveryIndex, setLiveryIndex] = useState(0);
  const [colorIndex, setColorIndex] = useState(null);
  const [notice, setNotice] = useState("");
  const [carcolsError, setCarcolsError] = useState("");
  const [carcolsBusy, setCarcolsBusy] = useState(false);
  const [extras, setExtras] = useState([]);
  useEffect(() => { setExtras(modelInfo?.extras || []); }, [modelInfo]);
  const modelName = modelPath?.split(/[\\/]/).pop()?.replace(/\.(yft|clmesh)$/i, "").replace(/_hi$/i, "") || "";
  useEffect(() => {
    setLiveryIndex(0);
    setColorIndex(null);
    setNotice("");
    setCarcolsError("");
    setTextures(null);
    if (!isTauriRuntime || !modelPath || !/\.(yft|clmesh)$/i.test(modelPath)) {
      setScan({ path: modelPath, status: "idle", root: "", meta: createEmptyResourceMeta() });
      return;
    }
    const controller = new AbortController();
    setScan({ path: modelPath, status: "scanning", root: "", meta: createEmptyResourceMeta() });
    (async () => {
      await invoke("allow_model_resource", { path: modelPath });
      if (controller.signal.aborted) return;
      const result = await readModelResourceMeta(modelPath, { readDir, readTextFile, signal: controller.signal });
      if (controller.signal.aborted) return;
      setScan({ path: modelPath, status: "ready", ...result });
      const listed = await readModelTextures(modelPath, result.meta, modelName, { root: result.root, signal: controller.signal });
      if (listed && !controller.signal.aborted) setTextures(listed);
    })().catch((error) => {
      if (controller.signal.aborted) return;
      const message = String(error?.message || error);
      setScan((current) => ({ ...current, status: "ready", meta: { ...current.meta, errors: [...current.meta.errors, { path: modelPath, message }] } }));
    });
    return () => controller.abort();
  }, [modelPath, modelName, isTauriRuntime, revision]);
  const sim = useMemo(() => modelName && scan.path === modelPath ? simulateModel(scan, modelName, textures, modelInfo) : null, [scan, modelName, modelPath, textures, modelInfo]);
  // The resource's ULC config for this model, if its lighting script has one.
  const ulcResult = useMemo(() => {
    for (const file of scan.path === modelPath ? scan.ulcFiles || [] : []) {
      try {
        const config = findUlcConfig(file.text, modelName);
        if (config) return { config, path: file.path, error: "" };
      } catch (error) {
        return { config: null, path: file.path, error: String(error?.message || error) };
      }
    }
    return { config: null, path: "", error: "" };
  }, [scan, modelPath, modelName]);
  // Hand the model's carcols siren setting (linked, unlinked resource, or
  // user-loaded standalone file) and ULC config to the viewer's light preview.
  const sirenSource = lights?.sirenSource || null;
  const customCarcols = lights?.customCarcols || null;
  const scanReady = scan.status === "ready" && scan.path === modelPath;
  const sirenSelection = useMemo(() => resolveVehicleSirenSelection({
    linkedSetting: sim?.sirenSetting || null,
    linkedId: sim?.ids?.sirenIds?.[0] ?? null,
    resourceSirens: scanReady ? scan.meta.sirens : [],
    customFile: customCarcols?.path || sirenSource?.path || "",
    customSirens: customCarcols?.sirens || [],
    customError: customCarcols?.error || "",
    source: sirenSource,
    modelName,
  }), [sim, scanReady, scan.meta.sirens, customCarcols, sirenSource, modelName]);
  const sirenSetting = sirenSelection.setting || null;
  useEffect(() => {
    if (scanReady || sirenSource?.mode === "file") {
      onLightsChange?.({ setting: sirenSetting, ulc: ulcResult.config });
    }
    // onLightsChange changes identity with the model path, which is already a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sirenSetting, ulcResult, scanReady, modelPath, sirenSource?.mode]);

  const loadCarcolsFromPath = useCallback(async (path, { keepSettingId = false, activateSirens = false } = {}) => {
    if (!isTauriRuntime || !onLightsChange || !path) return;
    const label = fileBaseName(path) || "carcols.meta";
    setCarcolsError("");
    setCarcolsBusy(true);
    try {
      let text;
      try {
        text = await readTextFile(path);
      } catch (error) {
        throw new Error(formatExternalFileReadError(path, error));
      }
      if (text.length > MAX_CARCOLS_BYTES) throw new Error(`${label} exceeds the 8 MiB scan limit.`);
      const parsed = parseCarcolsMeta(text, path);
      if (!parsed.sirens.length) throw new Error(`${label} contains no <Sirens> settings.`);
      const sameFile = sirenSource?.mode === "file"
        && sirenSource.path.toLowerCase() === path.toLowerCase();
      const preservedId = (keepSettingId || sameFile)
        && sirenSource?.settingId != null
        && parsed.sirens.some((entry) => entry.id === sirenSource.settingId)
        ? sirenSource.settingId
        : null;
      const patch = {
        sirenSource: { mode: "file", path, settingId: preservedId, stamp: Date.now() },
        customCarcols: { path, sirens: parsed.sirens, error: "" },
      };
      if (activateSirens) {
        patch.switches = { ...(lights?.switches || {}), sirens: true };
      }
      onLightsChange(patch);
    } catch (error) {
      // Keep the current working siren setting intact if the picked or reloaded file fails.
      setCarcolsError(String(error?.message || error));
    } finally {
      setCarcolsBusy(false);
    }
  }, [isTauriRuntime, lights?.switches, onLightsChange, sirenSource]);

  const pickCarcolsFile = useCallback(async () => {
    if (!isTauriRuntime || !onLightsChange) return;
    setCarcolsError("");
    let picked;
    try {
      picked = await open({
        multiple: false,
        directory: false,
        title: "Choose a carcols.meta file",
        filters: [{ name: "carcols.meta", extensions: [...CARCOLS_EXTENSIONS] }],
      });
    } catch (error) {
      setCarcolsError(`Couldn't open the file picker: ${error?.message || error}`);
      return;
    }
    if (typeof picked !== "string" || !picked) return;
    await loadCarcolsFromPath(picked, { activateSirens: true });
  }, [isTauriRuntime, loadCarcolsFromPath, onLightsChange]);

  const reloadCarcolsFile = useCallback(() => {
    if (sirenSource?.mode !== "file" || !sirenSource.path) return;
    loadCarcolsFromPath(sirenSource.path, { keepSettingId: true, activateSirens: false });
  }, [loadCarcolsFromPath, sirenSource]);

  const selectSirenSetting = useCallback((settingId) => {
    if (!onLightsChange) return;
    setCarcolsError("");
    if (sirenSource?.mode === "file") {
      onLightsChange({ sirenSource: { ...sirenSource, settingId } });
    } else {
      onLightsChange({ sirenSource: { mode: "resource", path: "", settingId, stamp: 0 } });
    }
  }, [onLightsChange, sirenSource]);

  const clearSirenSource = useCallback(() => {
    setCarcolsError("");
    onLightsChange?.({ sirenSource: null, customCarcols: null });
  }, [onLightsChange]);

  const sirenSourceControls = useMemo(() => (isTauriRuntime && onLightsChange ? {
    selection: sirenSelection,
    sirenSource,
    customCarcols,
    pickError: carcolsError,
    reloading: carcolsBusy,
    onPickCarcols: pickCarcolsFile,
    onReloadCarcols: reloadCarcolsFile,
    onSelectSetting: selectSirenSetting,
    onClear: clearSirenSource,
  } : null), [carcolsBusy, carcolsError, clearSirenSource, customCarcols, isTauriRuntime, onLightsChange, pickCarcolsFile, reloadCarcolsFile, selectSirenSetting, sirenSelection, sirenSource]);
  const extrasView = extrasPlan
    ? extras.map((extra) => {
      const reason = extrasPlan.reasons?.[extra.index];
      return { ...extra, visible: extrasPlan.on.includes(extra.index), label: reason ? `Extra ${extra.index} · ${reason}` : `Extra ${extra.index}` };
    })
    : extras;
  const applyLivery = (index) => {
    const expectedName = sim?.textureLiveries.expectedTextureNames[index];
    const texture = textures?.find((entry) => entry.name?.toLowerCase() === expectedName?.toLowerCase());
    if (!texture?.path) { setNotice(`Cannot preview ${expectedName}: texture was not found in a nearby YTD.`); return; }
    onApplyLivery(texture.path);
    setLiveryIndex(index);
    setNotice("");
  };
  return <>
    {!isTauriRuntime ? <p className="mp-note">Meta files require the desktop app.</p> : null}
    {notice ? <p className="mp-note" role="status">{notice}</p> : null}
    {onLightsChange ? (
      <VehicleLightsPanel lights={lights} onChange={onLightsChange} modelLights={modelInfo?.lights}
        setting={lights?.setting || null} getTime={getLightTime}
        ulc={lights?.ulc || null} ulcPath={ulcResult.path} ulcError={ulcResult.error}
        extrasPlan={extrasPlan} extrasState={extrasState} onExtrasStateChange={onExtrasStateChange} els={els} active={active}
        sirenSourceControls={sirenSourceControls}
        sirenStatus={!isTauriRuntime ? "Siren patterns come from carcols.meta, which the desktop app reads."
          : scan.status === "scanning" && sirenSource?.mode !== "file" ? "Reading carcols.meta…"
            : sirenSelection.reason} />
    ) : null}
    {onPlateChange && modelInfo?.licensePlates != null ? (
      <VehiclePlatePanel plate={plate} onChange={onPlateChange} status={plateStatus}
        isTauriRuntime={isTauriRuntime} hasPlate={modelInfo.licensePlates > 0} />
    ) : null}
    <VehiclePartsPanel parts={vehicleParts} controls={vehiclePartControls} roofClip={roofClip} />
    <MetaPanel status={scan.status} resourceRoot={scan.root} sources={scan.meta.sources} errors={scan.meta.errors}
      sim={sim} liveryIndex={liveryIndex} onLiveryIndexChange={textures?.length ? applyLivery : undefined}
      selectedColorPreset={colorIndex} onApplyColorPreset={(preset) => { onApplyColors(preset); setColorIndex(preset.index); }}
      extras={extrasView} onToggleExtra={(index, visible) => {
        if (onToggleExtra(index, visible)) setExtras((current) => current.map((entry) => entry.index === index ? { ...entry, visible } : entry));
      }} steerableWheels={Boolean(modelInfo?.steerableWheels)} steeringAngle={steeringAngle} onSteeringChange={onSteeringChange}
      health={<PackDoctorHealth modelPath={modelPath} isTauriRuntime={isTauriRuntime} revision={revision} scan={scan} sim={sim}
        modelInfo={modelInfo} meshStats={meshStats} onCountGeometry={onCountGeometry} onRecheck={() => setRevision((value) => value + 1)} />}
      onRescan={() => setRevision((value) => value + 1)} onOpenFile={(path) => {
        invoke("open_model_meta_file", { modelPath, path })
          .then(() => setNotice(""))
          .catch((error) => setNotice(`Open file failed: ${String(error)}`));
      }} />
  </>;
}
