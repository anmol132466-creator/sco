# SCO — Stream Chat Overlay

A completely offline Windows desktop hardware optimizer, real-time memory monitor, and transparent in-game YouTube live chat overlay built with **Tauri v2 (Rust)**, **React 19**, **TypeScript**, and **Tailwind CSS v4**.

## Features

- **Completely Offline & Zero Login:** Launches directly into the dashboard with no accounts, OAuth, or backend server dependencies.
- **Frosted-Glass Desktop Craft:** Windows DWM Acrylic / Mica vibrancy with an opaque Solid fallback across 4 themes (`Pure Black`, `Dark Gray`, `Light Gray`, `Pure White`).
- **Home:** 1-click optimization suite, high-precision timer resolution (`NtSetTimerResolution`, automatically restored on exit), per-app CPU priority booster, and DNS / TCP optimization.
- **Memory Optimizer:** Live physical RAM breakdown (Total, In Use, Standby, Free), working-set & Standby List purge, and auto-purge above 80% usage.
- **Stream HUD Overlay (`Alt+O`):** Dedicated transparent, always-on-top overlay window with:
  - Smart hover-region cursor pass-through (`WS_EX_NOACTIVATE` + `WM_MOUSEACTIVATE` returning `MA_NOACTIVATE`) so Live Chat stays scrollable on hover without stealing game focus.
  - Window anchoring, interactive layout editor, local HUD presets, and message fade timers.
  - Direct YouTube channel search and live chat polling (no intermediary server).

## Development

### Prerequisites
- Node.js 18+
- Rust toolchain (Windows MSVC)
- WebView2 Runtime (preinstalled on Windows 11)

### Run Locally
```bash
npm install
npm run tauri dev
```

### Build & Verify
```bash
npx tsc --noEmit
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
```

> **Note:** Full Standby List purging and boosting elevated processes require running SCO as **Administrator**. Standard mode works safely for everything else.
