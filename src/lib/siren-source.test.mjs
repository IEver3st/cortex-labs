import test from "node:test";
import assert from "node:assert/strict";

import {
  formatExternalFileReadError,
  formatExtraLightTag,
  formatNumberRanges,
  formatSirenOptionLabel,
  normalizeSirenSource,
  resolveVehicleSirenSelection,
} from "./siren-source.js";

test("normalizeSirenSource keeps valid file and resource picks, stamps, and drops junk", () => {
  assert.deepEqual(
    normalizeSirenSource({ mode: "file", path: "D:\\mods\\carcols.meta", settingId: 42, stamp: 1700000123.9 }),
    { mode: "file", path: "D:\\mods\\carcols.meta", settingId: 42, stamp: 1700000123 },
  );
  assert.deepEqual(
    normalizeSirenSource({ mode: "file", path: "C:\\packs\\police_carcols.xml", settingId: null, stamp: -5 }),
    { mode: "file", path: "C:\\packs\\police_carcols.xml", settingId: null, stamp: 0 },
  );
  assert.equal(normalizeSirenSource({ mode: "file", path: "C:\\packs\\notes.txt" }), null);
  assert.equal(normalizeSirenSource({ mode: "file", path: "" }), null);
  assert.deepEqual(
    normalizeSirenSource({ mode: "resource", settingId: 13 }),
    { mode: "resource", path: "", settingId: 13, stamp: 0 },
  );
  assert.equal(normalizeSirenSource({ mode: "resource", settingId: -1 }), null);
  assert.equal(normalizeSirenSource({ mode: "auto" }), null);
  assert.equal(normalizeSirenSource(null), null);
});

test("resolveVehicleSirenSelection prefers linked setting, then name/single unlinked, never guesses in multi-car packs", () => {
  const s1 = { id: 101, name: "fpiu25" };
  const s2 = { id: 102, name: "charger" };

  // Linked wins outright.
  const linked = resolveVehicleSirenSelection({ linkedSetting: s1, linkedId: 101, resourceSirens: [s1, s2], modelName: "fpiu25" });
  assert.equal(linked.setting, s1);
  assert.equal(linked.origin, "linked");
  assert.equal(linked.unlinked, false);

  // Single unlinked setting auto-previews with a clear unlinked hint.
  const single = resolveVehicleSirenSelection({ resourceSirens: [s1], modelName: "othercar" });
  assert.equal(single.setting, s1);
  assert.equal(single.origin, "resource");
  assert.equal(single.unlinked, true);
  assert.match(single.statusHint, /carvariations\.meta/i);

  // Multiple unlinked settings match exact modelName when present.
  const matched = resolveVehicleSirenSelection({ resourceSirens: [s1, s2], modelName: "CHARGER" });
  assert.equal(matched.setting, s2);
  assert.equal(matched.unlinked, true);

  // Multiple unlinked settings without a name match wait for the user to pick instead of guessing.
  const ambiguous = resolveVehicleSirenSelection({ resourceSirens: [s1, s2], modelName: "tahoe" });
  assert.equal(ambiguous.setting, null);
  assert.equal(ambiguous.options.length, 2);
  assert.match(ambiguous.reason, /2 settings/i);

  // Explicit resource pick selects the chosen id.
  const picked = resolveVehicleSirenSelection({
    resourceSirens: [s1, s2],
    source: { mode: "resource", settingId: 102 },
    modelName: "tahoe",
  });
  assert.equal(picked.setting, s2);
  assert.equal(picked.origin, "resource");
  assert.equal(picked.unlinked, true);
});

test("resolveVehicleSirenSelection handles standalone carcols.meta files and error states", () => {
  const s1 = { id: 500, name: "patrol" };
  const s2 = { id: 501, name: "slicktop" };

  const fromFile = resolveVehicleSirenSelection({
    source: { mode: "file", path: "C:\\downloads\\carcols.meta", settingId: null },
    customFile: "C:\\downloads\\carcols.meta",
    customSirens: [s1, s2],
    modelName: "slicktop",
  });
  assert.equal(fromFile.setting, s2);
  assert.equal(fromFile.origin, "file");
  assert.equal(fromFile.options.length, 2);
  assert.match(fromFile.statusHint, /carcols\.meta/i);

  const failed = resolveVehicleSirenSelection({
    source: { mode: "file", path: "C:\\downloads\\bad.meta", settingId: null },
    customFile: "C:\\downloads\\bad.meta",
    customError: "bad.meta contains no <Sirens> settings.",
  });
  assert.equal(failed.setting, null);
  assert.equal(failed.reason, "bad.meta contains no <Sirens> settings.");

  const missingLinked = resolveVehicleSirenSelection({ linkedId: 77, resourceSirens: [] });
  assert.equal(missingLinked.setting, null);
  assert.match(missingLinked.reason, /77/);

  // Vanished persisted resource settingId surfaces a notice instead of silently jumping.
  const vanishedToLinked = resolveVehicleSirenSelection({
    linkedSetting: s1,
    linkedId: 500,
    resourceSirens: [s1],
    source: { mode: "resource", settingId: 999 },
  });
  assert.equal(vanishedToLinked.setting, s1);
  assert.match(vanishedToLinked.statusHint, /999.*no longer in carcols\.meta/i);

  const vanishedNoFallback = resolveVehicleSirenSelection({
    resourceSirens: [s1, s2],
    source: { mode: "resource", settingId: 999 },
    modelName: "other",
  });
  assert.equal(vanishedNoFallback.setting, null);
  assert.match(vanishedNoFallback.reason, /999.*no longer in carcols\.meta/i);
});

test("formatExternalFileReadError gives restart scope guidance without leaking paths", () => {
  const scopeErr = formatExternalFileReadError("E:\\packs\\police\\carcols.meta", new Error("forbidden path: E:\\packs\\police\\carcols.meta"));
  assert.match(scopeErr, /carcols\.meta/);
  assert.match(scopeErr, /after restart/i);
  assert.match(scopeErr, /pick it again/i);
  assert.doesNotMatch(scopeErr, /E:\\packs/);

  const genericErr = formatExternalFileReadError("D:\\els\\police.xml", new Error("ENOENT"));
  assert.equal(genericErr, "Couldn't read police.xml: ENOENT");
});

test("formatting helpers summarize siren labels and extra light ranges cleanly", () => {
  assert.equal(formatSirenOptionLabel({ id: 13, name: "police_cruiser" }), "13 · police_cruiser");
  assert.equal(formatSirenOptionLabel({ id: 13, name: "" }), "ID 13");
  assert.equal(formatNumberRanges([1, 2, 3, 5, 6, 9]), "1–3, 5–6, 9");
  assert.equal(formatExtraLightTag({ sirens: [1], steady: false }), "Siren 1");
  assert.equal(formatExtraLightTag({ sirens: [1, 2, 3, 4], steady: true }), "Sirens 1–4 · Steady light");
  assert.equal(formatExtraLightTag({ sirens: [], steady: true }), "Steady light");
  assert.equal(formatExtraLightTag({ sirens: [], steady: false }), "");
});
