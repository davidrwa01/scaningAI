import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const popupAuthHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiUrl = env.VITE_API_URL;
  if (mode === "production") {
    if (!apiUrl) {
      throw new Error("VITE_API_URL is required for production builds.");
    }

    let apiHost;
    try {
      apiHost = new URL(apiUrl).hostname;
    } catch {
      throw new Error("VITE_API_URL must be an absolute URL.");
    }
    if (["localhost", "127.0.0.1", "::1"].includes(apiHost)) {
      throw new Error("VITE_API_URL must point to the deployed backend in production.");
    }
  }

  return {
    plugins: [react(), tailwindcss()],
    server: { headers: popupAuthHeaders },
    preview: { headers: popupAuthHeaders },
  };
});