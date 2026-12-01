import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, RefreshCw, Save } from "lucide-react";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";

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

function createPlanId(plans) {
  let suffix = plans.length + 1;
  let id = `custom-plan-${suffix}`;
  while (plans.some((plan) => plan.id === id)) {
    suffix += 1;
    id = `custom-plan-${suffix}`;
  }
  return id;
}

export default function AdminSubscriptionSettings({ fbUser, apiUrl }) {
  const [plans, setPlans] = useState([]);
  const [source, setSource] = useState("default");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadPlans = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/admin/subscription-plans`);
      setPlans(data.plans || []);
      setSource(data.source || "default");
    } catch (loadError) {
      logFrontendError("Could not load subscription plan settings", loadError);
      setError(getFriendlyErrorMessage(loadError, "Subscription settings could not be loaded. Please try again."));
    } finally {
      setLoading(false);
    }
  }, [fbUser, apiUrl]);

  useEffect(() => {
    loadPlans();
  }, [loadPlans]);

  const updatePlan = (index, field, value) => {
    setPlans((current) => current.map((plan, planIndex) =>
      planIndex === index ? { ...plan, [field]: value } : plan
    ));
    setError("");
    setNotice("");
  };

  const addPlan = () => {
    if (plans.length >= 20) return;
    setPlans((current) => [
      ...current,
      {
        id: createPlanId(current),
        name: "New subscription plan",
        amountUsd: 19.99,
        periodDays: 30,
        enabled: true,
        features: ["Full AI chart scans", "Scan history"],
      },
    ]);
    setNotice("");
    setError("");
  };

  const savePlans = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/admin/subscription-plans`, {
        method: "PUT",
        body: JSON.stringify({ plans }),
      });
      setPlans(data.plans || []);
      setSource(data.source || "admin");
      setNotice("Subscription plans saved. New checkout requests will use these prices and durations.");
    } catch (saveError) {
      logFrontendError("Could not save subscription plan settings", saveError);
      setError(getFriendlyErrorMessage(saveError, "Subscription settings could not be saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const enabledCount = plans.filter((plan) => plan.enabled).length;

  return (
    <section className="panel admin-plan-settings">
      <div className="admin-plan-settings-heading">
        <div>
          <p className="eyebrow">ADMIN TOOLS</p>
          <h2>Subscription settings</h2>
          <p className="muted">Set the amount in USD and access period used by checkout and payment approval.</p>
        </div>
        <div className="admin-plan-settings-actions">
          <span className={`plan-config-source ${source}`}>{source} configuration</span>
          <button type="button" className="button button-secondary button-small"
            onClick={loadPlans} disabled={loading || saving} aria-label="Refresh subscription plans">
            {loading ? <Loader2 className="icon spin" /> : <RefreshCw className="icon" />} Refresh
          </button>
        </div>
      </div>

      {error && <div className="inline-error" role="alert">{error}</div>}
      {notice && <div className="inline-success" role="status">{notice}</div>}
      {loading ? (
        <div className="loading-state"><Loader2 className="icon spin" /> Loading plans…</div>
      ) : (
        <form onSubmit={savePlans}>
          <div className="admin-plan-list">
            {plans.map((plan, index) => (
              <article className={`admin-plan-row ${plan.enabled ? "" : "disabled"}`} key={plan.id}>
                <div className="admin-plan-identity">
                  <label className="notes-field">
                    <span>Plan name</span>
                    <input required maxLength={80} value={plan.name}
                      onChange={(event) => updatePlan(index, "name", event.target.value)}
                      placeholder="Standard plan" />
                  </label>
                  <small>Plan ID: <code>{plan.id}</code></small>
                </div>
                <label className="notes-field">
                  <span>Amount (USD)</span>
                  <input type="number" required min="0.01" max="100000" step="0.01"
                    value={plan.amountUsd}
                    onChange={(event) => updatePlan(index, "amountUsd", event.target.value)}
                  />
                </label>
                <label className="notes-field">
                  <span>Period (days)</span>
                  <input type="number" required min="1" max="3650" step="1"
                    value={plan.periodDays}
                    onChange={(event) => updatePlan(index, "periodDays", event.target.value)}
                  />
                </label>
                <label className="admin-plan-enabled">
                  <input type="checkbox" checked={Boolean(plan.enabled)}
                    onChange={(event) => updatePlan(index, "enabled", event.target.checked)} />
                  <span>{plan.enabled ? "Enabled" : "Disabled"}</span>
                </label>
              </article>
            ))}
          </div>
          {!plans.length && <p className="empty-state">No subscription plans are configured.</p>}
          {plans.length > 0 && enabledCount === 0 && (
            <p className="admin-plan-validation" role="alert">At least one plan must remain enabled for checkout.</p>
          )}
          <div className="admin-plan-form-footer">
            <button type="button" className="button button-secondary" onClick={addPlan}
              disabled={plans.length >= 20 || saving}>
              <Plus className="icon" /> Add plan
            </button>
            <button type="submit" className="button button-primary"
              disabled={saving || loading || enabledCount === 0}>
              {saving ? <Loader2 className="icon spin" /> : <Save className="icon" />}
              {saving ? "Saving…" : "Save subscription settings"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
