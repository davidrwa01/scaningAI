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

    let apiUrlConfig;
    try {
      apiUrlConfig = new URL(apiUrl);
    } catch {
      throw new Error("VITE_API_URL must be an absolute URL.");
    }
    if (apiUrlConfig.protocol !== "https:") {
      throw new Error("VITE_API_URL must use HTTPS for production.");
    }
    if (["localhost", "127.0.0.1", "::1"].includes(apiUrlConfig.hostname)) {
      throw new Error("VITE_API_URL must point to the deployed API origin or proxy in production.");
    }

    const requiredFirebaseEnv = [
      "VITE_FIREBASE_API_KEY",
      "VITE_FIREBASE_AUTH_DOMAIN",
      "VITE_FIREBASE_PROJECT_ID",
      "VITE_FIREBASE_MESSAGING_SENDER_ID",
      "VITE_FIREBASE_APP_ID",
    ];
    const missingFirebaseEnv = requiredFirebaseEnv.filter((key) => !env[key]?.trim());
    if (missingFirebaseEnv.length) {
      throw new Error(`Missing Firebase web configuration: ${missingFirebaseEnv.join(", ")}.`);
    }
  }

  return {
    plugins: [react(), tailwindcss()],
    define: {
      __VERCEL_API_PROXY__: JSON.stringify(process.env.VERCEL === "1"),
    },
    server: { headers: popupAuthHeaders },
    preview: { headers: popupAuthHeaders },
  };
});