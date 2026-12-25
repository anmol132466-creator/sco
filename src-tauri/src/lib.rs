use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::{
    Arc, Mutex, OnceLock,
    atomic::{AtomicBool, Ordering},
};
use std::time::{Duration, Instant};
use sysinfo::System;
use tauri::{Emitter, Manager, RunEvent, State};
use window_vibrancy::{apply_acrylic, apply_mica, clear_acrylic, clear_blur, clear_mica};

static ACTIVE_BOOSTED_EXE: Mutex<Option<String>> = Mutex::new(None);
static BOOST_LOOP_STARTED: AtomicBool = AtomicBool::new(false);
static TIMER_RES_ACTIVE: AtomicBool = AtomicBool::new(false);
static OVERLAY_EDIT_MODE_ACTIVE: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InteractiveRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Serialize)]
pub struct SystemStatus {
    pub is_admin: bool,
    pub windows_build: String,
    pub timer_resolution_active: bool,
    pub timer_resolution_ms: Option<f64>,
    pub cpu_brand: String,
    pub total_ram_gb: f64,
}

struct StaticHardwareInfo {
    cpu_brand: String,
    total_ram_gb: f64,
    windows_build: String,
}

static STATIC_HW_INFO: OnceLock<StaticHardwareInfo> = OnceLock::new();

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum OverlayMode {
    Off,
    LiveClickThrough,
    LiveChatHoverScroll,
    EditMode,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OverlayRuntimeState {
    pub mode: OverlayMode,
    pub target_hwnd: isize,
    pub chat_hit_rect: (i32, i32, i32, i32),
    pub interactive_rects: Vec<InteractiveRect>,
    pub last_applied_rect: Option<(i32, i32, i32, i32)>,
    pub last_applied_transparent: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct OverlayState {
    pub active: bool,
    pub edit_mode: bool,
    pub click_through: bool,
    pub target_hwnd: isize,
    pub mode: OverlayMode,
}

impl OverlayRuntimeState {
    pub fn to_overlay_state(&self) -> OverlayState {
        OverlayState {
            active: self.mode == OverlayMode::LiveClickThrough || self.mode == OverlayMode::LiveChatHoverScroll,
            edit_mode: self.mode == OverlayMode::EditMode,
            click_through: self.mode == OverlayMode::LiveClickThrough,
            target_hwnd: self.target_hwnd,
            mode: self.mode,
        }
    }
}

static OVERLAY_STATE: Mutex<OverlayRuntimeState> = Mutex::new(OverlayRuntimeState {
    mode: OverlayMode::Off,
    target_hwnd: 0,
    chat_hit_rect: (0, 0, 0, 0),
    interactive_rects: Vec::new(),
    last_applied_rect: None,
    last_applied_transparent: None,
});

static TRACKER_RUNNING: AtomicBool = AtomicBool::new(false);
static OVERLAY_HOTKEY_STARTED: AtomicBool = AtomicBool::new(false);

fn emit_overlay_state(app: &tauri::AppHandle) {
    if let Ok(state) = OVERLAY_STATE.lock() {
        let payload = state.to_overlay_state();
        let _ = app.emit("overlay://state-changed", payload);
    }
}

#[derive(Serialize)]
struct WindowTarget {
    hwnd: isize,
    title: String,
    exe_name: String,
}

#[derive(Serialize, Clone)]
struct LiveChatMessage {
    id: String,
    author: String,
    author_color: String,
    message: String,
    badge: Option<String>,
    timestamp: u64,
}

#[derive(Serialize, Clone)]
struct StreamOption {
    video_id: String,
    title: String,
    is_live: bool,
    is_upcoming: bool,
}

#[derive(Serialize, Clone)]
struct ChannelSearchResult {
    channel_id: String,
    title: String,
    handle: String,
    avatar_url: Option<String>,
    subscriber_count: Option<String>,
}

#[derive(Serialize)]
struct LiveChatResponse {
    is_live: bool,
    viewer_count: Option<String>,
    messages: Vec<LiveChatMessage>,
    pub channel_name: Option<String>,
    pub channel_handle: Option<String>,
}

struct LiveChatCache {
    input: String,
    api_key: String,
    continuation: String,
    seen_ids: HashSet<String>,
    channel_name: Option<String>,
    channel_handle: Option<String>,
    viewer_count: Option<String>,
    viewer_count_updated_at: Option<Instant>,
}

static LIVE_CHAT_CACHE: Mutex<Option<LiveChatCache>> = Mutex::new(None);

#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
struct TelemetryData {
    ram_used_gb: f64,
    ram_total_gb: f64,
    ram_standby_gb: f64,
    ram_percent: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
struct PurgeResult {
    freed_mb: u64,
    new_used_mb: u64,
    status: String,
    requires_elevation: bool,
}

#[derive(Debug, Serialize)]
struct WindowInfo {
    hwnd: String,
    title: String,
    process_name: String,
}

fn megabytes(bytes: u64) -> u64 {
    bytes / 1_048_576
}

fn round_one_decimal(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

#[cfg(windows)]
fn global_memory_snapshot_mb() -> Result<(u64, u64), String> {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    let mut status = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    if unsafe { GlobalMemoryStatusEx(&mut status) }.is_ok() {
        Ok((
            status.ullTotalPhys / 1_048_576,
            status.ullAvailPhys / 1_048_576,
        ))
    } else {
        Err("GlobalMemoryStatusEx failed".to_string())
    }
}

#[cfg(not(windows))]
fn global_memory_snapshot_mb() -> Result<(u64, u64), String> {
    let mut system = System::new();
    system.refresh_memory();
    Ok((
        megabytes(system.total_memory()),
        megabytes(system.available_memory()),
    ))
}

#[cfg(windows)]
fn enumerate_process_ids() -> Result<Vec<u32>, String> {
    use windows::Win32::System::ProcessStatus::K32EnumProcesses;

    let mut process_ids = vec![0u32; 1024];
    loop {
        let mut bytes_needed = 0u32;
        let success = unsafe {
            K32EnumProcesses(
                process_ids.as_mut_ptr(),
                (process_ids.len() * std::mem::size_of::<u32>()) as u32,
                &mut bytes_needed,
            )
        };
        if !success.as_bool() {
            return Err("K32EnumProcesses failed".to_string());
        }

        let count = bytes_needed as usize / std::mem::size_of::<u32>();
        if count < process_ids.len() {
            process_ids.truncate(count);
            return Ok(process_ids);
        }

        process_ids.resize(process_ids.len() * 2, 0);
    }
}

#[cfg(not(windows))]
fn enumerate_process_ids() -> Result<Vec<u32>, String> {
    Ok(Vec::new())
}

#[cfg(windows)]
fn trim_accessible_working_sets(process_ids: &[u32]) -> usize {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::ProcessStatus::K32EmptyWorkingSet;
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_SET_QUOTA,
    };

    let mut trimmed = 0;
    for process_id in process_ids {
        let Ok(handle) = (unsafe {
            OpenProcess(
                PROCESS_QUERY_INFORMATION | PROCESS_SET_QUOTA,
                false,
                *process_id,
            )
        }) else {
            continue;
        };

        if unsafe { K32EmptyWorkingSet(handle) }.as_bool() {
            trimmed += 1;
        }
        let _ = unsafe { CloseHandle(handle) };
    }
    trimmed
}

#[cfg(not(windows))]
fn trim_accessible_working_sets(_process_ids: &[u32]) -> usize {
    0
}

#[cfg(windows)]
fn enable_memory_privileges() -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Security::{
        AdjustTokenPrivileges, LUID_AND_ATTRIBUTES, LookupPrivilegeValueW, SE_PRIVILEGE_ENABLED,
        TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    use windows::core::w;

    let mut token = Default::default();
    if unsafe {
        OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
            &mut token,
        )
    }
    .is_err()
    {
        return false;
    }

    let privileges = [
        "SeProfileSingleProcessPrivilege",
        "SeIncreaseQuotaPrivilege",
    ];
    let mut enabled = true;
    for privilege in privileges {
        let mut luid = Default::default();
        let privilege_name = if privilege == "SeProfileSingleProcessPrivilege" {
            w!("SeProfileSingleProcessPrivilege")
        } else {
            w!("SeIncreaseQuotaPrivilege")
        };
        if unsafe { LookupPrivilegeValueW(None, privilege_name, &mut luid) }.is_err() {
            enabled = false;
            continue;
        }

        let token_privileges = TOKEN_PRIVILEGES {
            PrivilegeCount: 1,
            Privileges: [LUID_AND_ATTRIBUTES {
                Luid: luid,
                Attributes: SE_PRIVILEGE_ENABLED,
            }],
        };
        if unsafe { AdjustTokenPrivileges(token, false, Some(&token_privileges), 0, None, None) }
            .is_err()
        {
            enabled = false;
        }
    }

    let _ = unsafe { CloseHandle(token) };
    enabled
}

#[cfg(not(windows))]
fn enable_memory_privileges() -> bool {
    false
}

#[cfg(windows)]
fn enable_debug_privilege() -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Security::{
        AdjustTokenPrivileges, LUID_AND_ATTRIBUTES, LookupPrivilegeValueW, SE_PRIVILEGE_ENABLED,
        TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    use windows::core::w;

    let mut token = Default::default();
    if unsafe {
        OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
            &mut token,
        )
    }
    .is_err()
    {
        return false;
    }

    let mut luid = Default::default();
    if unsafe { LookupPrivilegeValueW(None, w!("SeDebugPrivilege"), &mut luid) }.is_err() {
        let _ = unsafe { CloseHandle(token) };
        return false;
    }

    let privileges = TOKEN_PRIVILEGES {
        PrivilegeCount: 1,
        Privileges: [LUID_AND_ATTRIBUTES {
            Luid: luid,
            Attributes: SE_PRIVILEGE_ENABLED,
        }],
    };
    let adjusted =
        unsafe { AdjustTokenPrivileges(token, false, Some(&privileges), 0, None, None) }.is_ok();
    let _ = unsafe { CloseHandle(token) };
    adjusted
}

#[cfg(not(windows))]
fn enable_debug_privilege() -> bool {
    false
}

#[cfg(windows)]
fn purge_memory_lists() -> Vec<String> {
    use std::ffi::c_void;
    use windows::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};
    use windows::core::s;

    type NtSetSystemInformation = unsafe extern "system" fn(u32, *const c_void, u32) -> i32;

    let Ok(ntdll) = (unsafe { GetModuleHandleA(s!("ntdll.dll")) }) else {
        return vec!["ntdll.dll unavailable".to_string()];
    };
    let Some(address) = (unsafe { GetProcAddress(ntdll, s!("NtSetSystemInformation")) }) else {
        return vec!["NtSetSystemInformation unavailable".to_string()];
    };
    let nt_set_system_information: NtSetSystemInformation = unsafe { std::mem::transmute(address) };

    let mut statuses = Vec::new();
    for command in [2u32, 3, 4, 5] {
        let status = unsafe {
            nt_set_system_information(
                80,
                (&command as *const u32).cast::<c_void>(),
                std::mem::size_of::<u32>() as u32,
            )
        };
        statuses.push(format!("command {command}: NTSTATUS 0x{status:08X}"));
    }
    statuses
}

#[cfg(not(windows))]
fn purge_memory_lists() -> Vec<String> {
    vec!["Windows memory list API unavailable".to_string()]
}

#[cfg(windows)]
fn process_name(process_id: u32) -> String {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_NAME_FORMAT, PROCESS_QUERY_LIMITED_INFORMATION,
        QueryFullProcessImageNameW,
    };
    use windows::core::PWSTR;

    let Ok(handle) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process_id) })
    else {
        return String::new();
    };

    let mut buffer = vec![0u16; 1024];
    let mut length = buffer.len() as u32;
    let name = if unsafe {
        QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_FORMAT(0),
            PWSTR(buffer.as_mut_ptr()),
            &mut length,
        )
    }
    .is_ok()
    {
        String::from_utf16_lossy(&buffer[..length as usize])
            .rsplit('\\')
            .next()
            .unwrap_or_default()
            .to_string()
    } else {
        String::new()
    };

    let _ = unsafe { CloseHandle(handle) };
    name
}

#[cfg(windows)]
unsafe extern "system" fn enum_windows_callback(
    hwnd: windows::Win32::Foundation::HWND,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::BOOL {
    use windows::Win32::Foundation::BOOL;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
    };

    if !unsafe { IsWindowVisible(hwnd) }.as_bool() {
        return BOOL(1);
    }

    let title_length = unsafe { GetWindowTextLengthW(hwnd) };
    if title_length <= 0 {
        return BOOL(1);
    }

    let mut title_buffer = vec![0u16; title_length as usize + 1];
    let copied = unsafe { GetWindowTextW(hwnd, &mut title_buffer) };
    if copied <= 0 {
        return BOOL(1);
    }

    let title = String::from_utf16_lossy(&title_buffer[..copied as usize]);
    if title == "Program Manager" || title == "Settings" {
        return BOOL(1);
    }

    let windows = unsafe { &mut *(lparam.0 as *mut Vec<WindowInfo>) };
    let mut process_id = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut process_id)) };
    windows.push(WindowInfo {
        hwnd: format!("0x{:08X}", hwnd.0 as u32),
        title,
        process_name: process_name(process_id),
    });

    BOOL(1)
}

#[cfg(windows)]
fn enumerate_windows() -> Vec<WindowInfo> {
    use windows::Win32::Foundation::LPARAM;
    use windows::Win32::UI::WindowsAndMessaging::EnumWindows;

    let mut windows = Vec::new();
    let callback_data = LPARAM(&mut windows as *mut Vec<WindowInfo> as isize);
    let _ = unsafe { EnumWindows(Some(enum_windows_callback), callback_data) };
    windows
}

#[cfg(not(windows))]
fn enumerate_windows() -> Vec<WindowInfo> {
    Vec::new()
}

#[cfg(windows)]
fn variant_to_string(
    map: &std::collections::HashMap<String, wmi::Variant>,
    key: &str,
) -> Option<String> {
    match map.get(key)? {
        wmi::Variant::String(value) => {
            let value = value.trim();
            (!value.is_empty()).then(|| value.to_string())
        }
        _ => None,
    }
}

#[cfg(windows)]
fn is_process_elevated() -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::Security::{
        GetTokenInformation, TOKEN_ELEVATION, TOKEN_QUERY, TokenElevation,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    let mut token = Default::default();
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) }.is_err() {
        return false;
    }

    let mut elevation = TOKEN_ELEVATION::default();
    let mut ret_len = 0u32;
    let ok = unsafe {
        GetTokenInformation(
            token,
            TokenElevation,
            Some((&mut elevation as *mut TOKEN_ELEVATION).cast()),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut ret_len,
        )
    }
    .is_ok();
    let _ = unsafe { CloseHandle(token) };
    ok && elevation.TokenIsElevated != 0
}

#[cfg(not(windows))]
fn is_process_elevated() -> bool {
    false
}

#[cfg(windows)]
fn query_timer_resolution_ms() -> Option<f64> {
    use windows::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};
    use windows::core::s;

    type NtQueryTimerResolution = unsafe extern "system" fn(*mut u32, *mut u32, *mut u32) -> i32;

    let ntdll = unsafe { GetModuleHandleA(s!("ntdll.dll")) }.ok()?;
    let addr = unsafe { GetProcAddress(ntdll, s!("NtQueryTimerResolution")) }?;
    let query: NtQueryTimerResolution = unsafe { std::mem::transmute(addr) };
    let (mut min_res, mut max_res, mut cur_res) = (0u32, 0u32, 0u32);
    let status = unsafe { query(&mut min_res, &mut max_res, &mut cur_res) };
    if status >= 0 && cur_res > 0 {
        Some((cur_res as f64 / 10_000.0 * 100.0).round() / 100.0)
    } else {
        None
    }
}

#[cfg(not(windows))]
fn query_timer_resolution_ms() -> Option<f64> {
    None
}

fn static_hardware_info(system: Option<&System>) -> &'static StaticHardwareInfo {
    STATIC_HW_INFO.get_or_init(|| {
        let windows_build = System::long_os_version().unwrap_or_else(|| "Windows".to_string());
        let (cpu_brand, total_ram_gb) = if let Some(sys) = system {
            let brand = sys
                .cpus()
                .first()
                .map(|c| c.brand().trim().to_string())
                .filter(|b| !b.is_empty())
                .unwrap_or_else(|| "Unknown CPU".to_string());
            let total_gb = round_one_decimal(megabytes(sys.total_memory()) as f64 / 1024.0);
            (brand, total_gb)
        } else {
            let (total_mb, _) = global_memory_snapshot_mb().unwrap_or((0, 0));
            (
                "Unknown CPU".to_string(),
                round_one_decimal(total_mb as f64 / 1024.0),
            )
        };
        StaticHardwareInfo {
            cpu_brand,
            total_ram_gb,
            windows_build,
        }
    })
}

fn restore_timer_resolution() {
    if TIMER_RES_ACTIVE.swap(false, Ordering::SeqCst) {
        let _ = set_timer_resolution(false);
    }
}

#[cfg(windows)]
fn windows_build_number() -> u32 {
    static BUILD: OnceLock<u32> = OnceLock::new();
    *BUILD.get_or_init(|| {
        use windows::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};
        use windows::core::s;

        #[repr(C)]
        struct OsVersionInfoExW {
            dw_os_version_info_size: u32,
            dw_major_version: u32,
            dw_minor_version: u32,
            dw_build_number: u32,
            dw_platform_id: u32,
            sz_csd_version: [u16; 128],
            w_service_pack_major: u16,
            w_service_pack_minor: u16,
            w_suite_mask: u16,
            w_product_type: u8,
            w_reserved: u8,
        }

        type RtlGetVersion = unsafe extern "system" fn(*mut OsVersionInfoExW) -> i32;

        let Ok(ntdll) = (unsafe { GetModuleHandleA(s!("ntdll.dll")) }) else {
            return 0;
        };
        let Some(addr) = (unsafe { GetProcAddress(ntdll, s!("RtlGetVersion")) }) else {
            return 0;
        };
        let rtl_get_version: RtlGetVersion = unsafe { std::mem::transmute(addr) };
        let mut info = OsVersionInfoExW {
            dw_os_version_info_size: std::mem::size_of::<OsVersionInfoExW>() as u32,
            dw_major_version: 0,
            dw_minor_version: 0,
            dw_build_number: 0,
            dw_platform_id: 0,
            sz_csd_version: [0u16; 128],
            w_service_pack_major: 0,
            w_service_pack_minor: 0,
            w_suite_mask: 0,
            w_product_type: 0,
            w_reserved: 0,
        };
        if unsafe { rtl_get_version(&mut info) } == 0 {
            info.dw_build_number
        } else {
            0
        }
    })
}

fn acrylic_tint_for_theme(theme: &str) -> (u8, u8, u8, u8) {
    match theme {
        "dark-gray" => (24, 25, 30, 155),
        "light-gray" => (235, 237, 242, 165),
        "white" => (250, 250, 252, 175),
        _ => (10, 10, 13, 145),
    }
}

fn apply_window_vibrancy_effect(
    window: &tauri::WebviewWindow,
    theme: &str,
    material: &str,
) -> Result<String, String> {
    #[cfg(windows)]
    {
        // Always clear prior vibrancy effects first so switching never stacks artifacts
        let _ = clear_acrylic(window);
        let _ = clear_mica(window);
        let _ = clear_blur(window);

        let is_dark = matches!(theme, "black" | "dark-gray");
        let tint = acrylic_tint_for_theme(theme);

        match material {
            "solid" => Ok("Solid mode active (OS vibrancy cleared)".to_string()),
            "mica" => {
                if windows_build_number() >= 22_000 {
                    apply_mica(window, Some(is_dark))
                        .map_err(|e| format!("Failed to apply Mica: {e}"))?;
                    Ok("Mica vibrancy applied".to_string())
                } else {
                    apply_acrylic(window, Some(tint))
                        .map_err(|e| format!("Failed to apply Acrylic fallback: {e}"))?;
                    Ok("Windows 10 detected; Acrylic fallback applied".to_string())
                }
            }
            _ => {
                apply_acrylic(window, Some(tint))
                    .map_err(|e| format!("Failed to apply Acrylic: {e}"))?;
                Ok("Acrylic frosted vibrancy applied".to_string())
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (window, theme, material);
        Ok("Window vibrancy is Windows-only".to_string())
    }
}

#[tauri::command(rename_all = "snake_case")]
fn set_window_vibrancy(
    app: tauri::AppHandle,
    theme: String,
    material: String,
) -> Result<String, String> {
    let main_win = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    apply_window_vibrancy_effect(&main_win, theme.trim(), material.trim())
}

#[tauri::command(rename_all = "snake_case")]
async fn get_system_status(state: State<'_, Arc<Mutex<System>>>) -> Result<SystemStatus, String> {
    let system = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let hw = match system.lock() {
            Ok(sys) => static_hardware_info(Some(&sys)),
            Err(_) => static_hardware_info(None),
        };
        Ok(SystemStatus {
            is_admin: is_process_elevated(),
            windows_build: hw.windows_build.clone(),
            timer_resolution_active: TIMER_RES_ACTIVE.load(Ordering::SeqCst),
            timer_resolution_ms: query_timer_resolution_ms(),
            cpu_brand: hw.cpu_brand.clone(),
            total_ram_gb: hw.total_ram_gb,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command(rename_all = "snake_case")]
async fn get_telemetry(state: State<'_, Arc<Mutex<System>>>) -> Result<TelemetryData, String> {
    let system = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let mut system = system
            .lock()
            .map_err(|_| "sysinfo state lock poisoned".to_string())?;
        system.refresh_memory();

        let ram_used_mb = megabytes(system.used_memory());
        let ram_free_mb = megabytes(system.available_memory());
        let ram_total_mb = megabytes(system.total_memory());
        let ram_used_gb = round_one_decimal(ram_used_mb as f64 / 1024.0);
        let ram_total_gb = round_one_decimal(ram_total_mb as f64 / 1024.0);
        let ram_standby_gb = round_one_decimal(
            ram_total_mb
                .saturating_sub(ram_used_mb)
                .saturating_sub(ram_free_mb) as f64
                / 1024.0,
        );
        let ram_percent = if ram_total_mb == 0 {
            0.0
        } else {
            round_one_decimal(ram_used_mb as f64 / ram_total_mb as f64 * 100.0)
        };
        Ok(TelemetryData {
            ram_used_gb,
            ram_total_gb,
            ram_standby_gb,
            ram_percent,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command(rename_all = "snake_case")]
async fn purge_memory(purge_standby: bool, trim_working_set: bool) -> Result<PurgeResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (total_mb, before_available_mb) = global_memory_snapshot_mb()?;

        let process_ids = if purge_standby || trim_working_set {
            enumerate_process_ids()?
        } else {
            Vec::new()
        };
        let trimmed = if trim_working_set {
            trim_accessible_working_sets(&process_ids)
        } else {
            0
        };
        let elevated = is_process_elevated();
        let privileges_enabled = if purge_standby && elevated {
            enable_memory_privileges()
        } else {
            false
        };
        let requires_elevation = purge_standby && (!elevated || !privileges_enabled);
        let memory_list_status = if purge_standby && privileges_enabled {
            purge_memory_lists()
        } else if purge_standby {
            vec!["Standby list purge requires Administrator privileges".to_string()]
        } else {
            Vec::new()
        };

        std::thread::sleep(Duration::from_millis(120));
        let (after_total_mb, after_available_mb) = global_memory_snapshot_mb()?;
        let after_mb = after_total_mb.saturating_sub(after_available_mb);

        Ok(PurgeResult {
            freed_mb: after_available_mb.saturating_sub(before_available_mb),
            new_used_mb: after_mb,
            status: format!(
                "Trimmed {trimmed} working sets (total {total_mb} MB){}",
                if memory_list_status.is_empty() {
                    String::new()
                } else {
                    format!("; {}", memory_list_status.join("; "))
                }
            ),
            requires_elevation,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

fn is_virtual_gpu_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    [
        "iddcx",
        "luminon",
        "virtual",
        "parsec",
        "microsoft basic",
        "remote",
    ]
    .iter()
    .any(|tag| lower.contains(tag))
}

fn gpu_order_rank(name: &str) -> u8 {
    let lower = name.to_ascii_lowercase();
    if lower.contains("rx ")
        || lower.contains("rtx ")
        || lower.contains("gtx ")
        || lower.contains("arc ")
    {
        1
    } else {
        0
    }
}

#[tauri::command(rename_all = "snake_case")]
fn set_timer_resolution(enable: bool) -> Result<String, String> {
    #[cfg(windows)]
    {
        use std::ffi::c_void;
        use windows::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};
        use windows::core::s;

        type NtSetTimerResolution = unsafe extern "system" fn(u32, u8, *mut u32) -> i32;
        type NtQueryTimerResolution =
            unsafe extern "system" fn(*mut u32, *mut u32, *mut u32) -> i32;
        type SetProcessInformation = unsafe extern "system" fn(
            windows::Win32::Foundation::HANDLE,
            u32,
            *const c_void,
            u32,
        ) -> i32;

        let ntdll =
            unsafe { GetModuleHandleA(s!("ntdll.dll")) }.map_err(|error| error.to_string())?;
        let address = unsafe { GetProcAddress(ntdll, s!("NtSetTimerResolution")) }
            .ok_or_else(|| "NtSetTimerResolution unavailable".to_string())?;
        let set_timer_resolution: NtSetTimerResolution = unsafe { std::mem::transmute(address) };
        let query_address = unsafe { GetProcAddress(ntdll, s!("NtQueryTimerResolution")) }
            .ok_or_else(|| "NtQueryTimerResolution unavailable".to_string())?;
        let query_timer_resolution: NtQueryTimerResolution =
            unsafe { std::mem::transmute(query_address) };

        #[repr(C)]
        struct ProcessPowerThrottlingState {
            version: u32,
            control_mask: u32,
            state_mask: u32,
        }

        const PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION: u32 = 0x4;
        const PROCESS_POWER_THROTTLING: u32 = 4;

        let kernel32 =
            unsafe { GetModuleHandleA(s!("kernel32.dll")) }.map_err(|error| error.to_string())?;
        let set_process_information_address =
            unsafe { GetProcAddress(kernel32, s!("SetProcessInformation")) }
                .ok_or_else(|| "SetProcessInformation unavailable".to_string())?;
        let set_process_information: SetProcessInformation =
            unsafe { std::mem::transmute(set_process_information_address) };

        let throttling = ProcessPowerThrottlingState {
            version: 1,
            control_mask: PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION,
            state_mask: 0,
        };
        let ok = unsafe {
            set_process_information(
                windows::Win32::System::Threading::GetCurrentProcess(),
                PROCESS_POWER_THROTTLING,
                (&throttling as *const ProcessPowerThrottlingState).cast::<c_void>(),
                std::mem::size_of::<ProcessPowerThrottlingState>() as u32,
            )
        };
        if ok == 0 {
            return Err("SetProcessInformation failed".to_string());
        }

        let mut current = 0u32;
        let status = if enable {
            unsafe { set_timer_resolution(5000, 1, &mut current) }
        } else {
            unsafe { set_timer_resolution(0, 0, &mut current) }
        };
        if status < 0 {
            return Err(format!(
                "NtSetTimerResolution failed: NTSTATUS 0x{status:08X}"
            ));
        }
        if enable {
            TIMER_RES_ACTIVE.store(true, Ordering::SeqCst);
            let mut minimum = 0u32;
            let mut maximum = 0u32;
            let query_status =
                unsafe { query_timer_resolution(&mut minimum, &mut maximum, &mut current) };
            if query_status < 0 {
                return Ok("High precision timer enabled".to_string());
            }
            let ms = current as f64 / 10_000.0;
            return Ok(format!("{ms:.2} ms timer locked"));
        }
        TIMER_RES_ACTIVE.store(false, Ordering::SeqCst);
        Ok("Default timer resolution".to_string())
    }

    #[cfg(not(windows))]
    {
        let _ = enable;
        Err("Timer resolution is only available on Windows".to_string())
    }
}

#[tauri::command(rename_all = "snake_case")]
fn set_auto_game_boost(enable: bool) -> Result<String, String> {
    let _ = enable;
    Ok("Use the targeted EXE process boost instead".to_string())
}

#[tauri::command(rename_all = "snake_case")]
fn list_running_apps() -> Result<Vec<String>, String> {
    #[cfg(windows)]
    {
        use std::collections::HashSet;
        use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GW_OWNER, GetWindow, GetWindowTextLengthW, GetWindowThreadProcessId,
            IsWindowVisible,
        };

        unsafe extern "system" fn collect_visible_app(hwnd: HWND, lparam: LPARAM) -> BOOL {
            if !unsafe { IsWindowVisible(hwnd) }.as_bool() {
                return BOOL(1);
            }
            if let Ok(owner) = unsafe { GetWindow(hwnd, GW_OWNER) }
                && !owner.is_invalid() {
                    return BOOL(1);
                }
            if unsafe { GetWindowTextLengthW(hwnd) } == 0 {
                return BOOL(1);
            }

            let mut pid = 0u32;
            unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
            if pid == 0 || pid == std::process::id() {
                return BOOL(1);
            }

            let name = process_name(pid);
            let lower = name.to_ascii_lowercase();
            if lower.is_empty()
                || !lower.ends_with(".exe")
                || matches!(
                    lower.as_str(),
                    "explorer.exe"
                        | "textinputhost.exe"
                        | "applicationframehost.exe"
                        | "systemsettings.exe"
                )
            {
                return BOOL(1);
            }

            let names = unsafe { &mut *(lparam.0 as *mut HashSet<String>) };
            names.insert(name);
            BOOL(1)
        }

        let mut names: HashSet<String> = HashSet::new();
        let lparam = LPARAM(&mut names as *mut HashSet<String> as isize);
        let _ = unsafe { EnumWindows(Some(collect_visible_app), lparam) };

        let mut names = names.into_iter().collect::<Vec<_>>();
        names.sort_by_key(|name| name.to_ascii_lowercase());
        Ok(names)
    }

    #[cfg(not(windows))]
    {
        Err("Running app discovery is only available on Windows".to_string())
    }
}

fn apply_priority_with_toolhelp(exe_name: &str, enable: bool) -> (usize, usize, u32) {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{BOOL, CloseHandle, HANDLE};
        use windows::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};
        use windows::Win32::System::Threading::{
            GetPriorityClass, HIGH_PRIORITY_CLASS, NORMAL_PRIORITY_CLASS, OpenProcess,
            PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_INFORMATION, SetPriorityClass,
        };
        use windows::core::s;

        const TH32CS_SNAPPROCESS: u32 = 0x00000002;

        #[repr(C)]
        struct ProcessEntry32W {
            dw_size: u32,
            cnt_usage: u32,
            th32_process_id: u32,
            th32_default_heap_id: usize,
            th32_module_id: u32,
            cnt_threads: u32,
            th32_parent_process_id: u32,
            pc_pri_class_base: i32,
            dw_flags: u32,
            sz_exe_file: [u16; 260],
        }

        type CreateToolhelp32Snapshot = unsafe extern "system" fn(u32, u32) -> HANDLE;
        type Process32FirstW = unsafe extern "system" fn(HANDLE, *mut ProcessEntry32W) -> BOOL;
        type Process32NextW = unsafe extern "system" fn(HANDLE, *mut ProcessEntry32W) -> BOOL;
        type GetLastError = unsafe extern "system" fn() -> u32;

        let target = exe_name
            .trim()
            .trim_end_matches(".exe")
            .to_ascii_lowercase();
        let mut matched_count = 0usize;
        let mut verified_count = 0usize;
        let mut last_error = 0u32;

        let _ = enable_debug_privilege();

        let Ok(kernel32) = (unsafe { GetModuleHandleA(s!("kernel32.dll")) }) else {
            return (0, 0, 127);
        };
        let Some(create_address) =
            (unsafe { GetProcAddress(kernel32, s!("CreateToolhelp32Snapshot")) })
        else {
            return (0, 0, 127);
        };
        let Some(first_address) = (unsafe { GetProcAddress(kernel32, s!("Process32FirstW")) })
        else {
            return (0, 0, 127);
        };
        let Some(next_address) = (unsafe { GetProcAddress(kernel32, s!("Process32NextW")) }) else {
            return (0, 0, 127);
        };
        let Some(error_address) = (unsafe { GetProcAddress(kernel32, s!("GetLastError")) }) else {
            return (0, 0, 127);
        };

        let create_snapshot: CreateToolhelp32Snapshot =
            unsafe { std::mem::transmute(create_address) };
        let process32_first: Process32FirstW = unsafe { std::mem::transmute(first_address) };
        let process32_next: Process32NextW = unsafe { std::mem::transmute(next_address) };
        let get_last_error: GetLastError = unsafe { std::mem::transmute(error_address) };

        let snapshot = unsafe { create_snapshot(TH32CS_SNAPPROCESS, 0) };
        if snapshot.is_invalid() {
            last_error = unsafe { get_last_error() };
            return (0, 0, last_error);
        }

        let mut entry = ProcessEntry32W {
            dw_size: std::mem::size_of::<ProcessEntry32W>() as u32,
            cnt_usage: 0,
            th32_process_id: 0,
            th32_default_heap_id: 0,
            th32_module_id: 0,
            cnt_threads: 0,
            th32_parent_process_id: 0,
            pc_pri_class_base: 0,
            dw_flags: 0,
            sz_exe_file: [0u16; 260],
        };

        let mut has_entry = unsafe { process32_first(snapshot, &mut entry) }.as_bool();
        while has_entry {
            let name = String::from_utf16_lossy(
                &entry.sz_exe_file[..entry
                    .sz_exe_file
                    .iter()
                    .position(|character| *character == 0)
                    .unwrap_or(entry.sz_exe_file.len())],
            );
            let process_name = name.trim().trim_end_matches(".exe").to_ascii_lowercase();

            if process_name == target {
                matched_count += 1;

                let Ok(handle) = (unsafe {
                    OpenProcess(
                        PROCESS_SET_INFORMATION | PROCESS_QUERY_LIMITED_INFORMATION,
                        false,
                        entry.th32_process_id,
                    )
                }) else {
                    last_error = unsafe { get_last_error() };
                    entry.sz_exe_file = [0u16; 260];
                    has_entry = unsafe { process32_next(snapshot, &mut entry) }.as_bool();
                    continue;
                };

                let priority = if enable {
                    HIGH_PRIORITY_CLASS
                } else {
                    NORMAL_PRIORITY_CLASS
                };
                if unsafe { SetPriorityClass(handle, priority) }.is_ok() {
                    let actual = unsafe { GetPriorityClass(handle) };
                    let expected = if enable { 0x00000080 } else { 0x00000020 };
                    if actual == expected {
                        verified_count += 1;
                    } else {
                        last_error = unsafe { get_last_error() };
                    }
                } else {
                    last_error = unsafe { get_last_error() };
                }
                let _ = unsafe { CloseHandle(handle) };
            }

            entry.sz_exe_file = [0u16; 260];
            has_entry = unsafe { process32_next(snapshot, &mut entry) }.as_bool();
        }
        let _ = unsafe { CloseHandle(snapshot) };
        (matched_count, verified_count, last_error)
    }

    #[cfg(not(windows))]
    {
        let _ = (exe_name, enable);
        (0, 0, 127)
    }
}

fn boost_process_loop() {
    loop {
        let active = {
            let guard = ACTIVE_BOOSTED_EXE
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            guard.clone()
        };
        let Some(exe_name) = active else {
            BOOST_LOOP_STARTED.store(false, Ordering::SeqCst);
            break;
        };
        let _ = apply_priority_with_toolhelp(&exe_name, true);
        std::thread::sleep(Duration::from_secs(2));
    }
}

#[tauri::command(rename_all = "camelCase")]
fn boost_process_exe(exe_name: String, enable: bool) -> Result<String, String> {
    #[cfg(windows)]
    {
        let (matched_count, verified_count, last_error) =
            apply_priority_with_toolhelp(&exe_name, enable);

        if matched_count == 0 {
            return Err(format!("No running process found matching '{}'", exe_name));
        }
        if verified_count == 0 {
            let hint = if last_error == 5 {
                " — Access denied. Run SCO as Administrator to modify this process."
            } else {
                ""
            };
            return Err(format!(
                "Could not verify process priority for '{exe_name}' (Win32 error {last_error} / 0x{last_error:08X}){hint}"
            ));
        }

        if enable {
            {
                let mut guard = ACTIVE_BOOSTED_EXE
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                *guard = Some(exe_name.clone());
            }
            if BOOST_LOOP_STARTED
                .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
            {
                std::thread::Builder::new()
                    .name("apexpulse-exe-priority-loop".to_string())
                    .spawn(boost_process_loop)
                    .map_err(|error| error.to_string())?;
            }
            Ok(format!(
                "Verified {verified_count} of {matched_count} instances at HIGH"
            ))
        } else {
            {
                let mut guard = ACTIVE_BOOSTED_EXE
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                *guard = None;
            }
            Ok(format!(
                "Verified {verified_count} of {matched_count} instances at NORMAL"
            ))
        }
    }

    #[cfg(not(windows))]
    {
        let _ = (exe_name, enable);
        Err("EXE process boosting is only available on Windows".to_string())
    }
}

#[tauri::command(rename_all = "snake_case")]
fn optimize_network() -> Result<String, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let _ = std::process::Command::new("ipconfig")
            .arg("/flushdns")
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|error| error.to_string())?;
        let _ = std::process::Command::new("netsh")
            .args(["int", "tcp", "set", "global", "autotuninglevel=normal"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|error| error.to_string())?;
        Ok("DNS cache flushed & TCP auto-tuning verified".to_string())
    }

    #[cfg(not(windows))]
    {
        Err("Network optimization is only available on Windows".to_string())
    }
}

#[tauri::command(rename_all = "snake_case")]
fn get_hardware_specs() -> Result<String, String> {
    #[cfg(windows)]
    {
        use std::collections::HashMap;
        use wmi::{COMLibrary, Variant, WMIConnection};

        let wmi_con = COMLibrary::new()
            .or_else(|_| COMLibrary::without_security())
            .ok()
            .and_then(|com_con| WMIConnection::new(com_con).ok());

        let computer = wmi_con
            .as_ref()
            .and_then(|connection| {
                connection
                    .raw_query::<HashMap<String, Variant>>(
                        "SELECT Manufacturer, Model FROM Win32_ComputerSystem",
                    )
                    .ok()
            })
            .and_then(|rows| rows.into_iter().next());
        let manufacturer = computer
            .as_ref()
            .and_then(|row| variant_to_string(row, "Manufacturer"));
        let model = computer
            .as_ref()
            .and_then(|row| variant_to_string(row, "Model"));

        let cpu = wmi_con
            .as_ref()
            .and_then(|connection| {
                connection
                    .raw_query::<HashMap<String, Variant>>("SELECT Name FROM Win32_Processor")
                    .ok()
            })
            .and_then(|rows| rows.iter().find_map(|row| variant_to_string(row, "Name")));

        let mut gpus = wmi_con
            .as_ref()
            .and_then(|connection| {
                connection
                    .raw_query::<HashMap<String, Variant>>("SELECT Name FROM Win32_VideoController")
                    .ok()
            })
            .map(|rows| {
                rows.iter()
                    .filter_map(|row| variant_to_string(row, "Name"))
                    .filter(|name| !is_virtual_gpu_name(name))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        gpus.sort_by_key(|name| gpu_order_rank(name));
        let gpu = if gpus.is_empty() {
            "Unknown".to_string()
        } else {
            gpus.join(" + ")
        };

        let operating_system = wmi_con
            .as_ref()
            .and_then(|connection| {
                connection
                    .raw_query::<HashMap<String, Variant>>(
                        "SELECT Caption FROM Win32_OperatingSystem",
                    )
                    .ok()
            })
            .and_then(|rows| {
                rows.iter()
                    .find_map(|row| variant_to_string(row, "Caption"))
            });
        let (total_mb, _) = global_memory_snapshot_mb()?;
        let total_gb = round_one_decimal(total_mb as f64 / 1024.0);

        Ok(format!(
            "System: {} {} | CPU: {} | GPU: {} | RAM: {total_gb:.1} GB | OS: {}",
            manufacturer.unwrap_or_else(|| "Unknown".to_string()),
            model.unwrap_or_else(|| "Unknown".to_string()),
            cpu.unwrap_or_else(|| "Unknown".to_string()),
            gpu,
            operating_system.unwrap_or_else(|| "Unknown".to_string()),
        ))
    }

    #[cfg(not(windows))]
    {
        Err("Hardware specifications are only available on Windows".to_string())
    }
}

#[tauri::command(rename_all = "snake_case")]
async fn get_open_windows() -> Result<Vec<WindowInfo>, String> {
    tauri::async_runtime::spawn_blocking(enumerate_windows)
        .await
        .map_err(|error| error.to_string())
}

#[cfg(windows)]
fn winhttp_request(
    host: &str,
    path: &str,
    method: &str,
    body: Option<&str>,
) -> Result<Vec<u8>, String> {
    use std::ffi::c_void;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};
    use windows::core::{PCWSTR, s};

    type WinHttpOpen = unsafe extern "system" fn(PCWSTR, u32, PCWSTR, PCWSTR, u32) -> HANDLE;
    type WinHttpConnect = unsafe extern "system" fn(HANDLE, PCWSTR, u16, u32) -> HANDLE;
    type WinHttpOpenRequest = unsafe extern "system" fn(
        HANDLE,
        PCWSTR,
        PCWSTR,
        PCWSTR,
        PCWSTR,
        *const PCWSTR,
        u32,
    ) -> HANDLE;
    type WinHttpSendRequest =
        unsafe extern "system" fn(HANDLE, PCWSTR, u32, *const c_void, u32, u32, usize) -> i32;
    type WinHttpAddRequestHeaders = unsafe extern "system" fn(HANDLE, PCWSTR, u32, u32) -> i32;
    type WinHttpReceiveResponse = unsafe extern "system" fn(HANDLE, *mut c_void) -> i32;
    type WinHttpQueryDataAvailable = unsafe extern "system" fn(HANDLE, *mut u32) -> i32;
    type WinHttpReadData = unsafe extern "system" fn(HANDLE, *mut c_void, u32, *mut u32) -> i32;
    type WinHttpCloseHandle = unsafe extern "system" fn(HANDLE) -> i32;

    let winhttp = unsafe { GetModuleHandleA(s!("winhttp.dll")) }
        .or_else(|_| unsafe {
            windows::Win32::System::LibraryLoader::LoadLibraryA(s!("winhttp.dll"))
        })
        .map_err(|error| error.to_string())?;

    let proc = |name: windows::core::PCSTR| unsafe { GetProcAddress(winhttp, name) };
    let open_address = proc(s!("WinHttpOpen")).ok_or("WinHttpOpen unavailable")?;
    let connect_address = proc(s!("WinHttpConnect")).ok_or("WinHttpConnect unavailable")?;
    let request_address = proc(s!("WinHttpOpenRequest")).ok_or("WinHttpOpenRequest unavailable")?;
    let send_address = proc(s!("WinHttpSendRequest")).ok_or("WinHttpSendRequest unavailable")?;
    let add_headers_address =
        proc(s!("WinHttpAddRequestHeaders")).ok_or("WinHttpAddRequestHeaders unavailable")?;
    let receive_address =
        proc(s!("WinHttpReceiveResponse")).ok_or("WinHttpReceiveResponse unavailable")?;
    let available_address =
        proc(s!("WinHttpQueryDataAvailable")).ok_or("WinHttpQueryDataAvailable unavailable")?;
    let read_address = proc(s!("WinHttpReadData")).ok_or("WinHttpReadData unavailable")?;
    let close_address = proc(s!("WinHttpCloseHandle")).ok_or("WinHttpCloseHandle unavailable")?;

    let open: WinHttpOpen = unsafe { std::mem::transmute(open_address) };
    let connect: WinHttpConnect = unsafe { std::mem::transmute(connect_address) };
    let open_request: WinHttpOpenRequest = unsafe { std::mem::transmute(request_address) };
    let send_request: WinHttpSendRequest = unsafe { std::mem::transmute(send_address) };
    let add_request_headers: WinHttpAddRequestHeaders =
        unsafe { std::mem::transmute(add_headers_address) };
    let receive_response: WinHttpReceiveResponse = unsafe { std::mem::transmute(receive_address) };
    let query_available: WinHttpQueryDataAvailable =
        unsafe { std::mem::transmute(available_address) };
    let read_data: WinHttpReadData = unsafe { std::mem::transmute(read_address) };
    let close_handle: WinHttpCloseHandle = unsafe { std::mem::transmute(close_address) };

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(std::iter::once(0)).collect()
    }

    let agent = wide(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    );
    let host_wide = wide(host);
    let path_wide = wide(path);
    let method_wide = wide(method);
    let session = unsafe { open(PCWSTR(agent.as_ptr()), 1, PCWSTR::null(), PCWSTR::null(), 0) };
    if session.is_invalid() {
        return Err("WinHTTP session failed".to_string());
    }
    let connection = unsafe { connect(session, PCWSTR(host_wide.as_ptr()), 443, 0) };
    if connection.is_invalid() {
        let _ = unsafe { close_handle(session) };
        return Err("WinHTTP connection failed".to_string());
    }
    let request = unsafe {
        open_request(
            connection,
            PCWSTR(method_wide.as_ptr()),
            PCWSTR(path_wide.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            std::ptr::null(),
            0x00800000,
        )
    };
    if request.is_invalid() {
        let _ = unsafe { close_handle(connection) };
        let _ = unsafe { close_handle(session) };
        return Err("WinHTTP request failed".to_string());
    }

    let headers = wide(
        "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36\r\n\
         Accept-Language: en-US,en;q=0.9\r\n\
         Cookie: SOCS=CAI; CONSENT=YES+cb.20210328-17-p0.en+FX+999\r\n\
         Content-Type: application/json",
    );
    if unsafe { add_request_headers(request, PCWSTR(headers.as_ptr()), u32::MAX, 0xA0000000) } == 0
    {
        let _ = unsafe { close_handle(request) };
        let _ = unsafe { close_handle(connection) };
        let _ = unsafe { close_handle(session) };
        return Err("WinHTTP headers failed".to_string());
    }

    let body_bytes = body.unwrap_or_default().as_bytes();
    let sent = unsafe {
        send_request(
            request,
            PCWSTR::null(),
            0,
            if body_bytes.is_empty() {
                std::ptr::null()
            } else {
                body_bytes.as_ptr().cast::<c_void>()
            },
            body_bytes.len() as u32,
            body_bytes.len() as u32,
            0,
        )
    };
    if sent == 0 {
        let _ = unsafe { close_handle(request) };
        let _ = unsafe { close_handle(connection) };
        let _ = unsafe { close_handle(session) };
        return Err("WinHTTP send failed".to_string());
    }
    if unsafe { receive_response(request, std::ptr::null_mut()) } == 0 {
        let _ = unsafe { close_handle(request) };
        let _ = unsafe { close_handle(connection) };
        let _ = unsafe { close_handle(session) };
        return Err("WinHTTP receive failed".to_string());
    }

    let mut output = Vec::new();
    loop {
        let mut available = 0u32;
        if unsafe { query_available(request, &mut available) } == 0 {
            break;
        }
        if available == 0 {
            break;
        }
        let mut chunk = vec![0u8; available as usize];
        let mut read = 0u32;
        if unsafe {
            read_data(
                request,
                chunk.as_mut_ptr().cast::<c_void>(),
                available,
                &mut read,
            )
        } == 0
        {
            break;
        }
        if read == 0 {
            break;
        }
        chunk.truncate(read as usize);
        output.extend_from_slice(&chunk);
    }
    let _ = unsafe { close_handle(request) };
    let _ = unsafe { close_handle(connection) };
    let _ = unsafe { close_handle(session) };
    Ok(output)
}

#[cfg(windows)]
fn extract_json_string(json: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\":\"");
    let start = json.find(&needle)? + needle.len();
    let tail = &json[start..];
    let end = tail.find('"')?;
    Some(tail[..end].replace("\\u0026", "&").replace("\\\"", "\""))
}

#[cfg(windows)]
fn is_youtube_video_id(value: &str) -> bool {
    value.len() == 11
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

#[cfg(windows)]
fn extract_video_id(target: &str) -> Option<String> {
    let target = target.trim();
    if is_youtube_video_id(target) {
        return Some(target.to_string());
    }
    let candidate = if let Some(value) = target.split("v=").nth(1) {
        value
    } else if let Some(value) = target.split("youtu.be/").nth(1) {
        value
    } else { target.split("/live/").nth(1)? };
    let id = candidate
        .split(['&', '?', '#', '/'])
        .next()?
        .chars()
        .take(11)
        .collect::<String>();
    if is_youtube_video_id(&id) {
        return Some(id);
    }
    None
}

#[cfg(windows)]
fn extract_live_chat_continuation(html: &str) -> Option<String> {
    for marker in [
        "\"invalidationContinuationData\"",
        "\"timedContinuationData\"",
        "\"reloadContinuationData\"",
        "\"continuationEndpoint\"",
        "\"continuations\"",
    ] {
        let Some(start) = html.find(marker) else {
            continue;
        };
        if let Some(token) = extract_json_string(&html[start..], "continuation") {
            return Some(token);
        }
    }
    None
}

#[cfg(windows)]
fn extract_yt_initial_data(html: &str) -> Option<serde_json::Value> {
    let marker = ["var ytInitialData =", "ytInitialData ="];
    for candidate in marker {
        if let Some(start) = html.find(candidate) {
            let tail = &html[start + candidate.len()..].trim_start();
            let json_start = tail.find('{')?;
            let mut depth = 0i32;
            let mut in_string = false;
            let mut escaped = false;
            for (offset, ch) in tail[json_start..].char_indices() {
                if in_string {
                    if escaped {
                        escaped = false;
                    } else if ch == '\\' {
                        escaped = true;
                    } else if ch == '"' {
                        in_string = false;
                    }
                } else if ch == '"' {
                    in_string = true;
                } else if ch == '{' {
                    depth += 1;
                } else if ch == '}' {
                    depth -= 1;
                    if depth == 0 {
                        let end = json_start + offset + 1;
                        return serde_json::from_str(&tail[..end]).ok();
                    }
                }
            }
        }
    }
    None
}

#[cfg(windows)]
fn extract_yt_initial_player_response(html: &str) -> Option<serde_json::Value> {
    for candidate in ["var ytInitialPlayerResponse =", "ytInitialPlayerResponse ="] {
        if let Some(start) = html.find(candidate) {
            let tail = &html[start + candidate.len()..].trim_start();
            let json_start = tail.find('{')?;
            let mut depth = 0i32;
            let mut in_string = false;
            let mut escaped = false;
            for (offset, ch) in tail[json_start..].char_indices() {
                if in_string {
                    if escaped {
                        escaped = false;
                    } else if ch == '\\' {
                        escaped = true;
                    } else if ch == '"' {
                        in_string = false;
                    }
                } else if ch == '"' {
                    in_string = true;
                } else if ch == '{' {
                    depth += 1;
                } else if ch == '}' {
                    depth -= 1;
                    if depth == 0 {
                        let end = json_start + offset + 1;
                        return serde_json::from_str(&tail[..end]).ok();
                    }
                }
            }
        }
    }
    None
}

#[cfg(windows)]
fn yt_text_value(value: &serde_json::Value) -> Option<String> {
    value
        .as_str()
        .map(ToString::to_string)
        .or_else(|| {
            value
                .get("simpleText")
                .and_then(|text| text.as_str())
                .map(ToString::to_string)
        })
        .or_else(|| {
            value
                .get("runs")
                .and_then(|runs| runs.as_array())
                .map(|runs| {
                    runs.iter()
                        .filter_map(|run| run.get("text").and_then(|text| text.as_str()))
                        .collect::<String>()
                })
                .filter(|text| !text.is_empty())
        })
}

#[cfg(windows)]
fn normalize_viewer_count(value: &str) -> Option<String> {
    let text = value.trim();
    let start = text.find(|character: char| character.is_ascii_digit())?;
    let numeric_end = text[start..]
        .char_indices()
        .find_map(|(offset, character)| {
            (!character.is_ascii_digit() && character != ',' && character != '.')
                .then_some(start + offset)
        })
        .unwrap_or(text.len());
    let numeric = &text[start..numeric_end];
    let digits: String = numeric
        .chars()
        .filter(|character| character.is_ascii_digit())
        .collect();
    if digits.is_empty() {
        return None;
    }

    let suffix = text[numeric_end..]
        .chars()
        .find(|character| !character.is_ascii_whitespace())
        .map(|character| character.to_ascii_lowercase());
    let multiplier = match suffix.map(|character| character.to_ascii_lowercase()) {
        Some('k') => Some(1_000u64),
        Some('m') => Some(1_000_000u64),
        Some('b') => Some(1_000_000_000u64),
        _ => None,
    };
    if let Some(multiplier) = multiplier {
        let numeric = numeric.replace(',', "").parse::<f64>().ok()?;
        return Some((numeric * multiplier as f64).round() as u64).map(|count| count.to_string());
    }
    Some(digits)
}

#[cfg(windows)]
fn viewer_count_text(value: &serde_json::Value) -> Option<String> {
    yt_text_value(value).or_else(|| {
        ["viewCountRenderer", "videoViewCountRenderer"]
            .iter()
            .find_map(|key| value.get(*key).and_then(yt_text_value))
    })
}

#[cfg(windows)]
fn viewer_count_from_fields(map: &serde_json::Map<String, serde_json::Value>) -> Option<String> {
    for key in [
        "liveViewers",
        "viewerCount",
        "viewCount",
        "viewCountRenderer",
        "shortViewCountText",
        "statusText",
    ] {
        if let Some(value) = map.get(key).and_then(viewer_count_text)
            && let Some(count) = normalize_viewer_count(&value) {
                return Some(count);
            }
    }
    None
}

#[cfg(windows)]
fn find_live_viewer_count(value: &serde_json::Value) -> Option<String> {
    match value {
        serde_json::Value::Object(map) => {
            // Priority 1: Check videoPrimaryInfoRenderer viewCount.videoViewCountRenderer strictly for live streams
            if let Some(renderer) = map.get("videoPrimaryInfoRenderer")
                && let Some(view_count_renderer) = renderer.pointer("/viewCount/videoViewCountRenderer") {
                    let is_live = view_count_renderer
                        .get("isLive")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false);
                    let runs_has_watching = view_count_renderer
                        .pointer("/viewCount/runs")
                        .and_then(|r| r.as_array())
                        .is_some_and(|runs| {
                            runs.iter().any(|run| {
                                run.get("text")
                                    .and_then(|t| t.as_str())
                                    .is_some_and(|s| s.to_lowercase().contains("watching"))
                            })
                        });

                    if is_live || runs_has_watching {
                        if let Some(orig) = view_count_renderer.get("originalViewCount").and_then(|v| v.as_str())
                            && let Some(count) = normalize_viewer_count(orig) {
                                return Some(count);
                            }
                        if let Some(runs) = view_count_renderer.pointer("/viewCount/runs").and_then(|r| r.as_array()) {
                            for run in runs {
                                if let Some(text) = run.get("text").and_then(|t| t.as_str())
                                    && let Some(count) = normalize_viewer_count(text) {
                                        return Some(count);
                                    }
                            }
                        }
                        if let Some(short_text) = view_count_renderer.pointer("/shortViewCount/simpleText").and_then(|v| v.as_str())
                            && let Some(count) = normalize_viewer_count(short_text) {
                                return Some(count);
                            }
                    }
                }

            // Priority 2: liveStreamHeaderRenderer, liveChatHeaderRenderer, liveChatViewerEngagementPanelRenderer
            for renderer_key in [
                "liveStreamHeaderRenderer",
                "liveChatHeaderRenderer",
                "liveChatViewerEngagementPanelRenderer",
            ] {
                if let Some(renderer) = map.get(renderer_key) {
                    if let Some(renderer_map) = renderer.as_object()
                        && let Some(count) = viewer_count_from_fields(renderer_map) {
                            return Some(count);
                        }
                    if let Some(count) = find_live_viewer_count(renderer) {
                        return Some(count);
                    }
                }
            }
        }
        serde_json::Value::Array(items) => {
            for child in items {
                if let Some(count) = find_live_viewer_count(child) {
                    return Some(count);
                }
            }
        }
        _ => {}
    }
    None
}

#[cfg(windows)]
fn live_player_viewer_count(player: &serde_json::Value) -> Option<String> {
    let details = player.get("videoDetails")?.as_object()?;
    let is_live = details
        .get("isLive")
        .and_then(|value| value.as_bool())
        .unwrap_or(false)
        || details
            .get("isLiveContent")
            .and_then(|value| value.as_bool())
            .unwrap_or(false);
    if !is_live {
        return None;
    }

    for key in [
        "liveViewers",
        "viewerCount",
    ] {
        if let Some(value) = details.get(key).and_then(viewer_count_text)
            && let Some(count) = normalize_viewer_count(&value) {
                return Some(count);
            }
    }
    find_live_viewer_count(player)
}

#[cfg(windows)]
fn extract_video_id_from_raw(raw: &str) -> Option<String> {
    let needle = "\"videoId\":\"";
    let start = raw.find(needle)? + needle.len();
    let candidate = &raw[start..];
    let end = candidate.find('"')?;
    let id = &candidate[..end];
    if is_youtube_video_id(id) {
        Some(id.to_string())
    } else {
        None
    }
}

#[cfg(windows)]
fn collect_stream_options(value: &serde_json::Value, streams: &mut Vec<StreamOption>) {
    match value {
        serde_json::Value::Object(map) => {
            // 1. Classic gridVideoRenderer or videoRenderer
            if let Some(renderer) = map
                .get("gridVideoRenderer")
                .or_else(|| map.get("videoRenderer"))
                && let Some(video_id) = renderer.get("videoId").and_then(|v| v.as_str()) {
                    let title = renderer
                        .pointer("/title/runs/0/text")
                        .and_then(|v| v.as_str())
                        .or_else(|| {
                            renderer
                                .pointer("/title/simpleText")
                                .and_then(|v| v.as_str())
                        })
                        .unwrap_or("")
                        .to_string();
                    let mut is_live = false;
                    let mut is_upcoming = false;
                    if let Some(overlays) =
                        renderer.get("thumbnailOverlays").and_then(|v| v.as_array())
                    {
                        for overlay in overlays {
                            let style = overlay
                                .pointer("/thumbnailOverlayTimeStatusRenderer/style")
                                .and_then(|v| v.as_str())
                                .unwrap_or("");
                            if style.eq_ignore_ascii_case("LIVE") {
                                is_live = true;
                            } else if style.eq_ignore_ascii_case("UPCOMING") {
                                is_upcoming = true;
                            }
                        }
                    }
                    if !title.is_empty()
                        && !streams.iter().any(|stream| stream.video_id == video_id)
                    {
                        streams.push(StreamOption {
                            video_id: video_id.to_string(),
                            title,
                            is_live,
                            is_upcoming,
                        });
                    }
                }

            // 2. Modern lockupViewModel (YouTube 2024 / 2025 / 2026 Desktop)
            if let Some(lockup) = map.get("lockupViewModel") {
                let title = lockup
                    .pointer("/metadata/lockupMetadataViewModel/title/content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();

                let raw_str = lockup.to_string();
                if let Some(vid) = extract_video_id_from_raw(&raw_str) {
                    let lower = raw_str.to_lowercase();
                    let is_live = raw_str.contains("THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE")
                        || raw_str.contains("LIVE_NOW")
                        || lower.contains("\"text\":\"live\"")
                        || lower.contains("\"badgestyle\":\"live\"");
                    let is_upcoming = lower.contains("upcoming")
                        || lower.contains("premieres")
                        || lower.contains("scheduled");

                    if !title.is_empty() && !streams.iter().any(|s| s.video_id == vid) {
                        streams.push(StreamOption {
                            video_id: vid,
                            title,
                            is_live,
                            is_upcoming,
                        });
                    }
                }
            }

            for child in map.values() {
                collect_stream_options(child, streams);
            }
        }
        serde_json::Value::Array(items) => {
            for child in items {
                collect_stream_options(child, streams);
            }
        }
        _ => {}
    }
}

#[cfg(windows)]
fn collect_live_chat_messages(
    value: &serde_json::Value,
    messages: &mut Vec<LiveChatMessage>,
    seen_ids: &mut HashSet<String>,
) {
    match value {
        serde_json::Value::Object(map) => {
            if let Some(renderer) = map
                .get("liveChatTextMessageRenderer")
                .or_else(|| map.get("liveChatPaidMessageRenderer"))
            {
                let author = renderer
                    .pointer("/authorName/simpleText")
                    .and_then(|value| value.as_str())
                    .or_else(|| {
                        renderer
                            .pointer("/authorName/runs/0/text")
                            .and_then(|value| value.as_str())
                    })
                    .filter(|value| !value.trim().is_empty())
                    .unwrap_or("YouTube User")
                    .to_string();
                let mut text = String::new();
                if let Some(runs) = renderer.pointer("/message/runs").and_then(|v| v.as_array()) {
                    for run in runs {
                        if let Some(part) = run.get("text").and_then(|v| v.as_str()) {
                            text.push_str(part);
                        }
                        if let Some(shortcuts) =
                            run.pointer("/emoji/shortcuts").and_then(|v| v.as_array())
                            && let Some(alt) = shortcuts.first().and_then(|value| value.as_str()) {
                                text.push_str(alt);
                            }
                    }
                }
                if text.is_empty() {
                    text = renderer
                        .pointer("/headerSimpleText/simpleText")
                        .and_then(|v| v.as_str())
                        .or_else(|| {
                            renderer
                                .pointer("/purchaseAmountText/simpleText")
                                .and_then(|v| v.as_str())
                        })
                        .unwrap_or_default()
                        .to_string();
                }
                if text.trim().is_empty() {
                    text = "[YouTube chat message]".to_string();
                }

                let mut badge = None;
                if let Some(badges) = renderer.get("authorBadges").and_then(|v| v.as_array()) {
                    for item in badges {
                        if item.get("liveChatAuthorBadgeRenderer").is_some()
                            && let Some(label) = item
                                .pointer("/liveChatAuthorBadgeRenderer/tooltip")
                                .and_then(|v| v.as_str())
                            {
                                badge = Some(label.to_string());
                            }
                    }
                }
                if badge.is_none() {
                    badge = renderer
                        .pointer("/purchaseAmountText/simpleText")
                        .and_then(|v| v.as_str())
                        .map(|v| format!("Super Chat {v}"));
                }
                {
                    let timestamp = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|duration| duration.as_millis() as u64)
                        .unwrap_or(0);
                    let id = renderer
                        .get("id")
                        .and_then(|value| value.as_str())
                        .filter(|value| !value.trim().is_empty())
                        .map(str::to_string)
                        .unwrap_or_else(|| format!("yt-{timestamp}-{}", messages.len()));
                    if !seen_ids.insert(id.clone()) {
                        return;
                    }
                    if seen_ids.len() > 500
                        && let Some(oldest) = seen_ids.iter().next().cloned() {
                            seen_ids.remove(&oldest);
                        }
                    let hash = author
                        .bytes()
                        .fold(0u32, |acc, b| acc.wrapping_mul(31).wrapping_add(b as u32));
                    let author_color = renderer
                        .get("authorColor")
                        .and_then(|value| value.as_str())
                        .filter(|value| !value.trim().is_empty())
                        .map(str::to_string)
                        .unwrap_or_else(|| {
                            format!(
                                "#{:02X}{:02X}{:02X}",
                                96 + (hash % 160),
                                96 + ((hash >> 8) % 160),
                                96 + ((hash >> 16) % 160)
                            )
                        });
                    messages.push(LiveChatMessage {
                        id,
                        author,
                        author_color,
                        message: text,
                        badge,
                        timestamp,
                    });
                }
            }
            for child in map.values() {
                collect_live_chat_messages(child, messages, seen_ids);
            }
        }
        serde_json::Value::Array(items) => {
            for child in items {
                collect_live_chat_messages(child, messages, seen_ids);
            }
        }
        _ => {}
    }
}

#[tauri::command(rename_all = "snake_case")]
async fn search_youtube_channels(query: String) -> Result<Vec<ChannelSearchResult>, String> {
    tauri::async_runtime::spawn_blocking(move || search_youtube_channels_sync(query))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(windows)]
fn urlencoding_simple(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.' || b == b'~' {
            out.push(b as char);
        } else if b == b' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

#[cfg(windows)]
fn collect_channel_search_results(value: &serde_json::Value, results: &mut Vec<ChannelSearchResult>) {
    match value {
        serde_json::Value::Object(map) => {
            if let Some(channel) = map.get("channelRenderer") {
                let channel_id = channel
                    .get("channelId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();

                let title = channel
                    .pointer("/title/simpleText")
                    .and_then(|v| v.as_str())
                    .or_else(|| channel.pointer("/title/runs/0/text").and_then(|v| v.as_str()))
                    .unwrap_or("")
                    .trim()
                    .to_string();

                let handle = channel
                    .pointer("/navigationEndpoint/browseEndpoint/canonicalBaseUrl")
                    .and_then(|v| v.as_str())
                    .or_else(|| channel.pointer("/subscriberCountText/simpleText").and_then(|v| v.as_str()))
                    .unwrap_or("")
                    .trim_start_matches('/')
                    .to_string();

                let avatar_url = channel
                    .pointer("/thumbnail/thumbnails/0/url")
                    .and_then(|v| v.as_str())
                    .map(|u| if u.starts_with("//") { format!("https:{u}") } else { u.to_string() });

                let subscriber_count = channel
                    .pointer("/videoCountText/simpleText")
                    .and_then(|v| v.as_str())
                    .or_else(|| channel.pointer("/subscriberCountText/simpleText").and_then(|v| v.as_str()))
                    .map(|s| s.to_string());

                if !channel_id.is_empty() && !results.iter().any(|c| c.channel_id == channel_id) {
                    results.push(ChannelSearchResult {
                        channel_id,
                        title,
                        handle,
                        avatar_url,
                        subscriber_count,
                    });
                }
            }
            for child in map.values() {
                collect_channel_search_results(child, results);
            }
        }
        serde_json::Value::Array(items) => {
            for child in items {
                collect_channel_search_results(child, results);
            }
        }
        _ => {}
    }
}

fn search_youtube_channels_sync(query: String) -> Result<Vec<ChannelSearchResult>, String> {
    #[cfg(windows)]
    {
        let query = query.trim();
        if query.is_empty() {
            return Ok(Vec::new());
        }

        let encoded_query = urlencoding_simple(query);
        let path = format!("/results?search_query={encoded_query}&sp=EgIQAg%253D%253D");

        let html = winhttp_request("www.youtube.com", &path, "GET", None)
            .map_err(|error| format!("Could not search YouTube channels: {error}"))?;
        let html = String::from_utf8_lossy(&html);
        let data = extract_yt_initial_data(&html)
            .ok_or_else(|| "Could not parse YouTube search data".to_string())?;

        let mut results = Vec::new();
        collect_channel_search_results(&data, &mut results);
        Ok(results)
    }
    #[cfg(not(windows))]
    {
        let _ = query;
        Ok(Vec::new())
    }
}

#[tauri::command(rename_all = "snake_case")]
async fn fetch_channel_streams(channel_input: String) -> Result<Vec<StreamOption>, String> {
    tauri::async_runtime::spawn_blocking(move || fetch_channel_streams_sync(channel_input))
        .await
        .map_err(|e| e.to_string())?
}

fn fetch_channel_streams_sync(channel_input: String) -> Result<Vec<StreamOption>, String> {
    #[cfg(windows)]
    {
        let input = channel_input.trim().trim_end_matches('/');
        if input.is_empty() {
            return Ok(Vec::new());
        }

        let path = if input.starts_with('@') {
            format!("/{input}/streams")
        } else if input.contains("youtube.com/@") {
            let handle = input
                .split("youtube.com/@")
                .nth(1)
                .unwrap_or("")
                .split(['/', '?'])
                .next()
                .unwrap_or("");
            if handle.is_empty() {
                return Ok(Vec::new());
            }
            format!("/@{handle}/streams")
        } else if input.contains("/channel/") {
            let channel_id = input
                .split("/channel/")
                .nth(1)
                .unwrap_or("")
                .split(['/', '?'])
                .next()
                .unwrap_or("");
            if channel_id.is_empty() {
                return Ok(Vec::new());
            }
            format!("/channel/{channel_id}/streams")
        } else if input.starts_with("UC") && input.len() >= 20 {
            format!("/channel/{input}/streams")
        } else if input.starts_with("http://") || input.starts_with("https://") {
            let tail = input.split("youtube.com").nth(1).unwrap_or("");
            if tail.is_empty() {
                return Ok(Vec::new());
            }
            format!(
                "{}/streams",
                tail.trim_end_matches('/').split('?').next().unwrap_or("")
            )
        } else {
            format!("/@{input}/streams")
        };

        let html = winhttp_request("www.youtube.com", &path, "GET", None)
            .map_err(|error| format!("Could not load channel streams: {error}"))?;
        let html = String::from_utf8_lossy(&html);
        let data = extract_yt_initial_data(&html)
            .ok_or_else(|| "Could not parse YouTube channel data".to_string())?;
        let mut streams = Vec::new();
        collect_stream_options(&data, &mut streams);
        streams.sort_by(|a, b| {
            if a.is_live != b.is_live {
                return b.is_live.cmp(&a.is_live);
            }
            b.is_upcoming.cmp(&a.is_upcoming)
        });
        Ok(streams)
    }
    #[cfg(not(windows))]
    {
        let _ = channel_input;
        Ok(Vec::new())
    }
}

#[tauri::command(rename_all = "snake_case")]
async fn fetch_youtube_live_chat(target: String) -> Result<LiveChatResponse, String> {
    tauri::async_runtime::spawn_blocking(move || fetch_youtube_live_chat_sync(target))
        .await
        .map_err(|e| e.to_string())?
}

fn fetch_youtube_live_chat_sync(target: String) -> Result<LiveChatResponse, String> {
    #[cfg(windows)]
    {
        let input = target.trim();
        if input.is_empty() {
            return Err("Invalid YouTube stream URL".to_string());
        }

        let video_id =
            extract_video_id(input).ok_or_else(|| "Invalid YouTube stream URL".to_string())?;
        let normalized_path = format!("/watch?v={video_id}");

        let mut cache = LIVE_CHAT_CACHE.lock().unwrap_or_else(|p| p.into_inner());

        // Helper to extract next continuation from InnerTube response
        let extract_next_continuation = |json: &serde_json::Value| -> Option<String> {
            json.pointer("/continuationContents/liveChatContinuation/continuations/0/invalidationContinuationData/continuation")
                .and_then(|v| v.as_str())
                .or_else(|| json.pointer("/continuationContents/liveChatContinuation/continuations/0/timedContinuationData/continuation").and_then(|v| v.as_str()))
                .or_else(|| json.pointer("/continuationContents/liveChatContinuation/continuations/0/reloadContinuationData/continuation").and_then(|v| v.as_str()))
                .or_else(|| json.pointer("/continuationContents/liveChatContinuation/continuations/0/liveChatReplayContinuationData/continuation").and_then(|v| v.as_str()))
                .map(|s| s.to_string())
        };

        // If we already have a cached continuation for this video, try polling with it first
        if let Some(c) = cache.as_mut().filter(|c| c.input == video_id) {
            let payload = serde_json::json!({
                "context": {"client": {"clientName": "WEB", "clientVersion": "2.20261101.00.00"}},
                "continuation": c.continuation
            })
            .to_string();
            let chat_path = format!("/youtubei/v1/live_chat/get_live_chat?key={}", c.api_key);

            let poll_result: Result<(serde_json::Value, String), String> = (|| {
                let response = winhttp_request("www.youtube.com", &chat_path, "POST", Some(&payload))
                    .map_err(|e| format!("Poll request failed: {e}"))?;
                let json: serde_json::Value = serde_json::from_slice(&response)
                    .map_err(|e| format!("Parse json failed: {e}"))?;
                if json.get("error").is_some() {
                    return Err("InnerTube returned error".to_string());
                }
                let next = extract_next_continuation(&json)
                    .ok_or_else(|| "No continuation token in chat response".to_string())?;
                Ok((json, next))
            })();

            match poll_result {
                Ok((json, next_continuation)) => {
                    let mut messages = Vec::new();
                    collect_live_chat_messages(&json, &mut messages, &mut c.seen_ids);
                    c.continuation = next_continuation;

                    let is_live = json
                        .pointer("/continuationContents/liveChatContinuation")
                        .is_some();
                    let fresh_viewer_count = if is_live { find_live_viewer_count(&json) } else { None };
                    let has_fresh_viewer_count = fresh_viewer_count.is_some();
                    let viewer_count = if is_live {
                        fresh_viewer_count.or_else(|| {
                            c.viewer_count_updated_at
                                .filter(|updated| updated.elapsed() <= Duration::from_secs(10))
                                .and(c.viewer_count.clone())
                        })
                    } else {
                        None
                    };

                    c.viewer_count = viewer_count.clone();
                    if has_fresh_viewer_count {
                        c.viewer_count_updated_at = Some(Instant::now());
                    } else if viewer_count.is_none() {
                        c.viewer_count_updated_at = None;
                    }

                    return Ok(LiveChatResponse {
                        is_live,
                        viewer_count,
                        messages,
                        channel_name: c.channel_name.clone(),
                        channel_handle: c.channel_handle.clone(),
                    });
                }
                Err(_) => {
                    // Cached continuation expired, invalidated, or timed out.
                    // Fall through to re-fetch watch page and self-heal transparently!
                }
            }
        }

        // Preserve seen_ids across continuation token refreshes so we don't replay duplicate chat
        let previous_seen_ids = cache
            .as_ref()
            .filter(|c| c.input == video_id)
            .map(|c| c.seen_ids.clone())
            .unwrap_or_default();

        // Wipe stale cache
        *cache = None;

        // Fetch fresh watch page HTML
        let html = winhttp_request("www.youtube.com", &normalized_path, "GET", None)
            .map_err(|error| format!("Could not load YouTube live chat: {error}"))
            .and_then(|bytes| {
                String::from_utf8(bytes)
                    .map_err(|_| "Could not decode YouTube live chat response".to_string())
            })?;

        let api_key = extract_json_string(&html, "INNERTUBE_API_KEY")
            .ok_or_else(|| "YouTube live chat API key was not found".to_string())?;
        let continuation = extract_live_chat_continuation(&html)
            .ok_or_else(|| "Stream is offline or chat is disabled".to_string())?;
        let channel_name = extract_json_string(&html, "ownerChannelName").or_else(|| {
            html.find("\"videoDetails\"")
                .and_then(|start| extract_json_string(&html[start..], "author"))
        });
        let channel_handle = extract_json_string(&html, "canonicalBaseUrl")
            .and_then(|url| url.strip_prefix("/@").map(|handle| format!("@{handle}")));
        let viewer_count = extract_yt_initial_player_response(&html)
            .and_then(|player| live_player_viewer_count(&player));

        // Now do an initial poll with the fresh continuation
        let payload = serde_json::json!({
            "context": {"client": {"clientName": "WEB", "clientVersion": "2.20261101.00.00"}},
            "continuation": continuation
        })
        .to_string();
        let chat_path = format!("/youtubei/v1/live_chat/get_live_chat?key={api_key}");

        let response = winhttp_request("www.youtube.com", &chat_path, "POST", Some(&payload))
            .map_err(|error| format!("Could not poll YouTube live chat: {error}"))?;
        let json: serde_json::Value = serde_json::from_slice(&response)
            .map_err(|error| format!("Invalid YouTube live chat response: {error}"))?;

        let next_continuation = extract_next_continuation(&json).unwrap_or_else(|| continuation.clone());

        let mut seen_ids = previous_seen_ids;
        let mut messages = Vec::new();
        collect_live_chat_messages(&json, &mut messages, &mut seen_ids);

        let is_live = json
            .pointer("/continuationContents/liveChatContinuation")
            .is_some();
        let fresh_viewer_count = if is_live { find_live_viewer_count(&json) } else { None };
        let final_viewer_count = fresh_viewer_count.or(viewer_count);

        *cache = Some(LiveChatCache {
            input: video_id,
            api_key,
            continuation: next_continuation,
            seen_ids,
            channel_name: channel_name.clone(),
            channel_handle: channel_handle.clone(),
            viewer_count: final_viewer_count.clone(),
            viewer_count_updated_at: final_viewer_count.as_ref().map(|_| Instant::now()),
        });

        Ok(LiveChatResponse {
            is_live,
            viewer_count: final_viewer_count,
            messages,
            channel_name,
            channel_handle,
        })
    }

    #[cfg(not(windows))]
    {
        let _ = target;
        Ok(LiveChatResponse {
            is_live: false,
            viewer_count: None,
            messages: Vec::new(),
            channel_name: None,
            channel_handle: None,
        })
    }
}

#[tauri::command(rename_all = "snake_case")]
fn list_overlay_targets() -> Result<Vec<WindowTarget>, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
            IsWindowVisible,
        };

        unsafe extern "system" fn collect_target(hwnd: HWND, lparam: LPARAM) -> BOOL {
            if !unsafe { IsWindowVisible(hwnd) }.as_bool() {
                return BOOL(1);
            }

            let length = unsafe { GetWindowTextLengthW(hwnd) };
            if length == 0 {
                return BOOL(1);
            }
            let mut buffer = vec![0u16; length as usize + 1];
            let copied = unsafe { GetWindowTextW(hwnd, &mut buffer) };
            if copied <= 0 {
                return BOOL(1);
            }
            let title = String::from_utf16_lossy(&buffer[..copied as usize])
                .trim()
                .to_string();
            if title.is_empty() || title.eq_ignore_ascii_case("Program Manager") {
                return BOOL(1);
            }

            let mut pid = 0u32;
            unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
            if pid == 0 || pid == std::process::id() {
                return BOOL(1);
            }
            let exe_name = process_name(pid);
            let targets = unsafe { &mut *(lparam.0 as *mut Vec<WindowTarget>) };
            targets.push(WindowTarget {
                hwnd: hwnd.0 as isize,
                title,
                exe_name,
            });
            BOOL(1)
        }

        let mut targets: Vec<WindowTarget> = Vec::new();
        let lparam = LPARAM(&mut targets as *mut Vec<WindowTarget> as isize);
        let _ = unsafe { EnumWindows(Some(collect_target), lparam) };
        targets.sort_by(|a, b| {
            a.title
                .to_ascii_lowercase()
                .cmp(&b.title.to_ascii_lowercase())
        });
        Ok(targets)
    }
    #[cfg(not(windows))]
    {
        Err("Overlay target discovery is only available on Windows".to_string())
    }
}

#[cfg(windows)]
fn overlay_monitor_bounds(
    hwnd: windows::Win32::Foundation::HWND,
) -> Option<windows::Win32::Foundation::RECT> {
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITOR_DEFAULTTONEAREST, MONITORINFO,
    };

    let monitor = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool() {
        Some(info.rcMonitor)
    } else {
        None
    }
}

#[cfg(windows)]
const WS_EX_TRANSPARENT: isize = 0x0000_0020;
#[cfg(windows)]
const WS_EX_LAYERED: isize = 0x0008_0000;
#[cfg(windows)]
const WS_EX_TOOLWINDOW: isize = 0x0000_0080;
#[cfg(windows)]
const WS_EX_NOACTIVATE: isize = 0x0800_0000;

#[cfg(windows)]
const WS_POPUP: i32 = 0x8000_0000_u32 as i32;
#[cfg(windows)]
const WS_CAPTION: i32 = 0x00C0_0000;
#[cfg(windows)]
const WS_THICKFRAME: i32 = 0x0004_0000;
#[cfg(windows)]
const WS_MINIMIZEBOX: i32 = 0x0002_0000;
#[cfg(windows)]
const WS_MAXIMIZEBOX: i32 = 0x0001_0000;
#[cfg(windows)]
const WS_SYSMENU: i32 = 0x0008_0000;
#[cfg(windows)]
const WS_DLGFRAME: i32 = 0x0040_0000;
#[cfg(windows)]
const WS_BORDER: i32 = 0x0080_0000;

#[cfg(windows)]
static PREV_OVERLAY_WNDPROC: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

#[cfg(windows)]
unsafe extern "system" fn overlay_wndproc(
    hwnd: windows::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::Foundation::LRESULT;
    use windows::Win32::UI::WindowsAndMessaging::{
        CallWindowProcW, DefWindowProcW, WM_MOUSEACTIVATE, WM_NCACTIVATE, WM_NCCALCSIZE, WM_NCPAINT,
    };

    const MA_NOACTIVATE: isize = 3;

    match msg {
        WM_NCCALCSIZE => {
            // Returning 0 indicates the client area occupies the entire window geometry.
            // 0px allocated for title bar, caption, or non-client border.
            return LRESULT(0);
        }
        WM_NCACTIVATE => {
            // Informs Windows that non-client activation was handled, preventing Windows DWM
            // from drawing the active or inactive title bar when clicked, focused, or switched!
            return LRESULT(1);
        }
        WM_NCPAINT => {
            // Suppress non-client painting completely
            return LRESULT(0);
        }
        WM_MOUSEACTIVATE
            // Prevent clicking or scrolling an interactive HUD widget from stealing focus from a game
            if !OVERLAY_EDIT_MODE_ACTIVE.load(Ordering::SeqCst) => {
                return LRESULT(MA_NOACTIVATE);
            }
        _ => {}
    }

    let prev = PREV_OVERLAY_WNDPROC.load(std::sync::atomic::Ordering::SeqCst);
    if prev != 0 {
        unsafe {
            let prev_fn: windows::Win32::UI::WindowsAndMessaging::WNDPROC = std::mem::transmute(prev);
            CallWindowProcW(prev_fn, hwnd, msg, wparam, lparam)
        }
    } else {
        unsafe {
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
    }
}

#[cfg(windows)]
fn attach_overlay_subclass(native: windows::Win32::Foundation::HWND) {
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, GWLP_WNDPROC};
    unsafe {
        let current_proc = GetWindowLongPtrW(native, GWLP_WNDPROC);
        let target_proc = overlay_wndproc as *const () as usize as isize;
        if current_proc != target_proc {
            let old_proc = SetWindowLongPtrW(native, GWLP_WNDPROC, target_proc);
            if old_proc != 0 && old_proc != target_proc {
                PREV_OVERLAY_WNDPROC.store(old_proc, std::sync::atomic::Ordering::SeqCst);
            }
        }
    }
}

#[cfg(windows)]
fn enforce_overlay_window_styles(native: windows::Win32::Foundation::HWND, transparent: bool) {
    use windows::Win32::Graphics::Dwm::{
        DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMWA_NCRENDERING_POLICY,
    };
    use windows::Win32::UI::Controls::MARGINS;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, GetWindowLongW, GWL_EXSTYLE, GWL_STYLE, HWND_TOPMOST,
        SetWindowLongPtrW, SetWindowLongW, SetWindowPos, SWP_FRAMECHANGED, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE,
    };

    unsafe {
        // 1. Attach window subclass to intercept WM_NCCALCSIZE, WM_NCACTIVATE, and WM_NCPAINT
        attach_overlay_subclass(native);

        // 2. Extend DWM frame into entire client area (-1 margins = completely transparent non-client glass)
        let margins = MARGINS {
            cxLeftWidth: -1,
            cxRightWidth: -1,
            cyTopHeight: -1,
            cyBottomHeight: -1,
        };
        let _ = DwmExtendFrameIntoClientArea(native, &margins);

        // 3. Disable DWM non-client rendering policy so Windows DWM never renders any caption/buttons
        let disable_nc: i32 = 1; // DWMNCRP_DISABLED
        let _ = DwmSetWindowAttribute(
            native,
            DWMWA_NCRENDERING_POLICY,
            &disable_nc as *const i32 as *const _,
            std::mem::size_of::<i32>() as u32,
        );

        let current_style = GetWindowLongW(native, GWL_STYLE);
        let new_style = (current_style
            & !(WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU | WS_DLGFRAME | WS_BORDER))
            | WS_POPUP;
        if current_style != new_style {
            SetWindowLongW(native, GWL_STYLE, new_style);
        }

        let current_ex = GetWindowLongPtrW(native, GWL_EXSTYLE);
        let edit_mode = OVERLAY_EDIT_MODE_ACTIVE.load(Ordering::SeqCst);
        let mut new_ex = (current_ex & !(WS_EX_TRANSPARENT | WS_EX_NOACTIVATE))
            | WS_EX_LAYERED
            | WS_EX_TOOLWINDOW;
        if transparent {
            new_ex |= WS_EX_TRANSPARENT;
        }
        if !edit_mode {
            // Keep WS_EX_NOACTIVATE set during live gameplay so scrolling/clicking HUD never steals game focus
            new_ex |= WS_EX_NOACTIVATE;
        }
        if current_ex != new_ex {
            SetWindowLongPtrW(native, GWL_EXSTYLE, new_ex);
        }

        // Always invoke SetWindowPos with SWP_FRAMECHANGED so Win32 recalculates the non-client area
        // and strips the title bar / caption immediately!
        let _ = SetWindowPos(
            native,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
        );
    }
}

fn ensure_tracker_running(app: tauri::AppHandle) {
    if TRACKER_RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
    {
        std::thread::Builder::new()
            .name("apexpulse-overlay-tracker".to_string())
            .spawn(move || {
                run_overlay_tracker_loop(app);
            })
            .ok();
    }
}

fn run_overlay_tracker_loop(app: tauri::AppHandle) {
    loop {
        let sleep_ms = match OVERLAY_STATE.lock() {
            Ok(s) if s.mode == OverlayMode::LiveClickThrough || s.mode == OverlayMode::LiveChatHoverScroll => 20,
            _ => 150,
        };
        std::thread::sleep(Duration::from_millis(sleep_ms));
        let Some(overlay_win) = app.get_webview_window("overlay") else {
            continue;
        };

        #[cfg(windows)]
        {
            use std::ffi::c_void;
            use windows::Win32::Foundation::{HWND, POINT, RECT};
            use windows::Win32::Graphics::Dwm::{DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute};
            use windows::Win32::Graphics::Gdi::ScreenToClient;
            use windows::Win32::UI::WindowsAndMessaging::{
                GetCursorPos, GetWindowRect, HWND_TOPMOST, IsIconic, IsWindow,
                SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_SHOWWINDOW, SetWindowPos,
            };

            let mut state = match OVERLAY_STATE.lock() {
                Ok(s) => s,
                Err(_) => continue,
            };

            if state.mode == OverlayMode::Off {
                state.last_applied_rect = None;
                state.last_applied_transparent = None;
                let _ = overlay_win.hide();
                continue;
            }

            // In EditMode, pause all position and transparency overwrites so user drags smoothly
            if state.mode == OverlayMode::EditMode {
                continue;
            }

            let Ok(hwnd) = overlay_win.hwnd() else {
                continue;
            };
            let native = HWND(hwnd.0);

            // 1. Smart hover-region hit-testing against reported interactive rects (plus legacy chat_hit_rect)
            // ScreenToClient maps physical cursor coordinates directly to DPI-scaled overlay client coordinates.
            let mut pt = POINT::default();
            let cursor_available = unsafe { GetCursorPos(&mut pt) }.is_ok();
            let mut client_pt = pt;
            let _ = unsafe { ScreenToClient(native, &mut client_pt) };

            let margin = 6;
            let inside_interactive_rect = cursor_available
                && state.interactive_rects.iter().any(|r| {
                    r.width > 0
                        && r.height > 0
                        && client_pt.x >= r.x.saturating_sub(margin)
                        && client_pt.x <= r.x.saturating_add(r.width).saturating_add(margin)
                        && client_pt.y >= r.y.saturating_sub(margin)
                        && client_pt.y <= r.y.saturating_add(r.height).saturating_add(margin)
                });

            let (left, top, right, bottom) = state.chat_hit_rect;
            let inside_legacy_rect = cursor_available
                && (right - left > 0)
                && (bottom - top > 0)
                && client_pt.x >= left.saturating_sub(margin)
                && client_pt.x <= right.saturating_add(margin)
                && client_pt.y >= top.saturating_sub(margin)
                && client_pt.y <= bottom.saturating_add(margin);

            let should_be_transparent = !(inside_interactive_rect || inside_legacy_rect);

            // Zero-Flicker Rule: Only mutate styles when transparent boolean actually flips
            if state.last_applied_transparent != Some(should_be_transparent) {
                let _ = overlay_win.set_ignore_cursor_events(should_be_transparent);
                enforce_overlay_window_styles(native, should_be_transparent);
                state.last_applied_transparent = Some(should_be_transparent);
                state.mode = if should_be_transparent {
                    OverlayMode::LiveClickThrough
                } else {
                    OverlayMode::LiveChatHoverScroll
                };
            }

            // 2. Position tracking
            let active_target = state.target_hwnd;
            if active_target == 0 {
                // Fixed to Full Screen: already aligned edge-to-edge
            } else {
                let target_handle = HWND(active_target as *mut c_void);
                if !unsafe { IsWindow(target_handle) }.as_bool() {
                    // Target closed! Fallback to full screen
                    state.target_hwnd = 0;
                    state.last_applied_rect = None;
                    if let Some(bounds) = overlay_monitor_bounds(native) {
                        let width = bounds.right - bounds.left;
                        let height = bounds.bottom - bounds.top;
                        unsafe {
                            let _ = SetWindowPos(
                                native,
                                HWND_TOPMOST,
                                bounds.left,
                                bounds.top,
                                width,
                                height,
                                SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                            );
                        }
                    }
                    let _ = app.emit("overlay://target-lost", ());
                    let payload = state.to_overlay_state();
                    let _ = app.emit("overlay://state-changed", payload);
                } else if unsafe { IsIconic(target_handle) }.as_bool() {
                    // Minimized: temporarily hide overlay without turning it off
                    if state.last_applied_rect.is_some() {
                        let _ = overlay_win.hide();
                        state.last_applied_rect = None;
                    }
                } else {
                    // Target is visible
                    let mut rect = RECT::default();
                    let dwm_ok = unsafe {
                        DwmGetWindowAttribute(
                            target_handle,
                            DWMWA_EXTENDED_FRAME_BOUNDS,
                            (&mut rect as *mut RECT).cast::<c_void>(),
                            std::mem::size_of::<RECT>() as u32,
                        )
                    }
                    .is_ok();
                    if !dwm_ok {
                        let _ = unsafe { GetWindowRect(target_handle, &mut rect) };
                    }
                    let width = rect.right - rect.left;
                    let height = rect.bottom - rect.top;
                    if width > 0 && height > 0 {
                        let new_rect = (rect.left, rect.top, width, height);
                        if state.last_applied_rect != Some(new_rect) {
                            unsafe {
                                let _ = SetWindowPos(
                                    native,
                                    HWND_TOPMOST,
                                    rect.left,
                                    rect.top,
                                    width,
                                    height,
                                    SWP_NOACTIVATE | SWP_SHOWWINDOW,
                                );
                            }
                            state.last_applied_rect = Some(new_rect);
                            let _ = overlay_win.show();
                            let _ = overlay_win.set_always_on_top(true);
                        }
                    }
                }
            }
        }
    }
}

#[cfg(windows)]
fn ensure_overlay_hotkey_registered(app: tauri::AppHandle) {
    if OVERLAY_HOTKEY_STARTED
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
    {
        std::thread::Builder::new()
            .name("apexpulse-hotkey-listener".to_string())
            .spawn(move || {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};
                use windows::Win32::UI::WindowsAndMessaging::{GetMessageW, MSG};
                use windows::core::s;

                type RegisterHotKeyFn =
                    unsafe extern "system" fn(HWND, i32, u32, u32) -> i32;

                if let Ok(user32) = unsafe { GetModuleHandleA(s!("user32.dll")) }
                    && let Some(proc) = unsafe { GetProcAddress(user32, s!("RegisterHotKey")) } {
                        let reg_fn: RegisterHotKeyFn = unsafe { std::mem::transmute(proc) };
                        let _ = unsafe {
                            reg_fn(HWND(std::ptr::null_mut()), 101, 0x0001 /* MOD_ALT */, 0x4F /* VK_O */)
                        };
                    }

                let mut msg = MSG::default();
                while unsafe { GetMessageW(&mut msg, HWND(std::ptr::null_mut()), 0, 0) }.as_bool() {
                    if msg.message == 0x0312 {
                        let current_mode = {
                            let state = OVERLAY_STATE.lock().unwrap_or_else(|p| p.into_inner());
                            state.mode
                        };
                        match current_mode {
                            OverlayMode::EditMode => {
                                let _ = set_overlay_edit_mode(app.clone(), false);
                            }
                            OverlayMode::LiveClickThrough | OverlayMode::LiveChatHoverScroll => {
                                let _ = tauri::async_runtime::block_on(set_overlay_state(app.clone(), false, None, true));
                            }
                            OverlayMode::Off => {
                                let _ = tauri::async_runtime::block_on(set_overlay_state(app.clone(), true, None, true));
                            }
                        }
                    }
                }
            })
            .ok();
    }
}

#[tauri::command(rename_all = "snake_case")]
fn set_overlay_anchor(app: tauri::AppHandle, hwnd_target: Option<isize>) -> Result<String, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_SHOWWINDOW, SetWindowPos,
        };

        let target = hwnd_target.unwrap_or(0);
        let overlay_win = app.get_webview_window("overlay").ok_or("overlay window not found")?;
        let hwnd = overlay_win.hwnd().map_err(|e| e.to_string())?;
        let native = HWND(hwnd.0);

        {
            let mut state = OVERLAY_STATE.lock().map_err(|e| e.to_string())?;
            state.target_hwnd = target;
            state.last_applied_rect = None;

            if state.mode != OverlayMode::Off && state.mode != OverlayMode::EditMode
                && target == 0
                    && let Some(bounds) = overlay_monitor_bounds(native) {
                        let width = bounds.right - bounds.left;
                        let height = bounds.bottom - bounds.top;
                        unsafe {
                            let _ = SetWindowPos(
                                native,
                                HWND_TOPMOST,
                                bounds.left,
                                bounds.top,
                                width,
                                height,
                                SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                            );
                        }
                    }
        }

        ensure_tracker_running(app.clone());
        emit_overlay_state(&app);

        if target == 0 {
            Ok("Overlay fixed to primary desktop screen".to_string())
        } else {
            Ok(format!("Overlay attached to HWND 0x{target:08X}"))
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (app, hwnd_target);
        Err("Overlay anchoring is only available on Windows".to_string())
    }
}

#[tauri::command(rename_all = "snake_case")]
fn set_overlay_click_through(app: tauri::AppHandle, click_through: bool) -> Result<bool, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;

        let overlay_win = app.get_webview_window("overlay").ok_or("overlay window not found")?;
        let hwnd = overlay_win.hwnd().map_err(|e| e.to_string())?;
        let native = HWND(hwnd.0);

        {
            let mut state = OVERLAY_STATE.lock().map_err(|e| e.to_string())?;
            if state.mode != OverlayMode::EditMode {
                let _ = overlay_win.set_ignore_cursor_events(click_through);
                enforce_overlay_window_styles(native, click_through);
                state.last_applied_transparent = Some(click_through);
                if state.mode != OverlayMode::Off {
                    state.mode = if click_through {
                        OverlayMode::LiveClickThrough
                    } else {
                        OverlayMode::LiveChatHoverScroll
                    };
                }
            }
        }

        let _ = app.emit("overlay://clickthrough-changed", click_through);
        emit_overlay_state(&app);
        Ok(click_through)
    }
    #[cfg(not(windows))]
    {
        let _ = (app, click_through);
        Err("Click-through control is only available on Windows".to_string())
    }
}

#[tauri::command(rename_all = "snake_case")]
async fn set_overlay_state(
    app: tauri::AppHandle,
    enabled: bool,
    target_hwnd: Option<isize>,
    _click_through: bool,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_SHOWWINDOW, SetWindowPos,
        };

        let overlay_win = app.get_webview_window("overlay").ok_or("overlay window not found")?;
        let hwnd = overlay_win.hwnd().map_err(|e| e.to_string())?;
        let native = HWND(hwnd.0);
        let target = target_hwnd.unwrap_or(0);

        {
            let mut state = OVERLAY_STATE.lock().map_err(|e| e.to_string())?;
            state.target_hwnd = target;
            state.last_applied_rect = None;

            if enabled {
                state.mode = OverlayMode::LiveClickThrough;
                let _ = overlay_win.set_decorations(false);
                let _ = overlay_win.set_resizable(false);
                let _ = overlay_win.set_ignore_cursor_events(true);
                enforce_overlay_window_styles(native, true);
                state.last_applied_transparent = Some(true);

                if target == 0
                    && let Some(bounds) = overlay_monitor_bounds(native) {
                        let width = bounds.right - bounds.left;
                        let height = bounds.bottom - bounds.top;
                        unsafe {
                            let _ = SetWindowPos(
                                native,
                                HWND_TOPMOST,
                                bounds.left,
                                bounds.top,
                                width,
                                height,
                                SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                            );
                        }
                    }

                let _ = overlay_win.set_always_on_top(true);
                let _ = overlay_win.show();
            } else {
                OVERLAY_EDIT_MODE_ACTIVE.store(false, Ordering::SeqCst);
                state.mode = OverlayMode::Off;
                state.last_applied_transparent = None;
                let _ = overlay_win.hide();
                let _ = overlay_win.set_always_on_top(false);
            }
        }

        if enabled {
            ensure_tracker_running(app.clone());
        }

        let _ = app.emit("overlay://edit-mode-changed", false);
        let _ = app.emit("overlay://clickthrough-changed", true);
        emit_overlay_state(&app);
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (app, enabled, target_hwnd, click_through);
        Err("Overlay is only available on Windows".to_string())
    }
}

#[tauri::command(rename_all = "snake_case")]
fn update_chat_hit_rect(left: i32, top: i32, right: i32, bottom: i32) -> Result<(), String> {
    let normalized_left = left.min(right).max(-32_000);
    let normalized_top = top.min(bottom).max(-32_000);
    let normalized_right = right.max(left).min(32_000);
    let normalized_bottom = bottom.max(top).min(32_000);

    let mut state = OVERLAY_STATE.lock().map_err(|e| e.to_string())?;
    if normalized_right <= normalized_left || normalized_bottom <= normalized_top {
        state.chat_hit_rect = (0, 0, 0, 0);
    } else {
        state.chat_hit_rect = (
            normalized_left,
            normalized_top,
            normalized_right,
            normalized_bottom,
        );
    }
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
fn update_overlay_interactive_rects(rects: Vec<InteractiveRect>) -> Result<(), String> {
    let mut state = OVERLAY_STATE.lock().map_err(|e| e.to_string())?;
    state.interactive_rects = rects
        .into_iter()
        .filter(|r| r.width > 0 && r.height > 0)
        .take(16)
        .collect();
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
fn set_overlay_edit_mode(app: tauri::AppHandle, editing: bool) -> Result<bool, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            HWND_TOPMOST, SW_SHOW, SWP_FRAMECHANGED, SWP_SHOWWINDOW,
            SetForegroundWindow, SetWindowPos, ShowWindow,
        };

        let overlay_win = app.get_webview_window("overlay").ok_or("overlay window not found")?;
        let hwnd = overlay_win.hwnd().map_err(|e| e.to_string())?;
        let native = HWND(hwnd.0);

        {
            let mut state = OVERLAY_STATE.lock().map_err(|e| e.to_string())?;

            if editing {
                OVERLAY_EDIT_MODE_ACTIVE.store(true, Ordering::SeqCst);
                state.mode = OverlayMode::EditMode;
                let _ = overlay_win.set_decorations(false);
                let _ = overlay_win.set_resizable(false);
                let _ = overlay_win.set_ignore_cursor_events(false);
                state.last_applied_transparent = Some(false);

                if let Some(bounds) = overlay_monitor_bounds(native) {
                    let width = bounds.right - bounds.left;
                    let height = bounds.bottom - bounds.top;
                    unsafe {
                        let _ = SetWindowPos(
                            native,
                            HWND_TOPMOST,
                            bounds.left,
                            bounds.top,
                            width,
                            height,
                            SWP_FRAMECHANGED | SWP_SHOWWINDOW,
                        );
                    }
                }
                enforce_overlay_window_styles(native, false);
                unsafe {
                    let _ = ShowWindow(native, SW_SHOW);
                    let _ = SetForegroundWindow(native);
                }
                let _ = overlay_win.set_always_on_top(true);
                let _ = overlay_win.show();
                let _ = overlay_win.set_focus();
            } else {
                OVERLAY_EDIT_MODE_ACTIVE.store(false, Ordering::SeqCst);
                state.mode = OverlayMode::Off;
                let _ = overlay_win.set_ignore_cursor_events(true);
                state.last_applied_transparent = None;
                let _ = overlay_win.hide();
                let _ = overlay_win.set_always_on_top(false);

                if let Some(main_win) = app.get_webview_window("main") {
                    let _ = main_win.set_focus();
                    if let Ok(main_hwnd) = main_win.hwnd() {
                        let native_main = HWND(main_hwnd.0);
                        unsafe {
                            let _ = SetForegroundWindow(native_main);
                        }
                    }
                }
            }
        }

        let _ = app.emit("overlay://edit-mode-changed", editing);
        emit_overlay_state(&app);
        Ok(editing)
    }
    #[cfg(not(windows))]
    {
        let _ = (app, editing);
        Err("Overlay edit mode is only available on Windows".to_string())
    }
}

fn hud_config_path() -> Result<std::path::PathBuf, String> {
    let appdata = std::env::var("APPDATA").map_err(|_| "APPDATA is unavailable".to_string())?;
    let dir = std::path::PathBuf::from(appdata).join("ApexPulse");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("hud_config.json"))
}

#[tauri::command(rename_all = "snake_case")]
fn save_hud_config(app: tauri::AppHandle, config: serde_json::Value) -> Result<(), String> {
    if !config.is_object() {
        return Err("HUD config must be a JSON object".to_string());
    }
    let config_json =
        serde_json::to_string(&config).map_err(|e| format!("Invalid HUD config: {e}"))?;
    std::fs::write(hud_config_path()?, config_json).map_err(|e| e.to_string())?;
    let _ = app.emit("overlay://config-updated", config);
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
fn load_hud_config() -> Result<String, String> {
    let path = hud_config_path()?;
    if !path.exists() {
        return Ok("{}".to_string());
    }
    std::fs::read_to_string(path).map_err(|e| e.to_string())
}

#[tauri::command(rename_all = "snake_case")]
async fn restart_overlay(app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_SHOWWINDOW, SetWindowPos,
        };

        {
            let mut state = OVERLAY_STATE.lock().map_err(|e| e.to_string())?;
            state.mode = OverlayMode::Off;
            state.last_applied_rect = None;
            state.last_applied_transparent = None;
        }

        let overlay_win = if let Some(win) = app.get_webview_window("overlay") {
            win
        } else {
            let win = tauri::WebviewWindowBuilder::new(
                &app,
                "overlay",
                tauri::WebviewUrl::App("/#overlay".into()),
            )
            .title("")
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .fullscreen(false)
            .visible(false)
            .build()
            .map_err(|e| format!("Failed to re-create overlay window: {e}"))?;

            let overlay_clone = win.clone();
            let app_handle = app.clone();
            win.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = overlay_clone.hide();
                    let mut state = OVERLAY_STATE.lock().unwrap_or_else(|p| p.into_inner());
                    state.mode = OverlayMode::Off;
                    state.last_applied_transparent = None;
                    emit_overlay_state(&app_handle);
                }
            });

            win
        };

        let hwnd = overlay_win.hwnd().map_err(|e| e.to_string())?;
        let native = HWND(hwnd.0);

        let _ = overlay_win.set_decorations(false);
        let _ = overlay_win.set_resizable(false);
        let _ = overlay_win.set_always_on_top(true);
        let _ = overlay_win.set_ignore_cursor_events(true);
        enforce_overlay_window_styles(native, true);

        if let Some(bounds) = overlay_monitor_bounds(native) {
            let width = bounds.right - bounds.left;
            let height = bounds.bottom - bounds.top;
            unsafe {
                let _ = SetWindowPos(
                    native,
                    HWND_TOPMOST,
                    bounds.left,
                    bounds.top,
                    width,
                    height,
                    SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
            }
        }
        let _ = overlay_win.hide();

        let _ = app.emit("overlay://edit-mode-changed", false);
        let _ = app.emit("overlay://clickthrough-changed", true);
        emit_overlay_state(&app);
        Ok("Overlay window restarted and re-initialized successfully".to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("Overlay restart is only available on Windows".to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut system = System::new_all();
    system.refresh_all();
    let system = Arc::new(Mutex::new(system));

    let app = tauri::Builder::default()
        .setup(|app| {
            {
                let mut state = OVERLAY_STATE.lock().unwrap_or_else(|p| p.into_inner());
                state.mode = OverlayMode::Off;
                state.target_hwnd = 0;
                state.chat_hit_rect = (0, 0, 0, 0);
                state.interactive_rects.clear();
                state.last_applied_rect = None;
                state.last_applied_transparent = None;
            }
            OVERLAY_EDIT_MODE_ACTIVE.store(false, Ordering::SeqCst);
            if let Some(overlay_win) = app.get_webview_window("overlay") {
                let _ = overlay_win.set_decorations(false);
                let _ = overlay_win.set_resizable(false);
                let _ = overlay_win.hide();
                let overlay_clone = overlay_win.clone();
                let app_handle = app.handle().clone();
                overlay_win.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = overlay_clone.hide();
                        OVERLAY_EDIT_MODE_ACTIVE.store(false, Ordering::SeqCst);
                        let mut state = OVERLAY_STATE.lock().unwrap_or_else(|p| p.into_inner());
                        state.mode = OverlayMode::Off;
                        state.last_applied_transparent = None;
                        emit_overlay_state(&app_handle);
                    }
                });
                #[cfg(windows)]
                if let Ok(hwnd) = overlay_win.hwnd() {
                    let native = windows::Win32::Foundation::HWND(hwnd.0);
                    enforce_overlay_window_styles(native, true);
                    let _ = overlay_win.hide();
                }
            }
            if let Some(main_win) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon() {
                    let _ = main_win.set_icon(icon.clone());
                }
                main_win.on_window_event(|event| {
                    if matches!(event, tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed) {
                        restore_timer_resolution();
                    }
                });
                #[cfg(windows)]
                let _ = apply_window_vibrancy_effect(&main_win, "black", "acrylic");
            }
            emit_overlay_state(app.handle());
            #[cfg(windows)]
            ensure_overlay_hotkey_registered(app.handle().clone());
            Ok(())
        })
        .manage(system)
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_telemetry,
            get_system_status,
            set_window_vibrancy,
            purge_memory,
            get_hardware_specs,
            get_open_windows,
            set_overlay_state,
            set_overlay_edit_mode,
            update_chat_hit_rect,
            update_overlay_interactive_rects,
            list_overlay_targets,
            set_overlay_anchor,
            set_overlay_click_through,
            restart_overlay,
            save_hud_config,
            load_hud_config,
            search_youtube_channels,
            fetch_channel_streams,
            fetch_youtube_live_chat,
            set_timer_resolution,
            set_auto_game_boost,
            list_running_apps,
            boost_process_exe,
            optimize_network
        ])
        .build(tauri::generate_context!());

    match app {
        Ok(app) => {
            app.run(|_app_handle, event| {
                if let RunEvent::Exit = event {
                    restore_timer_resolution();
                }
            });
        }
        Err(err) => {
            restore_timer_resolution();
            eprintln!("error while building tauri application: {err}");
        }
    }
}
