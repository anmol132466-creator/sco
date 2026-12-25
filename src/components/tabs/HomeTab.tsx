import React, { useState, useEffect } from "react";
import {
  TelemetryData,
  PurgeResult,
  SystemStatus,
  purgeMemory,
  setTimerResolution,
  listRunningApps,
  boostProcessExe,
  optimizeNetwork,
} from "../../lib/tauri";
import { TabId } from "../NavRail";
import {
  Zap,
  HardDrive,
  Tv,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Clock,
  Rocket,
  Globe,
  Loader2,
  RefreshCw,
} from "lucide-react";

interface HomeTabProps {
  telemetry: TelemetryData;
  overlayActive: boolean;
  onNavigateToTab: (tab: TabId) => void;
  lastPurgeFreedMb: number | null;
  onPurgeExecuted: (result: PurgeResult) => void;
  systemStatus?: SystemStatus | null;
  onRefreshSystemStatus?: () => void;
}

export const HomeTab: React.FC<HomeTabProps> = ({
  telemetry,
  overlayActive,
  onNavigateToTab,
  lastPurgeFreedMb,
  onPurgeExecuted,
  systemStatus,
  onRefreshSystemStatus,
}) => {
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [optimizationStep, setOptimizationStep] = useState<string>("");
  const [feedback, setFeedback] = useState<{ kind: "ok" | "warn"; text: string } | null>(() => {
    const saved = localStorage.getItem("apex_last_master_optimize_summary");
    return saved ? { kind: "ok", text: saved } : null;
  });

  const [autoLaunchOptimize, setAutoLaunchOptimize] = useState<boolean>(() => {
    return localStorage.getItem("apex_auto_optimize_on_launch") === "true";
  });

  const [timerResActive, setTimerResActive] = useState<boolean>(() => {
    return localStorage.getItem("apex_timer_resolution_active") === "true";
  });
  const [timerResMsg, setTimerResMsg] = useState<string>("Default OS scheduling");

  const [runningApps, setRunningApps] = useState<string[]>([]);
  const [selectedExe, setSelectedExe] = useState<string>("");
  const [isExeBoosted, setIsExeBoosted] = useState<boolean>(false);
  const [isRefreshingApps, setIsRefreshingApps] = useState<boolean>(false);
  const [isBoostingExe, setIsBoostingExe] = useState<boolean>(false);
  const [boostNote, setBoostNote] = useState<string | null>(null);

  const [isOptimizingNetwork, setIsOptimizingNetwork] = useState(false);
  const [networkNote, setNetworkNote] = useState<string | null>(null);

  useEffect(() => {
    if (systemStatus) {
      setTimerResActive(systemStatus.timer_resolution_active);
      if (systemStatus.timer_resolution_ms != null) {
        setTimerResMsg(`${systemStatus.timer_resolution_ms.toFixed(2)} ms active`);
      }
    }
  }, [systemStatus]);

  useEffect(() => {
    let mounted = true;
    listRunningApps()
      .then((apps) => {
        if (!mounted) return;
        setRunningApps(apps);
        if (apps.length > 0) setSelectedExe(apps[0]);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const handleRefreshApps = async () => {
    if (isRefreshingApps) return;
    setIsRefreshingApps(true);
    try {
      const apps = await listRunningApps();
      setRunningApps(apps);
      if (apps.length > 0 && (!selectedExe || !apps.includes(selectedExe))) {
        setSelectedExe(apps[0]);
      }
    } catch (err) {
      setBoostNote(err instanceof Error ? err.message : String(err));
    } finally {
      setIsRefreshingApps(false);
    }
  };

  const handleToggleTimerRes = async (val: boolean) => {
    setTimerResActive(val);
    localStorage.setItem("apex_timer_resolution_active", val ? "true" : "false");
    try {
      const res = await setTimerResolution(val);
      setTimerResMsg(res);
      onRefreshSystemStatus?.();
    } catch (err) {
      setTimerResActive(!val);
      setTimerResMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleBoostExe = async () => {
    if (!selectedExe || isBoostingExe) return;
    setIsBoostingExe(true);
    setBoostNote(null);
    const nextState = !isExeBoosted;
    try {
      const msg = await boostProcessExe(selectedExe, nextState);
      setIsExeBoosted(nextState);
      setBoostNote(msg);
    } catch (err) {
      setBoostNote(err instanceof Error ? err.message : String(err));
    } finally {
      setIsBoostingExe(false);
    }
  };

  const handleOptimizeNetwork = async () => {
    if (isOptimizingNetwork) return;
    setIsOptimizingNetwork(true);
    setNetworkNote(null);
    try {
      const res = await optimizeNetwork();
      setNetworkNote(res);
    } catch (err) {
      setNetworkNote(err instanceof Error ? err.message : String(err));
    } finally {
      setIsOptimizingNetwork(false);
    }
  };

  const handleToggleAutoLaunch = (val: boolean) => {
    setAutoLaunchOptimize(val);
    localStorage.setItem("apex_auto_optimize_on_launch", val ? "true" : "false");
  };

  const runMasterOptimize = async () => {
    if (isOptimizing) return;
    setIsOptimizing(true);
    setFeedback(null);

    try {
      setOptimizationStep("Trimming working sets and memory lists...");
      const purgeRes = await purgeMemory(true, true);
      onPurgeExecuted(purgeRes);

      setOptimizationStep("Setting high-precision kernel timer...");
      try {
        const tRes = await setTimerResolution(true);
        setTimerResActive(true);
        localStorage.setItem("apex_timer_resolution_active", "true");
        setTimerResMsg(tRes);
      } catch (err) {
        setTimerResMsg(err instanceof Error ? err.message : String(err));
      }

      setOptimizationStep("Flushing DNS cache and verifying TCP stack...");
      try {
        const netMsg = await optimizeNetwork();
        setNetworkNote(netMsg);
      } catch (err) {
        setNetworkNote(err instanceof Error ? err.message : String(err));
      }

      let boostedSuffix = "";
      if (selectedExe) {
        setOptimizationStep(`Prioritizing ${selectedExe}...`);
        try {
          await boostProcessExe(selectedExe, true);
          setIsExeBoosted(true);
          boostedSuffix = ` · ${selectedExe} boosted`;
        } catch (err) {
          setBoostNote(err instanceof Error ? err.message : String(err));
        }
      }

      const elevationNote = purgeRes.requires_elevation
        ? " (run as Administrator for full standby purge)"
        : "";
      const summary = `Freed ${purgeRes.freed_mb.toLocaleString()} MB · Timer locked · DNS flushed${boostedSuffix}${elevationNote}`;
      setFeedback({
        kind: purgeRes.requires_elevation ? "warn" : "ok",
        text: summary,
      });
      localStorage.setItem("apex_last_master_optimize_summary", summary);
      onRefreshSystemStatus?.();
    } catch (err) {
      setFeedback({
        kind: "warn",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsOptimizing(false);
      setOptimizationStep("");
    }
  };

  return (
    <div className="flex-1 p-6 overflow-y-auto space-y-5">
      {/* Page Header + Primary Action Card */}
      <section className="app-card p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-xl">
            <div className="section-label">System Optimization</div>
            <h1
              className="text-[22px] font-semibold tracking-tight"
              style={{ color: "var(--text-primary)" }}
            >
              Performance Overview
            </h1>
            <p className="text-[13px]" style={{ color: "var(--text-secondary)" }}>
              Run a single pass to trim background working sets, lock timer resolution, flush DNS, and prioritize your active app.
            </p>
          </div>

          <button
            type="button"
            onClick={runMasterOptimize}
            disabled={isOptimizing}
            className="btn-primary px-5 py-2.5 text-[13px] flex items-center gap-2 flex-shrink-0"
          >
            {isOptimizing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Zap className="w-4 h-4" />
            )}
            <span>{isOptimizing ? "Optimizing..." : "Optimize System"}</span>
          </button>
        </div>

        {/* Inline Status Strip */}
        {(isOptimizing || feedback) && (
          <div
            className="px-3.5 py-2.5 rounded-lg flex items-center gap-2.5 text-[12px]"
            style={{
              backgroundColor:
                isOptimizing
                  ? "var(--surface-elevated)"
                  : feedback?.kind === "warn"
                  ? "var(--status-warn-soft)"
                  : "var(--status-ok-soft)",
              border: "1px solid var(--border-hairline)",
              color:
                isOptimizing
                  ? "var(--text-secondary)"
                  : feedback?.kind === "warn"
                  ? "var(--status-warn-fg)"
                  : "var(--status-ok-fg)",
            }}
          >
            {isOptimizing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin flex-shrink-0" />
            ) : feedback?.kind === "warn" ? (
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" />
            )}
            <span className="tabular-nums">
              {isOptimizing ? optimizationStep : feedback?.text}
            </span>
          </div>
        )}

        {/* Footer Controls */}
        <div
          className="pt-4 flex flex-wrap items-center justify-between gap-3 text-[12px]"
          style={{ borderTop: "1px solid var(--border-hairline)" }}
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums" style={{ color: "var(--text-muted)" }}>
            {systemStatus?.cpu_brand && <span>{systemStatus.cpu_brand}</span>}
            {systemStatus?.windows_build && <span>{systemStatus.windows_build}</span>}
          </div>

          <label className="flex items-center gap-2.5 cursor-pointer">
            <span style={{ color: "var(--text-secondary)" }}>Optimize on launch</span>
            <button
              type="button"
              role="switch"
              aria-checked={autoLaunchOptimize}
              onClick={() => handleToggleAutoLaunch(!autoLaunchOptimize)}
              className="w-9 h-5 rounded-full p-0.5 cursor-pointer desktop-transition flex items-center"
              style={{
                backgroundColor: autoLaunchOptimize ? "var(--accent)" : "var(--surface-elevated)",
                border: `1px solid ${autoLaunchOptimize ? "var(--accent)" : "var(--border-strong)"}`,
                justifyContent: autoLaunchOptimize ? "flex-end" : "flex-start",
              }}
            >
              <span
                className="w-3.5 h-3.5 rounded-full bg-white shadow-sm"
              />
            </button>
          </label>
        </div>
      </section>

      {/* 3 Discrete Optimization Modules */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Timer Resolution */}
        <div className="app-card p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4" style={{ color: "var(--text-secondary)" }} />
                <span className="text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>
                  Timer Resolution
                </span>
              </div>
              <span
                className="text-[11px] font-medium px-2 py-0.5 rounded-full tabular-nums"
                style={{
                  backgroundColor: timerResActive ? "var(--status-ok-soft)" : "var(--surface-elevated)",
                  color: timerResActive ? "var(--status-ok-fg)" : "var(--text-muted)",
                  border: "1px solid var(--border-hairline)",
                }}
              >
                {timerResActive ? "0.50 ms" : "Default"}
              </span>
            </div>
            <p className="text-[12px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              Requests tighter Windows scheduler granularity for steadier frame pacing. Restored automatically on exit.
            </p>
          </div>
          <div
            className="pt-3 flex items-center justify-between gap-2"
            style={{ borderTop: "1px solid var(--border-hairline)" }}
          >
            <span className="text-[11px] font-mono tabular-nums truncate" style={{ color: "var(--text-muted)" }}>
              {timerResMsg}
            </span>
            <button
              type="button"
              onClick={() => handleToggleTimerRes(!timerResActive)}
              className="px-3 py-1.5 text-[12px] flex-shrink-0 btn-secondary"
              style={
                timerResActive
                  ? {
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent-border)",
                      color: "var(--accent-fg)",
                    }
                  : undefined
              }
            >
              {timerResActive ? "Restore" : "Enable"}
            </button>
          </div>
        </div>

        {/* Process Priority */}
        <div className="app-card p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Rocket className="w-4 h-4" style={{ color: "var(--text-secondary)" }} />
                <span className="text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>
                  Process Priority
                </span>
              </div>
              <span
                className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                style={{
                  backgroundColor: isExeBoosted ? "var(--status-ok-soft)" : "var(--surface-elevated)",
                  color: isExeBoosted ? "var(--status-ok-fg)" : "var(--text-muted)",
                  border: "1px solid var(--border-hairline)",
                }}
              >
                {isExeBoosted ? "High" : "Normal"}
              </span>
            </div>

            <div className="flex items-center gap-1.5 min-w-0">
              <select
                value={selectedExe}
                onChange={(e) => {
                  setSelectedExe(e.target.value);
                  setIsExeBoosted(false);
                  setBoostNote(null);
                }}
                className="flex-1 min-w-0 app-input px-2.5 py-1.5 text-[12px] font-mono cursor-pointer truncate"
              >
                {runningApps.length === 0 ? (
                  <option value="">No visible apps</option>
                ) : (
                  runningApps.map((app) => (
                    <option key={app} value={app}>
                      {app}
                    </option>
                  ))
                )}
              </select>
              <button
                type="button"
                onClick={handleRefreshApps}
                disabled={isRefreshingApps}
                title="Refresh running apps"
                aria-label="Refresh running apps"
                className="p-1.5 btn-secondary flex-shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingApps ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          <div
            className="pt-3 flex items-center justify-between gap-2"
            style={{ borderTop: "1px solid var(--border-hairline)" }}
          >
            <span
              className="text-[11px] truncate"
              style={{ color: "var(--text-muted)" }}
              title={boostNote || selectedExe || "Select a process"}
            >
              {boostNote || selectedExe || "No process selected"}
            </span>
            <button
              type="button"
              onClick={handleToggleBoostExe}
              disabled={!selectedExe || isBoostingExe}
              className="px-3 py-1.5 text-[12px] flex-shrink-0 btn-secondary flex items-center gap-1.5"
            >
              {isBoostingExe && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>{isExeBoosted ? "Reset" : "Boost"}</span>
            </button>
          </div>
        </div>

        {/* Network & DNS */}
        <div className="app-card p-5 flex flex-col justify-between gap-4">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4" style={{ color: "var(--text-secondary)" }} />
                <span className="text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>
                  Network &amp; DNS
                </span>
              </div>
              <span
                className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                style={{
                  backgroundColor: "var(--surface-elevated)",
                  color: "var(--text-muted)",
                  border: "1px solid var(--border-hairline)",
                }}
              >
                Utility
              </span>
            </div>
            <p className="text-[12px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              Clears the local DNS resolver cache and verifies Windows TCP auto-tuning settings.
            </p>
          </div>

          <div
            className="pt-3 flex items-center justify-between gap-2"
            style={{ borderTop: "1px solid var(--border-hairline)" }}
          >
            <span className="text-[11px] truncate" style={{ color: "var(--text-muted)" }}>
              {networkNote || "Ready to flush"}
            </span>
            <button
              type="button"
              onClick={handleOptimizeNetwork}
              disabled={isOptimizingNetwork}
              className="px-3 py-1.5 text-[12px] flex-shrink-0 btn-secondary flex items-center gap-1.5"
            >
              {isOptimizingNetwork && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>Flush DNS</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2 Summary Navigation Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => onNavigateToTab("memory")}
          className="app-card app-card-interactive p-5 text-left flex flex-col justify-between gap-4 cursor-pointer group"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4" style={{ color: "var(--text-secondary)" }} />
                <span className="section-label">Memory Optimizer</span>
              </div>
              <span
                className="text-[11px] font-mono font-medium tabular-nums px-2 py-0.5 rounded-full"
                style={{
                  backgroundColor: "var(--surface-elevated)",
                  color: "var(--text-secondary)",
                  border: "1px solid var(--border-hairline)",
                }}
              >
                {telemetry.ram_percent.toFixed(1)}% used
              </span>
            </div>
            <div className="flex items-baseline gap-2.5">
              <span
                className="text-[28px] font-semibold tracking-tight font-mono tabular-nums"
                style={{ color: "var(--text-primary)" }}
              >
                {telemetry.ram_used_gb.toFixed(1)}
              </span>
              <span className="text-[13px] font-mono tabular-nums" style={{ color: "var(--text-muted)" }}>
                / {telemetry.ram_total_gb.toFixed(1)} GB
              </span>
            </div>
            <div className="flex items-center gap-4 text-[12px] tabular-nums" style={{ color: "var(--text-secondary)" }}>
              <span>Standby {telemetry.ram_standby_gb.toFixed(1)} GB</span>
              {lastPurgeFreedMb !== null && lastPurgeFreedMb > 0 && (
                <span style={{ color: "var(--status-ok-fg)" }}>
                  Last purge +{lastPurgeFreedMb.toLocaleString()} MB
                </span>
              )}
            </div>
          </div>
          <div
            className="pt-3 flex items-center justify-between text-[12px] font-medium"
            style={{
              borderTop: "1px solid var(--border-hairline)",
              color: "var(--text-secondary)",
            }}
          >
            <span>Open Memory Optimizer</span>
            <ArrowRight className="w-3.5 h-3.5 desktop-transition group-hover:translate-x-0.5" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateToTab("overlay")}
          className="app-card app-card-interactive p-5 text-left flex flex-col justify-between gap-4 cursor-pointer group"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Tv className="w-4 h-4" style={{ color: "var(--text-secondary)" }} />
                <span className="section-label">Stream HUD Overlay</span>
              </div>
              <span
                className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                style={{
                  backgroundColor: overlayActive ? "var(--status-ok-soft)" : "var(--surface-elevated)",
                  color: overlayActive ? "var(--status-ok-fg)" : "var(--text-muted)",
                  border: "1px solid var(--border-hairline)",
                }}
              >
                {overlayActive ? "Active" : "Standby"}
              </span>
            </div>
            <div
              className="text-[28px] font-semibold tracking-tight font-mono"
              style={{ color: "var(--text-primary)" }}
            >
              Alt + O
            </div>
            <div className="flex items-center gap-4 text-[12px]" style={{ color: "var(--text-secondary)" }}>
              <span>Click-through gaming HUD</span>
              <span>Hover-to-scroll chat</span>
            </div>
          </div>
          <div
            className="pt-3 flex items-center justify-between text-[12px] font-medium"
            style={{
              borderTop: "1px solid var(--border-hairline)",
              color: "var(--text-secondary)",
            }}
          >
            <span>Configure Stream HUD</span>
            <ArrowRight className="w-3.5 h-3.5 desktop-transition group-hover:translate-x-0.5" />
          </div>
        </button>
      </div>
    </div>
  );
};
