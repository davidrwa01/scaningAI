import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, Save, Trash2 } from "lucide-react";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";

const EMPTY_METRICS = {
  trackedWinRate: "",
  trackedSampleSize: "",
  trackedWinRateNote: "",
  averageRiskReward: "",
  averageRiskRewardNote: "",
  averageScanSeconds: "",
  averageScanSpeedNote: "",
};

async function authenticatedJson(fbUser, url, options = {}) {
  const token = await fbUser.getIdToken();
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

function toFormValues(metrics = {}) {
  return Object.fromEntries(Object.keys(EMPTY_METRICS).map((key) => [
    key,
    metrics[key] === null || metrics[key] === undefined ? "" : String(metrics[key]),
  ]));
}

function toPayload(values) {
  return {
    ...values,
    trackedWinRate: values.trackedWinRate === "" ? null : Number(values.trackedWinRate),
    trackedSampleSize: values.trackedSampleSize === "" ? null : Number(values.trackedSampleSize),
    averageRiskReward: values.averageRiskReward === "" ? null : Number(values.averageRiskReward),
    averageScanSeconds: values.averageScanSeconds === "" ? null : Number(values.averageScanSeconds),
  };
}

export default function AdminPerformanceMetrics({ fbUser, apiUrl }) {
  const [values, setValues] = useState(EMPTY_METRICS);
  const [source, setSource] = useState("default");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadMetrics = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/admin/performance-metrics`);
      setValues(toFormValues(data.metrics));
      setSource(data.source || "default");
    } catch (loadError) {
      logFrontendError("Could not load public performance metrics", loadError);
      setError(getFriendlyErrorMessage(loadError, "Performance metrics could not be loaded. Please try again."));
    } finally {
      setLoading(false);
    }
  }, [fbUser, apiUrl]);

  useEffect(() => {
    loadMetrics();
  }, [loadMetrics]);

  const updateValue = (field, value) => {
    setValues((current) => ({ ...current, [field]: value }));
    setError("");
    setNotice("");
  };

  const persistMetrics = async (metrics, successMessage) => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/admin/performance-metrics`, {
        method: "PUT",
        body: JSON.stringify(metrics),
      });
      setValues(toFormValues(data.metrics));
      setSource(data.source || "admin");
      try {
        window.dispatchEvent(new CustomEvent("smartkorafx:performance-metrics", { detail: data.metrics }));
        if (typeof BroadcastChannel !== "undefined") {
          const channel = new BroadcastChannel("smartkorafx-performance-metrics");
          channel.postMessage(data.metrics);
          channel.close();
        }
      } catch (syncError) {
        logFrontendError("Could not notify open Landing Pages about saved metrics", syncError);
      }
      setNotice(successMessage);
    } catch (saveError) {
      logFrontendError("Could not save public performance metrics", saveError);
      setError(getFriendlyErrorMessage(saveError, "Performance metrics could not be saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const saveMetrics = (event) => {
    event.preventDefault();
    persistMetrics(toPayload(values), "Public performance metrics saved.");
  };

  const clearMetrics = () => {
    persistMetrics({ ...EMPTY_METRICS, trackedWinRate: null, trackedSampleSize: null, averageRiskReward: null, averageScanSeconds: null },
      "All public performance metrics have been cleared.");
  };

  return (
    <section className="panel admin-plan-settings admin-performance-settings">
      <div className="admin-plan-settings-heading">
        <div>
          <p className="eyebrow">ADMIN TOOLS</p>
          <h2>Performance metrics</h2>
          <p className="muted">Publish measured results on the Landing Page. Leave a value blank to show “Not published”.</p>
        </div>
        <div className="admin-plan-settings-actions">
          <span className={`plan-config-source ${source}`}>{source} configuration</span>
          <button type="button" className="button button-secondary button-small"
            onClick={loadMetrics} disabled={loading || saving} aria-label="Refresh performance metrics">
            {loading ? <Loader2 className="icon spin" /> : <RefreshCw className="icon" />} Refresh
          </button>
        </div>
      </div>

      {error && <div className="inline-error" role="alert">{error}</div>}
      {notice && <div className="inline-success" role="status">{notice}</div>}
      {loading ? (
        <div className="loading-state"><Loader2 className="icon spin" /> Loading metrics…</div>
      ) : (
        <form className="admin-performance-form" onSubmit={saveMetrics}>
          <div className="admin-performance-grid">
            <label className="notes-field">
              <span>Tracked setup win rate (%)</span>
              <input type="number" min="0" max="100" step="0.1" value={values.trackedWinRate}
                onChange={(event) => updateValue("trackedWinRate", event.target.value)}
                placeholder="Not published" />
            </label>
            <label className="notes-field">
              <span>Tracked sample size</span>
              <input type="number" min="1" max="100000000" step="1" value={values.trackedSampleSize}
                onChange={(event) => updateValue("trackedSampleSize", event.target.value)}
                required={values.trackedWinRate !== ""} placeholder="Required with win rate" />
            </label>
            <label className="notes-field admin-performance-wide">
              <span>Win-rate method / sample-basis note</span>
              <input type="text" maxLength="240" value={values.trackedWinRateNote}
                onChange={(event) => updateValue("trackedWinRateNote", event.target.value)}
                required={values.trackedWinRate !== ""}
                placeholder="e.g. Setups reaching TP1 before SL; sample period and tracking method" />
            </label>
            <label className="notes-field">
              <span>Average risk-to-reward (R)</span>
              <input type="number" min="0.1" max="100" step="0.1" value={values.averageRiskReward}
                onChange={(event) => updateValue("averageRiskReward", event.target.value)}
                placeholder="e.g. 2.0" />
            </label>
            <label className="notes-field">
              <span>Average scan speed (seconds)</span>
              <input type="number" min="0.1" max="3600" step="0.1" value={values.averageScanSeconds}
                onChange={(event) => updateValue("averageScanSeconds", event.target.value)}
                placeholder="e.g. 4.5" />
            </label>
            <label className="notes-field">
              <span>Risk-to-reward note</span>
              <input type="text" maxLength="240" value={values.averageRiskRewardNote}
                onChange={(event) => updateValue("averageRiskRewardNote", event.target.value)}
                placeholder="Optional context" />
            </label>
            <label className="notes-field">
              <span>Scan-speed note</span>
              <input type="text" maxLength="240" value={values.averageScanSpeedNote}
                onChange={(event) => updateValue("averageScanSpeedNote", event.target.value)}
                placeholder="Optional context" />
            </label>
          </div>
          <p className="admin-performance-disclosure">
            Publish only results backed by a documented sample and method. These figures are historical and do not guarantee future outcomes.
          </p>
          <div className="admin-plan-form-footer">
            <button type="button" className="button button-secondary" onClick={clearMetrics}
              disabled={saving || loading}>
              {saving ? <Loader2 className="icon spin" /> : <Trash2 className="icon" />} Clear published metrics
            </button>
            <button type="submit" className="button button-primary" disabled={saving || loading}>
              {saving ? <Loader2 className="icon spin" /> : <Save className="icon" />}
              {saving ? "Saving…" : "Save metrics"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
