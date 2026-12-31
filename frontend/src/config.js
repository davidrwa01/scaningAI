export const TELEGRAM_CHANNEL_URL = import.meta.env.VITE_TELEGRAM_CHANNEL_URL || "https://t.me/smartkoraAi";
export const API_URL = (
  __VERCEL_API_PROXY__
    ? ""
    : import.meta.env.VITE_API_URL ||
      (import.meta.env.DEV ? "http://localhost:5000" : "")
).replace(/\/+$/, "");
