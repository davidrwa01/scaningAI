import { useCallback, useEffect, useMemo, useState } from "react";
import { BellRing, Loader2, RefreshCw, Send, Smartphone } from "lucide-react";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";
import { authenticatedJson } from "./apiClient.js";

const AUDIENCE_OPTIONS = [
  { value: "all", label: "All users" },
  { value: "active", label: "Active subscribers" },
  { value: "expired", label: "Expired subscriptions" },
  { value: "none", label: "No subscription" },
  { value: "single", label: "Specific user" },
];

const AUDIENCE_LABELS = Object.fromEntries(AUDIENCE_OPTIONS.map((option) => [option.value, option.label]));

function formatPushDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export default function AdminPushNotifications({ fbUser, apiUrl, users = [] }) {
  const [history, setHistory] = useState([]);
  const [audienceCounts, setAudienceCounts] = useState({ all: 0, active: 0, expired: 0, none: 0 });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [audience, setAudience] = useState("all");
  const [targetUserId, setTargetUserId] = useState("");
  const [actionUrl, setActionUrl] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadPushData = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/admin/push-notifications`, {
        force: force === true,
        cacheTtlMs: 15_000,
      });
      setHistory(Array.isArray(data.notifications) ? data.notifications : []);
      setAudienceCounts({
        all: Number(data.audienceCounts?.all) || 0,
        active: Number(data.audienceCounts?.active) || 0,
        expired: Number(data.audienceCounts?.expired) || 0,
        none: Number(data.audienceCounts?.none) || 0,
      });
    } catch (loadError) {
      logFrontendError("Could not load push notification data", loadError);
      setError(getFriendlyErrorMessage(loadError, "Push notification data could not be loaded. Please try again."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [fbUser, apiUrl]);

  useEffect(() => {
    void loadPushData();
  }, [loadPushData]);

  const selectableUsers = useMemo(
    () => (Array.isArray(users) ? users : []).filter((user) => user?.uid && !user.deletionPending && !user.deleted),
    [users]
  );

  const audienceCount = audience === "single"
    ? (targetUserId ? 1 : 0)
    : (audienceCounts[audience] ?? 0);

  const audienceCountText = audience === "single"
    ? (targetUserId ? "1 selected account. They must have phone alerts enabled." : "Choose a registered account below.")
    : `${audienceCount.toLocaleString()} device${audienceCount === 1 ? "" : "s"} with phone alerts enabled will receive this notification.`;

  const canSend = Boolean(
    title.trim() &&
    message.trim() &&
    (audience !== "single" || targetUserId) &&
    !sending
  );

  const sendNotification = async (event) => {
    event.preventDefault();
    if (!canSend) return;
    setSending(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        title: title.trim(),
        message: message.trim(),
        audience,
        actionUrl: actionUrl.trim() || "/",
      };
      if (audience === "single") payload.targetUserId = targetUserId;
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/admin/push-notifications`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const sent = Number(data.sentCount) || 0;
      const failed = Number(data.failedCount) || 0;
      setNotice(`Sent to ${sent.toLocaleString()} device${sent === 1 ? "" : "s"}${failed ? ` · ${failed.toLocaleString()} failed` : ""}.`);
      setTitle("");
      setMessage("");
      setActionUrl("");
      if (audience === "single") setTargetUserId("");
      await loadPushData(true);
    } catch (sendError) {
      logFrontendError("Could not send push notification", sendError);
      setError(getFriendlyErrorMessage(sendError, "The notification could not be sent. Please try again."));
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="adm-panel adm-push-panel">
      <div className="adm-panel-heading">
        <div>
          <p className="adm-kicker">Communication</p>
          <h2>Push notifications</h2>
          <p>Send alerts directly to users&apos; phone notification trays, even when the app is closed.</p>
        </div>
        <div className="adm-panel-heading-action">
          <button
            type="button"
            className="adm-icon-btn"
            aria-label="Refresh push notification history"
            onClick={() => loadPushData(true)}
            disabled={loading || refreshing || sending}
          >
            {loading || refreshing ? <Loader2 className="spin" /> : <RefreshCw />}
          </button>
        </div>
      </div>

      <div className="adm-push-summary" aria-label="Devices with phone alerts enabled">
        <div><span>All devices</span><strong className="tabular">{audienceCounts.all.toLocaleString()}</strong></div>
        <div><span>Active subscribers</span><strong className="tabular">{audienceCounts.active.toLocaleString()}</strong></div>
        <div><span>Expired</span><strong className="tabular">{audienceCounts.expired.toLocaleString()}</strong></div>
        <div><span>No subscription</span><strong className="tabular">{audienceCounts.none.toLocaleString()}</strong></div>
      </div>

      {error ? <div className="adm-alert adm-alert-error" role="alert">{error}</div> : null}
      {notice ? <div className="adm-alert adm-alert-success" role="status">{notice}</div> : null}

      <div className="adm-push-layout">
        <form className="adm-push-form" onSubmit={sendNotification}>
          <div className="adm-push-card">
            <div className="adm-push-card-head">
              <span className="adm-push-card-icon"><BellRing /></span>
              <div>
                <strong>Compose notification</strong>
                <small>Short, clear alerts work best on phone lock screens.</small>
              </div>
            </div>

            <label className="notes-field">
              <span>Title <small className="adm-muted">{title.length}/120</small></span>
              <input
                required
                maxLength={120}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="New AI scan alert"
              />
            </label>

            <label className="notes-field">
              <span>Message <small className="adm-muted">{message.length}/1000</small></span>
              <textarea
                required
                maxLength={1000}
                rows={4}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                placeholder="Write a clear message for your users…"
              />
            </label>

            <label className="notes-field">
              <span>Audience</span>
              <select value={audience} onChange={(event) => setAudience(event.target.value)}>
                {AUDIENCE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>

            {audience === "single" ? (
              <label className="notes-field">
                <span>Specific user</span>
                <select
                  required
                  value={targetUserId}
                  onChange={(event) => setTargetUserId(event.target.value)}
                >
                  <option value="">Select a registered account</option>
                  {selectableUsers.map((user) => (
                    <option key={user.uid} value={user.uid}>
                      {user.displayName || user.email || user.uid} · {user.email || user.uid}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <div className="adm-push-audience-note" role="status">
              <Smartphone aria-hidden="true" />
              <span>{audienceCountText}</span>
            </div>

            <label className="notes-field">
              <span>Link when tapped <small className="adm-muted">optional</small></span>
              <input
                maxLength={500}
                value={actionUrl}
                onChange={(event) => setActionUrl(event.target.value)}
                placeholder="/billing or /scanner"
              />
            </label>

            <button type="submit" className="adm-btn adm-btn-primary adm-push-send" disabled={!canSend}>
              {sending ? <Loader2 className="spin" /> : <Send />}
              {sending ? "Sending…" : "Send notification"}
            </button>
          </div>

          <div className="adm-push-preview" aria-label="Notification preview">
            <div className="adm-push-preview-head">
              <img src="/favicon.ico" alt="" />
              <strong>SMART-KORAFX</strong>
              <small>now</small>
            </div>
            <strong className="adm-push-preview-title">{title.trim() || "Notification title"}</strong>
            <p>{message.trim() || "Your message will appear in the user's notification tray."}</p>
            {actionUrl.trim() ? <small className="adm-push-preview-link">Opens {actionUrl.trim()}</small> : null}
          </div>
        </form>

        <div className="adm-push-history">
          <div className="adm-push-history-head">
            <div>
              <strong>Sent history</strong>
              <small>Latest broadcasts stored by the backend.</small>
            </div>
            {refreshing ? <Loader2 className="spin" aria-label="Refreshing history" /> : null}
          </div>
          {loading && !history.length ? (
            <div className="loading-state"><Loader2 className="icon spin" /> Loading push notifications…</div>
          ) : history.length ? (
            <div className="adm-table-wrap">
              <table className="adm-data-table adm-push-table">
                <thead>
                  <tr>
                    <th>Notification</th>
                    <th>Audience</th>
                    <th>Sent</th>
                    <th>Failed</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <strong className="adm-push-history-title">{item.title || "Notification"}</strong>
                        {item.message ? <small className="adm-push-history-message">{item.message}</small> : null}
                      </td>
                      <td>
                        <span className={`adm-pill adm-push-pill is-${item.audience || "all"}`}>
                          {AUDIENCE_LABELS[item.audience] || item.audience || "All users"}
                        </span>
                      </td>
                      <td className="tabular">{Number(item.sentCount) || 0}</td>
                      <td className="tabular">{Number(item.failedCount) || 0}</td>
                      <td className="adm-push-history-date">{formatPushDate(item.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="adm-empty">
              <span className="adm-empty-icon" aria-hidden="true"><BellRing /></span>
              <strong>No push notifications sent yet</strong>
              <p>Compose a notification to reach users&apos; phone notification trays.</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
