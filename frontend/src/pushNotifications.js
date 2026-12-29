import { getMessaging, getToken, isSupported, onMessage } from "firebase/messaging";
import { app } from "./firebase";
import { authenticatedJson } from "./apiClient.js";

const VAPID_KEY = String(import.meta.env.VITE_FIREBASE_VAPID_KEY || "").trim();
const SERVICE_WORKER_PATH = "/firebase-messaging-sw.js";
const SERVICE_WORKER_SCOPE = "/firebase-cloud-messaging-push-scope";
const SERVICE_WORKER_ACTIVATION_TIMEOUT_MS = 10_000;
const PUSH_SUBSCRIPTIONS_PATH = "/api/push/subscriptions";

let messagingInstance = null;
let lastRegistered = { uid: "", token: "" };
const inFlightRegistrations = new Map();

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

export function getPushDeviceLabel() {
  if (typeof navigator === "undefined") return "Web browser";
  const userAgent = String(navigator.userAgent || "");
  let platform = "";
  if (/iPhone|iPad|iPod/i.test(userAgent)) platform = "iOS";
  else if (/Android/i.test(userAgent)) platform = "Android";
  else {
    const rawPlatform = String(navigator.userAgentData?.platform || navigator.platform || "");
    if (/Mac/i.test(rawPlatform)) platform = "Mac";
    else if (/Win/i.test(rawPlatform)) platform = "Windows";
    else if (/Linux/i.test(rawPlatform)) platform = "Linux";
  }
  let browser = "";
  if (/Edg\//.test(userAgent)) browser = "Edge";
  else if (/Chrome\//.test(userAgent) && !/Chromium\//.test(userAgent)) browser = "Chrome";
  else if (/Firefox\//.test(userAgent)) browser = "Firefox";
  else if (/Safari\//.test(userAgent)) browser = "Safari";
  return [platform, browser].filter(Boolean).join(" ") || "Web browser";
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

function waitForServiceWorkerActivation(registration) {
  if (registration.active) return Promise.resolve(true);
  const worker = registration.installing || registration.waiting;
  if (!worker) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (active) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.removeEventListener("statechange", handleStateChange);
      resolve(active);
    };
    const handleStateChange = () => {
      if (worker.state === "activated") finish(true);
      else if (worker.state === "redundant") finish(false);
    };
    const timer = setTimeout(
      () => finish(Boolean(registration.active)),
      SERVICE_WORKER_ACTIVATION_TIMEOUT_MS
    );
    worker.addEventListener("statechange", handleStateChange);
    handleStateChange();
  });
}

async function getPushServiceWorkerRegistration() {
  if (!("serviceWorker" in navigator)) return null;
  try {
    const registration = await navigator.serviceWorker.register(buildServiceWorkerUrl(), {
      scope: SERVICE_WORKER_SCOPE,
    });
    const active = await waitForServiceWorkerActivation(registration);
    return active ? registration : null;
  } catch {
    return null;
  }
}

async function performRegisterPushToken(fbUser, apiUrl, force) {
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

  await authenticatedJson(fbUser, `${apiUrl}${PUSH_SUBSCRIPTIONS_PATH}`, {
    method: "POST",
    body: JSON.stringify({ token, deviceLabel: getPushDeviceLabel() }),
    force: true,
  });
  lastRegistered = { uid: fbUser.uid, token };
  return token;
}

export function registerPushToken(fbUser, apiUrl, { force = false } = {}) {
  if (!fbUser || !apiUrl || !VAPID_KEY) return Promise.resolve(null);
  const key = `${fbUser.uid}:${apiUrl}`;
  const existing = inFlightRegistrations.get(key);
  if (existing) return existing;
  const promise = performRegisterPushToken(fbUser, apiUrl, force)
    .finally(() => {
      if (inFlightRegistrations.get(key) === promise) inFlightRegistrations.delete(key);
    });
  inFlightRegistrations.set(key, promise);
  return promise;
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
  const token = await registerPushToken(fbUser, apiUrl, { force: true });
  return { permission, token };
}

export async function subscribeForegroundPush(handler) {
  if (typeof handler !== "function" || !VAPID_KEY) return () => {};
  if (!(await isBrowserPushSupported())) return () => {};
  const messaging = getMessagingInstance();
  if (!messaging) return () => {};

  try {
    return onMessage(messaging, (payload) => {
      const notification = payload?.notification || {};
      const data = payload?.data || {};
      handler({
        title: notification.title || data.title || "SMART-KORAFX",
        body: notification.body || data.body || "",
        url: data.url || "/",
        type: data.type || "",
        conversationId: data.conversationId || "",
      });
    });
  } catch {
    return () => {};
  }
}
