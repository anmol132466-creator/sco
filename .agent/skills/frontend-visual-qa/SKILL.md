---
name: frontend-visual-qa
description: Visually verify ApexPulse frontend tabs, themes, typography, contrast, and responsive layout at desktop dimensions using Vite dev server and browser tooling.
---

# Frontend Visual QA Procedure

1. **Static Verification**
   - Run `npx tsc --noEmit` and `npm run build` in the project root. Confirm zero TypeScript or bundler errors.
2. **Browser Inspection (`1080×680`)**
   - Launch `npm run dev` (or reuse the active dev server on `http://localhost:1420`).
   - Launch directly into the 3-tab dashboard (`Home`, `Memory`, `Stream HUD`) with zero login gate or server dependencies.
   - Switch through all 4 themes (`black`, `dark-gray`, `light-gray`, `white`) and verify:
     - Crisp border hierarchy and readable foreground/background contrast.
     - No overflowing text, clipped cards, or horizontal scrollbars at `1080×680`.
     - `tabular-nums` alignment on live telemetry values.
     - Clean console with zero React/JS errors.
3. **Overlay Route Smoke Check**
   - Visit `/#overlay` if needed to ensure the overlay renders cleanly with no unintended chrome or console errors.
