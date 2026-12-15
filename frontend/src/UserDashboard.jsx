import { useMemo } from "react";
import {
  Activity,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Clock3,
  ScanLine,
  Shield,
} from "lucide-react";
import { formatOutcomeLabel, hasTrackableOutcome } from "./outcome.js";

function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value, options = { dateStyle: "medium", timeStyle: "short" }) {
  const date = parseDate(value);
  return date ? new Intl.DateTimeFormat(undefined, options).format(date) : "—";
}

function initials(name) {
  return (name || "Trader")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

export default function UserDashboard({
  profile,
  view,
  scans,
  loading,
  error,
  onRefresh,
  onOpenScanner,
  onOpenHistory,
}) {
  const activity = useMemo(() => {
    const now = new Date();
    const days = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(now);
      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() - (6 - index));
      return {
        key: date.toDateString(),
        label: new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date),
        date,
        count: 0,
      };
    });

    for (const scan of scans) {
      const date = parseDate(scan.createdAt);
      if (!date) continue;
      const day = days.find((item) => item.key === new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate()
      ).toDateString());
      if (day) day.count += 1;
    }

    const today = days[days.length - 1];
    return {
      days,
      today: today.count,
      recentSevenDays: days.reduce((total, day) => total + day.count, 0),
      peak: Math.max(1, ...days.map((day) => day.count)),
    };
  }, [scans]);

  const displayName = profile.displayName || profile.email?.split("@")[0] || "Trader";
  const lastActivity = profile.lastScanAt || scans[0]?.createdAt;

  return (
    <section className={`user-dashboard dashboard-view-${view}`}>
      <header className="dashboard-hero">
        <div className="dashboard-hero-copy">
          <div className="dashboard-hero-topline">
            <p className="eyebrow">TRADER WORKSPACE</p>
          </div>
          <h1>Welcome back, {displayName}</h1>
          <p>Track your chart activity and manage your account.</p>
          <div className="dashboard-hero-actions">
            <button className="button button-primary" onClick={onOpenScanner}>
              <ScanLine className="icon" /> New chart scan
            </button>
            <button className="button dashboard-history-button" onClick={onOpenHistory}>
              View scan history <ArrowRight className="icon" />
            </button>
          </div>
          <div className="dashboard-account-state">
            <span className={`dashboard-account-status ${profile.isApproved ? "approved" : "pending"}`}>
              <span />{profile.isApproved ? "Access approved" : "Access pending"}
            </span>
            <span className="dashboard-account-role">{profile.role === "admin" ? "Administrator" : "Trader account"}</span>
          </div>
        </div>
      </header>

      <div className="dashboard-stat-grid">
        <StatCard
          icon={<Activity />}
          label="Scans today"
          value={activity.today}
          detail="From recent scan history"
        />
        <StatCard
          icon={<CalendarDays />}
          label="Last 7 days"
          value={activity.recentSevenDays}
          detail="Scans in available history"
          mobileHidden
        />
        <StatCard
          icon={<ScanLine />}
          label="Total scans"
          value={Number(profile.scanCount) || 0}
          detail="All-time account total"
        />
        <StatCard
          icon={<Clock3 />}
          label="Last activity"
          value={lastActivity ? formatDate(lastActivity, { dateStyle: "medium" }) : "—"}
          detail={lastActivity ? formatDate(lastActivity, { timeStyle: "short" }) : "No scans yet"}
          compact
          mobileHidden
        />
      </div>

      <div className="dashboard-content-grid">
        <section className="panel dashboard-activity-panel">
          <div className="dashboard-section-heading">
            <div>
              <h2>Daily activity</h2>
              <p className="muted">Chart scans across the last seven days</p>
            </div>
            <button className="icon-button dashboard-refresh" onClick={onRefresh} disabled={loading} aria-label="Refresh activity">
              <Activity className="icon" />
            </button>
          </div>
          {error && <div className="inline-error">{error}</div>}
          {loading && !scans.length ? (
            <div className="empty-state">Loading your scan activity…</div>
          ) : (
            <div className="daily-chart" aria-label={`${activity.recentSevenDays} chart scans over the last seven days`}>
              {activity.days.map((day, index) => (
                <div className={`daily-chart-day ${index === 6 ? "today" : ""}`} key={day.key}>
                  <strong className="tabular">{day.count}</strong>
                  <div className="daily-chart-track">
                    <span style={{ height: `${Math.max(4, (day.count / activity.peak) * 100)}%` }} />
                  </div>
                  <span>{day.label}</span>
                </div>
              ))}
            </div>
          )}
          <p className="dashboard-data-note">Daily activity is calculated from the 15 most recent scans available.</p>
          <button className="text-link" onClick={onOpenHistory}>
            View scan history <ArrowRight className="icon" />
          </button>
        </section>

        <section className="panel account-panel">
          <div className="dashboard-section-heading">
            <div><h2>Account overview</h2><p className="muted">Your profile and access details</p></div>
          </div>
          <div className="account-identity">
            <span className="account-avatar">{initials(displayName)}</span>
            <span><strong>{displayName}</strong><small>{profile.email || "Email unavailable"}</small></span>
          </div>
          <dl className="account-details">
            <div><dt>Account role</dt><dd><span className={`role-badge ${profile.role === "admin" ? "admin" : ""}`}>{profile.role === "admin" ? "ADMIN" : "USER"}</span></dd></div>
            <div><dt>Scan access</dt><dd className={profile.isApproved ? "account-approved" : "account-pending"}>
              {profile.isApproved ? <CheckCircle2 className="icon" /> : <Shield className="icon" />}
              {profile.isApproved ? "Approved" : "Pending"}
            </dd></div>
            <div><dt>Member since</dt><dd>{formatDate(profile.createdAt, { dateStyle: "medium" })}</dd></div>
            <div><dt>Total scans</dt><dd className="tabular">{Number(profile.scanCount) || 0}</dd></div>
          </dl>
        </section>
      </div>

      <section className="panel dashboard-recent-panel">
        <div className="dashboard-section-heading">
          <div><h2>Recent scans</h2><p className="muted">Your latest chart activity</p></div>
          <button className="text-link" onClick={onOpenHistory}>See all <ArrowRight className="icon" /></button>
        </div>
        {!scans.length ? (
          <p className="empty-state">{error ? "Activity could not be loaded." : "No chart scans yet. Your completed scans will appear here."}</p>
        ) : (
          <div className="dashboard-recent-list">
            {scans.slice(0, 5).map((scan) => (
              <article className="dashboard-recent-item" key={scan.id}>
                <span className={`dashboard-scan-symbol ${scan.bias === "BULLISH" ? "bullish" : scan.bias === "BEARISH" ? "bearish" : ""}`}>
                  <ScanLine className="icon" />
                </span>
                <span className="dashboard-scan-description">
                  <strong>{scan.symbol || "Chart scan"} <small>{scan.timeframe || ""}</small></strong>
                  <span>
                    {scan.bias || "Analysis"} · {formatDate(scan.createdAt)}
                    {hasTrackableOutcome(scan) ? ` · ${formatOutcomeLabel(scan.outcome)}` : ""}
                  </span>
                </span>
                <span className={`signal-badge ${scan.bias === "BULLISH" ? "bullish" : scan.bias === "BEARISH" ? "bearish" : "neutral"}`}>
                  {scan.bias || "Complete"}
                </span>
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  );
}

function StatCard({ icon, label, value, detail, compact = false, mobileHidden = false }) {
  return (
    <article className={`dashboard-stat-card ${compact ? "compact" : ""}`}
      data-mobile-hidden={mobileHidden || undefined}>
      <div className="dashboard-stat-topline">
        <span className="dashboard-stat-label">{label}</span>
        <span className="dashboard-stat-icon">{icon}</span>
      </div>
      <strong className="dashboard-stat-value tabular">{value}</strong>
      <small>{detail}</small>
    </article>
  );
}
