//! GTA V Legacy installation discovery, validation, and user-selected override.
//!
//! Cortex Studio only reads files from the user's GTA V install (through the
//! CodeWalker sidecar) for local previews — ped assets, game vehicles and
//! props, animations, license plate textures, shared vehicle textures, and
//! siren comparison. Nothing is ever written to the game folder.

use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};
use tauri::Manager;

const CONFIG_FILE_NAME: &str = "gta-folder.json";
const MAX_EPIC_MANIFEST_BYTES: u64 = 2 * 1024 * 1024;
const MAX_INI_BYTES: u64 = 256 * 1024;
const MAX_VDF_BYTES: u64 = 2 * 1024 * 1024;
const MAX_ANCESTOR_CLIMB: usize = 4;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredGtaFolder {
    path: String,
}

#[derive(Debug, Clone, Default)]
pub struct DetectedInstalls {
    pub legacy: Option<(PathBuf, String)>,
    pub enhanced: Option<PathBuf>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GtaFolderStatus {
    /// One of: "configured", "detected", "missing", "invalid", "enhanced_only", "unsupported".
    pub status: String,
    /// Active GTA V Legacy folder used by the bridge when valid.
    pub active_path: Option<String>,
    /// Explicitly saved folder path, even if currently missing or invalid on disk.
    pub configured_path: Option<String>,
    /// Auto-detected GTA V Legacy folder on this PC, if any.
    pub detected_path: Option<String>,
    /// Human-readable source label for `detected_path` (e.g. "Steam", "Epic Games", "FiveM").
    pub detected_source: Option<String>,
    /// Auto-detected GTA V Enhanced folder when present on this PC.
    pub enhanced_path: Option<String>,
    /// Actionable summary when `status` is not "configured" or "detected".
    pub issue: Option<String>,
    /// Whether reading GTA V archives is supported on this OS (Windows).
    pub supported: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidateInspection {
    /// One of: "valid", "enhanced", "subfolder", "parent_folder", "fivem", "missing_exe", "not_found", "not_a_folder", "invalid_path".
    pub kind: String,
    pub message: String,
    pub resolved_path: Option<String>,
    pub suggested_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetGtaFolderOutcome {
    pub saved: bool,
    pub validation: Option<CandidateInspection>,
    pub status: GtaFolderStatus,
}

fn config_file_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| format!("Couldn't locate Cortex Studio's settings folder: {e}"))?;
    Ok(dir.join(CONFIG_FILE_NAME))
}

/// Reads the user's saved GTA V folder path from disk, if set.
pub fn configured_gta_folder(app: &tauri::AppHandle) -> Option<PathBuf> {
    let file = config_file_path(app).ok()?;
    let text = std::fs::read_to_string(file).ok()?;
    let stored: StoredGtaFolder = serde_json::from_str(&text).ok()?;
    let trimmed = stored.path.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute()
        || path
            .components()
            .any(|component| matches!(component, Component::ParentDir))
    {
        return None;
    }
    Some(path)
}

fn write_configured_folder(app: &tauri::AppHandle, path: Option<&Path>) -> Result<(), String> {
    let file = config_file_path(app)?;
    match path {
        None => match std::fs::remove_file(&file) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(format!("Couldn't clear the saved GTA V location: {err}")),
        },
        Some(dir) => {
            if let Some(parent) = file.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Couldn't create the settings folder: {e}"))?;
            }
            let payload = StoredGtaFolder {
                path: display_clean(dir),
            };
            let json = serde_json::to_string_pretty(&payload)
                .map_err(|e| format!("Couldn't serialize the GTA V location: {e}"))?;
            std::fs::write(&file, json)
                .map_err(|e| format!("Couldn't save the GTA V location: {e}"))
        }
    }
}

/// Strip Windows verbatim prefix `\\?\` when displaying paths to users and passing to the bridge.
fn display_clean(path: &Path) -> String {
    let text = path.display().to_string();
    #[cfg(target_os = "windows")]
    if let Some(stripped) = text.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{stripped}");
    } else if let Some(stripped) = text.strip_prefix(r"\\?\") {
        return stripped.to_string();
    }
    text
}

fn normalize_existing_dir(path: &Path) -> PathBuf {
    let normalized = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    PathBuf::from(display_clean(&normalized))
}

fn has_file_ci(dir: &Path, expected: &str) -> bool {
    if !dir.is_dir() {
        return false;
    }
    if dir.join(expected).is_file() {
        return true;
    }
    let lower = expected.to_ascii_lowercase();
    if lower != expected && dir.join(&lower).is_file() {
        return true;
    }
    // Fallback for case-sensitive filesystems or unusual casing.
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    for entry in entries.flatten() {
        if entry
            .file_name()
            .to_str()
            .is_some_and(|name| name.eq_ignore_ascii_case(expected))
            && entry.path().is_file()
        {
            return true;
        }
    }
    false
}

pub fn is_legacy_gta_folder(dir: &Path) -> bool {
    dir.is_dir() && has_file_ci(dir, "GTA5.exe")
}

pub fn is_enhanced_gta_folder(dir: &Path) -> bool {
    dir.is_dir() && has_file_ci(dir, "GTA5_Enhanced.exe") && !has_file_ci(dir, "GTA5.exe")
}

fn is_fivem_folder(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    if has_file_ci(dir, "FiveM.exe") || has_file_ci(dir, "CitizenFX.ini") {
        return true;
    }
    dir.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| {
            name.eq_ignore_ascii_case("FiveM.app")
                || name.eq_ignore_ascii_case("FiveM Application Data")
        })
}

/// Parses `IVPath=...` from FiveM's `CitizenFX.ini`.
pub fn parse_fivem_citizenfx_ini(content: &str) -> Option<PathBuf> {
    for raw_line in content.lines() {
        let line = raw_line.trim().trim_start_matches('\u{feff}');
        if line.is_empty()
            || line.starts_with(';')
            || line.starts_with('#')
            || line.starts_with('[')
        {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        if key.trim().eq_ignore_ascii_case("IVPath") {
            let cleaned = value.trim().trim_matches('"').trim();
            if !cleaned.is_empty() {
                return Some(PathBuf::from(cleaned));
            }
        }
    }
    None
}

/// Parses `"path" "..."` entries from Steam's `libraryfolders.vdf`.
pub fn parse_steam_library_folders_vdf(content: &str) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    for raw_line in content.lines() {
        let line = raw_line.trim();
        let mut quoted = Vec::new();
        let mut chars = line.chars();
        while let Some(ch) = chars.next() {
            if ch != '"' {
                continue;
            }
            let mut value = String::new();
            let mut escaped = false;
            for inner in chars.by_ref() {
                if escaped {
                    value.push(inner);
                    escaped = false;
                } else if inner == '\\' {
                    escaped = true;
                } else if inner == '"' {
                    break;
                } else {
                    value.push(inner);
                }
            }
            quoted.push(value);
        }
        if quoted.len() >= 2
            && quoted[0].eq_ignore_ascii_case("path")
            && !quoted[1].trim().is_empty()
        {
            paths.push(PathBuf::from(quoted[1].trim()));
        }
    }
    paths
}

/// Parses `InstallLocation` from an Epic Games Launcher `.item` manifest JSON.
pub fn parse_epic_manifest_install_location(content: &str) -> Option<PathBuf> {
    let value: serde_json::Value = serde_json::from_str(content).ok()?;
    let loc = value.get("InstallLocation")?.as_str()?.trim();
    if loc.is_empty() {
        return None;
    }
    Some(PathBuf::from(loc))
}

fn read_fivem_ivpath_in(dir: &Path) -> Option<PathBuf> {
    for candidate in [
        dir.join("CitizenFX.ini"),
        dir.join("FiveM.app").join("CitizenFX.ini"),
    ] {
        let Ok(meta) = std::fs::metadata(&candidate) else {
            continue;
        };
        if !meta.is_file() || meta.len() > MAX_INI_BYTES {
            continue;
        }
        if let Ok(text) = std::fs::read_to_string(&candidate) {
            if let Some(ivpath) = parse_fivem_citizenfx_ini(&text) {
                return Some(ivpath);
            }
        }
    }
    None
}

#[cfg(target_os = "windows")]
mod win_detect {
    use super::*;
    use std::collections::HashSet;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_registry::{CURRENT_USER, LOCAL_MACHINE};

    const DRIVE_FIXED: u32 = 3;

    #[link(name = "kernel32")]
    extern "system" {
        fn GetLogicalDrives() -> u32;
        fn GetDriveTypeW(root_path_name: *const u16) -> u32;
    }

    fn fixed_drive_roots() -> Vec<PathBuf> {
        let mut roots = Vec::new();
        // SAFETY: `GetLogicalDrives` takes no arguments and returns a bitmask of drives A-Z.
        let mask = unsafe { GetLogicalDrives() };
        for i in 0..26u8 {
            if (mask & (1u32 << i)) == 0 {
                continue;
            }
            let letter = (b'A' + i) as char;
            let root = format!("{letter}:\\");
            let wide: Vec<u16> = OsStr::new(&root)
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            // SAFETY: `wide` is a NUL-terminated UTF-16 drive root string.
            let drive_type = unsafe { GetDriveTypeW(wide.as_ptr()) };
            if drive_type == DRIVE_FIXED {
                roots.push(PathBuf::from(root));
            }
        }
        roots
    }

    fn read_reg_string(hive: &windows_registry::Key, subkey: &str, value: &str) -> Option<PathBuf> {
        let key = hive.open(subkey).ok()?;
        let raw = key.get_string(value).ok()?;
        let trimmed = raw.trim().trim_matches('"').trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(PathBuf::from(trimmed))
        }
    }

    fn steam_library_roots() -> Vec<PathBuf> {
        let mut install_paths = Vec::new();
        let mut seen = HashSet::new();
        for (hive, subkey) in [
            (LOCAL_MACHINE, r"Software\WOW6432Node\Valve\Steam"),
            (LOCAL_MACHINE, r"Software\Valve\Steam"),
            (CURRENT_USER, r"Software\Valve\Steam"),
        ] {
            if let Some(path) = read_reg_string(hive, subkey, "InstallPath") {
                let key = path.display().to_string().to_ascii_lowercase();
                if seen.insert(key) {
                    install_paths.push(path);
                }
            }
        }

        let mut libraries = Vec::new();
        let mut seen_libs = HashSet::new();
        let mut push_lib = |path: PathBuf| {
            let key = path.display().to_string().to_ascii_lowercase();
            if seen_libs.insert(key) {
                libraries.push(path);
            }
        };

        for install in install_paths {
            let vdf = install.join("steamapps").join("libraryfolders.vdf");
            push_lib(install);
            let Ok(meta) = std::fs::metadata(&vdf) else {
                continue;
            };
            if !meta.is_file() || meta.len() > MAX_VDF_BYTES {
                continue;
            }
            if let Ok(text) = std::fs::read_to_string(&vdf) {
                for lib in parse_steam_library_folders_vdf(&text) {
                    push_lib(lib);
                }
            }
        }
        libraries
    }

    fn epic_manifest_locations() -> Vec<PathBuf> {
        let Ok(program_data) = std::env::var("ProgramData") else {
            return Vec::new();
        };
        let manifests = PathBuf::from(program_data)
            .join("Epic")
            .join("EpicGamesLauncher")
            .join("Data")
            .join("Manifests");
        let Ok(entries) = std::fs::read_dir(manifests) else {
            return Vec::new();
        };
        let mut locations = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if !path
                .extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| ext.eq_ignore_ascii_case("item"))
            {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if !meta.is_file() || meta.len() > MAX_EPIC_MANIFEST_BYTES {
                continue;
            }
            if let Ok(text) = std::fs::read_to_string(&path) {
                if let Some(loc) = parse_epic_manifest_install_location(&text) {
                    locations.push(loc);
                }
            }
        }
        locations
    }

    fn uninstall_gta_locations() -> Vec<PathBuf> {
        let mut found = Vec::new();
        for subkey in [
            r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
            r"Software\Microsoft\Windows\CurrentVersion\Uninstall",
        ] {
            let Ok(uninstall) = LOCAL_MACHINE.open(subkey) else {
                continue;
            };
            let Ok(keys) = uninstall.keys() else {
                continue;
            };
            for name in keys {
                let Ok(app) = uninstall.open(&name) else {
                    continue;
                };
                let Ok(display) = app.get_string("DisplayName") else {
                    continue;
                };
                if !display.to_ascii_lowercase().contains("grand theft auto v") {
                    continue;
                }
                if let Ok(loc) = app.get_string("InstallLocation") {
                    let trimmed = loc.trim().trim_matches('"').trim();
                    if !trimmed.is_empty() {
                        found.push(PathBuf::from(trimmed));
                    }
                }
            }
        }
        found
    }

    pub fn detect() -> DetectedInstalls {
        let mut candidates: Vec<(PathBuf, &'static str)> = Vec::new();

        // 1. FiveM's configured GTA V Legacy path (most FiveM creators already pointed FiveM here).
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            let fivem_app = PathBuf::from(local_app_data)
                .join("FiveM")
                .join("FiveM.app");
            if let Some(ivpath) = read_fivem_ivpath_in(&fivem_app) {
                candidates.push((ivpath, "FiveM"));
            }
        }

        // 2. Rockstar Games registry keys (32-bit WOW6432Node and 64-bit native views).
        for subkey in [
            r"Software\WOW6432Node\Rockstar Games\GTAV",
            r"Software\Rockstar Games\GTAV",
            r"Software\WOW6432Node\Rockstar Games\Grand Theft Auto V",
            r"Software\Rockstar Games\Grand Theft Auto V",
            r"Software\WOW6432Node\Rockstar Games\Grand Theft Auto V Enhanced",
            r"Software\Rockstar Games\Grand Theft Auto V Enhanced",
            r"Software\WOW6432Node\Rockstar Games\GTAV Enhanced",
            r"Software\Rockstar Games\GTAV Enhanced",
        ] {
            for (value, source) in [
                ("InstallFolderSteam", "Steam"),
                ("InstallFolderEpic", "Epic Games"),
                ("InstallFolder", "Rockstar Games"),
                ("InstallLocation", "Rockstar Games"),
            ] {
                if let Some(path) = read_reg_string(LOCAL_MACHINE, subkey, value) {
                    candidates.push((path, source));
                }
            }
        }

        // 3. Epic Games Launcher manifests.
        for path in epic_manifest_locations() {
            candidates.push((path, "Epic Games"));
        }

        // 4. Steam libraries from libraryfolders.vdf.
        for lib in steam_library_roots() {
            candidates.push((
                lib.join("steamapps")
                    .join("common")
                    .join("Grand Theft Auto V"),
                "Steam",
            ));
            candidates.push((
                lib.join("steamapps")
                    .join("common")
                    .join("Grand Theft Auto V Legacy"),
                "Steam",
            ));
            candidates.push((
                lib.join("steamapps")
                    .join("common")
                    .join("Grand Theft Auto V Enhanced"),
                "Steam",
            ));
        }

        // 5. Windows Uninstall registry entries.
        for path in uninstall_gta_locations() {
            candidates.push((path, "Windows registry"));
        }

        // 6. OpenIV saved GTA V path.
        if let Some(path) = read_reg_string(
            CURRENT_USER,
            r"Software\NewTechnologyStudio\OpenIV.exe\BrowseForFolder",
            "game_path_Five_pc",
        ) {
            candidates.push((path, "OpenIV"));
        }

        // 7. Standard Program Files paths.
        for env_var in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Ok(pf) = std::env::var(env_var) {
                let base = PathBuf::from(pf);
                candidates.push((
                    base.join("Rockstar Games").join("Grand Theft Auto V"),
                    "Rockstar Games",
                ));
                candidates.push((
                    base.join("Rockstar Games")
                        .join("Grand Theft Auto V Enhanced"),
                    "Rockstar Games",
                ));
                candidates.push((
                    base.join("Steam")
                        .join("steamapps")
                        .join("common")
                        .join("Grand Theft Auto V"),
                    "Steam",
                ));
                candidates.push((
                    base.join("Steam")
                        .join("steamapps")
                        .join("common")
                        .join("Grand Theft Auto V Enhanced"),
                    "Steam",
                ));
                candidates.push((base.join("Epic Games").join("GTAV"), "Epic Games"));
                candidates.push((base.join("Epic Games").join("GTAVEnhanced"), "Epic Games"));
            }
        }

        // 8. Common top-level folders on fixed drives.
        for drive in fixed_drive_roots() {
            for (rel, source) in [
                (r"SteamLibrary\steamapps\common\Grand Theft Auto V", "Steam"),
                (
                    r"SteamLibrary\steamapps\common\Grand Theft Auto V Legacy",
                    "Steam",
                ),
                (
                    r"SteamLibrary\steamapps\common\Grand Theft Auto V Enhanced",
                    "Steam",
                ),
                (r"Epic Games\GTAV", "Epic Games"),
                (r"EpicGames\GTAV", "Epic Games"),
                (r"Epic Games\GTAVEnhanced", "Epic Games"),
                (r"EpicGames\GTAVEnhanced", "Epic Games"),
                (r"Rockstar Games\Grand Theft Auto V", "Rockstar Games"),
                (
                    r"Rockstar Games\Grand Theft Auto V Enhanced",
                    "Rockstar Games",
                ),
                (r"Games\Grand Theft Auto V", "Common folder"),
                (r"Games\GTAV", "Common folder"),
                (r"Games\Grand Theft Auto V Enhanced", "Common folder"),
                (r"Games\GTAVEnhanced", "Common folder"),
            ] {
                candidates.push((drive.join(rel), source));
            }
        }

        let mut result = DetectedInstalls::default();
        let mut seen = HashSet::new();
        for (path, source) in candidates {
            let key = path.display().to_string().to_ascii_lowercase();
            if !seen.insert(key) {
                continue;
            }
            if result.legacy.is_none() && is_legacy_gta_folder(&path) {
                result.legacy = Some((normalize_existing_dir(&path), source.to_string()));
            } else if result.enhanced.is_none() && is_enhanced_gta_folder(&path) {
                result.enhanced = Some(normalize_existing_dir(&path));
            }
            if result.legacy.is_some() && result.enhanced.is_some() {
                break;
            }
        }
        result
    }
}

pub fn detect_gta_installs() -> DetectedInstalls {
    #[cfg(target_os = "windows")]
    {
        win_detect::detect()
    }
    #[cfg(not(target_os = "windows"))]
    {
        DetectedInstalls::default()
    }
}

/// Validates a user-picked folder (or picked executable like `GTA5.exe`) and
/// explains common mistakes (GTA V Enhanced, subfolder, parent folder, FiveM).
pub fn inspect_candidate(raw: &str, detected: &DetectedInstalls) -> CandidateInspection {
    let trimmed = raw.trim().trim_matches('"').trim();
    if trimmed.is_empty() {
        return CandidateInspection {
            kind: "invalid_path".to_string(),
            message: "Choose a folder first.".to_string(),
            resolved_path: None,
            suggested_path: None,
        };
    }

    let candidate = PathBuf::from(trimmed);
    if !candidate.is_absolute()
        || candidate
            .components()
            .any(|component| matches!(component, Component::ParentDir))
    {
        return CandidateInspection {
            kind: "invalid_path".to_string(),
            message: "Path must be an absolute folder path.".to_string(),
            resolved_path: None,
            suggested_path: None,
        };
    }

    let dir = if candidate.is_file() {
        let name = candidate
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or_default();
        let known_exe = name.eq_ignore_ascii_case("GTA5.exe")
            || name.eq_ignore_ascii_case("GTA5_Enhanced.exe")
            || name.eq_ignore_ascii_case("PlayGTAV.exe")
            || name.eq_ignore_ascii_case("FiveM.exe");
        match candidate.parent() {
            Some(parent) if known_exe || is_legacy_gta_folder(parent) => parent.to_path_buf(),
            _ => {
                return CandidateInspection {
                    kind: "not_a_folder".to_string(),
                    message: "Choose your GTA V Legacy folder or select GTA5.exe inside it."
                        .to_string(),
                    resolved_path: None,
                    suggested_path: detected.legacy.as_ref().map(|(p, _)| display_clean(p)),
                };
            }
        }
    } else if candidate.is_dir() {
        candidate
    } else {
        return CandidateInspection {
            kind: "not_found".to_string(),
            message: "That folder doesn't exist any more.".to_string(),
            resolved_path: None,
            suggested_path: detected.legacy.as_ref().map(|(p, _)| display_clean(p)),
        };
    };

    if is_legacy_gta_folder(&dir) {
        let clean = normalize_existing_dir(&dir);
        return CandidateInspection {
            kind: "valid".to_string(),
            message: "GTA V Legacy found.".to_string(),
            resolved_path: Some(display_clean(&clean)),
            suggested_path: None,
        };
    }

    if is_enhanced_gta_folder(&dir) {
        return CandidateInspection {
            kind: "enhanced".to_string(),
            message: "This folder contains GTA V Enhanced (GTA5_Enhanced.exe). Cortex Studio needs GTA V Legacy (GTA5.exe) — the same version FiveM uses — for peds, vehicles, plates, and shared textures.".to_string(),
            resolved_path: None,
            suggested_path: detected.legacy.as_ref().map(|(p, _)| display_clean(p)),
        };
    }

    // Subfolder inside a GTA V Legacy install (e.g. `Grand Theft Auto V\x64` or `\update`).
    for ancestor in dir.ancestors().skip(1).take(MAX_ANCESTOR_CLIMB) {
        if ancestor.parent().is_none() {
            break;
        }
        if is_legacy_gta_folder(ancestor) {
            let clean = normalize_existing_dir(ancestor);
            return CandidateInspection {
                kind: "subfolder".to_string(),
                message:
                    "That's a subfolder inside your GTA V install. Select the main folder that contains GTA5.exe."
                        .to_string(),
                resolved_path: None,
                suggested_path: Some(display_clean(&clean)),
            };
        }
    }

    // FiveM folder instead of GTA V.
    if is_fivem_folder(&dir) {
        let fivem_suggested = read_fivem_ivpath_in(&dir)
            .filter(|p| is_legacy_gta_folder(p))
            .map(|p| display_clean(&normalize_existing_dir(&p)))
            .or_else(|| detected.legacy.as_ref().map(|(p, _)| display_clean(p)));
        return CandidateInspection {
            kind: "fivem".to_string(),
            message:
                "That's your FiveM folder, not GTA V. Choose your GTA V Legacy folder (the one containing GTA5.exe)."
                    .to_string(),
            resolved_path: None,
            suggested_path: fivem_suggested,
        };
    }

    // One folder too high (e.g. user picked `D:\Games` or `steamapps\common`).
    let common_children = [
        "Grand Theft Auto V",
        "Grand Theft Auto V Legacy",
        "GTAV",
        "GTA V",
        "GTA5",
        r"steamapps\common\Grand Theft Auto V",
        r"steamapps\common\Grand Theft Auto V Legacy",
    ];
    for child_rel in common_children {
        let child = dir.join(child_rel);
        if is_legacy_gta_folder(&child) {
            let clean = normalize_existing_dir(&child);
            return CandidateInspection {
                kind: "parent_folder".to_string(),
                message: "GTA5.exe isn't directly in this folder, but Cortex found it in a GTA V subfolder inside it.".to_string(),
                resolved_path: None,
                suggested_path: Some(display_clean(&clean)),
            };
        }
    }
    for child_rel in [
        "Grand Theft Auto V Enhanced",
        "GTAVEnhanced",
        r"steamapps\common\Grand Theft Auto V Enhanced",
    ] {
        let child = dir.join(child_rel);
        if is_enhanced_gta_folder(&child) {
            return CandidateInspection {
                kind: "enhanced".to_string(),
                message: "Only GTA V Enhanced (GTA5_Enhanced.exe) was found there. Cortex Studio needs GTA V Legacy (GTA5.exe) — the same version FiveM uses.".to_string(),
                resolved_path: None,
                suggested_path: detected.legacy.as_ref().map(|(p, _)| display_clean(p)),
            };
        }
    }

    CandidateInspection {
        kind: "missing_exe".to_string(),
        message: "GTA5.exe wasn't found in that folder. Choose the main GTA V Legacy folder (where GTA5.exe sits)."
            .to_string(),
        resolved_path: None,
        suggested_path: detected.legacy.as_ref().map(|(p, _)| display_clean(p)),
    }
}

pub fn build_status(
    configured: Option<PathBuf>,
    detected: &DetectedInstalls,
    supported: bool,
) -> GtaFolderStatus {
    let detected_path = detected.legacy.as_ref().map(|(p, _)| display_clean(p));
    let detected_source = detected.legacy.as_ref().map(|(_, s)| s.clone());
    let enhanced_path = detected.enhanced.as_ref().map(|p| display_clean(p));

    if !supported {
        return GtaFolderStatus {
            status: "unsupported".to_string(),
            active_path: None,
            configured_path: configured.as_ref().map(|p| display_clean(p)),
            detected_path: None,
            detected_source: None,
            enhanced_path: None,
            issue: Some("Reading GTA V game files requires the Windows desktop build.".to_string()),
            supported: false,
        };
    }

    if let Some(saved) = configured {
        let saved_display = display_clean(&saved);
        if is_legacy_gta_folder(&saved) {
            let clean = display_clean(&normalize_existing_dir(&saved));
            return GtaFolderStatus {
                status: "configured".to_string(),
                active_path: Some(clean.clone()),
                configured_path: Some(clean),
                detected_path,
                detected_source,
                enhanced_path,
                issue: None,
                supported: true,
            };
        }
        let issue = if !saved.is_dir() {
            "This folder doesn't exist any more. Choose your GTA V Legacy folder again, or reset to auto-detect."
                .to_string()
        } else if is_enhanced_gta_folder(&saved) {
            "This folder is GTA V Enhanced (GTA5_Enhanced.exe). Cortex needs GTA V Legacy (GTA5.exe)."
                .to_string()
        } else {
            "GTA5.exe was not found in this folder any more. Choose your GTA V Legacy folder again."
                .to_string()
        };
        return GtaFolderStatus {
            status: "invalid".to_string(),
            active_path: None,
            configured_path: Some(saved_display),
            detected_path,
            detected_source,
            enhanced_path,
            issue: Some(issue),
            supported: true,
        };
    }

    if let Some(found) = detected_path.clone() {
        return GtaFolderStatus {
            status: "detected".to_string(),
            active_path: Some(found),
            configured_path: None,
            detected_path,
            detected_source,
            enhanced_path,
            issue: None,
            supported: true,
        };
    }

    if enhanced_path.is_some() {
        return GtaFolderStatus {
            status: "enhanced_only".to_string(),
            active_path: None,
            configured_path: None,
            detected_path: None,
            detected_source: None,
            enhanced_path,
            issue: Some(
                "Only GTA V Enhanced (GTA5_Enhanced.exe) was found automatically. Cortex needs GTA V Legacy (GTA5.exe) — the same version FiveM uses."
                    .to_string(),
            ),
            supported: true,
        };
    }

    GtaFolderStatus {
        status: "missing".to_string(),
        active_path: None,
        configured_path: None,
        detected_path: None,
        detected_source: None,
        enhanced_path: None,
        issue: Some(
            "GTA V Legacy wasn't found automatically. Select the folder containing GTA5.exe."
                .to_string(),
        ),
        supported: true,
    }
}

/// Returns the folder path Rust should pass to `CodeWalkerBridge` via `--gta-folder`.
/// If the user explicitly saved a folder, that path is returned verbatim (so an
/// invalid override surfaces an explicit error rather than silently guessing).
/// Otherwise, returns the auto-detected Legacy folder if found.
pub fn effective_bridge_gta_folder(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Some(configured) = configured_gta_folder(app) {
        return Some(configured);
    }
    detect_gta_installs().legacy.map(|(path, _)| path)
}

#[tauri::command]
pub async fn get_gta_folder_status(app: tauri::AppHandle) -> Result<GtaFolderStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let configured = configured_gta_folder(&app);
        let detected = detect_gta_installs();
        build_status(configured, &detected, cfg!(target_os = "windows"))
    })
    .await
    .map_err(|e| format!("Failed to check GTA V installation: {e}"))
}

#[tauri::command]
pub async fn set_gta_folder(
    path: Option<String>,
    app: tauri::AppHandle,
) -> Result<SetGtaFolderOutcome, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let detected = detect_gta_installs();
        let trimmed = path.as_deref().map(str::trim).unwrap_or("");
        if trimmed.is_empty() {
            write_configured_folder(&app, None)?;
            crate::retire_bridge_if_gta_changed(&app);
            let status = build_status(None, &detected, cfg!(target_os = "windows"));
            return Ok(SetGtaFolderOutcome {
                saved: true,
                validation: None,
                status,
            });
        }

        let inspection = inspect_candidate(trimmed, &detected);
        if inspection.kind != "valid" {
            let status = build_status(
                configured_gta_folder(&app),
                &detected,
                cfg!(target_os = "windows"),
            );
            return Ok(SetGtaFolderOutcome {
                saved: false,
                validation: Some(inspection),
                status,
            });
        }

        let resolved = PathBuf::from(inspection.resolved_path.as_deref().unwrap_or(trimmed));
        write_configured_folder(&app, Some(&resolved))?;
        crate::retire_bridge_if_gta_changed(&app);
        let status = build_status(Some(resolved), &detected, cfg!(target_os = "windows"));
        Ok(SetGtaFolderOutcome {
            saved: true,
            validation: Some(inspection),
            status,
        })
    })
    .await
    .map_err(|e| format!("Failed to update GTA V location: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_SEQ: AtomicU64 = AtomicU64::new(0);

    struct Fixture {
        root: PathBuf,
    }

    impl Fixture {
        fn new(label: &str) -> Self {
            let n = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir().join(format!(
                "cortex-gta-folder-{label}-{}-{n}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(&root).unwrap();
            Self { root }
        }

        fn dir(&self, rel: &str) -> PathBuf {
            let path = self.root.join(rel);
            std::fs::create_dir_all(&path).unwrap();
            path
        }

        fn file(&self, rel: &str, bytes: &[u8]) -> PathBuf {
            let path = self.root.join(rel);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).unwrap();
            }
            std::fs::write(&path, bytes).unwrap();
            path
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn parses_fivem_citizenfx_ini() {
        let ini =
            "\u{feff}[Game]\r\nIVPath=D:\\Games\\Grand Theft Auto V\r\nSavedBuildNumber=3258\r\n";
        assert_eq!(
            parse_fivem_citizenfx_ini(ini),
            Some(PathBuf::from(r"D:\Games\Grand Theft Auto V"))
        );
        let quoted = "; comment\n ivpath = \"E:\\My GTA V\" \n";
        assert_eq!(
            parse_fivem_citizenfx_ini(quoted),
            Some(PathBuf::from(r"E:\My GTA V"))
        );
        assert_eq!(parse_fivem_citizenfx_ini("[Game]\nOther=1\n"), None);
    }

    #[test]
    fn parses_steam_libraryfolders_vdf() {
        let vdf = r#"
"libraryfolders"
{
    "0"
    {
        "path"      "C:\\Program Files (x86)\\Steam"
    }
    "1"
    {
        "path"      "D:\\SteamLibrary"
    }
}
"#;
        assert_eq!(
            parse_steam_library_folders_vdf(vdf),
            vec![
                PathBuf::from(r"C:\Program Files (x86)\Steam"),
                PathBuf::from(r"D:\SteamLibrary"),
            ]
        );
    }

    #[test]
    fn parses_epic_manifest() {
        let manifest =
            r#"{"DisplayName":"Grand Theft Auto V","InstallLocation":"E:\\Epic Games\\GTAV"}"#;
        assert_eq!(
            parse_epic_manifest_install_location(manifest),
            Some(PathBuf::from(r"E:\Epic Games\GTAV"))
        );
        assert_eq!(parse_epic_manifest_install_location("{invalid"), None);
    }

    #[test]
    fn accepts_valid_legacy_folder_and_exe_file() {
        let fixture = Fixture::new("valid");
        let gta = fixture.dir("Grand Theft Auto V");
        let exe = fixture.file("Grand Theft Auto V/GTA5.exe", b"mz");
        let detected = DetectedInstalls::default();

        let from_dir = inspect_candidate(&gta.display().to_string(), &detected);
        assert_eq!(from_dir.kind, "valid");
        assert!(from_dir.resolved_path.is_some());

        let from_exe = inspect_candidate(&exe.display().to_string(), &detected);
        assert_eq!(from_exe.kind, "valid");
        assert_eq!(from_exe.resolved_path, from_dir.resolved_path);
    }

    #[test]
    fn rejects_enhanced_folder_and_suggests_detected_legacy() {
        let fixture = Fixture::new("enhanced");
        let enhanced = fixture.dir("GTAVEnhanced");
        fixture.file("GTAVEnhanced/GTA5_Enhanced.exe", b"mz");
        let legacy = fixture.dir("GTAV");
        fixture.file("GTAV/GTA5.exe", b"mz");

        let detected = DetectedInstalls {
            legacy: Some((legacy.clone(), "Steam".to_string())),
            enhanced: Some(enhanced.clone()),
        };

        let result = inspect_candidate(&enhanced.display().to_string(), &detected);
        assert_eq!(result.kind, "enhanced");
        assert!(result.suggested_path.is_some());
    }

    #[test]
    fn detects_subfolder_and_suggests_parent() {
        let fixture = Fixture::new("subfolder");
        let gta = fixture.dir("Grand Theft Auto V");
        fixture.file("Grand Theft Auto V/GTA5.exe", b"mz");
        let sub = fixture.dir("Grand Theft Auto V/x64/audio");
        let detected = DetectedInstalls::default();

        let result = inspect_candidate(&sub.display().to_string(), &detected);
        assert_eq!(result.kind, "subfolder");
        assert_eq!(
            result.suggested_path.as_deref(),
            Some(display_clean(&normalize_existing_dir(&gta)).as_str())
        );
    }

    #[test]
    fn detects_parent_folder_containing_gta_child() {
        let fixture = Fixture::new("parent");
        let games = fixture.dir("Games");
        let gta = fixture.dir("Games/Grand Theft Auto V");
        fixture.file("Games/Grand Theft Auto V/GTA5.exe", b"mz");
        let detected = DetectedInstalls::default();

        let result = inspect_candidate(&games.display().to_string(), &detected);
        assert_eq!(result.kind, "parent_folder");
        assert_eq!(
            result.suggested_path.as_deref(),
            Some(display_clean(&normalize_existing_dir(&gta)).as_str())
        );
    }

    #[test]
    fn detects_fivem_folder_and_reads_ivpath() {
        let fixture = Fixture::new("fivem");
        let gta = fixture.dir("GTAV");
        fixture.file("GTAV/GTA5.exe", b"mz");
        let fivem = fixture.dir("FiveM.app");
        fixture.file("FiveM.app/FiveM.exe", b"mz");
        fixture.file(
            "FiveM.app/CitizenFX.ini",
            format!("[Game]\nIVPath={}\n", gta.display()).as_bytes(),
        );
        let detected = DetectedInstalls::default();

        let result = inspect_candidate(&fivem.display().to_string(), &detected);
        assert_eq!(result.kind, "fivem");
        assert_eq!(
            result.suggested_path.as_deref(),
            Some(display_clean(&normalize_existing_dir(&gta)).as_str())
        );
    }

    #[test]
    fn rejects_relative_and_traversal_paths() {
        let detected = DetectedInstalls::default();
        assert_eq!(
            inspect_candidate("relative/path", &detected).kind,
            "invalid_path"
        );
        assert_eq!(
            inspect_candidate(r"C:\Games\..\GTAV", &detected).kind,
            "invalid_path"
        );
    }

    #[test]
    fn build_status_covers_all_states() {
        let fixture = Fixture::new("status");
        let legacy = fixture.dir("GTAV");
        fixture.file("GTAV/GTA5.exe", b"mz");
        let enhanced = fixture.dir("GTAVEnhanced");
        fixture.file("GTAVEnhanced/GTA5_Enhanced.exe", b"mz");

        let empty = DetectedInstalls::default();
        assert_eq!(build_status(None, &empty, true).status, "missing");

        let enhanced_only = DetectedInstalls {
            legacy: None,
            enhanced: Some(enhanced.clone()),
        };
        assert_eq!(
            build_status(None, &enhanced_only, true).status,
            "enhanced_only"
        );

        let auto = DetectedInstalls {
            legacy: Some((legacy.clone(), "Steam".to_string())),
            enhanced: None,
        };
        let detected_status = build_status(None, &auto, true);
        assert_eq!(detected_status.status, "detected");
        assert_eq!(detected_status.detected_source.as_deref(), Some("Steam"));

        let configured_status = build_status(Some(legacy.clone()), &empty, true);
        assert_eq!(configured_status.status, "configured");
        assert!(configured_status.active_path.is_some());

        let invalid_status = build_status(Some(fixture.root.join("gone")), &auto, true);
        assert_eq!(invalid_status.status, "invalid");
        assert!(invalid_status.active_path.is_none());
        assert!(invalid_status.detected_path.is_some());
    }
}
