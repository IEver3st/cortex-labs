import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { createLiveryOverride, findLiverySignPrefix, hasLiveryTarget, listTextureLiveries } from "./vehicle-livery.js";
import { DEPTH_ONLY_RENDER_ORDER, makeDepthOnlyOccluder, releaseDepthOnlyOccluder } from "./native-occluder.js";

function signMesh(textureName = "police4_sign_1") {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
  mesh.userData.nativeMaterial = {
    shaderName: "vehicle_paint3",
    textureBindings: [{ paramName: "DiffuseSampler", textureName, usage: "baseColor", uvSet: 0, resolvedPath: `C:/cache/${textureName}.dds` }],
  };
  mesh.userData.nativeMaterialObject = mesh.material;
  return mesh;
}

const PARENT = {
  manifestPath: "C:\\cache\\police4\\manifest.json",
  textures: [
    { name: "police4_sign_1", relativePath: "textures/police4_sign_1.dds" },
    { name: "POLICE4_SIGN_3", relativePath: "textures/police4_sign_3.dds" },
    { name: "police4_sign_2", relativePath: "textures/police4_sign_2.dds" },
    { name: "other_sign_4", relativePath: "textures/other_sign_4.dds" },
    { name: "police4_sign_5", relativePath: "" },
  ],
};

test("texture liveries are the bound sign's numbers in the dictionary chain", () => {
  const meshes = [new THREE.Mesh(), signMesh()];
  assert.equal(findLiverySignPrefix(meshes), "police4");
  const list = listTextureLiveries(meshes, PARENT);
  assert.equal(list.prefix, "police4");
  assert.deepEqual(list.numbers, [1, 2, 3]);
  assert.equal(list.paths.get(3), "C:\\cache\\police4\\textures\\police4_sign_3.dds");
});

test("nothing to switch between gives no list", () => {
  assert.equal(listTextureLiveries([signMesh()], { ...PARENT, textures: PARENT.textures.slice(0, 1) }), null);
  assert.equal(listTextureLiveries([signMesh("police4_d")], PARENT), null);
  assert.equal(listTextureLiveries([signMesh()], null), null);
});

test("a texture livery swaps the bound sign and restores it exactly", () => {
  const mesh = signMesh();
  const original = new THREE.Texture();
  mesh.material.map = original;
  const sign = new THREE.Texture();
  const override = createLiveryOverride(() => true);

  override.apply([mesh], { sign });
  assert.notEqual(mesh.material.map, original);
  assert.equal(mesh.material.map.source, sign.source);
  assert.equal(override.active, true);

  override.apply([mesh], {});
  assert.equal(mesh.material.map, original);
  assert.equal(override.active, false);

  override.apply([mesh], { sign });
  override.dispose();
  assert.equal(mesh.material.map, original);
});

test("forget drops what was replaced without touching the materials", () => {
  const mesh = signMesh();
  const original = new THREE.Texture();
  mesh.material.map = original;
  const override = createLiveryOverride(() => true);
  override.apply([mesh], { sign: new THREE.Texture() });
  const shown = mesh.material.map;
  override.forget();
  override.restore();
  assert.equal(mesh.material.map, shown);
});

test("a blank sign decal stays a decal: picking a livery swaps its map and restoring puts the blank back", () => {
  const mesh = signMesh();
  const blank = new THREE.Texture();
  blank.userData.fullyTransparent = true;
  mesh.material.map = blank;
  const override = createLiveryOverride(() => true);

  override.apply([mesh], { sign: new THREE.Texture() });
  assert.notEqual(mesh.material.map, blank);
  assert.equal(mesh.material.colorWrite, true);

  override.restore();
  assert.equal(mesh.material.map, blank);
});

test("a livery override never changes a lamp blocker's occluder state", () => {
  const sign = signMesh();
  const blocker = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
  blocker.userData.nativeMaterial = {
    shaderName: "vehicle_badges",
    renderBucket: 0,
    textureBindings: [{ paramName: "DiffuseSampler", textureName: "emiblocker", usage: "baseColor", uvSet: 0, resolvedPath: "C:/cache/emiblocker.dds" }],
  };
  blocker.userData.nativeMaterialObject = blocker.material;
  makeDepthOnlyOccluder(blocker.material, blocker);
  const override = createLiveryOverride(() => true);

  override.apply([sign, blocker], { sign: new THREE.Texture() });
  override.forget();
  assert.equal(blocker.userData.nativeDepthOnly, true);
  assert.equal(blocker.material.userData.nativeDepthOnly, true);
  assert.equal(blocker.material.colorWrite, false);
  assert.equal(blocker.renderOrder, DEPTH_ONLY_RENDER_ORDER);

  // What native-materials' dispose runs for every occluder it made.
  blocker.receiveShadow = true;
  releaseDepthOnlyOccluder(blocker);
  assert.equal(blocker.renderOrder, 0);
  assert.equal(blocker.castShadow, true);
});

test("custom livery takes precedence over mod and sign, falls back to primary paint, and restores cleanly", () => {
  const paintMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshPhysicalMaterial());
  paintMesh.userData.nativeMaterial = {
    shaderName: "vehicle_paint1",
    paintLayer: 1,
    textureBindings: [],
  };
  paintMesh.material.userData.nativeProfile = "paint";
  paintMesh.userData.nativeMaterialObject = paintMesh.material;

  const secondaryMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshPhysicalMaterial());
  secondaryMesh.userData.nativeMaterial = {
    shaderName: "vehicle_paint1",
    paintLayer: 2,
    textureBindings: [],
  };
  secondaryMesh.material.userData.nativeProfile = "paint";
  secondaryMesh.userData.nativeMaterialObject = secondaryMesh.material;

  assert.equal(hasLiveryTarget([paintMesh]), true);
  assert.equal(hasLiveryTarget([secondaryMesh]), false);

  const overlaySetter = (mat, _mesh, tex) => {
    mat.userData.nativeOverlayMap = tex;
    return true;
  };
  const override = createLiveryOverride(overlaySetter);
  const custom = new THREE.Texture();

  // Falls back to primary paint only (leaves secondary paint untouched).
  const fallbackResult = override.apply([paintMesh, secondaryMesh], { custom });
  assert.deepEqual(fallbackResult, { count: 1, fallback: true });
  assert.equal(paintMesh.material.userData.nativeOverlayMap.source, custom.source);
  assert.equal(secondaryMesh.material.userData.nativeOverlayMap, undefined);

  // Restoring clears the overlay with the transparent stand-in.
  override.restore();
  assert.notEqual(paintMesh.material.userData.nativeOverlayMap.source, custom.source);

  // On a sign mesh, custom beats sign and mod without falling back to paint.
  const sign = signMesh();
  const origMap = new THREE.Texture();
  sign.material.map = origMap;
  const signTex = new THREE.Texture();
  const signResult = override.apply([sign], { custom, sign: signTex });
  assert.deepEqual(signResult, { count: 1, fallback: false });
  assert.equal(sign.material.map.source, custom.source);
  override.apply([sign], { sign: signTex });
  assert.equal(sign.material.map.source, signTex.source);
  override.dispose();
  assert.equal(sign.material.map, origMap);
});

test("applies over permanent placeholder slots and never clobbers externally streamed textures on reapply and restore", () => {
  const mesh = signMesh();
  const placeholder = new THREE.Texture();
  placeholder.userData.nativePlaceholder = true;
  mesh.material.map = placeholder;

  const override = createLiveryOverride(() => true);
  const custom = new THREE.Texture();

  // A slot whose native texture failed keeps its neutral placeholder; custom
  // liveries still apply over it and restore the placeholder cleanly when removed.
  assert.deepEqual(override.apply([mesh], { custom }), { count: 1, fallback: false });
  assert.equal(mesh.material.map.source, custom.source);
  override.restore();
  assert.equal(mesh.material.map, placeholder);

  // If a real texture streams in externally while an override is active,
  // reapply and restore must preserve the newly streamed texture rather than
  // putting the placeholder back.
  assert.deepEqual(override.apply([mesh], { custom }), { count: 1, fallback: false });
  const streamedTex = new THREE.Texture();
  mesh.material.map = streamedTex;
  const custom2 = new THREE.Texture();
  assert.deepEqual(override.apply([mesh], { custom: custom2 }), { count: 1, fallback: false });
  assert.equal(mesh.material.map.source, custom2.source);

  override.restore();
  assert.equal(mesh.material.map, streamedTex);
});

test("primary-paint fallback skips mod parts while honoring explicit livery slots on mod parts", () => {
  const bodyPaint = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshPhysicalMaterial());
  bodyPaint.userData.nativeMaterial = { shaderName: "vehicle_paint1", paintLayer: 1, textureBindings: [] };
  bodyPaint.material.userData.nativeProfile = "paint";
  bodyPaint.userData.nativeMaterialObject = bodyPaint.material;

  const modSpoilerPaint = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshPhysicalMaterial());
  modSpoilerPaint.userData.isModPart = true;
  modSpoilerPaint.userData.nativeMaterial = { shaderName: "vehicle_paint1", paintLayer: 1, textureBindings: [] };
  modSpoilerPaint.material.userData.nativeProfile = "paint";
  modSpoilerPaint.userData.nativeMaterialObject = modSpoilerPaint.material;

  const modHoodWithLiverySlot = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshPhysicalMaterial());
  modHoodWithLiverySlot.userData.isModPart = true;
  modHoodWithLiverySlot.userData.nativeMaterial = {
    shaderName: "vehicle_paint3",
    paintLayer: 1,
    textureBindings: [{ paramName: "DiffuseSampler2", textureName: "hood_sign_1", usage: "overlay", uvSet: 1 }],
  };
  modHoodWithLiverySlot.material.userData.nativeProfile = "paint";
  modHoodWithLiverySlot.userData.nativeMaterialObject = modHoodWithLiverySlot.material;

  const overlaySetter = (mat, _mesh, tex) => {
    mat.userData.nativeOverlayMap = tex;
    return true;
  };
  const override = createLiveryOverride(overlaySetter);
  const custom = new THREE.Texture();

  // Pass 2 fallback applies to body primary paint only, never aftermarket mod parts without a livery slot.
  assert.deepEqual(override.apply([bodyPaint, modSpoilerPaint], { custom }), { count: 1, fallback: true });
  assert.equal(bodyPaint.material.userData.nativeOverlayMap.source, custom.source);
  assert.equal(modSpoilerPaint.material.userData.nativeOverlayMap, undefined);

  // Pass 1 still targets a mod part that explicitly binds DiffuseSampler2.
  assert.deepEqual(override.apply([bodyPaint, modSpoilerPaint, modHoodWithLiverySlot], { custom }), { count: 1, fallback: false });
  assert.equal(modHoodWithLiverySlot.material.userData.nativeOverlayMap.source, custom.source);
  assert.equal(modSpoilerPaint.material.userData.nativeOverlayMap, undefined);
  override.dispose();
});
