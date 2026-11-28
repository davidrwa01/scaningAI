import React, { useEffect, useState, useRef } from "react";
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import { auth, googleProvider } from "./firebase";
import {
  CandlestickChart,
  Upload,
  Users,
  LogOut,
  CheckCircle2,
  XCircle,
  Loader2,
  Copy,
  History,
  Sparkles,
  Lock,
} from "lucide-react";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";

export default function App() {
  const [fbUser, setFbUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("scanner"); // "scanner" | "history" | "admin"

  // Auth form states
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");

  // Scanner states
  const [imagePreview, setImagePreview] = useState(null);
  const [imagePayload, setImagePayload] = useState(null);
  const [notes, setNotes] = useState("");
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState(null);
  const [scanError, setScanError] = useState("");
  const [history, setHistory] = useState([]);

  // Admin states
  const [allUsers, setAllUsers] = useState([]);
  const [userSearch, setUserSearch] = useState("");
  const [adminLoading, setAdminLoading] = useState(false);

  const fileInputRef = useRef(null);

  // Sync Firebase Auth with Backend Profile
  const syncProfile = async (user) => {
    setAuthLoading(true);
    try {
      const token = await user.getIdToken(true);
      const res = await fetch(`${API_URL}/api/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setProfile(null);
        setAuthError(data.error || `Failed to load user profile (${res.status}).`);
        return;
      }
      setAuthError("");
      setProfile(data.user);
    } catch (err) {
      console.error("Profile sync failed:", err);
      setProfile(null);
      setAuthError("Cannot reach backend server. Check that it is running on port 5000.");
    } finally {
      setAuthLoading(false);
    }
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFbUser(user);
      setActiveTab("scanner");
      if (user) {
        syncProfile(user);
      } else {
        setProfile(null);
        setAuthLoading(false);
      }
    });
    return () => unsub();
  }, []);

  // Support Ctrl+V image paste anywhere on scanner tab
  useEffect(() => {
    const handlePaste = (e) => {
      if (activeTab !== "scanner" || (!profile?.isApproved && profile?.role !== "admin")) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          processFile(item.getAsFile());
        }
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [activeTab, profile]);

  const handleEmailAuth = async (e) => {
    e.preventDefault();
    setAuthError("");
    try {
      if (isRegister) {
        await createUserWithEmailAndPassword(auth, email.trim(), password);
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (err) {
      setAuthError(`${err.code ? `[${err.code}] ` : ""}${err.message.replace("Firebase:", "").trim()}`);
    }
  };

  const handleGoogleAuth = async () => {
    setAuthError("");
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(`${err.code ? `[${err.code}] ` : ""}${err.message.replace("Firebase:", "").trim()}`);
    }
  };

  const processFile = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      setImagePreview(dataUrl);
      const base64 = dataUrl.split(",")[1];
      setImagePayload({ base64, mimeType: file.type });
      setResult(null);
      setScanError("");
    };
    reader.readAsDataURL(file);
  };

  const runScan = async () => {
    if (!imagePayload || !fbUser) return;
    setScanning(true);
    setScanError("");
    try {
      const token = await fbUser.getIdToken();
      const res = await fetch(`${API_URL}/api/scan`, {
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
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Scan failed");
      setResult(data.analysis);
    } catch (err) {
      setScanError(err.message);
    } finally {
      setScanning(false);
    }
  };

  const fetchHistory = async () => {
    if (!fbUser) return;
    try {
      const token = await fbUser.getIdToken();
      const res = await fetch(`${API_URL}/api/history`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) setHistory(data.scans);
    } catch (err) {
      console.error("Failed to fetch history:", err);
    }
  };

  const fetchAdminUsers = async () => {
    if (!fbUser || profile?.role !== "admin") return;
    setAdminLoading(true);
    try {
      const token = await fbUser.getIdToken();
      const res = await fetch(`${API_URL}/api/admin/users`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) setAllUsers(data.users);
    } catch (err) {
      console.error("Failed to fetch admin users:", err);
    } finally {
      setAdminLoading(false);
    }
  };

  const toggleUserAccess = async (uid, currentStatus) => {
    try {
      const token = await fbUser.getIdToken();
      const res = await fetch(`${API_URL}/api/admin/users/${uid}/access`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isApproved: !currentStatus }),
      });
      if (res.ok) {
        setAllUsers((prev) =>
          prev.map((u) => (u.uid === uid ? { ...u, isApproved: !currentStatus } : u))
        );
      }
    } catch (err) {
      console.error("Failed to toggle user access:", err);
    }
  };

  useEffect(() => {
    if (!profile) return;
    if (activeTab === "history") fetchHistory();
    if (activeTab === "admin") fetchAdminUsers();
  }, [activeTab, profile]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950">
        <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
      </div>
    );
  }

  // ==================== LOGIN / REGISTER VIEW ====================
  if (!fbUser || !profile) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-slate-950">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-8 shadow-2xl">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-2.5 rounded-xl bg-amber-400/10 border border-amber-400/30">
              <CandlestickChart className="w-7 h-7 text-amber-400" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-white">scaningAI</h1>
              <p className="text-xs text-slate-400">Private Forex & SyntX Chart Intelligence</p>
            </div>
          </div>

          {authError && (
            <div className="mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400 text-sm">
              {authError}
            </div>
          )}

          <form onSubmit={handleEmailAuth} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="trader@example.com"
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-white focus:outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-white focus:outline-none focus:border-amber-400"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold transition cursor-pointer"
            >
              {isRegister ? "Create Account" : "Sign In"}
            </button>
          </form>

          <div className="my-5 flex items-center gap-3 text-xs text-slate-500">
            <div className="h-px flex-1 bg-slate-800" />
            OR
            <div className="h-px flex-1 bg-slate-800" />
          </div>

          <button
            onClick={handleGoogleAuth}
            className="w-full py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-medium transition cursor-pointer"
          >
            Continue with Google
          </button>

          <p className="mt-6 text-center text-sm text-slate-400">
            {isRegister ? "Already have an account?" : "Need an account?"}{" "}
            <button
              onClick={() => {
                setIsRegister(!isRegister);
                setAuthError("");
              }}
              className="text-amber-400 hover:underline font-medium cursor-pointer"
            >
              {isRegister ? "Sign In" : "Register"}
            </button>
          </p>
        </div>
      </div>
    );
  }

  // ==================== PENDING APPROVAL VIEW ====================
  if (!profile.isApproved && profile.role !== "admin") {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-slate-950">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center">
          <div className="w-14 h-14 mx-auto mb-4 rounded-full bg-amber-400/10 border border-amber-400/30 flex items-center justify-center">
            <Lock className="w-7 h-7 text-amber-400" />
          </div>
          <h2 className="text-xl font-bold text-white mb-2">Approval Required</h2>
          <p className="text-sm text-slate-400 mb-6 leading-relaxed">
            Your account (<span className="text-slate-200">{profile.email}</span>) is registered,
            but scanning access must be enabled by the administrator first.
          </p>
          <div className="flex gap-3 justify-center">
            <button
              onClick={() => syncProfile(fbUser)}
              className="px-4 py-2 rounded-lg bg-amber-400 text-slate-950 font-semibold text-sm hover:bg-amber-300 cursor-pointer"
            >
              Refresh Status
            </button>
            <button
              onClick={() => signOut(auth)}
              className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-sm hover:bg-slate-700 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== MAIN APP SHELL ====================
  const filteredUsers = allUsers.filter(
    (u) =>
      u.email?.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.displayName?.toLowerCase().includes(userSearch.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Navbar */}
      <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <CandlestickChart className="w-6 h-6 text-amber-400" />
            <span className="font-bold text-lg tracking-tight">scaningAI</span>
            {profile.role === "admin" && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-400/15 text-amber-400 border border-amber-400/30">
                ADMIN
              </span>
            )}
          </div>

          <nav className="flex items-center gap-1 sm:gap-2">
            <button
              onClick={() => setActiveTab("scanner")}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 cursor-pointer ${
                activeTab === "scanner"
                  ? "bg-amber-400 text-slate-950"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Sparkles className="w-4 h-4" />
              Scanner
            </button>

            <button
              onClick={() => setActiveTab("history")}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 cursor-pointer ${
                activeTab === "history"
                  ? "bg-amber-400 text-slate-950"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <History className="w-4 h-4" />
              History
            </button>

            {profile.role === "admin" && (
              <button
                onClick={() => setActiveTab("admin")}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 cursor-pointer ${
                  activeTab === "admin"
                    ? "bg-amber-400 text-slate-950"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Users className="w-4 h-4" />
                Users
              </button>
            )}

            <button
              onClick={() => signOut(auth)}
              title="Sign Out"
              className="ml-2 p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </nav>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-8">
        {/* ==================== TAB 1: CHART SCANNER ==================== */}
        {activeTab === "scanner" && (
          <div className="grid lg:grid-cols-2 gap-8">
            {/* Left Column: Upload */}
            <div className="space-y-4">
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  processFile(e.dataTransfer.files[0]);
                }}
                className="border-2 border-dashed border-slate-800 hover:border-amber-400/60 rounded-2xl p-6 bg-slate-900/50 transition cursor-pointer flex flex-col items-center justify-center min-h-[300px]"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => processFile(e.target.files[0])}
                />
                {imagePreview ? (
                  <img
                    src={imagePreview}
                    alt="Chart preview"
                    className="max-h-72 rounded-xl object-contain"
                  />
                ) : (
                  <div className="text-center">
                    <Upload className="w-10 h-10 text-amber-400 mx-auto mb-3" />
                    <p className="font-semibold text-slate-200">
                      Upload, Drag & Drop, or Paste (Ctrl+V) Chart
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Supports MT5, TradingView, and Weltrade screenshots
                    </p>
                  </div>
                )}
              </div>

              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional: Add pair, session, or bias notes (e.g., XAUUSD London open)..."
                className="w-full px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-sm text-white focus:outline-none focus:border-amber-400"
              />

              <button
                onClick={runScan}
                disabled={!imagePayload || scanning}
                className="w-full py-3 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-slate-950 font-bold flex items-center justify-center gap-2 transition cursor-pointer"
              >
                {scanning ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Scanning Market Structure...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-5 h-5" />
                    Analyze Chart with AI
                  </>
                )}
              </button>

              {scanError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-sm">
                  {scanError}
                </div>
              )}
            </div>

            {/* Right Column: AI Results */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
              {!result ? (
                <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-center text-slate-500">
                  <CandlestickChart className="w-12 h-12 mb-3 opacity-30" />
                  <p className="text-sm">Upload a chart and run the scanner to view trade levels.</p>
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-4">
                    <div>
                      <h2 className="text-2xl font-bold text-white">
                        {result.symbol}{" "}
                        <span className="text-sm font-normal text-slate-400">
                          • {result.timeframe}
                        </span>
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Structure: {result.trend} ({result.confidence})
                      </p>
                    </div>
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-bold ${
                        result.bias === "BULLISH"
                          ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                          : result.bias === "BEARISH"
                          ? "bg-rose-500/15 text-rose-400 border border-rose-500/30"
                          : "bg-slate-700 text-slate-300"
                      }`}
                    >
                      {result.bias}
                    </span>
                  </div>

                  {/* Trade Levels Grid */}
                  <div className="grid grid-cols-2 gap-3">
                    <LevelBox label="Entry Zone" value={result.entryZone} accent="text-amber-400" />
                    <LevelBox label="Stop Loss" value={result.stopLoss} accent="text-rose-400" />
                    <LevelBox
                      label="Take Profit 1"
                      value={result.takeProfit1}
                      accent="text-emerald-400"
                    />
                    <LevelBox
                      label="Take Profit 2"
                      value={result.takeProfit2}
                      accent="text-emerald-400"
                    />
                  </div>

                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                      Detected Patterns & Liquidity
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {result.patterns?.map((p, i) => (
                        <span
                          key={i}
                          className="text-xs px-2.5 py-1 rounded-md bg-slate-800 text-slate-200"
                        >
                          {p}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
                      Analyst Breakdown
                    </h3>
                    <p className="text-sm text-slate-300 leading-relaxed">{result.reasoning}</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB 2: SCAN HISTORY ==================== */}
        {activeTab === "history" && (
          <div className="space-y-4">
            <h2 className="text-xl font-bold">Recent Scans</h2>
            {history.length === 0 ? (
              <p className="text-sm text-slate-500">No scans recorded yet.</p>
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="p-5 rounded-xl bg-slate-900 border border-slate-800 space-y-2"
                  >
                    <div className="flex justify-between items-center">
                      <span className="font-bold text-white">
                        {item.symbol} ({item.timeframe})
                      </span>
                      <span
                        className={`text-xs font-bold px-2 py-0.5 rounded ${
                          item.bias === "BULLISH"
                            ? "bg-emerald-500/15 text-emerald-400"
                            : "bg-rose-500/15 text-rose-400"
                        }`}
                      >
                        {item.bias}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">
                      Entry: <span className="text-slate-200">{item.entryZone}</span> | SL:{" "}
                      <span className="text-rose-400">{item.stopLoss}</span> | TP1:{" "}
                      <span className="text-emerald-400">{item.takeProfit1}</span>
                    </p>
                    <p className="text-xs text-slate-400 line-clamp-2">{item.reasoning}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 3: ADMIN USER CONTROL ==================== */}
        {activeTab === "admin" && profile.role === "admin" && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-white">User Access Control</h2>
                <p className="text-xs text-slate-400">
                  Enable or disable friends and users from accessing the AI chart scanner.
                </p>
              </div>
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search by email or name..."
                className="px-3.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-sm text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            {adminLoading ? (
              <Loader2 className="w-6 h-6 text-amber-400 animate-spin" />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-800 text-xs uppercase text-slate-400 bg-slate-950/50">
                    <tr>
                      <th className="px-4 py-3">User</th>
                      <th className="px-4 py-3">Role</th>
                      <th className="px-4 py-3">Scans Used</th>
                      <th className="px-4 py-3">Scan Status</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {filteredUsers.map((u) => (
                      <tr key={u.uid} className="hover:bg-slate-800/40">
                        <td className="px-4 py-3">
                          <div className="font-medium text-white">{u.displayName}</div>
                          <div className="text-xs text-slate-400">{u.email}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="text-xs uppercase font-semibold px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                            {u.role}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-300">{u.scanCount || 0}</td>
                        <td className="px-4 py-3">
                          {u.isApproved ? (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Enabled
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-400">
                              <XCircle className="w-3.5 h-3.5" /> Disabled
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {u.uid === profile.uid ? (
                            <span className="text-xs text-slate-500">You (Admin)</span>
                          ) : (
                            <button
                              onClick={() => toggleUserAccess(u.uid, u.isApproved)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                                u.isApproved
                                  ? "bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 border border-rose-500/30"
                                  : "bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 border border-emerald-500/30"
                              }`}
                            >
                              {u.isApproved ? "Disable Access" : "Enable Access"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function LevelBox({ label, value, accent }) {
  const copy = () => navigator.clipboard.writeText(value);
  return (
    <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between">
      <div>
        <div className="text-[11px] text-slate-500 uppercase">{label}</div>
        <div className={`font-mono font-bold text-sm mt-0.5 ${accent}`}>{value}</div>
      </div>
      <button
        onClick={copy}
        title="Copy level"
        className="p-1.5 text-slate-500 hover:text-white cursor-pointer"
      >
        <Copy className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}