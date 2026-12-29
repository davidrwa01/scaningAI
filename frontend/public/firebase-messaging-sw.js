const FIREBASE_SDK_VERSION = "11.10.0";
const APP_ICON = "/logo.png";

function resolveNotificationUrl(rawUrl) {
  try {
    return new URL(rawUrl || "/", self.location.origin).href;
  } catch {
    return new URL("/", self.location.origin).href;
  }
}

function getClickUrl(notification) {
  const data = notification?.data || {};
  const fcmMessage = data.FCM_MSG || {};
  const fcmData = fcmMessage.data || {};
  return (
    data.url ||
    fcmData.url ||
    fcmMessage.fcmOptions?.link ||
    fcmMessage.notification?.click_action ||
    "/"
  );
}

self.addEventListener("notificationclick", (event) => {
  event.stopImmediatePropagation();
  const notification = event.notification;
  if (notification) notification.close();

  const targetUrl = resolveNotificationUrl(getClickUrl(notification));
  event.waitUntil((async () => {
    let windowClients = [];
    try {
      windowClients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    } catch {
      windowClients = [];
    }

    const target = new URL(targetUrl);
    const existing = windowClients.find((client) => {
      try {
        return new URL(client.url).origin === target.origin;
      } catch {
        return false;
      }
    });

    if (existing) {
      try {
        if ("navigate" in existing && existing.url !== target.href) {
          const navigated = await existing.navigate(target.href);
          if (navigated) return navigated.focus();
        }
      } catch {
      }
      try {
        return existing.focus();
      } catch {
      }
    }

    if (self.clients.openWindow) return self.clients.openWindow(target.href);
    return undefined;
  })());
});

importScripts(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app-compat.js`);
importScripts(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-messaging-compat.js`);

const swParams = new URL(self.location.href).searchParams;
const firebaseConfig = {
  apiKey: swParams.get("apiKey") || "",
  authDomain: swParams.get("authDomain") || "",
  projectId: swParams.get("projectId") || "",
  messagingSenderId: swParams.get("messagingSenderId") || "",
  appId: swParams.get("appId") || "",
};

if (
  firebaseConfig.apiKey &&
  firebaseConfig.projectId &&
  firebaseConfig.messagingSenderId &&
  firebaseConfig.appId
) {
  try {
    firebase.initializeApp(firebaseConfig);
    const messaging = firebase.messaging();
    messaging.onBackgroundMessage((payload) => {
      if (payload?.notification?.title || payload?.notification?.body) return;
      const data = payload?.data || {};
      const title = data.title || "SMART-KORAFX";
      const body = data.body || data.message || "You have a new support message.";
      self.registration.showNotification(title, {
        body,
        icon: APP_ICON,
        badge: APP_ICON,
        tag: data.tag || "smart-korafx-support",
        data: {
          url: data.url || "/",
          type: data.type || "support_message",
          conversationId: data.conversationId || "",
        },
      });
    });
  } catch (error) {
    console.warn("Firebase Messaging service worker initialization skipped:", error);
  }
}
