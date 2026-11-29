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
import {
  Activity,
  CandlestickChart,
  Copy,
  Facebook,
  History,
  Instagram,
  LayoutDashboard,
  Loader2,
  LockKeyhole,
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
import UserDashboard from "./UserDashboard.jsx";

const AdminDashboard = lazy(() => import("./AdminDashboard.jsx"));
const API_URL = (
  import.meta.env.VITE_API_URL ||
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
        setProfile(null);
        setAuthError(data.error || `Failed to load user profile (${response.status}).`);
        return;
      }
      setAuthError("");
      setProfile(data.user);
    } catch (error) {
      console.error("Profile sync failed:", error);
      setProfile(null);
      setAuthError(
        `Cannot reach the backend at ${API_URL}. Verify it is running and VITE_API_URL is correct.`
      );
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
        syncProfile(user);
      } else {
        setProfile(null);
        setAuthLoading(false);
      }
    });
    return () => unsubscribe();
  }, []);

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
    reader.onerror = () => setScanError("Could not read the selected image. Please try another file.");
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    const handlePaste = (event) => {
      if (activeTab !== "scanner" || (!profile?.isApproved && profile?.role !== "admin")) return;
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
      setScanError(error.message);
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
      console.error("Failed to fetch history:", error);
      setHistoryError(error.message);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if ((activeTab === "dashboard" || activeTab === "history") && profile) fetchHistory();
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
      setAuthError(`${error.code ? `[${error.code}] ` : ""}${error.message.replace("Firebase:", "").trim()}`);
    }
  };

  const handleGoogleAuth = async () => {
    setAuthError("");
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      setAuthError(`${error.code ? `[${error.code}] ` : ""}${error.message.replace("Firebase:", "").trim()}`);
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
      console.error("Password reset request failed:", error);
      setAuthError(
        `${error.code ? `[${error.code}] ` : ""}${error.message.replace("Firebase:", "").trim()}`
      );
    } finally {
      setResetLoading(false);
    }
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

  if (authLoading) {
    return <div className="screen-center" role="status" aria-label="Loading">
      <Loader2 className="icon spin loading-icon" />
    </div>;
  }

  if (!fbUser || !profile) {
    return (
      <div className="auth-screen">
        <section className="auth-panel">
          <img className="auth-logo" src="/logo.png" alt="SMART-KORAFX" />
          <h1>{forgotPassword ? "Reset your password" : isRegister ? "Create your account" : "Welcome back"}</h1>
          <p className="muted auth-subtitle">
            {forgotPassword ? "Enter your account email and we’ll send a reset link." : "Private forex chart intelligence"}
          </p>
          {authError && <div className="inline-error">{authError}</div>}
          {resetEmailSent && (
            <div className="inline-success" role="status">
              If an account exists for <strong>{email.trim()}</strong>, password reset instructions have been sent.
            </div>
          )}
          {fbUser && (
            <div className="auth-retry">
              <button className="button button-primary button-full" onClick={() => syncProfile(fbUser)}>
                Retry backend connection
              </button>
              <button className="button button-secondary button-full" onClick={() => signOut(auth)}>
                Sign out
              </button>
            </div>
          )}
          {forgotPassword ? (
            <>
              <form onSubmit={handlePasswordReset} className="auth-form">
                <label>Email
                  <input type="email" required autoComplete="email" value={email}
                    onChange={(event) => setEmail(event.target.value)} placeholder="trader@example.com" />
                </label>
                <button type="submit" className="button button-primary button-full" disabled={resetLoading}>
                  {resetLoading ? <><Loader2 className="icon spin" /> Sending reset link…</> : "Send reset link"}
                </button>
              </form>
              <p className="auth-switch">
                Remembered your password?{" "}
                <button onClick={() => { setForgotPassword(false); setResetEmailSent(false); setAuthError(""); }}>
                  Back to sign in
                </button>
              </p>
            </>
          ) : (
            <>
              <form onSubmit={handleEmailAuth} className="auth-form">
                <label>Email
                  <input type="email" required autoComplete="email" value={email}
                    onChange={(event) => setEmail(event.target.value)} placeholder="trader@example.com" />
                </label>
                <label>Password
                  <input type="password" required autoComplete={isRegister ? "new-password" : "current-password"}
                    value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" />
                </label>
                {!isRegister && (
                  <button type="button" className="forgot-password-link" onClick={() => {
                    setForgotPassword(true);
                    setResetEmailSent(false);
                    setAuthError("");
                  }}>
                    Forgot password?
                  </button>
                )}
                <button type="submit" className="button button-primary button-full">
                  {isRegister ? "Create account" : "Sign in"}
                </button>
              </form>
              <div className="auth-divider"><span />or<span /></div>
              <button onClick={handleGoogleAuth} className="button button-secondary button-full google-auth-button">
                <GoogleLogo /> Continue with Google
              </button>
              <p className="auth-switch">
                {isRegister ? "Already have an account?" : "Need an account?"}{" "}
                <button onClick={() => {
                  setIsRegister(!isRegister);
                  setForgotPassword(false);
                  setResetEmailSent(false);
                  setAuthError("");
                }}>
                  {isRegister ? "Sign in" : "Register"}
                </button>
              </p>
            </>
          )}
          <ThemeButton theme={theme} toggleTheme={toggleTheme} />
        </section>
      </div>
    );
  }

  if (!profile.isApproved && profile.role !== "admin") {
    return (
      <div className="approval-screen">
        <section className="approval-panel">
          <img className="approval-logo" src="/logo.png" alt="SMART-KORAFX" />
          <div className="approval-mark"><LockKeyhole /></div>
          <p className="eyebrow">ACCOUNT STATUS</p>
          <h1>Waiting for approval</h1>
          <p className="muted">
            Your account <strong>{profile.email}</strong> is registered. An administrator needs to approve your access before you can scan charts.
          </p>
          <a className="button button-whatsapp" href="https://wa.me/250799387258" target="_blank" rel="noreferrer">
            <WhatsAppLogo /> Contact admin on WhatsApp
          </a>
          <div className="approval-actions">
            <button className="button button-primary" onClick={() => syncProfile(fbUser)}>Refresh status</button>
            <button className="button button-secondary" onClick={() => signOut(auth)}>Sign out</button>
          </div>
          <EducationalDisclaimer />
          <ThemeButton theme={theme} toggleTheme={toggleTheme} />
        </section>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); navigateTo("dashboard"); }}>
          <img src="/logo.png" alt="" className="brand-logo" />
          <span className="brand-name">SMART-KORAFX</span>
          {profile.role === "admin" && <span className="role-badge admin">ADMIN</span>}
        </a>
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
          <span className="social-icon" title="Instagram" aria-label="Instagram"><Instagram /></span>
          <span className="social-icon" title="Facebook" aria-label="Facebook"><Facebook /></span>
          <a className="social-icon" href="https://www.tiktok.com/@smart_korafx" target="_blank" rel="noreferrer" title="TikTok" aria-label="SMART-KORAFX on TikTok"><Music2 /></a>
          <a className="social-icon" href="https://www.youtube.com/@smart-korafx" target="_blank" rel="noreferrer" title="YouTube" aria-label="SMART-KORAFX on YouTube"><Youtube /></a>
          <a className="social-icon whatsapp-social" href="https://wa.me/250799387258" target="_blank" rel="noreferrer" title="WhatsApp" aria-label="Contact SMART-KORAFX on WhatsApp">
            <WhatsAppLogo />
          </a>
        </nav>
      </footer>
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

function EducationalDisclaimer() {
  return (
    <p className="disclaimer">
      <strong>Educational Purposes Only:</strong> The technical analysis, price levels, and trade setups generated by FX Vision AI are powered by artificial intelligence for informational and educational purposes only. They do not constitute financial or investment advice. Foreign exchange trading carries a high level of risk; always conduct your own due diligence and manage risk responsibly.
    </p>
  );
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
          <p className="muted">Structure: {result.trend} · {result.confidence}</p></div>
        <span className={`signal-badge ${result.bias === "BULLISH" ? "bullish" : result.bias === "BEARISH" ? "bearish" : "neutral"}`}>{result.bias}</span>
      </div>
      <div className="level-grid">
        <LevelBox label="Entry zone" value={result.entryZone} tone="entry" />
        <LevelBox label="Stop loss" value={result.stopLoss} tone="stop" />
        <LevelBox label="Take profit 1" value={result.takeProfit1} tone="target" />
        <LevelBox label="Take profit 2" value={result.takeProfit2} tone="target" />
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
      console.error("Could not copy price level:", error);
    }
  };
  return <div className={`level-box level-box-${tone}`}><span>{label}</span><strong className="tabular">{value || "—"}</strong>
    <button className="icon-button" onClick={copy} title={`Copy ${label}`} aria-label={`Copy ${label}`}><Copy className="icon" /></button></div>;
}

function formatTimestamp(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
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
