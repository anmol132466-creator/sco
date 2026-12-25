# ApexPulse Engineering Rules

## Architecture & Directory Boundaries
- **Frontend (`src/`, `index.html`, `vite.config.ts`)**: React 19, TypeScript, Tailwind CSS v4. Owned separately from Rust backend logic.
- **Backend (`src-tauri/src/`)**: Rust, Tauri v2, Win32 APIs (`windows` crate). Never invoke raw Tauri commands from components directly—always wrap every command in `src/lib/tauri.ts` with a realistic browser-preview mock fallback when `window.__TAURI_INTERNALS__` is absent.
- **Active 3-Tab Layout**: `HomeTab`, `MemoryOptimizerTab`, and `StreamHudTab` (via `StreamOverlayTab`). Launches directly with zero login, accounts, or backend server dependencies. Dedicated transparent overlay window renders `OverlayHud` (`/#overlay`).

## Zero AI-Slop Desktop UI Standards
- Follow Apple / Linear desktop craft: calm contrast, disciplined spacing, crisp hairlines.
- **Banned**: neon outer glows, loud multi-stop gradients, stacked blur-on-blur cards, unprompted bounce/pulse animations, or unreadable micro-labels below `11px`.
- **Blur budget**: Keep Windows Mica and `backdrop-filter` strictly on the outer shell, `TitleBar`, and `NavRail` (plus modal scrims). Inner cards must be opaque/crisp elevated surfaces using `1px solid var(--border-hairline)` and a subtle `inset 0 1px 0 rgba(255,255,255,0.05)` highlight in dark themes.
- **Typography**: Always apply `font-variant-numeric: tabular-nums` to live metrics (CPU %, RAM GB/MB/%, timers, latency, RPMs). Format floating percentages and temperatures with `.toFixed(1)`.

## Windows & Offline Reliability
- Never use `.unwrap()` or panic on Win32/mutex/IPC paths; return `Result<T, String>` with clear actionable messages.
- Cache static hardware metadata (CPU brand, total physical RAM) and never block the Tauri main thread with WMI/`sysinfo` refreshes.
- Restore global system mutations (such as `NtSetTimerResolution`) on application exit.
- Keep the overlay window click-through by default (`WS_EX_TRANSPARENT | WS_EX_NOACTIVATE`), toggling `WS_EX_TRANSPARENT` only when the cursor enters a reported interactive scroll region (e.g., Live Chat) without stealing focus from games.
- Keep ApexPulse completely offline with zero server, OAuth, or account dependencies.

## Mandatory Verification
Before completing any task, verify:
1. `cargo check` (and `cargo clippy` when modifying Rust) inside `src-tauri/`
2. `npm run build` and `npx tsc --noEmit` at repository root
