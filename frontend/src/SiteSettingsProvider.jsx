import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { getJson } from "./apiClient.js";
import { logFrontendError } from "./errorHandling.js";
import {
  DEFAULT_SITE_SETTINGS,
  SITE_SETTINGS_CHANNEL,
  SITE_SETTINGS_EVENT,
  SITE_SETTINGS_STORAGE_KEY,
  mergeSiteSettings,
} from "./siteSettings.js";

const SiteSettingsContext = createContext({
  settings: DEFAULT_SITE_SETTINGS,
  refresh: () => {},
});

function readStoredSettings() {
  if (typeof window === "undefined") return mergeSiteSettings(DEFAULT_SITE_SETTINGS);
  try {
    const stored = window.localStorage.getItem(SITE_SETTINGS_STORAGE_KEY);
    return stored ? mergeSiteSettings(JSON.parse(stored)) : mergeSiteSettings(DEFAULT_SITE_SETTINGS);
  } catch {
    return mergeSiteSettings(DEFAULT_SITE_SETTINGS);
  }
}

export function SiteSettingsProvider({ apiUrl, children }) {
  const [settings, setSettings] = useState(readStoredSettings);
  const lastAttemptAtRef = useRef(0);
  const loggedFailureRef = useRef(false);

  const applySettings = useCallback((next) => {
    const merged = mergeSiteSettings(next);
    setSettings(merged);
    try {
      window.localStorage.setItem(SITE_SETTINGS_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // Local storage is an optional cache for faster first paint.
    }
    return merged;
  }, []);

  const loadSettings = useCallback(async () => {
    lastAttemptAtRef.current = Date.now();
    try {
      const data = await getJson(`${apiUrl}/api/site-settings`, {
        cacheTtlMs: 30_000,
        timeoutMs: 12_000,
      });
      loggedFailureRef.current = false;
      applySettings(data?.settings);
    } catch (error) {
      if (!loggedFailureRef.current) {
        loggedFailureRef.current = true;
        logFrontendError("Could not load site settings", error);
      }
    }
  }, [apiUrl, applySettings]);

  useEffect(() => {
    void loadSettings();

    const handleSettingsEvent = (event) => {
      if (event?.detail) applySettings(event.detail);
    };
    window.addEventListener(SITE_SETTINGS_EVENT, handleSettingsEvent);

    let channel;
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(SITE_SETTINGS_CHANNEL);
      channel.addEventListener("message", (event) => applySettings(event.data));
    }

    const refreshIfStale = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastAttemptAtRef.current >= 60_000) void loadSettings();
    };
    const interval = window.setInterval(refreshIfStale, 60_000);
    document.addEventListener("visibilitychange", refreshIfStale);
    window.addEventListener("focus", refreshIfStale);

    return () => {
      window.removeEventListener(SITE_SETTINGS_EVENT, handleSettingsEvent);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshIfStale);
      window.removeEventListener("focus", refreshIfStale);
      if (channel) channel.close();
    };
  }, [loadSettings, applySettings]);

  const value = useMemo(() => ({ settings, refresh: loadSettings }), [settings, loadSettings]);

  return (
    <SiteSettingsContext.Provider value={value}>
      {children}
    </SiteSettingsContext.Provider>
  );
}

export function useSiteSettings() {
  return useContext(SiteSettingsContext).settings;
}
