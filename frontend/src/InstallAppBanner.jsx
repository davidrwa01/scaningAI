import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Download, Loader2, Share, X } from "lucide-react";

const DISMISS_STORAGE_KEY = "smart-korafx-pwa-install-dismissed-at";
const DISMISS_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const SHOW_DELAY_MS = 2200;

function isStandaloneMode() {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(display-mode: standalone)").matches === true ||
    window.navigator.standalone === true;
}

function isIosSafari() {
  if (typeof window === "undefined") return false;
  const userAgent = window.navigator.userAgent || "";
  const isIOS = /iPad|iPhone|iPod/.test(userAgent) ||
    (window.navigator.platform === "MacIntel" && window.navigator.maxTouchPoints > 1);
  if (!isIOS) return false;
  return /Safari\//.test(userAgent) &&
    !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|GSA\//i.test(userAgent);
}

function wasDismissedRecently() {
  try {
    const dismissedAt = Number(window.localStorage.getItem(DISMISS_STORAGE_KEY));
    if (!Number.isFinite(dismissedAt) || dismissedAt <= 0) return false;
    const elapsed = Date.now() - dismissedAt;
    return elapsed >= 0 && elapsed < DISMISS_DURATION_MS;
  } catch {
    return false;
  }
}

let pendingInstallPrompt = null;
const installPromptSubscribers = new Set();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    if (isStandaloneMode() || wasDismissedRecently()) return;
    pendingInstallPrompt = event;
    installPromptSubscribers.forEach((listener) => listener(event));
  });
}

export default function InstallAppBanner({ raised = false }) {
  const [installed, setInstalled] = useState(isStandaloneMode);
  const [dismissed, setDismissed] = useState(wasDismissedRecently);
  const [iosSafari] = useState(isIosSafari);
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [readyToShow, setReadyToShow] = useState(false);
  const [iosStepsOpen, setIosStepsOpen] = useState(false);
  const [installing, setInstalling] = useState(false);

  const hasNativePrompt = Boolean(deferredPrompt);
  const canShow = !installed && !dismissed && (hasNativePrompt || iosSafari);
  const visible = canShow && readyToShow;

  useEffect(() => {
    const mediaQuery = window.matchMedia?.("(display-mode: standalone)");
    const handleDisplayModeChange = () => {
      if (isStandaloneMode()) setInstalled(true);
    };
    const handleBeforeInstallPrompt = (event) => {
      setDeferredPrompt(event);
    };
    const handleAppInstalled = () => {
      pendingInstallPrompt = null;
      setInstalled(true);
      setDeferredPrompt(null);
      setIosStepsOpen(false);
    };

    installPromptSubscribers.add(handleBeforeInstallPrompt);
    if (pendingInstallPrompt && !isStandaloneMode() && !wasDismissedRecently()) {
      handleBeforeInstallPrompt(pendingInstallPrompt);
    } else if (pendingInstallPrompt) {
      pendingInstallPrompt = null;
    }

    mediaQuery?.addEventListener?.("change", handleDisplayModeChange);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      installPromptSubscribers.delete(handleBeforeInstallPrompt);
      mediaQuery?.removeEventListener?.("change", handleDisplayModeChange);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  useEffect(() => {
    if (!canShow || readyToShow) return undefined;
    const timer = window.setTimeout(() => setReadyToShow(true), SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [canShow, readyToShow]);

  const dismiss = () => {
    pendingInstallPrompt = null;
    setDismissed(true);
    setDeferredPrompt(null);
    setIosStepsOpen(false);
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {
    }
  };

  const installApp = async () => {
    if (!deferredPrompt || installing) return;
    const promptEvent = deferredPrompt;
    pendingInstallPrompt = null;
    setInstalling(true);
    try {
      promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice?.outcome === "accepted") {
        setInstalled(true);
        setDeferredPrompt(null);
      } else {
        dismiss();
      }
    } catch {
      setDeferredPrompt(null);
    } finally {
      setInstalling(false);
    }
  };

  if (!visible) return null;

  return (
    <aside
      className={`install-banner${raised ? " is-raised" : ""}`}
      role="complementary"
      aria-label="Install SMART-KORAFX app"
    >
      <button
        type="button"
        className="install-banner-close"
        onClick={dismiss}
        aria-label="Dismiss install prompt for 7 days"
        title="Dismiss for 7 days"
      >
        <X aria-hidden="true" />
      </button>

      <div className="install-banner-main">
        <span className="install-banner-icon" aria-hidden="true">
          <img src="/pwa-192x192.png" alt="" />
        </span>
        <div className="install-banner-copy">
          <p className="install-banner-kicker">
            {hasNativePrompt ? "INSTALL THE APP" : "ADD TO HOME SCREEN"}
          </p>
          <strong>SMART-KORAFX on your home screen</strong>
          <span>
            {hasNativePrompt
              ? "One tap away. Opens full-screen, like an app."
              : "Install for one-tap full-screen access from Safari."}
          </span>
        </div>
      </div>

      {!hasNativePrompt && iosStepsOpen && (
        <ol className="install-banner-steps" id="install-banner-ios-steps">
          <li>
            <span className="install-banner-step-number" aria-hidden="true">1</span>
            <span>Tap <Share className="install-banner-inline-icon" aria-hidden="true" /> <strong>Share</strong> in Safari&apos;s toolbar.</span>
          </li>
          <li>
            <span className="install-banner-step-number" aria-hidden="true">2</span>
            <span>Scroll down and tap <strong>Add to Home Screen</strong>.</span>
          </li>
          <li>
            <span className="install-banner-step-number" aria-hidden="true">3</span>
            <span>Tap <strong>Add</strong>, then open SMART-KORAFX from your home screen.</span>
          </li>
        </ol>
      )}

      <div className="install-banner-actions">
        {hasNativePrompt ? (
          <button
            type="button"
            className="install-banner-action"
            onClick={installApp}
            disabled={installing}
          >
            {installing ? <Loader2 className="icon spin" aria-hidden="true" /> : <Download className="icon" aria-hidden="true" />}
            <span>{installing ? "Opening..." : "Install app"}</span>
          </button>
        ) : (
          <button
            type="button"
            className="install-banner-action"
            onClick={() => setIosStepsOpen((open) => !open)}
            aria-expanded={iosStepsOpen}
            aria-controls={iosStepsOpen ? "install-banner-ios-steps" : undefined}
          >
            {iosStepsOpen ? <ChevronUp className="icon" aria-hidden="true" /> : <ChevronDown className="icon" aria-hidden="true" />}
            <span>{iosStepsOpen ? "Hide steps" : "Show steps"}</span>
          </button>
        )}
      </div>
    </aside>
  );
}
