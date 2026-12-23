import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, Loader2, RefreshCw, ShieldAlert, X } from "lucide-react";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";
import {
  getPushPermission,
  isBrowserPushSupported,
  registerPushToken,
  requestPushPermissionAndRegister,
  subscribeForegroundPush,
} from "./pushNotifications.js";

const TOAST_DURATION_MS = 8_000;

export default function PushNotificationsBridge({ fbUser, apiUrl, onNavigate }) {
  const [supported, setSupported] = useState(null);
  const [permission, setPermission] = useState(() => getPushPermission());
  const [enabling, setEnabling] = useState(false);
  const [gateError, setGateError] = useState("");
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);
  const permissionDenied = permission === "denied";
  const supportUnavailable = permission === "unsupported" || (supported === false && !permissionDenied);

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
    if (typeof navigator === "undefined" || !navigator.permissions?.query) return undefined;
    let cancelled = false;
    let status = null;
    const syncPermission = () => {
      if (!cancelled) setPermission(getPushPermission());
    };
    navigator.permissions.query({ name: "notifications" })
      .then((result) => {
        if (cancelled) return;
        status = result;
        status.onchange = syncPermission;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (status) status.onchange = null;
    };
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  const showToast = useCallback((payload) => {
    setToast(payload);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, TOAST_DURATION_MS);
  }, []);

  useEffect(() => {
    if (!fbUser || supported !== true) return undefined;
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
      .catch((error) => {
        logFrontendError("Foreground push listener failed", error);
      });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [fbUser, supported, showToast]);

  useEffect(() => {
    if (!fbUser || !apiUrl || supported !== true || permission !== "granted") return;
    registerPushToken(fbUser, apiUrl).catch((error) => {
      logFrontendError("Push token registration failed", error);
    });
  }, [fbUser, apiUrl, supported, permission]);

  const enableNotifications = async () => {
    if (enabling) return;
    setEnabling(true);
    setGateError("");
    try {
      if (supportUnavailable) {
        const isSupportedNow = await isBrowserPushSupported();
        setSupported(isSupportedNow);
        if (!isSupportedNow) {
          setGateError("Notifications are not supported on this browser. Open SMART-KORAFX in a supported browser and try again.");
        }
        return;
      }
      const result = await requestPushPermissionAndRegister(fbUser, apiUrl);
      const nextPermission = result.permission || getPushPermission();
      setSupported(true);
      setPermission(nextPermission);
      if (nextPermission === "denied") {
        setGateError("Notifications are still blocked. Allow them in your browser's site settings, then tap Check again.");
      } else if (nextPermission !== "granted") {
        setGateError("You must allow notifications in the browser prompt to continue.");
      }
    } catch (error) {
      logFrontendError("Notifications could not be enabled", error);
      setPermission(getPushPermission());
      const isSupportedNow = await isBrowserPushSupported().catch(() => false);
      setSupported(isSupportedNow);
      setGateError(getFriendlyErrorMessage(error, "Notifications could not be enabled on this device. Please try again."));
    } finally {
      setEnabling(false);
    }
  };

  const closeToast = () => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  };

  const openToastLink = () => {
    const targetUrl = toast?.url || "/";
    closeToast();
    if (typeof onNavigate === "function") {
      onNavigate(targetUrl);
    } else if (typeof window !== "undefined") {
      window.location.assign(targetUrl);
    }
  };

  const showGate = permission !== "granted";

  return (
    <>
      {showGate ? (
        <div className="notification-gate" role="dialog" aria-modal="true" aria-labelledby="notification-gate-title">
          <section className="notification-gate-card">
            <div className="notification-gate-brand">
              <img src="/logo.png" alt="" />
              <span>SMART-KORAFX</span>
            </div>
            <span className={`notification-gate-icon ${supportUnavailable ? "is-warning" : ""}`} aria-hidden="true">
              {supportUnavailable ? <ShieldAlert /> : <BellRing />}
            </span>

            {supported === null && permission !== "unsupported" ? (
              <>
                <p className="notification-gate-kicker">Required access</p>
                <h1 id="notification-gate-title">Checking notification access…</h1>
                <p className="notification-gate-copy">
                  SMART-KORAFX requires browser notifications so you receive important account, payment, and AI scan updates.
                </p>
                <div className="notification-gate-loading" role="status">
                  <Loader2 className="icon spin" /> Checking this browser…
                </div>
              </>
            ) : supportUnavailable ? (
              <>
                <p className="notification-gate-kicker">Required</p>
                <h1 id="notification-gate-title">Notifications are required</h1>
                <p className="notification-gate-copy">
                  This browser does not support notifications. Open SMART-KORAFX in a supported browser such as Chrome, Edge, or Safari, then allow notifications to continue.
                </p>
                {gateError ? <div className="notification-gate-error" role="alert">{gateError}</div> : null}
                <button
                  type="button"
                  className="button button-primary button-full notification-gate-button"
                  onClick={enableNotifications}
                  disabled={enabling}
                >
                  {enabling ? <Loader2 className="icon spin" /> : <RefreshCw className="icon" />}
                  {enabling ? "Checking…" : "Check again"}
                </button>
              </>
            ) : permissionDenied ? (
              <>
                <p className="notification-gate-kicker">Action required</p>
                <h1 id="notification-gate-title">Notifications are blocked</h1>
                <p className="notification-gate-copy">
                  Every visitor must enable notifications. Open your browser&apos;s site settings for this website, allow notifications, then tap Check again.
                </p>
                {gateError ? <div className="notification-gate-error" role="alert">{gateError}</div> : null}
                <button
                  type="button"
                  className="button button-primary button-full notification-gate-button"
                  onClick={enableNotifications}
                  disabled={enabling}
                >
                  {enabling ? <Loader2 className="icon spin" /> : <RefreshCw className="icon" />}
                  {enabling ? "Checking…" : "Check again"}
                </button>
              </>
            ) : (
              <>
                <p className="notification-gate-kicker">Required to continue</p>
                <h1 id="notification-gate-title">Turn on notifications to continue</h1>
                <p className="notification-gate-copy">
                  SMART-KORAFX requires browser notifications so you receive important account, payment, and AI scan updates on this device—even when the app is closed.
                </p>
                {gateError ? <div className="notification-gate-error" role="alert">{gateError}</div> : null}
                <button
                  type="button"
                  className="button button-primary button-full notification-gate-button"
                  onClick={enableNotifications}
                  disabled={enabling}
                  autoFocus
                >
                  {enabling ? <Loader2 className="icon spin" /> : <BellRing className="icon" />}
                  {enabling ? "Waiting for permission…" : "Allow notifications"}
                </button>
                <p className="notification-gate-hint">
                  You must allow notifications to access SMART-KORAFX.
                </p>
              </>
            )}
          </section>
        </div>
      ) : null}

      {toast ? (
        <div className="push-alert-toast" role="status" aria-live="polite">
          <button type="button" className="push-alert-toast-body" onClick={openToastLink}>
            <span className="push-alert-toast-icon" aria-hidden="true"><BellRing /></span>
            <span className="push-alert-toast-copy">
              <strong>{toast.title}</strong>
              {toast.body ? <p>{toast.body}</p> : null}
            </span>
          </button>
          <button
            type="button"
            className="push-alert-toast-close"
            onClick={closeToast}
            aria-label="Dismiss notification"
          >
            <X />
          </button>
        </div>
      ) : null}
    </>
  );
}
