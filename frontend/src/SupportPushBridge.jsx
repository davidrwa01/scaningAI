import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, Loader2, X } from "lucide-react";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";
import {
  getPushPermission,
  isBrowserPushSupported,
  isPushConfigured,
  registerPushToken,
  requestPushPermissionAndRegister,
  subscribeForegroundPush,
} from "./pushNotifications.js";

const TOAST_DURATION_MS = 8_000;

export function useSupportPushOptIn(fbUser, apiUrl) {
  const configured = isPushConfigured();
  const [supported, setSupported] = useState(false);
  const [permission, setPermission] = useState(() => getPushPermission());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    isBrowserPushSupported()
      .then((isSupported) => {
        if (!cancelled) setSupported(isSupported);
      })
      .catch(() => {
        if (!cancelled) setSupported(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const syncPermission = () => setPermission(getPushPermission());
    window.addEventListener("focus", syncPermission);
    document.addEventListener("visibilitychange", syncPermission);
    return () => {
      window.removeEventListener("focus", syncPermission);
      document.removeEventListener("visibilitychange", syncPermission);
    };
  }, []);

  useEffect(() => {
    if (!fbUser || !apiUrl || !configured || !supported || permission !== "granted") return;
    registerPushToken(fbUser, apiUrl).catch((requestError) => {
      logFrontendError("Support push token registration failed", requestError);
    });
  }, [fbUser, apiUrl, configured, supported, permission]);

  const enable = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await requestPushPermissionAndRegister(fbUser, apiUrl);
      const nextPermission = result.permission || getPushPermission();
      setPermission(nextPermission);
      if (nextPermission === "denied") {
        setError("Notifications are blocked. Allow them in your browser's site settings, then try again.");
      } else if (nextPermission !== "granted") {
        setError("Allow notifications in the browser prompt to receive phone alerts.");
      }
    } catch (requestError) {
      logFrontendError("Support push enable failed", requestError);
      setPermission(getPushPermission());
      const isSupportedNow = await isBrowserPushSupported().catch(() => false);
      setSupported(isSupportedNow);
      setError(getFriendlyErrorMessage(requestError, "Phone notifications could not be enabled. Please try again."));
    } finally {
      setBusy(false);
    }
  }, [fbUser, apiUrl, busy]);

  const permissionDenied = permission === "denied";
  return {
    configured,
    supported,
    permission,
    permissionDenied,
    busy,
    error,
    shouldShow: configured && supported && permission !== "granted",
    enable,
  };
}

export default function SupportPushBridge({ fbUser, apiUrl, onOpenSupport }) {
  useSupportPushOptIn(fbUser, apiUrl);
  const configured = isPushConfigured();
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const closeToast = useCallback(() => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((payload) => {
    setToast(payload);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, TOAST_DURATION_MS);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  useEffect(() => {
    if (!fbUser || !configured) return undefined;
    let cancelled = false;
    let unsubscribe = () => {};
    subscribeForegroundPush((payload) => {
      if (!cancelled) showToast(payload);
    })
      .then((cleanup) => {
        if (cancelled) {
          if (typeof cleanup === "function") cleanup();
          return;
        }
        if (typeof cleanup === "function") unsubscribe = cleanup;
      })
      .catch((requestError) => {
        logFrontendError("Foreground push listener failed", requestError);
      });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [fbUser, configured, showToast]);

  if (!toast) return null;

  const openToast = () => {
    const payload = toast;
    closeToast();
    if (typeof onOpenSupport === "function") {
      onOpenSupport(payload);
      return;
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("smart-korafx:open-support", { detail: payload }));
    }
  };

  return (
    <div className="support-push-toast" role="status" aria-live="polite">
      <button type="button" className="support-push-toast-body" onClick={openToast}>
        <span className="support-push-toast-icon" aria-hidden="true">
          <BellRing />
        </span>
        <span className="support-push-toast-copy">
          <strong>{toast.title}</strong>
          {toast.body ? <span>{toast.body}</span> : null}
        </span>
      </button>
      <button
        type="button"
        className="support-push-toast-close"
        onClick={closeToast}
        aria-label="Dismiss notification"
      >
        <X />
      </button>
    </div>
  );
}
