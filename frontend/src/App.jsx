import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  onAuthStateChanged,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
} from "firebase/auth";
import { auth, googleProvider } from "./firebase";
import { useTheme } from "./ThemeProvider";
import { getFriendlyAuthError, getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";
import { authenticatedJson, getJson, invalidateApiCache } from "./apiClient.js";
import Billing from "./Billing.jsx";
import WaitingApprovalPage from "./WaitingApprovalPage.jsx";
import WhatsAppGate from "./WhatsAppGate.jsx";
import KodaAssistant from "./KodaAssistant.jsx";
import SupportChatWidget from "./SupportChatWidget.jsx";
import InstallAppBanner from "./InstallAppBanner.jsx";
import LandingPage from "./LandingPage.jsx";
import usePageSeo from "./usePageSeo.js";
import { SUBSCRIPTION_PLANS } from "./marketingContent.js";
import { API_URL } from "./config.js";
import { useSiteSettings } from "./SiteSettingsProvider.jsx";
import { formatOutcomeLabel, getOutcomeTone, hasTrackableOutcome, isOutcomeFinal } from "./outcome.js";
import { formatScanSymbol } from "./symbol.js";
import {
  Activity,
  ArrowRight,
  CandlestickChart,
  Copy,
  CreditCard,
  Facebook,
  History,
  Instagram,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  ScanLine,
  Send,
  Sparkles,
  Sun,
  Upload,
  Users,
  X,
  Youtube,
  Music2,
} from "lucide-react";
const AdminDashboard = lazy(() => import("./AdminDashboard.jsx"));
const UserDashboard = lazy(() => import("./UserDashboard.jsx"));
const LiveMarketChart = lazy(() => import("./LiveMarketChart.jsx"));
const PROFILE_SYNC_TIMEOUT_MS = 12_000;
const SCAN_MAX_ATTEMPTS = 3;
const SCAN_RETRY_DELAY_MS = 4_000;
const LIVE_MARKET_REFRESH_MS = 10_000;
const LIVE_MARKET_DELAYED_REFRESH_MS = 30_000;
const LIVE_MARKET_CLOSED_REFRESH_MS = 60_000;

function isRetryableScanError(error) {
  if (!error) return false;
  if (error.name === "AbortError" || error.name === "TimeoutError") return false;
  if (error.code === "MARKET_DATA_UNAVAILABLE") return false;
  if (error.code === "DATABASE_WRITE_UNAVAILABLE" || error.code === "DATABASE_RATE_LIMITED") return false;
  if (typeof error.code === "string" && error.code.startsWith("auth/")) return false;
  if (Number.isInteger(error.status)) {
    return error.status === 502 || error.status === 503 || error.status === 504;
  }
  return true;
}

async function requestScanWithRetry(fbUser, url, options) {
  let lastError;
  for (let attempt = 1; attempt <= SCAN_MAX_ATTEMPTS; attempt += 1) {
    try {
      return await authenticatedJson(fbUser, url, options);
    } catch (error) {
      lastError = error;
      if (attempt >= SCAN_MAX_ATTEMPTS || !isRetryableScanError(error)) throw error;
      await new Promise((resolve) => { setTimeout(resolve, SCAN_RETRY_DELAY_MS); });
    }
  }
  throw lastError;
}
const LIVE_RESOLUTIONS = [
  { value: "1", label: "1m" },
  { value: "5", label: "5m" },
  { value: "15", label: "15m" },
  { value: "30", label: "30m" },
  { value: "60", label: "1H" },
  { value: "240", label: "4H" },
  { value: "D", label: "1D" },
  { value: "W", label: "1W" },
  { value: "M", label: "1M" },
];
const FALLBACK_LIVE_MARKETS = [
  { symbol: "OANDA:EUR_USD", display: "EUR/USD", name: "Euro / US Dollar", category: "Major pairs" },
  { symbol: "OANDA:GBP_USD", display: "GBP/USD", name: "British Pound / US Dollar", category: "Major pairs" },
  { symbol: "OANDA:USD_JPY", display: "USD/JPY", name: "US Dollar / Japanese Yen", category: "Major pairs" },
  { symbol: "OANDA:USD_CHF", display: "USD/CHF", name: "US Dollar / Swiss Franc", category: "Major pairs" },
  { symbol: "OANDA:AUD_USD", display: "AUD/USD", name: "Australian Dollar / US Dollar", category: "Major pairs" },
  { symbol: "OANDA:USD_CAD", display: "USD/CAD", name: "US Dollar / Canadian Dollar", category: "Major pairs" },
  { symbol: "OANDA:NZD_USD", display: "NZD/USD", name: "New Zealand Dollar / US Dollar", category: "Major pairs" },
  { symbol: "OANDA:EUR_GBP", display: "EUR/GBP", name: "Euro / British Pound", category: "Cross pairs" },
  { symbol: "OANDA:EUR_JPY", display: "EUR/JPY", name: "Euro / Japanese Yen", category: "Cross pairs" },
  { symbol: "OANDA:GBP_JPY", display: "GBP/JPY", name: "British Pound / Japanese Yen", category: "Cross pairs" },
  { symbol: "OANDA:AUD_JPY", display: "AUD/JPY", name: "Australian Dollar / Japanese Yen", category: "Cross pairs" },
  { symbol: "OANDA:CAD_JPY", display: "CAD/JPY", name: "Canadian Dollar / Japanese Yen", category: "Cross pairs" },
  { symbol: "OANDA:EUR_AUD", display: "EUR/AUD", name: "Euro / Australian Dollar", category: "Cross pairs" },
  { symbol: "OANDA:XAU_USD", display: "XAU/USD", name: "Gold / US Dollar", category: "Metals" },
  { symbol: "OANDA:XAG_USD", display: "XAG/USD", name: "Silver / US Dollar", category: "Metals" },
];

function getLiveMarketDisplay(symbol, markets = []) {
  const catalogEntry = markets.find((market) => market.symbol === symbol);
  if (catalogEntry?.display) return catalogEntry.display;
  const match = /^[A-Z]+:([A-Z]{3})_([A-Z]{3})$/.exec(String(symbol || ""));
  return match ? `${match[1]}/${match[2]}` : String(symbol || "");
}

function groupLiveMarkets(markets) {
  const groups = new Map();
  for (const market of markets) {
    const category = market.category || "Markets";
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(market);
  }
  return [...groups.entries()];
}

function hasActiveSubscription(userProfile, now = Date.now()) {
  if (userProfile?.role === "admin") return true;
  const expiresAt = userProfile?.subscriptionExpiresAt
    ? Date.parse(userProfile.subscriptionExpiresAt)
    : NaN;
  return userProfile?.role === "user" &&
    userProfile.isApproved === true &&
    (userProfile.manualAccess === true ||
      (Number.isFinite(expiresAt) && expiresAt > now));
}

function normalizeTrialScansRemaining(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
}

function hasFreeTrialScanAvailable(userProfile, now = Date.now()) {
  if (!userProfile || userProfile.role !== "user" || userProfile.deletionPending) return false;
  if (hasActiveSubscription(userProfile, now)) return false;
  return userProfile.hasUsedTrialScan !== true &&
    normalizeTrialScansRemaining(userProfile.trialScansRemaining) > 0;
}

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const settings = useSiteSettings();
  const { brand, links, scanner: scannerCopy, footer } = settings;
  const [fbUser, setFbUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("dashboard");
  const [dashboardView, setDashboardView] = useState("overview");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isRegister, setIsRegister] = useState(false);
  const [forgotPassword, setForgotPassword] = useState(false);
  const [resetEmailSent, setResetEmailSent] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [profileSyncWarning, setProfileSyncWarning] = useState("");
  const [profileSyncing, setProfileSyncing] = useState(false);
  const [trialPaywallOpen, setTrialPaywallOpen] = useState(false);
  const [googleAuthLoading, setGoogleAuthLoading] = useState(false);
  const [imagePreview, setImagePreview] = useState(null);
  const [imagePayload, setImagePayload] = useState(null);
  const [scanMode, setScanMode] = useState(() => {
    try {
      return localStorage.getItem("smart-korafx-scan-mode") === "live" ? "live" : "screenshot";
    } catch (error) {
      logFrontendError("Scan mode preference could not be loaded", error);
      return "screenshot";
    }
  });
  const [liveSymbol, setLiveSymbol] = useState("OANDA:EUR_USD");
  const [liveResolution, setLiveResolution] = useState("15");
  const [liveMarkets, setLiveMarkets] = useState(FALLBACK_LIVE_MARKETS);
  const [liveMarket, setLiveMarket] = useState(null);
  const [liveRefreshing, setLiveRefreshing] = useState(false);
  const [notes, setNotes] = useState("");
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState(null);
  const [scanError, setScanError] = useState("");
  const [history, setHistory] = useState([]);
  const [historyActivity, setHistoryActivity] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [outcomeCheckingId, setOutcomeCheckingId] = useState("");
  const [outcomeError, setOutcomeError] = useState("");
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [selectedPlanName, setSelectedPlanName] = useState("");
  const googleAuthInFlightRef = useRef(false);
  const profileSyncRequestRef = useRef(0);
  const authUserUidRef = useRef(null);
  const fileInputRef = useRef(null);
  const hasActiveAccess = hasActiveSubscription(profile);
  const trialScanAvailable = hasFreeTrialScanAvailable(profile);
  const trialScanUsed = Boolean(
    profile &&
    !hasActiveAccess &&
    profile.role === "user" &&
    !profile.deletionPending &&
    (
      profile.hasUsedTrialScan === true ||
      normalizeTrialScansRemaining(profile.trialScansRemaining) === 0
    )
  );
  const trialEnded = !hasActiveAccess && trialScanUsed;
  const canViewScanner = Boolean(
    profile && (hasActiveAccess || trialScanAvailable || trialScanUsed)
  );
  const canAccessWorkspace = canViewScanner;
  const showTrialUpgradeCard = Boolean(
    profile &&
    trialEnded &&
    (scanMode === "live" ? liveMarket?.analysis : result)
  );
  const showTrialEndedNotice = () => {
    if (!hasActiveAccess && trialScanUsed) {
      setTrialPaywallOpen(true);
      return true;
    }
    return false;
  };

  useEffect(() => {
    try {
      localStorage.setItem("smart-korafx-scan-mode", scanMode);
    } catch (error) {
      logFrontendError("Scan mode preference could not be saved", error);
    }
  }, [scanMode]);

  useEffect(() => {
    if (!fbUser || activeTab !== "scanner" || scanMode !== "live") return undefined;
    let cancelled = false;
    getJson(`${API_URL}/api/market/symbols`, {
      cacheTtlMs: 60 * 60 * 1000,
      timeoutMs: 10_000,
    })
      .then((data) => {
        if (cancelled) return;
        const markets = Array.isArray(data.markets)
          ? data.markets.filter((market) =>
            market &&
            typeof market.symbol === "string" &&
            typeof market.display === "string")
          : [];
        if (markets.length) setLiveMarkets(markets);
      })
      .catch((error) => {
        logFrontendError("Live market list could not be loaded", error);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, fbUser, scanMode]);

  const handleWhatsappSaved = (whatsappNumber) => {
    invalidateApiCache(`${API_URL}/api/me`);
    setProfile((current) => current ? { ...current, whatsappNumber } : current);
  };

  const syncProfile = async (user, { blocking = false, force = false } = {}) => {
    const requestId = ++profileSyncRequestRef.current;
    const controller = new AbortController();
    const hasConfirmedProfile = profile?.uid === user.uid;
    let timeoutId;
    const isCurrentRequest = () =>
      requestId === profileSyncRequestRef.current &&
      authUserUidRef.current === user.uid;

    setProfileSyncing(true);
    if (blocking) setAuthLoading(true);
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timeoutId = window.setTimeout(() => {
          controller.abort();
          const timeoutError = new Error("Account service took too long to respond.");
          timeoutError.name = "TimeoutError";
          reject(timeoutError);
        }, PROFILE_SYNC_TIMEOUT_MS);
      });
      const userProfile = await Promise.race([
        (async () => {
          const data = await authenticatedJson(user, `${API_URL}/api/me`, {
            signal: controller.signal,
            force,
            cacheTtlMs: 20_000,
          });
          if (!data.user || typeof data.user !== "object") {
            throw new Error("The account service returned an invalid profile.");
          }
          return data.user;
        })(),
        timeoutPromise,
      ]);
      if (!isCurrentRequest()) return;
      setAuthError("");
      setProfile({
        ...userProfile,
        uid: user.uid,
        email: userProfile.email || user.email || "",
        displayName: userProfile.displayName || user.displayName || user.email?.split("@")[0] || "Trader",
        role: userProfile.role === "admin" || userProfile.role === "user"
          ? userProfile.role
          : "unverified",
        isApproved: userProfile.isApproved === true,
        manualAccess: userProfile.manualAccess === true,
        scanCount: Number.isFinite(Number(userProfile.scanCount)) ? Number(userProfile.scanCount) : 0,
        trialScansRemaining: normalizeTrialScansRemaining(userProfile.trialScansRemaining),
        hasUsedTrialScan: userProfile.hasUsedTrialScan === true,
      });
      setProfileSyncWarning("");
    } catch (error) {
      if (!isCurrentRequest()) return;
      logFrontendError("Profile sync failed", error);
      setProfile((current) => current?.uid === user.uid ? current : {
        uid: user.uid,
        email: user.email || "",
        displayName: user.displayName || user.email?.split("@")[0] || "Trader",
        role: "user",
        isApproved: false,
        manualAccess: false,
        subscriptionStatus: "unsubscribed",
        scanCount: 0,
        trialScansRemaining: 0,
        hasUsedTrialScan: false,
      });
      const detail = error.name === "TimeoutError"
        ? "The account service took too long to respond."
        : getFriendlyErrorMessage(error, "Account details are temporarily unavailable.");
      setProfileSyncWarning(
        `Your sign-in succeeded, but your account details could not be refreshed. ${detail} ${
          hasConfirmedProfile
            ? "Your last confirmed account details are still shown."
            : "Access remains limited until your account can be verified."
        }`
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (isCurrentRequest()) {
        setProfileSyncing(false);
        setAuthLoading(false);
      }
    }
  };

  useEffect(() => {
    let active = true;
    getRedirectResult(auth)
      .then(() => {
        if (!active) return;
        setAuthError("");
      })
      .catch((error) => {
        if (!active) return;
        logFrontendError("Google sign-in failed", error);
        setAuthError(getFriendlyAuthError(error, "google"));
        setAuthModalOpen(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      authUserUidRef.current = user?.uid || null;
      setFbUser(user);
      setActiveTab("dashboard");
      setDashboardView("overview");
      setSidebarOpen(false);
      setTrialPaywallOpen(false);
      if (user) {
        setAuthModalOpen(false);
        setSelectedPlanName("");
        setPassword("");
        setProfile((current) => current?.uid === user.uid ? current : null);
        void syncProfile(user, { blocking: true });
      } else {
        profileSyncRequestRef.current += 1;
        setProfile(null);
        setProfileSyncWarning("");
        setProfileSyncing(false);
        setAuthLoading(false);
      }
    });
    return () => {
      profileSyncRequestRef.current += 1;
      authUserUidRef.current = null;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!fbUser || !profile || profile.role === "admin" || profile.manualAccess === true) return undefined;
    const expiresAt = profile.subscriptionExpiresAt
      ? Date.parse(profile.subscriptionExpiresAt)
      : NaN;
    if (!Number.isFinite(expiresAt)) return undefined;

    const lockAndRefresh = () => {
      setProfile((current) => current ? {
        ...current,
        isApproved: false,
        subscriptionStatus: "expired",
      } : current);
      syncProfile(fbUser, { force: true });
    };

    if (expiresAt <= Date.now()) {
      if (profile.subscriptionStatus !== "expired") lockAndRefresh();
      return undefined;
    }

    let timeout;
    const scheduleExpiryCheck = () => {
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) {
        lockAndRefresh();
        return;
      }
      timeout = window.setTimeout(
        scheduleExpiryCheck,
        Math.min(remaining + 25, 2147483647)
      );
    };
    scheduleExpiryCheck();
    return () => window.clearTimeout(timeout);
  }, [fbUser, profile]);

  useEffect(() => {
    if (profile && activeTab === "admin" && profile.role !== "admin") {
      setActiveTab("dashboard");
      setDashboardView("overview");
    }
  }, [profile, activeTab]);

  useEffect(() => {
    if (profile && activeTab === "history" && !hasActiveAccess) {
      setActiveTab("dashboard");
      setDashboardView("overview");
    }
  }, [profile, activeTab, hasActiveAccess]);

  useEffect(() => {
    if (!profile || activeTab !== "scanner" || hasActiveAccess || trialScanAvailable) {
      setTrialPaywallOpen(false);
    }
  }, [profile, activeTab, hasActiveAccess, trialScanAvailable]);

  const processFile = (file) => {
    if (!file) return;
    if (showTrialEndedNotice()) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setScanError("Please choose a JPG, PNG, or WebP chart image.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      setImagePreview(dataUrl);
      setImagePayload({ base64: dataUrl.split(",")[1], mimeType: file.type });
      setResult(null);
      setScanError("");
    };
    reader.onerror = () => {
      logFrontendError("Chart image could not be read", reader.error);
      setScanError("Unable to read this image. Please choose another supported image.");
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    const handlePaste = (event) => {
      if (activeTab !== "scanner" || scanMode !== "screenshot" || !canAccessWorkspace) return;
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) processFile(item.getAsFile());
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [activeTab, canAccessWorkspace, scanMode, trialEnded]);

  const runScan = async () => {
    if (!fbUser) return;
    if (showTrialEndedNotice()) return;
    if (scanning) return;
    if (!hasActiveAccess && !trialScanAvailable) {
      setTrialPaywallOpen(true);
      return;
    }
    const usingFreeTrial = !hasActiveAccess;
    if (scanMode === "screenshot" && !imagePayload) {
      setScanError("Choose a chart image before analyzing.");
      return;
    }
    if (scanMode === "live" && !liveSymbol) {
      setScanError("Choose a market before analyzing.");
      return;
    }
    const requestMode = scanMode;
    const requestSymbol = liveSymbol;
    const requestResolution = liveResolution;
    setScanning(true);
    setScanError("");
    setOutcomeError("");
    setOutcomeCheckingId("");
    if (requestMode === "live") {
      setLiveMarket(null);
    } else {
      setResult(null);
    }
    try {
      const requestBody = requestMode === "screenshot"
        ? {
          mode: "screenshot",
          imageBase64: imagePayload.base64,
          mimeType: imagePayload.mimeType,
          notes,
        }
        : {
          mode: "live",
          symbol: requestSymbol,
          resolution: requestResolution,
          notes,
        };
      const data = await requestScanWithRetry(fbUser, `${API_URL}/api/scan`, {
        method: "POST",
        body: JSON.stringify(requestBody),
        cache: false,
        timeoutMs: 120_000,
      });
      if (!data.analysis) throw new Error("The analysis response was empty. Please try again.");
      if (requestMode === "live") {
        const responseSymbol = data.symbol || requestSymbol;
        const responseCandles = Array.isArray(data.candles) ? data.candles : [];
        const latestCandle = responseCandles[responseCandles.length - 1];
        const latestPrice = Number(data.latestPrice ?? latestCandle?.close);
        setLiveMarket({
          candles: responseCandles,
          analysis: data.analysis,
          smc: data.smc || data.analysis?.smc || null,
          symbol: responseSymbol,
          displaySymbol: data.displaySymbol || getLiveMarketDisplay(responseSymbol, liveMarkets),
          resolution: data.resolution || requestResolution,
          provider: data.provider || "",
          marketStatus: data.marketStatus || "LIVE",
          latestCandleTime: data.latestCandleTime ?? latestCandle?.time ?? null,
          latestPrice: Number.isFinite(latestPrice) ? latestPrice : null,
          updatedAt: data.fetchedAt || new Date().toISOString(),
          refreshError: "",
          scanId: data.scanId || null,
          outcome: data.outcome || "PENDING",
          outcomeReason: data.outcomeReason || "",
          outcomeCheckedAt: data.outcomeCheckedAt || null,
          entryAlert: data.entryAlert || null,
        });
      } else {
        setResult(data.analysis);
      }
      if (!data.duplicate) {
        setProfile((current) => current ? {
          ...current,
          scanCount: (Number(current.scanCount) || 0) + 1,
          lastScanAt: new Date().toISOString(),
        } : current);
      }
      if (usingFreeTrial) {
        setProfile((current) => current ? {
          ...current,
          trialScansRemaining: 0,
          hasUsedTrialScan: true,
        } : current);
      }
      setTrialPaywallOpen(false);
      invalidateApiCache(`${API_URL}/api/me`);
      invalidateApiCache(`${API_URL}/api/history`);
      if (usingFreeTrial) {
        void syncProfile(fbUser, { force: true });
      }
    } catch (error) {
      if (error?.code === "TRIAL_EXHAUSTED") {
        setProfile((current) => current ? {
          ...current,
          trialScansRemaining: 0,
          hasUsedTrialScan: true,
        } : current);
        invalidateApiCache(`${API_URL}/api/me`);
        setTrialPaywallOpen(true);
        setScanError("");
        void syncProfile(fbUser, { force: true });
        return;
      }
      logFrontendError(requestMode === "live" ? "Live market analysis failed" : "Chart analysis failed", error);
      setScanError(getFriendlyErrorMessage(
        error,
        requestMode === "live"
          ? "Live market analysis could not be completed. Please try again."
          : "Chart analysis could not be completed. Please try again."
      ));
    } finally {
      setScanning(false);
    }
  };

  const selectScanMode = (mode) => {
    if (scanning) return;
    if (showTrialEndedNotice()) return;
    if (mode === scanMode) return;
    setScanMode(mode);
    setScanError("");
  };

  const fetchHistory = async (force = false) => {
    if (!fbUser) return;
    setHistoryLoading(true);
    setHistoryError("");
    setOutcomeError("");
    try {
      const timeZoneOffsetMinutes = -new Date().getTimezoneOffset();
      const data = await authenticatedJson(
        fbUser,
        `${API_URL}/api/history?tzOffset=${encodeURIComponent(timeZoneOffsetMinutes)}`,
        {
          force: force === true,
          cacheTtlMs: 20_000,
        }
      );
      setHistory(Array.isArray(data.scans) ? data.scans : []);
      setHistoryActivity(data.activity && Array.isArray(data.activity.days) ? data.activity : null);
    } catch (error) {
      logFrontendError("Failed to fetch scan history", error);
      setHistoryError(getFriendlyErrorMessage(error, "Scan history couldn't be loaded. Please try again."));
    } finally {
      setHistoryLoading(false);
    }
  };

  const checkScanOutcome = async (scanId) => {
    if (!fbUser || !scanId || outcomeCheckingId || !hasActiveAccess) return;
    setOutcomeCheckingId(scanId);
    setOutcomeError("");
    try {
      const data = await authenticatedJson(
        fbUser,
        `${API_URL}/api/scans/${encodeURIComponent(scanId)}/check-outcome`,
        {
          method: "POST",
          body: JSON.stringify({}),
          cache: false,
          timeoutMs: 30_000,
        }
      );
      const payloadScan = data.scan && typeof data.scan === "object" ? data.scan : {};
      const outcome = data.outcome || payloadScan.outcome;
      if (!outcome) throw new Error("The outcome response was empty. Please try again.");
      const outcomeFields = {
        outcome,
        outcomeReason: data.outcomeReason ?? payloadScan.outcomeReason ?? "",
        outcomeCheckedAt: data.outcomeCheckedAt ?? payloadScan.outcomeCheckedAt ?? null,
      };
      setHistory((current) =>
        current.map((item) => item.id === scanId ? { ...item, ...outcomeFields } : item)
      );
      setLiveMarket((current) =>
        current && current.scanId === scanId ? { ...current, ...outcomeFields } : current
      );
      invalidateApiCache(`${API_URL}/api/history`);
    } catch (error) {
      logFrontendError("Scan outcome check failed", error);
      setOutcomeError(getFriendlyErrorMessage(
        error,
        "The setup outcome could not be checked. Please try again."
      ));
    } finally {
      setOutcomeCheckingId("");
    }
  };

  const entryAlertScanId = liveMarket?.scanId || "";
  const entryAlertStatus = liveMarket?.entryAlert?.status || "";
  const shouldPollEntryAlert = Boolean(
    fbUser &&
    hasActiveAccess &&
    entryAlertScanId &&
    (entryAlertStatus === "watching" || entryAlertStatus === "pending")
  );
  useEffect(() => {
    if (!shouldPollEntryAlert) return undefined;
    let cancelled = false;
    let failureLogged = false;
    const pollEntryAlert = async () => {
      try {
        const data = await authenticatedJson(
          fbUser,
          `${API_URL}/api/scans/${encodeURIComponent(entryAlertScanId)}/entry-alert`,
          {
            cacheTtlMs: 15_000,
            timeoutMs: 15_000,
          }
        );
        if (cancelled) return;
        failureLogged = false;
        const nextAlert = data.entryAlert ?? null;
        if (!nextAlert) return;
        setLiveMarket((current) => {
          if (!current || current.scanId !== entryAlertScanId) return current;
          if (JSON.stringify(current.entryAlert || null) === JSON.stringify(nextAlert)) return current;
          return { ...current, entryAlert: nextAlert };
        });
        setHistory((current) => {
          const index = current.findIndex((item) => item.id === entryAlertScanId);
          if (index === -1) return current;
          if (JSON.stringify(current[index].entryAlert || null) === JSON.stringify(nextAlert)) return current;
          const updated = current.slice();
          updated[index] = { ...updated[index], entryAlert: nextAlert };
          return updated;
        });
        if (nextAlert.status !== "watching" && nextAlert.status !== "pending") {
          invalidateApiCache(`${API_URL}/api/history`);
        }
      } catch (error) {
        if (!cancelled && !failureLogged) {
          failureLogged = true;
          logFrontendError("Entry alert status check failed", error);
        }
      }
    };
    const timer = setInterval(() => { void pollEntryAlert(); }, 60_000);
    void pollEntryAlert();
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [shouldPollEntryAlert, fbUser, entryAlertScanId]);

  const shouldRefreshLiveMarket = Boolean(
    fbUser &&
    hasActiveAccess &&
    activeTab === "scanner" &&
    scanMode === "live" &&
    liveMarket?.symbol &&
    liveMarket?.resolution &&
    !scanning
  );
  useEffect(() => {
    if (!shouldRefreshLiveMarket) return undefined;
    const symbol = liveMarket.symbol;
    const resolution = liveMarket.resolution;
    const refreshDelay = liveMarket.marketStatus === "DELAYED"
      ? LIVE_MARKET_DELAYED_REFRESH_MS
      : liveMarket.marketStatus === "CLOSED"
        ? LIVE_MARKET_CLOSED_REFRESH_MS
        : LIVE_MARKET_REFRESH_MS;
    let cancelled = false;
    let timer = null;
    let inFlight = false;
    let failureLogged = false;

    const schedule = () => {
      if (cancelled) return;
      timer = setTimeout(() => { void refresh(); }, refreshDelay);
    };

    const refresh = async () => {
      if (cancelled || inFlight) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        schedule();
        return;
      }
      inFlight = true;
      setLiveRefreshing(true);
      try {
        const data = await authenticatedJson(
          fbUser,
          `${API_URL}/api/market/candles?symbol=${encodeURIComponent(symbol)}&resolution=${encodeURIComponent(resolution)}`,
          { cache: false, timeoutMs: 20_000 }
        );
        if (cancelled) return;
        failureLogged = false;
        setLiveMarket((current) => {
          if (!current || current.symbol !== symbol || current.resolution !== resolution) {
            return current;
          }
          const nextCandles = Array.isArray(data.candles) ? data.candles : [];
          if (!nextCandles.length) return current;
          const nextLatest = nextCandles[nextCandles.length - 1];
          const nextPrice = Number(data.latestPrice ?? nextLatest?.close);
          return {
            ...current,
            candles: nextCandles,
            provider: data.provider || current.provider,
            marketStatus: data.marketStatus || current.marketStatus || "LIVE",
            latestCandleTime: data.latestCandleTime ?? nextLatest?.time ?? null,
            latestPrice: Number.isFinite(nextPrice) ? nextPrice : current.latestPrice,
            updatedAt: data.fetchedAt || new Date().toISOString(),
            refreshError: "",
          };
        });
      } catch (error) {
        if (!cancelled) {
          if (!failureLogged) {
            failureLogged = true;
            logFrontendError("Live market refresh failed", error);
          }
          setLiveMarket((current) => {
            if (!current || current.symbol !== symbol || current.resolution !== resolution) {
              return current;
            }
            return {
              ...current,
              refreshError: error?.status === 403
                ? "Live updates require an active subscription."
                : "Live updates paused. Retrying...",
            };
          });
        }
      } finally {
        inFlight = false;
        if (!cancelled) {
          setLiveRefreshing(false);
          schedule();
        }
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible" && !inFlight) {
        clearTimeout(timer);
        void refresh();
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    void refresh();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setLiveRefreshing(false);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [
    shouldRefreshLiveMarket,
    fbUser,
    liveMarket?.symbol,
    liveMarket?.resolution,
    liveMarket?.marketStatus,
  ]);

  const canLoadHistory = hasActiveAccess;
  useEffect(() => {
    if ((activeTab === "dashboard" || activeTab === "history") && canLoadHistory) {
      fetchHistory();
    }
  }, [
    activeTab,
    canLoadHistory,
    fbUser,
    profile?.uid,
    profile?.subscriptionStatus,
    profile?.subscriptionExpiresAt,
  ]);

  const handleEmailAuth = async (event) => {
    event.preventDefault();
    setAuthError("");
    try {
      if (isRegister) {
        await createUserWithEmailAndPassword(auth, email.trim(), password);
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (error) {
      logFrontendError(isRegister ? "Account registration failed" : "Email sign-in failed", error);
      setAuthError(getFriendlyAuthError(error, isRegister ? "register" : "signIn"));
    }
  };

  const handleGoogleAuth = async () => {
    if (googleAuthInFlightRef.current) return;
    googleAuthInFlightRef.current = true;
    setGoogleAuthLoading(true);
    setAuthError("");
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const canFallbackToRedirect =
        error?.code === "auth/popup-blocked" ||
        error?.code === "auth/operation-not-supported-in-this-environment";
      if (canFallbackToRedirect) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectError) {
          logFrontendError("Google sign-in failed", redirectError);
          setAuthError(getFriendlyAuthError(redirectError, "google"));
          return;
        }
      }
      logFrontendError("Google sign-in failed", error);
      setAuthError(getFriendlyAuthError(error, "google"));
    } finally {
      googleAuthInFlightRef.current = false;
      setGoogleAuthLoading(false);
    }
  };

  const handlePasswordReset = async (event) => {
    event.preventDefault();
    setAuthError("");
    setResetEmailSent(false);
    setResetLoading(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setResetEmailSent(true);
    } catch (error) {
      logFrontendError("Password reset request failed", error);
      setAuthError(getFriendlyAuthError(error, "passwordReset"));
    } finally {
      setResetLoading(false);
    }
  };

  const openAuth = (mode = "signin", planId = "", planName = "") => {
    setIsRegister(mode === "register");
    setSelectedPlanId(planId);
    setSelectedPlanName(planName || SUBSCRIPTION_PLANS.find((plan) => plan.id === planId)?.name || "");
    setForgotPassword(false);
    setResetEmailSent(false);
    setAuthError("");
    setAuthModalOpen(true);
  };

  const closeAuth = () => {
    setAuthModalOpen(false);
    setForgotPassword(false);
    setResetEmailSent(false);
    setPassword("");
    setSelectedPlanName("");
    setAuthError("");
  };

  const navigateTo = (tab) => {
    setActiveTab(tab);
    if (tab === "dashboard") setDashboardView("overview");
    setSidebarOpen(false);
  };

  const pageSeo = !fbUser
    ? {
      title: "Smart-Korafx | AI Forex Chart Analysis & Trading Insights",
      description: "Analyze multi-timeframe Forex and synthetic index charts (4H, 1H, 15M) with AI-powered Smart Money Concepts, Candle Range Theory, and strict 1:2 risk-to-reward setups.",
    }
    : !profile
      ? {
        title: "Smart-Korafx | Account",
        description: "Access your Smart-Korafx account.",
      }
      : !canAccessWorkspace
        ? {
          title: "Smart-Korafx | Subscription",
          description: "Manage your Smart-Korafx subscription and account access.",
        }
        : {
          title: `Smart-Korafx | ${activeTab === "admin" ? "Admin" : activeTab === "billing" ? "Plans & Billing" : activeTab === "history" ? "Scan History" : activeTab === "scanner" ? "Chart Scanner" : "Dashboard"}`,
          description: "AI-assisted Forex and synthetic index chart analysis with Smart-Korafx.",
        };
  const liveMarketGroups = groupLiveMarkets(liveMarkets);
  const selectedLiveMarket = liveMarkets.find((market) => market.symbol === liveSymbol);
  const liveSelectionChanged = Boolean(
    liveMarket &&
    (liveMarket.symbol !== liveSymbol || liveMarket.resolution !== liveResolution)
  );
  usePageSeo(pageSeo.title, pageSeo.description);

  if (authLoading) {
    return <div className="screen-center" role="status" aria-label="Loading">
      <Loader2 className="icon spin loading-icon" />
    </div>;
  }

  if (!fbUser) {
    return (
      <>
        <LandingPage theme={theme} toggleTheme={toggleTheme} onAuthOpen={openAuth} apiUrl={API_URL} />
        <AuthDialog
          open={authModalOpen}
          isRegister={isRegister}
          forgotPassword={forgotPassword}
          resetEmailSent={resetEmailSent}
          resetLoading={resetLoading}
          email={email}
          password={password}
          error={authError}
          selectedPlanName={selectedPlanName}
          theme={theme}
          toggleTheme={toggleTheme}
          onClose={closeAuth}
          onEmailChange={setEmail}
          onPasswordChange={setPassword}
          onSubmit={handleEmailAuth}
          onGoogleAuth={handleGoogleAuth}
          googleAuthLoading={googleAuthLoading}
          onPasswordReset={handlePasswordReset}
          onForgotPassword={() => {
            setForgotPassword(true);
            setResetEmailSent(false);
            setAuthError("");
          }}
          onBackToSignIn={() => {
            setForgotPassword(false);
            setResetEmailSent(false);
            setAuthError("");
          }}
          onToggleMode={() => {
            setIsRegister((current) => !current);
            setForgotPassword(false);
            setResetEmailSent(false);
            setAuthError("");
          }}
        />
        <InstallAppBanner />
      </>
    );
  }

  if (!profile) {
    return (
      <>
        <div className="auth-screen">
          <section className="auth-panel profile-sync-panel">
            <img className="auth-logo" src="/logo.png" alt="SMART-KORAFX" />
            <h1>Connect to your account</h1>
            <p className="muted auth-subtitle">Your sign-in succeeded, but the workspace profile is not available yet.</p>
            {authError && <div className="inline-error">{authError}</div>}
            <div className="auth-retry">
              <button className="button button-primary button-full" onClick={() => syncProfile(fbUser, { force: true })}>
                Retry connection
              </button>
              <button className="button button-secondary button-full" onClick={() => signOut(auth)}>
                Sign out
              </button>
            </div>
            <ThemeButton theme={theme} toggleTheme={toggleTheme} />
          </section>
        </div>
        <InstallAppBanner />
      </>
    );
  }

  if (!String(profile.whatsappNumber || "").trim()) {
    return (
      <>
        <WhatsAppGate
          fbUser={fbUser}
          apiUrl={API_URL}
          profile={profile}
          onSaved={handleWhatsappSaved}
        />
        <InstallAppBanner />
      </>
    );
  }

  if (!canAccessWorkspace) {
    return (
      <>
        <WaitingApprovalPage
          fbUser={fbUser}
          profile={profile}
          apiUrl={API_URL}
          theme={theme}
          toggleTheme={toggleTheme}
          initialPlanId={selectedPlanId}
          profileSyncWarning={profileSyncWarning}
          profileSyncing={profileSyncing}
          onProfileRefresh={(force) => syncProfile(fbUser, { force: force === true })}
          onSignOut={() => signOut(auth)}
        />
        <InstallAppBanner raised />
      </>
    );
  }

  if (activeTab === "admin" && profile.role === "admin") {
    return (
      <>
        <Suspense fallback={<div className="screen-center" role="status" aria-label="Loading admin dashboard">
          <Loader2 className="icon spin loading-icon" />
        </div>}>
          <AdminDashboard
            fbUser={fbUser}
            profile={profile}
            apiUrl={API_URL}
            theme={theme}
            toggleTheme={toggleTheme}
            onExit={() => navigateTo("dashboard")}
            onSignOut={() => signOut(auth)}
          />
        </Suspense>
        <InstallAppBanner />
      </>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); navigateTo("dashboard"); }}>
          <span className="brand-mark">
            <img src="/logo.png" alt={`${brand.name} logo`} className="brand-logo" />
          </span>
          <span className="brand-name">{brand.name}</span>
        </a>
        <div className="topbar-account">
          <span className="topbar-avatar" aria-hidden="true">
            {(profile.displayName || profile.email || "T").trim().charAt(0).toUpperCase()}
          </span>
          <span className="topbar-account-copy">
            <strong>{profile.displayName || "Trader"}</strong>
            <small>{profile.email || "Account"}</small>
          </span>
          <ThemeButton theme={theme} toggleTheme={toggleTheme} compact />
        </div>
        <button
          className="icon-button sidebar-menu-toggle"
          onClick={() => setSidebarOpen((open) => !open)}
          aria-label={sidebarOpen ? "Close navigation" : "Open navigation"}
          aria-expanded={sidebarOpen}
          aria-controls="app-sidebar"
        >
          {sidebarOpen ? <X className="icon" /> : <Menu className="icon" />}
        </button>
      </header>

      <div className={`app-layout ${sidebarOpen ? "sidebar-open" : ""}`}>
        {sidebarOpen && <button className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} aria-label="Close navigation" />}
        <aside className="app-sidebar" id="app-sidebar" aria-label="Workspace navigation">
          <p className="sidebar-label">Workspace</p>
          <button className={`sidebar-link ${activeTab === "dashboard" ? "active" : ""}`}
            onClick={() => navigateTo("dashboard")}><LayoutDashboard className="icon" /> Dashboard</button>
          <button className={`sidebar-link ${activeTab === "scanner" ? "active" : ""}`}
            onClick={() => navigateTo("scanner")}><ScanLine className="icon" /> Chart scanner</button>
          {hasActiveAccess && (
            <button className={`sidebar-link ${activeTab === "history" ? "active" : ""}`}
              onClick={() => navigateTo("history")}><History className="icon" /> Scan history</button>
          )}
          <p className="sidebar-label">Account</p>
          <button className={`sidebar-link ${activeTab === "billing" ? "active" : ""}`}
            onClick={() => navigateTo("billing")}><CreditCard className="icon" /> Plans & billing</button>
          {profile.role === "admin" && (
            <button className={`sidebar-link ${activeTab === "admin" ? "active" : ""}`}
              onClick={() => navigateTo("admin")}><Users className="icon" /> Admin tools</button>
          )}
          {links.telegram && (
            <>
              <p className="sidebar-label">Community</p>
              <a className="sidebar-link sidebar-telegram-link" href={links.telegram}
                target="_blank" rel="noopener noreferrer">
                <Send className="icon" aria-hidden="true" /> Telegram
                <ArrowRight className="icon sidebar-telegram-arrow" aria-hidden="true" />
              </a>
            </>
          )}
          <div className="sidebar-bottom">
            <button className="sidebar-link sidebar-signout" onClick={() => {
              setSidebarOpen(false);
              signOut(auth);
            }}>
              <LogOut className="icon" /> Sign out
            </button>
          </div>
        </aside>

        <main className="main-content">
        {profileSyncWarning && (
          <div className="profile-sync-warning" role="status">
            <span>{profileSyncWarning}</span>
            <button className="button button-secondary" onClick={() => syncProfile(fbUser, { force: true })} disabled={profileSyncing}>
              {profileSyncing ? "Retrying…" : "Retry connection"}
            </button>
          </div>
        )}
        {(activeTab === "dashboard" || activeTab === "scanner") && !hasActiveAccess && canAccessWorkspace && (
          <TrialStatusBanner
            available={trialScanAvailable}
            showStartScan={activeTab === "dashboard"}
            onStartScan={() => navigateTo("scanner")}
            onUpgrade={() => navigateTo("billing")}
          />
        )}
        {activeTab === "dashboard" && (
          <Suspense fallback={<div className="loading-state"><Loader2 className="icon spin" /> Loading dashboard…</div>}>
            <UserDashboard
              profile={profile}
              view={dashboardView}
              scans={history}
              activity={historyActivity}
              loading={historyLoading}
              error={historyError}
              hasActiveAccess={hasActiveAccess}
              trialScanAvailable={trialScanAvailable}
              trialScanUsed={trialScanUsed}
              canViewHistory={hasActiveAccess}
              onRefresh={() => fetchHistory(true)}
              onOpenScanner={() => navigateTo("scanner")}
              onOpenHistory={() => navigateTo("history")}
              onOpenBilling={() => navigateTo("billing")}
            />
          </Suspense>
        )}
        {activeTab === "scanner" && (
          <section className="scanner-page">
            <div className="page-heading">
              <div><p className="eyebrow">{scannerCopy.eyebrow}</p><h1>{scannerCopy.title}</h1>
                <p className="muted">{scannerCopy.description}</p></div>
              <div className="scan-count"><Activity className="icon" /><span><strong className="tabular">{Number(profile.scanCount) || 0}</strong> scans</span></div>
            </div>
            <div className={`scanner-grid${scanMode === "live" ? " scanner-grid-live" : ""}`}>
              <div className="scanner-controls">
                <div className="scan-mode-toggle" role="group" aria-label="Analysis input mode">
                  <button type="button"
                    className={`${scanMode === "screenshot" ? "active " : ""}${trialEnded ? "is-locked" : ""}`.trim()}
                    aria-pressed={scanMode === "screenshot"}
                    aria-disabled={trialEnded ? "true" : undefined}
                    disabled={scanning}
                    onClick={() => selectScanMode("screenshot")}>
                    <Upload className="icon" /> Upload Screenshot
                    {trialEnded && <Lock className="icon lock-icon" aria-hidden="true" />}
                  </button>
                  <button type="button"
                    className={`${scanMode === "live" ? "active " : ""}${trialEnded ? "is-locked" : ""}`.trim()}
                    aria-pressed={scanMode === "live"}
                    aria-disabled={trialEnded ? "true" : undefined}
                    disabled={scanning}
                    onClick={() => selectScanMode("live")}>
                    <CandlestickChart className="icon" /> Live Market
                    {trialEnded && <Lock className="icon lock-icon" aria-hidden="true" />}
                  </button>
                </div>
                {scanMode === "screenshot" ? (
                  <button type="button"
                    className={`upload-zone ${imagePreview ? "has-image " : ""}${trialEnded ? "is-locked" : ""}`.trim()}
                    aria-disabled={trialEnded ? "true" : undefined}
                    onClick={() => {
                      if (showTrialEndedNotice()) return;
                      fileInputRef.current?.click();
                    }}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => { event.preventDefault(); processFile(event.dataTransfer.files[0]); }}>
                    <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="visually-hidden"
                      onChange={(event) => processFile(event.target.files[0])} />
                    {trialEnded ? (
                      <span className="upload-prompt upload-prompt-locked">
                        <span className="upload-icon"><Lock aria-hidden="true" /></span>
                        <strong>Chart upload is locked</strong>
                        <span>Please upgrade your subscription, the trial is ended.</span>
                        <small>Choose a plan below to continue uploading charts.</small>
                      </span>
                    ) : imagePreview ? <img src={imagePreview} alt="Selected chart preview" /> : (
                      <span className="upload-prompt"><span className="upload-icon"><Upload /></span>
                        <strong>Choose a chart image</strong><span>Browse, drag and drop, or paste a chart</span>
                        <small>JPG, PNG, or WebP</small></span>
                    )}
                  </button>
                ) : (
                  <>
                    <div className="live-market-fields">
                      <label className="notes-field">
                        <span>Market <span className="muted">{liveMarkets.length} instruments</span></span>
                        <select
                          value={liveSymbol}
                          onChange={(event) => setLiveSymbol(event.target.value)}
                          aria-describedby="live-market-selection-note"
                        >
                          {liveMarketGroups.map(([category, items]) => (
                            <optgroup key={category} label={category}>
                              {items.map((market) => (
                                <option key={market.symbol} value={market.symbol}>
                                  {market.display}{market.name ? ` — ${market.name}` : ""}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                        <small className="muted" id="live-market-selection-note">
                          {selectedLiveMarket?.name || "Choose the market to analyze"}
                        </small>
                      </label>
                      <label className="notes-field">
                        <span>Timeframe</span>
                        <select value={liveResolution} onChange={(event) => setLiveResolution(event.target.value)}>
                          {LIVE_RESOLUTIONS.map((resolution) => (
                            <option key={resolution.value} value={resolution.value}>{resolution.label}</option>
                          ))}
                        </select>
                        <small className="muted">100 latest candles</small>
                      </label>
                    </div>
                    {liveSelectionChanged && !scanning && (
                      <p className="live-selection-hint" role="status">
                        Selection changed. Run Analyze market to update the chart.
                      </p>
                    )}
                  </>
                )}
                <label className="notes-field">
                  <span>Notes <span className="muted">(optional)</span></span>
                  <input value={notes} onChange={(event) => setNotes(event.target.value)}
                    placeholder="Pair, session, or market context…" />
                </label>
                <button type="button"
                  className={`button button-primary button-full scan-button${trialEnded ? " is-locked" : ""}`}
                  aria-disabled={trialEnded ? "true" : undefined}
                  onClick={runScan}
                  disabled={!trialEnded && ((scanMode === "screenshot" && !imagePayload) || scanning)}>
                  {scanning
                    ? <><Loader2 className="icon spin" /> Analyzing {scanMode === "live" ? "market" : "chart"}…</>
                    : trialEnded
                      ? <><Lock className="icon" aria-hidden="true" /> Analyze {scanMode === "live" ? "market" : "chart"}</>
                      : <><Sparkles className="icon" /> Analyze {scanMode === "live" ? "market" : "chart"}</>}
                </button>
                {scanError && <div className="inline-error">{scanError}</div>}
              </div>
              {scanMode === "live" ? (
                <div className="live-analysis-column">
                  <Suspense fallback={
                    <section className="live-chart-panel panel live-chart-library-loading" role="status">
                      <Loader2 className="icon spin" /> Loading chart…
                    </section>
                  }>
                    <LiveMarketChart
                      candles={liveMarket?.candles || []}
                      analysis={liveMarket?.analysis || null}
                      smc={liveMarket?.smc || liveMarket?.analysis?.smc || null}
                      loading={scanning && scanMode === "live"}
                      error={scanError}
                      symbol={liveMarket?.displaySymbol || getLiveMarketDisplay(liveSymbol, liveMarkets)}
                      resolution={liveMarket?.resolution || liveResolution}
                      provider={liveMarket?.provider || ""}
                      updatedAt={liveMarket?.updatedAt || ""}
                      latestCandleTime={liveMarket?.latestCandleTime ?? null}
                      marketStatus={liveMarket?.marketStatus || ""}
                      refreshing={liveRefreshing}
                      refreshError={liveMarket?.refreshError || ""}
                      theme={theme}
                    />
                  </Suspense>
                  <AnalysisPanel
                    result={liveMarket?.analysis || null}
                    outcome={liveMarket?.outcome || null}
                    outcomeReason={liveMarket?.outcomeReason || ""}
                    outcomeCheckedAt={liveMarket?.outcomeCheckedAt || null}
                    outcomeChecking={Boolean(liveMarket?.scanId && outcomeCheckingId === liveMarket.scanId)}
                    outcomeError={outcomeError}
                    entryAlert={liveMarket?.entryAlert || null}
                    onCheckOutcome={
                      hasActiveAccess && liveMarket?.scanId
                        ? () => checkScanOutcome(liveMarket.scanId)
                        : null
                    }
                  />
                  {liveMarket?.analysis && <TelegramScanLink />}
                  {showTrialUpgradeCard && (
                    <TrialUpgradeCard onUpgrade={() => navigateTo("billing")} />
                  )}
                </div>
              ) : (
                <div className="live-analysis-column">
                  <AnalysisPanel result={result} />
                  {result && <TelegramScanLink />}
                  {showTrialUpgradeCard && (
                    <TrialUpgradeCard onUpgrade={() => navigateTo("billing")} />
                  )}
                </div>
              )}
            </div>
            <EducationalDisclaimer />
          </section>
        )}

        {activeTab === "history" && hasActiveAccess && (
          <section className="history-page">
            <div className="page-heading">
              <div>
                <p className="eyebrow">YOUR ACTIVITY</p>
                <h1>Scan history</h1>
                <p className="muted">Review past chart analyses, setup outcomes, and entry-zone alerts.</p>
              </div>
              <div className="page-heading-actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => fetchHistory(true)}
                  disabled={historyLoading}
                >
                  {historyLoading ? <Loader2 className="icon spin" /> : <RefreshCw className="icon" />} Refresh
                </button>
                <button type="button" className="button button-primary" onClick={() => navigateTo("scanner")}>
                  <ScanLine className="icon" /> New scan
                </button>
              </div>
            </div>
            {historyError && <div className="inline-error">{historyError}</div>}
            {outcomeError && <div className="inline-error" role="alert">{outcomeError}</div>}
            {!history.length && !historyError ? (
              <div className="empty-state-panel panel">
                <span className="empty-state-icon"><History className="icon" /></span>
                <strong>No scans yet</strong>
                <p>Run your first live or screenshot analysis to see entries, outcomes, and alerts here.</p>
                <button type="button" className="button button-primary" onClick={() => navigateTo("scanner")}>
                  <ScanLine className="icon" /> Open chart scanner
                </button>
              </div>
            ) : (
              <div className="history-grid">{history.map((item) => (
                <article className="panel history-card" key={item.id}>
                  <div className="history-card-heading"><strong>{formatScanSymbol(item)} <span className="muted">{item.timeframe}</span></strong>
                    <span className={`signal-badge ${item.bias === "BULLISH" ? "bullish" : "bearish"}`}>{item.bias}</span></div>
                  <div className="history-levels">
                    <span className="trade-level trade-level-entry">Entry <strong className="tabular">{item.entryZone}</strong></span>
                    <span className="trade-level trade-level-stop">Stop loss <strong className="tabular">{item.stopLoss}</strong></span>
                    <span className="trade-level trade-level-target">Take profit 1 <strong className="tabular">{item.takeProfit1}</strong></span>
                    {item.takeProfit2 && <span className="trade-level trade-level-target">Take profit 2 <strong className="tabular">{item.takeProfit2}</strong></span>}
                    {item.takeProfit3 !== undefined && item.takeProfit3 !== null && item.takeProfit3 !== "" && (
                      <span className="trade-level trade-level-target">Take profit 3 <strong className="tabular">{item.takeProfit3}</strong></span>
                    )}
                  </div>
                  {hasTrackableOutcome(item) && (
                    <div className="history-outcome">
                      <div className="history-outcome-summary">
                        <OutcomeBadge status={item.outcome} />
                        {item.outcomeCheckedAt && (
                          <small className="muted">Checked {formatTimestamp(item.outcomeCheckedAt)}</small>
                        )}
                      </div>
                      {item.id && !isOutcomeFinal(item.outcome) && (
                        <button
                          type="button"
                          className="button button-secondary button-small outcome-check-button"
                          onClick={() => checkScanOutcome(item.id)}
                          disabled={outcomeCheckingId === item.id}
                        >
                          {outcomeCheckingId === item.id
                            ? <><Loader2 className="icon spin" /> Checking…</>
                            : "Check TP / SL"}
                        </button>
                      )}
                    </div>
                  )}
                  {hasTrackableOutcome(item) && item.outcomeReason && (
                    <p className="outcome-reason">{item.outcomeReason}</p>
                  )}
                  {item.entryAlert && (
                    <div className="history-entry-alert">
                      <span className={`entry-alert-badge entry-alert-${getEntryAlertTone(item.entryAlert.status)}`}>
                        {getEntryAlertLabel(item.entryAlert.status)}
                      </span>
                      {item.entryAlert.emailStatus === "sent" && (
                        <small className="muted">Email sent</small>
                      )}
                      {item.entryAlert.emailStatus === "failed" && (
                        <small className="entry-alert-email-failed">Email delivery failed</small>
                      )}
                    </div>
                  )}
                  {item.reasoning && (
                    <details className="history-description">
                      <summary>
                        <span className="description-closed">Show description</span>
                        <span className="description-open">Hide description</span>
                      </summary>
                      <p>{item.reasoning}</p>
                    </details>
                  )}
                  {item.createdAt && <small className="muted">{formatTimestamp(item.createdAt)}</small>}
                </article>
              ))}</div>
            )}
          </section>
        )}

        {activeTab === "billing" && (
          <Billing
            fbUser={fbUser}
            apiUrl={API_URL}
            onProfileRefresh={(force) => syncProfile(fbUser, { force: force === true })}
          />
        )}

        </main>
      </div>
      <footer className="app-footer">
        <span className="footer-brand">{brand.name} <span>·</span> {footer.appTagline}</span>
        <nav className="social-links" aria-label="Social media">
          {links.instagram && (
            <a className="social-icon" href={links.instagram} target="_blank" rel="noreferrer" title="Instagram" aria-label={`${brand.name} on Instagram`}><Instagram /></a>
          )}
          {links.facebook && (
            <a className="social-icon" href={links.facebook} target="_blank" rel="noreferrer" title="Facebook" aria-label={`${brand.name} on Facebook`}><Facebook /></a>
          )}
          {links.tiktok && (
            <a className="social-icon" href={links.tiktok} target="_blank" rel="noreferrer" title="TikTok" aria-label={`${brand.name} on TikTok`}><Music2 /></a>
          )}
          {links.youtube && (
            <a className="social-icon" href={links.youtube} target="_blank" rel="noreferrer" title="YouTube" aria-label={`${brand.name} on YouTube`}><Youtube /></a>
          )}
          {links.telegram && (
            <a className="social-icon telegram-social" href={links.telegram} target="_blank" rel="noopener noreferrer" title="Telegram" aria-label={`Join ${brand.communityName} on Telegram`}>
              <Send />
            </a>
          )}
          {links.whatsapp && (
            <a className="social-icon whatsapp-social" href={links.whatsapp} target="_blank" rel="noreferrer" title="WhatsApp" aria-label={`Contact ${brand.name} on WhatsApp`}>
              <WhatsAppLogo />
            </a>
          )}
        </nav>
      </footer>
      <KodaAssistant fbUser={fbUser} apiUrl={API_URL} />
      <SupportChatWidget fbUser={fbUser} apiUrl={API_URL} raised />
      <InstallAppBanner raised />
      {trialPaywallOpen && !hasActiveAccess && (
        <TrialPaywallPrompt
          onDismiss={() => setTrialPaywallOpen(false)}
          onUpgrade={() => {
            setTrialPaywallOpen(false);
            navigateTo("billing");
          }}
        />
      )}
    </div>
  );
}

function ThemeButton({ theme, toggleTheme, compact = false }) {
  const Icon = theme === "dark" ? Sun : Moon;
  return (
    <button className={`theme-toggle ${compact ? "theme-toggle-compact" : ""}`}
      onClick={toggleTheme} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
      title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}>
      <Icon className="icon" />{!compact && <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>}
    </button>
  );
}

function AuthDialog({
  open,
  isRegister,
  forgotPassword,
  resetEmailSent,
  resetLoading,
  email,
  password,
  error,
  selectedPlanName,
  theme,
  toggleTheme,
  onClose,
  onEmailChange,
  onPasswordChange,
  onSubmit,
  onGoogleAuth,
  googleAuthLoading,
  onPasswordReset,
  onForgotPassword,
  onBackToSignIn,
  onToggleMode,
}) {
  const { brand } = useSiteSettings();
  useEffect(() => {
    if (!open) return undefined;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") onClose();
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  if (!open) return null;

  const title = forgotPassword
    ? "Reset your password"
    : isRegister
      ? "Create your account"
      : "Welcome back";

  return (
    <div
      className="auth-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="auth-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-dialog-title"
      >
        <button type="button" className="auth-dialog-close" onClick={onClose} aria-label="Close sign-in dialog">
          <X className="icon" />
        </button>
        <img className="auth-logo" src="/logo.png" alt={brand.name} />
        <h1 id="auth-dialog-title">{title}</h1>
        <p className="muted auth-subtitle">
          {forgotPassword
            ? "Enter your account email and we’ll send a reset link."
            : isRegister
              ? "Create an account to continue to secure plan checkout."
              : `Sign in to continue to your ${brand.name} workspace.`}
        </p>
        {isRegister && selectedPlanName && !forgotPassword && (
          <div className="auth-selected-plan">
            <span>Selected plan</span><strong>{selectedPlanName}</strong>
          </div>
        )}
        {error && <div className="inline-error" role="alert">{error}</div>}
        {resetEmailSent && (
          <div className="inline-success" role="status">
            If an account exists for <strong>{email.trim()}</strong>, password reset instructions have been sent.
          </div>
        )}
        {forgotPassword ? (
          <>
            <form onSubmit={onPasswordReset} className="auth-form">
              <label>Email
                <input
                  type="email"
                  required
                  autoComplete="email"
                  autoFocus
                  value={email}
                  onChange={(event) => onEmailChange(event.target.value)}
                  placeholder="trader@example.com"
                />
              </label>
              <button type="submit" className="button button-primary button-full" disabled={resetLoading}>
                {resetLoading ? <><Loader2 className="icon spin" /> Sending reset link…</> : "Send reset link"}
              </button>
            </form>
            <p className="auth-switch">
              Remembered your password? <button type="button" onClick={onBackToSignIn}>Back to sign in</button>
            </p>
          </>
        ) : (
          <>
            <form onSubmit={onSubmit} className="auth-form">
              <label>Email
                <input
                  type="email"
                  required
                  autoComplete="email"
                  autoFocus
                  value={email}
                  onChange={(event) => onEmailChange(event.target.value)}
                  placeholder="trader@example.com"
                />
              </label>
              <label>Password
                <input
                  type="password"
                  required
                  autoComplete={isRegister ? "new-password" : "current-password"}
                  value={password}
                  onChange={(event) => onPasswordChange(event.target.value)}
                  placeholder="Enter your password"
                />
              </label>
              {!isRegister && (
                <button type="button" className="forgot-password-link" onClick={onForgotPassword}>
                  Forgot password?
                </button>
              )}
              <button type="submit" className="button button-primary button-full">
                {isRegister ? "Create account" : "Sign in"}
              </button>
            </form>
            <div className="auth-divider"><span />or<span /></div>
            <button type="button" onClick={onGoogleAuth} disabled={googleAuthLoading}
              className="button button-secondary button-full google-auth-button">
              {googleAuthLoading ? <><Loader2 className="icon spin" /> Opening Google sign-in…</> : <><GoogleLogo /> Continue with Google</>}
            </button>
            <p className="auth-switch">
              {isRegister ? "Already have an account?" : "Need an account?"}{" "}
              <button type="button" onClick={onToggleMode}>{isRegister ? "Sign in" : "Register"}</button>
            </p>
          </>
        )}
        <ThemeButton theme={theme} toggleTheme={toggleTheme} />
      </section>
    </div>
  );
}

function TrialStatusBanner({ available, showStartScan = false, onStartScan, onUpgrade }) {
  const { brand } = useSiteSettings();
  return (
    <section className={`trial-status-banner ${available ? "available" : "used"}`} aria-label="Free trial status">
      <span className="trial-status-icon" aria-hidden="true">
        {available ? <Sparkles /> : <Lock />}
      </span>
      <div className="trial-status-copy">
        <p className="trial-status-kicker">{available ? "FREE TRIAL" : "TRIAL COMPLETE"}</p>
        <h2>{available ? "1 Free Trial Scan Available" : "Free trial scan used"}</h2>
        <p>
          {available
            ? `Run one full chart analysis and preview how ${brand.name} scans the market.`
            : "Upgrade with MTN MoMo or Binance to keep scanning and unlock your full workspace."}
        </p>
      </div>
      <div className="trial-status-actions">
        {available ? (
          showStartScan && (
            <button type="button" className="button button-primary" onClick={onStartScan}>
              Start free scan <ArrowRight className="icon" />
            </button>
          )
        ) : (
          <button type="button" className="button button-primary" onClick={onUpgrade}>
            Upgrade subscription <ArrowRight className="icon" />
          </button>
        )}
      </div>
    </section>
  );
}

function TrialUpgradeCard({ onUpgrade }) {
  const { scanner } = useSiteSettings();
  return (
    <section className="trial-upgrade-card" aria-label="Upgrade to continue scanning">
      <div className="trial-upgrade-heading">
        <span className="trial-upgrade-icon" aria-hidden="true"><Lock /></span>
        <div>
          <p className="trial-upgrade-kicker">FREE TRIAL COMPLETE</p>
          <h3>{scanner.trialUpgradeTitle}</h3>
        </div>
      </div>
      <p className="trial-upgrade-copy">{scanner.trialUpgradeDescription}</p>
      <div className="trial-upgrade-methods" aria-label="Accepted payment methods">
        <span>MTN MoMo</span>
        <span>Binance</span>
      </div>
      <button type="button" className="button button-primary button-full" onClick={onUpgrade}>
        Upgrade subscription <ArrowRight className="icon" />
      </button>
      <TelegramInlineLink />
    </section>
  );
}

function TrialPaywallPrompt({ onUpgrade, onDismiss }) {
  const { scanner } = useSiteSettings();
  useEffect(() => {
    const closeOnEscape = (event) => {
      if (event.key === "Escape") onDismiss?.();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onDismiss]);

  return (
    <div
      className="trial-paywall-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onDismiss?.();
      }}
    >
      <section
        className="trial-paywall-prompt"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="trial-ended-title"
        aria-describedby="trial-ended-message"
      >
        <button
          type="button"
          className="trial-paywall-close"
          onClick={onDismiss}
          aria-label="Close upgrade notice"
        >
          <X className="icon" />
        </button>
        <span className="trial-paywall-icon" aria-hidden="true"><Lock /></span>
        <p className="trial-paywall-kicker">TRIAL ENDED</p>
        <h3 id="trial-ended-title">{scanner.paywallTitle}</h3>
        <p className="trial-paywall-message" id="trial-ended-message">
          {scanner.paywallMessage}
        </p>
        <div className="trial-paywall-methods" aria-label="Accepted payment methods">
          <span>MTN MoMo</span>
          <span>Binance</span>
        </div>
        <button
          type="button"
          className="button button-primary button-full"
          onClick={onUpgrade}
          autoFocus
        >
          Upgrade subscription <ArrowRight className="icon" />
        </button>
        <TelegramInlineLink />
      </section>
    </div>
  );
}

function TelegramScanLink() {
  const { links, scanner } = useSiteSettings();
  if (!links.telegram) return null;
  return (
    <a
      className="telegram-result-link"
      href={links.telegram}
      target="_blank"
      rel="noopener noreferrer"
    >
      <Send className="icon" aria-hidden="true" />
      <span>{scanner.telegramLinkLabel}</span>
    </a>
  );
}

function TelegramInlineLink() {
  const { links, scanner } = useSiteSettings();
  if (!links.telegram) return null;
  return (
    <a
      className="telegram-inline-link"
      href={links.telegram}
      target="_blank"
      rel="noopener noreferrer"
    >
      <Send className="icon" aria-hidden="true" />
      <span>{scanner.telegramLinkLabel}</span>
    </a>
  );
}

function EducationalDisclaimer() {
  const { scanner } = useSiteSettings();
  return (
    <p className="disclaimer">
      <strong>{scanner.disclaimerTitle}</strong> {scanner.disclaimer}
    </p>
  );
}

function formatTimestamp(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function AnalysisPanel({
  result,
  outcome = null,
  outcomeReason = "",
  outcomeCheckedAt = null,
  outcomeChecking = false,
  outcomeError = "",
  onCheckOutcome = null,
  entryAlert = null,
}) {
  if (!result) {
    return <section className="analysis-panel panel">
      <div className="analysis-empty"><CandlestickChart /><strong>Analysis appears here</strong>
        <span>Choose a screenshot or live market data to see the chart breakdown.</span></div>
    </section>;
  }
  const activeOutcome = outcome || result.outcome || null;
  const smcOrderType = result.smc?.orderType;
  const hasTrackedOutcome = Boolean(activeOutcome && smcOrderType !== "NO_SETUP");
  const canCheckOutcome = Boolean(
    onCheckOutcome &&
    hasTrackedOutcome &&
    !isOutcomeFinal(activeOutcome)
  );
  return (
    <section className="analysis-panel panel">
      <div className="analysis-heading">
        <div><p className="eyebrow">CHART ANALYSIS</p><h2>{formatScanSymbol(result)} <span>{result.timeframe}</span></h2>
          <p className="muted">Structure: {result.trend}</p>
          <span className="analysis-confidence"><span>Confidence</span><strong>{result.confidence ?? "—"}</strong></span>
        </div>
        <span className={`signal-badge ${result.bias === "BULLISH" ? "bullish" : result.bias === "BEARISH" ? "bearish" : "neutral"}`}>{result.bias}</span>
      </div>
      <div className="level-grid">
        <LevelBox label="Entry zone" value={result.entryZone} tone="entry" />
        <LevelBox label="Stop loss" value={result.stopLoss} tone="stop" />
        <LevelBox label="Take profit 1" value={result.takeProfit1} tone="target" />
        <LevelBox label="Take profit 2" value={result.takeProfit2} tone="target" />
        {result.takeProfit3 !== undefined && result.takeProfit3 !== null && result.takeProfit3 !== "" && (
          <LevelBox label="Take profit 3" value={result.takeProfit3} tone="target" />
        )}
      </div>
      {result.topDown && <TopDownSummary topDown={result.topDown} />}
      {result.smc && <SmcSummary smc={result.smc} />}
      {hasTrackedOutcome && (
        <div className="outcome-panel">
          <div className="outcome-panel-heading">
            <div className="outcome-panel-title">
              <h3>Setup outcome</h3>
              <OutcomeBadge status={activeOutcome} />
            </div>
            {canCheckOutcome && (
              <button
                type="button"
                className="button button-secondary button-small outcome-check-button"
                onClick={onCheckOutcome}
                disabled={outcomeChecking}
              >
                {outcomeChecking
                  ? <><Loader2 className="icon spin" /> Checking…</>
                  : "Check TP / SL"}
              </button>
            )}
          </div>
          {outcomeReason && <p className="outcome-reason">{outcomeReason}</p>}
          {outcomeCheckedAt && (
            <small className="muted outcome-checked-at">Last checked {formatTimestamp(outcomeCheckedAt)}</small>
          )}
          {outcomeError && <div className="inline-error" role="alert">{outcomeError}</div>}
        </div>
      )}
      <EntryAlertPanel entryAlert={entryAlert} />
      <div className="analysis-section"><h3>Patterns & liquidity</h3>
        <div className="pattern-list">{result.patterns?.map((pattern, index) => <span key={`${pattern}-${index}`}>{pattern}</span>)}</div></div>
      <div className="analysis-section"><h3>Analyst breakdown</h3><p className="reasoning">{result.reasoning}</p></div>
    </section>
  );
}

function OutcomeBadge({ status }) {
  const normalised = status || "PENDING";
  return (
    <span className={`outcome-badge outcome-${getOutcomeTone(normalised)}`}>
      {formatOutcomeLabel(normalised)}
    </span>
  );
}

function getEntryAlertPresentation(status) {
  switch (status) {
    case "watching":
    case "pending":
      return { label: "Watching entry zone", tone: "watching" };
    case "entered":
      return { label: "Entry zone reached", tone: "entered" };
    case "invalidated":
      return { label: "Invalidated", tone: "invalidated" };
    case "expired":
      return { label: "Expired", tone: "expired" };
    case "cancelled":
      return { label: "Cancelled", tone: "cancelled" };
    case "unavailable":
      return { label: "Email alert unavailable", tone: "unavailable" };
    default:
      return { label: "Entry alert", tone: "watching" };
  }
}

function getEntryAlertTone(status) {
  return getEntryAlertPresentation(status).tone;
}

function getEntryAlertLabel(status) {
  return getEntryAlertPresentation(status).label;
}

function formatEntryAlertEmail(alert) {
  switch (alert?.emailStatus) {
    case "sent":
      return alert.emailSentAt
        ? `Email sent ${formatTimestamp(alert.emailSentAt)}`
        : "Email sent";
    case "pending":
      return "Email alert armed";
    case "failed":
      return "Email delivery failed";
    case "not_sent":
      return "Email not sent";
    default:
      return "";
  }
}

function formatEntryAlertPrice(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "—";
  return String(Number(numeric.toPrecision(10)));
}

function EntryAlertPanel({ entryAlert }) {
  if (!entryAlert) return null;
  const { label, tone } = getEntryAlertPresentation(entryAlert.status);
  const emailText = formatEntryAlertEmail(entryAlert);
  const hasEntryRange =
    entryAlert.entryLow !== null &&
    entryAlert.entryLow !== undefined &&
    entryAlert.entryHigh !== null &&
    entryAlert.entryHigh !== undefined;
  const entryLowValue = Number(entryAlert.entryLow);
  const entryHighValue = Number(entryAlert.entryHigh);
  const entryRangeText = Number.isFinite(entryLowValue) && Number.isFinite(entryHighValue)
    ? (entryHighValue !== entryLowValue
      ? `${formatEntryAlertPrice(entryLowValue)} – ${formatEntryAlertPrice(entryHighValue)}`
      : formatEntryAlertPrice(entryLowValue))
    : "";
  return (
    <div className={`entry-alert-panel entry-alert-panel-${tone}`}>
      <div className="entry-alert-panel-heading">
        <div className="entry-alert-panel-title">
          <h3>Entry-zone alert</h3>
          <span className={`entry-alert-badge entry-alert-${tone}`}>{label}</span>
        </div>
        {emailText && <span className="entry-alert-email">{emailText}</span>}
      </div>
      {entryAlert.reason && <p className="entry-alert-reason">{entryAlert.reason}</p>}
      <div className="entry-alert-meta">
        {hasEntryRange && entryRangeText && (
          <span>Entry zone <strong className="tabular">{entryRangeText}</strong></span>
        )}
        {entryAlert.triggerPrice !== null && entryAlert.triggerPrice !== undefined && (
          <span>Trigger <strong className="tabular">{formatEntryAlertPrice(entryAlert.triggerPrice)}</strong></span>
        )}
        {entryAlert.lastPrice !== null && entryAlert.lastPrice !== undefined && (
          <span>Last price <strong className="tabular">{formatEntryAlertPrice(entryAlert.lastPrice)}</strong></span>
        )}
        {entryAlert.triggeredAt && (
          <span>Triggered <strong>{formatTimestamp(entryAlert.triggeredAt)}</strong></span>
        )}
      </div>
      {entryAlert.error && <div className="inline-error" role="alert">{entryAlert.error}</div>}
    </div>
  );
}

function SmcSummary({ smc }) {
  if (!smc) return null;
  const formatNumber = (value) => {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? String(numeric) : "—";
  };
  const formatZone = (zone) => {
    if (!zone || !Number.isFinite(Number(zone.low)) || !Number.isFinite(Number(zone.high))) return "—";
    return `${formatNumber(zone.low)} – ${formatNumber(zone.high)}`;
  };
  const formatEvent = (event) => {
    if (!event) return "—";
    const direction = event.direction === "BEARISH" ? "bearish" : "bullish";
    return `${event.type || event.label || "BOS"} ${direction} @ ${formatNumber(event.level)}`;
  };
  const orderLabel = {
    BUY_LIMIT: "Buy limit",
    SELL_LIMIT: "Sell limit",
    NO_SETUP: "No setup",
  }[smc.orderType] || smc.orderType || "—";
  const riskReward = smc.riskReward;
  return (
    <div className="smc-summary">
      <h3>Smart Money Concepts</h3>
      <div className="smc-fact-grid">
        <span><small>Order</small><strong>{orderLabel}</strong></span>
        <span><small>Structure</small><strong>{smc.structure || "—"}</strong></span>
        <span><small>Last BOS</small><strong>{formatEvent(smc.lastBos)}</strong></span>
        <span><small>Last CHoCH</small><strong>{formatEvent(smc.choch)}</strong></span>
        <span><small>Order block</small><strong className="tabular">{formatZone(smc.orderBlock)}</strong></span>
        <span><small>FVG</small><strong className="tabular">{formatZone(smc.fvg)}</strong></span>
        <span><small>Entry range</small><strong className="tabular">{formatZone(smc.entryRange)}</strong></span>
        {smc.liquiditySweep && (
          <span>
            <small>Liquidity sweep</small>
            <strong>{smc.liquiditySweep.type === "SWEEP_HIGH" ? "Above" : "Below"} {formatNumber(smc.liquiditySweep.level)}</strong>
          </span>
        )}
        <span>
          <small>Risk / reward</small>
          <strong>{riskReward ? `1:${riskReward.ratioTp1} / 1:${riskReward.ratioTp2}` : "—"}</strong>
        </span>
      </div>
      {smc.invalidationRule && <p className="smc-rule">{smc.invalidationRule}</p>}
    </div>
  );
}

function TopDownSummary({ topDown }) {
  if (!topDown?.layers?.length) return null;
  const decision = topDown.decision || "WAIT";
  const tone = decision === "TRADE" ? "bullish" : decision === "NO TRADE" ? "bearish" : "neutral";
  const score = topDown.score || {};
  const risk = topDown.risk || {};
  const aggressive = topDown.aggressiveEntry;
  const pending = topDown.pendingEntry;
  const sweep = topDown.liquiditySweep;
  const news = topDown.newsRisk;
  const market = topDown.marketContext;
  const liquidityLevels = topDown.liquidityLevels || [];
  const formatPrice = (value) => {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? String(Number(numeric.toPrecision(10))) : "—";
  };
  const aggressiveRange = aggressive &&
    Number.isFinite(Number(aggressive.entryLow)) &&
    Number.isFinite(Number(aggressive.entryHigh))
    ? `${formatPrice(aggressive.entryLow)} – ${formatPrice(aggressive.entryHigh)}`
    : "—";
  return (
    <div className="top-down-summary">
      <div className="top-down-heading">
        <div className="top-down-title">
          <h3>Top-down analysis</h3>
          <span className={`signal-badge ${tone}`}>{decision}</span>
        </div>
        <span className="top-down-score">
          {score.passed ?? 0}/{score.total ?? 0} checks · {score.percent ?? 0}% confluence
        </span>
      </div>
      <div className="top-down-timeframes">
        {(topDown.timeframes || []).map((item) => (
          <span key={item.resolution} className={item.available === false ? "td-timeframe td-timeframe-missing" : "td-timeframe"}>
            <small>{item.label}</small>
            <strong>{item.available === false ? "No data" : item.structure}</strong>
          </span>
        ))}
      </div>
      {sweep && (
        <div className="td-sweep-row">
          <span className={`td-sweep-badge td-sweep-${sweep.direction === "BULLISH" ? "bullish" : "bearish"}`}>
            {sweep.type === "SWEEP_HIGH" ? "Sweep high" : "Sweep low"}
          </span>
          <span>
            {sweep.label} liquidity swept {sweep.type === "SWEEP_HIGH" ? "above" : "below"}{" "}
            <strong className="tabular">{formatPrice(sweep.level)}</strong> and reclaimed at{" "}
            <strong className="tabular">{formatPrice(sweep.close)}</strong>
            {sweep.nearLevel ? <> near <strong>{sweep.nearLevel}</strong></> : null}.
          </span>
        </div>
      )}
      {market && (
        <div className={`td-market-row td-market-${market.session?.quality || "unknown"}`}>
          <span className="td-market-badge">{market.session?.label || "Session"}</span>
          <span>{market.session?.summary}</span>
          {market.volatility?.available ? (
            <span
              className={`td-market-vol td-market-vol-${market.volatility.regime}`}
              title={market.volatility.summary}
            >
              ATR {market.volatility.regime} · {market.volatility.percentile}th
            </span>
          ) : null}
        </div>
      )}
      {news && (
        <div className={`td-news-row td-news-${news.status}`}>
          <span className="td-news-badge">News</span>
          <span>{news.summary}</span>
        </div>
      )}
      {liquidityLevels.length > 0 && (
        <div className="td-liquidity">
          <div className="td-liquidity-heading">
            <h3>Liquidity map</h3>
            <span className="td-liquidity-hint">Above = buy-side, below = sell-side</span>
          </div>
          <div className="td-liquidity-list">
            {liquidityLevels.map((level) => (
              <div key={level.id} className={`td-liquidity-row${level.swept ? " td-liquidity-swept" : ""}`}>
                <span className={`td-liq-side td-liq-${level.side}`}>{level.side === "above" ? "Above" : "Below"}</span>
                <strong>{level.label}</strong>
                <span className="tabular">{formatPrice(level.price)}</span>
                {level.swept && <span className="td-liq-swept">Swept</span>}
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="top-down-layers">
        {(topDown.layers || []).map((layer) => (
          <div key={layer.id} className={`td-layer td-layer-${layer.status}`}>
            <div className="td-layer-heading">
              <strong>{layer.title}</strong>
              <span className={`td-layer-status td-status-${layer.status}`}>{layer.status}</span>
            </div>
            <small className="td-layer-timeframe">{layer.timeframe}</small>
            <p>{layer.summary}</p>
          </div>
        ))}
      </div>
      <div className="top-down-checklist">
        <h3>Pre-trade checklist</h3>
        <ul>
          {(topDown.checklist || []).map((item) => (
            <li key={item.id} className={item.manual ? "td-check-manual" : item.passed ? "td-check-pass" : "td-check-fail"}>
              <span aria-hidden="true">{item.manual ? "•" : item.passed ? "✓" : "✕"}</span>
              <div><strong>{item.label}</strong><small>{item.detail}</small></div>
            </li>
          ))}
        </ul>
      </div>
      {decision === "WAIT" && (
        <div className={`top-down-aggressive ${aggressive ? "td-aggressive-ready" : ""}`}>
          <div className="top-down-aggressive-heading">
            <h3>Aggressive entry (5m)</h3>
            {aggressive && (
              <span className={`signal-badge ${aggressive.direction === "BULLISH" ? "bullish" : "bearish"}`}>
                {aggressive.direction} · {aggressive.timeframe}
              </span>
            )}
          </div>
          {aggressive ? (
            <>
              <div className="td-aggressive-levels">
                <span>Entry zone <strong className="tabular">{aggressiveRange}</strong></span>
                <span>Stop loss <strong className="tabular">{formatPrice(aggressive.stopLoss)}</strong></span>
                <span>TP1 <strong className="tabular">{formatPrice(aggressive.takeProfit1)}</strong></span>
                <span>TP2 <strong className="tabular">{formatPrice(aggressive.takeProfit2)}</strong></span>
                <span>Risk/reward <strong>1:{aggressive.ratioTp1} / 1:{aggressive.ratioTp2}</strong></span>
              </div>
              <p className="td-aggressive-trigger">Trigger: <strong>{aggressive.trigger}</strong></p>
              <p className="td-aggressive-note">{aggressive.note}</p>
            </>
          ) : (
            <p className="td-aggressive-note muted">{topDown.aggressiveEntryReason || "No aligned 5m trigger yet."}</p>
          )}
        </div>
      )}
      {pending && pending.source !== "5M_AGGRESSIVE" && (
        <div className="td-pending">
          <div className="top-down-aggressive-heading">
            <h3>Pending entry ({pending.timeframe})</h3>
            <span className={`signal-badge ${pending.direction === "BULLISH" ? "bullish" : "bearish"}`}>
              {pending.direction} · {pending.source === "HTF_POI" ? "HTF POI" : "Entry POI"}
            </span>
          </div>
          <div className="td-aggressive-levels">
            <span>Entry zone <strong className="tabular">{formatPrice(pending.entryLow)} – {formatPrice(pending.entryHigh)}</strong></span>
            <span>Stop loss <strong className="tabular">{formatPrice(pending.stopLoss)}</strong></span>
            <span>TP1 <strong className="tabular">{formatPrice(pending.takeProfit1)}</strong></span>
            <span>TP2 <strong className="tabular">{formatPrice(pending.takeProfit2)}</strong></span>
            <span>Risk/reward <strong>1:{pending.ratioTp1} / 1:{pending.ratioTp2}</strong></span>
          </div>
          <p className="td-pending-note">{pending.note}</p>
          {pending.invalidationRule && <p className="td-pending-note muted">{pending.invalidationRule}</p>}
        </div>
      )}
      <div className="top-down-risk">
        <span>Risk per trade <strong>{(risk.perTradeRiskPercent?.min ?? 0.5)}–{(risk.perTradeRiskPercent?.max ?? 1)}%</strong></span>
        <span>Minimum RR <strong>1:2</strong></span>
        <span>Breakeven <strong>after TP1</strong></span>
        {risk.ratioToHtfTarget !== null && risk.ratioToHtfTarget !== undefined && (
          <span>To HTF target <strong className="tabular">1:{risk.ratioToHtfTarget}</strong></span>
        )}
      </div>
    </div>
  );
}

function LevelBox({ label, value, tone }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(String(value ?? ""));
    } catch (error) {
      logFrontendError("Could not copy price level", error);
    }
  };
  return <div className={`level-box level-box-${tone}`}><span>{label}</span><strong className="tabular">{value || "—"}</strong>
    <button className="icon-button" onClick={copy} title={`Copy ${label}`} aria-label={`Copy ${label}`}><Copy className="icon" /></button></div>;
}

function GoogleLogo() {
  return (
    <svg className="google-logo" viewBox="0 0 48 48" role="img" aria-label="Google">
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.14-3.09-.4-4.55H24v9.02h12.9c-.58 2.96-2.27 5.47-4.79 7.16l7.73 6c4.52-4.18 7.14-10.33 7.14-17.63z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.15 15.9-5.82l-7.73-6c-2.15 1.44-4.9 2.3-8.17 2.3-6.28 0-11.6-4.24-13.5-9.94l-7.99 6.16C6.45 42.07 14.6 48 24 48z" />
      <path fill="#FBBC05" d="M10.5 28.54a14.5 14.5 0 0 1 0-9.08l-7.99-6.16a24 24 0 0 0 0 21.4l7.99-6.16z" />
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.6 0 6.45 5.93 2.51 14.46l7.99 6.16C12.4 14.92 17.72 9.5 24 9.5z" />
    </svg>
  );
}

function WhatsAppLogo() {
  return <svg className="whatsapp-logo" viewBox="0 0 24 24" role="img" aria-label="WhatsApp">
    <path fill="currentColor" d="M12.04 2a9.87 9.87 0 0 0-8.5 14.89L2 22l5.24-1.37A9.93 9.93 0 1 0 12.04 2Zm0 18.08a8.17 8.17 0 0 1-4.17-1.14l-.3-.18-3.1.81.83-3.02-.2-.31a8.18 8.18 0 1 1 6.94 3.84Zm4.49-6.13c-.25-.12-1.48-.73-1.71-.81-.23-.08-.4-.12-.57.12-.17.25-.65.81-.8.98-.14.16-.29.18-.54.06-.25-.13-1.05-.39-2-.1-.74-.67-1.23-1.5-1.37-1.75-.15-.25-.02-.38.11-.5.11-.11.25-.29.38-.43.13-.15.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.36-.77-1.86-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.23.25-.87.85-.87 2.08s.89 2.42 1.01 2.59c.13.16 1.75 2.67 4.24 3.74.59.25 1.05.4 1.4.51.59.19 1.13.16 1.55.1.47-.07 1.48-.61 1.69-1.2.21-.59.21-1.1.15-1.2-.06-.1-.23-.16-.48-.28Z" />
  </svg>;
}
