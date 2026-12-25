import React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { SystemStatus } from "../lib/tauri";
import { Minus, Square, X, Settings2, ShieldCheck, ShieldAlert, Layers } from "lucide-react";

export type ThemeId = "black" | "dark-gray" | "light-gray" | "white";

interface TitleBarProps {
  overlayActive: boolean;
  onToggleOverlay: () => void;
  onOpenSettings: () => void;
  currentTheme?: ThemeId;
  onSelectTheme?: (theme: ThemeId) => void;
  systemStatus?: SystemStatus | null;
}

const THEME_SWATCHES: { id: ThemeId; color: string; ring: string; label: string }[] = [
  { id: "black", color: "#0a0a0c", ring: "rgba(255,255,255,0.22)", label: "Pure Black" },
  { id: "dark-gray", color: "#2b2e36", ring: "rgba(255,255,255,0.22)", label: "Dark Gray" },
  { id: "light-gray", color: "#d5d8e0", ring: "rgba(15,23,42,0.2)", label: "Light Gray" },
  { id: "white", color: "#ffffff", ring: "rgba(15,23,42,0.2)", label: "Pure White" },
];

export const TitleBar: React.FC<TitleBarProps> = ({
  overlayActive,
  onToggleOverlay,
  onOpenSettings,
  currentTheme = "black",
  onSelectTheme,
  systemStatus,
}) => {
  const handleDragMouseDown = async (e: React.MouseEvent<HTMLElement>) => {
    if (e.buttons !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea, [role="button"], [data-no-drag]')) {
      return;
    }
    try {
      await getCurrentWindow().startDragging();
    } catch {
      // Browser preview fallback
    }
  };

  const handleMinimize = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await getCurrentWindow().minimize();
    } catch { }
  };

  const handleMaximize = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await getCurrentWindow().toggleMaximize();
    } catch { }
  };

  const handleClose = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await getCurrentWindow().close();
    } catch { }
  };

  const isAdmin = systemStatus?.is_admin ?? false;

  return (
    <header
      data-tauri-drag-region
      onMouseDown={handleDragMouseDown}
      className="h-[42px] w-full flex items-center justify-between pl-4 pr-0 select-none flex-shrink-0 z-50 backdrop-blur-xl desktop-transition"
      style={{
        backgroundColor: "var(--surface-chrome)",
        borderBottom: "1px solid var(--border-hairline)",
      }}
    >
      {/* Left: Brand Identity (Draggable) */}
      <div
        data-tauri-drag-region
        className="flex items-center gap-2.5 pointer-events-none min-w-0"
      >
        <img
          src="/sco-logo.png"
          alt="SCO logo"
          className="sco-brand-logo w-5 h-5 object-contain shrink-0"
        />
        <span
          className="font-semibold tracking-tight text-[13px] whitespace-nowrap"
          style={{ color: "var(--text-primary)" }}
        >
          SCO
        </span>
        <span
          className="hidden md:inline text-[11px] whitespace-nowrap"
          style={{ color: "var(--text-muted)" }}
        >
          Stream Chat Overlay
        </span>
        {systemStatus && (
          <span
            className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
            style={{
              backgroundColor: isAdmin ? "var(--status-ok-soft)" : "var(--surface-elevated)",
              color: isAdmin ? "var(--status-ok-fg)" : "var(--text-secondary)",
              border: `1px solid ${isAdmin ? "var(--accent-border)" : "var(--border-hairline)"}`,
            }}
            title={
              isAdmin
                ? `Running with Administrator privileges (${systemStatus.windows_build})`
                : `Standard user mode — Standby RAM purge and some boosts need elevation (${systemStatus.windows_build})`
            }
          >
            {isAdmin ? (
              <ShieldCheck className="w-3 h-3" />
            ) : (
              <ShieldAlert className="w-3 h-3" />
            )}
            <span>{isAdmin ? "Administrator" : "Standard"}</span>
          </span>
        )}
      </div>

      {/* Center: Compact HUD Toggle, Settings & Theme Switcher */}
      <div
        data-no-drag
        data-tauri-drag-region="false"
        className="flex items-center gap-2 text-[11px]"
      >
        <button
          type="button"
          data-no-drag
          data-tauri-drag-region="false"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggleOverlay();
          }}
          title="Toggle In-Game HUD Overlay (Alt+O)"
          aria-label={`Overlay ${overlayActive ? "active" : "standby"}`}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-full cursor-pointer desktop-transition font-medium"
          style={{
            backgroundColor: overlayActive ? "var(--accent-soft)" : "var(--surface-elevated)",
            border: `1px solid ${overlayActive ? "var(--accent-border)" : "var(--border-hairline)"}`,
            color: overlayActive ? "var(--accent-fg)" : "var(--text-secondary)",
          }}
        >
          <Layers className="w-3 h-3" />
          <span>HUD</span>
          <span
            className="font-mono text-[11px] tabular-nums"
            style={{ color: overlayActive ? "var(--accent-fg)" : "var(--text-muted)" }}
          >
            {overlayActive ? "ON" : "Alt+O"}
          </span>
        </button>

        <button
          type="button"
          data-no-drag
          data-tauri-drag-region="false"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpenSettings();
          }}
          title="Settings"
          aria-label="Settings"
          className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer desktop-transition"
          style={{
            backgroundColor: "var(--surface-elevated)",
            border: "1px solid var(--border-hairline)",
            color: "var(--text-secondary)",
          }}
        >
          <Settings2 className="w-3.5 h-3.5" />
        </button>

        {onSelectTheme && (
          <div
            data-no-drag
            data-tauri-drag-region="false"
            onMouseDown={(e) => e.stopPropagation()}
            className="flex items-center gap-1.5 px-2 py-1 rounded-full"
            style={{
              backgroundColor: "var(--surface-elevated)",
              border: "1px solid var(--border-hairline)",
            }}
            role="group"
            aria-label="Theme switcher"
          >
            {THEME_SWATCHES.map((s) => {
              const selected = currentTheme === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  data-no-drag
                  data-tauri-drag-region="false"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectTheme(s.id);
                  }}
                  title={`Theme: ${s.label}`}
                  aria-label={`Theme: ${s.label}`}
                  aria-pressed={selected}
                  className="w-3.5 h-3.5 rounded-full cursor-pointer desktop-transition"
                  style={{
                    backgroundColor: s.color,
                    border: `1px solid ${s.ring}`,
                    boxShadow: selected
                      ? "0 0 0 1.5px var(--surface-elevated), 0 0 0 3px var(--accent)"
                      : "none",
                    opacity: selected ? 1 : 0.72,
                  }}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Right: Window Controls */}
      <div
        data-no-drag
        data-tauri-drag-region="false"
        onMouseDown={(e) => e.stopPropagation()}
        className="flex items-center h-full ml-2"
      >
        <button
          type="button"
          data-no-drag
          data-tauri-drag-region="false"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={handleMinimize}
          className="h-full w-[44px] flex items-center justify-center cursor-pointer desktop-transition hover:bg-[var(--surface-hover)]"
          style={{ color: "var(--text-secondary)" }}
          title="Minimize"
          aria-label="Minimize"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          data-no-drag
          data-tauri-drag-region="false"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={handleMaximize}
          className="h-full w-[44px] flex items-center justify-center cursor-pointer desktop-transition hover:bg-[var(--surface-hover)]"
          style={{ color: "var(--text-secondary)" }}
          title="Maximize"
          aria-label="Maximize"
        >
          <Square className="w-3 h-3" />
        </button>
        <button
          type="button"
          data-no-drag
          data-tauri-drag-region="false"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={handleClose}
          className="h-full w-[46px] flex items-center justify-center cursor-pointer desktop-transition hover:bg-[#e81123] hover:text-white"
          style={{ color: "var(--text-secondary)" }}
          title="Close"
          aria-label="Close"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
