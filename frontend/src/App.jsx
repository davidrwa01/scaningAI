import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
} from "firebase/auth";
import { auth, googleProvider } from "./firebase";
import { useTheme } from "./ThemeProvider";
import { getFriendlyAuthError, getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";
import Billing from "./Billing.jsx";
import WaitingApprovalPage from "./WaitingApprovalPage.jsx";
import KodaAssistant from "./KodaAssistant.jsx";
import LandingPage from "./LandingPage.jsx";
import usePageSeo from "./usePageSeo.js";
import { SUBSCRIPTION_PLANS } from "./marketingContent.js";
import {
  Activity,
  CandlestickChart,
  Copy,
  CreditCard,
  Facebook,
  History,
  Instagram,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Moon,
  ScanLine,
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
const API_URL = (
  __VERCEL_API_PROXY__
    ? ""
    : import.meta.env.VITE_API_URL ||
      (import.meta.env.DEV ? "http://localhost:5000" : "")
).replace(/\/+$/, "");

export default function App() {
  const { theme, toggleTheme } = useTheme();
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
  const [imagePreview, setImagePreview] = useState(null);
  const [imagePayload, setImagePayload] = useState(null);
  const [notes, setNotes] = useState("");
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState(null);
  const [scanError, setScanError] = useState("");
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [selectedPlanName, setSelectedPlanName] = useState("");
  const fileInputRef = useRef(null);

  const syncProfile = async (user) => {
    setAuthLoading(true);
    try {
      const token = await user.getIdToken(true);
      const response = await fetch(`${API_URL}/api/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) {
        const profileError = new Error(data.error || `Profile request failed (${response.status}).`);
        logFrontendError("Profile sync failed", profileError);
        setProfile(null);
        setAuthError(getFriendlyErrorMessage(profileError, "We couldn't load your account. Please try again."));
        return;
      }
      setAuthError("");
      setProfile(data.user);
    } catch (error) {
      logFrontendError("Profile sync failed", error);
      setProfile(null);
      setAuthError(getFriendlyErrorMessage(error, "We couldn't load your account. Please try again."));
    } finally {
      setAuthLoading(false);
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFbUser(user);
      setActiveTab("dashboard");
      setDashboardView("overview");
      setSidebarOpen(false);
      if (user) {
        setAuthModalOpen(false);
        setSelectedPlanName("");
        setPassword("");
        syncProfile(user);
      } else {
        setProfile(null);
        setAuthLoading(false);
      }
    });
    return () => unsubscribe();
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
      syncProfile(fbUser);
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

  const hasActiveSubscription = (userProfile) => {
    if (userProfile?.role === "admin") return true;
    const expiresAt = userProfile?.subscriptionExpiresAt
      ? Date.parse(userProfile.subscriptionExpiresAt)
      : NaN;
    return userProfile?.role === "user" &&
      userProfile.isApproved === true &&
      (userProfile.manualAccess === true ||
        (Number.isFinite(expiresAt) && expiresAt > Date.now()));
  };

  const processFile = (file) => {
    if (!file) return;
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
      if (activeTab !== "scanner" || !hasActiveSubscription(profile)) return;
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) processFile(item.getAsFile());
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [activeTab, profile]);

  const runScan = async () => {
    if (!imagePayload || !fbUser) return;
    setScanning(true);
    setScanError("");
    try {
      const token = await fbUser.getIdToken();
      const response = await fetch(`${API_URL}/api/scan`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          imageBase64: imagePayload.base64,
          mimeType: imagePayload.mimeType,
          notes,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Scan failed.");
      setResult(data.analysis);
      setProfile((current) => current ? {
        ...current,
        scanCount: (Number(current.scanCount) || 0) + 1,
        lastScanAt: new Date().toISOString(),
      } : current);
    } catch (error) {
      logFrontendError("Chart analysis failed", error);
      setScanError(getFriendlyErrorMessage(error, "Analysis could not be completed. Please try again."));
    } finally {
      setScanning(false);
    }
  };

  const fetchHistory = async () => {
    if (!fbUser) return;
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const token = await fbUser.getIdToken();
      const response = await fetch(`${API_URL}/api/history`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load scan history.");
      setHistory(data.scans);
    } catch (error) {
      logFrontendError("Failed to fetch scan history", error);
      setHistoryError(getFriendlyErrorMessage(error, "Scan history couldn't be loaded. Please try again."));
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if ((activeTab === "dashboard" || activeTab === "history") && hasActiveSubscription(profile)) {
      fetchHistory();
    }
  }, [activeTab, profile, fbUser]);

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
    setAuthError("");
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      logFrontendError("Google sign-in failed", error);
      setAuthError(getFriendlyAuthError(error, "google"));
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

  const navigateDashboard = (view) => {
    setActiveTab("dashboard");
    setDashboardView(view);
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
      : !hasActiveSubscription(profile)
        ? {
          title: "Smart-Korafx | Subscription",
          description: "Manage your Smart-Korafx subscription and account access.",
        }
        : {
          title: `Smart-Korafx | ${activeTab === "admin" ? "Admin" : activeTab === "billing" ? "Plans & Billing" : activeTab === "history" ? "Scan History" : activeTab === "scanner" ? "Chart Scanner" : "Dashboard"}`,
          description: "AI-assisted Forex and synthetic index chart analysis with Smart-Korafx.",
        };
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
      </>
    );
  }

  if (!profile) {
    return (
      <div className="auth-screen">
        <section className="auth-panel profile-sync-panel">
          <img className="auth-logo" src="/logo.png" alt="SMART-KORAFX" />
          <h1>Connect to your account</h1>
          <p className="muted auth-subtitle">Your sign-in succeeded, but the workspace profile is not available yet.</p>
          {authError && <div className="inline-error">{authError}</div>}
          <div className="auth-retry">
            <button className="button button-primary button-full" onClick={() => syncProfile(fbUser)}>
              Retry connection
            </button>
            <button className="button button-secondary button-full" onClick={() => signOut(auth)}>
              Sign out
            </button>
          </div>
          <ThemeButton theme={theme} toggleTheme={toggleTheme} />
        </section>
      </div>
    );
  }

  if (!hasActiveSubscription(profile)) {
    return (
      <WaitingApprovalPage
        fbUser={fbUser}
        profile={profile}
        apiUrl={API_URL}
        theme={theme}
        toggleTheme={toggleTheme}
        initialPlanId={selectedPlanId}
        onProfileRefresh={() => syncProfile(fbUser)}
        onSignOut={() => signOut(auth)}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); navigateTo("dashboard"); }}>
          <img src="/logo.png" alt="SMART-KORAFX logo" className="brand-logo" />
          <span className="brand-name">SMART-KORAFX</span>
          {profile.role === "admin" && <span className="role-badge admin">ADMIN</span>}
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
          <button className={`sidebar-link ${activeTab === "dashboard" && dashboardView === "overview" ? "active" : ""}`}
            onClick={() => navigateDashboard("overview")}><LayoutDashboard className="icon" /> Dashboard</button>
          <button className={`sidebar-link sidebar-detail-link ${activeTab === "dashboard" && dashboardView === "activity" ? "active" : ""}`}
            onClick={() => navigateDashboard("activity")}><Activity className="icon" /> Daily activity</button>
          <button className={`sidebar-link sidebar-detail-link ${activeTab === "dashboard" && dashboardView === "account" ? "active" : ""}`}
            onClick={() => navigateDashboard("account")}><Users className="icon" /> Account information</button>
          <button className={`sidebar-link sidebar-detail-link ${activeTab === "dashboard" && dashboardView === "recent" ? "active" : ""}`}
            onClick={() => navigateDashboard("recent")}><History className="icon" /> Recent scans</button>
          <button className={`sidebar-link ${activeTab === "scanner" ? "active" : ""}`}
            onClick={() => navigateTo("scanner")}><ScanLine className="icon" /> Chart scanner</button>
          <button className={`sidebar-link ${activeTab === "history" ? "active" : ""}`}
            onClick={() => navigateTo("history")}><History className="icon" /> Scan history</button>
          <button className={`sidebar-link ${activeTab === "billing" ? "active" : ""}`}
            onClick={() => navigateTo("billing")}><CreditCard className="icon" /> Plans & billing</button>
          {profile.role === "admin" && (
            <button className={`sidebar-link ${activeTab === "admin" ? "active" : ""}`}
              onClick={() => navigateTo("admin")}><Users className="icon" /> Admin tools</button>
          )}
          <div className="sidebar-bottom">
            <div className="sidebar-appearance">
              <span>Appearance</span>
              <ThemeButton theme={theme} toggleTheme={toggleTheme} />
            </div>
            <button className="sidebar-link sidebar-signout" onClick={() => {
              setSidebarOpen(false);
              signOut(auth);
            }}>
              <LogOut className="icon" /> Sign out
            </button>
          </div>
        </aside>

        <main className="main-content">
        {activeTab === "dashboard" && (
          <Suspense fallback={<div className="loading-state"><Loader2 className="icon spin" /> Loading dashboard…</div>}>
            <UserDashboard
              profile={profile}
              view={dashboardView}
              scans={history}
              loading={historyLoading}
              error={historyError}
              onRefresh={fetchHistory}
              onOpenScanner={() => navigateTo("scanner")}
              onOpenHistory={() => navigateTo("history")}
            />
          </Suspense>
        )}
        {activeTab === "scanner" && (
          <section className="scanner-page">
            <div className="page-heading">
              <div><p className="eyebrow">SMART-KORAFX</p><h1>Chart scanner</h1>
                <p className="muted">Upload a chart to review market structure and trade levels.</p></div>
              <div className="scan-count"><Activity className="icon" /><span><strong className="tabular">{Number(profile.scanCount) || 0}</strong> scans</span></div>
            </div>
            <div className="scanner-grid">
              <div className="scanner-controls">
                <button className={`upload-zone ${imagePreview ? "has-image" : ""}`}
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => { event.preventDefault(); processFile(event.dataTransfer.files[0]); }}>
                  <input ref={fileInputRef} type="file" accept="image/*" className="visually-hidden"
                    onChange={(event) => processFile(event.target.files[0])} />
                  {imagePreview ? <img src={imagePreview} alt="Selected chart preview" /> : (
                    <span className="upload-prompt"><span className="upload-icon"><Upload /></span>
                      <strong>Choose a chart image</strong><span>Browse, drag and drop, or paste a chart</span>
                      <small>JPG, PNG, and other image formats</small></span>
                  )}
                </button>
                <label className="notes-field">
                  <span>Notes <span className="muted">(optional)</span></span>
                  <input value={notes} onChange={(event) => setNotes(event.target.value)}
                    placeholder="Pair, session, or market context…" />
                </label>
                <button className="button button-primary button-full scan-button"
                  onClick={runScan} disabled={!imagePayload || scanning}>
                  {scanning ? <><Loader2 className="icon spin" /> Analyzing chart…</> : <><Sparkles className="icon" /> Analyze chart</>}
                </button>
                {scanError && <div className="inline-error">{scanError}</div>}
              </div>
              <AnalysisPanel result={result} />
            </div>
            <EducationalDisclaimer />
          </section>
        )}

        {activeTab === "history" && (
          <section className="history-page">
            <div className="page-heading"><div><p className="eyebrow">YOUR ACTIVITY</p><h1>Recent scans</h1></div></div>
            {historyError && <div className="inline-error">{historyError}</div>}
            {!history.length && !historyError ? <p className="empty-state">No scans recorded yet.</p> : (
              <div className="history-grid">{history.map((item) => (
                <article className="panel history-card" key={item.id}>
                  <div className="history-card-heading"><strong>{item.symbol} <span className="muted">{item.timeframe}</span></strong>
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
            onProfileRefresh={() => syncProfile(fbUser)}
          />
        )}

        {activeTab === "admin" && profile.role === "admin" && (
          <Suspense fallback={<div className="loading-state"><Loader2 className="icon spin" /> Loading admin dashboard…</div>}>
            <AdminDashboard fbUser={fbUser} profile={profile} apiUrl={API_URL} />
          </Suspense>
        )}
        </main>
      </div>
      <footer className="app-footer">
        <span className="footer-brand">SMART-KORAFX <span>·</span> AI-assisted chart intelligence</span>
        <nav className="social-links" aria-label="Social media">
          <a className="social-icon" href="https://www.instagram.com/smartkora_fx/" target="_blank" rel="noreferrer" title="Instagram" aria-label="SMART-KORAFX on Instagram"><Instagram /></a>
          <a className="social-icon" href="https://www.facebook.com/profile.php?id=61596746326165" target="_blank" rel="noreferrer" title="Facebook" aria-label="SMART-KORAFX on Facebook"><Facebook /></a>
          <a className="social-icon" href="https://www.tiktok.com/@smart_korafx" target="_blank" rel="noreferrer" title="TikTok" aria-label="SMART-KORAFX on TikTok"><Music2 /></a>
          <a className="social-icon" href="https://www.youtube.com/@smart-korafx" target="_blank" rel="noreferrer" title="YouTube" aria-label="SMART-KORAFX on YouTube"><Youtube /></a>
          <a className="social-icon whatsapp-social" href="https://wa.me/250799387258" target="_blank" rel="noreferrer" title="WhatsApp" aria-label="Contact SMART-KORAFX on WhatsApp">
            <WhatsAppLogo />
          </a>
        </nav>
      </footer>
      <KodaAssistant fbUser={fbUser} apiUrl={API_URL} />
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
  onPasswordReset,
  onForgotPassword,
  onBackToSignIn,
  onToggleMode,
}) {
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
        <img className="auth-logo" src="/logo.png" alt="SMART-KORAFX" />
        <h1 id="auth-dialog-title">{title}</h1>
        <p className="muted auth-subtitle">
          {forgotPassword
            ? "Enter your account email and we’ll send a reset link."
            : isRegister
              ? "Create an account to continue to secure plan checkout."
              : "Sign in to continue to your SMART-KORAFX workspace."}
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
            <button type="button" onClick={onGoogleAuth} className="button button-secondary button-full google-auth-button">
              <GoogleLogo /> Continue with Google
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

function EducationalDisclaimer() {
  return (
    <p className="disclaimer">
      <strong>Educational Purposes Only:</strong> The technical analysis, price levels, and trade setups generated by FX Vision AI are powered by artificial intelligence for informational and educational purposes only. They do not constitute financial or investment advice. Foreign exchange trading carries a high level of risk; always conduct your own due diligence and manage risk responsibly.
    </p>
  );
}

function formatTimestamp(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function AnalysisPanel({ result }) {
  if (!result) {
    return <section className="analysis-panel panel">
      <div className="analysis-empty"><CandlestickChart /><strong>Analysis appears here</strong>
        <span>Choose an image and run a scan to see the chart breakdown.</span></div>
    </section>;
  }
  return (
    <section className="analysis-panel panel">
      <div className="analysis-heading">
        <div><p className="eyebrow">CHART ANALYSIS</p><h2>{result.symbol} <span>{result.timeframe}</span></h2>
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
      <div className="analysis-section"><h3>Patterns & liquidity</h3>
        <div className="pattern-list">{result.patterns?.map((pattern, index) => <span key={`${pattern}-${index}`}>{pattern}</span>)}</div></div>
      <div className="analysis-section"><h3>Analyst breakdown</h3><p className="reasoning">{result.reasoning}</p></div>
    </section>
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
