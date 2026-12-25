import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { emit, listen } from "@tauri-apps/api/event";

export interface GpuTelemetry {
  name: string;
  utilization: number;
}

export interface TelemetryData {
  cpu_usage: number;
  gpus: { name: string; utilization: number }[];
  ram_used_gb: number;
  ram_total_gb: number;
  ram_standby_gb: number;
  ram_percent: number;
  // Non-optional RAM metrics (in MB) for backwards compatibility
  ram_used_mb: number;
  ram_total_mb: number;
  ram_standby_mb: number;
  // Optional legacy fields for older components if referenced
  cpu_usage_pct?: number;
  cpu_temp_c?: number;
  cpu_clock_mhz?: number;
  gpu_temp_c?: number;
  gpu_usage_pct?: number;
  fan1_rpm?: number;
  fan2_rpm?: number;
  fan_1_rpm?: number;
  fan_2_rpm?: number;
}

export interface PurgeResult {
  freed_mb: number;
  new_used_mb: number;
  status?: string;
  requires_elevation?: boolean;
}

export interface SystemStatus {
  is_admin: boolean;
  windows_build: string;
  timer_resolution_active: boolean;
  timer_resolution_ms: number | null;
  cpu_brand: string;
  total_ram_gb: number;
}

export interface InteractiveRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OpenWindow {
  hwnd: number;
  title: string;
  process_name: string;
}

export interface OverlayTarget {
  hwnd: number;
  title: string;
  exe_name: string;
}

/**
 * Check if running inside the Tauri v2 desktop environment.
 */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

// ----------------------------------------------------
// REALISTIC LIVE TICKING MOCK STATE (Browser Preview)
// ----------------------------------------------------

let mockTelemetry: TelemetryData = {
  cpu_usage: 28.4,
  gpus: [
    { name: "GPU 0: Radeon 680M (iGPU)", utilization: 18.2 },
    { name: "GPU 1: Radeon RX 6500M (dGPU)", utilization: 42.6 },
  ],
  ram_used_gb: 11.2,
  ram_total_gb: 32.0,
  ram_standby_gb: 5.0,
  ram_percent: 35.0,
  ram_used_mb: 11420,
  ram_total_mb: 32768,
  ram_standby_mb: 5120,
};

let mockOverlayState = {
  enabled: false,
  target_hwnd: null as number | null,
  click_through: true,
};

// Subtle realistic jitter tick function
function tickMockTelemetry() {
  const cpuDelta = (Math.random() - 0.48) * 1.6;
  const newCpu = Math.max(5, Math.min(99, Math.round((mockTelemetry.cpu_usage + cpuDelta) * 10) / 10));

  const updatedGpus = mockTelemetry.gpus.map((g) => ({
    ...g,
    utilization: Math.max(2, Math.min(99, Math.round((g.utilization + (Math.random() - 0.48) * 2.5) * 10) / 10)),
  }));

  const ramUsedMb = Math.max(4000, Math.min(31000, Math.round((mockTelemetry.ram_used_mb ?? 11420) + (Math.random() - 0.48) * 8)));
  const ramTotalMb = mockTelemetry.ram_total_mb ?? 32768;
  const ramUsedGb = Math.round((ramUsedMb / 1024) * 10) / 10;
  const ramTotalGb = Math.round((ramTotalMb / 1024) * 10) / 10;
  const ramPercent = Math.round((ramUsedMb / ramTotalMb) * 1000) / 10;

  mockTelemetry = {
    ...mockTelemetry,
    cpu_usage: newCpu,
    gpus: updatedGpus,
    ram_used_gb: ramUsedGb,
    ram_total_gb: ramTotalGb,
    ram_standby_gb: 5.0,
    ram_percent: ramPercent,
    ram_used_mb: ramUsedMb,
    ram_total_mb: ramTotalMb,
  };
}

// Tick periodically in browser preview (500ms refresh rate)
if (typeof window !== "undefined" && !isTauri()) {
  setInterval(tickMockTelemetry, 500);
}

// ----------------------------------------------------
// SHARED IPC CALLS (Contract with Rust Backend)
// ----------------------------------------------------

let telemetryInFlightPromise: Promise<TelemetryData> | null = null;

export async function getTelemetry(): Promise<TelemetryData> {
  // If an IPC call is already in flight, reuse its promise to prevent overlapping queues
  if (telemetryInFlightPromise) {
    return telemetryInFlightPromise;
  }

  telemetryInFlightPromise = (async () => {
    try {
      if (isTauri()) {
        try {
          const raw = await invoke<Record<string, unknown>>("get_telemetry");
          // Map both snake_case and camelCase field representations cleanly
          const rawGpus = Array.isArray(raw.gpus) ? (raw.gpus as Record<string, unknown>[]) : [];
          const mappedGpus: GpuTelemetry[] = rawGpus.length > 0
            ? rawGpus.map((g, i) => ({
              name: String(g.name ?? `GPU ${i}`),
              utilization: Number(g.utilization ?? g.usage ?? g.gpu_usage_pct ?? 0),
            }))
            : [
              {
                name: "GPU 0: Dedicated Graphics",
                utilization: Number(raw.gpu_usage_pct ?? raw.gpuUsagePct ?? raw.gpu_usage ?? raw.gpuUsage ?? 0),
              },
            ];

          const cpuUsage = Number(raw.cpu_usage ?? raw.cpu_usage_pct ?? raw.cpuUsagePct ?? raw.cpuUsage ?? 0);
          const rawTotalGb = raw.ram_total_gb != null ? Number(raw.ram_total_gb) : raw.ram_total_mb != null ? Number(raw.ram_total_mb) / 1024 : 32.0;
          const rawUsedGb = raw.ram_used_gb != null ? Number(raw.ram_used_gb) : raw.ram_used_mb != null ? Number(raw.ram_used_mb) / 1024 : 11.2;
          const rawStandbyGb = raw.ram_standby_gb != null ? Number(raw.ram_standby_gb) : raw.ram_standby_mb != null ? Number(raw.ram_standby_mb) / 1024 : 5.0;
          const rawPercent = raw.ram_percent != null ? Number(raw.ram_percent) : Number(((rawUsedGb / (rawTotalGb || 1)) * 100).toFixed(1));

          const mapped: TelemetryData = {
            cpu_usage: cpuUsage,
            gpus: mappedGpus,
            ram_used_gb: rawUsedGb,
            ram_total_gb: rawTotalGb,
            ram_standby_gb: rawStandbyGb,
            ram_percent: rawPercent,
            ram_used_mb: raw.ram_used_mb != null ? Number(raw.ram_used_mb) : Math.round(rawUsedGb * 1024),
            ram_total_mb: raw.ram_total_mb != null ? Number(raw.ram_total_mb) : Math.round(rawTotalGb * 1024),
            ram_standby_mb: raw.ram_standby_mb != null ? Number(raw.ram_standby_mb) : Math.round(rawStandbyGb * 1024),
          };
          return mapped;
        } catch (err) {
          console.error("[Tauri IPC] invoke('get_telemetry') failed:", err);
          throw new Error(String(err));
        }
      }

      tickMockTelemetry();
      return { ...mockTelemetry };
    } finally {
      telemetryInFlightPromise = null;
    }
  })();

  return telemetryInFlightPromise;
}

export async function getHardwareSpecs(): Promise<string> {
  if (isTauri()) {
    try {
      return await invoke<string>("get_hardware_specs");
    } catch (err) {
      console.error("[Tauri IPC] invoke('get_hardware_specs') failed:", err);
      return "Specs: Windows PC | CPU & GPU Online | RAM Active";
    }
  }
  return "Specs: AMD Ryzen 7 6800H | AMD Radeon 680M / RX 6500M | 32.0 GB RAM (Windows 11)";
}

export const setTimerResolution = (enable: boolean) =>
  isTauri()
    ? invoke<string>("set_timer_resolution", { enable })
    : Promise.resolve(enable ? "High precision timer enabled" : "Default timer resolution");

export const setAutoGameBoost = (enable: boolean) =>
  isTauri()
    ? invoke<string>("set_auto_game_boost", { enable })
    : Promise.resolve(enable ? "Auto Game Boost enabled (High CPU Priority) (Mock)" : "Auto Game Boost disabled (Mock)");

export const listRunningApps = () =>
  isTauri()
    ? invoke<string[]>("list_running_apps")
    : Promise.resolve(["chrome.exe", "javaw.exe", "Discord.exe", "obs64.exe", "Steam.exe", "VALORANT-Win64-Shipping.exe"]);

export const boostProcessExe = (exeName: string, enable: boolean) =>
  isTauri()
    ? invoke<string>("boost_process_exe", { exeName, enable })
    : Promise.resolve(enable ? `High CPU Priority assigned to ${exeName}` : `Normal Priority restored to ${exeName}`);

export const optimizeNetwork = () =>
  isTauri()
    ? invoke<string>("optimize_network")
    : Promise.resolve("DNS Cache Flushed & TCP Stack Optimized (Mock)");

export interface LiveChatMessageFromRust {
  id: string;
  author: string;
  author_color?: string;
  message: string;
  badge?: string | null;
  timestamp: number;
}

export interface LiveChatResponse {
  is_live?: boolean;
  viewer_count?: string | null;
  messages: LiveChatMessageFromRust[];
  channel_name?: string | null;
  channel_handle?: string | null;
  title?: string | null;
}

export interface OverlayStreamStats {
  isStreaming: boolean;
  viewerCount: string | null;
}

export interface OverlayState {
  active: boolean;
  edit_mode: boolean;
  click_through: boolean;
  target_hwnd: number;
}

export interface YTChatMessage {
  id?: string;
  user: string;
  text: string;
  timestamp: string;
  authorColor?: string;
  badge?: string | null;
  superChat?: {
    amount: string;
    color: string;
  };
}

export const fetchYoutubeLiveChat = (target: string): Promise<LiveChatResponse> =>
  isTauri()
    ? invoke<LiveChatResponse>("fetch_youtube_live_chat", { target })
    : Promise.resolve({
      is_live: false,
      viewer_count: null,
      messages: [],
      channel_name: null,
      channel_handle: null,
    });

// ────────────────────────────────────────────────────────────
// UNIFIED HUD CONFIG ARCHITECTURE
// ────────────────────────────────────────────────────────────

export interface HudWidgetCoords {
  enabled: boolean;
  x: number; // percentage 0..100
  y: number; // percentage 0..100
  scale: number; // 0.75 .. 1.5
}

export interface CustomTickerWidget extends HudWidgetCoords {
  text: string;
}

export type ChatStyleType = "minecraft" | "minimal-shadow" | "glass-pill";
export type FontFamilyType = "mono" | "sans" | "minecraft" | "orbitron" | "gaming";
export type UsernameColorMode = "rainbow" | "monochrome";

export interface HudConfig {
  enabled: boolean;
  editMode?: boolean;
  targetHwnd: number; // 0 = Fixed to Screen, or game window hwnd
  clickThrough: boolean; // true = Locked pass-through, false = Interactive Drag
  autoHideOnGameFocusLoss: boolean;

  chatWidget: HudWidgetCoords;
  telemetryPill: HudWidgetCoords;
  streamStatusBadge: HudWidgetCoords;
  sessionTimer: HudWidgetCoords;
  customTicker: CustomTickerWidget;

  chatStyle: ChatStyleType;
  messageFadeSeconds: number; // 0 = never, 5..60
  chatMaxLines: number; // 3..15
  chatWidthPx: number; // 260..650
  fontFamily: FontFamilyType;
  fontSizePx: number; // 11..26
  lineSpacing: number; // 1.1..1.8
  textOpacity: number; // 30..100
  textBackingOpacity: number; // 0..75 (default 0)
  accentColor: string;
  textColor?: string;
  superChatHighlight: boolean;
  usernameColorMode: UsernameColorMode;
  youtubeHandle: string;
  showJumpToBottomButton?: boolean;
}

export const DEFAULT_HUD_CONFIG: HudConfig = {
  enabled: false,
  editMode: false,
  targetHwnd: 0,
  clickThrough: true,
  autoHideOnGameFocusLoss: false,
  showJumpToBottomButton: false,

  chatWidget: { enabled: true, x: 2, y: 55, scale: 1 },
  telemetryPill: { enabled: true, x: 2, y: 3, scale: 1 },
  streamStatusBadge: { enabled: true, x: 78, y: 3, scale: 1 },
  sessionTimer: { enabled: true, x: 78, y: 9, scale: 1 },
  customTicker: { enabled: false, x: 2, y: 94, scale: 1, text: "SCO · Stream Chat Overlay" },

  chatStyle: "minecraft",
  messageFadeSeconds: 15,
  chatMaxLines: 8,
  chatWidthPx: 380,
  fontFamily: "minecraft",
  fontSizePx: 14,
  lineSpacing: 1.3,
  textOpacity: 100,
  textBackingOpacity: 0,
  accentColor: "#10B981",
  textColor: "#FFFFFF",
  superChatHighlight: true,
  usernameColorMode: "rainbow",
  youtubeHandle: "",
};

export const HUD_PRESETS: Record<"minimal" | "minecraft" | "clean" | "default", HudConfig> = {
  default: { ...DEFAULT_HUD_CONFIG },
  minimal: {
    ...DEFAULT_HUD_CONFIG,
    chatWidget: { enabled: false, x: 2, y: 55, scale: 1 },
    telemetryPill: { enabled: true, x: 2, y: 2, scale: 1 },
    streamStatusBadge: { enabled: false, x: 78, y: 2, scale: 1 },
    sessionTimer: { enabled: true, x: 22, y: 2, scale: 1 },
    customTicker: { enabled: false, x: 2, y: 94, scale: 1, text: "" },
    chatStyle: "minimal-shadow",
    fontFamily: "mono",
    textBackingOpacity: 0,
  },
  minecraft: {
    ...DEFAULT_HUD_CONFIG,
    chatWidget: { enabled: true, x: 2, y: 55, scale: 1 },
    telemetryPill: { enabled: true, x: 2, y: 3, scale: 1 },
    streamStatusBadge: { enabled: true, x: 78, y: 3, scale: 1 },
    sessionTimer: { enabled: true, x: 78, y: 9, scale: 1 },
    chatStyle: "minecraft",
    fontFamily: "minecraft",
    textBackingOpacity: 0,
    messageFadeSeconds: 15,
    chatMaxLines: 8,
    chatWidthPx: 380,
  },
  clean: {
    ...DEFAULT_HUD_CONFIG,
    chatWidget: { enabled: true, x: 2, y: 56, scale: 1 },
    telemetryPill: { enabled: true, x: 2, y: 3, scale: 1 },
    streamStatusBadge: { enabled: true, x: 78, y: 3, scale: 1 },
    sessionTimer: { enabled: true, x: 78, y: 9, scale: 1 },
    customTicker: { enabled: true, x: 2, y: 94, scale: 1, text: "LIVE STREAM • SCO" },
    chatStyle: "glass-pill",
    fontFamily: "sans",
    textBackingOpacity: 25,
    messageFadeSeconds: 0,
    chatMaxLines: 6,
    chatWidthPx: 360,
  },
};

const mergeHudConfig = (partial: Partial<HudConfig>): HudConfig => ({
  ...DEFAULT_HUD_CONFIG,
  ...partial,
  textColor: partial.textColor || DEFAULT_HUD_CONFIG.textColor || "#FFFFFF",
  chatWidget: { ...DEFAULT_HUD_CONFIG.chatWidget, ...partial.chatWidget },
  telemetryPill: { ...DEFAULT_HUD_CONFIG.telemetryPill, ...partial.telemetryPill },
  streamStatusBadge: { ...DEFAULT_HUD_CONFIG.streamStatusBadge, ...partial.streamStatusBadge },
  sessionTimer: { ...DEFAULT_HUD_CONFIG.sessionTimer, ...partial.sessionTimer },
  customTicker: { ...DEFAULT_HUD_CONFIG.customTicker, ...partial.customTicker },
});

export const saveHudConfig = async (config: HudConfig): Promise<void> => {
  try {
    localStorage.setItem("apex_hud_config_v2", JSON.stringify(config));
  } catch { }
  if (isTauri()) {
    try {
      await invoke("save_hud_config", { config });
    } catch (e) {
      console.warn("Failed to invoke save_hud_config:", e);
    }
    try {
      await emit("overlay://config-updated", config);
    } catch { }
  } else if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("overlay://config-updated", { detail: config }));
  }
};

export const restartOverlay = async (): Promise<string> => {
  if (isTauri()) {
    try {
      return await invoke<string>("restart_overlay");
    } catch (e) {
      console.error("Failed to invoke restart_overlay:", e);
      throw e;
    }
  }
  return "Overlay restarted (preview mode)";
};

export type WindowMaterial = "acrylic" | "mica" | "solid";

const MATERIAL_STORAGE_KEY = "apexpulse_window_material_v1";

export function getSavedWindowMaterial(): WindowMaterial {
  if (typeof window === "undefined") return "acrylic";
  try {
    const saved = localStorage.getItem(MATERIAL_STORAGE_KEY);
    if (saved === "acrylic" || saved === "mica" || saved === "solid") {
      return saved;
    }
  } catch { }
  return "acrylic";
}

export async function setWindowVibrancy(
  theme: string,
  material: WindowMaterial
): Promise<string> {
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(MATERIAL_STORAGE_KEY, material);
    } catch { }
  }
  if (isTauri()) {
    try {
      return await invoke<string>("set_window_vibrancy", { theme, material });
    } catch (err) {
      console.warn("[Tauri IPC] set_window_vibrancy failed:", err);
      return String(err);
    }
  }
  return `Preview mode: ${material} (${theme})`;
}

export async function getSystemStatus(): Promise<SystemStatus> {
  if (isTauri()) {
    try {
      return await invoke<SystemStatus>("get_system_status");
    } catch (err) {
      console.error("[Tauri IPC] invoke('get_system_status') failed:", err);
      return {
        is_admin: false,
        windows_build: "Windows (status unavailable)",
        timer_resolution_active: false,
        timer_resolution_ms: null,
        cpu_brand: "Unknown CPU",
        total_ram_gb: 0,
      };
    }
  }
  return {
    is_admin: false,
    windows_build: "Windows 11 Preview (Mock)",
    timer_resolution_active: false,
    timer_resolution_ms: 1.0,
    cpu_brand: "AMD Ryzen 7 6800H",
    total_ram_gb: 32.0,
  };
}

export const updateChatHitRect = async (
  left: number,
  top: number,
  right: number,
  bottom: number
): Promise<void> => {
  if (isTauri()) {
    try {
      await invoke("update_chat_hit_rect", { left, top, right, bottom });
    } catch { }
  }
};

export const updateOverlayInteractiveRects = async (
  rects: InteractiveRect[]
): Promise<void> => {
  if (isTauri()) {
    try {
      await invoke("update_overlay_interactive_rects", { rects });
    } catch { }
  }
};

export const setOverlayEditMode = async (editing: boolean): Promise<boolean> => {
  if (isTauri()) {
    await invoke<boolean>("set_overlay_edit_mode", { editing });
  } else if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("overlay://edit-mode-changed", { detail: editing }));
  }
  return editing;
};

export const emitOverlayStreamStats = async (stats: OverlayStreamStats): Promise<void> => {
  if (isTauri()) {
    await emit("overlay://stream-stats", stats);
  } else if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("overlay://stream-stats", { detail: stats }));
  }
};

export const listenOverlayStreamStats = (
  handler: (stats: OverlayStreamStats) => void
): (() => void) => {
  let unlistenTauri: (() => void) | null = null;
  if (isTauri()) {
    listen<OverlayStreamStats>("overlay://stream-stats", (event) => {
      handler(event.payload);
    }).then((un) => {
      unlistenTauri = un;
    }).catch(() => { });
  }
  const windowHandler = (event: Event) => {
    const detail = (event as CustomEvent<OverlayStreamStats>).detail;
    if (detail && typeof detail.isStreaming === "boolean") {
      handler({
        isStreaming: detail.isStreaming,
        viewerCount: detail.viewerCount ?? null,
      });
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("overlay://stream-stats", windowHandler);
  }
  return () => {
    if (unlistenTauri) unlistenTauri();
    if (typeof window !== "undefined") {
      window.removeEventListener("overlay://stream-stats", windowHandler);
    }
  };
};

export const listenOverlayEditMode = (handler: (editing: boolean) => void): (() => void) => {
  let unlistenTauri: (() => void) | null = null;
  if (isTauri()) {
    listen<boolean>("overlay://edit-mode-changed", (event) => {
      handler(event.payload);
    }).then((un) => {
      unlistenTauri = un;
    }).catch(() => { });
  }
  const windowHandler = (e: Event) => {
    const ce = e as CustomEvent<boolean>;
    if (typeof ce.detail === "boolean") handler(ce.detail);
  };
  if (typeof window !== "undefined") {
    window.addEventListener("overlay://edit-mode-changed", windowHandler);
  }
  return () => {
    if (unlistenTauri) unlistenTauri();
    if (typeof window !== "undefined") {
      window.removeEventListener("overlay://edit-mode-changed", windowHandler);
    }
  };
};

export const loadHudConfig = async (): Promise<HudConfig> => {
  let loaded: HudConfig = { ...DEFAULT_HUD_CONFIG };
  let loadedFromBackend = false;
  if (isTauri()) {
    try {
      const fromBackend = await invoke<HudConfig | string>("load_hud_config");
      if (fromBackend) {
        const parsed = typeof fromBackend === "string" ? JSON.parse(fromBackend) : fromBackend;
        if (parsed && typeof parsed === "object" && Object.keys(parsed).length > 0) {
          loaded = mergeHudConfig({ ...loaded, ...(parsed as Partial<HudConfig>) });
          loadedFromBackend = true;
          try {
            localStorage.setItem("apex_hud_config_v2", JSON.stringify(loaded));
          } catch { }
        }
      }
    } catch { }
  }
  if (!loadedFromBackend) {
    try {
      const raw = localStorage.getItem("apex_hud_config_v2");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && Object.keys(parsed).length > 0) {
          loaded = mergeHudConfig({ ...loaded, ...(parsed as Partial<HudConfig>) });
        }
      }
    } catch { }
  }
  // Always enforce disabled and non-editing on cold startup
  // One-time migration: ensure fade defaults to 15s if previously cleared
  if (typeof window !== "undefined") {
    try {
      if (localStorage.getItem("apex_hud_fade_migrated_v3") !== "true") {
        loaded.messageFadeSeconds = 15;
        localStorage.setItem("apex_hud_fade_migrated_v3", "true");
      }
    } catch {}
  }
  return { ...loaded, enabled: false, editMode: false };
};

export const listenOverlayState = (handler: (state: OverlayState) => void): (() => void) => {
  let unlistenTauri: (() => void) | null = null;
  if (isTauri()) {
    listen<OverlayState>("overlay://state-changed", (event) => {
      handler(event.payload);
    }).then((un) => {
      unlistenTauri = un;
    }).catch(() => { });
  }
  const windowHandler = (event: Event) => {
    const state = (event as CustomEvent<OverlayState>).detail;
    if (state && typeof state.active === "boolean") handler(state);
  };
  if (typeof window !== "undefined") window.addEventListener("overlay://state-changed", windowHandler);
  return () => {
    if (unlistenTauri) unlistenTauri();
    if (typeof window !== "undefined") window.removeEventListener("overlay://state-changed", windowHandler);
  };
};

export const listenOverlayConfig = (handler: (config: HudConfig) => void): (() => void) => {
  let unlistenTauri: (() => void) | null = null;
  if (isTauri()) {
    listen<HudConfig>("overlay://config-updated", (event) => {
      handler(event.payload);
    }).then((un) => {
      unlistenTauri = un;
    }).catch(() => { });
  }
  const windowHandler = (e: Event) => {
    const ce = e as CustomEvent<HudConfig>;
    if (ce.detail) handler(ce.detail);
  };
  if (typeof window !== "undefined") {
    window.addEventListener("overlay://config-updated", windowHandler);
  }
  return () => {
    if (unlistenTauri) unlistenTauri();
    if (typeof window !== "undefined") {
      window.removeEventListener("overlay://config-updated", windowHandler);
    }
  };
};

export const sendTestChatMessage = async (msg?: Partial<YTChatMessage>): Promise<void> => {
  const sampleUsers = ["CyberSniper", "AdiGammerz", "NeonRacer", "PixelKnight", "ApexKing"];
  const sampleTexts = [
    "clean headshot bro!!",
    "SCO frame pacing feels insane",
    "STAPM locked at 35W, 62C temps",
    "huge clutch in bunker!",
    "that Minecraft chat styling looks so clean",
  ];
  const user = msg?.user || sampleUsers[Math.floor(Math.random() * sampleUsers.length)];
  const text = msg?.text || sampleTexts[Math.floor(Math.random() * sampleTexts.length)];
  const isSuper = Math.random() > 0.8;
  const payload: YTChatMessage & { id: string } = {
    id: `test-${Date.now()}-${Math.random()}`,
    user,
    text,
    timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    superChat: isSuper ? { amount: "$5.00", color: "#F59E0B" } : undefined,
  };

  if (isTauri()) {
    try {
      await emit("overlay://chat-message", payload);
    } catch { }
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("overlay://chat-message", { detail: payload }));
  }
};

export const listenOverlayChat = (handler: (msg: YTChatMessage & { id: string }) => void): (() => void) => {
  let unlistenTauri: (() => void) | null = null;
  if (isTauri()) {
    listen<YTChatMessage & { id: string }>("overlay://chat-message", (event) => {
      handler(event.payload);
    }).then((un) => {
      unlistenTauri = un;
    }).catch(() => { });
  }
  const windowHandler = (e: Event) => {
    const ce = e as CustomEvent<YTChatMessage & { id: string }>;
    if (ce.detail) handler(ce.detail);
  };
  if (typeof window !== "undefined") {
    window.addEventListener("overlay://chat-message", windowHandler);
  }
  return () => {
    if (unlistenTauri) unlistenTauri();
    if (typeof window !== "undefined") {
      window.removeEventListener("overlay://chat-message", windowHandler);
    }
  };
};

export const listOverlayTargets = (): Promise<OverlayTarget[]> =>
  isTauri()
    ? invoke<OverlayTarget[]>("list_overlay_targets")
    : Promise.resolve([
      { hwnd: 14210, title: "Minecraft", exe_name: "javaw.exe" },
      { hwnd: 20492, title: "VALORANT", exe_name: "VALORANT-Win64-Shipping.exe" },
      { hwnd: 39512, title: "Google Chrome", exe_name: "chrome.exe" },
    ]);



export interface ChannelSearchResult {
  channel_id: string;
  title: string;
  handle: string;
  avatar_url?: string;
  subscriber_count?: string;
}

export interface ChannelStreamItem {
  video_id: string;
  title: string;
  is_live: boolean;
  is_upcoming?: boolean;
}

export const searchYoutubeChannels = (query: string): Promise<ChannelSearchResult[]> =>
  isTauri()
    ? invoke<ChannelSearchResult[]>("search_youtube_channels", { query })
    : Promise.resolve([
      {
        channel_id: "UCPiPM_xuX70lBSPmZU8qjHw",
        title: "Adi Gammerz",
        handle: "@Adi_Gammerz",
        avatar_url: "https://yt3.ggpht.com/JJwFB5MXshEA9a83Jtt9DgLa7j-Ju_T71NsVvsxQDVW8o5S5pndG5_rdqK7vukjCH-GY6tliMA=s88-c-k-c0x00ffffff-no-rj-mo",
        subscriber_count: "1.54K subscribers",
      },
      {
        channel_id: "UCKxbZAc77cy-nFiv2CNh1bQ",
        title: "Adi Gamer",
        handle: "@AdiGamer",
        avatar_url: "https://yt3.ggpht.com/d1xfJXFYGciTsbXwH7oshFMc1_Nu4fHXRi80L_7hqWJK1_bJFr8vG5ABBDBmsaHC9yhkvlxkfzE=s88-c-k-c0x00ffffff-no-rj-mo",
        subscriber_count: "240K subscribers",
      },
    ]);

export const fetchChannelStreams = (channelInput: string): Promise<ChannelStreamItem[]> =>
  isTauri()
    ? invoke<ChannelStreamItem[]>("fetch_channel_streams", { channel_input: channelInput })
    : Promise.resolve([
      {
        video_id: "93xLcGQSXh8",
        title: "Minecraft PvP Live",
        is_live: true,
        is_upcoming: false,
      },
      {
        video_id: "LSLU-kdis54",
        title: "Minecraft PvP Tournament",
        is_live: false,
        is_upcoming: true,
      },
    ]);

export async function purgeMemory(
  purgeStandby: boolean,
  trimWorkingSet: boolean
): Promise<PurgeResult> {
  if (isTauri()) {
    try {
      const raw = await invoke<Record<string, unknown>>("purge_memory", {
        purgeStandby,
        trimWorkingSets: trimWorkingSet,
        trimWorkingSet,
        purge_standby: purgeStandby,
        trim_working_sets: trimWorkingSet,
        trim_working_set: trimWorkingSet,
      });
      return {
        freed_mb: Number(raw.freed_mb ?? raw.freedMb ?? 0),
        new_used_mb: Number(raw.new_used_mb ?? raw.newUsedMb ?? 0),
        status: raw.status != null ? String(raw.status) : undefined,
        requires_elevation: Boolean(raw.requires_elevation ?? raw.requiresElevation ?? false),
      };
    } catch (err) {
      console.error("[Tauri IPC] invoke('purge_memory') failed:", err);
      throw new Error(String(err));
    }
  }

  // Realistic mock memory purge
  let freed = 0;
  if (purgeStandby && (mockTelemetry.ram_standby_mb ?? 5000) > 600) {
    const standbyFreed = Math.round((mockTelemetry.ram_standby_mb ?? 5000) * 0.84);
    mockTelemetry.ram_standby_mb = (mockTelemetry.ram_standby_mb ?? 5000) - standbyFreed;
    mockTelemetry.ram_standby_gb = Math.round((mockTelemetry.ram_standby_mb / 1024) * 10) / 10;
    freed += standbyFreed;
  }
  if (trimWorkingSet) {
    const workingSetFreed = Math.round(720 + Math.random() * 300);
    const newUsed = Math.max(3500, (mockTelemetry.ram_used_mb ?? 11000) - workingSetFreed);
    mockTelemetry.ram_used_mb = newUsed;
    mockTelemetry.ram_used_gb = Math.round((newUsed / 1024) * 10) / 10;
    mockTelemetry.ram_percent = Math.round((newUsed / (mockTelemetry.ram_total_mb ?? 32768)) * 1000) / 10;
    freed += workingSetFreed;
  }

  return {
    freed_mb: freed,
    new_used_mb: mockTelemetry.ram_used_mb ?? 10000,
    status: "Browser preview mock purge completed",
    requires_elevation: false,
  };
}

export async function getOpenWindows(): Promise<OpenWindow[]> {
  if (isTauri()) {
    try {
      const raw = await invoke<Array<Record<string, unknown>>>("get_open_windows");
      if (Array.isArray(raw)) {
        return raw.map((w) => ({
          hwnd: Number(w.hwnd ?? 0),
          title: String(w.title ?? ""),
          process_name: String(w.process_name ?? w.processName ?? ""),
        }));
      }
      return [];
    } catch (err) {
      const errMsg = typeof err === "string" ? err : (err as Error)?.message || String(err);
      console.error("[Tauri IPC] invoke('get_open_windows') failed:", errMsg);
      return [];
    }
  }

  // Only return sample processes when previewing in standard web browser outside Tauri
  return [
    { hwnd: 14210, title: "OBS Studio 30.2.2 (64-bit)", process_name: "obs64.exe" },
    { hwnd: 20492, title: "Discord", process_name: "Discord.exe" },
    { hwnd: 39512, title: "Google Chrome", process_name: "chrome.exe" },
  ];
}

export async function setOverlayState(
  enabled: boolean,
  targetHwnd: number | null,
  clickThrough: boolean
): Promise<void> {
  if (isTauri()) {
    try {
      await invoke("set_overlay_state", {
        enabled,
        targetHwnd,
        target_hwnd: targetHwnd,
        clickThrough,
        click_through: clickThrough,
      });
      return;
    } catch (err) {
      const errMsg = typeof err === "string" ? err : (err as Error)?.message || String(err);
      console.error("[Tauri IPC] invoke('set_overlay_state') failed:", errMsg);
      throw new Error(`Rust set_overlay_state error: ${errMsg}`);
    }
  }

  mockOverlayState = {
    enabled,
    target_hwnd: targetHwnd,
    click_through: clickThrough,
  };
  console.log("[SCO Mock IPC] set_overlay_state:", mockOverlayState);
}

// ----------------------------------------------------
// WINDOW CONTROLS (Frameless Titlebar)
// ----------------------------------------------------

export async function startWindowDragging(): Promise<void> {
  if (isTauri()) {
    try {
      const win = getCurrentWindow();
      await win.startDragging();
      return;
    } catch (err) {
      console.warn("Tauri startDragging error:", err);
    }
  }
}

export async function windowMinimize(): Promise<void> {
  if (isTauri()) {
    try {
      const win = getCurrentWindow();
      await win.minimize();
      return;
    } catch (err) {
      console.warn("Tauri minimize error:", err);
    }
  }
  console.log("[Window] Minimize triggered (Mock)");
}

export async function windowMaximize(): Promise<void> {
  if (isTauri()) {
    try {
      const win = getCurrentWindow();
      await win.toggleMaximize();
      return;
    } catch (err) {
      console.warn("Tauri maximize error:", err);
    }
  }
  console.log("[Window] Toggle Maximize triggered (Mock)");
}

export async function windowClose(): Promise<void> {
  if (isTauri()) {
    try {
      const win = getCurrentWindow();
      await win.close();
      return;
    } catch (err) {
      console.warn("Tauri close error:", err);
    }
  }
  console.log("[Window] Close triggered (Mock)");
}
