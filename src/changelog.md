version: 6.5.8
date: 2026-12-18
> Write paired vehicle liveries in BC7 at 4096 HI and 1024 LOW.

## Improved
- Texture sizes | Write both resolutions together or keep the existing files and sizes. Canvas replaces only the copies already in the vehicle.
- Compression | Choose BC7, DXT5 or DXT1. Review memory use before writing and check the saved textures afterward.

## Fixed
- DDS imports | Studio respects the selected compression even when the image already fits. A failed BC7 encode stops the write.

---

version: 6.5.7
date: 2026-12-14
> Restores missing Photoshop strokes and fixes texture placement and loading in Livery and Multi.

## Fixed
- Photoshop strokes | Inside strokes now follow straight edges in PSD previews and Variant Builder. Outline-only shapes keep their outlines, and stacked strokes keep their order and opacity.
- Clipped layers and masks | Strokes, glows and shadows stay visible at clipped edges. Masks with reduced density preserve partially visible artwork.
- Livery placement | Multi uses the correct UV channel. Clearing a livery restores the original mapping, and numbered paint textures stay on the body.
- Body and window textures | TGA and DDS previews load more reliably. Switching modes or opening a second viewer keeps each texture's orientation and wrapping intact.

---

version: 6.5.6
date: 2026-12-02
> Upgrades Livery Canvas with template-free backdrops and sheet-only reference guides, crisp UV part outlines, one-click solid part colouring, and independent width/height, skew, vertical flip, and asymmetry controls.

## New
- Canvas backdrop modes, sheet-only guide & UV outlines | Switch **Backdrop** between **Livery**, **Clear**, and **Colour** so you can build liveries over vehicle paint or a solid base without baking a reference template onto the vehicle, exports, or written `.ytd` files. Any loaded template stays on the 2D sheet as an adjustable **Guide**, and **Parts** now draws crisp 1px screen-space UV outlines at every zoom level.
- One-click part colouring (`Fill part`) | Flood any clicked vehicle or sheet UV part with a solid colour, with seam bleed clipped against neighbouring parts so closely packed panels never bleed into one another. **Fill part** stays armed across clicks, recolours existing fills in place, inserts below decals, and works with **Other side** mirroring and decal sets.
- Non-uniform scaling, skew, vertical flip & asymmetry | Unlock **Lock aspect** for independent **Width** and **Height** sliders, four unlocked edge handles on the sheet (Shift toggles proportion lock, Ctrl resizes from centre), non-uniform text stretching, **Skew** (-60° to 60°), **Flip H / Flip V**, and **Unlink other side** on mirrored originals alongside explicit disabled controls on linked copies.

---

version: 6.5.5
date: 2026-12-01
> Fixes high-resolution `+hi.ytd` liveries being skipped when opening a base `.yft` model, rescues Photoshop Layer Styles silently dropped on real-world `.psd` files, and fixes 300 PPI strokes and patterns being over-scaled 4.17×.

## Fixed
- High-resolution `+hi.ytd` liveries on base `.yft` vehicles | Opening a vehicle's base `.yft` now prioritizes its `+hi.ytd` / `_hi.ytd` HD texture dictionary ahead of the base `.ytd` (matching GTA V streaming and the Liveries panel), and automatically refreshes cached vehicle parses so updated 4K liveries show immediately without clicking a slot in Liveries.
- Photoshop `.psd` Layer Styles & 300 PPI stroke/pattern scaling | Added a tolerant binary Action Descriptor reader for Layer Styles (`lmfx`/`lfx2`) and fill layers (`PtFl`/`GdFl`/`SoCo`/`vscg`, including `Lr16`/`Lr32` blocks) so real Photoshop files using Percent Spread/Choke, Foreground/Background gradient stops, Stripes gradient interpolation, Pantone/Book colours, or multi-instance styles no longer lose Pattern Overlays, Strokes, or Drop Shadows silently. Fixed 300 PPI `.psd` templates no longer multiplying strokes, shadows, and patterns by 4.17× (which previously made thin inside strokes fill letters solid black), preserved Pattern Fill scale and angle, and hardened embedded `Patt`/`Pat2`/`Pat3` scanning.

---

version: 6.5.4
date: 2026-12-01
> Fixes Photoshop `.psd` Pattern Overlays, Strokes, Drop Shadows, Pattern/Gradient Fill layers, and Fill 0% text styles not loading when saved without Maximize Compatibility or composited in Variant Builder.

## Fixed
- Photoshop `.psd` pattern textures & Layer Styles | Files saved without Maximize Compatibility (and PSDs composited in Variant Builder) now decode embedded Photoshop patterns (`Patt`/`Pat2`/`Pat3`) and render Layer Styles—Pattern Overlay, Color Overlay, Gradient Overlay, inside/center/outside Stroke (solid, gradient, or pattern), Drop Shadow, Inner Shadow, Outer Glow, and Inner Glow—alongside Pattern Fill and Gradient Fill layers, combined vector + pixel masks, Fill 0% layers, and common adjustment layers. If a Maximize-Compatibility-off PSD uses an approximated style such as Bevel & Emboss or Satin, a quiet note appears under the Livery slot.

---

version: 6.5.3
date: 2026-12-01
> Fixes Listing Shoot and Studio MP4 clips showing the wrong length (~3 s) or failing to open in DaVinci Resolve, and eliminates false missing-texture and missing-part errors on working vehicles.

## Fixed
- Listing Shoot & Studio MP4 video exports | Listing Shoot turntable and night-lights clips, Kit Shoot cycles, Prop Studio turntables, and Photo Mode dolly clips now encode strict 30 fps Constant Frame Rate H.264 into standard progressive FastStart MP4 files with exact durations and 1-second keyframes so they open cleanly in DaVinci Resolve, TikTok, and desktop players. Any fallback MediaRecorder MP4 (including EUP Studio recordings) is automatically remuxed into a standard progressive FastStart MP4.
- False missing-texture & missing-part errors on working vehicles | Model loading now discovers `vehicles.meta` and `gtxd.meta` anywhere in a vehicle resource outside `stream/`, searches nested `stream/` folders for vehicle and parent `.ytd` dictionaries, preserves multiple `residentTxd` parents, walks base-game parent chains even without a local `vehicles.meta`, and resolves embedded and hash-only texture references. Vehicle Meta and Pack Doctor also scan nested `.ytd` and embedded `.yft` textures, recognize bare `sign_N` liveries, stop flagging mod-kit livery vehicles without `FLAG_HAS_LIVERY`, and index `.ydr` mod-kit parts alongside `.yft`.

---

version: 6.5.2
date: 2026-11-30
> Fixes Photoshop `.psd` liveries showing as plain white after renaming or re-saving, plus Photo Mode custom liveries, Saved Vehicles, automatic siren extras/ULC/ELS, and standalone `carcols.meta` siren picking.

## New
- Photo Mode custom liveries & drag-and-drop | Pick any loose `.png`, `.psd`, `.pdn`, `.dds`, `.jpg`, `.webp`, `.tga`, `.tif`, `.avif` or `.ai` image from the vehicle's Livery section—or drop it straight onto the viewfinder—to apply a custom livery without repacking a `.ytd`, with inline Reload, Replace and Remove actions.
- Standalone & unlinked `carcols.meta` siren picker | Vehicle and Photo Mode Lights panels now let you pick unlinked siren settings found in a resource's `carcols.meta` or open any standalone `carcols.meta` directly via Load carcols.meta….
- Photo Mode siren extras, ULC, ELS & Saved Vehicles | Turning on Emergency lights in Photo Mode automatically enables siren-bearing extras, honours `ulc.lua` patterns and buttons, supports ELS VCFs (V8 stages/switches and MISS-ELS patterns), and Add to set → Vehicles now includes a Saved tab for your Vehicle workspace presets.

## Fixed
- Photoshop `.psd` liveries rendering plain white after rename or Save As | PSDs saved without Maximize Compatibility now composite their visible layers (with masks, clipping, groups and blend modes) instead of showing Photoshop's blank white placeholder, opaque PSDs with extra alpha/selection channels no longer turn invisible, the texture cache checks on-disk size and timestamp before reusing cached textures (and re-picking the same file reloads it), and Windows live reload handles case-only renames and warns when a watched file is moved or renamed.

---

version: 6.5.1
date: 2026-11-29
> Pick your GTA V Legacy folder directly from Settings or any game-file warning, expanded auto-detection across FiveM, Steam, Epic Games and Rockstar, and clearer, self-explanatory Settings copy throughout.

## New
- GTA V Legacy folder selector & expanded auto-detection | Open Settings > System > GTA V—or click Select GTA V folder right next to any game-file warning in EUP Studio, Photo Mode, or Vehicle license plates—to pick your GTA V Legacy folder or `GTA5.exe` directly. Includes step-by-step hints for Steam, Epic Games, and Rockstar Games Launcher, one-click fixes if you pick a subfolder, parent folder, or FiveM folder, clear guidance if GTA V Enhanced is selected, and automatic workspace reload once saved. Auto-detection now also checks FiveM's `CitizenFX.ini`, Epic Games manifests, 64-bit Rockstar registry keys, Windows Uninstall entries, and custom drives.

## Improved
- Clearer, self-explanatory Settings copy | Rewrote vague labels, descriptions, tooltips, and status messages across every Settings section (System, Viewer, Studio, Appearance, Watermark, Shortcuts, Cortex account, Privacy, and About) so every option clearly states what it changes, which workspaces it affects, and what stays untouched. Added descriptions to sliders and colour pickers, renamed ambiguous options like Template export format, Overwrite existing files, Auto-load EUP textures, and Windows / macOS dots while keeping old search terms working, and unified British English spelling across Watermark.

---

version: 6.5.0
date: 2026-11-25
> Prop Studio 2.0 with built-in Prop Doctor QA, Ped Bone Attachment and Lua export, `.ytyp.xml` generation, batch icons and turntable videos, Studio looks in Prop and Photo Mode, and a Studio-wide performance pass.

## New
- Prop Doctor QA, VRAM breakdown & Script Audit | Every prop opened in Prop Studio is audited in the QA tab for collisions, LODs, triangle budgets, scale, pivot, UVs, normals, inverted winding, missing textures, RSC7 memory, per-texture GPU VRAM (flagging 4K+, missing mipmaps and NPOT), and `.ytyp.xml` bounds drift. Run Audit script to check `fxmanifest.lua`, `.ytyp.xml` cross-references, and 16 MiB limits across a whole resource, or generate `.ytyp.xml` and `fxmanifest.lua` snippets.
- Ped Bone Attachment Studio with 3D Gizmo | Mount your prop onto a freemode ped bone in the Attach tab, drag or rotate it right in 3D (`G` / `R`) or dial sliders, paste existing Lua to import offsets, and copy FiveM Native, `ox_lib`, `rpemotes` or QB/QBX snippets.
- Direct `.glb` / `.gltf`, Channel Inspector, Backface, Auto-LOD & scale ghosts | Preview `.glb`/`.gltf` straight out of Blender before Sollumz export, isolate R/G/B/A channels across Diffuse, Normal and Spec maps, inspect red backfaces and vertex colours, switch LODs automatically by distance, and compare against 1:1 GTA-metre scale ghosts.
- Click-to-inspect & live test textures | Click any surface in Prop Studio to highlight its material and inspect every texture sampler, then test a local PNG, PSD or DDS straight on that material without repacking a `.ytd`.
- Script & stream/ browser, batch icons, contact sheets & turntable video | Select a FiveM script (or drop its folder) to auto-detect `stream/` and list every model inside, step with `[` and `]`, see triangle/size deltas after live reloads, and export single icons, 4-angle or pack contact sheets, batch `<name>.png` inventory icons, or 30 fps 360° turntable videos.
- Animation Critique QA, Upper-Body Mask & Photo Mode `.ycd` | Inspect loop-seam jumps, velocity pops, root drift and foot dips on `.ycd` and game clips with one-click Markdown QA copy. EUP Studio adds Upper-Body Mask (`Upper + Idle` / `Upper + Walk`) and 8-frame keyframe filmstrip PNG export, and Photo Mode now opens local `.ycd` files on staged peds.
- Photo Mode upgrades & Studio looks | Batch-render all Saved Views as PNGs (**Shoot all**), record smooth 30 fps **Dolly clips** between saved views, drag-and-drop models onto the set, and switch lighting in one click with **Studio looks** in both Photo Mode and Prop Studio.

## Improved
- Faster model & "Model's own textures" loading | Rewrote the BC5, BC4, BC7, DXT1/3/5 and 32-bit DDS decoders with zero-allocation hot loops, enabled zero-copy transfers across up to 8 DDS worker threads, stopped triggering shader recompiles on every arriving native texture, reused uploaded GPU textures in a per-renderer cache so toggling Model's own textures off/on is near-instant, used lighter standard shaders for non-physical meshes, and sped up the CodeWalker bridge with parallel `.ytd` extraction and zero-copy `.clmesh` writes.
- Faster Showroom & smoother window/pane resizing | Showroom floor reflections now early-out on void and far pixels, use precomputed spiral blur offsets, cap reflection resolution at 1024 px on high-DPI monitors, cache studio reflection environments per light angle, and sync mirror materials without per-frame key scans; Multi-Model Showroom now caches shadow maps while orbiting; and resizing windows or dragging panes skips offscreen AO/Bloom/Reflector GPU reallocations until the drag settles.
- Smoother animations & camera motion | Pose switches and Upper-Body Mask toggles in EUP Studio and Photo Mode cross-fade smoothly, camera presets/zoom/reset glide smoothly across every 3D viewport (Vehicle, Multi, Prop, Photo and EUP — yielding instantly when you orbit and respecting Reduced Motion), and vehicle door/bonnet and ped animation loops run without per-frame matrix allocations.

## Fixed
- Panels jumping or clipping when toggled at non-100% UI scale | Opening or closing the left dock or right inspector with UI Scaling above or below 100% used to stretch the workspace row downward, shift the 3D scene and camera bar, and clip controls during the slide. Pane slides now stay locked to the viewport height in CSS layout pixels, and zoom-scaled placement/drag math is also fixed in the colour picker, Siren Editor menus and sweeps, preview height resizer, Template Generator sheet, Variant Builder pan/resizers, Sound Studio scopes, and 2D Livery Canvas.
- Prop Studio, Photo Mode & EUP Studio stability | Attached ped props now detach cleanly on close or gender switch, live reload pauses while exporting media, `.ytyp.xml` parsing handles nested `<extensions>` blocks, script audits ignore commented-out Lua entries, Photo Mode dolly videos use the same framed FOV as still shots and can be cancelled mid-recording, Photo Mode objects can be duplicated (`Ctrl+D`) or undone right after removal, and Upper-Body Mask clips validate skeleton compatibility and grounded walk speed.
- Multi-tab live reload, Settings & file-handling edge cases | Background tabs no longer overwrite the active tab's file watcher, custom vehicle paint stays protected when changing default body colour in Settings, unloading a Variant Builder PSD no longer wipes saved variant visibility, high-res variant export canvases release memory immediately, global shortcuts wait while modal dialogs are open, and Rust resource/stream checks handle UTF-8 filenames, case-only renames, symlinks, and multi-path watcher events cleanly.

---

version: 6.2.6
date: 2026-11-13
> A new app icon: the Cortex cube, carved and glossy, on a paper tile.

## Improved
- New app icon | Studio's icon on the taskbar, Start menu, installer, uninstaller, window and files it opens is now the Cortex cube, carved and glossy, on a paper tile. A simpler version stays readable at small sizes on light and dark taskbars. The logo inside the app and on generated templates is unchanged.

---

version: 6.2.5
date: 2026-11-10
> Sirens and lights: dim vertex paint on emissives now reads as dim in the preview.

## Fixed
- Dim vertex paint reads as dim | A light painted with a darker red vertex colour barely changed in the preview, so a dim steady layer under a brighter flash looked constant. Painted lights now stay lit as they do in game, and the glow and white-hot core above that lit level scale with the paint, so darker paint draws a smaller glow and a less white-hot lamp. Mid paint reads dimmer than before, closer to the game's own step between layers.

---

version: 6.2.4
date: 2026-11-10
> Sirens: unsynced lights strobe through a lit block in the preview, and sirens saved to carcols.meta are numbered.

## New
- Numbered sirens in carcols.meta | Every siren Studio writes now has a "Siren 12" comment above it, matching its column in the grid. Saving a change into an existing carcols.meta also labels that setting's sirens that have no comment yet. A siren with its own comment keeps it, and a save that changes nothing leaves the file untouched.

## Fixed
- Unsynced lights strobe inside a lit block | A flash with Sync to bpm off now keeps its own time through a run of lit steps: on for one step ÷ speed percentage, off for as long, until the run ends. The preview used to restart the flash on every lit step, so a block of lit steps just above 100% drew as an almost solid light where the game strobes.

---

version: 6.2.3
date: 2026-11-10
> Vertex paint dims emissives as in game, the Sirens panel and grid use the space they have, and previews, pane drags and the sequencer run smoother.

## Fixed
- Vertex paint on emissives | Emissive vehicle materials now glow by the red channel of their vertex paint, as in game: white is full strength, grey is dimmed, black is off. Painted-off housings and dimmed LEDs used to light up at full brightness. Models reload once after the update to pick up their vertex colours.
- Sirens panel fills a wide column | A wide preview and panel column no longer leaves the siren options in a narrow strip. The Siren panel splits into two columns past about 660px and three past about 1000px, and the Setting, Scene, Vehicle and Mods views reflow the same way.
- Sirens grid uses its space | The pattern grid shows one empty column for the next siren instead of every unused slot up to 32, columns widen to fill the pane, and rows stop growing on very tall windows.
- Playhead lines up at any UI scale | With UI Scaling above or below 100%, the highlighted step drifted off its row and ran past the grid. It now covers its step exactly.
- Lens glow choice no longer clips | In a narrow inspector, Texture, Siren and Custom move under the Colour label instead of being cut off.
- Smoother pane drags | Resizing the Sirens preview, and the dock and inspector edges in the other workspaces, applies the new size once per frame instead of rebuilding the workspace on every pointer move.
- Sequencer keeps up | The Sirens playhead and lamp previews only touch the page when a step or lamp changes, and the step columns size themselves in one pass while the preview column is dragged.
- 3D preview draws faster | Preview frames no longer re-prepare every vehicle material for the floor reflection and lamp glow, and shadows are redrawn only when something that casts them changes. A flashing lightbar on a detailed vehicle takes about a quarter less time per frame.
- Sound Studio rests in a background tab | Leaving a Sound Studio tab with the engine running no longer keeps its simulation updating every frame. It picks up where it was when you switch back.
- Fly camera keeps its view | Looking around with the right mouse button or flying with W A S D now counts as moving the camera yourself, so resizing the preview straight after no longer snaps it back to the preset angle.

---

version: 6.2.2
date: 2026-11-10
> Sirens: refresh reloads the vehicle model too, and resizing the preview no longer creeps the camera closer.

## Improved
- Refresh reloads the model | The refresh button in the Sirens rail now reloads the model from disk as well as its meta files, so a re-exported .yft shows up without reopening the vehicle. Your camera stays where it was.

## Fixed
- Preview zoom stays put | Shrinking the preview and widening it again left the camera a little closer each time, until the model filled the view. It now comes back to the zoom you set, in every 3D preview, Multi included.

---

version: 6.2.1
date: 2026-11-09
> Sirens: Ctrl+S saves straight back to carcols.meta, and saving no longer wipes patterns stored as negative numbers.

## New
- Ctrl+S saves to carcols.meta | Ctrl+S, or Save in the rail, writes your siren changes back into the carcols.meta the setting came from or was last saved to, with no file dialog. It works while you type in a field too. The first save into a file keeps a .bak of it, and if the setting changed in the file since you opened it, Studio asks before overwriting. A setting without a file still asks where to write, and Save as (Ctrl+Shift+S, under More) always asks.

## Fixed
- Saving keeps every pattern | carcols.meta files written by CodeWalker or OpenIV store some patterns as negative numbers, like -1 for every step on. Studio read those as invalid and saved them back as 0, wiping those flash, rotation and head or tail light patterns. They now load as their real pattern, and saving other changes leaves them exactly as written.

---

version: 6.2.0
date: 2026-11-09
> Sirens: speed is a percentage of the bpm, column tops clear and recolour with a drag, and the preview keeps your camera when it resizes.

## New
- Clear columns from the top | Right-click the top of a siren column to clear its whole pattern, and keep the button down while you drag across other columns to clear those too. One drag is one undo step, and colours, mutes and the selection stay.
- Colour a siren from its lamp | Click the lamp over a column to give that siren the colour picked in the rail, or drag across lamps to colour several at once.

## Improved
- Speed as a percentage of the bpm | A siren's Speed is now a percentage of the setting's bpm, as in the modding-forum SirenSetting speed calculator, so it can no longer run out of step with the pattern. 100% syncs to the bpm, Strobe and Rotator set the usual speeds, and Speed value shows the number written to the file. Changing the bpm keeps each siren's percentage.
- Un-synced sirens stay on the grid | The preview no longer runs an un-synced siren's pattern at its own tempo. The pattern steps at the bpm, and the speed sets how long each flash stays lit.
- Halogen rotator preset | The preset now turns at the slowest rotator speed for the setting's bpm instead of a fixed 3.

## Fixed
- Preview keeps your camera | Expanding the preview, dragging a pane or resizing the window no longer snaps the camera back to its preset angle after you orbit, pan or zoom. The model scales with the pane instead. Multi gets the same fix.

---

version: 6.1.1
date: 2026-11-09
> Sirens: a new setting lights the lenses on models with small light emitters, the head and tail light lanes can be hidden, and the preview drags much wider.

## Improved
- Head and tail light lanes | The four LH, RH, LT and RT lanes at the end of the siren grid show only when the setting flashes one of those lamps, or when you turn on Grid lanes under Head and tail lights in the Setting panel. Hidden patterns still play and save.
- Bigger siren preview | The preview and panel column drags up to 1400 px wide, as far as the window allows. It stopped at 560 px before.

## Fixed
- Dark lenses on a new siren setting | New siren setting started every siren at a scale factor of 2, which left the lenses dark on models that store their light emitters at a tenth of their size, as many packs do. A new setting on such a model now starts at 10, and Checks adds a note when a siren grows too little to show its lens.
- Presets keep each siren's scale | Restyling sirens with a preset, or putting a pattern on a vehicle with Use my pattern, no longer resets every siren to a scale factor of 2.

---

version: 6.1.0
date: 2026-11-08
> Sign in to Cortex Studio on gsdmods.com with Discord.

## Improved
- Sign in on gsdmods.com | Sign in with Discord in Settings > Cortex account opens gsdmods.com, where you log in with Discord and approve. The page shows your PC's name, the code from Settings and the account it signs in as, and you type the code when Studio is on a different network. A GSD account without Discord can link it on the same page.
- Keeps waiting for you | Studio keeps waiting while you sign in, even with Settings closed, and comes back to the front once you approve. Sign-in no longer waits for Juno to open.

---

version: 6.0.0
date: 2026-11-05
> Make a whole store listing for a vehicle in one run, check a vehicle or a pack before you sell it, and put your own images, text and stripes straight onto a model.

## New
- Listing Shoot | The new Listing tab in Vehicle makes the media for a Tebex or Cfx Marketplace listing in one run: hero stills in 16:9, 1:1 and 4:5, a livery lineup, a paint sheet, a turntable video and a night lights clip, plus mod kit shots when the vehicle has a kit. Each run gets its own folder with a report of what was made and what wasn't, and your livery, paint and parts come back when it ends. Desktop app only.
- Pack Doctor in Listing Shoot | Listing Shoot runs Pack Doctor for the vehicle and puts its findings in the report and the Listing panel.
- Pack Doctor | Check a vehicle or a folder of vehicles before you upload or sell it. Health in the Meta tab checks a vehicle's textures and streamed memory, and Doctor beside Pack and Vehicle checks every resource in a folder: textures, liveries, spawn names, light and siren ids, mod kits, manifest entries and streamed memory the way FiveM counts it. It reads your files and never changes them, and you can copy or save the report. Desktop app only.
- Livery Canvas | Place your own images, text, stripes, bands and chevrons on a vehicle by clicking the model or the flat livery sheet, in the new Canvas section of the Liveries tab. Copy an item to the other side, fill a part with Battenburg or Check, save decal sets, export a PNG or layered PSD, or replace one of the vehicle's liveries after a backup.

## Improved
- Colour picker | Every custom colour opens a themed picker with a colour plane, hue, hex field, an eyedropper where available and your last ten colours, instead of the Windows colour dialog.
- Faster livery reload | A saved livery shows on the model faster.
- Faster start | The project you had open last starts loading behind the start-up screen, and game textures arrive in about half the time.
- Sirens without a pattern | The Sirens tab keeps its preview and inspector with no pattern open, offers New pattern and Import, and plays a new pattern on a lightbar until you put it on a vehicle.
- Showroom tone | Settings > Appearance > 3D stage keeps the showroom floor and backdrop dark, light or following the colour scheme in Vehicle, Multi, EUP and Prop Studio.
- Plain error messages | Missing, locked, read-only and full-disk errors read as plain sentences, with the full error in the tooltip.
- Small windows | Panels give way when the window is narrow, so the viewer keeps its room, and the New tab menu stays inside the window.
- Tidier tools | Sound Studio keeps the pack and install steps on screen, EUP Studio asks for Male, Female or Custom, Variant Builder says why Export is unavailable, and Send feedback grows as you type.
- Polish | Quieter disabled buttons, an icon on every empty stage, visible scrollbars in dark mode, start dates on untitled projects in Home and a clearer Cortex account page.

## Fixed
- Fly-look cursor | Holding the right mouse button to look around in Vehicle and Multi shows a crosshair again.
- No more freezes on busy panels | Switching to a panel with many controls, like the Meta tab with Health open, no longer leaves Studio unresponsive.

---

version: 5.8.0
date: 2026-11-02
> Sound Studio is a new workspace for engine sounds and sirens: rev engine mods on a dyno, run siren tones through an LVC-style controller, and install either to your FiveM server.

## New
- Sound Studio | A new workspace (Alt + 2) with Engines and Sirens modes that share one library. Import gta5-mods downloads as they are (.zip, .rar, .7z, .oiv, dlc.rpf or a folder), several at once or by dropping them. Studio unpacks them into its own cache and never changes your files. Desktop app only.
- Engine dyno | Rev an add-on engine sound built from the pack's own recordings: throttle, brake, gears with an automatic mode, the rev limiter, a two-step launch, pops and crackle, start-up and shut-down, an A/B comparison at matched loudness, and recording to WAV.
- Siren controller | Run RESIDENT.rpf siren packs, Siren Mastery WAV packs, FiveM siren resources or your own audio like LVC, with a live pitch trace, horn, manual wind-up, a rumbler, a drive-by with real Doppler, an intersection run and three listening spots.
- LVC siren builder | Put up to 24 tones in a pack, name, trim, loop and level them, and Install to the server builds a FiveM siren resource with its own sound bank, an optional test command, and the SIRENS.lua lines for Luxart Vehicle Control.
- Install anywhere | Install to the server writes one FiveM resource per pack, checks for clashes and shows the ensure lines. Build for single player writes a dlc.rpf or RESIDENT.rpf pack with an .oiv for OpenIV. With Cortex Forge installed, Assign to a vehicle in Forge opens the vehicle with the sound's name ready.

---

version: 5.7.0
date: 2026-10-29
> Cortex Studio now sends anonymous usage counts, with a notice before the first one and an off switch in Settings > Privacy.

## New
- Anonymous usage stats | Studio sends a count when it opens and when you save liveries, templates, EUP packs, photos or siren setups. Each count carries a random ID made on this PC and the app version, never your files or your Cortex account. Nothing is sent until you answer the notice, and Settings > Privacy turns it off.

---

version: 5.6.0
date: 2026-10-28
> Settings now opens over your work, the top bar and workspaces are tidier, the showroom runs much faster with sirens playing, and Juno can write siren patterns from a description.

## New
- Juno in Sirens | Sign in with a free Cortex account in Settings, then use Describe the lights to say where the lights sit and what they should do. Juno writes the patterns, they play on the car first, and Keep applies them as one undo step. Optional, desktop app only.
- Cortex Forge handoff | Forge can open a vehicle's siren setting straight in Sirens, and Check in Forge opens the resource in Forge to check it against your server.
- More settings | Reopen tabs on launch, Replace existing files, capture size and framing, Photo Mode size, Preview detail and Zoom toward cursor.

## Improved
- Settings over your work | Settings opens as a window over the workspace. Press / to search it, and changes save as you make them.
- Faster showroom | With sirens playing, the showroom went from 25 to 69 frames per second and the workbench from 32 to 119 on a busy test PC, with the picture unchanged.
- A quieter top bar | Tabs sit in one flat strip, long names are shortened in the middle, two tabs on the same file show their siren setting, and one small icon shows or hides each panel.
- Tidier workspaces | Every workspace has the same row of view buttons and the same empty card, and Workbench and Showroom are one switch.
- Faster launch | Cortex Studio is ready about a second sooner, and the window no longer flashes white.

## Fixed
- Sirens with the inspector hidden | Hiding the inspector no longer pauses the pattern.

---

version: 5.5.0
date: 2026-10-25
> Sirens now lays out like Siren Tool, with dual-colour heads and patterns you can build without a vehicle, and a new overlay shows a model's collision bounds.

## New
- Siren Tool layout | The Sirens sequencer is a column per light head with a lamp over each, beside a rail with the colours, play controls, Install and Save. Columns fit the window, and the preview column closes to give the grid the whole width.
- Dual-colour heads | Two sirens can share one column, so a head that flashes red and then blue is edited as one. In game the head needs a bone for each colour.
- Colours take turns | A new Pattern menu section flashes every siren of one colour together, then the next colour, steady or as a double, triple or quad flash.
- Patterns without a vehicle | New pattern builds a flash pattern with no vehicle open. Save it or copy the XML, and Use my pattern puts it on a vehicle later.
- Collisions | The hexagon button draws a model's collision bounds coloured by material, with a panel that counts triangles, shapes and materials.
- Mesh stats in more places | The triangle button shows triangles, vertices, meshes and size in Prop Studio and EUP Studio too.

## Fixed
- Saving over another setting | Save to file asks before replacing a setting with the same id in a carcols.meta it didn't come from.
- Resize flicker | Dragging a panel edge in EUP Studio, Prop Studio or Photo Mode no longer blanks the preview.

---

version: 5.4.0
date: 2026-10-21
> Build addon packs in EUP Studio's new Pack tab, set each item's sounds, game flags, hat hair and heel height, and build the creature metadata the game reads for hats and heels.

## New
- Pack tab | Building an addon pack now happens in EUP Studio's Pack tab, and Build an addon pack on the Model step opens it. Items are listed by slot with their new numbers: click one to wear it, move it to renumber the slot, or leave it out.
- Clothing properties | Set an item's sounds, prop transparency, game flags, hat hair flattening, hair squash and heel height, for one item or several at once. The ped shows how far a hat flattens its hair as you drag.
- Creature metadata | Built packs include creature metadata for hats that flatten hair and shoes with heels, made from the new pack's own items.

---

version: 5.3.5
date: 2026-10-19
> Write your own textures into EUP clothing, and build addon packs from folders of clothing, merging packs that share a model.

## New
- Clothing textures | EUP mode's new Textures tab lists a clothing item's textures a to z. Drop images on it to add textures or replace one; the write puts them in the item's .ytd files and counts new ones in its pack's .ymt, after a .bak.
- Build an addon pack | Build an addon pack on the Model step turns folders of freemode clothing into one new FiveM resource, numbered and ready to ensure. Merge identical models joins packs that recolour the same item. Escrowed resources are never copied.

---

version: 5.3.0
date: 2026-10-16
> Open a folder of vehicles to see a whole pack as snapshots and go through it car by car, and remove liveries a vehicle came with.

## New
- Folder of vehicles | Open a folder of vehicles on the Model step shows a pack's vehicles as snapshots on the new Pack view. Click one to work on it in Vehicle, and step through the rest with the arrows or Alt + PageUp and Alt + PageDown. Mod kit parts kept beside a car stay out of the list.
- Remove liveries | The bin on a livery already in the vehicle marks it for removal. The next write takes it out of every .ytd that holds it, after a .bak, together with your new liveries.

---

version: 5.2.0
date: 2026-10-16
> Vehicle mode brings Livery and All together, and its new Liveries tab writes a whole set of liveries into a vehicle at once.

## New
- Vehicle mode | One workspace for a vehicle replaces Livery and All: Paint, Liveries, Mods, Scene and Meta tabs, Kit shoot, saved builds and the model's own textures. Apply to keeps the livery on the paint or puts it on all meshes or one material or mesh. Your Livery and All projects and saved vehicles open in it, and Alt + 1 opens a new one.
- Write liveries in bulk | The Liveries tab lists the vehicle's liveries as the game numbers them. Add or drop your images, check the plan in Write N liveries…, and they go into the vehicle's own .ytd files after a .bak, at the size its liveries use. Restart the resource in game to load them.

## Improved
- Livery switcher in Liveries | The in-game livery switcher moved from Mods to the top of the Liveries tab.
- Clearer texture write errors | When a texture dictionary changed after Cortex read it, Write to textures… says the texture can no longer be replaced or added.
- Source code is public | Cortex Studio's source is published under the Cortex Studio Source-Available License 1.0: use it for anything, including commercial work, but don't redistribute, resell or rebrand it.

## Fixed
- Desktop security update | Tauri 2.12 fixes an origin check that could let a remote page call commands meant only for the app's own pages.

---

version: 5.1.1
date: 2026-10-15
> Write to textures now copies lens textures only from the vehicle's own resource.

## Improved
- Lens writes stay in the vehicle's resource | Write to textures… copies a lens texture only from a pack .ytd in the vehicle's own resource, never from the game's files or another resource. The dialog lists the sirens that use such a texture, and Texture colour leaves them as they are.

---

version: 5.1.0
date: 2026-10-15
> ELS vehicles preview and edit their lights in Sirens, Livery and All, and siren lens colours can be written into the vehicle's textures so they show in game.

## New
- ELS vehicles in Sirens | Switch step 2 to ELS to preview and edit a vehicle's VCF (ELS V8, ELS-FiveM, ELS-Plus or MISS-ELS): lights, stage patterns, misc, cruise and statics. Save changes only what you edited, after a .bak, or start a new VCF.
- ELS in Livery and All | The Meta tab's Lights section switches an ELS vehicle between carcols sirens and its VCF and runs its stages, cruise, takedowns and scene lights on the model.
- ELS live reload | The open VCF reloads when it changes on disk. Unsaved edits are never replaced; Load brings the new file in when you choose.
- What changed, before you save | With unsaved edits, the Status row of the siren setting and ELS steps lists what changed against the file.
- Write lens colours to textures | Write to textures… recolours the lit parts of the lens textures in the vehicle's own .ytd files, after a .bak, so the colours show in game. Sirens that share a lens part get one colour, picked right in the dialog.
- Lens glow preview | The Siren tab previews the selected sirens' lenses in the siren's colour or any colour.
- Open the _hi model | Opening a vehicle .yft that isn't the _hi model offers to open the _hi one beside it.

## Improved
- Tidier dock | Texture state, checks, status and ELS details are one aligned row each; lists open from their row.
- Model step actions | Replace and Unload sit on the file card, and Saved vehicle is a row under the model.
- Capture folds away | The Capture footer starts collapsed and remembers whether you opened it.
- File warnings match the studio | The standard model, unsupported image and PSD warnings use the studio's dialog style.
- Siren ids above 255 | The checks note that singleplayer needs SirenSetting Limit Adjuster for them.

## Fixed
- Presets restyle the selected sirens | A preset now restyles the selected sirens in place and keeps their aim, instead of adding sirens past the model's bones.
- Importing a resource's own siren setting | It opens that setting for editing, so Install to resource updates it instead of adding a copy.

---

version: 5.0.4
date: 2026-10-14
> Rear and side siren lights show on more vehicles, as they do in game, plus a solid wireframe view with mesh stats.

## New
- Solid wireframe with mesh stats | A button on the view deck draws every triangle edge over the shaded model and shows its triangles, vertices, meshes, shaders, textures and size. Works in Livery, All, EUP, Sirens and Multi.

## Fixed
- Rear and side siren lights | Vehicles that build their rear and side heads facing forward and aim them with the carcols delta now light the way they do in game, instead of staying dark inside the body.
- Indicators while sirens are paused | Hazards and indicators keep blinking after siren playback is paused or scrubbed.

---

version: 5.0.3
date: 2026-10-14
> Fixes EUP's Surface sliders, which did nothing on clothing, and gives EUP a showroom, upright clothing, the item's own textures and rotate buttons that stay on the bottom bar.

## New
- Showroom in EUP | EUP tabs have the Workbench / Showroom switch. The showroom stands the clothing under a spotlight in a dark studio, starting from the EUP scene in Settings > Studio.
- EUP textures load with the model | Picking a clothing model also loads the texture dictionary beside it (its _diff_ .ytd). A texture you choose yourself is never replaced; turn it off with Load EUP Textures in Settings > Viewer.
- Undo model turns | A reset button beside X, Y and Z stands the model back the way it loaded.

## Improved
- Rotate buttons stay on the bottom bar | X, Y and Z stay on the bottom bar when Panel Camera Controls moves the camera presets. A turn stands the model back on the floor and is saved with the workspace.

## Fixed
- EUP Surface sliders | Gloss, Roughness, Clearcoat and the Surface type now change clothing. The vehicle paint finish was applied over them, so none of them did anything. Light response also brightens past 1x.
- Upright clothing | EUP clothing stands upright and faces the Front shot instead of lying on its back.

---

version: 5.0.2
date: 2026-10-14
> Put any ped and props on set in EUP Studio, switch a vehicle's in-game liveries, save vehicles to Home, fit mod kits while you program sirens, and see lamps, lenses and glass the way they look in game.

## New
- Custom characters | EUP Studio's Character step puts any ped from your game files, or your own ped, on the stage, with its variations, props and animations.
- Props on set | The Scene tab stands up to 24 props around your characters; move them with the gizmo and they appear in every shot.
- Animation timeline | The Pose step has a frame scrubber, playback from 0.25x to 2x and a loop switch.
- In-game liveries | The Mods tab in All and Sirens has a Livery picker that steps through the vehicle's own liveries: the sign textures in its texture dictionary and the livery mods in its mod kit.
- Saved vehicles | Save vehicle under the model in Livery, All and Sirens keeps its mod kit parts, paint, extras, plate and livery. Open it again from Home while the model is on your PC; Locate finds a model that moved.
- Mod kits in Sirens | The Sirens inspector has a Mods tab, so you can fit lightbars, push bars and antennas while you program the lights.
- Undo everywhere it counts | Variant Builder and Template Generator markers undo and redo with Ctrl+Z and Ctrl+Shift+Z.
- Tabs come back | Project tabs open when you closed Cortex Studio reopen in the same order at the next start.

## Improved
- Siren callouts | Siren markers are numbered callouts in the siren's colour that stay on their lights while you orbit.
- Faster loads | Game textures finish about a third sooner, and the first mod kit part no longer waits on GTA V's shared textures.
- No clashing shortcuts | Settings warns when keys already belong to another action and offers to swap them; Alt + P saves the view you see.
- Extras and plates are saved | Extras you switch by hand and plate edits come back when you reopen the workspace or restart the app.

## Fixed
- Solid lamps | Tail light lenses and lamp housings draw in the model's material order and opacity, as in game, so you no longer see into the car through them.
- Lit lenses | Headlights, tail lights, running lights and in-lamp flashers fill their lens in the colour their texture gives them, and lamps hidden behind a mod kit blocker stay hidden.
- Safer files | Interrupted parses no longer leave broken caches, edited models and texture dictionaries show without a restart, and exports ask before replacing files.
- Paint.NET files | .pdn textures flatten with Paint.NET's own blend modes and hidden layers.

---

version: 5.0.1
date: 2026-10-10
> Mod kit parts open with the doors and boot they're fitted to, plates take your own artwork, and mod kit picks come back with the workspace.

## New
- Custom plate images | Import your own plate design (PNG, JPG, WebP or DDS) in the Plate section; the style's text is drawn over it, or clear the text for an image-only plate.

## Fixed
- Mod parts follow doors | Parts fitted to a door, the bonnet or the boot, such as door badges and boot antennas, move with it when it opens, and clicking one opens its door.
- Photo Mode mod parts | Parts fitted to bones other than the chassis no longer sit away from the body.
- Mod kits are saved | Parts picked in the Mods tab come back when you reopen the workspace or restart the app.

---

version: 5.0.0
date: 2026-10-09
> Studio 5 rebuilds every workspace in a new paper-and-ink look and adds Sirens, Photo Mode, Prop Studio and EUP Studio. Vehicles now open their doors, run their lights and wear their mod kits in the viewer.

## New
- Sirens | Edit a vehicle's carcols.meta siren setting on a 32-step sequencer while the pattern runs on the textured model (Alt + 9).
- Siren tools | Traffic advisor arrows and chases, six one-click lens colours, eight-way facings, presets, solo, mute and full undo.
- Install to resource | One click writes the setting into the resource's carcols.meta and links it in carvariations.meta, with a `.bak` of each file.
- Import siren settings | Read a setting from any carcols.meta into the editor and keep editing.
- ULC builder | Write the vehicle's `ulc.lua` entry with buttons, park, steady burn, brake, reverse and horn extras, with a live preview.
- Rename vehicle | Change a spawn name across the resource's meta files, scripts and `.yft`/`.ytd` files, with a preview and backups.
- Equipment | Every extra on the model with what it carries and a switch for each.
- Vehicle lights | Sirens, headlights, indicators, brakes and reverse light up the model, the ground and the body panels, with Glow, Spill, Fog and Night.
- Smart extras | Vehicles spawn with no extras on, then follow the resource's ULC config or their siren lights.
- Mod kits | Preview any part of the vehicle's carcols.meta mod kit in All, with saved builds.
- Part swap animation | Switching a mod part or an extra drops the old part away and bolts the new one on.
- Kit Shoot | Photograph a whole mod kit, part by part or build by build, with sheets, videos and a checked report.
- Doors and roofs | Open doors, bonnet and boot by clicking or Alt-dragging, and play convertible roof clips.
- Wheels, steering and plates | Textured wheels with their own paint slot, steering within the handling lock, and the game's 13 plate styles.
- Meta simulation | The Meta tab shows liveries, colour presets, extras and ids, with checks for common conflicts.
- Photo Mode | Stage up to 16 game vehicles, peds, props or your own models, light each one, and save PNGs up to 4K.
- Prop Studio | Inspect `.ydr`, `.ydd` and `.yft` props with their textures, glow and lights, and export transparent PNGs.
- EUP Studio | Dress two freemode peds with your clothing pack, pose them with game animations and held props, and export shots and videos.
- Import characters | Dress the ped as a saved vMenu character, a transfer code, or a Menyoo or Spooner outfit.
- Template overlays | Add a vehicle overlay layer and the Cortex Studio mark to generated templates.
- Studio defaults | Settings > Studio sets the stage, lights, floor, plate and wheel angle new work starts with.
- Ambient occlusion | Optional soft shading in creases and panel gaps, shown in captures.
- Showroom floors | Marble, Checker, Epoxy, Asphalt, Wood and Tread plate.
- Resizable panels | Drag any dock or inspector edge to resize it; each workspace remembers its widths.
- Select projects | Tick several projects on Home, or Select all that the filter shows, and delete them with one confirmation.
- Rotate in Multi | A rotate ring turns the selected vehicle in place, and each vehicle keeps its facing.

## Improved
- Studio 5 look | A new Cortex theme, condensed display type, keycaps, a new app icon and quieter tabs.
- Home | Workspaces grouped by job, and the selected project shown with its files in pipeline order.
- Workspaces | Livery, All, Multi, EUP, Variant Builder and Template Generator share one pipeline, viewfinder and inspector layout.
- Showroom | A dark studio stage with an aimable spotlight, reflections and contact shadows; captures use it.
- Paint | GTA's six paint slots with the game's palette and finishes, or any hex colour.
- Multi | A lineup of up to six vehicles, each with its own model, livery and paint.
- Variant Builder | Export reports what was written and stops before variants overwrite each other.
- Template markers | Draw marker boxes by hand; the preview zooms to 800% and pans freely.
- Menus | Right-click menus and dropdowns with readable rows and keycap shortcuts.
- First-run setup | Pick where to start and how Studio looks, applied as you choose.
- Settings | A new layout and options for project order, reduced motion, keycaps, updates and bug reports.
- Watermarks | Text, logo or both, with presets, finishes and any anchor, scaled to the capture.
- What's New and feedback | A searchable release timeline, and a feedback dialog that shows exactly what is sent.
- Game textures | A model's own GTA textures in All are no longer experimental.
- Performance | Opening a `.yft` no longer freezes the window, and idle tabs and the showroom do less work.

## Fixed
- Template PSDs | Generated PSDs no longer show solid black in apps that read the flattened image.
- Template auto-save | Edited PSDs are never overwritten, and partial saves say which files were written.
- Paint after saving settings | Saving a setting no longer resets the vehicle's paint.
- Game textures | Tyres and trim no longer turn blue or purple, and more texture formats load.
- Home projects | Projects reorder when you switch tabs and no longer drop off past the twelfth.
- File checks | Existing preview folders and workspace files are no longer reported missing.
- Drop errors | Livery says why a dropped file couldn't be loaded.
- Resource access | Metadata scans work for models on other drives.
- Capture | Framing and angle captures no longer move the viewfinder camera.
- Livery orientation | Liveries and templates no longer land upside down on vehicles loaded through the CodeWalker bridge.
- Ground grid | The viewer's Ground grid toggle works again.
- EUP wrist props | Watches and bracelets sit on the wrist instead of the back of the hand.
- Showroom floor | Reflections of lit sirens and lamps no longer shimmer as the vehicle turns.

---

# PRISM
version: 4.1.0
date: 2026-08-12
> PRISM cleans up the whole Studio and makes templates, previews, updates, and feedback easier to use.

## New
- Theme presets | 12 color presets with separate System, Light, and Dark choices.
- EUP templates | Template Generator supports `.ydd` files and exports each drawable separately when needed.
- Native materials (experimental) | Load materials from game textures while manual textures stay the final choice.
- Feature requests | Feedback now takes feature requests as well as bug reports.

## Improved
- Template Generator | Rebuilt workspace with Model, Template, and Split views, better marker tools, zoom controls, model rotation, and a free camera.
- Studio layout | Cleaner Home, first-time setup, Settings, viewer sidebars, tabs, and toolbar.
- Lighting | Smaller lighting controls you can adjust by dragging, with presets, the keyboard, or sliders.
- Template formats | YFT and YDD files keep their real format, so UVs, materials, and mesh selection work correctly.
- Updates | Updates download in the toolbar and install when you restart the app.
- What's New | Release notes rebuilt with simple filters and better keyboard support.
- Right-click and tooltips | A global right-click menu and Studio tooltips that follow the current theme.

## Fixed
- Interface fixes | Theme colors, active tab seams, interface scaling, high-DPI framing, and context menu positioning.
- Preview export | Open Folder works reliably and shows an error when it fails.

---

# ROAN
version: 4.0.0
date: 2026-07-02
> Named after the Roan Mountains and Roan Highlands on the Tennessee and North Carolina border.

## New
- Vehicle slot colors | Paint primary, secondary, accent, and glass materials separately in Livery and All Textures.
- CLMESH model cache | A binary mesh format between the CodeWalker bridge and the viewer: smaller payloads, faster loads, and UV2 to UV4 channels.
- Skeleton parsing | The YFT parser reads skeleton and bone data for models that rely on bone transforms.
- Light dome | Drag one control to set light direction (0 to 360°) and elevation (0 to 90°) together.
- Preview watermarks | Stamp text on preview captures with your own font, size, color, opacity, position, and rotation.
- Context menus | Right-click menus across the interface in Cortex Studio styling.
- TIFF textures | TIFF textures decode natively.
- AVIF textures | AVIF is now a supported texture format.
- Console log for bug reports | Console output can be included in a bug report.
- Save failure notice | A toast tells you when workspace storage is full instead of failing silently.

## Improved
- YFT loading | Models load through a `.clmesh` cache and `manifest.json` instead of JSON mesh output.
- Opening files | `file://` paths are fully decoded, and pending file opens are handled more reliably.
- CodeWalker bridge discovery | One search covers publish output paths, with a build-from-source fallback when needed.
- PDN decoding | Paint.NET files decode in a background worker with a native fallback.
- Texture loading | A new DDS decoder handles DXT1, DXT3, DXT5, BC4, BC5, BC7, and common uncompressed formats; DDS, PSD, PDN, and AI files are recognized by their contents.
- Multi-angle capture | Pick camera angles (Front, Back, Side, 3/4, Top), set the zoom, and follow progress while capturing previews.
- Camera framing | Better auto-framing, and the camera keeps its state across model swaps and preset changes.

## Fixed
- YTD staging errors | Failed YTD staging during conversion now reports an error instead of being ignored.
- Open-file recovery | Pending file opens recover from a poisoned lock instead of crashing.
- Camera presets | Choosing 3/4 view and then moving the camera no longer tilts the world.

---

version: 3.8.1
date: 2026-04-06

## Fixed
- Camera bug fixes

---

version: 3.8.0
date: 2026-03-31
> Model shadows, a warning for a missing set file, and manual marker selection in Template Generator.

## New
- Model shadows | Shadows on models for better depth perception.
- Missing set file warning | A warning when no set file is configured for capturing previews.
- Manual marker selection | In Marker Edit Mode, pick markers with Alt, Ctrl, or Shift and click; selections stay staged until you confirm.

## Improved
- PDN support | Better Paint.NET file handling and compatibility.
- Template markers | Generated PSDs paint only the markers you selected, and the Regenerate Behavior setting is gone.

## Fixed
- Interface fixes | Various UI improvements and polish.
- Camera presets | Choosing 3/4 view and then moving the camera no longer tilts the world.

---

version: 3.7.0
date: 2026-03-08
> Template Generator arrives in beta, along with the Cortex Software palette and branded light and dark themes.

## New
- Template Generator (beta) | Generate layered `.psd` templates from `.yft` models with a live preview and saved workspaces.
- Template exports | Save templates as `.psd`, `.png`, or both, remember output folders, and open them from Cortex.
- Template diagnostics | Download the template map JSON, check world-space normal and wireframe diagnostics, and report failed generations.
- Cage wireframe | An optional cage-style mesh overlay for inspecting models.
- Recents | Pinned projects, search, sorting, better grouping, and Template Generator as a launch target.

## Improved
- Cortex Software palette | The desktop UI follows the website's brand colors and typography.
- Light and dark themes | Branded light mode by default, dark mode colors, and a dark mode toggle in Settings.
- Branding | Updated title bar, release notes, select menus, app icon, and logo.
- Viewer controls | Reorganized viewer panels, refreshed light and material controls, and Exterior Only is back.
- Background template builds | Template generation can run in a background worker so the UI stays responsive.
- Template extraction | Faster mesh extraction, UV shell mapping, color generation, and previews on complex models.
- Livery application | Smarter UV selection and wrapping avoid unneeded remaps when applying a livery.

## Fixed
- Exterior Only | Better hiding of interior, glass, wheels, and window targets.
- Model compatibility | Sturdier YFT parsing for problem files, with better index buffer detection and texture coordinate handling.
- Texture targeting | More reliable livery and material mapping, UV fallback, and alpha handling.
- Context menus | Menus stay anchored through scaling and window resizes.
- Updater and PDN safety | Clearer updater errors and stricter PDN limits so bad files don't crash the app.

---

version: 3.5.0
date: 2026-02-18
> Window textures per model slot, YDD models in multi-model mode, and full workspace restore.

## New
- Window textures per slot | Each slot in multi-model mode gets its own window texture for A/B templates.
- YDD in multi-model | Drag and drop `.ydd` files into the side-by-side comparison.
- Workspace restore | Recent projects reopen with their model paths, textures, colors, and camera positions.

## Improved
- Glossiness and body color | Sliders are much smoother because material updates skip redundant scene passes and texture reloads.
- Interface | Sharp corners instead of rounded ones, compact file labels, and more consistent layout.

---

version: 3.1.1
date: 2026-02-10

## New
- Open from Explorer | Open `.yft` and `.ydd` files from Explorer; the running app takes the file instead of opening a second window, including in multi-model mode.

## Fixed
- Window controls | Elegant window mode shows up in the window controls selector.
- 3D grid setting | The 3D Grid option shows in Settings.
- Variant Builder startup | Variant Builder no longer errors on startup.
- Multi-model live reload | Automatic livery updates register on both model slots.

---

version: 3.1.0
date: 2026-02-08
> PSD Variant Builder arrives, and Cortex Labs becomes Cortex Studio.

## New
- PSD Variant Builder | Read PSD layers and groups with their hierarchy, manage variants, preview changes in 3D instantly, and batch export every variant to PNG up to 4K.
- Recents toggle | Choose whether recent sessions show on the home screen.
- Workspace auto-save | Your session is saved and restored automatically.

## Improved
- New name | Cortex Labs is now Cortex Studio.
- Interface overhaul | A new Cyber look with dark backgrounds and cyan accents.

---

version: 3.0.0
date: 2026-02-06
> Side-by-side models, live texture reloading, and EUP clothing support.

## New
- Multi-model viewer | Compare two models side by side with separate texture controls.
- Live texture reloading | A native file watcher spots saves and reloads in milliseconds.
- Light intensity | Adjust the scene lighting.
- Glossiness | Fine-tune material roughness.
- EUP mode | Support for `.ydd` clothing and EUP models.

## Improved
- Simpler viewer | Bundled YTD assets removed and the viewer simplified.
- YFT detection | Better YFT auto-detection and material targeting.

---

version: 2.3.3
date: 2026-01

## New
- Update checker | A notification tells you when an update is available.
- YTD texture browser | Browse YTD textures with automatic mapping.

## Fixed
- DDS orientation | DDS textures no longer load upside down.

---

version: 1.0.0
date: 2025-12
> The first release.

## New
- YFT models | Load `.yft` models directly.
- DFF models | Load `.dff` models.
- Texture modes | Livery and All Textures modes.
- Camera | Camera presets and orbit controls.
- Colors | Body color and background color controls.
- Hotkeys | A hotkey system.
- AI textures | `.ai` texture support through PDF.js.
- Onboarding | A first-run onboarding flow.
