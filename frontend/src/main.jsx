import React from "react";
import ReactDOM from "react-dom/client";
import { Analytics } from "@vercel/analytics/react";
import "@fontsource-variable/inter";
import App from "./App.jsx";
import { SiteSettingsProvider } from "./SiteSettingsProvider.jsx";
import { ThemeProvider } from "./ThemeProvider.jsx";
import { API_URL } from "./config.js";
import "./index.css";

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ThemeProvider>
      <SiteSettingsProvider apiUrl={API_URL}>
        <App />
      </SiteSettingsProvider>
    </ThemeProvider>
    <Analytics />
  </React.StrictMode>
);