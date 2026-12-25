import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
  TelemetryData,
  HudConfig,
  DEFAULT_HUD_CONFIG,
  loadHudConfig,
  listenOverlayConfig,
  listenOverlayChat,
  saveHudConfig,
  setOverlayState,
  listenOverlayEditMode,
  listenOverlayState,
  setOverlayEditMode,
  updateChatHitRect,
  updateOverlayInteractiveRects,
  listenOverlayStreamStats,
  YTChatMessage,
  ChatStyleType,
  FontFamilyType,
  UsernameColorMode,
} from "../lib/tauri";
import {
  HardDrive,
  Clock,
  RotateCcw,
  Check,
  Sliders,
  ArrowDown,
  Palette,
  Type,
} from "lucide-react";

const YoutubeIcon: React.FC<{ className?: string }> = ({ className = "w-4 h-4" }) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor">
    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
  </svg>
);

// Distinct Minecraft Chat Colors
const MC_COLORS = [
  "#55FF55", "#55FFFF", "#FF5555", "#FFFF55", "#FF55FF",
  "#5555FF", "#FFAA00", "#00AA00", "#AA00AA", "#00AAAA",
  "#FF6B6B", "#6BCB77", "#4D96FF", "#FFD93D", "#FF9F45",
];

const SWATCHES = [
  "#10B981", "#06B6D4", "#3B82F6", "#8B5CF6",
  "#EC4899", "#F59E0B", "#EF4444", "#FFFFFF",
];

const TEXT_COLOR_SWATCHES = [
  "#FFFFFF", "#00F0FF", "#34D399", "#FBBF24",
  "#FB7185", "#C084FC", "#93C5FD", "#F97316",
];

function getUsernameColor(username: string, mode: "rainbow" | "monochrome", accent: string): string {
  if (mode === "monochrome") return accent;
  let hash = 0;
  for (let i = 0; i < username.length; i++) {
    hash = (hash * 31 + username.charCodeAt(i)) | 0;
  }
  return MC_COLORS[Math.abs(hash) % MC_COLORS.length];
}

interface OverlayHudProps {
  telemetry: TelemetryData;
  opacity?: number;
  scale?: number;
  streamId?: string;
  isStreaming?: boolean;
  viewerCount?: number;
  likeCount?: number;
  onExitOverlay?: () => void;
}

interface DisplayMessage extends YTChatMessage {
  id: string;
  addedAt: number;
}

export const OverlayHud: React.FC<OverlayHudProps> = ({
  telemetry,
  streamId = "",
  isStreaming = false,
  viewerCount = 0,
}) => {
  const [config, setConfig] = useState<HudConfig>(DEFAULT_HUD_CONFIG);
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [streamStats, setStreamStats] = useState<{ isStreaming: boolean; viewerCount: string | null }>({
    isStreaming,
    viewerCount: viewerCount > 0 ? String(viewerCount) : null,
  });
  const [uptimeSeconds, setUptimeSeconds] = useState<number>(0);
  const [isTimerRunning] = useState<boolean>(true);
  const configRef = useRef<HudConfig>(DEFAULT_HUD_CONFIG);
  const configSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const editExitBusyRef = useRef<boolean>(false);

  // Edit Mode state
  const [editMode, setEditMode] = useState<boolean>(false);
  const [selectedDockTab, setSelectedDockTab] = useState<"widgets" | "chat" | "theme">("widgets");

  // Floating dock position (pixels)
  const [dockPos, setDockPos] = useState<{ x: number; y: number }>({ x: 24, y: 24 });
  const [isDraggingDock, setIsDraggingDock] = useState<boolean>(false);
  const dockDragRef = useRef<{ mouseX: number; mouseY: number; startX: number; startY: number } | null>(null);

  // Dragging individual widgets in Edit Mode
  const [draggingWidget, setDraggingWidget] = useState<string | null>(null);
  const dragStartRef = useRef<{ mouseX: number; mouseY: number; origX: number; origY: number } | null>(null);

  // Live Chat Hover & Scroll State
  const chatContainerRef = useRef<HTMLDivElement | null>(null);
  const lastReportedRectRef = useRef<string>("");
  const [isChatHovered, setIsChatHovered] = useState<boolean>(false);
  const [isScrolledUp, setIsScrolledUp] = useState<boolean>(false);
  const isScrolledUpRef = useRef<boolean>(false);
  const [unreadCount, setUnreadCount] = useState<number>(0);

  // Load initial config and bind real-time event listeners
  useEffect(() => {
    loadHudConfig().then((loaded) => {
      configRef.current = loaded;
      setConfig(loaded);
      if (typeof loaded.editMode === "boolean") {
        setEditMode(loaded.editMode);
      }
    });

    const unlistenConfig = listenOverlayConfig((newConfig) => {
      // While in editMode, ignore external config resets to prevent overwriting active user edits
      if (configRef.current.editMode) {
        return;
      }
      setConfig((prev) => {
        if (prev.editMode) return prev;
        const next = {
          ...newConfig,
          editMode: false,
        };
        configRef.current = next;
        return next;
      });
    });

    const unlistenEditMode = listenOverlayEditMode((isEditing) => {
      setEditMode(isEditing);
      setConfig((prev) => {
        const next = { ...prev, editMode: isEditing };
        configRef.current = next;
        return next;
      });
    });

    const unlistenOverlayState = listenOverlayState((state) => {
      setEditMode(state.edit_mode);
      setConfig((prev) => {
        const next = {
          ...prev,
          enabled: state.active,
          editMode: state.edit_mode,
          clickThrough: state.click_through,
          targetHwnd: state.target_hwnd,
        };
        configRef.current = next;
        return next;
      });
    });

    return () => {
      unlistenConfig();
      unlistenEditMode();
      unlistenOverlayState();
    };
  }, []);

  useEffect(() => {
    return listenOverlayStreamStats(setStreamStats);
  }, []);

  // Listen to test/live chat messages - keep buffer capped at 150 messages for hover scrolling
  useEffect(() => {
    const unlisten = listenOverlayChat((newMsg) => {
      setMessages((prev) => {
        const next = [...prev, { ...newMsg, addedAt: Date.now() }];
        return next.slice(-150);
      });
      if (isScrolledUpRef.current) {
        setUnreadCount((c) => c + 1);
      }
    });
    return unlisten;
  }, []);

  // Session stopwatch timer
  useEffect(() => {
    if (!isTimerRunning) return;
    const interval = setInterval(() => {
      setUptimeSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [isTimerRunning]);

  // Keyboard shortcuts: ALT+O for click-through, Ctrl+Shift+E or Escape for exiting Edit Mode
  useEffect(() => {
    const handleKeyDown = async (e: KeyboardEvent) => {
      // Hotkey to toggle overlay OFF in live mode
      if (!editMode && e.altKey && (e.key === "o" || e.key === "O")) {
        e.preventDefault();
        await setOverlayState(false, null, true);
        return;
      }

      // Exit Edit Mode shortcuts: Ctrl+Shift+E, or Escape (when not focused on an input)
      if (editMode) {
        const isInput =
          document.activeElement &&
          (document.activeElement.tagName === "INPUT" ||
            document.activeElement.tagName === "TEXTAREA" ||
            document.activeElement.tagName === "SELECT");

        if ((e.ctrlKey && e.shiftKey && (e.key === "e" || e.key === "E")) || (e.key === "Escape" && !isInput)) {
          e.preventDefault();
          e.stopPropagation();
          await handleSaveAndExitEditMode();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [config, editMode]);

  // Reset interactive hit rects when unmounting component
  useEffect(() => {
    return () => {
      updateChatHitRect(0, 0, 0, 0);
      updateOverlayInteractiveRects([]);
    };
  }, []);

  // Report live DPI-scaled interactive scroll region(s) to Rust so hover enables wheel scroll
  // while WS_EX_NOACTIVATE keeps gameplay focus and outside clicks pass straight through.
  useEffect(() => {
    if (!config.enabled || !config.chatWidget.enabled || editMode) {
      if (lastReportedRectRef.current !== "0,0,0,0") {
        lastReportedRectRef.current = "0,0,0,0";
        updateChatHitRect(0, 0, 0, 0);
        updateOverlayInteractiveRects([]);
      }
      return;
    }

    const reportRect = () => {
      if (!chatContainerRef.current) {
        if (lastReportedRectRef.current !== "0,0,0,0") {
          lastReportedRectRef.current = "0,0,0,0";
          updateChatHitRect(0, 0, 0, 0);
          updateOverlayInteractiveRects([]);
        }
        return;
      }
      const rect = chatContainerRef.current.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const x = Math.round(rect.left * dpr);
      const y = Math.round(rect.top * dpr);
      const width = Math.round(rect.width * dpr);
      const height = Math.round(rect.height * dpr);

      const key = `${x},${y},${width},${height}`;
      if (lastReportedRectRef.current !== key) {
        lastReportedRectRef.current = key;
        if (width > 0 && height > 0) {
          updateOverlayInteractiveRects([{ x, y, width, height }]);
        } else {
          updateOverlayInteractiveRects([]);
        }
        updateChatHitRect(0, 0, 0, 0);
      }
    };

    reportRect();

    const handleResize = () => reportRect();
    window.addEventListener("resize", handleResize);

    let ro: ResizeObserver | null = null;
    if (chatContainerRef.current && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => reportRect());
      ro.observe(chatContainerRef.current);
    }

    return () => {
      window.removeEventListener("resize", handleResize);
      if (ro) ro.disconnect();
    };
  }, [
    config.enabled,
    config.chatWidget.enabled,
    config.chatWidget.x,
    config.chatWidget.y,
    config.chatWidget.scale,
    config.targetHwnd,
    config.chatWidthPx,
    config.chatMaxLines,
    config.fontSizePx,
    config.lineSpacing,
    editMode,
  ]);

  // Clock tick trigger for message fade
  const [tick, setTick] = useState<number>(0);
  useEffect(() => {
    if (config.messageFadeSeconds <= 0) return;
    const interval = setInterval(() => {
      setTick((t: number) => t + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [config.messageFadeSeconds]);

  // Stopwatch formatted string
  const formatUptime = (totalSeconds: number) => {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    return `${hrs.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  // Font family resolution
  const fontStyle = useMemo(() => {
    switch (config.fontFamily) {
      case "minecraft":
        return "'Minecraft', 'Courier New', 'Consolas', monospace";
      case "mono":
        return "'JetBrains Mono', 'Fira Code', 'Courier New', monospace";
      case "sans":
        return "'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
      case "orbitron":
        return "'Orbitron', 'Chakra Petch', 'Segoe UI', sans-serif";
      case "gaming":
        return "'Rajdhani', 'Impact', 'Arial Black', sans-serif";
      default:
        return "monospace";
    }
  }, [config.fontFamily]);

  // Text shadow resolution
  const textShadowStyle = useMemo(() => {
    switch (config.chatStyle) {
      case "minecraft":
        return "1.5px 1.5px 0px #000, -1px -1px 0px #000, 1px -1px 0px #000, -1px 1px 0px #000";
      case "minimal-shadow":
        return "0 1px 3px rgba(0,0,0,0.95), 0 0 6px rgba(0,0,0,0.85)";
      case "glass-pill":
        return "0 1px 2px rgba(0,0,0,0.7)";
      default:
        return "none";
    }
  }, [config.chatStyle]);

  // Widgets are draggable only in edit mode
  const handleWidgetPointerDown = (widgetKey: string, e: React.PointerEvent) => {
    if (!editMode) return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch { }
    setDraggingWidget(widgetKey);
    const widget = (config as unknown as Record<string, { x: number; y: number }>)[widgetKey];
    dragStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      origX: widget ? widget.x : 0,
      origY: widget ? widget.y : 0,
    };
  };

  // Drag handling for dock header in edit mode using Pointer Capture
  const handleDockPointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch { }
    setIsDraggingDock(true);
    dockDragRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      startX: dockPos.x,
      startY: dockPos.y,
    };
  };

  // Global window listeners for drag operations to prevent pointer loss
  useEffect(() => {
    if (!isDraggingDock && !draggingWidget) return;

    const handleWindowPointerMove = (e: PointerEvent) => {
      // 1. Move Dock
      if (isDraggingDock && dockDragRef.current) {
        const dx = e.clientX - dockDragRef.current.mouseX;
        const dy = e.clientY - dockDragRef.current.mouseY;
        const maxX = Math.max(10, window.innerWidth - 380);
        const maxY = Math.max(10, window.innerHeight - 480);
        setDockPos({
          x: Math.max(10, Math.min(maxX, dockDragRef.current.startX + dx)),
          y: Math.max(10, Math.min(maxY, dockDragRef.current.startY + dy)),
        });
        return;
      }

      // 2. Move Widget
      if (draggingWidget && dragStartRef.current) {
        const deltaX = ((e.clientX - dragStartRef.current.mouseX) / window.innerWidth) * 100;
        const deltaY = ((e.clientY - dragStartRef.current.mouseY) / window.innerHeight) * 100;
        const newX = Math.max(0, Math.min(92, Math.round(dragStartRef.current.origX + deltaX)));
        const newY = Math.max(0, Math.min(92, Math.round(dragStartRef.current.origY + deltaY)));

        setConfig((prev) => {
          const widget = (prev as unknown as Record<string, unknown>)[draggingWidget] as Record<string, unknown>;
          const next = {
            ...prev,
            [draggingWidget]: {
              ...widget,
              x: newX,
              y: newY,
            },
          };
          configRef.current = next;
          return next;
        });
      }
    };

    const handleWindowPointerUp = async () => {
      if (isDraggingDock) {
        setIsDraggingDock(false);
        dockDragRef.current = null;
      }
      if (draggingWidget) {
        setDraggingWidget(null);
        dragStartRef.current = null;
        await saveHudConfig(configRef.current);
      }
    };

    window.addEventListener("pointermove", handleWindowPointerMove);
    window.addEventListener("pointerup", handleWindowPointerUp);
    return () => {
      window.removeEventListener("pointermove", handleWindowPointerMove);
      window.removeEventListener("pointerup", handleWindowPointerUp);
    };
  }, [isDraggingDock, draggingWidget]);

  const handleSaveAndExitEditMode = async () => {
    if (editExitBusyRef.current) return;
    editExitBusyRef.current = true;
    try {
      const updated = { ...configRef.current, editMode: false, clickThrough: true };
      configRef.current = updated;
      setConfig(updated);
      await saveHudConfig(updated);
      await setOverlayEditMode(false);
    } catch (err) {
      console.warn("Failed to cleanly exit overlay edit mode:", err);
    } finally {
      setEditMode(false);
      editExitBusyRef.current = false;
    }
  };

  const handleResetToDefault = async () => {
    const currentEnabled = configRef.current.enabled;
    const currentHwnd = configRef.current.targetHwnd;
    const resetConfig: HudConfig = {
      ...DEFAULT_HUD_CONFIG,
      enabled: currentEnabled,
      targetHwnd: currentHwnd,
      editMode: true,
    };
    configRef.current = resetConfig;
    setConfig(resetConfig);
    configSaveChainRef.current = configSaveChainRef.current
      .catch(() => undefined)
      .then(() => saveHudConfig(resetConfig));
    await configSaveChainRef.current;
  };

  const updateConfigValue = async (patch: Partial<HudConfig>) => {
    const updated = { ...configRef.current, ...patch };
    configRef.current = updated;
    setConfig(updated);
    configSaveChainRef.current = configSaveChainRef.current
      .catch(() => undefined)
      .then(() => saveHudConfig(updated));
    await configSaveChainRef.current;
  };

  // All messages for display:
  // In Edit Mode, shows sample messages so dragging/styling is visual.
  // In Live Mode, shows up to 150 messages so user can hover and scroll up/down through history.
  // Expired messages are faded (or filtered when not hovered/scrolled).
  const displayChatMessages: DisplayMessage[] = useMemo(() => {
    let source = messages;
    if (editMode) {
      source = [
        { id: "mock-1", user: "ApexSniper", text: "Yo, that layout looks clean!", timestamp: "12:00", addedAt: Date.now() },
        { id: "mock-2", user: "AdiGammerz", text: "Locked 35W with stable frame pacing", timestamp: "12:01", addedAt: Date.now() },
        { id: "mock-3", user: "PixelKnight", text: "Drag me anywhere on your screen!", timestamp: "12:02", addedAt: Date.now() },
      ];
    } else if (source.length === 0) {
      source = [];
    }

    // In live gameplay without hover/scroll, filter out expired messages completely if messageFadeSeconds > 0
    if (!editMode && config.messageFadeSeconds > 0 && !isChatHovered && !isScrolledUp) {
      const now = Date.now();
      source = source.filter((m) => (now - m.addedAt) / 1000 <= config.messageFadeSeconds);
    }

    return source.slice(-150);
  }, [messages, editMode, config.messageFadeSeconds, isChatHovered, isScrolledUp, tick]);

  // Auto-scroll chat to bottom when new messages arrive UNLESS the user is hovering and scrolled up
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  const autoScrollToBottom = useCallback(() => {
    if (!chatScrollRef.current) return;
    chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    requestAnimationFrame(() => {
      if (chatScrollRef.current && (!isChatHovered || !isScrolledUp)) {
        chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
      }
    });
  }, [isChatHovered, isScrolledUp]);

  useEffect(() => {
    if (!chatScrollRef.current) return;
    if (!isChatHovered || !isScrolledUp) {
      autoScrollToBottom();
    }
  }, [displayChatMessages.length, isChatHovered, isScrolledUp, autoScrollToBottom]);

  const handleChatScroll = () => {
    if (!chatScrollRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = chatScrollRef.current;
    const distanceToBottom = scrollHeight - (scrollTop + clientHeight);
    const scrolledUp = distanceToBottom > 35;
    setIsScrolledUp(scrolledUp);
    isScrolledUpRef.current = scrolledUp;
    if (!scrolledUp) {
      setUnreadCount(0);
    }
  };

  const scrollToBottom = useCallback(() => {
    if (!chatScrollRef.current) return;
    chatScrollRef.current.scrollTo({ top: chatScrollRef.current.scrollHeight, behavior: "smooth" });
    setIsScrolledUp(false);
    isScrolledUpRef.current = false;
    setUnreadCount(0);
  }, []);

  // Window listeners for wheel scrolling fallback on the chat box
  useEffect(() => {
    if (editMode || !config.enabled || !config.chatWidget.enabled) return;

    const handleWindowWheel = (e: WheelEvent) => {
      const container = chatContainerRef.current;
      const scrollEl = chatScrollRef.current;
      if (!container || !scrollEl) return;
      const rect = container.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        setIsChatHovered(true);
        // Only manually adjust scroll if target is outside scrollEl
        if (!scrollEl.contains(e.target as Node)) {
          scrollEl.scrollTop += e.deltaY;
          handleChatScroll();
        }
      }
    };

    window.addEventListener("wheel", handleWindowWheel, { passive: true });
    return () => {
      window.removeEventListener("wheel", handleWindowWheel);
    };
  }, [editMode, config.enabled, config.chatWidget.enabled]);

  // If overlay is disabled and not in layout edit mode, render nothing!
  if (!config.enabled && !editMode) {
    return null;
  }

  return (
    <div
      id="apexpulse-overlay-hud"
      className={`apexpulse-overlay-hud fixed inset-0 w-screen h-screen m-0 p-0 overflow-hidden select-none ${editMode
        ? "bg-black/40 backdrop-blur-[1px] pointer-events-auto cursor-default"
        : "bg-transparent pointer-events-none"
        }`}
      style={{
        margin: 0,
        padding: 0,
        fontFamily: fontStyle,
        backgroundImage: editMode
          ? "radial-gradient(circle, rgba(255, 255, 255, 0.12) 1px, transparent 1px)"
          : "none",
        backgroundSize: editMode ? "24px 24px" : "auto",
      }}
    >
      {/* ──────────────── EDIT MODE FLOATING CUSTOMIZER DOCK ──────────────── */}
      {editMode && (
        <div
          id="overlay-editor-dock"
          style={{
            left: `${dockPos.x}px`,
            top: `${dockPos.y}px`,
            fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
          }}
          className="overlay-editor-dock fixed w-[390px] bg-zinc-950/98 border border-zinc-700/90 rounded-2xl shadow-2xl backdrop-blur-2xl z-[9999] text-white overflow-hidden pointer-events-auto [color-scheme:dark]"
        >
          {/* Draggable Dock Header */}
          <div
            onPointerDown={handleDockPointerDown}
            className="px-4 py-3 bg-zinc-900 border-b border-zinc-800 flex items-center justify-between cursor-move select-none"
          >
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-emerald-400" />
              <span className="text-xs font-mono font-bold tracking-wider text-white uppercase">
                Overlay Layout Dock
              </span>
            </div>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={async (e) => {
                e.stopPropagation();
                await handleSaveAndExitEditMode();
              }}
              className="save-exit-btn px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-400 font-bold text-xs rounded-lg flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm active:scale-95"
            >
              <Check className="w-4 h-4 stroke-[3]" />
              <span>Save & Exit</span>
            </button>
          </div>

          {/* Dock Navigation Tabs */}
          <div className="flex border-b border-zinc-800 text-xs bg-zinc-950">
            <button
              type="button"
              onClick={() => setSelectedDockTab("widgets")}
              className={`flex-1 py-2.5 text-center transition-colors cursor-pointer text-xs font-bold ${selectedDockTab === "widgets"
                ? "bg-emerald-500/20 text-white border-b-2 border-emerald-400"
                : "text-white/80 hover:text-white hover:bg-zinc-900"
                }`}
            >
              Widgets
            </button>
            <button
              type="button"
              onClick={() => setSelectedDockTab("chat")}
              className={`flex-1 py-2.5 text-center transition-colors cursor-pointer text-xs font-bold ${selectedDockTab === "chat"
                ? "bg-emerald-500/20 text-white border-b-2 border-emerald-400"
                : "text-white/80 hover:text-white hover:bg-zinc-900"
                }`}
            >
              Chat Style
            </button>
            <button
              type="button"
              onClick={() => setSelectedDockTab("theme")}
              className={`flex-1 py-2.5 text-center transition-colors cursor-pointer text-xs font-bold ${selectedDockTab === "theme"
                ? "bg-emerald-500/20 text-white border-b-2 border-emerald-400"
                : "text-white/80 hover:text-white hover:bg-zinc-900"
                }`}
            >
              Color & Font
            </button>
          </div>

          {/* Dock Content Body */}
          <div className="p-4 space-y-4 max-h-[480px] overflow-y-auto text-xs">
            {selectedDockTab === "widgets" && (
              <div className="space-y-3">
                <div className="text-xs font-semibold text-white mb-1">
                  Toggle widgets & drag them anywhere on your screen:
                </div>

                {/* Chat Widget Toggle */}
                <div className="flex items-center justify-between p-3 rounded-xl bg-zinc-900/90 border border-zinc-700/80 text-white">
                  <div>
                    <div className="text-sm font-semibold text-white">YouTube Live Chat</div>
                    <div className="text-xs text-white/80">Live chat messages with hover scroll</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.chatWidget.enabled}
                    onChange={(e) =>
                      updateConfigValue({
                        chatWidget: { ...config.chatWidget, enabled: e.target.checked },
                      })
                    }
                    className="w-5 h-5 accent-emerald-500 cursor-pointer"
                  />
                </div>

                {/* Telemetry Pill Toggle */}
                <div className="flex items-center justify-between p-3 rounded-xl bg-zinc-900/90 border border-zinc-700/80 text-white">
                  <div>
                    <div className="text-sm font-semibold text-white">Telemetry Pill</div>
                    <div className="text-xs text-white/80">Live RAM & Hardware stats</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.telemetryPill.enabled}
                    onChange={(e) =>
                      updateConfigValue({
                        telemetryPill: { ...config.telemetryPill, enabled: e.target.checked },
                      })
                    }
                    className="w-5 h-5 accent-emerald-500 cursor-pointer"
                  />
                </div>

                {/* Stream Status Badge Toggle */}
                <div className="flex items-center justify-between p-3 rounded-xl bg-zinc-900/90 border border-zinc-700/80 text-white">
                  <div>
                    <div className="text-sm font-semibold text-white">Live Stream Status Badge</div>
                    <div className="text-xs text-white/80">Live viewer count & channel name</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.streamStatusBadge.enabled}
                    onChange={(e) =>
                      updateConfigValue({
                        streamStatusBadge: { ...config.streamStatusBadge, enabled: e.target.checked },
                      })
                    }
                    className="w-5 h-5 accent-emerald-500 cursor-pointer"
                  />
                </div>

                {/* Session Timer Toggle */}
                <div className="flex items-center justify-between p-3 rounded-xl bg-zinc-900/90 border border-zinc-700/80 text-white">
                  <div>
                    <div className="text-sm font-semibold text-white">Uptime Stopwatch</div>
                    <div className="text-xs text-white/80">Session duration timer</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.sessionTimer.enabled}
                    onChange={(e) =>
                      updateConfigValue({
                        sessionTimer: { ...config.sessionTimer, enabled: e.target.checked },
                      })
                    }
                    className="w-5 h-5 accent-emerald-500 cursor-pointer"
                  />
                </div>

                {/* Custom Ticker Banner */}
                <div className="p-3 rounded-xl bg-zinc-900/90 border border-zinc-700/80 space-y-2 text-white">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-semibold text-white">Streamer Banner Ticker</div>
                      <div className="text-xs text-white/80">Custom on-screen shoutout banner</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={config.customTicker.enabled}
                      onChange={(e) =>
                        updateConfigValue({
                          customTicker: { ...config.customTicker, enabled: e.target.checked },
                        })
                      }
                      className="w-5 h-5 accent-emerald-500 cursor-pointer"
                    />
                  </div>
                  {config.customTicker.enabled && (
                    <input
                      type="text"
                      value={config.customTicker.text}
                      onChange={(e) =>
                        updateConfigValue({
                          customTicker: { ...config.customTicker, text: e.target.value },
                        })
                      }
                      placeholder="e.g. SCO · Stream Chat Overlay"
                      className="w-full bg-zinc-950 border border-zinc-600 px-3 py-2 rounded-lg text-sm text-white outline-none focus:border-emerald-400 placeholder-zinc-400"
                    />
                  )}
                </div>

                {/* Quick Color & Font Section in Widgets Tab */}
                <div className="p-3.5 rounded-xl bg-zinc-900/90 border border-zinc-700/80 space-y-3 text-white">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                      <Palette className="w-4 h-4 text-emerald-400" />
                      <span>Quick Color & Font</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedDockTab("theme")}
                      className="text-xs text-emerald-400 hover:text-emerald-300 font-bold hover:underline cursor-pointer"
                    >
                      More Options →
                    </button>
                  </div>

                  {/* Font Quick Select */}
                  <div className="space-y-1">
                    <span className="text-xs font-semibold text-white">HUD Font:</span>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: "minecraft", label: "Minecraft" },
                          { id: "mono", label: "JetBrains" },
                          { id: "sans", label: "Sans" },
                          { id: "orbitron", label: "Orbitron" },
                          { id: "gaming", label: "Gaming" },
                        ] as { id: FontFamilyType; label: string }[]
                      ).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => updateConfigValue({ fontFamily: item.id })}
                          className={`py-1.5 px-2 rounded-lg border text-xs truncate font-bold cursor-pointer transition-colors ${config.fontFamily === item.id
                            ? "bg-emerald-500/30 border-emerald-400 text-white shadow-sm ring-1 ring-emerald-400"
                            : "bg-zinc-950 border-zinc-700 text-white hover:border-zinc-500"
                            }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Text Color Quick Select */}
                  <div className="space-y-1 pt-1">
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-semibold text-white">Text Color:</span>
                      <span className="text-xs font-mono font-bold text-white bg-zinc-950 border border-zinc-700 px-2 py-0.5 rounded">
                        {config.textColor || "#FFFFFF"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {TEXT_COLOR_SWATCHES.map((swatch) => (
                        <button
                          key={swatch}
                          type="button"
                          onClick={() => updateConfigValue({ textColor: swatch })}
                          style={{ backgroundColor: swatch }}
                          className={`w-6 h-6 rounded-full border cursor-pointer transition-transform ${(config.textColor || "#FFFFFF").toUpperCase() === swatch.toUpperCase()
                            ? "ring-2 ring-emerald-400 scale-110 border-white shadow-md"
                            : "border-black/50 hover:scale-105"
                            }`}
                        />
                      ))}
                      <input
                        type="color"
                        value={config.textColor || "#FFFFFF"}
                        onChange={(e) => updateConfigValue({ textColor: e.target.value })}
                        title="Pick custom text color"
                        className="w-6 h-6 rounded border border-zinc-600 bg-transparent cursor-pointer p-0"
                      />
                    </div>
                  </div>

                  {/* Accent Color Quick Select */}
                  <div className="space-y-1 pt-1">
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-semibold text-white">Accent Color:</span>
                      <span className="text-xs font-mono font-bold text-white bg-zinc-950 border border-zinc-700 px-2 py-0.5 rounded">
                        {config.accentColor || "#10B981"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {SWATCHES.map((swatch) => (
                        <button
                          key={swatch}
                          type="button"
                          onClick={() => updateConfigValue({ accentColor: swatch })}
                          style={{ backgroundColor: swatch }}
                          className={`w-6 h-6 rounded-full border cursor-pointer transition-transform ${(config.accentColor || "#10B981").toUpperCase() === swatch.toUpperCase()
                            ? "ring-2 ring-emerald-400 scale-110 border-white shadow-md"
                            : "border-black/50 hover:scale-105"
                            }`}
                        />
                      ))}
                      <input
                        type="color"
                        value={config.accentColor || "#10B981"}
                        onChange={(e) => updateConfigValue({ accentColor: e.target.value })}
                        title="Pick custom accent color"
                        className="w-6 h-6 rounded border border-zinc-600 bg-transparent cursor-pointer p-0"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {selectedDockTab === "chat" && (
              <div className="space-y-3.5">
                {/* Chat Box Style */}
                <div className="space-y-1.5">
                  <span className="text-sm font-semibold text-white">Box Style:</span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(["minecraft", "minimal-shadow", "glass-pill"] as ChatStyleType[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => updateConfigValue({ chatStyle: st })}
                        className={`py-2 px-2.5 rounded-lg border text-xs truncate capitalize cursor-pointer transition-colors ${config.chatStyle === st
                          ? "bg-emerald-500/25 border-emerald-400 text-white font-bold"
                          : "bg-zinc-900 border-zinc-700 text-white hover:border-zinc-500 font-semibold"
                          }`}
                      >
                        {st.replace("-", " ")}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Font Size Slider */}
                <div className="space-y-1">
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-semibold text-white">Font Size</span>
                    <span className="font-mono text-xs font-bold text-white bg-zinc-900 border border-zinc-700 px-2 py-0.5 rounded">
                      {config.fontSizePx}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={11}
                    max={26}
                    value={config.fontSizePx}
                    onChange={(e) => updateConfigValue({ fontSizePx: Number(e.target.value) })}
                    className="w-full accent-emerald-500 cursor-pointer"
                  />
                </div>

                {/* Max Lines */}
                <div className="space-y-1">
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-semibold text-white">Max Lines</span>
                    <span className="font-mono text-xs font-bold text-white bg-zinc-900 border border-zinc-700 px-2 py-0.5 rounded">
                      {config.chatMaxLines} lines
                    </span>
                  </div>
                  <input
                    type="range"
                    min={3}
                    max={20}
                    value={config.chatMaxLines}
                    onChange={(e) => updateConfigValue({ chatMaxLines: Number(e.target.value) })}
                    className="w-full accent-emerald-500 cursor-pointer"
                  />
                </div>

                {/* Width PX */}
                <div className="space-y-1">
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-semibold text-white">Chat Width</span>
                    <span className="font-mono text-xs font-bold text-white bg-zinc-900 border border-zinc-700 px-2 py-0.5 rounded">
                      {config.chatWidthPx}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={260}
                    max={650}
                    value={config.chatWidthPx}
                    onChange={(e) => updateConfigValue({ chatWidthPx: Number(e.target.value) })}
                    className="w-full accent-emerald-500 cursor-pointer"
                  />
                </div>

                {/* Auto-Disappear / Fade Old Messages Setting */}
                <div className="space-y-2 p-2.5 rounded-xl bg-zinc-900/90 border border-zinc-700/80">
                  <div className="flex justify-between items-center">
                    <div className="flex flex-col">
                      <span className="text-sm font-semibold text-white flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Disappear Old Messages</span>
                      </span>
                      <span className="text-[11px] text-zinc-300">
                        Auto-hide chat messages after duration
                      </span>
                    </div>
                    <span className="font-mono text-xs font-bold text-emerald-400 bg-zinc-950 border border-zinc-700 px-2.5 py-1 rounded-md">
                      {config.messageFadeSeconds === 0 ? "Off (Never)" : `${config.messageFadeSeconds}s`}
                    </span>
                  </div>

                  {/* Quick Preset Buttons */}
                  <div className="grid grid-cols-6 gap-1 pt-1">
                    {[
                      { label: "5s", sec: 5 },
                      { label: "10s", sec: 10 },
                      { label: "15s", sec: 15 },
                      { label: "30s", sec: 30 },
                      { label: "60s", sec: 60 },
                      { label: "Never", sec: 0 },
                    ].map((p) => (
                      <button
                        key={p.sec}
                        type="button"
                        onClick={() => updateConfigValue({ messageFadeSeconds: p.sec })}
                        className={`py-1.5 text-center rounded text-[11px] font-bold cursor-pointer transition-colors border ${
                          config.messageFadeSeconds === p.sec
                            ? "bg-emerald-500/25 border-emerald-400 text-white shadow-sm ring-1 ring-emerald-400"
                            : "bg-zinc-950 border-zinc-700/80 text-zinc-300 hover:text-white hover:border-zinc-500"
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  {/* Precision Range Slider */}
                  <div className="pt-1">
                    <input
                      type="range"
                      min={0}
                      max={60}
                      step={1}
                      value={config.messageFadeSeconds}
                      onChange={(e) => updateConfigValue({ messageFadeSeconds: Number(e.target.value) })}
                      className="w-full accent-emerald-500 cursor-pointer"
                    />
                    <div className="flex justify-between text-[10px] text-zinc-400 font-mono">
                      <span>0s (Never)</span>
                      <span>15s (Default)</span>
                      <span>30s</span>
                      <span>60s (Max)</span>
                    </div>
                  </div>
                </div>

                {/* Text Backing Opacity */}
                <div className="space-y-1">
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-semibold text-white">Backdrop Tint</span>
                    <span className="font-mono text-xs font-bold text-white bg-zinc-900 border border-zinc-700 px-2 py-0.5 rounded">
                      {config.textBackingOpacity}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={85}
                    step={5}
                    value={config.textBackingOpacity}
                    onChange={(e) => updateConfigValue({ textBackingOpacity: Number(e.target.value) })}
                    className="w-full accent-emerald-500 cursor-pointer"
                  />
                </div>

                {/* Jump to Bottom Button Setting */}
                <div className="flex items-center justify-between p-3 rounded-xl bg-zinc-900/90 border border-zinc-700/80 text-white">
                  <div>
                    <div className="text-sm font-semibold text-white flex items-center gap-1.5">
                      <ArrowDown className="w-3.5 h-3.5 text-emerald-400" />
                      <span>"Jump to Bottom" Button</span>
                    </div>
                    <div className="text-xs text-white/80">
                      Show manual jump button when scrolled up reading older chats
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={!!config.showJumpToBottomButton}
                    onChange={(e) => updateConfigValue({ showJumpToBottomButton: e.target.checked })}
                    className="w-5 h-5 accent-emerald-500 cursor-pointer"
                  />
                </div>
              </div>
            )}

            {selectedDockTab === "theme" && (
              <div className="space-y-3.5">
                {/* Font Family Full Selector */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-white flex items-center gap-1.5">
                      <Type className="w-4 h-4 text-emerald-400" />
                      <span>HUD Font Family:</span>
                    </span>
                    <span className="text-xs font-mono font-bold text-emerald-400 uppercase">
                      {config.fontFamily}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: "minecraft", label: "Minecraft (Pixel)" },
                        { id: "mono", label: "JetBrains Mono" },
                        { id: "sans", label: "Inter (Modern Sans)" },
                        { id: "orbitron", label: "Orbitron (Sci-Fi)" },
                        { id: "gaming", label: "Rajdhani (Gaming)" },
                      ] as { id: FontFamilyType; label: string }[]
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => updateConfigValue({ fontFamily: item.id })}
                        className={`py-2 px-2.5 rounded-lg border text-xs truncate font-bold cursor-pointer transition-colors ${config.fontFamily === item.id
                          ? "bg-emerald-500/25 border-emerald-400 text-white ring-1 ring-emerald-400 shadow-sm"
                          : "bg-zinc-900 border-zinc-700 text-white hover:border-zinc-500"
                          }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Text Color Customization */}
                <div className="space-y-2 pt-2 border-t border-zinc-800">
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-semibold text-white flex items-center gap-1.5">
                      <Palette className="w-4 h-4 text-emerald-400" />
                      <span>HUD Text Color:</span>
                    </span>
                    <span className="text-xs font-mono font-bold text-white bg-zinc-900 border border-zinc-700 px-2 py-0.5 rounded">
                      {config.textColor || "#FFFFFF"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {TEXT_COLOR_SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        onClick={() => updateConfigValue({ textColor: swatch })}
                        style={{ backgroundColor: swatch }}
                        className={`w-7 h-7 rounded-full border cursor-pointer transition-transform ${(config.textColor || "#FFFFFF").toUpperCase() === swatch.toUpperCase()
                          ? "ring-2 ring-emerald-400 scale-110 border-white shadow-md"
                          : "border-black/50 hover:scale-105"
                          }`}
                      />
                    ))}
                    <div className="flex items-center gap-1.5 ml-1">
                      <input
                        type="color"
                        value={config.textColor || "#FFFFFF"}
                        onChange={(e) => updateConfigValue({ textColor: e.target.value })}
                        title="Pick custom text color"
                        className="w-7 h-7 rounded border border-zinc-600 bg-transparent cursor-pointer p-0"
                      />
                      <span className="text-[11px] text-white/80">Custom</span>
                    </div>
                  </div>
                </div>

                {/* Accent Swatches */}
                <div className="space-y-2 pt-2 border-t border-zinc-800">
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-semibold text-white">Accent Highlight Color:</span>
                    <span className="text-xs font-mono font-bold text-white bg-zinc-900 border border-zinc-700 px-2 py-0.5 rounded">
                      {config.accentColor || "#10B981"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        onClick={() => updateConfigValue({ accentColor: swatch })}
                        style={{ backgroundColor: swatch }}
                        className={`w-7 h-7 rounded-full border cursor-pointer transition-transform ${(config.accentColor || "#10B981").toUpperCase() === swatch.toUpperCase()
                          ? "ring-2 ring-emerald-400 scale-110 border-white shadow-md"
                          : "border-black/50 hover:scale-105"
                          }`}
                      />
                    ))}
                    <div className="flex items-center gap-1.5 ml-1">
                      <input
                        type="color"
                        value={config.accentColor || "#10B981"}
                        onChange={(e) => updateConfigValue({ accentColor: e.target.value })}
                        title="Pick custom accent color"
                        className="w-7 h-7 rounded border border-zinc-600 bg-transparent cursor-pointer p-0"
                      />
                      <span className="text-[11px] text-white/80">Custom</span>
                    </div>
                  </div>
                </div>

                {/* Username Colors */}
                <div className="space-y-1.5 pt-2 border-t border-zinc-800">
                  <span className="text-sm font-semibold text-white">Chat Username Colors:</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(["rainbow", "monochrome"] as UsernameColorMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => updateConfigValue({ usernameColorMode: mode })}
                        className={`py-2 px-2.5 rounded-lg border text-xs truncate capitalize cursor-pointer transition-colors font-bold ${config.usernameColorMode === mode
                          ? "bg-emerald-500/25 border-emerald-400 text-white"
                          : "bg-zinc-900 border-zinc-700 text-white hover:border-zinc-500"
                          }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Reset to Default */}
                <div className="pt-2 border-t border-zinc-800">
                  <button
                    type="button"
                    onClick={handleResetToDefault}
                    className="reset-layout-btn w-full py-2.5 px-3 bg-zinc-900 hover:bg-rose-950/60 text-white hover:text-rose-200 border border-zinc-700 hover:border-rose-600 text-xs font-bold rounded-lg flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-sm"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Reset Layout & Settings to Default</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ──────────────── WIDGET 1: TELEMETRY PILL ──────────────── */}
      {config.telemetryPill.enabled && (
        <div
          onPointerDown={(e) => handleWidgetPointerDown("telemetryPill", e)}
          className={`absolute flex items-center gap-2 font-mono text-xs z-50 transition-shadow ${editMode
            ? "cursor-move ring-2 ring-emerald-400/80 rounded-xl p-1 bg-black/40 pointer-events-auto"
            : "pointer-events-none"
            }`}
          style={{
            left: `${config.telemetryPill.x}%`,
            top: `${config.telemetryPill.y}%`,
            transform: `scale(${config.telemetryPill.scale})`,
            transformOrigin: "top left",
          }}
        >
          {editMode && (
            <span className="absolute -top-4 left-1 text-[9px] font-bold text-emerald-400 bg-black/90 px-1.5 py-0.5 rounded shadow">
              Telemetry
            </span>
          )}
          <div
            className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-white/10 backdrop-blur-md shadow-lg"
            style={{
              backgroundColor:
                config.textBackingOpacity > 0
                  ? `rgba(0,0,0,${config.textBackingOpacity / 100})`
                  : "rgba(10, 10, 15, 0.7)",
            }}
          >
            <div className="flex items-center gap-1.5 tabular-nums" style={{ color: config.textColor || "#FFFFFF" }}>
              <HardDrive className="w-3.5 h-3.5 flex-shrink-0" style={{ color: config.accentColor || "#10B981" }} />
              <span className="font-bold tabular-nums" style={{ color: config.accentColor || "#10B981", textShadow: "none" }}>
                {telemetry.ram_used_gb.toFixed(1)}
              </span>
              <span className="text-white/80 text-[11px] tabular-nums" style={{ textShadow: "none" }}>
                / {telemetry.ram_total_gb.toFixed(0)} GB
              </span>
              <span className="text-white/90 text-[11px] font-medium tabular-nums" style={{ textShadow: "none" }}>
                ({telemetry.ram_percent.toFixed(1)}%)
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ──────────────── WIDGET 2: STREAM STATUS BADGE ──────────────── */}
      {config.streamStatusBadge.enabled && (
        <div
          onPointerDown={(e) => handleWidgetPointerDown("streamStatusBadge", e)}
          className={`absolute flex items-center gap-2 font-mono text-xs z-50 transition-shadow ${editMode
            ? "cursor-move ring-2 ring-emerald-400/80 rounded-xl p-1 bg-black/40 pointer-events-auto"
            : "pointer-events-none"
            }`}
          style={{
            left: `${config.streamStatusBadge.x}%`,
            top: `${config.streamStatusBadge.y}%`,
            transform: `scale(${config.streamStatusBadge.scale})`,
            transformOrigin: "top left",
          }}
        >
          {editMode && (
            <span className="absolute -top-4 left-1 text-[9px] font-bold text-emerald-400 bg-black/90 px-1.5 py-0.5 rounded shadow">
              Live Badge
            </span>
          )}
          <div
            className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-white/10 backdrop-blur-md shadow-lg"
            style={{
              backgroundColor:
                config.textBackingOpacity > 0
                  ? `rgba(0,0,0,${config.textBackingOpacity / 100})`
                  : "rgba(10, 10, 15, 0.7)",
            }}
          >
            <div className="flex items-center gap-1 text-rose-500 max-w-[200px]">
              <YoutubeIcon className="w-3.5 h-3.5 flex-shrink-0" />
              <span
                className="text-white font-bold truncate text-xs"
                style={{ textShadow: "none" }}
                title={config.youtubeHandle || streamId}
              >
                {(() => {
                  const raw = config.youtubeHandle || streamId || "YouTube Live";
                  if (raw.startsWith("http://") || raw.startsWith("https://")) {
                    const match = raw.match(/(?:v=|live\/|youtu\.be\/|embed\/)([^&?/\s]+)/);
                    return match ? `Stream (${match[1]})` : "Live Stream";
                  }
                  return raw;
                })()}
              </span>
            </div>
            <div className="w-px h-3 bg-white/20 flex-shrink-0" />
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <span
                className={`inline-block w-2 h-2 rounded-full ${streamStats.isStreaming || editMode
                  ? "bg-rose-500"
                  : "bg-zinc-500"
                  }`}
              />
              <span className="text-[11px] font-bold text-white" style={{ textShadow: "none" }}>
                {streamStats.isStreaming || editMode ? "LIVE" : "OFFLINE"}
              </span>
              {streamStats.isStreaming && streamStats.viewerCount && (
                <span className="text-[11px] text-zinc-300 ml-1 tabular-nums" style={{ textShadow: "none" }}>
                  {streamStats.viewerCount}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ──────────────── WIDGET 3: SESSION TIMER ──────────────── */}
      {config.sessionTimer.enabled && (
        <div
          onPointerDown={(e) => handleWidgetPointerDown("sessionTimer", e)}
          className={`absolute flex items-center gap-2 font-mono text-xs z-50 transition-shadow ${editMode
            ? "cursor-move ring-2 ring-emerald-400/80 rounded-xl p-1 bg-black/40 pointer-events-auto"
            : "pointer-events-none"
            }`}
          style={{
            left: `${config.sessionTimer.x}%`,
            top: `${config.sessionTimer.y}%`,
            transform: `scale(${config.sessionTimer.scale})`,
            transformOrigin: "top left",
          }}
        >
          {editMode && (
            <span className="absolute -top-4 left-1 text-[9px] font-bold text-emerald-400 bg-black/90 px-1.5 py-0.5 rounded shadow">
              Uptime
            </span>
          )}
          <div
            className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-white/10 backdrop-blur-md shadow-lg text-white"
            style={{
              backgroundColor:
                config.textBackingOpacity > 0
                  ? `rgba(0,0,0,${config.textBackingOpacity / 100})`
                  : "rgba(10, 10, 15, 0.7)",
            }}
          >
            <Clock className="w-3.5 h-3.5" style={{ color: config.accentColor || "#10B981" }} />
            <span className="font-bold tracking-wider" style={{ color: config.textColor || "#FFFFFF", textShadow: "none" }}>
              {formatUptime(uptimeSeconds)}
            </span>
            {editMode && (
              <button
                type="button"
                onClick={() => setUptimeSeconds(0)}
                className="text-zinc-400 hover:text-white cursor-pointer ml-1"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* ──────────────── WIDGET 4: YOUTUBE LIVE CHAT (HOVER-SCROLLABLE) ──────────────── */}
      {config.chatWidget.enabled && (
        <div
          ref={chatContainerRef}
          onPointerDown={(e) => handleWidgetPointerDown("chatWidget", e)}
          onMouseEnter={() => setIsChatHovered(true)}
          onMouseLeave={() => {
            setIsChatHovered(false);
            setIsScrolledUp(false);
            if (chatScrollRef.current) {
              chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
            }
          }}
          className={`absolute z-40 transition-shadow flex flex-col justify-end ${editMode
            ? "cursor-move ring-2 ring-emerald-400/80 rounded-xl p-1 bg-black/40 pointer-events-auto"
            : "pointer-events-auto"
            }`}
          style={{
            left: `${config.chatWidget.x}%`,
            top: `${config.chatWidget.y}%`,
            width: `${config.chatWidthPx}px`,
            height: `${Math.round(config.chatMaxLines * (config.fontSizePx * config.lineSpacing + 8)) + 36}px`,
            transform: `scale(${config.chatWidget.scale})`,
            transformOrigin: "top left",
          }}
        >
          {editMode && (
            <span className="absolute -top-4 left-1 text-[9px] font-bold text-emerald-400 bg-black/80 px-1 rounded z-10">
              Live Chat ({config.chatWidthPx}px • Max {config.chatMaxLines} lines)
            </span>
          )}

          {/* Optional Jump-to-bottom button (controlled via Editor Mode toggle) */}
          {config.showJumpToBottomButton && isScrolledUp && (
            <div className="h-7 flex items-center justify-end px-1 flex-shrink-0 pointer-events-none mb-1">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  scrollToBottom();
                }}
                title="Jump to bottom & sync with newest live chat"
                className="pointer-events-auto relative z-50 px-2.5 py-0.5 rounded-full bg-zinc-900/90 hover:bg-zinc-800 border border-white/15 text-zinc-100 text-[11px] font-medium shadow-md flex items-center gap-1 cursor-pointer desktop-transition"
              >
                <ArrowDown className="w-3 h-3" />
                <span>Jump to bottom</span>
              </button>
            </div>
          )}

          {/* Subtle paused / new message pill when scrolled up */}
          {isScrolledUp && !config.showJumpToBottomButton && (
            <div className="flex items-center justify-center py-1 flex-shrink-0 pointer-events-none">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  scrollToBottom();
                }}
                title="Resume live chat auto-scroll"
                className="pointer-events-auto relative z-50 px-3 py-1 rounded-full bg-zinc-900/92 hover:bg-zinc-800 border border-emerald-500/40 text-zinc-100 text-[11px] font-medium shadow-md flex items-center gap-1.5 cursor-pointer desktop-transition tabular-nums"
              >
                <ArrowDown className="w-3 h-3 text-emerald-400" />
                <span>
                  {unreadCount > 0
                    ? `Paused · ${unreadCount} new — Scroll to bottom`
                    : "Paused — Scroll to bottom"}
                </span>
              </button>
            </div>
          )}

          <div
            ref={chatScrollRef}
            onScroll={handleChatScroll}
            className="w-full flex-1 flex flex-col space-y-1 overflow-y-auto overscroll-contain [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden pointer-events-auto"
          >
            {/* Top spacer so messages align to bottom when few */}
            <div className="flex-1 min-h-0" />

            {displayChatMessages.map((msg) => {
              let fadeAlpha = 1;
              if (!editMode && !isChatHovered && !isScrolledUp && config.messageFadeSeconds > 0) {
                const ageSec = (Date.now() - msg.addedAt) / 1000;
                if (ageSec > config.messageFadeSeconds) {
                  fadeAlpha = 0;
                } else if (ageSec > config.messageFadeSeconds - 2) {
                  fadeAlpha = Math.max(0, (config.messageFadeSeconds - ageSec) / 2);
                }
              }

              const userColor = getUsernameColor(
                msg.user,
                config.usernameColorMode,
                config.accentColor
              );
              const backingAlpha = config.textBackingOpacity / 100;

              return (
                <div
                  key={msg.id}
                  className={`leading-normal whitespace-pre-wrap break-words transition-opacity duration-300 py-0.5 px-1.5 flex-shrink-0 ${config.chatStyle === "glass-pill" ? "rounded-md border border-white/10" : ""
                    } ${msg.superChat && config.superChatHighlight
                      ? "border-l-4 border-amber-400 pl-2 bg-amber-500/15"
                      : ""
                    }`}
                  style={{
                    fontSize: `${config.fontSizePx}px`,
                    lineHeight: config.lineSpacing,
                    opacity: fadeAlpha,
                    textShadow: textShadowStyle,
                    backgroundColor:
                      backingAlpha > 0
                        ? `rgba(0, 0, 0, ${backingAlpha})`
                        : config.chatStyle === "glass-pill"
                          ? "rgba(10, 10, 15, 0.65)"
                          : "transparent",
                    borderRadius: backingAlpha > 0 || config.chatStyle === "glass-pill" ? 4 : 0,
                  }}
                >
                  {msg.superChat && (
                    <span className="inline-block mr-1.5 text-xs font-bold text-amber-300">
                      [{msg.superChat.amount}]
                    </span>
                  )}
                  <span className="font-bold" style={{ color: userColor }}>
                    {msg.user}
                  </span>
                  <span className="text-zinc-400 mx-1">:</span>
                  <span
                    className="font-medium"
                    style={{ color: config.textColor || "#FFFFFF" }}
                  >
                    {msg.text}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ──────────────── WIDGET 5: CUSTOM TICKER BANNER ──────────────── */}
      {config.customTicker.enabled && config.customTicker.text && (
        <div
          onPointerDown={(e) => handleWidgetPointerDown("customTicker", e)}
          className={`absolute flex items-center gap-2 font-mono text-xs z-50 transition-shadow ${editMode
            ? "cursor-move ring-2 ring-emerald-400/80 rounded-xl p-1 bg-black/40 pointer-events-auto"
            : "pointer-events-none"
            }`}
          style={{
            left: `${config.customTicker.x}%`,
            top: `${config.customTicker.y}%`,
            transform: `scale(${config.customTicker.scale})`,
            transformOrigin: "top left",
          }}
        >
          {editMode && (
            <span className="absolute -top-4 left-1 text-[9px] font-bold text-emerald-400 bg-black/80 px-1 rounded">
              Banner Ticker
            </span>
          )}
          <div
            className="px-3 py-1 rounded tracking-wide font-semibold"
            style={{
              color: config.textColor || "#FFFFFF",
              textShadow: textShadowStyle,
              background:
                config.textBackingOpacity > 0
                  ? `rgba(0,0,0,${config.textBackingOpacity / 100})`
                  : config.chatStyle === "glass-pill"
                    ? "rgba(0,0,0,0.6)"
                    : "transparent",
            }}
          >
            {config.customTicker.text}
          </div>
        </div>
      )}
    </div>
  );
};
