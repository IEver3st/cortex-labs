<div align="center">

<img src="./src-tauri/icons/icon.png" width="112" alt="Cortex Studio icon" />

# Cortex Studio

### Design, preview, refine, and export GTA V and FiveM liveries from one native desktop studio

Work directly with vehicle and EUP models, watch texture edits update in real time, generate layered templates, build PSD variants, and capture polished previews without breaking your creative flow.

[![Latest Release](https://img.shields.io/github/v/release/IEver3st/cortex-labs?display_name=tag&sort=semver)](https://github.com/IEver3st/cortex-labs/releases/latest)
[![Release Downloads](https://badgen.net/github/assets-dl/IEver3st/cortex-labs?label=release%20downloads)](https://github.com/IEver3st/cortex-labs/releases)
[![Stars](https://img.shields.io/github/stars/IEver3st/cortex-labs?style=flat&label=stars)](https://github.com/IEver3st/cortex-labs/stargazers)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D4?logo=windows)](https://github.com/IEver3st/cortex-labs/releases/latest)
[![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](https://tauri.app/)

[Official product page](https://gsdmods.com/cortex) · [Download Cortex Studio](https://github.com/IEver3st/cortex-labs/releases/latest) · [Read the guide](./docs/site/content/docs/index.mdx) · [Report a problem](https://github.com/IEver3st/cortex-labs/issues/new) · [View changelog](./CHANGELOG.md) · [Support on Ko-fi](https://ko-fi.com/C1C41TSVBX)

**Spend less time exporting and loading. Spend more time designing.**

</div>

## More from Cortex

[![Cortex PolCam following a car from the police helicopter camera](https://raw.githubusercontent.com/IEver3st/gsd-tebex-media/main/forum/polcam/tracking-v2.webp)](https://gsdmods.com/scripts/cortex-polcam?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs)

Cortex Studio is free. GSD Modifications also makes the Cortex scripts for FiveM servers, and the paid ones pay for the free ones.

| Police | Interface | Driving and freeroam |
| --- | --- | --- |
| [PolCam](https://gsdmods.com/scripts/cortex-polcam?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): FLIR helicopter camera with target tracking | [HUD](https://gsdmods.com/scripts/cortex-hud?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): vitals, vehicle, aircraft, weapon and radar | [Handling](https://gsdmods.com/scripts/cortex-handling?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): tune handling from the driver's seat |
| [Arges](https://gsdmods.com/scripts/cortex-arges?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): remote spotlight for patrol cars | [Chat](https://gsdmods.com/scripts/cortex-chat?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): chat replacement with roleplay actions | [Rewind](https://gsdmods.com/scripts/cortex-rewind?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): rewind a missed corner or a bad landing |
| [Radio](https://gsdmods.com/scripts/cortex-radio?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): handheld radio for pma-voice | [Spawn](https://gsdmods.com/scripts/cortex-spawn?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): pick your spawn from a live view of the city | [Emote Studio](https://gsdmods.com/scripts/cortex-emote-studio?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): preview, fit and pair emotes |
| [Flashlight](https://gsdmods.com/scripts/cortex-flashlight?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): weapon, vest and UV forensic torches | [Multicharacter](https://gsdmods.com/scripts/cortex-multicharacter?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): character selection and creation for Qbox | |
| [Binoculars](https://gsdmods.com/scripts/cortex-binoculars?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): zoom, rangefinder, night and thermal vision | [Loading Screen](https://gsdmods.com/scripts/cortex-loading-screen?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): cinematic arrival screen | |

**[Browse every Cortex script](https://gsdmods.com/scripts?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs)** · [LEO Kit](https://gsdmods.com/scripts/cortex-leo-kit?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): PolCam, Arges, Binoculars and Flashlight in one purchase · [All-Access](https://gsdmods.com/scripts/cortex-all-access?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs): every paid script for one monthly price

Also free: [Admin](https://gsdmods.com/scripts/cortex-admin?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs) · [Drone](https://gsdmods.com/scripts/cortex-drone?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs) · [Drone Races](https://gsdmods.com/scripts/cortex-drone-races?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs) · [Gunsmith](https://gsdmods.com/scripts/cortex-gunsmith?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs) · [Megaphone](https://gsdmods.com/scripts/cortex-megaphone?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs) · [Minigames](https://gsdmods.com/scripts/cortex-minigames?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs) · [Thrusters](https://gsdmods.com/scripts/cortex-thrusters?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs) · [Library](https://gsdmods.com/scripts/cortex-library?utm_source=github&utm_medium=readme&utm_campaign=cortex-labs)

## Overview

Cortex Studio is a Windows-first livery development environment for GTA V and FiveM. It combines a React workflow UI, real-time Three.js previews, native Rust file integration, and a CodeWalker bridge for supported game assets.

The core loop stays deliberately simple:

```text
Open a model → Load a texture → Edit in your preferred app → Save → See the preview update
```

Your models, textures, PSDs, PDNs, and project files remain authoritative. Cortex reads source assets and writes only to destinations you explicitly choose for captures, templates, or exports.

## Why Cortex Studio

Livery work is iterative, but repeated in-game testing turns small visual decisions into a slow cycle. Cortex Studio keeps the model, texture, materials, lighting, and camera in one responsive workspace so you can inspect changes as soon as you save them.

- **Immediate feedback** — native file watching reloads edited textures without reopening the project.
- **Format-aware previews** — work with GTA V vehicle and clothing models instead of generic stand-ins.
- **Focused workspaces** — choose the viewer or generator that matches the job in front of you.
- **Manual control** — automatic material targeting can suggest a useful starting point, while your explicit texture choices remain the final override.
- **Local workflow** — source assets and saved workspaces stay on your machine; network actions such as updates or feedback are explicit.

## Studio workspaces

| Workspace | Purpose |
| --- | --- |
| **Vehicle** | Liveries on the detected paint, or any texture on all or chosen meshes, with the vehicle's own textures, paint, mod kits and livery writing in one place. Listing Shoot makes a store media kit (hero stills, 16:9, 1:1 and 4:5 formats, a livery lineup, a turntable video and a night lights clip) in one run. |
| **EUP** | Preview standalone clothing and Emergency Uniform Pack assets from `.ydd` models with live texture writing. |
| **EUP Studio** | Dress GTA V freemode and custom peds with clothing packs, addon pieces, animations, Animation Critique QA, Upper-Body Mask (`Upper + Idle` / `Upper + Walk`), held/set props, addon pack building, and stills/videos/thumbnails. |
| **Multi-Model** | Line up to six vehicles in one scene, each with its own model, livery, glass design and paint. |
| **Sirens** | Build and edit a vehicle's carcols.meta siren setting, or its ELS VCF, while it runs on the full textured model, in the workbench or the showroom. |
| **Prop Studio** | Preview `.ydr`, `.ydd`, `.yft`, and self-contained `.glb`/`.gltf` props with textures, channel inspection (`RGB / R / G / B / A`), emissives and authored lights, run Prop Doctor QA, Texture VRAM breakdowns, whole-script audits and `.ytyp.xml` generation, inspect backfaces/vertex colours/collisions and 1:1 scale ghosts, fit ped bone attachments with a 3D gizmo (`G`/`R`) and FiveM Lua export, auto-detect FiveM script `stream/` folders, and export icons, contact sheets, batch inventory PNGs and 30 fps turntable videos. |
| **Sound Studio** | Rev engine sound mods on a dyno, run siren tones through an LVC-style controller with drive-bys and horn, build server-side LVC siren resources from downloaded or your own tones, and install sounds to a FiveM server or as single-player `.oiv` packs. |
| **Photo Mode** | Stage game vehicles, freemode peds and game props (or drag-and-drop your own `.yft`/`.ydr`/`.ydd`/self-contained `.glb`/`.gltf` models and `.ycd` animations) on one set, switch lighting with Studio looks, open doors, batch-export all saved views or record 30 fps camera dolly clips, and save framed PNGs up to 4K. |
| **Template Generator** | Turn supported `.yft` and `.ydd` geometry into layered PSD or PNG templates. |
| **PSD Variant Builder** | Toggle PSD layers, manage visual variants, and batch-export finished PNGs. |

## Core capabilities

### Live 3D livery preview

Load a supported model and texture, then keep Cortex Studio open beside Photoshop, paint.net, or another editor. Native file watching detects saves and refreshes the material in the viewer, preserving the rapid edit-preview loop.

In **Vehicle → Liveries**, **Write liveries** defaults to BC7. If the vehicle has paired texture dictionaries, Studio writes each staged livery at 4096 × 4096 in the high-resolution file and 1024 × 1024 in the base file. Choose **Keep existing files and sizes** to follow the vehicle's current layout, or select DXT5 or DXT1 under **Compression**. Review each destination before confirming. Only edit vehicles you have permission to change.

Viewer controls include:

- orbit and free-flight camera movement;
- quick camera angles and automatic framing;
- adjustable background, gloss, and light intensity;
- an interactive light dome for azimuth and elevation;
- GTA vehicle paint: primary, secondary, pearlescent, wheel, interior trim and dashboard colours from the game's palette or custom RGB, applied through each shader's paint layer;
- model shadows, cage wireframes, a solid wireframe with live mesh stats (triangles, vertices, meshes, shaders, textures, size), a collision bounds overlay coloured by material, and persistent camera state.

### Template generation

Build paint-ready templates directly from vehicle and EUP geometry. The dedicated workbench provides Model, Template, and Split views, format-aware UV targeting, hand-drawn markers that land exactly where you box them, a cage overlay, and layered export. Vehicle templates can add a solid panel overlay in any colour, with at least 5 px of bleed past every edge, saved as its own layer and as a transparent PNG. Templates carry the Cortex Studio logo on its own layer, placed in clear space away from the UVs.

Multi-drawable `.ydd` dictionaries can export one template per drawable so unrelated UV layouts do not overlap.

### PSD variant workflow

Open layered Photoshop documents without flattening the creative structure. Cortex Studio preserves layer groups and visibility while you create named variants such as patrol, supervisor, high-visibility, or stealth editions.

Variant Builder and the layered PSD preview share a compositor for shape fills and strokes, layer styles, clipping and masks. To check a missing outline, compare the layered preview with a flat PNG exported from Photoshop on the same material target.

Variants can be previewed on the model and exported together as high-resolution PNG files.

### Native material preview

Native Materials resolves available embedded, sibling, resource, and supported shared-game YTD textures for `.yft` assets. The system chooses the highest available LOD, deduplicates DDS work, reuses uploaded GPU textures across toggles, and reports progress while loading.

This is a best-effort preview of GTA materials, not full shader parity. Manual texture selections always remain the final override on targeted meshes.

### Sirens

The Sirens workspace edits a YFT vehicle's carcols.meta siren setting while the pattern runs on the whole model, loaded with its own textures as in Vehicle: a Siren Tool style grid with a column per light head, a row per step and a live lamp over each column, paint-to-edit cells, every carcols siren field (flash and rotation channels, corona, colour, intensity, scale, light spill and head/tail light sequencers), presets, traffic advisor arrows and chases, colours that take turns across a row, dual-colour heads (two sirens in one column), a lens palette, eight-way facings, undo, and numbered markers on the model. **Install to resource** writes the setting into the resource's carcols.meta and links it in carvariations.meta, keeping a .bak of each file; **Save** (Ctrl+S) writes your changes back into the setting's own carcols.meta with no dialog, and **Save as…** (Ctrl+Shift+S) writes into any carcols.meta you choose; both leave the rest of the file untouched. **Import…** reads a setting from any carcols.meta. With no vehicle open, **New pattern** builds a pattern with no model, saves it to a carcols.meta, and puts it on a vehicle later with **Use my pattern**. The Vehicle panel lists the vehicle's equipment (extras) with a switch each, and resource tools build a ULC `ulc.lua` config and rename the vehicle across its meta files, scripts and stream files.

Vehicles built for ELS (LSPDFR's ELS V8, ELS-FiveM, ELS-Plus or MISS-ELS) switch Sirens to their VCF: Cortex Studio finds it beside the model or in ELS folders you add, flashes the model's extras by light stage, edits every VCF section, and saves only what changed after a .bak. ELS V8 pattern timings are imported from your own ELS-FiveM copy; none are bundled.

### Working with Cortex Forge

Design and preview lights on the car in Cortex Studio. Check, link and install across your server in Cortex Forge.

- **Open in Cortex Studio** on a vehicle in Cortex Forge opens the Sirens workspace on that vehicle's carcols.meta, with its siren setting selected and its model loaded. If Cortex Studio is already running, it opens in a new tab.
- **Check in Forge** opens the resource that holds the open carcols.meta in Cortex Forge, to check it against your server. It is in the Sirens workspace, and after **Install to resource** and **Rename vehicle…**. It shows only when Cortex Forge 0.1.0 or later is installed. Forge reads the files on disk, so save your siren changes first.

### Juno in Sirens (optional)

Juno is off until you sign in with a free Cortex account in **Settings > Cortex account**. Once you're signed in, the Sirens editor gets a **Describe the lights** field: write a light show by where the lights sit on the car ("front takedowns steady white, roof reds left quad flash, blues right, rear deck amber arrow to the right") and Juno writes the flash patterns, colours and tempo. The result plays on the car without touching your setting; **Keep** applies it as one undo step and **Discard** drops it. Nothing is written to disk until you save. Everything else in Cortex Studio works without an account or a network connection.

What Juno sends, shown before you sign in:

> Juno writes siren patterns from a description. It needs a free Cortex account, signed in with Discord (verified email). Each request sends the vehicle's name and details, its resource folder and setting name, the number of lights and where they sit, the timing and colours, and your sentence, to the AI model Juno runs on. Never your models, textures or files. Requests and answers are kept for 30 days, then deleted. It's the same account and monthly allowance as Cortex Forge. Each new description uses a little of the allowance; Juno's one automatic retry after a failed check is free, and so is asking the exact same thing again unless that answer failed its checks. [Terms](https://api.cortexsoftware.net/terms) · [Privacy](https://api.cortexsoftware.net/privacy)

You sign in on gsdmods.com with Discord and approve the request there; Studio picks it up on its own. The sign-in is kept in Windows Credential Manager, never in Cortex Studio's settings. **Sign out** in the same section signs this PC out of your Cortex account.

### Preview capture

Export clean presentation images from front, back, side, three-quarter, and top camera angles. Captures support zoom control and watermarks made from text, an imported logo, or both, with design presets, plain, shadow, outline, or plate finishes, and anchored or tiled placement.

### Workspace continuity

Cortex Studio remembers recent projects, pinned workspaces, model and texture paths, colours, camera positions, and interface preferences. Adjustable UI scale, custom hotkeys, light and dark themes, and 13 appearance presets keep the desktop comfortable across different displays and workflows.

## Supported files

### Models

| Format | Use |
| --- | --- |
| `.yft` | GTA V and FiveM vehicle models |
| `.ydd` | GTA V clothing and EUP drawable dictionaries; props in Prop Studio |
| `.ydr` | GTA V and FiveM props and other single drawables (Prop Studio) |
| `.glb` / `.gltf` | Self-contained glTF 2.0 models (`.glb` or `.gltf` with embedded buffers/textures) in Prop Studio and Photo Mode |
| `.dff` | Legacy model support |
| `.clmesh` | Cortex Studio's internal binary mesh cache |

> [!NOTE]
> `.obj` is intentionally not supported. Cortex Studio focuses on format-aware GTA V and FiveM workflows.

### Textures and design files

- Photoshop: `.psd`
- Paint.NET: `.pdn`
- Common images: `.png`, `.jpg`, `.jpeg`, `.gif`, `.bmp`, `.webp`
- Game and production formats: `.dds`, `.tga`, `.tif`, `.tiff`, `.avif`
- Illustrator input: `.ai`

DDS support includes DXT1, DXT3, DXT5, BC4, BC5, BC7, and supported uncompressed layouts.

## What is new in 6.5.0

- **Prop Studio 2.0** — Built-in Prop Doctor QA, Texture VRAM breakdowns, whole-script audits, `.ytyp.xml` & `fxmanifest.lua` generation, Ped Bone Attachment Studio with 3D Move/Rotate gizmo and FiveM Lua export, direct `.glb`/`.gltf` preview, Channel Inspector, diagnostic shading, Auto-LOD, 1:1 scale ghosts, click-to-inspect texture overrides, FiveM script `stream/` browser, and batch icon / contact sheet / 30 fps turntable video export.
- **Animation Critique & Photo Mode upgrades** — Motion QA (loop seams, velocity pops, root drift, foot dips), EUP Studio Upper-Body Mask (`Upper + Idle` / `Upper + Walk`) and 8-frame filmstrips, local `.ycd` loading in Photo Mode, **Shoot all** views, 30 fps **Dolly clip** recording, drag-and-drop models, and one-click **Studio looks**.
- **Studio-wide performance & polish pass** — Faster DDS decoding and `.clmesh`/`.ytd` loading, cached GPU texture reuse for Model's own textures, faster Showroom reflections and resizing, smooth camera glides and pose cross-fades, and UI-scale / multi-tab stability fixes.

See the [complete changelog](./CHANGELOG.md) for release history and implementation details.

## Installation

Cortex Studio targets Windows and is distributed through GitHub Releases.

1. Open the [latest release](https://github.com/IEver3st/cortex-labs/releases/latest).
2. Download the Windows installer.
3. Run the installer and launch Cortex Studio.
4. Choose a workspace and open a supported model.

The desktop app includes the native integrations required for dialogs, file watching, filesystem access, preview exports, and updates.

## Development

### Requirements

- [Bun](https://bun.sh/)
- [Rust](https://www.rust-lang.org/tools/install) with the stable toolchain
- [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for Windows
- [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0) for the CodeWalker bridge

### Clone and install

The source is published here under the [Cortex Studio Source-Available License](./LICENSE). `main` is updated with each release.

The bridge builds against [CodeWalker](https://github.com/dexyfex/CodeWalker), which must sit in `external/CodeWalker` next to this repository. CI pins the commit it builds against in [`.github/workflows/ci.yml`](./.github/workflows/ci.yml).

```powershell
git clone https://github.com/IEver3st/cortex-labs.git
git clone https://github.com/dexyfex/CodeWalker.git external/CodeWalker
cd cortex-labs
bun install --frozen-lockfile
node tools/publish-bridge.mjs
```

`publish-bridge` places the bridge in `src-tauri/bin/codewalker-bridge`, which the desktop build bundles. Run it again after changing the bridge.

### Run the desktop app

```powershell
bun run tauri dev
```

For UI-only work in a browser:

```powershell
bun run dev
```

Browser mode does not provide native dialogs, file watching, sidecars, filesystem access, or updater behavior.

### Build

```powershell
bun run build
bun run tauri build
```

### Quality checks

```powershell
bun run test
bun run build
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml
```

Focused test commands are also available for the CLMESH parser, native materials, PDN decoding, templates, camera behavior, updater state, and feedback payloads. See [`package.json`](./package.json) for the current scripts.

## Architecture

```text
cortex-labs/
├── src/
│   ├── assets/brand/          # In-app Cortex mark and the loader's face cuts
│   ├── components/            # React workspaces, viewers, and desktop UI
│   └── lib/                   # Parsers, materials, capture, templates, and state
├── src-tauri/
│   ├── src/                   # Rust commands and native integration boundary
│   ├── capabilities/          # Tauri permissions
│   └── icons/                 # OS app icon set, built from icons/icon-src
├── tools/
│   └── codewalker-bridge/     # .NET asset conversion sidecar
├── docs/
│   ├── site/                  # Next.js and Fumadocs documentation project
│   └── yft-cli-contract.md    # Sidecar and cache contract
├── CHANGELOG.md               # Release history
└── package.json               # Bun scripts and frontend dependencies
```

### Desktop stack

| Layer | Technology |
| --- | --- |
| Desktop runtime | Tauri 2 |
| Native integration | Rust |
| Interface | React 19 |
| Real-time preview | Three.js |
| Styling | Tailwind CSS 4 and CSS custom properties |
| Motion | Motion for React |
| Component primitives | Radix UI |
| Frontend build | Vite 7 |
| Package manager | Bun |
| Asset bridge | .NET 10 and CodeWalker.Core |

## Privacy and asset safety

Cortex Studio is designed around local, user-directed work:

- source models, textures, PSDs, and PDNs are never silently overwritten, moved, renamed, or deleted;
- caches and exports are written to explicit derived destinations;
- local workspaces and preferences remain on the machine;
- malformed or unsupported inputs are rejected instead of being reinterpreted as plausible output;
- feedback submission is user-initiated and lets you choose whether recent diagnostic logs are included;
- private credentials do not belong in the renderer or any `VITE_*` configuration value;
- Juno is off unless you sign in, sends only what its disclosure lists, and keeps its sign-in in Windows Credential Manager;
- anonymous usage stats (a random ID, the app version, and counts of launches and saves) start on first launch, never include files or account details, and turn off in Settings > Privacy.

## Contributing

Contributions are welcome, especially when they improve format fidelity, viewer responsiveness, desktop reliability, or the clarity of the creative workflow.

A strong contribution should:

1. preserve user-owned source assets and explicit manual choices;
2. include a focused regression test for parser, material, or template changes;
3. verify the native boundary when dialogs, files, watches, sidecars, or exports change;
4. update user or contract documentation when shipped behavior changes;
5. avoid broad cleanup unrelated to the change.

Open an issue before starting a large workflow or format change so the compatibility and integration surface can be discussed.

Accepted pull requests are carried into the next release's source snapshot. Submitting one licenses it to the project under section 3 of the [license](./LICENSE). CI builds every pull request without access to release secrets.

## Reporting problems

When opening a bug report, include:

- the Cortex Studio version and Windows version;
- the affected workspace and file format;
- clear reproduction steps;
- expected and actual behavior;
- a non-sensitive sample asset when redistribution is permitted;
- redacted diagnostics when they help explain the failure.

Do not publish credentials, paid assets, or proprietary source files in an issue.

## License

Cortex Studio is source-available under the [Cortex Studio Source-Available License 1.0](./LICENSE). Copyright (c) 2026 Ever3st.

- **You can** use it for anything, including commercial livery work. What you make with it is yours. You can also read the code, build it, modify it for your own use or your team's, and send changes back as pull requests.
- **You can't** redistribute it or a modified version, sell or bundle it, or rebrand it as your own. Adding features (AI included), reskinning the interface, or renaming it doesn't make it a new product: it is still a modified version of Cortex Studio. To share Cortex Studio, link to this repository or its [releases](https://github.com/IEver3st/cortex-labs/releases).

Contributions are licensed to the project under section 3 of the license. Versions up to 4.1.0 remain under the licenses they were published with.

Report security problems privately as described in [SECURITY.md](./SECURITY.md).

## Disclaimer

Cortex Studio is an independent community project. It is not affiliated with or endorsed by Rockstar Games, Take-Two Interactive, or Cfx.re.

FiveM, Grand Theft Auto V, and related names and assets belong to their respective owners.

---

<div align="center">

Built for the moment between saving the texture and seeing it come alive.

</div>
