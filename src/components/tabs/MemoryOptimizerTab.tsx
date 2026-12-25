import React, { useState } from "react";
import { TelemetryData, PurgeResult, SystemStatus, purgeMemory } from "../../lib/tauri";
import { HardDrive, CheckCircle2, AlertTriangle, Loader2, Sparkles } from "lucide-react";

interface MemoryOptimizerTabProps {
  telemetry: TelemetryData;
  autoPurgeEnabled: boolean;
  onToggleAutoPurge: (val: boolean) => void;
  lastPurgeResult: PurgeResult | null;
  onPurgeExecuted: (result: PurgeResult) => void;
  systemStatus?: SystemStatus | null;
}

export const MemoryOptimizerTab: React.FC<MemoryOptimizerTabProps> = ({
  telemetry,
  autoPurgeEnabled,
  onToggleAutoPurge,
  lastPurgeResult,
  onPurgeExecuted,
  systemStatus,
}) => {
  const [purgeStandby, setPurgeStandby] = useState(true);
  const [trimWorkingSet, setTrimWorkingSet] = useState(true);
  const [isPurging, setIsPurging] = useState(false);
  const [purgeFeedback, setPurgeFeedback] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);

  const ramTotalMb = telemetry.ram_total_mb || 32768;
  const ramUsedPct = Number(((telemetry.ram_used_mb / ramTotalMb) * 100).toFixed(1));
  const ramStandbyPct = Number(((telemetry.ram_standby_mb / ramTotalMb) * 100).toFixed(1));
  const ramFreeMb = Math.max(0, ramTotalMb - telemetry.ram_used_mb - telemetry.ram_standby_mb);
  const ramFreePct = Number(Math.max(0, 100 - ramUsedPct - ramStandbyPct).toFixed(1));

  const handlePurge = async () => {
    if (isPurging || (!purgeStandby && !trimWorkingSet)) return;
    setIsPurging(true);
    setPurgeFeedback(null);
    try {
      const res = await purgeMemory(purgeStandby, trimWorkingSet);
      onPurgeExecuted(res);
      if (res.requires_elevation) {
        setPurgeFeedback({
          kind: "warn",
          text: `Reclaimed ${res.freed_mb.toLocaleString()} MB from working sets. Run as Administrator to purge the Standby List.`,
        });
      } else {
        setPurgeFeedback({
          kind: "ok",
          text: `Reclaimed ${res.freed_mb.toLocaleString()} MB · Now using ${(res.new_used_mb / 1024).toFixed(1)} GB`,
        });
      }
    } catch (err) {
      setPurgeFeedback({
        kind: "warn",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsPurging(false);
    }
  };

  return (
    <div className="flex-1 p-6 overflow-y-auto space-y-5 flex flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <div className="section-label">Memory Management</div>
          <h1 className="text-[22px] font-semibold tracking-tight" style={{ color: "var(--text-primary)" }}>
            Memory Optimizer
          </h1>
        </div>
        {systemStatus && !systemStatus.is_admin && (
          <div
            className="px-3 py-1.5 rounded-lg flex items-center gap-2 text-[12px]"
            style={{
              backgroundColor: "var(--status-warn-soft)",
              color: "var(--status-warn-fg)",
              border: "1px solid var(--border-hairline)",
            }}
          >
            <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
            <span>Standard mode — Standby purge requires Administrator</span>
          </div>
        )}
      </div>

      {/* 4 Metric Tiles */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          {
            label: "Total",
            value: (ramTotalMb / 1024).toFixed(1),
            sub: `${ramTotalMb.toLocaleString()} MB`,
            dot: "var(--text-muted)",
          },
          {
            label: "In Use",
            value: (telemetry.ram_used_mb / 1024).toFixed(1),
            sub: `${telemetry.ram_used_mb.toLocaleString()} MB · ${ramUsedPct.toFixed(1)}%`,
            dot: "var(--status-ok)",
          },
          {
            label: "Standby",
            value: (telemetry.ram_standby_mb / 1024).toFixed(1),
            sub: `${telemetry.ram_standby_mb.toLocaleString()} MB · ${ramStandbyPct.toFixed(1)}%`,
            dot: "var(--status-warn)",
          },
          {
            label: "Free",
            value: (ramFreeMb / 1024).toFixed(1),
            sub: `${ramFreeMb.toLocaleString()} MB · ${ramFreePct.toFixed(1)}%`,
            dot: "var(--border-strong)",
          },
        ].map((stat) => (
          <div key={stat.label} className="app-card p-5 space-y-2">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: stat.dot }} />
              <span className="section-label">{stat.label}</span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span
                className="text-[28px] font-semibold font-mono tabular-nums tracking-tight"
                style={{ color: "var(--text-primary)" }}
              >
                {stat.value}
              </span>
              <span className="text-[13px] font-mono" style={{ color: "var(--text-muted)" }}>
                GB
              </span>
            </div>
            <div className="text-[11px] font-mono tabular-nums" style={{ color: "var(--text-secondary)" }}>
              {stat.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Allocation Bar */}
      <div className="app-card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4" style={{ color: "var(--text-secondary)" }} />
            <span className="section-label">Physical Allocation</span>
          </div>
          <span className="text-[12px] font-mono tabular-nums" style={{ color: "var(--text-secondary)" }}>
            {(telemetry.ram_used_mb + telemetry.ram_standby_mb).toLocaleString()} / {ramTotalMb.toLocaleString()} MB
          </span>
        </div>

        <div
          className="h-3 w-full rounded-full flex overflow-hidden p-0.5 gap-0.5"
          style={{
            backgroundColor: "var(--surface-elevated)",
            border: "1px solid var(--border-hairline)",
          }}
        >
          <div
            style={{ width: `${ramUsedPct}%`, backgroundColor: "var(--status-ok)" }}
            className="h-full rounded-l-full transition-[width] duration-300"
            title={`In Use: ${telemetry.ram_used_mb.toLocaleString()} MB (${ramUsedPct.toFixed(1)}%)`}
          />
          <div
            style={{ width: `${ramStandbyPct}%`, backgroundColor: "var(--status-warn)" }}
            className="h-full transition-[width] duration-300"
            title={`Standby: ${telemetry.ram_standby_mb.toLocaleString()} MB (${ramStandbyPct.toFixed(1)}%)`}
          />
          <div
            style={{ width: `${ramFreePct}%`, backgroundColor: "var(--border-hairline)" }}
            className="h-full rounded-r-full transition-[width] duration-300"
            title={`Free: ${ramFreeMb.toLocaleString()} MB (${ramFreePct.toFixed(1)}%)`}
          />
        </div>

        <div className="flex flex-wrap gap-5 text-[12px] font-mono tabular-nums" style={{ color: "var(--text-secondary)" }}>
          <span>In Use {ramUsedPct.toFixed(1)}%</span>
          <span>Standby {ramStandbyPct.toFixed(1)}%</span>
          <span>Free {ramFreePct.toFixed(1)}%</span>
        </div>
      </div>

      {/* Action Card */}
      <div className="app-card p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-[15px] font-semibold" style={{ color: "var(--text-primary)" }}>
              Reclaim Memory
            </h2>
            <p className="text-[13px]" style={{ color: "var(--text-secondary)" }}>
              Choose which Windows memory regions to flush before launching a game or stream.
            </p>
          </div>
          <button
            type="button"
            onClick={handlePurge}
            disabled={isPurging || (!purgeStandby && !trimWorkingSet)}
            className="btn-primary px-5 py-2.5 text-[13px] flex items-center gap-2 flex-shrink-0"
          >
            {isPurging ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            <span>{isPurging ? "Purging..." : "Purge Memory"}</span>
          </button>
        </div>

        <div
          className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-4"
          style={{ borderTop: "1px solid var(--border-hairline)" }}
        >
          {[
            {
              checked: purgeStandby,
              onChange: setPurgeStandby,
              title: "Standby Cache",
              desc: "Clears cached file pages via NtSetSystemInformation (requires Admin).",
            },
            {
              checked: trimWorkingSet,
              onChange: setTrimWorkingSet,
              title: "Working Sets",
              desc: "Trims idle memory pages across accessible background processes.",
            },
            {
              checked: autoPurgeEnabled,
              onChange: onToggleAutoPurge,
              title: "Auto-Purge > 80%",
              desc: "Runs automatically when physical RAM exceeds 80% utilization.",
            },
          ].map((opt) => (
            <label
              key={opt.title}
              className="app-elevated p-3.5 flex items-start gap-3 cursor-pointer desktop-transition hover:border-[var(--border-strong)]"
            >
              <input
                type="checkbox"
                checked={opt.checked}
                onChange={(e) => opt.onChange(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[var(--accent)] cursor-pointer flex-shrink-0"
              />
              <div className="space-y-0.5">
                <div className="text-[13px] font-medium" style={{ color: "var(--text-primary)" }}>
                  {opt.title}
                </div>
                <div className="text-[12px] leading-snug" style={{ color: "var(--text-secondary)" }}>
                  {opt.desc}
                </div>
              </div>
            </label>
          ))}
        </div>

        {(purgeFeedback || lastPurgeResult) && (
          <div
            className="px-3.5 py-2.5 rounded-lg flex items-center gap-2.5 text-[12px] tabular-nums"
            style={{
              backgroundColor:
                purgeFeedback?.kind === "warn" ? "var(--status-warn-soft)" : "var(--status-ok-soft)",
              color: purgeFeedback?.kind === "warn" ? "var(--status-warn-fg)" : "var(--status-ok-fg)",
              border: "1px solid var(--border-hairline)",
            }}
          >
            {purgeFeedback?.kind === "warn" ? (
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            )}
            <span>
              {purgeFeedback
                ? purgeFeedback.text
                : `Last purge freed ${lastPurgeResult!.freed_mb.toLocaleString()} MB`}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
