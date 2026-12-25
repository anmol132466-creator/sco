---
name: tauri-win32-safety
description: Safely write and maintain Tauri v2 Rust commands and Win32 integrations in src-tauri/ without panics, UI thread stalls, focus stealing, or leaked OS state.
---

# Tauri & Win32 Safety Guidelines

## Error Handling & Privileges
- Always return `Result<T, String>` from Tauri commands; avoid `.unwrap()` and `.expect()` on runtime Win32 calls, mutex locks, or file IO (recover poisoned mutexes with `unwrap_or_else(|p| p.into_inner())` where appropriate, or return `Err`).
- Detect Administrator elevation via `OpenProcessToken` + `GetTokenInformation(TokenElevation)` and expose clear status to the frontend.
- Provide actionable error strings when operations like Standby List purging or high-priority boosting require elevated privileges.

## Threading & Lifecycle
- Keep `sysinfo`, WMI, and WinHTTP network requests on background/blocking threads—never stall the main UI thread.
- Cache immutable hardware info (CPU brand, total RAM, Windows build string) once.
- Restore modified global OS settings (e.g., `NtSetTimerResolution`) in `RunEvent::Exit` and window close handlers.

## Overlay Window Discipline
- Always apply `WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE` so clicking or scrolling an overlay widget never steals focus from a game.
- Toggle `WS_EX_TRANSPARENT` cleanly only when cursor state transitions across reported interactive rects in physical screen coordinates.
- Pause hit-test overrides while `OverlayMode::EditMode` is active.

## Frontend Parity
- Mirror every new or updated Rust command in `src/lib/tauri.ts` with a typed wrapper and browser-preview mock fallback.
- Verify with `cargo check` and `cargo clippy` in `src-tauri/`.
