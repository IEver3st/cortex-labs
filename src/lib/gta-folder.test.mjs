import { test } from "node:test";
import assert from "node:assert/strict";
import { describeGtaFolderStatus, isGtaFolderError } from "./gta-folder.js";

test("isGtaFolderError recognizes missing, invalid, and Enhanced GTA V errors", () => {
  assert.equal(
    isGtaFolderError("Game files unavailable: GTA V installation was not found, so ped assets cannot be listed."),
    true,
  );
  assert.equal(isGtaFolderError("GTA V installation was not found."), true);
  assert.equal(
    isGtaFolderError(new Error("Selected GTA V folder 'E:\\GTAV' does not contain GTA5.exe.")),
    true,
  );
  assert.equal(
    isGtaFolderError("Selected GTA V folder 'C:\\GTAVEnhanced' is GTA V Enhanced; GTA V Legacy (GTA5.exe) is required."),
    true,
  );
  assert.equal(
    isGtaFolderError("GTA V archives in 'D:\\GTAV' could not be loaded, so animations are unavailable."),
    true,
  );
  assert.equal(isGtaFolderError("Choose your GTA V folder so Studio can read this RESIDENT.rpf pack."), true);
});

test("isGtaFolderError ignores unrelated asset errors", () => {
  assert.equal(isGtaFolderError(""), false);
  assert.equal(isGtaFolderError(null), false);
  assert.equal(isGtaFolderError("No jbib_099 drawable in the game files"), false);
  assert.equal(isGtaFolderError("Ped 'mystery' was not found in the game files (no mystery.ymt)."), false);
  assert.equal(isGtaFolderError("Bridge request cancelled."), false);
});

test("describeGtaFolderStatus covers browser, detected, configured, missing, enhanced_only, and invalid", () => {
  const browser = describeGtaFolderStatus(null, { isTauriRuntime: false });
  assert.equal(browser.tone, "idle");
  assert.equal(browser.needsAction, false);

  const detected = describeGtaFolderStatus({
    status: "detected",
    activePath: "C:\\Games\\Grand Theft Auto V",
    detectedPath: "C:\\Games\\Grand Theft Auto V",
    detectedSource: "Steam",
    supported: true,
  });
  assert.equal(detected.tone, "ok");
  assert.equal(detected.title, "Detected automatically (Steam)");
  assert.equal(detected.canReset, false);
  assert.equal(detected.needsAction, false);

  const configured = describeGtaFolderStatus({
    status: "configured",
    activePath: "E:\\GTAV",
    configuredPath: "E:\\GTAV",
    supported: true,
  });
  assert.equal(configured.tone, "ok");
  assert.equal(configured.canReset, true);
  assert.equal(configured.path, "E:\\GTAV");

  const enhanced = describeGtaFolderStatus({
    status: "enhanced_only",
    enhancedPath: "C:\\Program Files\\Rockstar Games\\Grand Theft Auto V Enhanced",
    supported: true,
  });
  assert.equal(enhanced.tone, "warn");
  assert.equal(enhanced.needsAction, true);
  assert.match(enhanced.title, /Enhanced/i);

  const invalid = describeGtaFolderStatus({
    status: "invalid",
    configuredPath: "F:\\Gone\\GTAV",
    detectedPath: "D:\\SteamLibrary\\steamapps\\common\\Grand Theft Auto V",
    detectedSource: "Steam",
    issue: "This folder doesn't exist any more.",
    supported: true,
  });
  assert.equal(invalid.tone, "error");
  assert.equal(invalid.canReset, true);
  assert.equal(invalid.needsAction, true);
  assert.equal(invalid.suggestedPath, "D:\\SteamLibrary\\steamapps\\common\\Grand Theft Auto V");
  assert.equal(invalid.suggestedLabel, "Use detected (Steam)");

  const missing = describeGtaFolderStatus({
    status: "missing",
    supported: true,
  });
  assert.equal(missing.tone, "warn");
  assert.equal(missing.needsAction, true);
  assert.equal(missing.canReset, false);
});
