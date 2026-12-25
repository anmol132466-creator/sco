---
name: apple-desktop-ui
description: Design and refine ApexPulse frontend UI using native Apple/Linear desktop craftsmanship, semantic Tailwind v4 theming, and zero AI-slop aesthetics.
---

# Apple / Linear Desktop UI Guidelines

## Surface Hierarchy & Semantic Tokens
Use the CSS custom properties defined in `src/App.css` across all 4 themes (`black`, `dark-gray`, `light-gray`, `white`):
- `--surface-shell`: Outer window frame / translucent shell
- `--surface-card`: Primary elevated card surface (crisp, non-blurred)
- `--surface-elevated`: Secondary raised surface / inputs / controls
- `--surface-hover`: Interactive hover fill
- `--border-hairline`: `1px` crisp separator and card border
- `--border-strong`: Focused or hovered border
- `--text-primary`, `--text-secondary`, `--text-muted`: Guaranteed accessible contrast in both dark and light modes
- `--accent`, `--status-ok`, `--status-warn`, `--status-danger`

## Craft Rules
1. Restrict `backdrop-filter` / Mica to outer chrome (`TitleBar`, `NavRail`, modal backdrop). Never stack blurred cards inside blurred panels.
2. No neon drop shadows (`shadow-emerald-500/20` halos), loud multi-stop gradients, or unprompted `animate-bounce` / `animate-pulse` on static elements.
3. Enforce `tabular-nums` on every live numeric readout to prevent layout jitter.
4. Use `13px–14px` body text, `11px` uppercase tracked labels, `16px/24px` card padding, and `150ms cubic-bezier(0.16, 1, 0.3, 1)` transitions.
5. Verify contrast across all 4 themes (`black`, `dark-gray`, `light-gray`, `white`), ensuring dark surfaces always keep light text and light surfaces always keep dark text.
