import { getMessaging, getToken, isSupported, onMessage } from "firebase/messaging";
import { app } from "./firebase";
import { authenticatedJson } from "./apiClient.js";

const VAPID_KEY = String(import.meta.env.VITE_FIREBASE_VAPID_KEY || "").trim();
const SERVICE_WORKER_PATH = "/firebase-messaging-sw.js";

let messagingInstance = null;
let lastRegistered = { uid: "", token: "" };

export function isPushConfigured() {
  return Boolean(VAPID_KEY);
}

export function getPushPermission() {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

export async function isBrowserPushSupported() {
  if (
    typeof window === "undefined" ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    return false;
  }
  try {
    return await isSupported();
  } catch {
    return false;
  }
}

function getMessagingInstance() {
  if (messagingInstance) return messagingInstance;
  try {
    messagingInstance = getMessaging(app);
  } catch {
    messagingInstance = null;
  }
  return messagingInstance;
}

function buildServiceWorkerUrl() {
  const params = new URLSearchParams();
  const config = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
  };
  for (const [key, value] of Object.entries(config)) {
    if (typeof value === "string" && value.trim()) params.set(key, value.trim());
  }
  const query = params.toString();
  return query ? `${SERVICE_WORKER_PATH}?${query}` : SERVICE_WORKER_PATH;
}

async function getPushServiceWorkerRegistration() {
  if (!("serviceWorker" in navigator)) return null;
  try {
    await navigator.serviceWorker.register(buildServiceWorkerUrl(), { scope: "/" });
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

export async function registerPushToken(fbUser, apiUrl, { force = false } = {}) {
  if (!fbUser || !apiUrl || !VAPID_KEY) return null;
  if (!(await isBrowserPushSupported())) return null;
  if (getPushPermission() !== "granted") return null;

  const messaging = getMessagingInstance();
  if (!messaging) return null;
  const serviceWorkerRegistration = await getPushServiceWorkerRegistration();
  if (!serviceWorkerRegistration) return null;

  const token = await getToken(messaging, {
    vapidKey: VAPID_KEY,
    serviceWorkerRegistration,
  });
  if (!token) return null;

  if (!force && lastRegistered.uid === fbUser.uid && lastRegistered.token === token) {
    return token;
  }

  await authenticatedJson(fbUser, `${apiUrl}/api/me/push-token`, {
    method: "POST",
    body: JSON.stringify({ token }),
  });
  lastRegistered = { uid: fbUser.uid, token };
  return token;
}

export async function requestPushPermission() {
  let permission = getPushPermission();
  if (permission === "unsupported") {
    throw new Error("Notifications are not supported on this browser.");
  }
  if (permission === "denied") return "denied";
  if (permission !== "granted") permission = await Notification.requestPermission();
  if (!(await isBrowserPushSupported())) {
    throw new Error("Notifications are not supported on this browser.");
  }
  return permission;
}

export async function requestPushPermissionAndRegister(fbUser, apiUrl) {
  const permission = await requestPushPermission();
  if (permission !== "granted") return { permission, token: null };

  let token = null;
  if (fbUser && apiUrl && VAPID_KEY) {
    token = await registerPushToken(fbUser, apiUrl, { force: true });
  }
  return { permission, token };
}

export async function subscribeForegroundPush(handler) {
  if (!VAPID_KEY) return () => {};
  if (!(await isBrowserPushSupported())) return () => {};
  const messaging = getMessagingInstance();
  if (!messaging) return () => {};

  try {
    return onMessage(messaging, (payload) => {
      const notification = payload?.notification || {};
      const data = payload?.data || {};
      handler({
        title: notification.title || data.title || "SMART-KORAFX",
        body: notification.body || data.message || data.body || "",
        url: data.url || payload?.fcmOptions?.link || "/",
      });
    });
  } catch {
    return () => {};
  }
}
