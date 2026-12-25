import React from "react";
import { Zap, HardDrive, Tv } from "lucide-react";
import { isTauri } from "../lib/tauri";

export type TabId = "home" | "memory" | "overlay";

interface NavRailProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  overlayActive: boolean;
}

const TABS: { id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "home", label: "Home", icon: Zap },
  { id: "memory", label: "Memory", icon: HardDrive },
  { id: "overlay", label: "Stream HUD", icon: Tv },
];

export const NavRail: React.FC<NavRailProps> = ({
  activeTab,
  onSelectTab,
  overlayActive,
}) => {
  const tauriActive = isTauri();

  return (
    <aside
      className="group w-[60px] hover:w-[216px] flex flex-col justify-between flex-shrink-0 select-none h-full backdrop-blur-xl py-3 overflow-hidden z-20 transition-[width] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]"
      style={{
        backgroundColor: "var(--surface-chrome)",
        borderRight: "1px solid var(--border-hairline)",
      }}
    >
      {/* Navigation Links */}
      <nav className="flex flex-col gap-1 w-full px-2" aria-label="Primary">
        <div className="px-2.5 pb-1.5 section-label opacity-0 group-hover:opacity-100 transition-opacity duration-150 whitespace-nowrap overflow-hidden">
          Workspace
        </div>
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              title={tab.label}
              aria-label={tab.label}
              aria-current={isActive ? "page" : undefined}
              className="relative w-full h-10 rounded-lg flex items-center gap-3 px-3 cursor-pointer desktop-transition overflow-hidden whitespace-nowrap"
              style={{
                backgroundColor: isActive ? "var(--surface-elevated)" : "transparent",
                color: isActive ? "var(--text-primary)" : "var(--text-secondary)",
                border: `1px solid ${isActive ? "var(--border-hairline)" : "transparent"}`,
              }}
            >
              {isActive && (
                <span
                  className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full"
                  style={{ backgroundColor: "var(--accent)" }}
                />
              )}
              <span
                className="flex-shrink-0 flex items-center justify-center"
                style={{ color: isActive ? "var(--accent-fg)" : "inherit" }}
              >
                <Icon className="w-[17px] h-[17px]" />
              </span>
              <span className="text-[13px] font-medium tracking-tight opacity-0 group-hover:opacity-100 transition-opacity duration-150 truncate">
                {tab.label}
              </span>
              {tab.id === "overlay" && overlayActive && (
                <span
                  className="ml-auto w-1.5 h-1.5 rounded-full flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity duration-150"
                  style={{ backgroundColor: "var(--status-ok)" }}
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Footer Runtime Status */}
      <div
        className="flex flex-col gap-1 w-full pt-3 px-2 overflow-hidden"
        style={{ borderTop: "1px solid var(--border-hairline)" }}
      >
        <div className="flex items-center gap-2.5 px-3 py-1 text-[11px] font-medium whitespace-nowrap overflow-hidden">
          <span
            className="w-2 h-2 rounded-full inline-block flex-shrink-0"
            style={{
              backgroundColor: tauriActive ? "var(--status-ok)" : "var(--status-warn)",
            }}
            title={tauriActive ? "Offline desktop IPC connected" : "Browser preview mode"}
          />
          <span
            className="opacity-0 group-hover:opacity-100 transition-opacity duration-150 truncate"
            style={{ color: "var(--text-muted)" }}
          >
            {tauriActive ? "Offline Local" : "Preview Mode"}
          </span>
        </div>
      </div>
    </aside>
  );
};
