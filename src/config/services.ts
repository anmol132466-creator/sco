/**
 * ApexPulse Local Preferences Configuration
 * -------------------------------------------------------------
 * Purely local client preferences persisted in localStorage.
 * No backend server, OAuth, or external API keys required.
 */

export interface ServicesConfig {
  /**
   * Default YouTube channel handle or stream URL used by the Stream HUD tab.
   */
  defaultYouTubeChannel: string;
}

export const DEFAULT_SERVICES_CONFIG: ServicesConfig = {
  defaultYouTubeChannel: "",
};

const STORAGE_KEY = "apexpulse_local_prefs_v1";

export function getServicesConfig(): ServicesConfig {
  if (typeof window === "undefined") {
    return DEFAULT_SERVICES_CONFIG;
  }

  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<ServicesConfig>;
      return {
        defaultYouTubeChannel:
          typeof parsed.defaultYouTubeChannel === "string" && parsed.defaultYouTubeChannel.trim()
            ? parsed.defaultYouTubeChannel.trim()
            : DEFAULT_SERVICES_CONFIG.defaultYouTubeChannel,
      };
    }
  } catch {
    // Fallback to defaults if storage is corrupted
  }

  return DEFAULT_SERVICES_CONFIG;
}

export function saveServicesConfig(config: ServicesConfig): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ defaultYouTubeChannel: config.defaultYouTubeChannel.trim() })
    );
  } catch {
    // Ignore storage errors
  }
}

export function resetServicesConfig(): ServicesConfig {
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  return DEFAULT_SERVICES_CONFIG;
}
