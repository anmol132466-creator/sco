import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  HudConfig,
  DEFAULT_HUD_CONFIG,
  loadHudConfig,
  saveHudConfig,
  listOverlayTargets,
  getOpenWindows,
  setOverlayState,
  sendTestChatMessage,
  setOverlayEditMode,
  fetchYoutubeLiveChat,
  fetchChannelStreams,
  ChannelStreamItem,
  searchYoutubeChannels,
  ChannelSearchResult,
  YTChatMessage,
  emitOverlayStreamStats,
  listenOverlayState,
  listenOverlayEditMode,
  listenOverlayConfig,
  restartOverlay,
} from "../../lib/tauri";
import { emit } from "@tauri-apps/api/event";
import {
  Eye,
  RefreshCw,
  RotateCcw,
  Send,
  Crosshair,
  Sliders,
  Plus,
  Trash2,
  CheckCircle2,
  Radio,
  Play,
  Square,
  AlertCircle,
  Clock,
  Search,
  User,
  ChevronRight,
  ArrowLeft,
  Video,
} from "lucide-react";

export interface StreamHudTabProps {
  overlayActive?: boolean;
  onToggleOverlay?: (enabled: boolean) => void;
  overlayOpacity?: number;
  onChangeOpacity?: (opacity: number) => void;
  overlayScale?: number;
  onChangeScale?: (scale: number) => void;
  streamId?: string;
  onChangeStreamId?: (id: string) => void;
}

export interface TargetWindowOption {
  hwnd: number;
  title: string;
  exe_name: string;
}

interface CustomPreset {
  id: string;
  name: string;
  config: HudConfig;
}

export const StreamHudTab: React.FC<StreamHudTabProps> = ({
  overlayActive: propOverlayActive,
  onToggleOverlay,
  onChangeStreamId,
}) => {
  const [config, setConfig] = useState<HudConfig>(DEFAULT_HUD_CONFIG);
  const [windows, setWindows] = useState<TargetWindowOption[]>([]);
  const [isLoadingTargets, setIsLoadingTargets] = useState<boolean>(false);
  const [testSentToast, setTestSentToast] = useState<boolean>(false);

  // YouTube Live Chat URL Polling State (empty by default)
  const [streamUrlInput, setStreamUrlInput] = useState<string>("");
  const [isPolling, setIsPolling] = useState<boolean>(false);
  const [pollStatus, setPollStatus] = useState<"IDLE" | "CONNECTING" | "LIVE" | "ERROR">("IDLE");
  const [statusMessage, setStatusMessage] = useState<string>("Enter a YouTube stream URL or pick a channel stream below.");
  const [seenChatIds, setSeenChatIds] = useState<Set<string>>(new Set());
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Channel Search & Stream Selection State (empty by default)
  const [sourceMode, setSourceMode] = useState<"channel" | "url">("channel");
  const [channelSearchQuery, setChannelSearchQuery] = useState<string>("");
  const [isSearchingChannels, setIsSearchingChannels] = useState<boolean>(false);
  const [channelSearchResults, setChannelSearchResults] = useState<ChannelSearchResult[]>([]);
  const [channelSearchError, setChannelSearchError] = useState<string | null>(null);
  const [selectedChannel, setSelectedChannel] = useState<ChannelSearchResult | null>(() => {
    try {
      const raw = localStorage.getItem("apexpulse_active_channel");
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [channelStreams, setChannelStreams] = useState<ChannelStreamItem[]>([]);
  const [isLoadingStreams, setIsLoadingStreams] = useState<boolean>(false);
  const [channelStreamsError, setChannelStreamsError] = useState<string | null>(null);
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(() => {
    try {
      return localStorage.getItem("apexpulse_active_stream_id");
    } catch {
      return null;
    }
  });
  const configRef = useRef<HudConfig>(DEFAULT_HUD_CONFIG);
  const configSaveChainRef = useRef<Promise<void>>(Promise.resolve());

  const pollingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isPollingRef = useRef<boolean>(false);
  const pollGenerationRef = useRef<number>(0);
  const pollInFlightRef = useRef<boolean>(false);
  const actionBusyRef = useRef<boolean>(false);
  const streamUrlRef = useRef<string>(streamUrlInput);
  const seenChatIdsRef = useRef<Set<string>>(seenChatIds);

  useEffect(() => {
    streamUrlRef.current = streamUrlInput;
  }, [streamUrlInput]);

  useEffect(() => {
    seenChatIdsRef.current = seenChatIds;
  }, [seenChatIds]);

  // Presets State
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>([]);
  const [newPresetName, setNewPresetName] = useState<string>("");

  // Load custom presets from localStorage
  const loadCustomPresets = () => {
    try {
      const raw = localStorage.getItem("apexpulse_custom_presets");
      if (raw) {
        setCustomPresets(JSON.parse(raw));
      }
    } catch (e) {
      console.warn("Failed to read custom presets:", e);
    }
  };

  useEffect(() => {
    loadCustomPresets();
  }, []);

  // Clean up polling interval on unmount
  useEffect(() => {
    return () => {
      pollGenerationRef.current += 1;
      isPollingRef.current = false;
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current);
        pollingIntervalRef.current = null;
      }
    };
  }, []);

  // Load config on mount ONLY - never resets channel/broadcast on overlay toggle!
  useEffect(() => {
    loadHudConfig().then((loaded) => {
      loaded.enabled = propOverlayActive ?? false;
      configRef.current = loaded;
      setConfig(loaded);

      // Check if user already had an active selected channel in localStorage
      try {
        const savedChannelRaw = localStorage.getItem("apexpulse_active_channel");
        if (savedChannelRaw) {
          const parsed = JSON.parse(savedChannelRaw);
          if (parsed && (parsed.channel_id || parsed.handle)) {
            setSelectedChannel(parsed);
            setChannelSearchQuery(parsed.title || parsed.handle || "");
            void handleSelectChannel(parsed);
            return;
          }
        }
      } catch { /* ignore storage/IPC errors */ }
    });
    fetchTargets();
  }, []);

  // Synchronize propOverlayActive from parent without re-initializing the tab state
  useEffect(() => {
    if (propOverlayActive !== undefined) {
      setConfig((prev) => {
        if (prev.enabled === propOverlayActive) return prev;
        const next = { ...prev, enabled: propOverlayActive };
        configRef.current = next;
        return next;
      });
    }
  }, [propOverlayActive]);

  // Synchronize state with backend when hotkeys or external triggers fire
  useEffect(() => {
    const unlistenState = listenOverlayState((state) => {
      setConfig((prev) => {
        const next = {
          ...prev,
          enabled: state.active,
          editMode: state.edit_mode,
        };
        configRef.current = next;
        return next;
      });
      onToggleOverlay?.(state.active);
    });

    const unlistenEdit = listenOverlayEditMode((isEditing) => {
      setConfig((prev) => {
        const next = {
          ...prev,
          editMode: isEditing,
          enabled: isEditing ? false : prev.enabled,
        };
        configRef.current = next;
        return next;
      });
    });

    const unlistenConfig = listenOverlayConfig((newConfig) => {
      setConfig((prev) => {
        const next = {
          ...prev,
          ...newConfig,
          enabled: prev.enabled,
          editMode: prev.editMode,
        };
        configRef.current = next;
        return next;
      });
    });

    return () => {
      unlistenState();
      unlistenEdit();
      unlistenConfig();
    };
  }, [onToggleOverlay]);

  const fetchTargets = async () => {
    setIsLoadingTargets(true);
    try {
      let windowList: TargetWindowOption[] = [];
      try {
        const rawWins = await getOpenWindows();
        if (rawWins && rawWins.length > 0) {
          windowList = rawWins.map((w) => ({
            hwnd: w.hwnd,
            title: w.title || w.process_name || "Game Window",
            exe_name: w.process_name || "app.exe",
          }));
        }
      } catch { /* ignore storage/IPC errors */ }

      if (windowList.length === 0) {
        try {
          const rawTargets = await listOverlayTargets();
          windowList = rawTargets
            .filter((target) => target.hwnd > 0)
            .map((target) => ({
              hwnd: target.hwnd,
              title: target.title || target.exe_name || "Game Window",
              exe_name: target.exe_name || "app.exe",
            }));
        } catch { /* ignore storage/IPC errors */ }
      }

      setWindows(windowList);
    } catch (err) {
      console.error("Failed to load targets:", err);
    } finally {
      setIsLoadingTargets(false);
    }
  };

  const updateConfig = useCallback(
    async (next: Partial<HudConfig>) => {
      const updated = { ...configRef.current, ...next };
      configRef.current = updated;
      setConfig(updated);
      configSaveChainRef.current = configSaveChainRef.current
        .catch(() => undefined)
        .then(() => saveHudConfig(updated));
      await configSaveChainRef.current;
    },
    []
  );

  // Set overlay anchor window immediately
  const setOverlayAnchor = async (targetHwnd: number | null) => {
    const current = configRef.current;
    await setOverlayState(current.enabled, targetHwnd, current.clickThrough);
  };

  // Master Live Overlay Toggle (Mode 1: Transparent In-Game HUD)
  const handleToggleOverlay = async () => {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setBusyAction("overlay");
    const nextEnabled = !configRef.current.enabled;
    try {
      // If currently editing, exit editor first so ONLY one mode is active
      if (configRef.current.editMode) {
        await setOverlayEditMode(false);
      }
      onToggleOverlay?.(nextEnabled);
      const latestSaved = await loadHudConfig();
      const mergedConfig = {
        ...latestSaved,
        ...configRef.current,
        enabled: nextEnabled,
        editMode: false,
      };
      await updateConfig(mergedConfig);
      const current = configRef.current;
      const anchorHwnd = current.targetHwnd === 0 ? null : current.targetHwnd;
      await setOverlayState(nextEnabled, anchorHwnd, true);
    } catch (err) {
      console.error("Failed to toggle overlay in StreamHudTab:", err);
      onToggleOverlay?.(!nextEnabled);
    } finally {
      setTimeout(() => {
        actionBusyRef.current = false;
        setBusyAction(null);
      }, 150);
    }
  };

  // Target Hwnd change
  const handleTargetChange = async (valStr: string) => {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setBusyAction("target");
    const hwnd = Number(valStr) || 0;
    try {
      await updateConfig({ targetHwnd: hwnd });
      await setOverlayAnchor(hwnd === 0 ? null : hwnd);
    } finally {
      actionBusyRef.current = false;
      setBusyAction(null);
    }
  };

  // Interactive Layout Editor Toggle (Mode 2: Full-Screen Drag & Styling Dock)
  const handleToggleEditMode = async () => {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setBusyAction("edit");
    const isCurrentlyEditing = configRef.current.editMode;
    try {
      if (isCurrentlyEditing) {
        // Exit Edit Mode -> cleanly closes the editor window
        await setOverlayEditMode(false);
        await updateConfig({ editMode: false });
      } else {
        // Enter Edit Mode -> turn off live overlay first so ONLY editor is active
        if (configRef.current.enabled) {
          onToggleOverlay?.(false);
          await setOverlayState(false, null, true);
        }
        await updateConfig({ enabled: false, editMode: true });
        await setOverlayEditMode(true);
      }
    } catch (err) {
      console.error("Failed to toggle edit mode in StreamHudTab:", err);
    } finally {
      setTimeout(() => {
        actionBusyRef.current = false;
        setBusyAction(null);
      }, 150);
    }
  };

  // Recover and restart overlay window (re-creates and strips all borders if closed by Alt+F4 or glitched)
  const handleRestartOverlay = async () => {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setBusyAction("restart");
    try {
      await restartOverlay();
      const latestSaved = await loadHudConfig();
      const cleanConfig = { ...latestSaved, enabled: false, editMode: false };
      configRef.current = cleanConfig;
      setConfig(cleanConfig);
      onToggleOverlay?.(false);
    } catch (err) {
      console.error("Failed to restart overlay:", err);
    } finally {
      setTimeout(() => {
        actionBusyRef.current = false;
        setBusyAction(null);
      }, 300);
    }
  };

  // Dispatch message to overlay HUD
  const forwardMessageToOverlay = async (msg: YTChatMessage & { id: string }) => {
    try {
      await emit("overlay://chat-message", msg);
    } catch { /* ignore storage/IPC errors */ }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("overlay://chat-message", { detail: msg }));
    }
  };

  // Single poll iteration for YouTube Live Chat
  const pollChatOnce = async (url: string, generation: number) => {
    if (
      generation !== pollGenerationRef.current ||
      !isPollingRef.current ||
      streamUrlRef.current.trim() !== url ||
      pollInFlightRef.current
    ) return;
    pollInFlightRef.current = true;
    try {
      const res = await fetchYoutubeLiveChat(url);
      if (generation !== pollGenerationRef.current || !isPollingRef.current) return;

      // Normalize raw messages from either LiveChatResponse or direct array
      const rawMsgs = Array.isArray(res) ? res : (res?.messages || []);
      const detectedName: string | undefined = !Array.isArray(res)
        ? (res?.channel_name || res?.channel_handle || undefined)
        : undefined;
      const viewerCount = !Array.isArray(res) ? (res?.viewer_count ?? null) : null;
      const isLive = !Array.isArray(res) && res?.is_live === true;
      await emitOverlayStreamStats({
        isStreaming: isLive,
        viewerCount: isLive ? viewerCount : null,
      });

      // Auto-populate channel name on HUD badge if detected
      if (detectedName && detectedName.trim() && detectedName.trim() !== config.youtubeHandle) {
        void updateConfig({ youtubeHandle: detectedName.trim(), editMode: false }).catch((err) => {
          console.error("Failed to save detected YouTube channel:", err);
        });
      }

      setPollStatus(isLive ? "LIVE" : "ERROR");
      const channelLabel = detectedName ? `Channel: ${detectedName}` : "Live chat stream active";
      setStatusMessage(
        isLive
          ? `Connected! ${channelLabel} (${rawMsgs.length} messages)`
          : "Stream is offline or live chat is unavailable."
      );

      // Forward newly arrived messages
      const currentSeen = new Set(seenChatIdsRef.current);
      let newCount = 0;

      rawMsgs.forEach((rawItem: unknown, idx: number) => {
        const item = (rawItem || {}) as Record<string, unknown>;
        const rawId = item.id ? String(item.id) : "";
        const user = String(item.author || item.user || "YouTube User");
        const text = String(item.message || item.text || "");
        const rawTimestamp = item.timestamp;
        const timestamp =
          typeof rawTimestamp === "number"
            ? new Date(rawTimestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
            : String(rawTimestamp || new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
        const authorColor = item.author_color ? String(item.author_color) : undefined;
        const badge = item.badge ? String(item.badge) : null;

        const safeSnippet = (text ?? "").substring(0, 15);
        const msgId = rawId || `${user}_${timestamp}_${safeSnippet}_${idx}`;

        if (!currentSeen.has(msgId)) {
          currentSeen.add(msgId);
          newCount++;
          forwardMessageToOverlay({
            id: msgId,
            user,
            text,
            timestamp,
            authorColor,
            badge,
          });
        }
      });

      if (newCount > 0) {
        if (currentSeen.size > 500) {
          const recentIds = Array.from(currentSeen).slice(-300);
          currentSeen.clear();
          recentIds.forEach((id) => currentSeen.add(id));
        }
        setSeenChatIds(currentSeen);
        seenChatIdsRef.current = currentSeen;
      }
    } catch (err: unknown) {
      if (generation !== pollGenerationRef.current || !isPollingRef.current) return;
      await emitOverlayStreamStats({ isStreaming: false, viewerCount: null });
      const errMsg =
        typeof err === "string"
          ? err
          : (err as Error)?.message || "Stream is offline or chat is disabled";
      setPollStatus("ERROR");
      setStatusMessage(errMsg);
    } finally {
      pollInFlightRef.current = false;
    }
  };

  // Start 2500ms Polling Interval
  const handleStartPolling = (overrideUrl?: string) => {
    if (actionBusyRef.current) return;
    const targetUrl = (overrideUrl ?? streamUrlInput).trim();
    if (!targetUrl) {
      setPollStatus("ERROR");
      setStatusMessage("Please enter a valid YouTube Stream URL or video ID.");
      return;
    }

    if (overrideUrl) {
      setStreamUrlInput(overrideUrl);
      streamUrlRef.current = overrideUrl;
    }

    if (pollingIntervalRef.current) {
      clearInterval(pollingIntervalRef.current);
      pollingIntervalRef.current = null;
    }

    const generation = pollGenerationRef.current + 1;
    pollGenerationRef.current = generation;
    const emptySeenIds = new Set<string>();
    seenChatIdsRef.current = emptySeenIds;
    setSeenChatIds(emptySeenIds);
    setIsPolling(true);
    isPollingRef.current = true;
    setPollStatus("CONNECTING");
    setStatusMessage(`Connecting to ${targetUrl}...`);

    void updateConfig({ youtubeHandle: targetUrl, editMode: false }).catch((err) => {
      console.error("Failed to save YouTube stream source:", err);
    });
    onChangeStreamId?.(targetUrl);

    // Immediate first poll
    pollChatOnce(targetUrl, generation);

    // 2500ms recurring poll
    pollingIntervalRef.current = setInterval(() => {
      if (isPollingRef.current && streamUrlRef.current.trim()) {
        pollChatOnce(streamUrlRef.current.trim(), pollGenerationRef.current);
      }
    }, 2500);
  };

  // Stop Polling
  const handleStopPolling = () => {
    if (actionBusyRef.current || !isPollingRef.current) return;
    pollGenerationRef.current += 1;
    if (pollingIntervalRef.current) {
      clearInterval(pollingIntervalRef.current);
      pollingIntervalRef.current = null;
    }
    setIsPolling(false);
    isPollingRef.current = false;
    setPollStatus("IDLE");
    setStatusMessage("Polling stopped by user.");
    void emitOverlayStreamStats({ isStreaming: false, viewerCount: null });
  };

  // Search for matching channels (Step 1)
  const handleSearchChannels = async (queryOverride?: string) => {
    const q = (queryOverride ?? channelSearchQuery).trim();
    if (!q) {
      setChannelSearchError("Please enter a channel name or handle to search.");
      return;
    }
    setIsSearchingChannels(true);
    setChannelSearchError(null);
    setSelectedChannel(null);
    setChannelStreams([]);
    try {
      const results = await searchYoutubeChannels(q);
      setChannelSearchResults(results);
      if (results.length === 0) {
        setChannelSearchError(`No channels found matching "${q}". Try a different channel name or handle.`);
      }
    } catch (err) {
      setChannelSearchError(
        typeof err === "string" ? err : (err as Error)?.message || "Failed to search channels."
      );
    } finally {
      setIsSearchingChannels(false);
    }
  };

  // Select a channel and load its active & scheduled streams (Step 2)
  const handleSelectChannel = async (channel: ChannelSearchResult) => {
    setSelectedChannel(channel);
    try {
      localStorage.setItem("apexpulse_active_channel", JSON.stringify(channel));
    } catch { /* ignore storage/IPC errors */ }
    setIsLoadingStreams(true);
    setChannelStreamsError(null);
    setChannelStreams([]);
    try {
      const target = channel.handle ? `@${channel.handle.replace(/^@/, "")}` : channel.channel_id;
      const streams = await fetchChannelStreams(target);
      setChannelStreams(streams);
      if (streams.length === 0) {
        setChannelStreamsError(`No active, scheduled, or past streams found on ${channel.title}.`);
      }
    } catch (err) {
      setChannelStreamsError(
        typeof err === "string" ? err : (err as Error)?.message || "Failed to load channel streams."
      );
    } finally {
      setIsLoadingStreams(false);
    }
  };

  // Select a stream from channel list
  const handleSelectStream = (stream: ChannelStreamItem) => {
    const url = `https://youtube.com/watch?v=${stream.video_id}`;
    setSelectedVideoId(stream.video_id);
    try {
      localStorage.setItem("apexpulse_active_stream_id", stream.video_id);
      localStorage.setItem("apexpulse_active_stream_url", url);
    } catch { /* ignore storage/IPC errors */ }
    handleStartPolling(url);
  };

  const handleSendTestMessage = async () => {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setBusyAction("test");
    try {
      await sendTestChatMessage();
      setTestSentToast(true);
      setTimeout(() => setTestSentToast(false), 2000);
    } finally {
      actionBusyRef.current = false;
      setBusyAction(null);
    }
  };

  // Presets Handlers
  const handleApplyDefaultPreset = async () => {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setBusyAction("preset");
    const merged = { ...DEFAULT_HUD_CONFIG, enabled: configRef.current.enabled, targetHwnd: configRef.current.targetHwnd };
    setConfig(merged);
    configRef.current = merged;
    try {
      await saveHudConfig(merged);
    } finally {
      actionBusyRef.current = false;
      setBusyAction(null);
    }
  };

  const handleSaveCurrentAsPreset = () => {
    if (!newPresetName.trim()) return;
    const newPreset: CustomPreset = {
      id: `preset_${Date.now()}`,
      name: newPresetName.trim(),
      config: { ...config, enabled: false, editMode: false },
    };
    const updated = [...customPresets, newPreset];
    setCustomPresets(updated);
    try {
      localStorage.setItem("apexpulse_custom_presets", JSON.stringify(updated));
    } catch (e) {
      console.error("Failed to save custom preset:", e);
    }
    setNewPresetName("");
  };

  const handleApplyCustomPreset = async (preset: CustomPreset) => {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setBusyAction("preset");
    const merged = {
      ...preset.config,
      enabled: configRef.current.enabled,
      targetHwnd: configRef.current.targetHwnd,
      clickThrough: configRef.current.clickThrough,
    };
    setConfig(merged);
    configRef.current = merged;
    try {
      await saveHudConfig(merged);
    } finally {
      actionBusyRef.current = false;
      setBusyAction(null);
    }
  };

  const handleDeleteCustomPreset = (id: string) => {
    const updated = customPresets.filter((p) => p.id !== id);
    setCustomPresets(updated);
    try {
      localStorage.setItem("apexpulse_custom_presets", JSON.stringify(updated));
    } catch (e) {
      console.error("Failed to delete custom preset:", e);
    }
  };

  return (
    <div className="flex-1 p-6 overflow-y-auto space-y-5 bg-transparent" style={{ color: "var(--text-primary)" }}>
      {/* Page Title */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <div className="section-label">Overlay Controller</div>
          <h1 className="text-[22px] font-semibold tracking-tight" style={{ color: "var(--text-primary)" }}>
            Stream HUD
          </h1>
        </div>
        <div className="text-[12px] flex items-center gap-1.5" style={{ color: "var(--text-secondary)" }}>
          <span>Toggle HUD</span>
          <kbd
            className="px-2 py-0.5 rounded-md font-mono text-[11px] font-medium"
            style={{
              backgroundColor: "var(--surface-elevated)",
              border: "1px solid var(--border-hairline)",
              color: "var(--text-primary)",
            }}
          >
            Alt+O
          </kbd>
        </div>
      </div>

      {/* ──────────────── 1. TOP CONTROL BAR ──────────────── */}
      <div className="app-card p-4 flex flex-wrap items-center justify-between gap-3">
        {/* Left: Master Power & Target Window Selector */}
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={handleToggleOverlay}
            disabled={busyAction !== null}
            title={config.enabled ? "Turn Live Overlay OFF" : "Turn Live Overlay ON (Click-Through In-Game HUD)"}
            className="px-3.5 py-2 rounded-lg text-[12px] font-semibold desktop-transition cursor-pointer flex items-center gap-2"
            style={{
              backgroundColor: config.enabled ? "var(--btn-primary-bg)" : "var(--surface-elevated)",
              color: config.enabled ? "var(--btn-primary-fg)" : "var(--text-primary)",
              border: `1px solid ${config.enabled ? "transparent" : "var(--border-hairline)"}`,
            }}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{config.enabled ? "Overlay Active" : "Enable Overlay"}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleEditMode}
            disabled={busyAction !== null}
            title={config.editMode ? "Close Layout Editor" : "Launch Full-Screen Interactive Layout Editor"}
            className="px-3.5 py-2 btn-secondary text-[12px] flex items-center gap-2"
            style={
              config.editMode
                ? {
                    backgroundColor: "var(--status-warn-soft)",
                    borderColor: "var(--status-warn)",
                    color: "var(--status-warn-fg)",
                  }
                : undefined
            }
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>{config.editMode ? "Editing Layout" : "Edit Layout"}</span>
          </button>

          {/* Target Window Selector */}
          <div className="flex items-center gap-1.5 min-w-0">
            <Crosshair className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--text-muted)" }} />
            <select
              value={config.targetHwnd}
              onChange={(e) => handleTargetChange(e.target.value)}
              disabled={busyAction !== null}
              title="Target Game Window Attachment"
              className="min-w-50 max-w-75 truncate app-input px-2.5 py-1.5 text-[12px] font-mono cursor-pointer"
            >
              <option value={0}>Fixed to Screen</option>
              {windows.map((win) => (
                <option key={win.hwnd} value={win.hwnd}>
                  {win.title} ({win.exe_name})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={fetchTargets}
              disabled={isLoadingTargets}
              title="Refresh Target Windows"
              aria-label="Refresh Target Windows"
              className="p-2 btn-secondary shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingTargets ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={handleRestartOverlay}
              disabled={busyAction !== null}
              title="Restart Overlay Window"
              className="px-2.5 py-1.5 btn-secondary text-[12px] flex items-center gap-1.5 shrink-0"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${busyAction === "restart" ? "animate-spin" : ""}`} />
              <span>Restart</span>
            </button>
          </div>
        </div>
      </div>

      {/* ──────────────── 2. YOUTUBE LIVE SOURCE CARD (CHANNEL STREAMS & DIRECT URL) ──────────────── */}
      <div className="liquid-glass-card p-4 space-y-4">
        <div className="flex items-center justify-between border-b border-(--border-subtle) pb-3">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-rose-500" />
            <h3 className="text-sm font-semibold tracking-wide text-(--text-primary)">
              YOUTUBE LIVE SOURCE
            </h3>
          </div>

          {/* Mode Switcher: Channel Streams vs Direct URL */}
          <div className="flex items-center gap-1 p-0.5 bg-(--bg-card-inner) rounded-lg border border-(--border-subtle)">
            <button
              type="button"
              onClick={() => setSourceMode("channel")}
              className={`px-3 py-1 rounded text-xs font-mono font-medium transition-colors cursor-pointer ${
                sourceMode === "channel"
                  ? "bg-rose-500/20 text-rose-400 border border-rose-500/30 font-bold"
                  : "text-(--text-secondary) hover:text-(--text-primary)"
              }`}
            >
              Channel Streams
            </button>
            <button
              type="button"
              onClick={() => setSourceMode("url")}
              className={`px-3 py-1 rounded text-xs font-mono font-medium transition-colors cursor-pointer ${
                sourceMode === "url"
                  ? "bg-rose-500/20 text-rose-400 border border-rose-500/30 font-bold"
                  : "text-(--text-secondary) hover:text-(--text-primary)"
              }`}
            >
              Direct URL
            </button>
          </div>
        </div>

        {/* Channel Search & Stream Selection Flow */}
        {sourceMode === "channel" && (
          <div className="space-y-3">
            {/* Case A: No channel selected yet -> Search & Channel Picker */}
            {!selectedChannel && (
              <div className="space-y-3">
                {/* Search Bar */}
                <div className="flex gap-2 items-center">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={channelSearchQuery}
                      onChange={(e) => setChannelSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          handleSearchChannels();
                        }
                      }}
                      placeholder="Search channel name or handle..."
                      className="w-full bg-(--bg-card) border border-(--border-subtle) text-(--text-primary) font-mono text-xs pl-8 pr-3 py-2.5 rounded-xl outline-hidden focus:border-rose-500/50 shadow-inner"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSearchChannels()}
                    disabled={isSearchingChannels}
                    title="Search YouTube for channels"
                    className="px-4 py-2.5 bg-rose-500 hover:bg-rose-600 text-white font-mono text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm shrink-0"
                  >
                    {isSearchingChannels ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    <span>{isSearchingChannels ? "Searching..." : "Search"}</span>
                  </button>
                </div>

                {/* Error Banner */}
                {channelSearchError && (
                  <div className="p-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs font-mono flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{channelSearchError}</span>
                  </div>
                )}

                {/* Loading State */}
                {isSearchingChannels && (
                  <div className="p-4 rounded-xl bg-(--bg-card-inner) border border-(--border-subtle) text-center text-xs font-mono text-(--text-secondary) flex items-center justify-center gap-2">
                    <RefreshCw className="w-4 h-4 animate-spin text-rose-500" />
                    <span>Searching YouTube channels matching "{channelSearchQuery}"...</span>
                  </div>
                )}

                {/* Channels Results List */}
                {!isSearchingChannels && channelSearchResults.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-mono text-zinc-400 font-semibold px-1">
                      Channels Found ({channelSearchResults.length}) — Click your channel:
                    </div>
                    <div className="space-y-1.5 max-h-65 overflow-y-auto pr-1">
                      {channelSearchResults.map((ch) => (
                        <div
                          key={ch.channel_id}
                          onClick={() => handleSelectChannel(ch)}
                          className="p-2.5 rounded-xl border border-(--border-subtle) bg-(--bg-card-inner) hover:bg-(--surface-glass-hover) hover:border-rose-500/40 flex items-center justify-between gap-3 cursor-pointer transition-all group"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {ch.avatar_url ? (
                              <img
                                src={ch.avatar_url}
                                alt={ch.title}
                                className="w-9 h-9 rounded-full border border-white/10 shrink-0 object-cover"
                              />
                            ) : (
                              <div className="w-9 h-9 rounded-full bg-(--surface-glass-hover) border border-(--border-subtle) flex items-center justify-center shrink-0 text-(--text-secondary)">
                                <User className="w-4 h-4" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-(--text-primary) group-hover:text-rose-400 transition-colors truncate">
                                {ch.title}
                              </div>
                              <div className="text-[11px] font-mono text-(--text-secondary) flex items-center gap-2 truncate">
                                <span>{ch.handle || "YouTube Channel"}</span>
                                {ch.subscriber_count && (
                                  <>
                                    <span>•</span>
                                    <span className="text-zinc-400">{ch.subscriber_count}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectChannel(ch);
                            }}
                            className="px-3 py-1.5 bg-rose-500/15 hover:bg-rose-500 text-rose-400 hover:text-white border border-rose-500/30 text-xs font-mono font-bold rounded-lg flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                          >
                            <span>Select</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Empty State */}
                {!isSearchingChannels && channelSearchResults.length === 0 && !channelSearchError && (
                  <div className="p-4 rounded-xl bg-(--bg-card-inner) border border-(--border-subtle) text-center text-xs font-mono text-(--text-secondary) space-y-1">
                    <div>Search your YouTube channel name or handle above.</div>
                    <div className="text-[11px] text-zinc-500">
                      SCO will show matching channels so you can choose yours and view your live & scheduled streams.
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Case B: Channel Selected -> Display Channel Header & Active/Scheduled Streams */}
            {selectedChannel && (
              <div className="space-y-3">
                {/* Active Channel Header Pill */}
                <div className="p-2.5 rounded-xl bg-(--bg-card-inner) border border-emerald-500/40 flex items-center justify-between gap-3 shadow-md">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {selectedChannel.avatar_url ? (
                      <img
                        src={selectedChannel.avatar_url}
                        alt=""
                        className="w-8 h-8 rounded-full border border-emerald-400/50 object-cover shrink-0"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-(--surface-glass-hover) border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0">
                        <User className="w-4 h-4" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-(--text-primary) flex items-center gap-1.5 truncate">
                        <span>{selectedChannel.title}</span>
                        <span
                          className="text-[11px] font-medium px-1.5 py-0.5 rounded"
                          style={{
                            backgroundColor: "var(--status-ok-soft)",
                            color: "var(--status-ok-fg)",
                            border: "1px solid var(--accent-border)",
                          }}
                        >
                          Active
                        </span>
                      </div>
                      <div className="text-[11px] font-mono truncate" style={{ color: "var(--text-secondary)" }}>
                        {selectedChannel.handle} {selectedChannel.subscriber_count && `• ${selectedChannel.subscriber_count}`}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSelectChannel(selectedChannel)}
                      disabled={isLoadingStreams}
                      title="Refresh streams list"
                      className="p-1.5 rounded-lg bg-(--surface-glass) hover:bg-(--surface-glass-hover) text-(--text-primary) border border-(--border-subtle) transition-colors cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isLoadingStreams ? "animate-spin text-emerald-400" : ""}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedChannel(null);
                        setChannelStreams([]);
                        try {
                          localStorage.removeItem("apexpulse_active_channel");
                          localStorage.removeItem("apexpulse_active_stream_id");
                        } catch { /* ignore storage/IPC errors */ }
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-(--surface-glass) hover:bg-(--surface-glass-hover) text-xs font-mono text-(--text-primary) border border-(--border-subtle) transition-colors cursor-pointer flex items-center gap-1"
                    >
                      <ArrowLeft className="w-3 h-3" />
                      <span>Change</span>
                    </button>
                  </div>
                </div>

                {/* Error Banner */}
                {channelStreamsError && (
                  <div className="p-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs font-mono flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{channelStreamsError}</span>
                  </div>
                )}

                {/* Loading Streams */}
                {isLoadingStreams && (
                  <div className="p-4 rounded-xl bg-(--bg-card-inner) border border-(--border-subtle) text-center text-xs font-mono text-(--text-secondary) flex items-center justify-center gap-2">
                    <RefreshCw className="w-4 h-4 animate-spin text-rose-500" />
                    <span>Checking {selectedChannel.title} for active live & scheduled streams...</span>
                  </div>
                )}

                {/* Streams List */}
                {!isLoadingStreams && channelStreams.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-mono font-medium px-1 flex items-center justify-between" style={{ color: "var(--text-secondary)" }}>
                      <span>Streams ({channelStreams.length})</span>
                      <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>Pick a stream to connect</span>
                    </div>

                    <div className="space-y-1.5 max-h-65 overflow-y-auto pr-1">
                      {channelStreams.map((stream) => {
                        const isConnectedToThis =
                          isPolling &&
                          (streamUrlInput.includes(stream.video_id) || selectedVideoId === stream.video_id);
                        return (
                          <div
                            key={stream.video_id}
                            className={`p-2.5 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                              isConnectedToThis
                                ? "bg-emerald-500/12 border-emerald-500/40"
                                : stream.is_live
                                ? "bg-rose-500/10 border-rose-500/35 hover:border-rose-500/60"
                                : stream.is_upcoming
                                ? "bg-amber-500/10 border-amber-500/30 hover:border-amber-500/50"
                                : "bg-(--surface-elevated) border-(--border-hairline) hover:border-(--border-strong)"
                            }`}
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-2">
                                {stream.is_live ? (
                                  <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-rose-500 text-white flex items-center gap-1.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-white inline-block" />
                                    LIVE
                                  </span>
                                ) : stream.is_upcoming ? (
                                  <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-amber-500/15 text-amber-500 border border-amber-500/30 flex items-center gap-1">
                                    <Clock className="w-3 h-3" />
                                    Scheduled
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-medium bg-(--surface-card) text-(--text-secondary) border border-(--border-hairline) flex items-center gap-1">
                                    <Video className="w-3 h-3" />
                                    Broadcast
                                  </span>
                                )}
                                <span className="text-[11px] font-mono truncate tabular-nums" style={{ color: "var(--text-muted)" }}>
                                  {stream.video_id}
                                </span>
                              </div>
                              <div
                                className="text-xs font-semibold text-(--text-primary) truncate"
                                title={stream.title}
                              >
                                {stream.title || "Untitled Stream"}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {isConnectedToThis ? (
                                <div className="flex items-center gap-1.5">
                                  <span className="px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 flex items-center gap-1">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>Connected</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={handleStopPolling}
                                    className="px-2 py-1.5 bg-(--surface-glass) hover:bg-rose-500/20 border border-(--border-subtle) text-rose-500 text-xs font-mono font-bold rounded-lg transition-colors cursor-pointer"
                                    title="Disconnect from stream"
                                  >
                                    <Square className="w-3 h-3 fill-current" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleSelectStream(stream)}
                                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-sm ${
                                    stream.is_live
                                      ? "bg-rose-500 hover:bg-rose-600 text-white active:scale-95 shadow-rose-500/20"
                                      : stream.is_upcoming
                                      ? "bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40"
                                      : "bg-(--bg-card) hover:bg-zinc-800 border border-(--border-subtle) text-(--text-primary)"
                                  }`}
                                >
                                  <Play className="w-3 h-3 fill-current" />
                                  <span>{stream.is_live ? "Connect Live Chat" : stream.is_upcoming ? "Attach Chat" : "Select"}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* No Streams Empty State */}
                {!isLoadingStreams && channelStreams.length === 0 && !channelStreamsError && (
                  <div className="p-4 rounded-xl bg-(--bg-card-inner) border border-(--border-subtle) text-center text-xs font-mono text-(--text-secondary) space-y-1">
                    <div>No active live streams or upcoming broadcasts found on this channel.</div>
                    <div className="text-[11px] text-zinc-500">
                      When this channel goes live, click Refresh above to attach the live chat.
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Option A: Direct Stream URL Input */}
        {sourceMode === "url" && (
          <div className="space-y-3">
            <div className="flex gap-2 items-center">
              <input
                type="text"
                value={streamUrlInput}
                onChange={(e) => {
                  const nextUrl = e.target.value;
                  setStreamUrlInput(nextUrl);
                  streamUrlRef.current = nextUrl;
                  if (isPollingRef.current) {
                    pollGenerationRef.current += 1;
                    setPollStatus("CONNECTING");
                    setStatusMessage(`Switching to ${nextUrl.trim() || "the new stream"}...`);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    if (isPolling) handleStopPolling();
                    else handleStartPolling();
                  }
                }}
                placeholder="https://youtube.com/watch?v=... or /live/..."
                className="flex-1 bg-(--bg-card) border border-(--border-subtle) text-(--text-primary) font-mono text-xs px-3 py-2.5 rounded-xl outline-hidden focus:border-rose-500/50 shadow-inner"
              />

              {!isPolling ? (
                <button
                  type="button"
                  onClick={() => handleStartPolling()}
                  disabled={busyAction !== null}
                  title="Connect and poll YouTube live chat every 2.5s"
                  className="px-4 py-2.5 bg-rose-500 hover:bg-rose-600 text-white font-mono text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm shrink-0"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Connect</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStopPolling}
                  disabled={busyAction !== null}
                  title="Stop live chat polling"
                  className="px-4 py-2.5 bg-(--surface-glass) hover:bg-rose-500/20 border border-(--border-subtle) text-rose-500 font-mono text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm shrink-0"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Status Feedback Banner */}
        <div
          className={`p-2.5 rounded-xl border flex items-center gap-2.5 text-xs font-mono transition-colors ${
            pollStatus === "LIVE"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
              : pollStatus === "CONNECTING"
              ? "bg-amber-500/10 border-amber-500/30 text-amber-300"
              : pollStatus === "ERROR"
              ? "bg-rose-500/10 border-rose-500/30 text-rose-400"
              : "bg-(--bg-card-inner) border-(--border-subtle) text-(--text-secondary)"
          }`}
        >
          {pollStatus === "LIVE" && (
            <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
          )}
          {pollStatus === "CONNECTING" && (
            <Clock className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
          )}
          {pollStatus === "ERROR" && (
            <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
          )}
          {pollStatus === "IDLE" && (
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: "var(--text-muted)" }} />
          )}

          <div className="flex-1 truncate">
            <span className="font-semibold mr-2">[{pollStatus}]</span>
            <span>{statusMessage}</span>
          </div>

          {isPolling && (
            <span
              className="text-[11px] font-mono tabular-nums shrink-0 px-2 py-0.5 rounded"
              style={{
                backgroundColor: "var(--surface-card)",
                color: "var(--text-muted)",
                border: "1px solid var(--border-hairline)",
              }}
            >
              2.5s poll
            </span>
          )}
        </div>

        {/* Live Status and Test Message Trigger */}
        <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-(--border-subtle)">
          <div className="text-xs font-mono text-(--text-secondary)">
            <span>Live Chat Overlay Target: </span>
            <span className="text-(--text-primary) font-semibold">
              {config.targetHwnd === 0 ? "Full Desktop Screen" : `Window #${config.targetHwnd}`}
            </span>
          </div>

          <button
            type="button"
            onClick={handleSendTestMessage}
            disabled={busyAction !== null}
            className="px-3 py-1.5 bg-(--bg-card-inner) hover:bg-(--surface-glass-hover) border border-(--border-subtle) text-(--text-primary) font-mono text-xs rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            {testSentToast ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-400">Message Sent!</span>
              </>
            ) : (
              <>
                <Send className="w-3.5 h-3.5 text-rose-400" />
                <span>Send Test Message</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* ──────────────── 3. PRESETS MANAGER CARD ──────────────── */}
      <div className="liquid-glass-card p-4 space-y-4">
        <div className="flex items-center justify-between border-b border-(--border-subtle) pb-3">
          <h3 className="text-sm font-semibold tracking-wide text-(--text-primary)">
            PRESETS MANAGER
          </h3>
          <span className="text-xs font-mono text-(--text-secondary)">
            Saved to Local Storage
          </span>
        </div>

        {/* Default Preset & Save Current Section */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleApplyDefaultPreset}
              className="px-3.5 py-1.5 rounded-xl border border-(--border-subtle) bg-(--bg-card-inner) hover:bg-(--surface-glass-hover) text-(--text-primary) font-mono text-xs font-semibold cursor-pointer transition-colors"
            >
              Default Preset
            </button>
          </div>

          {/* Save Current as Custom Preset Input */}
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newPresetName}
              onChange={(e) => setNewPresetName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSaveCurrentAsPreset()}
              placeholder="Preset Name (e.g. Clean Apex)"
              className="w-48 bg-(--bg-card) border border-(--border-subtle) text-(--text-primary) font-mono text-xs px-3 py-1.5 rounded-xl outline-hidden focus:border-emerald-500/50"
            />
            <button
              type="button"
              onClick={handleSaveCurrentAsPreset}
              disabled={!newPresetName.trim()}
              title="Save current layout as a custom preset"
              className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-40 text-black font-mono text-xs font-bold rounded-xl flex items-center gap-1 cursor-pointer transition-colors shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save Preset</span>
            </button>
          </div>
        </div>

        {/* Custom Presets Grid / List */}
        {customPresets.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 pt-2">
            {customPresets.map((preset) => (
              <div
                key={preset.id}
                className="flex items-center justify-between p-2.5 rounded-xl border border-(--border-subtle) bg-(--bg-card-inner) group hover:border-emerald-500/40 transition-colors"
              >
                <div className="min-w-0 pr-2">
                  <div className="text-xs font-semibold font-mono text-(--text-primary) truncate">
                    {preset.name}
                  </div>
                  <div className="text-[11px] font-mono" style={{ color: "var(--text-muted)" }}>
                    Custom Layout
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleApplyCustomPreset(preset)}
                    className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-400 font-mono text-xs font-medium cursor-pointer transition-colors"
                  >
                    Apply
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteCustomPreset(preset.id)}
                    title="Delete Preset"
                    aria-label="Delete Preset"
                    className="p-1 rounded-lg text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-xs font-mono text-(--text-secondary) text-center py-4 bg-(--bg-card-inner) rounded-xl border border-dashed border-(--border-subtle)">
            No custom presets saved yet. Position your widgets in "Edit Overlay Layout" and save one above!
          </div>
        )}
      </div>
    </div>
  );
};
