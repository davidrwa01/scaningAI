import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import { logFrontendError } from "./errorHandling.js";

const ThemeContext = createContext(null);
const STORAGE_KEY = "smart-korafx-theme";

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(
    () => document.documentElement.dataset.theme || "light"
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
      "content",
      theme === "dark" ? "#000000" : "#F8FAFC"
    );
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch (error) {
      logFrontendError("Could not save theme preference", error);
    }

    if (Capacitor.isNativePlatform()) {
      const updates = [
        StatusBar.setStyle({ style: theme === "dark" ? Style.Light : Style.Dark }),
      ];
      if (Capacitor.getPlatform() === "android") {
        updates.push(StatusBar.setBackgroundColor({ color: theme === "dark" ? "#000000" : "#F8FAFC" }));
      }
      Promise.all(updates).catch((error) =>
        logFrontendError("Could not update native status bar", error)
      );
    }
  }, [theme]);

  const value = useMemo(
    () => ({
      theme,
      toggleTheme: () => setTheme((current) => (current === "dark" ? "light" : "dark")),
    }),
    [theme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used within a ThemeProvider.");
  return context;
}
