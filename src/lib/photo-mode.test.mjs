import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_LENS_MM,
  PHOTO_OBJECT_LIMIT,
  filterGameVehicles,
  lensToFov,
  normalizePhotoObject,
  normalizePhotoState,
  objectLabel,
  outputSize,
  photoFileName,
  photoPoseClip,
  placeNewObject,
  normalizeVehicleSettings,
  litObjectIds,
  normalizeObjectLight,
  PHOTO_SPOTLIGHT_LIMIT,
  vehicleClassLabel,
  isCustomLiveryPath,
  normalizeCustomLivery,
  photoVehicleFromSaved,
  resolvePhotoVehicleLightsState,
} from "./photo-mode.js";

test("lens focal length maps to the full-frame vertical field of view", () => {
  assert.ok(Math.abs(lensToFov(24) - 53.13) < 0.01);
  assert.ok(Math.abs(lensToFov(50) - 26.99) < 0.01);
  // Out of range and junk fall back or clamp instead of producing NaN.
  assert.equal(lensToFov(1), lensToFov(14));
  assert.equal(lensToFov("x"), lensToFov(DEFAULT_LENS_MM));
});

test("game objects keep only identifier names; file objects need a supported extension", () => {
  assert.equal(normalizePhotoObject({ kind: "vehicle", name: "Adder" }).name, "adder");
  assert.equal(normalizePhotoObject({ kind: "vehicle", name: "../adder" }), null);
  assert.equal(normalizePhotoObject({ kind: "prop", source: "file", path: "C:\\mods\\cone.ydr" }).name, "cone.ydr");
  assert.equal(normalizePhotoObject({ kind: "vehicle", source: "file", path: "C:\\mods\\car.ydr" }), null);
  assert.equal(normalizePhotoObject({ kind: "boat", name: "jetmax" }), null);
});

test("vehicles restore paint and keep only open doors in range", () => {
  const vehicle = normalizePhotoObject({
    kind: "vehicle",
    name: "police",
    vehicle: { doors: { door_dside_f: 2, bonnet: 0, "../x": 1, boot: 0.5 } },
  });
  assert.deepEqual(vehicle.vehicle.doors, { door_dside_f: 1, boot: 0.5 });
  assert.ok(vehicle.vehicle.paint.primary.color);
});

test("peds fall back to valid presets and the default pose", () => {
  const ped = normalizePhotoObject({ kind: "ped", ped: { gender: "female", body: "nope", pose: "dance" } });
  assert.equal(ped.name, "mp_f_freemode_01");
  assert.equal(ped.ped.pose, "idle");
  assert.match(ped.ped.body, /^f-/);
  assert.match(ped.ped.outfit, /^f-/);
});

test("pose clips resolve per gender, shared pairs, custom clips and the bind pose", () => {
  assert.deepEqual(photoPoseClip({ pose: "idle", gender: "female" }), { dict: "move_f@generic", clip: "idle" });
  assert.equal(photoPoseClip({ pose: "lean", gender: "female" }).clip, "idle_a");
  assert.equal(photoPoseClip({ pose: "bind" }), null);
  assert.deepEqual(photoPoseClip({ pose: "custom", dict: "mp_arresting", clip: "idle" }), { dict: "mp_arresting", clip: "idle" });
  assert.equal(photoPoseClip({ pose: "custom", dict: "a b", clip: "idle" }), null);
});

test("new objects line up without overlapping", () => {
  const first = { kind: "vehicle", position: placeNewObject([], "vehicle") };
  assert.deepEqual(first.position, [0, 0, 0]);
  const second = { kind: "vehicle", position: placeNewObject([first], "vehicle") };
  const third = { kind: "ped", position: placeNewObject([first, second], "ped") };
  const xs = [first, second, third].map((item) => item.position[0]);
  assert.equal(new Set(xs).size, 3);
  assert.ok(Math.abs(second.position[0]) >= 3.4);
});

test("state normalisation caps objects, drops duplicates and repairs the selection", () => {
  const objects = Array.from({ length: PHOTO_OBJECT_LIMIT + 4 }, (_, index) => ({ id: `o${index}`, kind: "prop", name: `prop_${index}` }));
  objects.push({ id: "o1", kind: "prop", name: "dup" });
  const state = normalizePhotoState({ objects, selectedId: "missing", output: { preset: "nope" } });
  assert.equal(state.objects.length, PHOTO_OBJECT_LIMIT);
  assert.equal(state.selectedId, "o0");
  assert.deepEqual(outputSize(state.output), { width: 1920, height: 1080 });
  assert.equal(normalizePhotoState(null).scene.stage, "showroom");
  assert.equal(normalizePhotoState({ camera: { position: [0, 1], target: [0, 0, 0] } }).camera, null);
});

test("vehicle catalogue filter matches every token across name, display name and make", () => {
  const list = [
    { name: "police", gameName: "POLICE", make: "VAPID", vehicleClass: "VC_EMERGENCY" },
    { name: "adder", gameName: "ADDER", make: "TRUFFADE", vehicleClass: "VC_SUPER" },
    { name: "club", gameName: "CLUB", make: "BF", vehicleClass: "VC_COMPACTS" },
  ];
  // The game's two spellings of one class filter and label as one.
  assert.deepEqual(filterGameVehicles(list, { vehicleClass: "VC_COMPACT" }).map((v) => v.name), ["club"]);
  assert.equal(vehicleClassLabel("VC_COMPACTS"), "Compacts");
  assert.deepEqual(filterGameVehicles(list, { query: "vapid pol" }).map((v) => v.name), ["police"]);
  assert.deepEqual(filterGameVehicles(list, { vehicleClass: "VC_SUPER" }).map((v) => v.name), ["adder"]);
  assert.equal(filterGameVehicles(list, {}).length, 3);
});

test("labels and file names come from the scene's objects", () => {
  assert.equal(objectLabel({ source: "file", path: "D:\\cars\\mycar_hi.yft" }), "mycar_hi");
  assert.equal(objectLabel({ source: "game", name: "adder" }), "adder");
  // A ped's label follows its current gender, not the name it was added with.
  assert.equal(objectLabel({ kind: "ped", name: "mp_m_freemode_01", ped: { gender: "female" } }), "mp_f_freemode_01");
  assert.equal(photoFileName([{ name: "adder", hidden: true }, { name: "police" }]), "police_photo.png");
  assert.equal(photoFileName([]), "photo.png");
});

test("vehicle settings keep valid mods, extras, livery, roof, steering and plate", () => {
  const vehicle = normalizeVehicleSettings({
    roof: 3,
    steering: -90,
    livery: 2,
    extras: { 1: true, 2: false, 7: "yes", 400: true },
    mods: { kit: " 211_elegy1_modkit ", slots: { vmt_spoiler: 3, VMT_ROOF: -1, "bad slot": 1, VMT_SKIRT: 1.5 } },
    plate: { style: 2, text: "photo mode" },
  });
  assert.equal(vehicle.roof, 1);
  assert.equal(vehicle.steering, -60);
  assert.equal(vehicle.livery, 2);
  assert.deepEqual(vehicle.extras, { 1: true });
  assert.deepEqual(vehicle.mods, { kit: "211_elegy1_modkit", slots: { VMT_SPOILER: 3 } });
  assert.equal(vehicle.plate.style, 2);
  assert.match(vehicle.plate.text, /^[A-Z0-9 ]+$/);
  // Older saves without these fields get the stock vehicle.
  const plain = normalizeVehicleSettings({});
  assert.deepEqual([plain.roof, plain.steering, plain.livery, plain.extras, plain.mods], [0, 0, null, {}, { kit: "", slots: {} }]);
});

test("object spotlights default on, keep valid settings and light at most the cap", () => {
  assert.deepEqual(normalizeObjectLight(undefined), { on: true, strength: 1, from: "", color: null, beam: true });
  assert.deepEqual(
    normalizeObjectLight({ on: false, strength: 9, from: "left", color: "#FF0000", beam: false }),
    { on: false, strength: 3, from: "left", color: "#ff0000", beam: false },
  );
  assert.equal(normalizeObjectLight({ from: "under", color: "red" }).from, "");
  const objects = Array.from({ length: PHOTO_SPOTLIGHT_LIMIT + 3 }, (_, index) => ({
    id: `o${index}`,
    hidden: index === 0,
    light: { on: index !== 1 },
  }));
  const lit = litObjectIds(objects);
  assert.equal(lit.length, PHOTO_SPOTLIGHT_LIMIT);
  assert.ok(!lit.includes("o0") && !lit.includes("o1"));
});

test("custom livery normalization accepts supported image formats and drops invalid paths", () => {
  assert.equal(isCustomLiveryPath("C:\\liveries\\lspd.png"), true);
  assert.equal(isCustomLiveryPath("C:\\liveries\\lspd.PSD"), true);
  assert.equal(isCustomLiveryPath("C:\\liveries\\lspd.pdn"), true);
  assert.equal(isCustomLiveryPath("C:\\liveries\\lspd.dds"), true);
  assert.equal(isCustomLiveryPath("C:\\liveries\\police.yft"), false);
  assert.deepEqual(normalizeCustomLivery({ path: "D:\\art\\patrol.png", stamp: 1234.9 }), { path: "D:\\art\\patrol.png", stamp: 1234 });
  assert.deepEqual(normalizeCustomLivery("D:\\art\\patrol.psd"), { path: "D:\\art\\patrol.psd", stamp: 0 });
  assert.equal(normalizeCustomLivery({ path: "D:\\art\\bad.exe" }), null);
});

test("saved vehicles convert cleanly into Photo Mode vehicles with paint, livery, mods, extras and plate", () => {
  const converted = photoVehicleFromSaved({
    id: "veh-1",
    name: "LSPD Explorer",
    modelPath: "D:\\cars\\fpiu25.yft",
    paint: { primary: { color: "#101820", finish: "metallic" } },
    mods: { kitName: "fpiu25_kit", mods: { VMT_SPOILER: 2 } },
    livery: 3,
    texturePath: "D:\\art\\lspd_patrol.psd",
    extras: { motion: "park", buttons: [4], overrides: { 1: true, 2: false } },
    plate: { style: 4, text: "LSPD 01" },
  });
  assert.equal(converted.kind, "vehicle");
  assert.equal(converted.source, "file");
  assert.equal(converted.label, "LSPD Explorer");
  assert.equal(objectLabel(normalizePhotoObject(converted)), "LSPD Explorer");
  assert.deepEqual(converted.vehicle.customLivery, { path: "D:\\art\\lspd_patrol.psd", stamp: 0 });
  assert.deepEqual(converted.vehicle.mods, { kit: "fpiu25_kit", slots: { VMT_SPOILER: 2 } });
  assert.equal(converted.vehicle.livery, 3);
  assert.deepEqual(converted.vehicle.extras, { 1: true });
  assert.deepEqual(converted.vehicle.extrasDisabled, [2]);
  assert.deepEqual(converted.vehicle.ulc, { motion: "park", buttons: [4] });
  assert.equal(converted.vehicle.plate.text, "LSPD 01");
  assert.equal(photoVehicleFromSaved({ modelPath: "D:\\old\\car.dff" }), null);
});

test("resolvePhotoVehicleLightsState auto-enables siren extras, respects manual off overrides, and supports standalone carcols and ELS", () => {
  const siren = { id: 13, name: "police", sirens: [{ flash: true }] };
  const baseObj = normalizePhotoObject({
    kind: "vehicle",
    source: "file",
    path: "D:\\cars\\police.yft",
    vehicle: { lights: { sirens: true } },
  });

  // Auto-enables siren-carrying extra 1 when emergency lights are on.
  const auto = resolvePhotoVehicleLightsState({
    object: baseObj,
    setup: { modelName: "police", sirenSetting: siren, linkedSirenId: 13, availableSirens: [siren] },
    availableExtras: [1, 2],
    lightExtras: { 1: { sirens: [1, 2], steady: false } },
  });
  assert.equal(auto.sirenSelection.setting, siren);
  assert.deepEqual(auto.extrasPlan.on, [1]);
  assert.equal(auto.extrasPlan.reasons[1], "Siren lights");

  // Manual off override keeps extra 1 off even while emergency lights run, while autoPlan keeps the baseline.
  const overridden = resolvePhotoVehicleLightsState({
    object: { ...baseObj, vehicle: { ...baseObj.vehicle, extrasDisabled: [1] } },
    setup: { modelName: "police", sirenSetting: siren, linkedSirenId: 13, availableSirens: [siren] },
    availableExtras: [1, 2],
    lightExtras: { 1: { sirens: [1, 2], steady: false } },
  });
  assert.deepEqual(overridden.extrasPlan.on, []);
  assert.deepEqual(overridden.autoPlan.on, [1]);

  // ELS mode without a loaded VCF forces carcols sirens off so hidden sirens never flash.
  const elsMissing = resolvePhotoVehicleLightsState({
    object: {
      ...baseObj,
      vehicle: { ...baseObj.vehicle, lights: { ...baseObj.vehicle.lights, sirens: true }, els: { mode: "els", vcfPath: "" } },
    },
    setup: { modelName: "police", sirenSetting: siren, linkedSirenId: 13, availableSirens: [siren] },
    elsData: { path: "", config: null, pack: null, linkedEnabled: false },
    availableExtras: [1, 2],
    lightExtras: { 1: { sirens: [1, 2], steady: false } },
  });
  assert.equal(elsMissing.elsEnabled, true);
  assert.equal(elsMissing.elsLive, null);
  assert.equal(elsMissing.elsActive, false);
  assert.equal(elsMissing.effectiveSirenSetting, null);
  assert.equal(elsMissing.effectiveSwitches.sirens, false);
  assert.deepEqual(elsMissing.extrasPlan.on, []);
  assert.deepEqual(elsMissing.autoPlan.on, []);

  // Standalone carcols.meta file resolves cleanly without a resource setting.
  const customFile = resolvePhotoVehicleLightsState({
    object: {
      ...baseObj,
      vehicle: { ...baseObj.vehicle, sirenSource: { mode: "file", path: "C:\\dl\\carcols.meta", settingId: null } },
    },
    setup: { modelName: "police", sirenSetting: null, linkedSirenId: null, availableSirens: [] },
    carcolsFile: { path: "C:\\dl\\carcols.meta", status: "ready", sirens: [siren], error: "" },
    availableExtras: [1],
    lightExtras: { 1: { sirens: [1], steady: false } },
  });
  assert.equal(customFile.sirenSelection.origin, "file");
  assert.equal(customFile.sirenSelection.setting, siren);
  assert.deepEqual(customFile.extrasPlan.on, [1]);

  // ELS mode activates when selected with a parsed VCF.
  const elsConfig = {
    dialect: "els-v8",
    lights: [{ kind: "extra", id: 1, controlled: true, color: "red" }],
    v8: {
      primary: { format: "leds", preset: 1 },
      secondary: { format: "leds", preset: 1 },
      warning: { format: "leds", preset: 1 },
      misc: {},
    },
  };
  const elsState = resolvePhotoVehicleLightsState({
    object: {
      ...baseObj,
      vehicle: { ...baseObj.vehicle, els: { mode: "els", vcfPath: "C:\\els\\police.xml", preview: { stage: 3 } } },
    },
    elsData: { path: "C:\\els\\police.xml", config: elsConfig, pack: null, linkedEnabled: true },
    availableExtras: [1],
  });
  assert.equal(elsState.elsEnabled, true);
  assert.equal(elsState.elsActive, true);
  assert.equal(elsState.elsLive.config, elsConfig);
});

test("legacy pre-ELS scenes keep carcols mode while new vehicles default to auto and preserve reload stamps", () => {
  // Older saved vehicle (has vehicle settings, no `els` property) stays on carcols so ELS folders can't change its look.
  const legacy = normalizeVehicleSettings({
    paint: { primary: { color: "#112233", finish: "metallic" } },
    lights: { sirens: true },
  });
  assert.equal(legacy.els.mode, "carcols");

  // Brand-new vehicle and explicit auto keep auto discovery.
  const fresh = normalizeVehicleSettings({});
  assert.equal(fresh.els.mode, "auto");

  // Reload stamps survive normalization for both standalone carcols.meta and ELS VCFs.
  const stamped = normalizeVehicleSettings({
    sirenSource: { mode: "file", path: "D:\\mods\\carcols.meta", settingId: 13, stamp: 1700001111.7 },
    els: { mode: "els", vcfPath: "D:\\els\\police.xml", vcfStamp: 1700002222.4 },
  });
  assert.equal(stamped.sirenSource.stamp, 1700001111);
  assert.equal(stamped.els.vcfStamp, 1700002222);
});
