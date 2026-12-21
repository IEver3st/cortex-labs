# Changelog

All notable changes to Cortex Studio are documented here.

---

## [6.5.8] - 2026-12-18

Livery writes now default to BC7 with 4096 × 4096 HI and 1024 × 1024 LOW textures.

### Improved

- Write each staged livery to both vehicle dictionaries when a matching pair exists. Choose **Keep existing files and sizes** to use the vehicle's original layout. Canvas replaces existing copies only.
- Choose BC7, DXT5 or DXT1 and review the size and estimated memory use for each file before writing. Studio reopens the files to check the output.

### Fixed

- A same-size DDS can no longer override your compression choice. BC7 encoding failures stop the write so you can retry without silently switching to DXT5.

---

## [6.5.7] - 2026-12-14

Restores missing Photoshop strokes and fixes texture placement and loading in Livery and Multi.

### Fixed

- Restored missing Photoshop inside strokes along straight layer edges in PSD previews and Variant Builder. Strokes follow the original layer even when it extends beyond the canvas or a clipping mask.
- Restored outline-only Photoshop shapes and preserved stroke order, blend modes and layer opacity. Clipped styles can now reach into the visible area from beyond the clipping base.
- Fixed missing inner glows and shadows on tightly cropped layers, invisible glows erasing strokes, and fill layers losing partial coverage outside reduced-density masks.
- Fixed Multi choosing the wrong livery UVs and both viewers keeping livery coordinates after clearing a texture. Numbered paint textures such as `patrol_sign_20` no longer trigger window targeting, and secondary paint names work without shader metadata.
- Fixed TGA and fallback DDS texture loading for vehicle bodies and windows. Previews now keep texture wrapping and vertical orientation separate across viewers and modes.

---

## [6.5.6] - 2026-12-02

Upgrades Livery Canvas with template-free backdrops and sheet-only reference guides, crisp UV part outlines, one-click solid part colouring, and independent width/height, skew, vertical flip, and asymmetry controls.

### Added

- **Livery Canvas backdrop modes, sheet-only template guide, and crisp UV part outlines:** Added a **Backdrop** selector (**Livery**, **Clear**, and **Colour**) to Livery Canvas so artists can build a livery from scratch over the vehicle's paint or a solid base without baking a reference template onto the 3D vehicle, exports, or written `.ytd` liveries. When **Backdrop** is **Clear** or **Colour**, any loaded template or image in the Livery step stays visible strictly on the 2D sheet as an adjustable **Guide** (with a sheet-bar toggle and opacity slider) and never enters the model preview or outputs. **Parts** now also draws crisp 1px screen-space UV island outlines at every zoom level.
- **Livery Canvas part colouring (`Fill part`):** Added a dedicated **Fill part** bucket tool that floods any clicked vehicle or sheet UV part with a solid colour (with seam bleed automatically clipped against neighbouring parts so close panels don't bleed into one another). Fill stays armed for painting multiple panels in a row, recolours an existing unlinked fill in place, supports opacity, Normal/Multiply blending, **Other side** mirroring, sheet click-selection, and decal sets.
- **Livery Canvas non-uniform scaling, skew, vertical flip, and clearer asymmetry controls:** Added independent **Width** and **Height** sliders with a **Lock aspect** toggle, 4 corner + 4 unlocked edge resize handles on the 2D sheet (Shift toggles proportion lock, Ctrl resizes from centre), a **Skew** slider (−60° to 60°), horizontal and vertical **Flip**, unlocked non-uniform text stretching, and an **Unlink other side** action on originals alongside explicit disabled look controls on linked twins so edits never silently overwrite across sides. Canvas `.json` files and decal kits bump to schema v2 only when v2 features are used (keeping v1 backward compatibility otherwise).

---

## [6.5.5] - 2026-12-01

Fixes high-resolution `+hi.ytd` liveries being overridden by base `.ytd` files on base `.yft` vehicles, rescues Photoshop Layer Styles that `ag-psd` silently dropped on real-world PSDs, and fixes 300 PPI strokes and patterns being over-scaled 4.17×.

### Fixed

- **High-resolution `+hi.ytd` liveries ignored when opening base `.yft` models** — When a vehicle ships both `<model>.ytd` and `<model>+hi.ytd` (or `_hi.ytd`), opening the base `<model>.yft` previously loaded the base `.ytd` first instead of the HD `+hi.ytd` override, so the initial vehicle view showed the older or lower-resolution texture until a livery slot was manually clicked in the **Liveries** panel. The CodeWalker bridge, Rust sibling-dictionary scope, and lens-texture helpers now prefer `+hi.ytd` / `_hi.ytd` before the base `.ytd` (matching GTA V streaming and the Liveries panel), register hash lookups during batch texture export, and bump the `yft-cache` revision (`v22`) so previously cached parses refresh automatically.
- **Photoshop `.psd` Layer Styles dropped on real-world files or over-scaled at 300 PPI** — Added a tolerant binary Action Descriptor reader (`src/lib/psd-descriptors.js`) for `lmfx`, `lfx2`, `PtFl`, `GdFl`, `SoCo`, and `vscg` (including `Lr16`/`Lr32` layer blocks) and hardened `Patt`/`Pat2`/`Pat3` pattern scanning:
  - Rescues Pattern Overlay, Stroke, Drop Shadow, and other Layer Styles when `ag-psd` silently throws on real Photoshop descriptors (`Ckmt` spread/choke stored as Percent, `Clry.FrgC`/`Clry.BckC` foreground/background gradient stops, `Stripes` gradient interpolation, Pantone/Book colors, missing contour curves, or missing `masterFXSwitch`), preserves `lmfx` multi-effects when a trailing `lfx2` block is present, preserves `PtFl` pattern scale and angle, uses Photoshop's `0..4096` gradient stop scale regardless of smoothness, and emits an explicit caution note instead of dropping styles silently.
  - Stopped multiplying stroke, shadow, glow, and pattern sizes by top-level `lfx2['Scl ']` (which Photoshop stores as `documentPPI / 72 * 100`, e.g. `416.67%` on every 300 PPI document, previously blowing up strokes and patterns by 4.17× and letting thin inside strokes fill entire letters solid black).
  - Hardened `Patt`/`Pat2`/`Pat3` extraction with signature realignment and fallback scanning past misaligned global blocks, plus 1-bit/32-bit/Lab pattern decoding and single-pass inset transparency alpha handling.

---

## [6.5.4] - 2026-12-01

Fixes Photoshop `.psd` Pattern Overlays, Pattern/Gradient Fill layers, Strokes, Drop/Inner Shadows, Glows, dual masks, and Fill 0% layers not rendering when saved without Maximize Compatibility or composited in Variant Builder.

### Fixed

- **Photoshop `.psd` textures and Layer Styles missing on files saved without Maximize Compatibility (and in Variant Builder)** — When Photoshop saves a `.psd` with Maximize Compatibility off, text and shape layers store only their base pixels while patterns, outlines, and shadows live in Layer Styles (`lfx2`/`lmfx`), fill layers (`PtFl`/`GdFl`), and embedded pattern blocks (`Patt`/`Pat2`/`Pat3`) that `ag-psd` previously skipped:
  - Added a direct binary PSD/PSB pattern decoder (`Patt`/`Pat2`/`Pat3`, supporting Raw, PackBits RLE, ZIP, ZIP+prediction, 8/16-bit, RGB/Grayscale/Indexed/CMYK, pattern alpha, and strict bounds/ZIP-expansion checks) and single-pass resource-1057 inspection.
  - Added Layer Style rendering (`Pattern Overlay`, `Color Overlay`, `Gradient Overlay`, multi-instance inside/center/outside `Stroke` with solid/gradient/pattern fills, `Drop Shadow`, `Inner Shadow`, `Outer Glow`, `Inner Glow`, and global light angle) plus `PtFl` Pattern Fill, `GdFl` Gradient Fill, HSB/CMYK/Gray/Lab fill colours, and common adjustment layers (`Invert`, `Hue/Saturation`, `Brightness/Contrast`, `Levels`, `Exposure`, `Black & White`, `Photo Filter`, `Color Balance`, `Threshold`, `Posterize`).
  - Fixed `fillOpacity` (0% Fill no longer hides Layer Styles or clipped layers), combined `realMask` (`-3`) + `mask` (`-2`) + `userMaskDensity` + `vectorMask`, eliminated the 1 px anti-aliased edge fringe on clipping masks, fixed premultiplied alpha mixing on masked pass-through groups, unified **Variant Builder** (`psd-layers.js`) onto the same compositor, and added a quiet caution note under the Livery slot whenever an approximated style (such as Bevel & Emboss or Satin) is encountered on a Maximize-Compatibility-off PSD.

---

## [6.5.3] - 2026-12-01

Fixes corrupted ~3-second MP4 exports across Listing Shoot and Studio video recorders (now strict-CFR FastStart MP4s compatible with DaVinci Resolve and TikTok) and eliminates false missing-texture and missing-part errors on working vehicles.

### Fixed

- **Listing Shoot and Studio MP4 videos showing wrong duration (~3 s) and failing to open in DaVinci Resolve** — Chromium/WebView2 `MediaRecorder` emits fragmented MP4s whose header freezes at the first ~3 s fragment with empty sample tables and jittery variable frame rates. Listing Shoot (turntable and night lights clips), Kit Shoot cycle videos, Prop Studio turntables, and Photo Mode dolly clips now encode strict Constant Frame Rate (CFR) H.264 streams via WebCodecs into standard progressive FastStart MP4 files (`ftyp` + `moov` + `mdat`) with exact movie/track durations and 1-second keyframe indexes; any `MediaRecorder` MP4 fallback (and EUP Studio video export) is automatically remuxed from fragmented MP4 into a standard progressive FastStart MP4.
- **False missing-texture and missing-part errors on working vehicles** — Fixed multiple discovery gaps where vehicles that loaded cleanly in game reported missing textures or files:
  - The CodeWalker bridge now discovers `vehicles.meta` and `gtxd.meta` anywhere in the vehicle resource outside `stream/` (by XML root element rather than only `*vehicles.meta` inside `data/`), searches `stream/` subfolders recursively for vehicle and parent `.ytd` dictionaries, preserves multiple `residentTxd` declarations, walks base-game parent dictionary chains even when no local `vehicles.meta` is present, and resolves embedded and hash-only texture references.
  - Vehicle Meta and Pack Doctor now search all `stream/` subfolders and parent dictionaries for `.ytd` files, include embedded/bridge-resolved textures (such as a `<model>_sign_1` embedded in `.yft`), recognize bare `sign_N` livery textures, and avoid falsely reporting `LIVERY_TEXTURES_MISSING` on mod-kit livery vehicles without `FLAG_HAS_LIVERY`.
  - Mod kit part discovery now indexes `.ydr` parts alongside `.yft` parts so non-breakable mods shipped as `.ydr` load cleanly instead of reporting `MODEL_MISSING`.

---

## [6.5.2] - 2026-11-30

Fixes Photoshop `.psd` liveries rendering as plain white after renaming or re-saving, adds Photo Mode custom loose liveries, Saved Vehicles, automatic siren extras/ULC/ELS, and standalone/unlinked `carcols.meta` siren picking.

### Added

- **Photo Mode: custom loose livery images and drag-and-drop** — Vehicles in Photo Mode now always show a **Livery** section with a **Custom image** picker (inline **Reload**, **Replace** and **Remove** actions) supporting `.png`, `.psd`, `.pdn`, `.dds`, `.jpg`, `.webp`, `.tga`, `.tif`, `.avif` and `.ai`, plus dropping an image straight onto the viewfinder while a vehicle is selected. Applies directly to the vehicle's livery/paint slot (and mod parts that bind a livery slot) without editing any `.ytd` or using OpenIV, and persists with the scene.
- **Vehicle and Photo Mode: standalone and unlinked `carcols.meta` siren picker** — Both **Vehicle → Meta → Lights** and **Photo Mode → Vehicle → Lights** now let you pick directly from unlinked siren settings found in the resource's `carcols.meta` (automatically previewing a single or name-matched setting with an unlinked notice) or load any standalone `carcols.meta` file via **Load carcols.meta…** with a multi-setting selector and inline reload/change/clear controls.
- **Photo Mode: automatic siren extras, ULC and ELS support** — Toggling **Emergency lights** in Photo Mode (including restored scenes with Emergency lights enabled) now automatically switches on extras that carry siren geometry and honours `ulc.lua` drive/park patterns and buttons when present, while preserving manual Extra toggles as overrides and labelling each extra with the sirens or steady lights it carries. Photo Mode also supports ELS vehicles (auto-discovering VCFs from your resource or ELS folders, or opening any `.xml` VCF directly with ELS V8 stages/switches and MISS-ELS pattern toggles).
- **Photo Mode: Saved vehicles in Add to set** — **Add to set → Vehicles** now includes a **Saved** tab listing vehicles saved in the Vehicle workspace so you can drop them straight onto the stage with their paint, custom livery image, mod kit, extras and license plate intact.

### Fixed

- **Photoshop `.psd` liveries showing as plain white after rename or Save As** — Fixed four failure modes that could leave a vehicle body plain white after renaming or re-saving a `.psd` template:
  - PSDs saved in Photoshop with **Maximize Compatibility** turned off (`hasRealMergedData = false`, common when using **Save As** to change a filename) now composite their visible layers (respecting layer order, groups, blend modes, opacity, layer masks, clipping masks, and solid-color fill layers) instead of displaying Photoshop's blank white placeholder composite.
  - Opaque PSDs that carry extra channels (such as a saved selection `Alpha 1` alongside an opaque Background layer) no longer treat the extra channel as transparency, which previously hid the livery over the base white body paint.
  - The shared GPU texture cache now validates each file's on-disk `size` and `mtime` before reusing a cached texture (and re-picking the same path forces a reload), preventing a stale blank template from being served after replacing or renaming a file onto a previously loaded path or across tabs.
  - Live-reload file watching now watches parent directories with case-insensitive path matching on Windows (surviving case-only renames and atomic Photoshop saves) and reports **File moved or renamed — pick it again** when the watched file disappears instead of staying stuck on green **Live reload on**.

---

## [6.5.1] - 2026-11-29

Guided GTA V Legacy folder selection with broader automatic install detection across FiveM, Steam, Epic Games, and Rockstar Games Launcher, plus clearer, self-explanatory Settings copy across every section.

### Added

- **GTA V Legacy folder selector & expanded auto-detection** — Added a guided **GTA V location** dialog accessible from **Settings → System → GTA V** and directly from **Select GTA V folder** links next to game-file errors across EUP Studio, Photo Mode, and Vehicle license plates. Users can choose their GTA V Legacy folder or pick `GTA5.exe` directly, see quick instructions for Steam, Epic Games, and Rockstar Games Launcher, and get clear validation feedback (including one-click fixes when picking a subfolder, parent folder, or FiveM folder, and explicit guidance if GTA V Enhanced is selected). Auto-detection now also reads FiveM's `CitizenFX.ini` (`IVPath`), Epic Games Launcher manifests, 64-bit Rockstar registry keys, Windows Uninstall entries, and common Epic/custom drive folders, and immediately reloads open workspaces when the location changes.

### Changed

- **Clearer, self-explanatory Settings copy** — Rewrote vague labels, descriptions, tooltips, and status messages across every Settings section (System, Viewer, Studio, Appearance, Watermark, Shortcuts, Cortex account, Privacy, and About) so each control explains what it changes, which workspaces it affects, and what stays untouched; added missing descriptions on sliders and colour pickers, renamed ambiguous options (such as **Template export format**, **Overwrite existing files**, **Auto-load EUP textures**, and **Windows / macOS dots** window controls) while preserving old search aliases, and unified British English spelling across Watermark and the Settings guide.

---

## [6.5.0] - 2026-11-25

Prop Studio 2.0: built-in Prop Doctor QA and `.ytyp.xml` generation, live Ped Bone Attachment with FiveM Lua snippets, diagnostic shading, click-to-inspect texture overrides, folder browsing, batch icon / contact sheet / turntable video exports, one-click Studio looks, and a Studio-wide performance pass.

### Added

- **Prop Studio: Prop Doctor (QA tab), Texture VRAM Breakdown & Whole-Script Audit** — Automatically audits every open `.ydr`, `.ydd`, `.yft`, `.glb` or `.gltf` prop for collisions, LOD reduction, polygon budget vs. scale, scale/pivot, missing UVs/normals, degenerate triangles, inverted winding, missing textures per material, RSC7 streamed GPU/RAM memory, `.ytyp.xml` bounds drift, and per-texture estimated GPU VRAM (flagging 4K+, 2K on small props, missing mipmaps, and NPOT sizes). **Audit script** checks the entire FiveM script (`fxmanifest.lua` `DLC_ITYP_REQUEST`, missing/orphan `.ytyp.xml` entries, and 16 MiB RSC7 streaming limits). One click copies a Markdown report for either audit.
- **Prop Studio: `.ytyp.xml` & `fxmanifest.lua` generator** — Computes exact `bbMin`, `bbMax`, `bsCentre`, `bsRadius`, `lodDist` and `hdTextureDist` from the loaded geometry, lets you choose between `Static (32)` and `Dynamic (0)` flag presets, and copies or saves a CodeWalker-ready `.ytyp.xml` plus a matching `fxmanifest.lua` snippet.
- **Prop Studio: Ped Bone Attachment Studio with 3D Move/Rotate Gizmo (Attach tab)** — Mount the open prop onto a GTA V freemode male or female ped bone across poses, position/rotate directly in 3D with a Move (`G`) / Rotate (`R`) gizmo or exact sliders (rotation order 2, matching `AttachEntityToEntity`), paste an existing Lua snippet to import offsets, and copy ready-to-use `AttachEntityToEntity`, `ox_lib`, `rpemotes` or QB/QBX Lua.
- **Prop Studio: direct `.glb` / `.gltf` preview, Channel Inspector, diagnostic shading, Auto-LOD & 1:1 scale references** — Opens `.glb` and `.gltf` directly for pre-Sollumz Blender iteration; adds **Channel Inspector** (`RGB / R / G / B / A` across Diffuse, Normal, and Spec/Rough maps), **Backface** (red backfaces) and **Vertex** colour shading, **Auto by distance** LOD switching, and 1:1 GTA-metre scale ghosts (**Ped 1.8 m**, **Table 75 cm**, **1 m cube**, **Hand 19 cm**).
- **Prop Studio: click-to-inspect & live local texture testing** — Clicking a surface in the 3D viewport highlights and expands its material row with every shader sampler and resolution state, and lets you preview any local PNG, PSD, DDS, JPG, WebP or TGA directly on that material without repacking a `.ytd`.
- **Prop Studio: FiveM script / `stream/` browser & live-reload delta** — Select any FiveM script (or drop its folder on the viewfinder) to auto-detect its `stream/` folder and list every `.ydr`, `.ydd`, `.yft`, `.glb` and `.gltf` across nested subfolders and multi-resource `[packs]/` (or auto-discover the script's `stream/` when opening a single prop), with search and `[` / `]` stepping. When live reload or manual reload updates the same file, a compact HUD chip summarizes triangle, vertex and dimension deltas.
- **Prop Studio: Contact Sheets, Batch Icons & 30 fps Turntable Video** — **Export media…** exports single transparent/backdrop PNG icons, labelled 4-angle / drawable / pack contact sheets, batch `<name>.png` inventory icons for a whole folder or `.ydd`, and 30 fps 360° turntable videos (MP4/WebM).
- **EUP & Photo Mode: Animation Critique Pack, Upper-Body Mask & local `.ycd` in Photo Mode** — Analyzes loaded `.ycd` and game animations for loop-seam jumps, velocity pop frames, root drift, and foot floor-clipping with one-click Markdown QA copy. EUP Studio adds **Upper-Body Mask** preview (`Full body`, `Upper + Idle`, `Upper + Walk`, matching FiveM flags `48`/`49`/`51`) and **8-frame strip…** keyframe filmstrip PNG export for visual/AI review. Photo Mode now also loads your own `.ycd` animation files directly on staged peds.
- **Photo Mode: Shoot all saved views, Camera Dolly Video, Drag-and-Drop & Studio looks** — Save 2+ views to batch-render every saved view into a folder as PNGs (**Shoot all**) or record a smooth 30 fps eased **Dolly clip** gliding through all saved views. Drop `.yft`, `.ydr`, `.ydd`, `.glb` or `.gltf` files straight onto the viewfinder to add them to the set, and switch lighting with one-click **Studio looks** presets in both Photo Mode and Prop Studio.

### Changed

- **Faster model & texture loading, smoother resizing & Showroom performance pass** —
  - **Texture & model loading:** Rewrote CPU DDS decoders (BC5 normal Z-LUT, zero-alloc BC7 block decoder, packed `Uint32Array` DXT1/DXT3/DXT5/BC4/BC5/A8R8G8B8 fast paths), switched GPU S3TC uploads to zero-copy mip slicing, enabled zero-copy `ArrayBuffer` worker transfers across up to 8 DDS worker threads (`LOAD_CONCURRENCY = 16`), upgraded `.ydd` parsing to a multi-worker pool, parallelized Photo Mode ped drawable + texture exports, and optimized `.clmesh` parsing/writing (`MemoryMarshal.AsBytes` + compact UTF-8 manifest + zero-alloc half-float conversion + parallel `.ytd` extraction in the CodeWalker bridge).
  - **Model's own textures:** Eliminated redundant per-texture shader `needsUpdate` reinits when real DDS textures replace placeholders, reused uploaded GPU `THREE.Texture` variants directly inside a bounded per-renderer LRU cache (making repeat toggles near-instant with zero GPU re-upload), used lighter `MeshStandardMaterial` programs for non-physical native profiles, skipped alpha-probe scans on non-diffuse maps, and throttled progress UI updates.
  - **Showroom & resizing performance:** Added void and reflection early-outs plus precomputed golden-angle spiral taps and CPU-precomputed turntable trig to the Showroom floor shader, capped reflection render target dimensions at 1024 px on high-DPI displays, cached PMREM studio environments per light/tone, replaced dynamic 85-key mirror material syncing with a monomorphic runtime sync, skipped GPU FBO reallocations for disabled AO/Bloom/Reflector passes and debounced active offscreen RT resizes during window/pane drag, and added shadow-map caching to Multi-Model Showroom lineups.
  - **Animation polish & smooth camera motion:** Added smooth 180 ms pose cross-fading when switching poses or toggling Upper-Body Mask in EUP Studio and Photo Mode, wired smooth interruptible 220 ms camera preset/zoom/reset glides across every 3D viewport (Vehicle, Multi-Model, Prop, Photo, and EUP — honouring reduced motion and snapping during loads/captures), eliminated per-frame matrix allocations in `vehicle-rig.js`, shared canonical skeleton matrices across ped clothing slots, and fixed `SkinnedMesh` `frustumCulled` + `anim-critique` compatibility with real bridge clips (`track.bone` / `parentIndex`).

### Fixed

- **UI Scaling (`>100%` / `<100%`) layout & pane-slide drift** — Fixed workspace docks and inspectors jumping vertically, clipping HUD slips (e.g. `Showroom` / camera deck), and triggering double WebGL canvas resizes when toggling panels at non-100% UI scale (`usePaneMotion` now measures CSS layout dimensions instead of zoomed viewport rects, and `.lv-root` locks `grid-template-rows: minmax(0, 1fr)`). Also fixed zoom-scaled positioning/dragging in the colour picker popover (`ColorInput`), Siren Editor menus (`SirenMenu`) and column sweeps, vertical preview resizer (`usePreviewHeight`), Template Generator zoom/pan, Variant Builder resizers and texture pan, Sound Studio EngineDyno/SirenScope canvases, 2D Livery Canvas sheet (`LiveryCanvasStage`), inspector tab scroll-into-view, and `MultiModelViewer` canvas sizing.
- **Prop Studio, Photo Mode & EUP Studio stability** — Properly detached attached ped props on unmount/gender switch, fixed Prop Attach gizmo commit offsets, paused Prop Studio live reload while exporting media, handled nested `<extensions>` inside `.ytyp.xml` parsing, ignored commented-out Lua lines during script audits, aligned Photo Mode dolly video framing FOV with still captures and added mid-recording cancellation, added Photo Mode object duplication (`Ctrl+D`) and remove undo, validated skeleton compatibility and grounded walk speed on EUP Upper-Body Mask clips, and made Animation Critique findings expandable inline.
- **Multi-tab watchers, Settings, Variant Builder & Rust backend edge cases** — Gated global file watchers to the active tab so background tabs cannot clobber live reload, protected custom vehicle paint from Settings default body-colour sync, prevented unloading a Variant Builder PSD from wiping saved variant visibility, released 4K variant export canvases immediately after encoding, suppressed global new-tab shortcuts behind modal dialogs, fixed UTF-8 slicing in `sibling_ytd_names`, fixed case-only renames in `rename_stream_files`, skipped symlinks in cache size scans, guarded maintenance counters with RAII cleanup, and iterated all paths in notify events.

---

## [6.2.6] - 2026-11-13

A new app icon: the Cortex cube, carved and glossy, on a paper tile.

### Changed

- **New app icon** - Studio's icon is now the Cortex cube, carved and glossy, on a paper tile. It shows on the taskbar, Start menu, installer, uninstaller, file associations and window. A simpler version stays readable at small sizes on light and dark taskbars. The logo inside the app and on generated templates is unchanged.

---

## [6.2.5] - 2026-11-10

Sirens and lights: dim vertex paint on emissives now reads as dim in the preview.

### Fixed

- **Sirens and lights: dim vertex paint now reads as dim** - A light painted with a darker red vertex colour barely changed in the preview, so a dim steady layer under a brighter flash looked constant. Painted lights now stay lit the way they do in game, and the glow and white-hot core above that lit level scale with the paint, so darker paint draws a smaller glow and a less white-hot lamp. Mid paint reads dimmer than before, closer to the game's own step between layers.

---

## [6.2.4] - 2026-11-10

Sirens: unsynced lights strobe through a lit block in the preview, and sirens saved to carcols.meta are numbered.

### Added

- **Sirens: numbered sirens in carcols.meta** - Every siren Studio writes now has a `<!-- Siren 12 -->` comment above it, matching its column number in the grid, in new files, Save as, copied XML and sirens added to an existing setting. Saving a change into an existing carcols.meta also labels that setting's sirens that have no comment above them yet. A siren with its own comment keeps it, and a save that changes nothing still leaves the file byte for byte.

### Fixed

- **Sirens: unsynced lights strobe inside a lit block** - A flash with **Sync to bpm** off now keeps its own time through a run of lit steps: on for one step ÷ speed percentage, off for as long, repeating until the run ends. The preview used to restart the flash on every lit step, so a block of lit steps just above 100% (a 16-step block at 110%, for example) drew as an almost solid light where the game strobes. Single lit steps, slow halogen speeds and synced lights look as they did.

---

## [6.2.3] - 2026-11-10

Vertex paint dims emissives as in game, the Sirens panel and grid use the space they have, and previews, pane drags and the sequencer run smoother.

### Fixed

- **Vertex paint on emissives now shows** - Vehicle emissive materials (`vehicle_lightsemissive`, siren, dash and the other `vehicle_*emissive*` shaders) glow by the red channel of their vertex paint, as in game: white is full strength, grey is dimmed, black is off. Painted-off housings and dimmed LEDs used to light up at full brightness in the Vehicle, Sirens and Prop previews. Models reload once after the update to pick up their vertex colours.
- **Sirens panel fills a wide column** - Dragging the preview and panel column wider no longer leaves the siren options in a narrow strip with the panel buttons stranded mid-header. Past about 660px the Siren panel splits into two columns (light, lens glow and corona beside flash, rotation and scale), and past about 1000px into three. The Setting, Scene, Vehicle and Mods views reflow the same way, and a narrow panel keeps its single column in the usual order.
- **Sirens grid uses the space it has** - The pattern grid shows one empty column for the next siren instead of every unused slot up to 32, so the head and tail light lanes sit right after your sirens instead of at the far edge. Columns widen to fill the grid pane, and on very tall windows the rows stop growing at a comfortable height.
- **Sirens playhead lines up at any UI scale** - With UI Scaling above or below 100%, the highlighted step drifted off its row the further down the pattern it played and ran past the grid into the inspector. It now covers its step exactly and ends at the last lane.
- **Lens glow choice no longer clips** - In a narrow inspector, Texture, Siren and Custom move under the Colour label instead of being cut off.
- **Dragging pane edges is smoother** - Resizing the Sirens preview column or its height, and the dock and inspector edges in the other workspaces, no longer rebuilds the whole workspace on every pointer move. The new size is applied once per frame and saved when you let go, and the Sirens preview draws once per frame while it resizes instead of twice.
- **Sirens sequencer keeps up while it plays and resizes** - The playhead and lamp previews now only touch the page when a step or lamp actually changes, instead of rewriting and re-measuring the grid every frame, and the step columns size themselves in one pass when the preview column is dragged instead of measuring and redrawing the grid twice. Playback lays out the grid once per step instead of every frame, and dragging the preview edge with a 32-siren pattern runs at about half the layout cost, with the same picture at every width and UI scale.
- **3D preview draws faster** - Each preview frame no longer re-prepares every vehicle material for the floor reflection and the lamp glow, and shadows are only redrawn when something that casts them moves or changes. A flashing lightbar on a detailed vehicle like the GSD Tahoe now takes about a quarter less time per frame, with the same picture.
- **Sound Studio engine rests in a background tab** - Leaving a Sound Studio tab with the engine running no longer keeps its simulation and rev counter updating every frame, and no stray pops or dump valve play from the hidden tab. The engine picks up where it was when you switch back.
- **Fly camera keeps its view when the preview resizes** - Looking around with the right mouse button or flying with W A S D, Q and E now counts as moving the camera yourself, the same as orbiting. Resizing, expanding or restoring the preview straight after used to snap the camera back to the preset angle when it hadn't been orbited first.

---

## [6.2.2] - 2026-11-10

Sirens: refresh reloads the vehicle model too, and resizing the preview no longer creeps the camera closer.

### Changed

- **Sirens: refresh reloads the model** - The refresh button in the Sirens rail now reloads the model from disk as well as reading its meta files again, so a re-exported `.yft` shows up without reopening the vehicle. Your camera stays where it was.

### Fixed

- **Preview zoom no longer creeps closer on resize** - Shrinking the preview past the showroom's reach and widening it again left the camera closer each time, so a few pane drags or expand and restore cycles zoomed the model right in. The view now returns to the zoom you set, in every 3D preview, Multi included.

---

## [6.2.1] - 2026-11-09

Sirens: Ctrl+S saves straight back to carcols.meta, and saving no longer wipes patterns stored as negative numbers.

### Added

- **Sirens: Ctrl+S saves to carcols.meta** - Ctrl+S, or **Save** in the rail, writes your changes back into the carcols.meta the setting came from or was last saved to, with no file dialog. The first save into a file in a session keeps a timestamped `.bak` of it, and if the setting changed in the file since you opened it, nothing is written until you choose to overwrite it, with a fresh `.bak` kept first. A setting without a file still asks where to write. **Save as…** (Ctrl+Shift+S, under **More**) always asks.

### Fixed

- **Sirens: saving no longer zeroes signed sequencers** - carcols.meta files written by CodeWalker or OpenIV store patterns with the top bit set as negative numbers (`-1`, `-1431655766`). These were read as invalid and saved back as `0`, wiping those flash, rotation and head or tail light patterns. They now load as their real pattern, and saving other changes leaves those sequencers exactly as written.

---

## [6.2.0] - 2026-11-09

Sirens: speed is a percentage of the bpm, column tops clear and recolour with a drag, and the preview keeps your camera when it resizes.

### Added

- **Sirens: clear columns from the top** - Right-click the top of a column (its number, mute or lamp) to clear its whole pattern, and keep the button down while you drag across other columns to clear those too. It works on rotation and head and tail light columns, leaves colours, mutes and the selection alone, and one drag is one undo step.
- **Sirens: colour a siren from its lamp** - Click the lamp over a column to give that siren the colour picked in the rail, or drag across lamps to colour several in one undo step. Dual-colour heads keep their two colours.

### Changed

- **Sirens: speed is a percentage of the bpm** - A channel's **Speed** is now a percentage of the setting's bpm, as in the modding-forum SirenSetting speed calculator, in place of the raw 0 to 30 slider. 100% is the bpm's own pace and turns **Sync to bpm** on; any other percentage turns it off and writes `speed = bpm × 0.16 × percentage`. **Strobe** (200, 300, 400%) and **Rotator** (6.25, 12.5, 25, 50%) set the calculator's usual speeds, and **Speed value** shows the number that goes in the file and takes a typed one. Changing the bpm keeps every un-synced channel's percentage, so their speeds follow in the same undo step. A loaded setting shows its own values and changes nothing until you edit it.
- **Sirens: un-synced channels keep the pattern in the preview** - The preview ran an un-synced channel's pattern at its own tempo, so it drifted from the grid. The pattern now always steps at the bpm, and the speed sets how long each flash stays lit.
- **Sirens: halogen rotator preset follows the bpm** - The preset wrote a fixed rotation speed of 3. It now writes the slowest rotator speed (6.25%) for the setting's bpm.

### Fixed

- **Preview keeps your camera when it resizes** - Expanding or collapsing the preview, dragging a pane or resizing the window put the camera back on its preset angle. After you orbit, pan or zoom, the view now keeps its angle and the model scales with the pane. A view you have not moved still refits, and presets and reset work as before. The Multi workspace gets the same fix.

---

## [6.1.1] - 2026-11-09

Sirens: a new setting lights the lenses on models with small light emitters, the head and tail light lanes can be hidden, and the preview drags much wider.

### Changed

- **Sirens: head and tail light lanes** - The four head and tail light lanes (LH, RH, LT, RT) at the end of the grid now show only when the setting flashes one of those lamps or you turn on **Grid lanes** under **Head and tail lights** in the **Setting** panel. The same switch hides them, and the choice is remembered. Hidden patterns still play and save.
- **Sirens: bigger preview** - The preview and panel column now drags up to 1400 px wide, as far as the window allows: the sequencer keeps its rail and about 410 px of grid. It stopped at 560 px before.

### Fixed

- **Sirens: dark lenses on a new setting** - **New siren setting** gave every siren a scale factor of 2. On models whose light emitters are stored at a tenth of their size, as many packs build them, the emitters stayed hidden inside their housings, so only the corona and the light on the ground showed. When a model's emitter pieces look that small, a new setting now starts at 10, and sirens you paint or add from **Dual colour** and **Presets** match. **Checks** adds a note when a siren on such a model grows too little to show its lens.
- **Sirens: presets and Use my pattern keep each siren's scale** - Restyling sirens with a preset, or putting a pattern on a vehicle, reset every siren to a scale factor of 2. They now keep the scale they had. The rotator preset still turns scale off, except on a siren with a scale factor of 5 or more.

---

## [6.1.0] - 2026-11-08

Sign in to Cortex Studio on gsdmods.com with Discord.

### Changed

- **Cortex account sign-in** - **Sign in with Discord** in **Settings > Cortex account** now opens gsdmods.com, where you log in with Discord and approve the request. The page shows the code from Settings, your PC's name, how long ago the request started and the account it signs in as; when Studio is on a different network you type the code instead. A GSD account without Discord can link it on the same page. Studio keeps waiting even if you close Settings or switch tabs, comes back to the front once you approve, and stops when the request expires or is turned down. Sign-in no longer waits for Juno to open.

---

## [6.0.0] - 2026-11-05

Cortex Studio 6 makes a whole store listing for a vehicle in one run, checks a vehicle or a pack the way FiveM sees it before you sell it, and puts your own images, text and stripes straight onto a model.

### Added

- **Listing Shoot** - A new **Listing** tab in the Vehicle workspace makes the media for a Tebex or Cfx Marketplace listing in one run, for any vehicle, with or without a mod kit. Desktop app only.
  - Hero stills from front 3/4 and rear 3/4 (side, front, rear and top too) at your capture size, and the same angles framed natively in 16:9, 1:1 and 4:5, never cropped from another shot.
  - A livery lineup of every texture livery and livery mod, each shot only once that livery is on the vehicle, with a labelled sheet and identical frames flagged. A paint sheet in up to eight GTA colours, and the vehicle as modelled beside your loaded livery.
  - A turntable video: one full turn at 30 fps, recorded frame by frame at the size you pick, with the stage turning under the vehicle. It pauses while the window is hidden and carries on from the same frame.
  - A night lights clip with the sirens or ELS running.
  - Mod kit parts and builds from Kit Shoot, for vehicles that have a kit.
  - Each run writes a new `listing-<date>-<time>` folder with `listing.json` and `report.html`, which list every check and anything that wasn't made, with the reason. Your livery, paint, parts and light switches come back when the run ends, is cancelled or fails.
  - Each run also runs Pack Doctor's vehicle check (the same one as Health in the Meta tab) on the vehicle's own files, read-only. `report.html` gets a Pack Doctor section grouped by check, with the reason and fix once above the files they affect, and `listing.json` carries the report as `packDoctor` (`cortex.packDoctor` v1, paths relative to the resource). The Listing tab shows the counts before and during the run, with **Show in Health** to open the full findings. Findings never stop the shoot, and if Doctor can't check the vehicle the report says why.

- **Pack Doctor** - A check you run before uploading or selling a vehicle or a pack, which reads your files and never changes them. **Health** in a vehicle's Meta tab checks its own texture dictionaries (power-of-two sizes, mipmaps, uncompressed and very large textures, the same name in two dictionaries, `_sign_N` gaps and `<liveryNames>` counts) and its streamed memory. **Doctor**, beside Pack and Vehicle for a folder of vehicles, checks every resource: the Meta tab's checks per vehicle, vehicles that ship only a `_hi` model, spawn names, streamed file names and mod kit, light and siren ids used twice, and manifest `data_file` entries against the metas present and listed in `files` (globs expanded). Streamed memory, for the files each resource streams from `stream/`, is worked out from each file's RSC7 header the way FiveM does, physical and virtual: a note above 16 MiB, a warning above 48 MiB where FiveM says oversized assets will cause streaming issues, and an error above 64 MiB. Texture checks skip what is fine on purpose, such as emissive and render-target textures, normal maps kept uncompressed, and textures in a `+hi` dictionary only seen up close. Escrowed (`.fxap`) resources are skipped and listed, and anything Doctor could not check says why instead of passing. Findings are grouped by check, with the reason and fix stated once above the files they affect, filters for severity and resource, and streamed memory beside them. **Copy report** copies the report as Markdown, **Save report** writes HTML or JSON (`cortex.packDoctor` v1), and **Check in Forge** shows when Cortex Forge is installed. Desktop app only.

- **Livery Canvas** - Place your own images (PNG, JPG, WebP, SVG), text and stripes, bands, chevrons and outlines on a vehicle by clicking the model or the flat livery sheet, in a new **Canvas** section of the **Liveries** tab. Cortex finds the part of the sheet under the click, lines the item up with the vehicle's up direction and sizes it in metres; each item is clipped to its part. Shared and mirrored parts are flagged as you point at them: text is refused there, images and shapes get a warning. The stage switches between **Model**, **Split** and **Sheet** (Split stacks the vehicle above the sheet when the stage is taller than wide), the preview follows live reloads of the base, and previewing one of the vehicle's own liveries makes it the base.
  - **Other side** and **Mirror image** copy an item to the matching spot on the other side of the vehicle, reading the right way or as a mirror image. **Battenburg** and **Check** patterns fill the part you click, and **decal sets** save items with their real sizes for reuse on other vehicles.
  - Export a transparent PNG, a layered PSD (one raster layer per item; text as pixels) or, over a base of your own, a flattened PNG. **Replace livery N…** writes the canvas over a livery the vehicle already has, through the usual backed-up write; Canvas never adds or removes liveries or changes the model, and writing the same livery again draws over the livery as it was before the canvas's first write, or is refused when that version is no longer at hand. Bases from the game's files or a shared dictionary are refused for flattening and writing, with the PNG export offered instead.
  - **Save canvas…** and **Open canvas…** keep a canvas as a file, the workspace session keeps the open one, moved files can be located again, and Undo and Redo cover every edit. Desktop app only for files and writes.

### Changed

- **Colour picker** - Every custom colour (vehicle paint, Multi slots, EUP hair, siren lights and lens glow, Template markers and overlays, Settings colours) opens a themed picker with a colour plane, hue, hex field and, where available, an eyedropper, instead of the Windows colour dialog. In a side panel it opens beside the panel so the row you're editing stays visible. The last ten colours you picked sit under the hex field.
- **Sirens** - With no pattern open, the tab keeps its preview and inspector, offers **New pattern** and **Import**, and takes a vehicle model in the preview strip. A new pattern plays on a lightbar in the preview strip until you put it on a vehicle.
- **Sound Studio** - The tone list scrolls on its own, so the pack and install steps stay on screen, and pack warnings sit above the tones. An empty scope reads "No tone selected".
- **Variant Builder** - A missing or locked layered file shows a plain message (the full error is in its tooltip) and the reason Export is unavailable.
- **EUP Studio** - The ped is Male, Female or Custom; the game ped or ped files choice appears only for Custom. **Reset outfit** shows only once the outfit changed.
- **Send feedback** - The report type is a two-way switch, the minimum-length hints appear once a field is partly filled, and the text boxes grow with what you type.
- **Showroom tone** - Settings > Appearance > 3D stage sets the showroom floor and backdrop in Vehicle, Multi, EUP and Prop Studio to follow the colour scheme, or stay dark or light. Photo Mode keeps its own scene.
- **Error messages** - Missing, locked, read-only and full-disk errors read as plain sentences across the viewers, Photo Mode, Prop Studio, EUP and Sound Studio, with the full error in the tooltip.
- **Small windows** - Panel widths you dragged at full screen give way when the window is narrow, so the viewer keeps up to 360 px and panels never shrink below their minimum, and the New tab menu stays inside the window.
- **Faster start and texture loading** - The project that was open last time starts loading behind the start-up screen, and game textures stream in without redrawing the whole vehicle for each one. On a 500-mesh vehicle with 266 textures, the model is on screen about a second sooner and all textures arrive in about half the time. A workspace you point at on Home or in the New tab menu opens straight away, with no loading flash.
- **Live reload** - A saved livery shows on the model about a quarter of a second sooner. Cortex now waits until the file has stopped changing instead of a fixed delay. Its check shares the file with your editor instead of locking it, and a half-saved PSD never shows as a broken texture.
- **Usage stats** - Studio no longer shows a notice before the first anonymous count. Counts start on first launch and **Settings > Privacy** still turns them off.
- **Polish** - Disabled primary buttons are quiet instead of a dim accent, every empty stage has an icon, scrollbars are visible in dark mode, What's New marks New, Improved and Fixed without status colours, Home shows when each untitled project was started, and the Cortex account page puts your name, a full-width allowance meter and what Juno sends and never sends up front.

### Fixed

- **Fly-look cursor** - Holding the right mouse button to look around in the Vehicle and Multi viewers shows a crosshair again when the pointer isn't locked.
- **Freeze on busy panels** - Switching to a panel with many controls, such as the Meta tab with Health open, could leave Studio unresponsive with its memory climbing. Buttons and switches are no longer reported to Windows as window-drag regions, which is what flooded it.

---

## [5.8.0] - 2026-11-02

Sound Studio is a new workspace for engine sounds and sirens: rev engine mods on a dyno, run siren tones through an LVC-style controller, and install either to your FiveM server.

### Added

- **Sound Studio** - A new workspace (**Alt + 2**) for the sounds players hear, with an **Engines** and a **Sirens** mode that share one library. Import downloads from gta5-mods as they are (`.zip`, `.rar`, `.7z`, `.oiv`, `dlc.rpf` or a folder, several at once or by dropping them); Studio unpacks them into its own cache and never changes your files. Desktop app only.
  - **Engines** revs add-on engine sounds on a dyno built from the pack's own recordings: throttle, brake, gears with an automatic mode that shifts up and down for you, the rev limiter, a two-step launch, pops and crackle, start-up and shut-down, an A/B comparison at matched loudness, and recording to WAV. **Install to the server** writes one FiveM resource per pack, checks the server for clashes and shows the `ensure` lines; **Build for single player** writes each pack's `dlc.rpf` with an `.oiv`. With Cortex Forge installed, **Assign to a vehicle in Forge** opens the vehicle with the sound's name ready.
  - **Sirens** reads RESIDENT.rpf siren packs (only the tones the author changed, compared with your own game), Siren Mastery WAV packs, FiveM siren resources and your own audio files. A siren controller runs the tones like LVC, with a live pitch trace, horn and manual wind-up, a rumbler, a drive-by with real Doppler, an intersection run, three listening spots and recording.
  - **LVC server-side siren builder** - Put up to 24 tones in a pack, name them, trim, loop and level them, and **Install to the server** builds a FiveM siren resource with its own sound bank, an optional `/<name>` test command, and the `SIRENS.lua` lines for Luxart Vehicle Control, numbered from where your table leaves off, with `SIREN_ASSIGNMENTS` for the vehicles you name (plus the references LVC Fleet and other menus need). The resource loads its own sound bank on every client, so `SIRENS.lua` needs no extra lines. Tones from another author's download need your confirmation that the author allows FiveM use; packs never carry game files. **Build for single player** packs RESIDENT.rpf and Siren Mastery downloads as their authors made them, with an `.oiv` for OpenIV.

---

## [5.7.0] - 2026-10-29

Cortex Studio now sends anonymous usage counts, with a notice before the first one and an off switch in Settings > Privacy.

### Added

- **Anonymous usage stats** - Cortex Studio now sends anonymous counts so Cortex can see how many people use it and how much they make: a random ID made on this PC, the app version, and one event (Studio opened, or how many liveries, templates, EUP packs, photos or siren setups you saved). Counts never include your files, their names or folders, or your Cortex account. Studio shows a notice with **Turn off** and **OK** before it sends the first count, and the new **Settings > Privacy** section turns it off, shows the Usage ID and replaces it with **New ID**. Desktop app only.

---

## [5.6.0] - 2026-10-28

Settings now opens over your work, the top bar and workspaces are tidier, the showroom runs much faster with sirens playing, and Juno can write siren patterns from a description.

### Added

- **Cortex Forge handoff** - Cortex Forge can open a vehicle's carcols.meta in Sirens with its siren setting selected and its model loaded, in a new tab when Cortex Studio is already running. If the file can't be read, or has no setting with that id, Sirens says so. When Cortex Forge 0.1.0 or later is installed, **Check in Forge** in Sirens, and after **Install to resource** or **Rename vehicle…**, opens the resource in Forge to check it against your server. Desktop app only.

- **Juno in Sirens (optional)** - A new **Settings > Cortex account** section signs in to Juno, the AI in Cortex Forge, with a free Cortex account through Discord. It is off until you sign in, and Settings shows what each request sends before you do. While signed in, the Sirens editor gets **Describe the lights**: describe a light show by where the lights sit on the car, and Juno writes the flash patterns, colours and tempo for every flashing light. Studio checks the answer before it plays on the car; the setting itself changes only when you choose **Keep**, as one undo step. Rotating lights are left as they are. **Sign out** signs this PC out. Every other feature works without an account or a network connection. Desktop app only.

- **More settings** - **Settings > System** gains **Reopen tabs on launch**, **Replace existing files** (skip the replace prompt for angle captures, variant exports and EUP Studio shots and thumbnails) and a **Captures** panel: **Capture size** saves Vehicle angle captures and **Save this view** at 1920 × 1080, 2560 × 1440 or 3840 × 2160 whatever the window size (Multi lineups stay at window size), **Capture angles** and **Capture framing** set what a new Vehicle or EUP workspace starts with, and **Photo Mode size** sets the size of new Photo Mode scenes. **Settings > Viewer** gains **Preview detail** (Performance, Balanced or Sharp, for every 3D viewer on scaled and high-DPI screens) and **Zoom toward cursor**.

### Changed

- **Faster launch** - Cortex Studio is ready about a second sooner. The intro is shorter, a restored tab or a file opened with the app starts loading behind the intro instead of after it, and the window appears once the first frame is drawn instead of flashing white. With reduced motion on, the intro no longer holds the app back.

- **Clearer setting names** - "Variant export folder" is now **Variant and template folder**, since the Template Generator uses it too, and "Layers panel at the bottom" is now **Variant Builder layers at the bottom**. Reduce motion's "Always" is now **Always reduce**. The Back capture angle is called **Rear**, as it is on the camera deck.

- **Settings opens over your work** - Settings is now a window over the workspace instead of a page that replaced it, with the section list on the left and **Search settings** (or **/**) at its top. Search narrows the list to matching sections, opens the first one, and highlights the matching settings. Changes apply and save as you make them, so **Save changes** is gone; UI scale applies when you let go of the slider. If a change can't be saved, Settings says so and stays open, and closing it again discards the change. **Reset all settings** moved to System and asks before it resets every setting and shortcut. Shortcuts show their keys as keycaps, theme and palette tiles are smaller with the palette previews following light or dark mode, and setting and shortcut names are in sentence case.

- **Faster showroom and siren playback** - With a vehicle's sirens playing, the showroom went from 25 to 69 frames per second and the workbench from 32 to 119 on a busy test PC, with the picture unchanged. The reflection, lens and glow passes no longer rebuild their shaders every frame, and playing a pattern in Sirens no longer re-lays out the whole sequencer on every step.

- **A quieter top bar** - Tabs sit in one flat strip, and the open tab takes the page colour with a thin accent line on top. Long file names are shortened in the middle, so `GSDSS20charger_hi` stays apart from `GSDSS20charger`. When two tabs show the same file, each adds its siren setting, "ELS" or "No setting" in grey, and its tooltip gives the full name. The dock and inspector toggles are now one small layout icon: click its left or right half to show or hide that panel. Feedback, Settings and the update button are smaller and match the rest of the bar, and an open Settings window marks its cog.

- **Tidier workspaces** - Every workspace shares one layout: one row of view buttons with the rest under **View**, the same empty card on every stage, quiet **Clear** and **Select all** buttons, and file types written the same way everywhere ("A .yft, .dff or .clmesh"). Workbench and Showroom are now one **Showroom** switch on the stage. Unused paint rows say "Not on this model", and **Save to** shows the folder name with the full path on hover. Type sizes follow one scale across Home, the workspaces and their dialogs.

### Fixed

- **Sirens keeps playing with the inspector hidden** - Hiding the inspector in Sirens paused the pattern. It now keeps playing in the grid and the ELS editor, and carries on from the same step when you open the inspector again.

---

## [5.5.0] - 2026-10-25

Sirens now lays out like Siren Tool, with dual-colour heads and patterns you can build without a vehicle, and a new overlay shows a model's collision bounds.

### Added

- **Sirens grid in columns** - The Sirens sequencer now lays out like Siren Tool. A rail about a fifth of the window wide holds the setting's name and status, BPM and multiplier, a shortcut list and the siren tools, with the six colour tiles, the play tiles, **Install to resource**, **Save to file…**, **Import…**, **Copy XML** and **Revert** pinned at its foot. Beside it is a column per light head, a row per step, and a lamp over each column that lights with the pattern, so the row of lamps reads like the lightbar. Rotation patterns get a narrow column of their own, and the headlight and tail light columns are labelled LH, RH, LT and RT. Empty, numbered columns fill any free space; paint the next one to add a siren in the picked colour. Right-click clears a step, keys 1 to 6 pick the colour and colour the selected sirens, P or Space plays, Left and Right pick a head, Up and Down step, and Alt+Left or Alt+Right moves a head, keeping dual-colour heads together. The mute button shows on hover and on the selected column. The dock and the tabbed inspector are gone: the right column is the preview, the vehicle's file and one panel that follows the selection, with **Setting**, **Vehicle** (the old Lights tab plus the vehicle's textures, warnings, saved vehicle and resource tools), **Mods** and **Scene** a click away. Columns resize with the window so every siren and lamp fits, and the grid only scrolls when even narrow columns can't. The button at the end of the panel's header hides the preview and panel to give the grid the whole width, and the button over the grid brings them back. On shorter windows the rail tightens and the shortcut list folds away.

- **Patterns without a vehicle** - Sirens can build a flash pattern with no vehicle open. **New pattern** starts four red and blue dual-colour heads, the lamps over the grid flash as the pattern plays, and **Save to file…** or **Copy XML** writes it out. **Import from carcols.meta…** also works with no vehicle open. The pattern stays in the tab while you open vehicles, and closing the tab asks first while it has unsaved changes. **Use my pattern** puts it on a vehicle's sirens from siren 1 up: colours, flash patterns, tempo and lamp patterns. The vehicle keeps its id, name, file and each siren's aim, and sirens past the pattern stay as they were.

- **Dual-colour heads** - Two sirens can share one column in the Sirens sequencer, so a head that flashes red and then blue is drawn and edited as one: click a step for the first colour, again for the second, again for off, and a step lit in both colours clears. **Dual colour** adds a head, pairs two selected sirens or splits them. carcols.meta still stores two sirens, so in game the head needs a model with a bone for each colour. The pairing lives only in Cortex: after Revert, Import, reopening the setting or closing the tab, the head shows as two sirens again.

- **Colours take turns** - A new section in the Sirens **Pattern** menu splits the loop between the colours of the selected sirens: every siren of one colour flashes together, then every siren of the next, wherever they sit in the grid. Colours take turns in the order they first appear, from the lowest siren number. Pick steady or a double, triple or quad flash per turn. Light presets in the **Presets** menu now say how many sirens they need when fewer are selected.

- **Collisions** - A hexagon button on the Vehicle and EUP mode decks and in Prop Studio draws the collision bounds stored in the open `.yft`, `.ydr` or `.ydd` over the model: the physics bounds and every drawable bound, as triangles, boxes, spheres, capsules and cylinders, coloured by collision material, so a vehicle's wheel cylinders and glass show in their own colours. A panel counts the triangles and shapes and names up to six materials from the game's materials.dat in your GTA V install, counting the rest. With the model shown, the bounds draw where they are not hidden by the body; turn off **Show the model** to see them through. Very large or damaged bounds are trimmed and the panel says how much was left out. Collisions stay off in Sirens. Vehicle preview captures include what the viewfinder shows; Prop Studio's exported images leave collisions out, as they do its other helpers. It only reads the model; nothing is written. Desktop app only.

- **Mesh stats in Prop Studio and EUP Studio** - The triangle button from Vehicle mode is now on the Prop Studio and EUP Studio decks. It shows triangles, vertices, meshes and size for what is on screen, plus shaders and textures when the model carries GTA shader data, leaving out hidden materials, slots and LODs. In EUP Studio it also draws the solid wireframe over the ped, and with two characters on screen it counts them instead of showing size; Prop Studio keeps its own wireframe on **W**. EUP Studio's panel is in the desktop app only.

### Fixed

- **Saving over another siren setting** - When the carcols.meta you pick for **Save to file…** already holds a setting with the same id, and the setting on screen didn't come from that file, Cortex now asks before replacing it. Saving back to the file a setting came from still replaces it in place.

- **Preview flicker while resizing panels** - Dragging a panel edge in EUP Studio, Prop Studio or Photo Mode no longer blanks the preview for a frame at every step; the resized view is drawn in the same frame.

---

## [5.4.0] - 2026-10-21

Build addon packs in EUP Studio's new Pack tab, set each item's sounds, game flags, hat hair and heel height, and build the creature metadata the game reads for hats and heels.

### Added

- **Pack tab in EUP Studio** - Building an addon pack moves from a dialog into EUP Studio's new **Pack** tab, and **Build an addon pack** on EUP mode's Model step opens it. The tab lists the items for the ped on screen by slot, with the numbers they get in the new pack. Click an item to wear it; Ctrl-click or Shift-click selects several in one slot. Move items with the row arrows or Alt + Up and Alt + Down to renumber the slot, or turn off **In the pack** to leave one out without deleting anything. The pack's name, folder, order and item settings are saved with the session. Desktop app only.

- **Clothing properties** - Each item starts with the settings its pack's `.ymt` gives it, and you can change them for one item or several: **Sound** and **Footsteps**, prop **Transparency**, **Game flags** (hidden in first person, not in vehicles, armoured, lightly armoured, fire retardant, bulky, and the helmet and physics hat flags on hats), **Flatten hair** on hats, **Squash under hats** on hair and **Heel height** on shoes. The viewer flattens the hair under a pack hat by its **Flatten hair** value as you drag, so a hat at 0% leaves the hair alone. Heel lift is not shown in the viewer.

- **Creature metadata** - When a pack has hats that flatten hair or shoes with a heel height, the build adds `mp_creaturemetadata_mp_m_<name>.ymt` (`mp_f_` for female items), the file the game reads those values from. It is made from the new pack's own items; a source pack's creature metadata is not copied.

### Changed

- **Addon pack checks** - A source pack whose `.ymt` can't be read now stops the build until you fix the file or remove its folder, instead of building its items with default settings. When identical models merge, the merged item keeps the settings of the first of them in folder order, and the checks say when another one's settings go unused.

---

## [5.3.5] - 2026-10-19

Write your own textures into EUP clothing, and build addon packs from folders of clothing, merging packs that share a model.

### Added

- **Add and replace clothing textures** - EUP mode's new **Textures** tab lists the textures of the clothing item you opened, a to z, and writes your images into it. Drop images on the tab, or pick them with **Add textures**, to add them as the next letters; drop one on a texture to replace it. Adding textures also raises the item's count in the pack's `.ymt`, so that file must be in the same resource. **Write N textures…** shows every file it changes or adds and checks for scaled-up or stretched images. Replaced files and the `.ymt` get a `.bak` first, a failed write puts back what it changed, and a `.ymt` edited outside Cortex since it was read stops the write. Only legacy GTA V texture files can be written. Desktop app only.

- **Build an addon pack** - **Build an addon pack** on EUP mode's Model step makes a new FiveM resource from folders of freemode clothing, such as addon packs or loose files from a clothing tool. Every item is numbered again in the new pack, and `fxmanifest.lua`, the shop metas and the `.ymt` files are written for you; a slot with more than 128 items or 255 textures continues in a second pack in the same resource. **Merge identical models** turns items whose model file is byte for byte the same into one item with all their textures, so several recolour packs for one vest become one vest. Source folders are only read, the new resource never replaces an existing folder, and Cortex does not copy from escrowed resources, encrypted or GTA V Enhanced files, the GTA V install or FiveM's own files. Each pack's licence still applies to its clothing. Creature metadata (how hats sit over hair) is not carried over yet. Desktop app only.

---

## [5.3.0] - 2026-10-16

Open a folder of vehicles to see a whole pack as snapshots and go through it car by car, and remove liveries a vehicle came with.

### Added

- **Go through a folder of vehicles** - **Open a folder of vehicles** on Vehicle mode's Model step shows every vehicle in a pack, or a folder of packs, on a new **Pack** view: a snapshot of each car, the liveries staged for it and any meta errors. Click one to work on it in the **Vehicle** view, which keeps the folder at the top of the dock; step through them with its arrows or **Alt + PageUp** and **Alt + PageDown**. Snapshots are taken as you open each car and kept in Cortex's cache, and **Take snapshots** fills in the rest in one go, or retakes them all once none are missing. A resource's `vehicles.meta` decides what counts as a vehicle, so mod kit parts kept beside the car stay out, even when you pick the resource's `stream` folder; **Filter vehicles** narrows the pack by model name, display name or resource. Liveries staged but not yet written stay with each vehicle while you move between them. Desktop app only.

- **Remove liveries** - In the **Liveries** tab, the bin on a livery already in the vehicle marks it for removal, so a vehicle that came with four liveries can be left with your three without opening OpenIV. Its name is struck through until you write, and the undo arrow keeps it. The write removes it from every texture dictionary that holds it, in the same all-or-nothing write as your new liveries and after the same `.bak` backups; **Remove N liveries…** writes removals on their own. **Checks** warns about gaps in the numbers, and a write that would leave a dictionary with no textures is refused.

---

## [5.2.0] - 2026-10-16

Vehicle mode brings Livery and All together, and its new Liveries tab writes a whole set of liveries into a vehicle at once.

### Added

- **Write liveries in bulk** - The new **Liveries** tab in Vehicle mode lists the vehicle's liveries as the game numbers them (`<name>_sign_1`, `_sign_2` and so on) and writes a whole set of your images into the vehicle at once. Click a livery to preview it. Add images with the picker or drop them on the tab: they are numbered after the vehicle's liveries in file-name order, up to livery 99, and an image dropped on a livery replaces it. **Write N liveries…** shows every texture dictionary it changes and at what size, and checks for scaled-up or stretched images and gaps in the numbers. Images are fitted to the size each dictionary's liveries already use and stored as DXT5; a DDS already at the right size goes in unchanged. Every `.ytd` is backed up first, **Stop** changes nothing, and if a write fails the files already written are put back. Restart the resource in game to load the new liveries. PNG, JPG, WebP, BMP, TIFF, PSD, PDN and DDS images are read. Only the legacy GTA V texture dictionaries beside the model can be written; escrow-encrypted ones can't be read. Desktop app only.

### Changed

- **Vehicle mode replaces Livery and All** - One **Vehicle** workspace (Alt + 1) now holds everything for a vehicle: the inspector's **Paint**, **Liveries**, **Mods**, **Scene** and **Meta** tabs, Kit shoot, saved builds and the model's own textures. The livery goes on the detected paint as before, and **Apply to** can switch it to all meshes or one material or mesh, so template checks no longer need a separate mode. The glass step gets the same choices, plus **None**. The in-game livery switcher moved from **Mods** to the top of **Liveries**. Livery and All projects, recent tabs and saved vehicles open in Vehicle with the targets they used. Alt + 2 is free: a custom shortcut for the old New Livery Tab now opens Vehicle, and one for New All Tab is dropped. In the bug report form, the Livery and All Textures areas are now one **Vehicle** area.

- **Clearer texture write errors** - When a texture dictionary changed after Cortex read it, **Write to textures…** now says the texture can no longer be replaced or added, instead of asking you to check the lenses again.

- **Source code is public** - Cortex Studio's source is published in the public repository under the Cortex Studio Source-Available License 1.0. You can use the app for anything, including commercial work, and build or modify it for your own use. Redistributing, reselling, or rebranding it is not allowed. See `LICENSE` and `SECURITY.md`.

### Security

- **Tauri 2.12** - The desktop runtime and its plugins move to Tauri 2.12, which fixes an origin check that could let a remote page call app commands meant only for local pages. Patched Rust crates (rustls, rustls-webpki, quinn-proto, tar, time, serde_with) and Next.js 16.3.8 for the documentation site ship with it.

---

## [5.1.1] - 2026-10-15

Write to textures now copies lens textures only from the vehicle's own resource.

### Changed

- **Lens writes copy only from the vehicle's resource** - **Write to textures…** now adds a recoloured copy only of a texture from a pack dictionary in the vehicle's own resource. It no longer copies textures from the game's files or from another resource into the vehicle: the dialog lists the sirens whose lenses use one, and **Texture colour** leaves them as they are. The desktop app and the CodeWalker bridge check where each copy comes from before anything is written.

---

## [5.1.0] - 2026-10-15

ELS vehicles now preview and edit their lights in Sirens, Livery and All, and siren lens colours can be written into the vehicle's own textures so they show in game. The dock is tidier and lists what changed before you save.

### Added

- **ELS vehicles in Sirens** - Vehicles built for ELS (LSPDFR's ELS V8, ELS-FiveM, ELS-Plus and MISS-ELS) now preview and edit their lights in Sirens. Switch step 2 to **ELS** and Cortex Studio finds the vehicle's VCF beside the model, in its download or resource, or in ELS folders you add, flashes the model's extras by light stage the way the script does, and edits every VCF section: lights, colours and environment lights, ELS V8 groups with their stage patterns, misc and cruise, or MISS-ELS flash patterns and statics. **Save** changes only what you edited, after an exact .bak, and lists new files in ELS-FiveM's `vcf.lua`. ELS V8 pattern timings come from your own ELS-FiveM copy (**Import…** on the Pattern tables row); until then numbered patterns play a flash marked approximate. No VCF yet? **New ELS V8 VCF** or **New MISS-ELS VCF** starts one, **Save as…** writes it, and the ELS editor has undo and redo. In ELS mode the viewfinder's Sirens toggle picks the light stage. Carcols sirens stay the default for every vehicle.
- **ELS in Livery and All** - The Lights section of the Meta tab (and the Lights tab in Sirens) switches an ELS vehicle between carcols sirens and its VCF, and runs the VCF's stage, cruise, takedowns and scene lights, or MISS-ELS's pattern keys, on the model. The carcols or ELS choice, and a VCF you open, are remembered per vehicle and shared between the three tabs. In carcols mode, a vehicle with a VCF beside it gets a note that ELS drives its lights in game, so carcols edits may not show. Closing a tab or the window with unsaved ELS edits asks first, as it does for sirens.
- **ELS live reload** - The open VCF reloads when it changes on disk, so edits made in a text editor or saved from another tab show on the lights straight away. Unsaved edits in Cortex Studio are never replaced: the dock says the file changed and **Load** brings it in when you choose.
- **What changed, before you save** - With unsaved edits, the Status row of the siren setting and ELS steps opens to a list of what changed against the file: setting fields, head and tail lights, siren count, and each siren's colour, pattern, aim and other fields, grouped when several sirens changed the same way. For a VCF it lists added, removed and changed lights and the group, misc, cruise and pattern sections you touched.
- **Lens glow preview** - The Siren tab in Sirens previews the lens of the selected sirens in another colour: **Siren** follows the siren's carcols colour, **Custom** takes any colour. The colours are kept with the tab. **Reset all** clears the preview colours; it does not undo a write.
- **Write lens colours to textures** - In game a lens glows in its texture's colour whatever carcols says, so **Write to textures…** (desktop app, once a siren has a lens colour) recolours the parts of the lens textures the tinted sirens light, inside the vehicle's own `.ytd` files. A texture the vehicle shares with its pack or the game gets a recoloured copy in the vehicle's dictionaries, so other vehicles keep theirs. Before anything is written, the dialog lists each texture, the other lights that use the same part of it and change too, and textures stored in another format (such as BC7) that are written as DXT5. Sirens that light the same part of a texture can only glow one colour: the dialog groups them and lets you pick that colour, or the texture's own, in place. Textures stored inside the `.yft`, and vehicles without a `.ytd` of their own, can't be written. Each file gets a dated `.bak` first, and if one file fails the others are put back. Afterwards the lens glow returns to Texture and the model reloads with the new colours, keeping your view; restart the resource in game to load them.
- **Open the _hi model** - Opening a vehicle `.yft` that isn't the `_hi` model offers **Open _hi model** when that file is in the same folder. **Never show this again** turns the warning off, and Settings > Viewer > Standard Model Warning turns it back on. Desktop app only.

### Changed

- **Tidier dock** - The vehicle step's texture state (the model's own textures, loaded, meshes, not found) and its read warnings, the siren setting step's status and checks, and the ELS step's status, format, checks, pattern tables and folders, are now one aligned row each instead of paragraphs. Lists such as warnings and checks open from their row; a closed Checks row still counts the most serious kind (blocking, warnings or notes) in its colour.
- **Model step actions** - Replace and Unload are icon buttons on each loaded file's card instead of a row of their own. Save vehicle is now the **Saved vehicle** row under the model: closed it names the saved vehicle or offers **Save**, open it takes the name (Enter saves, Escape closes) or offers **Update** and **Save as new**.
- **Capture folds away** - The Capture footer in Livery, All, EUP and Multi starts collapsed to one line and remembers whether you opened it. It opens by itself while a capture runs or its result is showing.
- **File warnings match the studio** - The standard model, unsupported image and high bit depth PSD warnings use the studio's dialog style, with readable titles in light and dark themes. The unsupported image warning now lists every format the viewer reads instead of three. Escape, the close button and clicking outside all dismiss them.
- **Siren ids above 255** - A siren setting with an id above 255 gets a note in the checks: singleplayer (LSPDFR) reads it only with SirenSetting Limit Adjuster installed.

### Fixed

- **Presets restyle the selected sirens** - Choosing a preset from **Presets** in the siren sequencer now restyles the selected sirens in place, lowest number first and repeating the set as needed, and each siren keeps its aim. Before, it always added new sirens after the last one, past the model's siren bones. With no siren selected it still adds the set.
- **Importing a resource's own siren setting edits it** - Importing a setting from the vehicle's own carcols.meta opens that setting for editing, so **Install to resource** updates its id instead of adding a copy under the next free id every time.

---

## [5.0.4] - 2026-10-14

Rear and side siren lights now show on vehicles that rely on the carcols `delta` to aim them, as they do in game. This release also adds a solid wireframe view with mesh stats, and indicators keep blinking while siren playback is paused.

### Added

- **Solid wireframe with mesh stats** - A new button on the view deck draws every triangle edge over the shaded model, with hidden edges kept hidden, and opens a readout of what the viewer is drawing: triangles, vertices, meshes, GTA shaders and textures, and the model's size in metres. The counts follow exterior-only, extras and mod swaps as you change them. Works in Livery, All Textures, EUP, Sirens and Multi, and shows in preview captures.

### Fixed

- **Rear and side siren lights on more vehicles** - Some vehicles build their rear and side light heads facing forward and rely on the carcols `delta` to turn them. The game turns them; the preview did not. On those vehicles the rear lights stayed dark or hidden inside the body, and bars floated beside the vehicle. Each siren now turns its meshes to its `delta`, as in game. Vehicles whose siren bones already face their `delta` look exactly as before. A new siren setting starts each siren aimed the way its bone faces.
- **Indicators blink while sirens are paused** - Once siren playback had been paused or scrubbed, hazards and indicators froze solid on (or off), because they ran on the siren pattern clock. They now flash in real time whatever the siren playback speed.

---

## [5.0.3] - 2026-10-14

A fix for EUP's Surface sliders, which did nothing on clothing: the vehicle paint finish was applied over them every time. This release also gives EUP a showroom, stands clothing upright facing the camera, loads each item's own textures and keeps the rotate buttons on the bottom bar.

### Added

- **Showroom in EUP** - EUP tabs have the Workbench / Showroom switch: the showroom stands the clothing in a dark studio under a spotlight, with the floor, light, reflections and turntable in the Scene tab. New EUP tabs start from the EUP scene in Settings > Studio, as EUP Studio does, rim light included. Captures and saved views use it too.
- **EUP textures load with the model** - Picking a clothing model in EUP also loads its own texture dictionary (the `_diff_` `.ytd` beside it) into the Uniform slot, so the item shows its real texture straight away. A texture you picked yourself is never replaced. Turn it off with **Load EUP Textures** in Settings > Viewer. A `.ytd` can also be picked as the uniform texture by hand; it shows the dictionary's diffuse texture and reloads when you save it.
- **Undo model turns** - A reset button beside **X**, **Y** and **Z** stands the model back the way it loaded.

### Changed

- **Rotate buttons stay on the bottom bar** - **X**, **Y** and **Z** now stay on the bottom bar when Panel Camera Controls moves the camera presets into the side panel. A turn stands the model back on the floor, centred, and is saved with the workspace instead of being lost when it reloads.

### Fixed

- **EUP Surface sliders work** - Gloss, Roughness, Clearcoat and the Surface type (Paint, Chrome, Plastic, Metal, Glass) now change EUP clothing. Before, the vehicle paint finish was applied over them, so none of them did anything. Light response also brightens past 1x on light colours and textures instead of stopping at the base colour.
- **EUP clothing stands upright** - `.ydd` clothing in EUP and the Template Generator is converted from GTA's Z-up axes and faces the **Front** shot, instead of lying on its back.

---

## [5.0.2] - 2026-10-14

Custom characters, props and an animation timeline in EUP Studio, in-game liveries and saved vehicles, mod kits in Sirens, numbered siren callouts, undo in Variant Builder and the Template Generator, tabs that reopen where you left them, and lamps, lenses and glass that light and layer the way they do in game.

### Added

- **In-game liveries** - The **Mods** tab in All and Sirens has a **Livery** picker that switches between the liveries the vehicle has in game: the texture liveries in its texture dictionary (`<name>_sign_1`, `_sign_2` and so on, what `SetVehicleLivery` picks between) and the livery mods in its mod kit. Previous and next buttons step through them. Texture liveries use the kit's `liveryNames` text when the resource has it. A livery mod covers a texture livery, as in game, so picking one clears the other. Livery mods are no longer listed under Parts, where they fitted an empty placeholder; the picker applies their livery, and **All stock** leaves the livery alone. Liveries need **Use the model's own textures**, the section says when a texture you loaded covers the meshes a livery would change, and the choice is saved with the workspace and with saved vehicles.
- **Saved vehicles** - **Save vehicle** under the model in Livery, All and Sirens keeps the vehicle's setup under a name: its mod kit parts, in-game livery, paint, extras, plate (even one that follows the Settings default), the meshes picked under **Apply to**, the window overlay and, in Livery and All, the livery. Saved vehicles appear on Home, up to 200. Opening one switches to its tab if one is open, or reopens the project made from it, as long as the model is still on your PC. A tab opened from a saved vehicle offers **Update** to save over it. If the model has moved, Home marks it as not found and **Locate** points the saved vehicle at its new path, and the vehicle renamer moves saved vehicles along with the model. A deleted vehicle can be brought back with **Undo**. Nothing is written to your model or resource.
- **Mod kits in Sirens** - The Sirens inspector has a **Mods** tab, so you can fit a vehicle's mod kit parts (lightbars, push bars, antennas) while you program its lights. Picks are saved with the workspace and with saved vehicles.
- **Custom characters in EUP Studio** - The Character step can put any ped from your GTA V files, or your own ped's files, on the stage instead of the freemode ped. Each character in a two-character scene keeps its own choice. When your files hold more than one ped, EUP Studio lists them to pick from, and **read them again** reloads them after you edit them. When they hold two copies of one file, it uses the one nearest the folder you opened and says so. EUP clothing, addon pieces, saved outfits, Lua export, colourway sheets and thumbnails stay with the freemode peds; with another ped on stage those panels say so. Saved views, shots and videos are named after the ped.
- **Ped variations and character props** - For a game ped or your own ped, the Body tab picks a drawable and texture per component from the ped's variations file, and puts its hats, glasses, earrings, watches and other props on their anchor bones.
- **Animations on any ped** - Poses, game clips, your `.ycd` clips and held props work on custom characters. A clip made for a different skeleton keeps the ped in its rest pose and says why.
- **Props on set in EUP Studio** - The Scene tab can stand up to 24 props on the floor around your characters, from the game files or your own `.ydr`, `.ydd` or `.yft`. Click one in the list or the viewfinder and move or turn it with the gizmo or exact fields; hide, duplicate and remove it with Undo. Props appear in views, shots, colourway sheets and videos, but not in batch thumbnails, and camera presets still frame the characters. G moves, R turns, Delete removes and Ctrl+Z brings back the selected prop. While a prop is shown, a walking character walks in place on a still floor. With Reload when files change on, saving a prop's file reloads it where it stands. A prop whose file is gone says so, and **Locate** points it at the new file without losing its place; one that fails to load offers **Try again**. A prop from another drive loads again after a restart.
- **Animation timeline in EUP Studio** - The Pose step has a frame scrubber with frame and time readouts, playback at 0.25x to 2x, and a loop switch. The session remembers the speed, the loop setting and the frame you paused on.
- **Place held props by eye** - A held prop can be dragged and turned with a gizmo in the viewfinder; letting go writes its new bone offset and rotation into its fields.
- **Save This View shortcut** - Alt + P saves the viewfinder as framed in Livery, All, EUP, Multi, EUP Studio and Prop Studio, and takes the photo in Photo Mode. Change it in Settings > Shortcuts. If you already use Alt + P for something else, your binding stays and Save This View starts without a shortcut.
- **Save this view in Multi** - Multi saves the lineup exactly as framed, without the move gizmo, to your preview folder with your watermark.
- **Tabs reopen where you left them** - Project tabs that were open when you closed Cortex Studio come back at the next start, in the same order and with the same tab in front. Each loads its model the first time you switch to it, and a file opened with Cortex Studio still opens in front.
- **Ask before losing siren edits** - Closing a tab, or the app, while a siren setting has edits that aren't saved to a carcols.meta now asks first. **Keep editing** cancels.
- **Undo in Variant Builder** - Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) undo and redo variant and layer changes, and a deleted variant comes back with the Undo link under the list.
- **Undo for template markers** - Drawing, moving, nudging, filling, deleting and clearing Template Generator markers can be undone and redone with Ctrl+Z and Ctrl+Shift+Z or the buttons on the deck.
- **Variant renders** - With a vehicle loaded, Variant Builder can also save each variant on the car as `<name>_render.png`, from the vehicle view as framed.

### Changed

- **Extras and plates are saved with the workspace** - Extras you switch by hand and plate edits come back when you reopen a vehicle workspace from Home or restart Cortex Studio, as mod kit parts already did.
- **Siren callouts** - Siren markers on the model are now numbered callouts: a small dot on each light and, on a short leader beside it, its number in the siren's colour. Heads that sit together share one label, labels move clear of each other as you orbit, and lights on the far side of the body fade back. The pin menu in the sequencer's bar switches between callouts, the previous **Classic** chips and **Off**, and remembers whether you chose callouts or Classic.
- **Roomier siren sequencer** - In a narrow window, the preview column in Sirens now gives way so the sequencer keeps at least 560px, and a narrow sequencer tightens its row heads so the steps get the width. The step ruler no longer prints the playing step over its neighbour.
- **Themed dropdowns everywhere** - The last plain system dropdowns (ULC button colours, the bug report's area, Prop Studio's drawable, Template Generator's part picker, and the floor, plate style and watermark font settings) now use the same dropdown as the rest of Cortex Studio.
- **Tidier tool results** - The ULC builder, vehicle renamer and Sirens tool results show one short line per step with an icon, and each file as its name. Click a file to open its folder; hover it for the full path.
- **Horn in Lights** - With a ULC config, the Lights tab always shows **Horn**. It previews the config's horn extras, or says that `useHorn` is off and where to turn it on.
- **Faster game textures** - A vehicle's own textures finish loading about a third sooner, and the viewer no longer stutters while they stream in. Each material now prepares its shader once instead of once per texture that arrives.
- **Faster mod kit parts** - The first mod kit part you fit no longer waits several seconds while Cortex Studio indexes GTA V's shared textures; that now happens in the background as soon as the vehicle's mod kits are found. Fitted parts also land with their textures already on, instead of landing grey and repainting.
- **Custom animations reload by themselves** - With Reload when files change on, saving the custom `.ycd` you are playing reloads it on the frame you were watching. The Reload button still works.
- **Shortcuts work in every studio** - Toggle Control Panel, Reset View and the camera presets now work in EUP Studio (Front, Back and Side; it has no 3/4 or top shot), Prop Studio and Photo Mode, Select Model opens a prop in Prop Studio, and the layers panel in Variant Builder follows Toggle Control Panel (Ctrl + \ still works).
- **No more clashing shortcuts** - Settings says when the keys you press already belong to another action and offers to swap them. Older settings with a clash show it under both rows. Tab, Enter, Backspace, Delete, Space, the arrow keys, Home, End and Page Up and Down need Ctrl or Alt, and Escape and the lock keys can't be used. A shortcut added in an update stays unset if you already use its keys.
- **Same project from every start** - Starting a workspace from the new-tab menu or the first-run screen now saves it as a project and lists it on Home, like Home and the hotkeys already did, and every entry point names it the same way.
- **Ask before replacing** - Preview captures in Livery, All and EUP and Variant Builder exports now ask before overwriting files that already exist, like EUP exports.
- **Watermark on more captures** - Stamp captures now also marks Photo Mode photos, saved views in Prop Studio, EUP and Multi, EUP shots and colourway sheets, and Variant Builder renders. Textures, templates, videos, EUP thumbnails and Prop Studio image exports stay unmarked, and Settings says so.
- **Variant exports keep their shape** - Non-square layered files export at their own proportions, with the long side at the chosen size. Pick Square to stretch them as before.
- **Start in Exterior Only** - Settings > Viewer can start new Livery and All Textures workspaces in Exterior Only again. Open workspaces keep their own setting, and the camera deck still toggles it.
- **Clearer render effect settings** - Settings > Viewer now says that Show 3D Grid, Ground Shadows and Ambient Occlusion apply to Livery, All Textures, EUP, Multi and Sirens tabs, while EUP Studio, Prop Studio and Photo Mode keep their own with each workspace.
- **Problems reading a model are listed** - Textures the CodeWalker bridge couldn't export, and other problems it worked around while reading a model, now appear as notes under the model and on the vehicle's slot in Multi, instead of textures silently missing.
- **Safer file access** - Cortex Studio can no longer write into AppData, the Windows Startup folder, PowerShell profile folders, `.git` folders or hidden folders in your user folder, or the install folder, or into folders whose name ends in a dot or a space or contains `~` and a digit (Windows short names). It can no longer read Windows credential, browser profile and Discord folders, or hidden folders in your user folder, so textures kept in a folder such as `.config` no longer load.
- **Models are read again once** - The first time each model opens after updating, Cortex Studio reads it from the game files again instead of its cache, so that first open is slower.
- **Window overlay follows Settings on a new model** - Loading a model in All or EUP now starts the window overlay's **Apply to** at the Settings default, detected window materials, instead of resetting it to None.
- **Template Generator out of beta** - The Template Generator tab and its new-tab menu entry no longer carry a Beta badge.
- **A resource's own .ytd replaces the game's** - A vehicle named after a base-game one now uses only its own texture dictionary for that name, as in game. Textures it lacks show as not found instead of the game's version. The same goes for any texture dictionary the resource streams itself, props included. Parent dictionaries the resource doesn't stream, and vehshare, still come from the game.

### Fixed

- **See-through lamp housings** - Glass on the vehicle's own textures is now as opaque as its texture says, as in game. Lamp housings and reflectors modelled with the glass shader (the GSD 2024 Explorer's head and tail lights, for one) were drawn at under half strength, so you could see into the car through them. Windows keep the see-through their texture gives them.
- **Running lights** - Daytime running lights, side markers and lit screens built on the game's default light (`vehicle_lightsemissive` light id 0 outside sirens and extras) now glow whenever any vehicle light is on, as they do with the engine running in game. Before, they never lit.
- **Headlights and tail lights burn through their lenses** - Lit lamps fill their lens the way the game's bright emissive does, so a headlight reads as one lit lamp instead of scattered highlights, and faint glow cards stay a soft haze instead of a speckled disc. A coloured lens in front of a lamp now tints its glow, so tail lights built as a white reflector behind a red lens burn red instead of white or pink.
- **Light extras switch instantly** - Extras the vehicle state switches (park and drive patterns, sirens, brakes, reverse, horn and ULC buttons) now appear and disappear at once, as in game, instead of bolting on like mod kit parts. Extras you switch by hand still animate.
- **Siren markers stay on their lights** - While you orbit, the siren editor's dots, callouts and classic chips move with the model in the same frame. Before, they trailed the camera during a drag and swung tens of pixels off their lights, then snapped back when you let go.
- **No false "resource folder" error after saving** - Saving in the ULC builder, renamer or siren editor no longer flashes "The resource folder is not known yet" or "no resource" while Cortex Studio re-reads the resource. The roof animation also stays loaded through that re-read.
- **Solid tail light lenses** - Lamp lenses, glass and decals now draw in the model's material order, as in game, so a tail light lens covers the reflectors, emitters and cabin decals behind it. Before, the viewer sorted see-through parts by depth and drew glass first, so lenses such as the 24 Explorer's looked transparent and showed the cargo area through them. Glass also no longer lets a little of the cabin through where its texture is fully opaque.
- **Hidden lights no longer float** - Vehicles that box lamps in with an invisible badge until a mod kit part is fitted (a fully transparent `vehicle_badges` mesh, such as GSD's `emiblocker`) now hide those lamps' lenses and glow, as in game. Fitting the mod that turns the blocker's bone off reveals them. Before, the lamps floated in mid-air in front of the bumper. Only closed boxes count as blockers: a blank livery decal (`_sign_1`) or a blank window decal template stays an ordinary transparent decal, so lenses on those panels and rear deck or interior lights behind the glass stay visible.
- **Flashers inside head and tail lights** - Emergency lights built into lamps (flashback reflectors, hideaways, fog flashers) now glow across the whole reflector in the colour their texture gives them, as in game. Before, only the small LED dots lit up, and a red flasher could glow blue because the viewer tinted it with the siren's carcols colour. Carcols colours still drive each siren's corona and the light it casts. Steady-burn extras, such as a ULC cruise button, light their reflectors the same way.
- **Lens scratches no longer sparkle** - Scratch and grain layers on lit head and tail light lenses stay barely visible, as in game. Before, they lit up as a dense field of glowing specks across the lens.
- **Upside-down uncompressed textures** - Vehicle textures stored uncompressed (A8R8G8B8 and similar, common for lamp textures such as `veh_lits`) were drawn upside down, so lamps took their colour and shape from the wrong part of the texture. On the GSD 2025 Tahoe the running lights glowed red and the tail lights lit as white streaks. They now read the same way round as compressed textures and the game.
- **Faint running lights** - Daytime running lights whose texture is nearly transparent (as low as 2/255) now burn solid white, as in game, instead of staying dark. Scratch layers on steady-burn extras, such as a ULC cruise button's in-lamp films, stay a faint haze even when their texture has no mipmaps.
- **Switching models mid-load** - Opening another model while one is still loading no longer lets the first one replace it when it finishes. The first one's parse stops, so the new model doesn't wait behind it, and no error appears for the model you replaced. The new model can still take a few seconds while the bridge indexes the game files again.
- **Closing while a model loads** - Cortex Studio now closes right away even while a model is still being parsed, and no CodeWalker bridge process stays behind, even after a crash.
- **Edited files show up** - Reopening a model after saving it from your modelling tool, or after editing its `.ytd`, `vehicles.meta` or `.ytyp`, shows the new version instead of an earlier copy.
- **No broken cached models** - A model whose parse was interrupted or failed is parsed again the next time it opens, instead of failing on a half-written cache. A damaged mesh cache is rejected instead of drawing stray triangles.
- **Paint.NET files look like Paint.NET** - A `.pdn` texture now shows what Paint.NET shows: hidden layers stay hidden, layer opacity applies, and layers set to Multiply, Overlay, Screen or any other Paint.NET blend mode flatten the way Paint.NET draws them. The Variant Builder lists the file's real layer names and previews and exports those blend modes the same way. A damaged file or an old Paint.NET 3 file shows an error that says why instead of a wrong image.
- **Load errors name the file** - A livery, window template, background image, texture map or `.dff` model that can't be read now shows an error with the file name instead of doing nothing. A livery that is briefly locked while your editor saves it keeps showing until the next save.
- **No freeze after a slow texture** - When one texture takes too long to decode, only that texture fails. The rest keep decoding in the background instead of all decoding at once on the main thread.
- **16-bit texture maps keep your livery** - Dismissing the 16-bit warning for a material texture map no longer unloads the livery.
- **Illustrator textures clean up** - Loading an `.ai` texture no longer leaves a PDF worker running in the background each time.
- **Steady viewfinder while saving photos** - Saving a photo in Photo Mode no longer flashes the viewfinder at the output size or leaves the move gizmo showing.
- **Blurred backgrounds the right way up** - A blurred background image is no longer shown upside down.
- **Save this view keeps your framing** - With a watermark set, Save this view saved the 3/4 shot instead of the view on screen. It now saves what you see.
- **Honest preview captures** - Capture in Livery, All and EUP now counts only the shots it actually wrote, names any angle that couldn't be captured, and shows why a run stopped and how many files it saved. Every shot of a run lands in one folder.
- **Clearer export failures** - Template export reports a locked file or full disk with its path instead of opening a save dialog. A cancelled EUP export says how many shots were saved and where. Folder and file-picker failures in Photo Mode, Prop Studio, EUP, Variant Builder and Template Generator now show a message.
- **Save this view in the browser** - In the browser preview, Save this view downloads the PNG; capturing angles says it needs the desktop app instead of doing nothing.
- **Picked meshes survive reopening** - Meshes chosen under **Apply to** for the texture and the window overlay are restored when you reopen a project or saved vehicle, instead of resetting to all meshes and none.
- **Projects survive a missing model** - Reopening a project whose model can't load, from a disconnected drive for example, no longer saves over its mod kit, extras, livery and other setup.
- **Saving Settings keeps each tab's choices** - Saving Settings no longer resets Exterior Only, the window overlay, its target and the backdrop colour in open tabs. A changed window or backdrop default still reaches tabs that were using the old one.
- **More of the viewer is saved** - Projects now keep the wheel angle, the light direction, cage wireframe, the Lights panel switches and sliders, and the Materials panel. Removing the model or texture is saved too, so it no longer comes back on reopen.
- **Damaged project data opens safely** - A project with an unknown mode or a damaged Variant Builder list opens with defaults instead of breaking the tab.
- **Template background colour** - Auto Template Background in Settings > Appearance now sets the background of templates the Template Generator builds. Before, templates were always black behind the UVs.
- **Multi uses your showroom floor** - New Multi lineups start on the floor chosen in Settings > Studio > Vehicles. Saved lineups keep their own floor.
- **Multi live reload** - If one livery in a Multi lineup can't be watched, the others still reload live and a message names the one that won't.
- **New-tab shortcuts behind dialogs** - Alt + 0-9 no longer open tabs behind the first-run screen or the unsaved-edits question, and close Settings when it is open. Holding one no longer opens a tab per key repeat.
- **Pickers you can't see** - Ctrl + L and Ctrl + G no longer open the texture or glass picker in Sirens, and Ctrl + G waits until the glass step is on screen.
- **Hotkeys docs** - The Hotkeys page in the docs lists Reset View, the camera presets and Save This View, and says where each shortcut works.
- **Feedback from the desktop app** - Send feedback works in desktop builds that include a feedback endpoint, and builds without one say so when the dialog opens.
- **Renaming keeps the setup** - After the vehicle renamer moves a model, the reopened vehicle keeps its mod kit parts, extras and in-game livery. Before, the reopened model lost them.
- **Models with damaged light or wheel data open** - A wheel or light with a broken transform is left out and listed as a note under the model, instead of the whole model failing to load. A model with other invalid numbers says so and asks you to re-export it, instead of showing a .NET error.
- **Unreadable models fail sooner** - A model the CodeWalker bridge can't read reports its error once, instead of parsing again in a fresh process and making you wait twice for the same error.
- **Clearer rename failures** - If renaming a vehicle fails partway and can't be undone, the message says so and what is still renamed, instead of "Nothing was renamed".
- **Edited texture dictionaries show without a restart** - Opening a model again after saving its `.ytd`, with Replace on the same file or in a new tab, now shows the new textures in the same session.
- **Layer eyes after Replace** - In Variant Builder, the first click on a layer's eye after replacing the file now hides or shows it, and group and solo actions that change nothing no longer add an undo step.
- **Cancelled shortcut conflicts** - Cancelling a shortcut conflict in Settings > Shortcuts now puts the field back to the shortcut that is still in use.
- **Tab strip with many tabs** - The selected tab always scrolls into view, tabs narrow before the strip scrolls, New tab (+) stays reachable, and the mouse wheel scrolls the strip. The frame buttons no longer cover the last tab.
- **Small windows and large UI scale** - At 1024x640, including at 140% UI scale, panels no longer scroll sideways. EUP placement fields, help notes, the timeline and the camera and capture decks fit their panels. Side panels give way so the 3D view keeps its room.
- **Replace prompt in view** - When an export would replace files, the prompt scrolls into view instead of opening below the panel's edge.
- **Home on short windows** - The Home column scrolls as one, so saved vehicles and projects show whole rows, and the project search no longer overlaps the status bar at large UI scale.
- **Template marker rows** - Marker sizes no longer overlap the fill choice, and "Rebuilding…" appears below the drawing deck instead of under it.
- **Tooltips after a click** - Clicking a button no longer leaves its tooltip on screen, so closing Settings no longer leaves the gear's tooltip and focus box behind. Tooltips still show on hover and when you tab to a control.
- **Paint labels** - Paint names in Livery, All, Sirens, Multi and Photo Mode end in an ellipsis and their palette numbers stay whole.

### Removed

- **Settings that did nothing** - Hide Text Labels and the Experimental features toggle are gone from Settings. Neither changed anything, and nothing needs to be turned on for Native Materials.

---

## [5.0.1] - 2026-10-10

Mod kit parts now open with the doors and boot they are fitted to, plates take your own artwork, and mod kit picks come back with the workspace.

### Added

- **Custom plate images** - The Plate section can import your own plate design (PNG, JPG, WebP or DDS) as the background, with the chosen style's text drawn over it. Clear the text for an image-only plate. The image is read, never changed, and saved with the plate in Livery, All and Photo Mode.

### Fixed

- **Mod kit parts follow doors and the boot** - Parts fitted to a door, the bonnet or the boot in carcols, such as door badges and boot antennas, now move with that part when it opens, in Livery, All and Photo Mode. Linked models use their own `linkMods` bone. Clicking a part on a door opens the door. Photo Mode no longer shifts parts fitted to bones other than `chassis` away from the body.
- **Mod kits are saved with the workspace** - Parts picked in the Mods tab come back when you reopen the workspace from Home or restart Cortex Studio.

---

## [5.0.0] - 2026-10-09

Studio 5 rebuilds every workspace in a new paper-and-ink look and adds four new tabs: Sirens, Photo Mode, Prop Studio and EUP Studio. Vehicles now open their doors, run their lights and wear their mod kits in the viewer.

### Added

- **Sirens** - A workspace for emergency lights (Alt + 9, or Sirens on Home). Open a YFT vehicle and its carcols.meta siren setting runs on the whole textured model, on the workbench or in the showroom, and every edit shows on the model as you make it.
  - **Sequencer** - Each siren gets a 32-step lane in its own colour, painted by clicking or dragging, with play, pause, step and scrub. Rotators get a rotation lane, and the head and tail light wig-wag sequencers get lanes of their own. The playing step is outlined down every lane and a strip shows which sirens are lit.
  - **Editing** - The inspector edits every carcols field for the selected sirens and for the setting. Add, duplicate, reorder and delete sirens, append preset sets, apply pattern presets (alternating across a selection for wig-wags), shift, invert, copy and paste patterns, solo or mute sirens, and undo every step.
  - **Traffic advisor** - The Pattern menu builds arrows (first to last, last to first, centre out), chases and alternating warning halves across the selected sirens.
  - **Lens palette and facings** - Six lens colours (red, blue, amber, white, green, purple) colour the selected sirens in one click, and the Facing grid aims a siren front, rear, left, right or at a corner.
  - **Preview** - A live view of the vehicle sits above the inspector with a dot in each siren's colour where its lights are. Drag it to any size, or Expand it (or press the focus key) to fill the workspace; Esc comes back.
  - **Equipment** - The Lights tab lists every extra on the model with what it carries (siren numbers, a steady light, a ULC button) and a switch for each, which overrides ULC and the siren geometry until Reset.
  - **Install to resource** - One click updates the setting in the resource's own carcols.meta and points the model's carvariations entry at its id (`sirenSettings`), after saving a timestamped `.bak` beside each file it changes. The dock lists what changed and reports a partial write as partial.
  - **Save and import** - **Save to file…** writes the setting into any carcols.meta, rewriting only the values you changed in the file's own number format and keeping comments, spacing and other settings byte for byte; a new file holds only this setting. **Copy XML** copies the `<Sirens>` Item. **Import…** reads a setting from any carcols.meta into the editor while the model keeps its own id, name and file.
  - **ULC builder** - Writes the vehicle's Ultimate Lighting Controller entry in `ulc.lua`: vehicle names, a button per extra with label, key and colour, park and drive patterns, steady burn, and brake, reverse and horn extras, with a live preview of the Lua. Fields it does not edit and other vehicles in the file are kept, and the old file is backed up first.
  - **Rename vehicle** - Changes a vehicle's spawn name across its resource: meta elements and Lua strings that are exactly the old name, and the model's `.yft` and `.ytd` stream files, renamed together or not at all. Mod kits and parts that only start with the name are left alone. It previews every change, keeps a `.bak` of each text file and reopens the model under its new name.
  - **Checks** - Id clashes, a carvariations link that no longer matches, a missing tempo, dark patterns and siren bones the setting misses are flagged before saving. A model with siren lights and no setting can start a new one.
- **Vehicle lights** - YFT vehicles run their carcols siren pattern in Livery, All and Sirens: up to 32 sirens at the setting's bpm, `scale` emitters that grow by `scaleFactor` while lit, rotators, and coronas only where carcols sets a corona size. Siren light falls on the ground and body panels on its own side of the vehicle, with soft body shadows, and a Fog slider draws each lit spot siren as a beam of haze. Headlights, indicators, brakes, reverse and extra lights switch by the game's vertex light ids, carcols head and tail sequencers wig-wag them, and Night dims the studio. Glow, Light spill (off to 3×) and Fog are adjustable, and `vehicle_lightsemissive` panels glow only while their lamp is on, and only where their texture is bright.
- **Smart extras** - Vehicles open with no extras on, as they spawn in game. A resource's ULC `ulc.lua` drives park and drive patterns, brake, reverse and horn extras and its buttons; without one, extras that carry siren lights come on with the sirens. Steady-burn extras glow while on, manual toggles override, and the Meta tab says why each extra is on.
- **Mod kits** - A Mods tab in All lists the carcols.meta mod kit linked to a YFT vehicle and previews any part per slot on the model, including linked models, with the part's own textures and the vehicle's texture dictionary. Stock parts on the mod's `turnOffBones` are hidden, including parts skinned into shared geometry. Slots and parts use the names set in carcols `slotNames` and `AddTextEntry` scripts, and named builds are saved per vehicle model. Vehicles are re-parsed once after updating.
- **Part swap animation** - Switching a mod part or an extra drops the old part away and lands the new one from above with a short settle. Parts a model loads with, Kit Shoot captures and Reduce motion switch at once.
- **Kit Shoot** - The Mods tab photographs a whole mod kit. **Every part** shoots each part of the chosen slots on the stock vehicle or on your current picks, from the viewfinder or from the angle where each slot's parts change the most. **Builds** shoots saved builds from up to seven angles and in extra GTA paint colours. Runs can add before and after images, a labelled sheet per slot and cycle videos at 4:5, 1:1, 16:9 or 9:16. Each run writes a folder with a `kit-shoot.json` manifest and an HTML report that flags missing models and textures, parts that change nothing, `turnOffBones` that hide nothing and unnamed parts, and a review screen opens when the run ends.
- **Doors and convertible roofs** - Click a door, bonnet or boot to open or shut it, or hold Alt and drag it to any angle. Each part turns about its real hinge and stops at the model's limit, sliding doors follow their dummy's angle, and windows and trim on a part move with it. Convertibles named in vehicles.meta play their roof clip from the resource's `.ycd` or the game files.
- **Wheels and steering** - Wheels and tyres render on YFT vehicles with their own textures on every wheel the model defines, a Wheels paint slot recolours them, and the front wheels turn within the steering lock from handling.meta.
- **License plates** - Any of the game's 13 plate styles and up to 8 characters, drawn with the game's plate textures, font, colours and centring from your GTA V files.
- **Meta simulation** - The Meta tab reads the resource's vehicle metadata: texture liveries, colour presets, extras, ids, plate, texture dictionary and source files, with one-line checks for common configuration conflicts, including bad siren sequencers and siren bones a setting misses or never drives, that expand to the fix.
- **Photo Mode** - A tab for staging photos with game assets. Put up to 16 objects on one set: any vehicle your GTA V files define (search by model, name or make, or filter by class), a freemode ped with a look, clothes and a pose, game props found by search, or your own `.yft`, `.ydr` and `.ydd` models. Move them with the gizmo or placement sliders. A vehicle's tab opens doors and roofs, turns the wheels, fits mod kit parts, switches extras, liveries and the plate, sets the six paint colours and runs its lights. People take 17 pose presets or any clip from the game's animation dictionaries. In the showroom every object has its own spotlight (up to six lit at once) and a dark room sets up night shots. Save PNGs at 1080p, 1440p, 4K, square, portrait or story size, with a transparent background on the workbench.
- **Prop Studio** - A tab for props. Opens `.ydr`, `.ydd` and `.yft` models with their own textures, found beside the model, through its `.ytyp`, in the game files or in a `.ytd` you add. Textured, Clay, Normals and UV check shading, wireframe, each LOD and drawable, per-material visibility, the GTA origin and axes, and the prop's size. Emissives glow with per-material levels, the lights authored into the model light the prop, and the showroom scales to it. Includes a turntable, live reload and transparent PNG export from 128 to 2048 pixels.
- **EUP Studio** - A tab that dresses the male and female freemode peds with your clothing pack without launching the game.
  - **Clothing** - Drawables, texture variants and props from your pack, plus any number of addon `.ydd` pieces named any way, worn one per slot with a matching `.ytd`, PSD or PNG as their texture. Addon packs continue the game's drawable numbers the way a server registers them, so custom hair and clothes are worn by number and several packs load together. Base body numbers match the game's drawable numbers across DLC packs.
  - **Characters** - Two peds on one stage, each with its own ped, pose, skin tone, hair, body and clothing. Body presets set face, skin tone, hairstyle and hair colour together, clothing presets dress the base body in base-game outfits, hair renders in colour, hats flatten the hair under them with the game's own amounts, and a Game props group shows base-game hats, glasses, earrings, watches and bracelets.
  - **Poses** - Idle, Walk, Hands on belt, Arms crossed, Hands clasped or the A-pose from your game files, or **Custom**: any clip from the game's animation dictionaries or your own `.ycd`. Up to four held props hang from the ped's bones with FiveM bone IDs and `AttachEntityToEntity`-style offsets, and **Paste an emote line** sets a clip and its props from an emote menu entry, a `TaskPlayAnim` call or an `AttachEntityToEntity` call.
  - **Import characters** - **Import character…** dresses the ped as a saved vMenu character (clothing, props, closest face, skin tone and hair colour), read without changing FiveM's saves. A vMenu Enhanced transfer code or a character's JSON can be pasted instead, and Menyoo outfit and Spooner `.xml` files open too. Clothing from server-only packs, tattoos, makeup and face sliders are listed rather than guessed.
  - **Workflow** - Live reload swaps a drawable or texture dictionary when it is saved. Each slot shows triangle, vertex, texture size, format, mip and file-size details with streaming warnings, and slots can be hidden or soloed. Arrow keys step through drawables and variants, and named outfits copy as `SetPedComponentVariation`/`SetPedPropIndex` Lua. Checks report real texture dictionary sizes for the 16 MB limit and skipped texture variant letters.
  - **Exports** - Shot packs of up to six angles as PNGs at 4:5, 1:1, 16:9 or 9:16, turntable or fixed-camera videos of 4 to 12 seconds as MP4 or WebM, colourway sheets of every texture of a worn drawable, and batch thumbnails of every drawable as transparent PNGs.
- **Template Generator overlays and mark** - Templates can carry a vehicle overlay (every paintable panel as a solid shape at least 5 px past its edges, on a `_VEHICLE_OVERLAY` layer and as a `<model>_vehicle_overlay.png`) and the Cortex Studio mark on its own layer, placed where it never covers a UV island. Turn the mark off under Output.
- **Studio defaults** - Settings > Studio sets what new work starts with: Workbench or Showroom, spotlight, reflections, beam, floor, rim light and dark room (separately for vehicles, EUP Studio and Prop Studio), light intensity and direction, license plate, and front wheel angle.
- **Ambient occlusion** - Optional soft shading in creases, panel gaps and wheel wells, on the model only, toggled from the view deck in Livery, All and Multi or set as the default in Settings > Viewer. It appears in captures.
- **Showroom floors** - Marble, Checker, Epoxy, Asphalt, Wood and Tread plate join Concrete, Polished and Tiles, with a floor picker in every workspace's Scene tab.
- **Resizable panels** - Drag the inner edge of a dock or inspector in every workspace to resize it, or focus the edge and use the arrow keys; double-click returns it to the default width. Each workspace remembers its widths.
- **Turntable** - The Scene tab in Livery, All, Sirens and Multi spins the vehicle in place under the lights, at 2-90°/s. Turned off, the vehicle settles back facing forward, and captures from a named shot always show it at rest. In Multi, every vehicle spins in its own bay.
- **Delete several projects at once** - **Select** in the Home project list ticks projects instead of opening them. **Select all** takes every project the current filter and search show, and one confirmation (listing the names) deletes the ticked set. Right-click a row and choose **Select** to start from it; **Delete** deletes the ticked projects and **Esc** leaves select mode. Files on disk are never touched.
- **Rotate vehicles in Multi** - **Rotate** on the viewfinder deck swaps the move gizmo for a rotate ring on the selected vehicle. Clicking the lit Move or Rotate button hides the gizmo, and these buttons stay on the deck even when camera controls are set to live in the panel. Each vehicle keeps its facing with the project and in copies.
- **EUP outfit generator** - The Body tab in EUP Studio generates base-game outfits for the male and female ped, replacing the clothing presets. Seven everyday styles mix tops, bottoms, shoes and accessories the game pairs correctly, and twelve service styles (LSPD patrol, Sheriff, Highway Patrol, Park Ranger, SWAT, Corrections, Detective, FIB agent, Security, Military, Coast Guard, Pilot) build on the game's own uniforms. Pressing a style again gives another outfit, and only clothing in your install is used.

### Changed

- **Studio 5 look** - A new Cortex theme (paper, ink and the logo blue) is the default, with condensed display type shared with the Cortex scripts, keycaps for shortcuts and a new app icon. The frame's logo is the Home tab, and tabs are quiet text with an accent underline, an icon for the workspace kind, the full name on hover and F2 to rename.
- **Home** - Workspaces are grouped by job with their real shortcuts. The selected project reads like a template sheet: its name in large caps and a strip of the files it holds in pipeline order. Search and sort sit beside the Projects title, and the version in the status bar opens the changelog. What's New, shortcuts and feedback moved to Settings > About and the toolbar.
- **Workspaces rebuilt** - Livery, All, Multi, EUP, EUP Studio, Variant Builder and Template Generator share one layout: a numbered pipeline on the left, the viewfinder with its camera deck in the middle, and an inspector on the right. Livery images can be dropped straight onto the viewfinder.
- **Showroom** - A new stage for photos: a dark studio, a satin concrete floor with soft reflections, an aimable spotlight with an optional beam, a rim light, contact shadows and studio reflections on the paint. The workbench grid fades out and shadows cover the whole floor. Captures use the stage, and "Save this view" exports exactly what the viewfinder shows.
- **Paint slots** - Vehicle paint follows GTA's paint system: Primary, Secondary, Pearlescent, Wheels, Interior trim and Dashboard, each mesh taking the colour its shader names. Colours come from the game's carcols palette with real finishes (metallic, matte, util, worn, brushed, chrome, gold), or any hex with a finish. Meta colour presets apply all six colours, and saved paint carries over. The Lightbar and accent and Glass tint slots are gone.
- **Multi** - Now a vehicle lineup: up to six vehicles in one scene, each with its own model, livery, window design and paint. Click a vehicle to select it and move it with the gizmo, line them up, put one livery or paint on all of them, and light each one in the showroom. Clothing comparison moved to EUP Studio's addon pieces.
- **Variant Builder** - Export reports what was written and stops when variants would overwrite each other's PNG. Layers have search and All, Visible and Changed filters. The per-layer blend, opacity and lock controls, the turntable button and the Save button were removed because they never changed the export.
- **Template markers** - Markers are drawn by hand: turn on **Draw markers** and drag a box over the pieces to mark, then move, resize, nudge or delete it. Boxes are numbered, saved with the workspace and flagged when they cover no paint geometry. Automatic small-piece detection and the Marker Pick Modifier setting are gone. The template preview zooms around the cursor up to 800% and pans in every direction.
- **Menus** - Right-click menus and dropdowns have 30 px rows, section labels and keycap shortcuts, and dropdowns open directly under their field at every UI scale.
- **First-run setup** - Asks where to start and how Studio should look, applying each choice as you make it, and keeps its Start and Skip actions on screen at the smallest window size.
- **Settings** - A centred layout that pairs sections on wide windows, with new options for project order, delete confirmation, reduced motion, keycaps, automatic update checks, showing the changelog after updates and attaching console logs to bug reports. Settings reports when it could not save.
- **Watermarks** - Text, an imported logo (PNG, WebP, SVG, JPEG) or both, from design presets, with plain, shadow, outline or plate finishes, anchored to any edge or corner or tiled. Sizes scale with the capture, and earlier watermarks keep their look.
- **What's New and feedback** - What's New is a timeline of every release with filters, search and Markdown copy. The feedback dialog picks the type and workflow, shows exactly what is sent, keeps drafts, and offers Copy as Markdown when a build can't send.
- **Game textures** - Showing a model's own GTA textures in All is no longer experimental.
- **Performance** - Opening a `.yft` no longer freezes the window, the CodeWalker bridge stays running between loads, the model cache is capped and cleaned, heavy decodes run off the main thread, idle tabs stop re-rendering, and the showroom reflection is drawn once per frame. Workbench zoom stops at four times the fitted distance.
- **Startup** - A new intro assembles the logo, and tabs and models use lighter loaders.
- **Multi loads whole vehicles** - In the desktop app, Multi reads a `.yft` through the CodeWalker bridge, as All does, so vehicles show their wheels and their own game textures tinted by their paint. Only the active LOD shows and extras start off. Vehicles load one at a time in lineup order, each with its textures, so a full lineup stays responsive while it fills. If the bridge can't read a model, the Model step says the vehicle is showing its shape only.
- **Showroom spotlights hang higher** - The showroom lights and the tops of their beams stay above the frame. In a Multi lineup, every vehicle's light hangs at the height of the whole lineup instead of its own.

### Fixed

- **Template PSDs** - Generated PSDs include their flattened image, so apps that read it no longer show solid black.
- **Template auto-save** - Auto-save only replaces template files it wrote and that have not changed since. An edited PSD with the same name is left alone with a notice, and a save that stops partway says which files were written.
- **Paint after saving settings** - Saving a setting no longer resets the open vehicle's paint.
- **Game textures** - Tyres, brakes and plastic trim no longer turn blue or purple. Shared textures, textures with a shortened mip chain, and 16-bit, 24-bit, alpha-only and other uncompressed formats now load, 32-bit textures keep their channel order, and failures list the textures and the reason.
- **Home projects** - Projects move to the top when you switch to their tab, times show when each was last opened, and projects past the twelfth stay on the list.
- **File checks** - Saved preview folders and restored workspace files are no longer reported missing when they exist.
- **Drop errors** - Livery says why a dropped file couldn't be loaded.
- **Resource access** - Metadata scans and opening source files work for models on other drives, and selected EUP folders can scan their nested asset folders.
- **Capture** - Adjusting framing or capturing angles no longer moves the viewfinder camera.
- **Saved EUP outfits stay saved** - Outfits saved in EUP Studio no longer vanish when you open another session. They are kept for the app and listed in every session, outfits saved in earlier sessions are gathered on first launch, and pack clothing is matched by its file so an outfit still finds it after the pack reloads. A save that fails now says so.
- **Siren spill on the body** - Spill from flashing sirens no longer leaves a pinpoint reflection that jumps around glossy panels, and coronas sit on the light heads instead of the siren bone.
- **Headlights light the right lens** - Where a model splits one headlight into lit and unlit pieces with the same name, turning headlights on no longer makes the unlit trim glow (often orange-red) while the real lens stays dark. Lit headlights, tail lights and indicators now burn at their texture colour instead of fading with the lens texture's transparency.
- **Multi lineup panel** - A long model path no longer pushes the selected vehicle's steps and buttons past the edge of the panel.
- **Livery orientation on bridge models** - Liveries and generated templates no longer land upside down in UV space on vehicles loaded through the CodeWalker bridge (Livery, All Textures, window designs, Variant Builder and Multi).
- **Ground grid** - The Ground grid toggle in the viewer toolbar shows and hides the grid again.
- **EUP wrist props** - Watches and other wrist props in EUP Studio sit on the wrist again instead of on the back of the hand.
- **Showroom floor shimmer** - The showroom floor no longer shimmers with a crawling dot pattern while a vehicle turns with its sirens or lamps lit. Reflections of bright lights are now smooth.

---

## [4.1.0] - 2026-08-12 - PRISM

PRISM cleans up the whole Studio and makes templates, previews, updates, and feedback easier to use.

### Added
- **Themes** - Added 12 color presets with separate System, Light, and Dark choices
- **EUP templates** - Template Generator now supports `.ydd` files and exports each drawable separately when needed
- **Native materials** - Added an experimental way to load materials from game textures while keeping manual textures as the final choice
- **Feature requests** - Feedback now supports feature requests as well as bug reports

### Changed
- **Template Generator** - Rebuilt the workspace with Model, Template, and Split views, better marker tools, zoom controls, model rotation, and a free camera
- **Studio layout** - Cleaned up Home, first-time setup, Settings, viewer sidebars, tabs, and the toolbar
- **Lighting** - Made lighting smaller and easier to adjust with dragging, presets, keyboard controls, and sliders
- **Template handling** - YFT and YDD files now keep their real format so UVs, materials, and mesh selection work correctly
- **Updates** - Updates now download in the toolbar and install when you restart the app
- **What's New** - Rebuilt the release notes with simple filters and better keyboard support
- **Right-click and tooltips** - Added a global right-click menu and Studio tooltips that follow the current theme

### Fixed
- **UI fixes** - Fixed theme colors, active tab seams, interface scaling, high-DPI framing, and context menu positioning
- **Preview export** - Open Folder now works reliably and shows an error when it fails

---

## [4.0.0] - 2026-07-02 - ROAN

> Named after the Roan Mountains / Roan Highlands on the Tennessee–North Carolina border.

### Added
- **Vehicle Slot Colors** - Per-slot color controls for primary, secondary, accent, and glass materials; paint each region of the vehicle independently instead of one flat body color. Available in Livery and All Textures modes
- **CLMESH binary cache** - New `.clmesh` binary mesh format replaces the old JSON pipeline between the CodeWalker bridge and the viewer; smaller payloads, faster loads, and proper multi-UV channel support (UV2/UV3/UV4)
- **Skeleton parsing** - YFT parser now reads skeleton/bone data, enabling correct skinning setup for models that rely on bone transforms
- **Interactive Light Dome** - Drag-to-position hemisphere lighting control that adjusts both azimuth (0–360°) and elevation (0–90°) simultaneously from a single interactive SVG widget
- **Preview watermarks** - Configurable text watermarks automatically stamped on preview captures; customize font family, font size, text color, opacity, position (corner/center/tiled), and rotation from Settings
- **Context menus** - Right-click context menus throughout the UI with custom Cortex Studio styling and portal position guarding
- **TIFF texture support** - Native TIFF decoding via UTIF for texture loading
- **AVIF texture support** - AVIF added to supported texture formats
- **Console log buffer** - Captures console output for optional inclusion in bug reports
- **Workspace save-fail toast** - When localStorage runs out of space, a clear toast is shown instead of a silent failure

### Changed
- **YFT parsing pipeline** - Replaced JSON mesh output with `.clmesh` binary cache plus `manifest.json`; cache key bumped to `parse_yft_v5`
- **File-open argument handling** - Full percent-decoding of `file://` URIs (not just `%20`) and resilient mutex access for pending open-file state
- **CodeWalker bridge discovery** - Consolidated candidate search with publish output paths and on-demand source build fallback
- **PDN decoding pipeline** - Paint.NET files now decode via dedicated Web Worker with Tauri native fallback for improved reliability and performance
- **Texture loading pipeline** - Custom DDS parser with DXT1/DXT3/DXT5, BC4 (ATI1), BC5 (ATI2), BC7, and uncompressed format support (A8R8G8B8/A8B8G8R8/X8R8G8B8/A1R5G5B5/A8/L8) tried before Three.js DDSLoader fallback; signature-based format detection for DDS, PSD, PDN, and AI files; matches CodeWalker's TextureFormat enum
- **Multi-angle preview capture** - Preview capture enhanced with selectable camera angles (Front, Back, Side, 3/4, Top), adjustable zoom factor, and progress indicator
- **Camera framing** - Improved bounds-computation and auto-framing with persistent camera state across model swaps and preset switches

### Fixed
- **YTD staging** - Surface copy errors instead of silently ignoring failed YTD staging during conversion
- **Poisoned mutex recovery** - Pending open-file state recovers from poisoned locks instead of panicking
- **Camera preset bugs** - Fixed camera presets causing world tilt on 3/4 view followed by manual camera movement

---

## [3.8.1] - 2026-04-06

### Fixed
- Fixed camera bugs

---

## [3.8.0] - 2026-03-31

### Added
- **Model shadows** - Added shadow rendering for improved depth perception on models
- **Missing set file warning** - Added warning when users don't have a set file configured for capturing previews
- **Template Generator manual marker selection** - Pick individual markers with Alt/Ctrl/Shift + click in "Marker Edit Mode". Selections stay staged until you confirm

### Changed
- **PDN support improved** - Enhanced Paint.NET file handling and compatibility
- **Template Generator marker behavior** - Only explicitly selected markers are painted in the generated PSD; removed "Regenerate Behavior" setting from marker interaction controls

### Fixed
- **UI fixes** - Various UI improvements and polish
- **Camera preset bug** - Fixed camera presets causing the world to tilt down when selecting 3/4 view and then moving the camera manually

---

## [3.7.0] - 2026-03-08

### Added
- **Template Generator (beta)** - Dedicated workspace for auto-generating layered `.psd` templates from `.yft` models with live preview, workspace persistence, and beta badging across the app
- **Flexible template exports** - Save generated templates as `.psd`, `.png`, or both, remember output folders, and open export folders directly from Cortex
- **Template diagnostics & reporting** - Template map JSON download, world-space-normal and wireframe diagnostics, and telemetry reporting for failed generations
- **Cage wireframe overlay** - Optional cage-style mesh overlay for model inspection in the viewer
- **Recents/workspace upgrades** - Pinned projects, search, sorting, richer recents grouping, and Template Generator as a first-class launch target

### Changed
- **Cortex Software palette alignment** - Reworked the desktop UI around the main website brand system with Paper Base, Stone, Card Off-White, Soft Black, Warm Clay, and Danger Red tokens plus updated typography
- **Light/dark brand theming** - Added branded light-mode defaults, dark-mode token overrides, and a native dark mode toggle in Settings
- **Shell and branding refresh** - Updated shell chrome, titlebar, release notes surfaces, select menus, and app icon/logo to match the new Cortex branding
- **Viewer control polish** - Reorganized viewer panels, refreshed light/material controls, and restored the Exterior Only workflow
- **Packaging & release metadata** - Updated app metadata for `3.7.0`, refreshed Tauri branding/package config, and restored linked release notes in the release workflow

### Performance
- **Background template builds** - Template generation can run in a dedicated Web Worker to keep the UI responsive during PSD builds
- **Template extraction pipeline** - Improved mesh extraction, UV shell mapping, spatial color generation, and preview generation for better throughput on complex models
- **Texture application path** - Smarter UV selection and wrapping reduce unnecessary remaps during livery application

### Fixed
- **Exterior Only visibility** - Better hiding behavior for interior, glass, wheels, and window-target edge cases
- **Model compatibility** - Hardened YFT parsing with better index-buffer detection and broader texcoord handling for problematic files
- **Texture targeting reliability** - Improved livery/material mapping heuristics, UV fallback behavior, and alpha handling
- **Context menu positioning** - Context menus stay anchored more reliably under scaling and resize changes
- **Updater & PDN safety** - Clearer updater failures plus stricter PDN decode limits to avoid bad-file crashes

---

## [3.5.0] - 2026-02-18

### Added
- **Dual-slot window textures** - Per-slot window design textures in multi-model mode for independent A/B window templates
- **YDD model support in multi-viewer** - Drag-and-drop `.ydd` files into the side-by-side comparison mode
- **Workspace state persistence** - Recent projects restore their full state (model paths, textures, colors, camera positions) on relaunch

### Changed
- **Performance: glossiness & body color** - Optimized material update path to avoid redundant scene traversals and texture reloads; slider interactions are now significantly smoother
- **UI refinements** - Replaced rounded corners with sharp brutalist aesthetic, compacted file labels, improved layout consistency

---

## [3.1.1] - 2026-02-10

### Added
- **Single-instance file-open & multi-model support** - Open `.yft`/`.ydd` files from Explorer; app focuses existing window instead of spawning a new instance; multi-model mode wired up accordingly

### Fixed
- Elegant window mode not appearing in window controls selector
- 3D Grid option not showing up in settings
- Variant Builder errors on startup
- Multi-model automatic livery updates not registering on either model slot

---

## [3.1.0] - 2026-02-08

### Added
- **PSD Variant Builder** - Dedicated environment for managing complex livery projects:
  - Native PSD layer/group parsing with full hierarchy
  - Variant management (create, duplicate, rename)
  - Real-time layer compositing with instant 3D preview
  - Batch export all variants to PNG (up to 4K)
- **Show/Hide Recents toggle** - Control whether recent sessions appear on the home screen
- **Workspace auto-save** - Session state saved and restored automatically

### Changed
- Renamed from "Cortex Labs" to "Cortex Studio"
- Major UI overhaul with Cyber aesthetic (dark backgrounds, cyan accents)

---

## [3.0.0] - 2026-02-06

### Added
- **Multi-model viewer** - Compare two models side-by-side with independent texture controls
- **Live texture reloading** - Native file watcher detects saves and reloads in milliseconds
- **Light intensity control** - Adjustable scene lighting
- **Glossiness control** - Fine-tune material roughness
- **EUP mode** - Specialized support for `.ydd` clothing/EUP models

### Changed
- Removed bundled YTD assets; simplified viewer architecture
- Improved YFT auto-detection and material targeting

---

## [2.3.3] - 2026-01

### Added
- Update checker with notification toast
- YTD texture browser with automatic mapping

### Fixed
- DDS row flipping for correct orientation

---

## [1.0.0] - 2025-12

### Added
- Initial release
- Direct `.yft` model parsing
- `.dff` model support
- Texture modes: Livery, All Textures
- Camera presets and orbit controls
- Body color and background color controls
- Hotkey system
- `.ai` texture support via PDF.js
- Onboarding flow
