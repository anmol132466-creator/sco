import React, { useState } from "react";
import {
  ServicesConfig,
  getServicesConfig,
  saveServicesConfig,
  resetServicesConfig,
} from "../config/services";
import { WindowMaterial } from "../lib/tauri";
import { X, Sliders, CheckCircle2, RotateCcw, Save, Layers, Tv } from "lucide-react";

interface ApiConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfigUpdated?: (config: ServicesConfig) => void;
  material?: WindowMaterial;
  onSelectMaterial?: (material: WindowMaterial) => void;
}

const MATERIAL_OPTIONS: { id: WindowMaterial; label: string; desc: string }[] = [
  { id: "acrylic", label: "Frosted", desc: "Acrylic blur" },
  { id: "mica", label: "Mica", desc: "Win 11 tint" },
  { id: "solid", label: "Solid", desc: "Opaque" },
];

export const ApiConfigModal: React.FC<ApiConfigModalProps> = ({
  isOpen,
  onClose,
  onConfigUpdated,
  material = "acrylic",
  onSelectMaterial,
}) => {
  const [config, setConfig] = useState<ServicesConfig>(getServicesConfig());
  const [saveToast, setSaveToast] = useState(false);

  if (!isOpen) return null;

  const handleSave = () => {
    saveServicesConfig(config);
    onConfigUpdated?.(config);
    setSaveToast(true);
    setTimeout(() => {
      setSaveToast(false);
      onClose();
    }, 450);
  };

  const handleReset = () => {
    const def = resetServicesConfig();
    setConfig(def);
    onConfigUpdated?.(def);
    onSelectMaterial?.("acrylic");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-md app-panel rounded-2xl flex flex-col max-h-[85vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-5 py-4 flex-shrink-0"
          style={{ borderBottom: "1px solid var(--border-hairline)" }}
        >
          <div className="flex items-center gap-3">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center"
              style={{
                backgroundColor: "var(--surface-elevated)",
                border: "1px solid var(--border-hairline)",
                color: "var(--accent-fg)",
              }}
            >
              <Sliders className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
                Settings
              </h2>
              <p className="text-[12px]" style={{ color: "var(--text-secondary)" }}>
                Local appearance &amp; overlay defaults
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1.5 rounded-lg cursor-pointer desktop-transition hover:bg-[var(--surface-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {onSelectMaterial && (
            <section className="app-elevated p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="section-label flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" style={{ color: "var(--accent-fg)" }} />
                  Window Material
                </label>
                <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                  Live DWM effect
                </span>
              </div>
              <div
                className="grid grid-cols-3 gap-1.5 p-1 rounded-lg"
                style={{
                  backgroundColor: "var(--surface-card)",
                  border: "1px solid var(--border-hairline)",
                }}
                role="radiogroup"
                aria-label="Window Material"
              >
                {MATERIAL_OPTIONS.map((opt) => {
                  const active = material === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => onSelectMaterial(opt.id)}
                      className="py-1.5 px-2.5 rounded-md text-center cursor-pointer desktop-transition"
                      style={{
                        backgroundColor: active ? "var(--surface-elevated)" : "transparent",
                        border: `1px solid ${active ? "var(--accent-border)" : "transparent"}`,
                        color: active ? "var(--text-primary)" : "var(--text-secondary)",
                      }}
                    >
                      <div className="text-[12px] font-semibold">{opt.label}</div>
                      <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                        {opt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="app-elevated p-4 space-y-2.5">
            <label className="section-label flex items-center gap-1.5">
              <Tv className="w-3.5 h-3.5" style={{ color: "var(--accent-fg)" }} />
              Default YouTube Channel
            </label>
            <p className="text-[12px]" style={{ color: "var(--text-secondary)" }}>
              Used as the initial handle in Stream HUD. Stored locally on this device.
            </p>
            <input
              type="text"
              value={config.defaultYouTubeChannel}
              onChange={(e) => setConfig({ ...config, defaultYouTubeChannel: e.target.value })}
              placeholder="@your_channel"
              className="w-full app-input px-3 py-2 font-mono text-[12px]"
            />
          </section>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between px-5 py-3.5 flex-shrink-0"
          style={{ borderTop: "1px solid var(--border-hairline)" }}
        >
          <button
            type="button"
            onClick={handleReset}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium cursor-pointer desktop-transition hover:bg-[var(--surface-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="px-4 py-1.5 btn-secondary text-[12px]">
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="flex items-center gap-1.5 px-4 py-1.5 btn-primary text-[12px]"
            >
              {saveToast ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Saved</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>Save</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
