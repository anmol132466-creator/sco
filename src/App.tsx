import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  TelemetryData,
  PurgeResult,
  SystemStatus,
  WindowMaterial,
  getTelemetry,
  getSystemStatus,
  getSavedWindowMaterial,
  setWindowVibrancy,
  isTauri,
  purgeMemory,
  loadHudConfig,
  setOverlayState,
} from "./lib/tauri";
import { TitleBar, ThemeId } from "./components/TitleBar";
import { NavRail, TabId } from "./components/NavRail";
import { HomeTab } from "./components/tabs/HomeTab";
import { MemoryOptimizerTab } from "./components/tabs/MemoryOptimizerTab";
import { StreamOverlayTab } from "./components/tabs/StreamOverlayTab";
import { OverlayView } from "./components/OverlayView";
import { ApiConfigModal } from "./components/ApiConfigModal";
import { getServicesConfig } from "./config/services";
import "./App.css";

const initialTelemetry: TelemetryData = {
  cpu_usage: 28.0,
  gpus: [{ name: "AMD Radeon 680M", utilization: 32.0 }],
  ram_used_gb: 11.2,
  ram_total_gb: 32.0,
  ram_standby_gb: 5.0,
  ram_percent: 35.0,
  ram_used_mb: 11420,
  ram_total_mb: 32768,
  ram_standby_mb: 5120,
};

const getInitialTab = (): TabId => {
  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get("tab") as TabId;
    if (tab && ["home", "memory", "overlay"].includes(tab)) {
      return tab;
    }
  }
  return "home";
};

export function App() {
  const isOverlayWindow = useMemo(() => {
    if (typeof window === "undefined") return false;
    if (window.location.hash === "#overlay" || window.location.search.includes("overlay")) {
      return true;
    }
    try {
      return getCurrentWindow().label === "overlay";
    } catch {
      return false;
    }
  }, []);

  const [activeTab, setActiveTab] = useState<TabId>(getInitialTab());
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const [theme, setTheme] = useState<ThemeId>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("apexpulse_theme") as ThemeId;
      if (saved && ["black", "dark-gray", "light-gray", "white"].includes(saved)) {
        return saved;
      }
    }
    return "black";
  });

  const [material, setMaterial] = useState<WindowMaterial>(() => getSavedWindowMaterial());

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("apexpulse_theme", theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute("data-material", material);
    if (!isTauri() && !isOverlayWindow) {
      document.documentElement.setAttribute("data-preview", "true");
    } else {
      document.documentElement.removeAttribute("data-preview");
    }
    if (!isOverlayWindow) {
      void setWindowVibrancy(theme, material);
    }
  }, [theme, material, isOverlayWindow]);

  const [telemetry, setTelemetry] = useState<TelemetryData>(initialTelemetry);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);

  const [autoPurgeEnabled, setAutoPurgeEnabled] = useState(false);
  const [lastPurgeResult, setLastPurgeResult] = useState<PurgeResult | null>(null);
  const lastAutoPurgeRef = useRef<number>(0);

  const [overlayActive, setOverlayActive] = useState(false);
  const [overlayOpacity, setOverlayOpacity] = useState(90);
  const [overlayScale, setOverlayScale] = useState(100);
  const [streamId, setStreamId] = useState(() => getServicesConfig().defaultYouTubeChannel || "");
  const overlayBusyRef = useRef(false);

  const refreshSystemStatus = useCallback(async () => {
    try {
      const status = await getSystemStatus();
      setSystemStatus(status);
    } catch (err) {
      console.warn("Failed to fetch system status:", err);
    }
  }, []);

  useEffect(() => {
    if (isOverlayWindow) return;
    void refreshSystemStatus();
  }, [isOverlayWindow, refreshSystemStatus]);

  const toggleNativeOverlay = useCallback(async () => {
    if (overlayBusyRef.current) return;
    overlayBusyRef.current = true;
    const nextActive = !overlayActive;
    setOverlayActive(nextActive);
    try {
      const hudConfig = await loadHudConfig();
      await setOverlayState(
        nextActive,
        hudConfig.targetHwnd === 0 ? null : hudConfig.targetHwnd,
        hudConfig.clickThrough ?? true
      );
    } catch (err) {
      console.error("Failed to toggle overlay:", err);
      setOverlayActive(!nextActive);
    } finally {
      overlayBusyRef.current = false;
    }
  }, [overlayActive]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === "o" || e.key === "O")) {
        e.preventDefault();
        void toggleNativeOverlay();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleNativeOverlay]);

  useEffect(() => {
    const autoOptimize = localStorage.getItem("apex_auto_optimize_on_launch") === "true";
    if (autoOptimize && !isOverlayWindow) {
      purgeMemory(true, true)
        .then((res) => setLastPurgeResult(res))
        .catch(() => {});
    }
  }, [isOverlayWindow]);

  const isFetchingRef = useRef(false);
  const autoPurgeEnabledRef = useRef(autoPurgeEnabled);
  useEffect(() => {
    autoPurgeEnabledRef.current = autoPurgeEnabled;
  }, [autoPurgeEnabled]);

  useEffect(() => {
    let isMounted = true;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      if (isFetchingRef.current) {
        if (isMounted) timerId = setTimeout(poll, 1000);
        return;
      }

      isFetchingRef.current = true;
      try {
        const data = await getTelemetry();
        if (!isMounted) return;
        setTelemetry(data);

        const totalMb = data.ram_total_mb || 32768;
        const usedMb = data.ram_used_mb || 0;
        const usedPct = usedMb / totalMb;
        const now = Date.now();
        if (autoPurgeEnabledRef.current && usedPct >= 0.8 && now - lastAutoPurgeRef.current > 30000) {
          lastAutoPurgeRef.current = now;
          purgeMemory(true, true)
            .then((res) => {
              if (isMounted) setLastPurgeResult(res);
            })
            .catch(() => {});
        }
      } catch (err) {
        console.error("Telemetry fetch failed:", err);
      } finally {
        isFetchingRef.current = false;
        if (isMounted) timerId = setTimeout(poll, 1000);
      }
    };

    poll();

    return () => {
      isMounted = false;
      if (timerId) clearTimeout(timerId);
    };
  }, []);

  const handleToggleOverlay = () => {
    void toggleNativeOverlay();
  };

  if (isOverlayWindow) {
    return (
      <OverlayView
        telemetry={telemetry}
        opacity={overlayOpacity}
        scale={overlayScale}
        streamId={streamId}
      />
    );
  }

  const handleSelectTab = (tab: TabId) => {
    setActiveTab(tab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", tab);
      window.history.replaceState({}, "", url.toString());
    }
  };

  return (
    <div className="app-shell flex flex-col h-screen w-screen rounded-xl select-none overflow-hidden desktop-transition">
      <TitleBar
        overlayActive={overlayActive}
        onToggleOverlay={handleToggleOverlay}
        onOpenSettings={() => setIsSettingsOpen(true)}
        currentTheme={theme}
        onSelectTheme={setTheme}
        systemStatus={systemStatus}
      />

      <div className="flex flex-1 min-h-0 overflow-hidden bg-transparent">
        <NavRail
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          overlayActive={overlayActive}
        />

        <main className="flex-1 flex flex-col min-w-0 bg-transparent overflow-hidden">
          {activeTab === "home" && (
            <HomeTab
              telemetry={telemetry}
              overlayActive={overlayActive}
              onNavigateToTab={handleSelectTab}
              lastPurgeFreedMb={lastPurgeResult ? lastPurgeResult.freed_mb : null}
              onPurgeExecuted={setLastPurgeResult}
              systemStatus={systemStatus}
              onRefreshSystemStatus={refreshSystemStatus}
            />
          )}

          {activeTab === "memory" && (
            <MemoryOptimizerTab
              telemetry={telemetry}
              autoPurgeEnabled={autoPurgeEnabled}
              onToggleAutoPurge={setAutoPurgeEnabled}
              lastPurgeResult={lastPurgeResult}
              onPurgeExecuted={setLastPurgeResult}
              systemStatus={systemStatus}
            />
          )}

          {activeTab === "overlay" && (
            <StreamOverlayTab
              overlayActive={overlayActive}
              onToggleOverlay={setOverlayActive}
              overlayOpacity={overlayOpacity}
              onChangeOpacity={setOverlayOpacity}
              overlayScale={overlayScale}
              onChangeScale={setOverlayScale}
              streamId={streamId}
              onChangeStreamId={setStreamId}
            />
          )}
        </main>
      </div>

      <ApiConfigModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        material={material}
        onSelectMaterial={setMaterial}
        onConfigUpdated={(cfg) => {
          if (cfg.defaultYouTubeChannel) setStreamId(cfg.defaultYouTubeChannel);
        }}
      />
    </div>
  );
}

export default App;
