import {
  Activity,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Clock3,
  CreditCard,
  ScanLine,
  Send,
  Shield,
  Sparkles,
} from "lucide-react";
import { useSiteSettings } from "./SiteSettingsProvider.jsx";
import { formatOutcomeLabel, hasTrackableOutcome } from "./outcome.js";
import { formatScanSymbol } from "./symbol.js";

function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value, options = { dateStyle: "medium", timeStyle: "short" }) {
  const date = parseDate(value);
  return date ? new Intl.DateTimeFormat(undefined, options).format(date) : "—";
}

function formatDayLabel(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!match) return "";
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date);
}

export default function UserDashboard({
  profile,
  view,
  scans,
  activity,
  loading,
  error,
  hasActiveAccess = false,
  trialScanAvailable = false,
  trialScanUsed = false,
  canViewHistory = false,
  onRefresh,
  onOpenScanner,
  onOpenHistory,
  onOpenBilling,
}) {
  const settings = useSiteSettings();
  const { brand, links, dashboard } = settings;
  const days = Array.isArray(activity?.days) ? activity.days : [];
  const todayCount = Number(activity?.today) || 0;
  const recentSevenDays = Number(activity?.recentSevenDays) || 0;
  const peak = Math.max(1, ...days.map((day) => Number(day?.count) || 0));
  const hasActivity = days.length > 0;

  const displayName = profile.displayName || profile.email?.split("@")[0] || "Trader";
  const lastActivity = profile.lastScanAt || scans[0]?.createdAt;
  const showTrialAvailable = !hasActiveAccess && trialScanAvailable;
  const showTrialUsed = !hasActiveAccess && trialScanUsed;
  const statusTone = hasActiveAccess
    ? "approved"
    : showTrialAvailable
      ? "trial"
      : showTrialUsed
        ? "trial-used"
        : "pending";
  const statusLabel = hasActiveAccess
    ? "Access approved"
    : showTrialAvailable
      ? "1 Free Trial Scan Available"
      : showTrialUsed
        ? "Free trial scan used"
        : "Access pending";
  const scanAccessLabel = hasActiveAccess
    ? "Approved"
    : showTrialAvailable
      ? "Free trial ready"
      : showTrialUsed
        ? "Trial used"
        : "Pending";
  const ScanAccessIcon = hasActiveAccess
    ? CheckCircle2
    : showTrialAvailable
      ? Sparkles
      : Shield;

  return (
    <section className={`user-dashboard dashboard-view-${view} pb-24`}>
      <header className="dashboard-hero">
        <div className="dashboard-hero-copy">
          <div className="dashboard-hero-topline">
            <p className="eyebrow">{dashboard.eyebrow}</p>
          </div>
          <h1>{dashboard.welcomePrefix}, {displayName}</h1>
          <div className="dashboard-hero-actions">
            {showTrialUsed ? (
              <>
                <button className="button button-primary" onClick={onOpenBilling}>
                  <CreditCard className="icon" /> Upgrade subscription
                </button>
                <button className="button button-secondary" onClick={onOpenScanner}>
                  <ScanLine className="icon" /> View chart scanner
                </button>
              </>
            ) : (
              <button className="button button-primary" onClick={onOpenScanner}>
                <ScanLine className="icon" /> New chart scan
              </button>
            )}
            {canViewHistory && (
              <button className="button dashboard-history-button" onClick={onOpenHistory}>
                View scan history <ArrowRight className="icon" />
              </button>
            )}
          </div>
          <div className="dashboard-account-state">
            <span className={`dashboard-account-status ${statusTone}`}>
              <span />{statusLabel}
            </span>
          </div>
        </div>
      </header>

      <div className="dashboard-stat-grid">
        <StatCard
          icon={<Activity />}
          label="Scans today"
          value={todayCount}
          detail="Today"
        />
        <StatCard
          icon={<CalendarDays />}
          label="Last 7 days"
          value={recentSevenDays}
          detail="Past 7 days"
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

      {links.telegram && (
        <section className="telegram-card panel" aria-label={`${brand.communityName} Telegram community`}>
          <span className="telegram-card-icon" aria-hidden="true">
            <Send />
          </span>
          <div className="telegram-card-copy">
            <p className="telegram-card-kicker">{dashboard.telegramKicker}</p>
            <h2>{dashboard.telegramTitle}</h2>
            <p>{dashboard.telegramDescription}</p>
          </div>
          <a
            className="button button-primary telegram-card-action"
            href={links.telegram}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Send className="icon" aria-hidden="true" /> {dashboard.telegramButtonLabel}
          </a>
        </section>
      )}

      <div className="dashboard-content-grid">
        <section className="panel dashboard-activity-panel">
          <div className="dashboard-section-heading">
            <div>
              <h2>Daily activity</h2>
              <p className="muted">Chart scans across the last seven days</p>
            </div>
            {canViewHistory && (
              <button className="icon-button dashboard-refresh" onClick={onRefresh} disabled={loading} aria-label="Refresh activity">
                <Activity className="icon" />
              </button>
            )}
          </div>
          {error && <div className="inline-error">{error}</div>}
          {!canViewHistory ? (
            <div className="empty-state">Daily activity and scan history are available on paid plans.</div>
          ) : loading && !hasActivity ? (
            <div className="empty-state">Loading your scan activity…</div>
          ) : hasActivity ? (
            <div className="daily-chart" aria-label={`${recentSevenDays} chart scans over the last seven days`}>
              {days.map((day, index) => {
                const count = Number(day?.count) || 0;
                return (
                  <div className={`daily-chart-day ${index === days.length - 1 ? "today" : ""}`} key={day?.date || index}>
                    <strong className="tabular">{count}</strong>
                    <div className="daily-chart-track">
                      <span style={{ height: `${Math.max(4, (count / peak) * 100)}%` }} />
                    </div>
                    <span>{formatDayLabel(day?.date)}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="empty-state">{error ? "Activity could not be loaded." : "No scan activity yet."}</div>
          )}
          <p className="dashboard-data-note">Daily activity counts every scan from the past seven days.</p>
          {canViewHistory && (
            <button className="text-link" onClick={onOpenHistory}>
              View scan history <ArrowRight className="icon" />
            </button>
          )}
        </section>

        <section className="panel account-panel">
          <div className="dashboard-section-heading">
            <div><h2>Account overview</h2></div>
          </div>
          <dl className="account-details">
            <div><dt>Scan access</dt><dd className={hasActiveAccess ? "account-approved" : showTrialAvailable ? "account-trial" : showTrialUsed ? "account-trial-used" : "account-pending"}>
              <ScanAccessIcon className="icon" />
              {scanAccessLabel}
            </dd></div>
            <div><dt>Member since</dt><dd>{formatDate(profile.createdAt, { dateStyle: "medium" })}</dd></div>
            <div><dt>Total scans</dt><dd className="tabular">{Number(profile.scanCount) || 0}</dd></div>
          </dl>
        </section>
      </div>

      {canViewHistory && (
        <section className="panel dashboard-recent-panel">
          <div className="dashboard-section-heading">
            <div><h2>Recent scans</h2></div>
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
                    <strong>{formatScanSymbol(scan)} <small>{scan.timeframe || ""}</small></strong>
                    <span>
                      {formatDate(scan.createdAt)}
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
      )}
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
