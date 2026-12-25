<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/sco-logo-white.png" />
    <source media="(prefers-color-scheme: light)" srcset="public/sco-logo.png" />
    <img alt="SCO — Stream Chat Overlay" src="public/sco-logo.png" width="88" height="88" />
  </picture>

  <h1>SCO — Stream Chat Overlay</h1>
  <p>
    An ultra-lightweight, completely offline Windows hardware optimizer, memory purger,<br />
    and transparent click-through YouTube live chat overlay.
  </p>

  <p>
    <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0f172a?style=flat-square" />
    <img alt="Tauri v2" src="https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square" />
    <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square" />
    <img alt="Offline First" src="https://img.shields.io/badge/mode-100%25%20offline-10b981?style=flat-square" />
    <img alt="MIT License" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" />
  </p>
</div>

---

## Highlights

- **Zero Server, Zero Login** — Launches straight into the dashboard with no accounts, OAuth, or external backend required.
- **Native Frosted-Glass Vibrancy** — Real Windows DWM **Acrylic**, **Mica** (with automatic Windows 10 Acrylic fallback), or **Solid** mode across 4 themes (`Pure Black`, `Dark Gray`, `Light Gray`, `Pure White`).
- **Administrator-Ready** — Windows UAC manifest (`requireAdministrator`) is embedded in the release `.exe` so Standby List purging and high-priority process boosts work reliably without manual right-click elevation.
- **Featherweight Footprint** — Built with Rust + Tauri v2 (`~1.6 MB` installer, `~4.8 MB` portable binary, stripped release build with LTO).

---

## Core Tabs

| Tab | What It Does |
| :--- | :--- |
| **Home** | 1-click optimization suite, high-precision timer resolution (`NtSetTimerResolution`, automatically restored on exit), per-app CPU priority booster, and DNS / TCP stack optimization. |
| **Memory** | Live RAM breakdown (`Total`, `In Use`, `Standby`, `Free`), manual working-set & Standby List purge, and auto-purge above 80% utilization. |
| **Stream HUD** | Manages the transparent, always-on-top overlay window (`/#overlay`), window anchoring, interactive layout editor, local presets, message fade timers, and direct YouTube channel search / live chat polling. |

---

## Overlay Behavior & Hotkeys

| Control | Behavior |
| :--- | :--- |
| **`Alt + O`** | Global hotkey to toggle the in-game Stream HUD overlay on or off. |
| **Outside Chat Box** | Full click-through (`WS_EX_TRANSPARENT`) — all gameplay mouse/keyboard input passes straight through. |
| **Hovering Chat Box** | Smooth mouse-wheel scrolling with `WS_EX_NOACTIVATE` + `MA_NOACTIVATE` so scrolling never steals focus from borderless games. |
| **Edit Layout** | Drag and customize widgets freely across the overlay with live color, font, width, line limit, and message auto-fade controls. |

---

## Appearance & Settings

Open the gear icon in the title bar to configure local preferences (stored on device):

- **Window Material:** `Frosted` (Acrylic blur), `Mica` (Windows 11 tint, Acrylic fallback on Win 10), or `Solid` (opaque for low-end GPUs / RDP).
- **Default YouTube Channel:** Optional handle pre-configured for Stream HUD (empty by default).

---

## Download & Install

Grab the latest Windows build from the [**Releases**](https://github.com/anmol132466-creator/sco/releases) page:
- **NSIS Installer (Recommended):** `SCO_0.1.0_x64-setup.exe`
- **MSI Installer:** `SCO_0.1.0_x64_en-US.msi`
- **Portable Binary:** `SCO.exe`

> **Requirements:** Windows 10/11 (x64) with Microsoft Edge WebView2 Runtime (preinstalled on Windows 11).

---

## Build from Source

### Prerequisites
- [Node.js](https://nodejs.org/) 18+
- [Rust](https://rustup.rs/) (Windows MSVC toolchain)
- WebView2 Runtime

### Commands
```bash
# Install frontend dependencies
npm install

# Run in development mode
npm run tauri dev

# Verify types, build, and Rust lints
npx tsc --noEmit
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings

# Build release .exe and Windows installers (NSIS & MSI)
npm run tauri build
```

---

## Tech Stack

- **Desktop Shell:** Tauri v2 (Rust), `window-vibrancy`, `sysinfo`, `wmi`, `windows` crate
- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons
- **Storage:** Local-only (`localStorage` + `%APPDATA%\ApexPulse\hud_config.json`)

---

## Contributing

Contributions, bug reports, and feature ideas are welcome! Feel free to open an issue or submit a pull request on [GitHub](https://github.com/anmol132466-creator/sco).

## License

This project is open source and licensed under the [MIT License](LICENSE).
