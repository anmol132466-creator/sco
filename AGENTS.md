# AGENTS.md — SCO (Stream Chat Overlay) Architecture & System Specification

## 1. Core Vision & Product Goal
SCO (Stream Chat Overlay) is a **completely offline**, native Windows desktop hardware optimizer, real-time telemetry monitor, and in-game streamer HUD overlay built with **Tauri v2 (Rust)**, **React 19**, **TypeScript**, and **Tailwind CSS v4**.

It provides:
- Instant launch with zero login, OAuth, accounts, or backend server dependencies.
- Real-time memory monitoring and 1-click Windows memory, timer resolution, network, and process-priority optimization.
- Apple-style translucent frosted-glass vibrancy (Windows DWM Acrylic / Mica / Solid fallback) across 4 semantic themes.
- A dual-window transparent in-game overlay (`/#overlay`) with smart hover-region cursor pass-through so gameplay keeps focus while Live Chat remains scrollable on hover.

---

## 2. Directory Boundaries & IPC Discipline
- **Frontend (`src/`, `index.html`, `vite.config.ts`)**: UI, theming, local preferences, and typed IPC wrappers.
- **Backend (`src-tauri/src/`)**: Rust commands, Win32 APIs, telemetry caching, privilege detection, DWM vibrancy, and overlay window management.
- **IPC Wrapper (`src/lib/tauri.ts`)**: Every Rust command is wrapped with a typed helper and browser-preview mock fallback when `window.__TAURI_INTERNALS__` is absent.

---

## 3. Active 3-Tab Application Layout
1. **Home (`src/components/tabs/HomeTab.tsx`)**: 1-click optimization suite, high-precision timer resolution (`NtSetTimerResolution`), per-app CPU priority booster, and network optimization.
2. **Memory (`src/components/tabs/MemoryOptimizerTab.tsx`)**: Live RAM breakdown (Total / In Use / Standby / Free), manual standby & working-set purge, and auto-purge threshold toggle.
3. **Stream HUD (`src/components/tabs/StreamOverlayTab.tsx` → `src/components/tabs/StreamHudTab.tsx`)**: Overlay lifecycle, target window anchoring, layout edit mode, local HUD presets, and direct YouTube live chat polling.

Plus:
- **Overlay Window (`src/components/OverlayView.tsx` → `src/components/OverlayHud.tsx`)**: Dedicated `/#overlay` transparent HUD toggled globally with `Alt+O` (zero window-wide blur).
- **Settings Modal (`src/components/ApiConfigModal.tsx`)**: Local preferences only — **Window Material** (`Frosted` / `Mica` / `Solid`) and default YouTube handle.

---

## 4. Design System (Frosted Apple / Linear Craft)
- **4 Semantic Themes (`src/App.css`)**: `black`, `dark-gray`, `light-gray`, `white` with 3-tier vibrancy depth (`--surface-chrome`, `--surface-card`, `--surface-modal`).
- **OS Vibrancy (`set_window_vibrancy`)**: DWM Acrylic (default), Windows 11 Mica (with Win 10 Acrylic fallback), or opaque Solid mode. Never applied to the `overlay` window.
- **Typography**: `font-variant-numeric: tabular-nums` on all live metrics; `.toFixed(1)` formatting on percentages and temperatures.

---

## 5. Key IPC Contract (`src/lib/tauri.ts` ↔ `src-tauri/src/lib.rs`)
- `get_telemetry()` — Non-blocking system RAM metrics.
- `get_system_status()` — Administrator elevation status, Windows build string, cached CPU/RAM specs, and active timer resolution.
- `set_window_vibrancy(theme, material)` — Clears prior DWM blur and applies Acrylic / Mica / Solid to `main` only.
- `purge_memory(purge_standby, trim_working_set)` — Trims working sets and optionally purges standby lists.
- `set_timer_resolution(enable)` — Toggles high-precision timer resolution (restored automatically on app exit).
- `list_running_apps()` / `boost_process_exe(exe_name, enable)` — Enumerates apps and adjusts CPU priority class.
- `optimize_network()` — Flushes DNS cache and optimizes TCP settings.
- `list_overlay_targets()` / `get_open_windows()` / `set_overlay_state(...)` / `set_overlay_anchor(...)` / `set_overlay_click_through(...)` / `set_overlay_edit_mode(...)` / `restart_overlay()`.
- `update_overlay_interactive_rects(rects)` — Reports live DPI-scaled client rects for hover-region scrolling with `WS_EX_NOACTIVATE`.
- `save_hud_config(config)` / `load_hud_config()`.
- `search_youtube_channels(query)` / `fetch_channel_streams(channel_input)` / `fetch_youtube_live_chat(target)`.

---

## 6. Verification Checklist
- `cargo check` and `cargo clippy -- -D warnings` in `src-tauri/`
- `npx tsc --noEmit` and `npm run build` at repository root
