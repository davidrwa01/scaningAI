import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Eye,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";
import { authenticatedJson, invalidateApiCache } from "./apiClient.js";

const PAYMENT_PAGE_SIZE = 50;
const paymentFilters = ["all", "pending", "approved", "rejected"];
 
function formatDate(value) {
  if (!value) return "Not available";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Not available"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function formatPrice(value) {
  return `$${Number(value).toFixed(2)}`;
}

function formatEnteredAmount(value, currency = "USD") {
  if (value === undefined || value === null || value === "") return "Not provided";
  const amount = Number(value);
  return Number.isFinite(amount)
    ? `${amount.toLocaleString(undefined, {
      maximumFractionDigits: currency === "RWF" ? 0 : 2,
    })} ${currency}`
    : "Not provided";
}

function formatFxRate(value) {
  const rate = Number(value);
  return Number.isFinite(rate)
    ? rate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "Not available";
}

export default function AdminPayments({
  fbUser,
  apiUrl,
  onPaymentsUpdated,
  initialFilter = "pending",
  showRecipientSettings = true,
  heading = "Payment proofs & subscriptions",
  description = "Review receipts before changing a user’s scanning access.",
}) {
  const [filter, setFilter] = useState(() =>
    paymentFilters.includes(initialFilter) ? initialFilter : "pending"
  );
  const [payments, setPayments] = useState([]);
  const [nextCursor, setNextCursor] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busyPaymentId, setBusyPaymentId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [rejecting, setRejecting] = useState(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [proofPreview, setProofPreview] = useState(null);
  const [proofLoadingId, setProofLoadingId] = useState("");

  const loadPayments = useCallback(async (showRefresh = false, force = false) => {
    setError("");
    setNotice("");
    if (showRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const data = await authenticatedJson(
        fbUser,
        `${apiUrl}/api/admin/payments?status=${encodeURIComponent(filter)}&limit=${PAYMENT_PAGE_SIZE}`,
        { force: force === true, cacheTtlMs: 10_000 }
      );
      setPayments(Array.isArray(data.payments) ? data.payments : []);
      setNextCursor(typeof data.nextCursor === "string" ? data.nextCursor : "");
      setHasMore(data.hasMore === true && Boolean(data.nextCursor));
    } catch (loadError) {
      logFrontendError("Could not load payment requests", loadError);
      setError(getFriendlyErrorMessage(loadError, "Payment requests could not be loaded. Please try again."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [fbUser, apiUrl, filter]);

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  const loadMorePayments = async () => {
    if (!nextCursor || loadingMore) return;
    setError("");
    setLoadingMore(true);
    try {
      const data = await authenticatedJson(
        fbUser,
        `${apiUrl}/api/admin/payments?status=${encodeURIComponent(filter)}&limit=${PAYMENT_PAGE_SIZE}&cursor=${encodeURIComponent(nextCursor)}`,
        { cacheTtlMs: 10_000 }
      );
      const nextPayments = Array.isArray(data.payments) ? data.payments : [];
      setPayments((current) => [...current, ...nextPayments]);
      setNextCursor(typeof data.nextCursor === "string" ? data.nextCursor : "");
      setHasMore(data.hasMore === true && Boolean(data.nextCursor));
    } catch (loadError) {
      logFrontendError("Could not load more payment requests", loadError);
      setError(getFriendlyErrorMessage(loadError, "More payment requests could not be loaded. Please try again."));
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => () => {
    if (proofPreview?.url) URL.revokeObjectURL(proofPreview.url);
  }, [proofPreview]);

  const review = async (payment, action, reason = "") => {
    setBusyPaymentId(payment.id);
    setError("");
    setNotice("");
    try {
      const data = await authenticatedJson(
        fbUser,
        `${apiUrl}/api/admin/payments/${encodeURIComponent(payment.id)}/review`,
        {
          method: "POST",
          body: JSON.stringify({ action, rejectionReason: reason }),
        }
      );
      const reviewNotice = action === "approve"
        ? `${payment.userEmail || payment.userDisplayName || "User"} approved through ${formatDate(data.subscriptionExpiresAt)}.`
        : "Payment proof rejected. The user can see your feedback and submit again.";
      setRejecting(null);
      setRejectionReason("");
      await loadPayments(true, true);
      await onPaymentsUpdated?.();
      setNotice(reviewNotice);
    } catch (reviewError) {
      logFrontendError("Could not review payment request", reviewError);
      setError(getFriendlyErrorMessage(reviewError, "The payment request could not be updated. Please try again."));
    } finally {
      setBusyPaymentId("");
    }
  };

  const showProof = async (payment) => {
    setProofLoadingId(payment.id);
    setError("");
    try {
      const token = await fbUser.getIdToken();
      const response = await fetch(
        `${apiUrl}/api/admin/payments/${encodeURIComponent(payment.id)}/proof`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || `Could not load proof (${response.status}).`);
      }
      const blob = await response.blob();
      setProofPreview({
        url: URL.createObjectURL(blob),
        title: `${payment.userDisplayName || payment.userEmail || "User"} · ${payment.planName}`,
      });
    } catch (proofError) {
      logFrontendError("Could not load payment proof", proofError);
      setError(getFriendlyErrorMessage(proofError, "The payment receipt could not be opened. Please try again."));
    } finally {
      setProofLoadingId("");
    }
  };

  return (
    <section className="panel admin-payments-panel">
      {showRecipientSettings && <PaymentRecipientSettings fbUser={fbUser} apiUrl={apiUrl} />}

      <div className="section-heading admin-payments-heading">
        <div>
          <h2>{heading}</h2>
          <p className="muted">{description}</p>
        </div>
        <button type="button" className="button button-secondary" onClick={() => loadPayments(true, true)} disabled={refreshing}>
          {refreshing ? <Loader2 className="icon spin" /> : <RefreshCw className="icon" />}
          Refresh
        </button>
      </div>

      <div className="filter-tabs" role="tablist" aria-label="Filter payment requests">
        {paymentFilters.map((status) => (
          <button type="button" key={status} role="tab" aria-selected={filter === status}
            className={`filter-tab ${filter === status ? "selected" : ""}`}
            onClick={() => setFilter(status)}>
            {status[0].toUpperCase() + status.slice(1)}
          </button>
        ))}
      </div>

      {error && <div className="inline-error" role="alert">{error}</div>}
      {notice && <div className="inline-success" role="status">{notice}</div>}
      {loading ? (
        <div className="loading-state"><Loader2 className="icon spin" /> Loading payment requests…</div>
      ) : payments.length ? (
        <div className="admin-payment-list">
          {payments.map((payment) => (
            <article className="admin-payment-row" key={payment.id}>
              <div className="admin-payment-identity">
                <strong>{payment.userDisplayName || "Trader"}</strong>
                <span>{payment.userEmail || "Email unavailable"}</span>
              </div>
              <div className="admin-payment-plan">
                <strong>{payment.planName} · {formatPrice(payment.amountUsd)} USD</strong>
                <span>{payment.planDurationDays} days · {payment.paymentMethod || payment.paymentMethodLabel || payment.paymentMethodId}</span>
                {payment.paymentMethodType === "local" && payment.currency === "RWF" ? (
                  <>
                    <span>Amount submitted: {formatEnteredAmount(payment.amountRwf ?? payment.amountEntered, "RWF")} · Plan price: {formatPrice(payment.planAmountUsd ?? payment.amountUsd)} USD</span>
                    <span>Rate used: 1 USD ≈ {formatFxRate(payment.fxRateUsed)} RWF{payment.fxIsFallback ? " (fallback)" : ""}</span>
                  </>
                ) : payment.paymentMethodType === "local" ? (
                  <span>Amount entered: {formatEnteredAmount(payment.amountEntered, payment.currency)}</span>
                ) : (
                  <span>{payment.cryptoAsset} / {payment.network} · Amount entered: {formatEnteredAmount(payment.amountEntered ?? payment.amountUsd, payment.currency || "USD")}</span>
                )}
              </div>
              <div className="admin-payment-reference">
                <span>Reference / TxID</span>
                <strong>{payment.referenceOrTxId || payment.txIdOrReference}</strong>
              </div>
              <div className="admin-payment-meta">
                <span className={`payment-status-badge ${payment.status}`}>{payment.status}</span>
                <small>{formatDate(payment.createdAt)}</small>
              </div>
              <div className="admin-payment-actions">
                {payment.proofAvailable && (
                  <button type="button" className="button button-small button-secondary"
                    onClick={() => showProof(payment)} disabled={proofLoadingId === payment.id}>
                    {proofLoadingId === payment.id ? <Loader2 className="icon spin" /> : <Eye className="icon" />}
                    View proof
                  </button>
                )}
                {payment.status === "pending" && (
                  <>
                    <button type="button" className="button button-small button-success"
                      onClick={() => review(payment, "approve")} disabled={busyPaymentId === payment.id}>
                      {busyPaymentId === payment.id ? <Loader2 className="icon spin" /> : <Check className="icon" />}
                      Approve
                    </button>
                    <button type="button" className="button button-small button-danger"
                      onClick={() => { setRejecting(payment); setRejectionReason(""); }}
                      disabled={busyPaymentId === payment.id}>
                      Reject
                    </button>
                  </>
                )}
                {payment.rejectionReason && <small className="payment-rejection-reason">{payment.rejectionReason}</small>}
                {payment.subscriptionExpiresAt && <small>Access until {formatDate(payment.subscriptionExpiresAt)}</small>}
              </div>
            </article>
          ))}
          {hasMore && (
            <div className="admin-payment-load-more">
              <button type="button" className="button button-secondary" onClick={loadMorePayments} disabled={loadingMore}>
                {loadingMore ? <Loader2 className="icon spin" /> : null}
                {loadingMore ? "Loading more…" : "Load more payments"}
              </button>
            </div>
          )}
        </div>
      ) : (
        <p className="empty-state">No {filter === "all" ? "" : `${filter} `}payment requests found.</p>
      )}

      {rejecting && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setRejecting(null);
        }}>
          <form className="confirm-modal payment-reject-modal" role="dialog" aria-modal="true"
            aria-labelledby="payment-reject-title" onSubmit={(event) => {
              event.preventDefault();
              review(rejecting, "reject", rejectionReason);
            }}>
            <button type="button" className="icon-button modal-close" onClick={() => setRejecting(null)}
              aria-label="Close rejection form"><X className="icon" /></button>
            <h2 id="payment-reject-title">Reject payment proof?</h2>
            <p>Tell {rejecting.userDisplayName || rejecting.userEmail || "the user"} what needs to be corrected.</p>
            <label className="notes-field">Reason
              <textarea required maxLength={500} value={rejectionReason}
                onChange={(event) => setRejectionReason(event.target.value)}
                placeholder="For example: Amount mismatch or unreadable receipt" />
            </label>
            <div className="modal-actions">
              <button type="button" className="button button-secondary" onClick={() => setRejecting(null)}>Cancel</button>
              <button type="submit" className="button button-danger" disabled={!rejectionReason.trim() || busyPaymentId === rejecting.id}>
                {busyPaymentId === rejecting.id ? <Loader2 className="icon spin" /> : null} Confirm rejection
              </button>
            </div>
          </form>
        </div>
      )}

      {proofPreview && (
        <div className="modal-backdrop proof-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setProofPreview(null);
        }}>
          <div className="proof-modal" role="dialog" aria-modal="true" aria-label="Payment proof preview">
            <div className="proof-modal-heading">
              <strong>{proofPreview.title}</strong>
              <button type="button" className="icon-button" onClick={() => setProofPreview(null)} aria-label="Close proof preview">
                <X className="icon" />
              </button>
            </div>
            <img src={proofPreview.url} alt={`Payment proof: ${proofPreview.title}`} />
          </div>
        </div>
      )}
    </section>
  );
}

export function PaymentRecipientSettings({ fbUser, apiUrl }) {
  const [settings, setSettings] = useState({
    asset: "USDT",
    email: "",
    payId: "",
    wallets: [],
  });
  const [source, setSource] = useState("unconfigured");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/admin/payment-config`);
      setSettings({
        asset: data.settings?.asset || "USDT",
        email: data.settings?.email || "",
        payId: data.settings?.payId || "",
        wallets: Array.isArray(data.settings?.wallets)
          ? data.settings.wallets.map((wallet) => ({
            asset: wallet.asset || data.settings?.asset || "USDT",
            network: wallet.network || "",
            address: wallet.address || "",
          }))
          : [],
      });
      setSource(data.source || "unconfigured");
    } catch (loadError) {
      logFrontendError("Could not load payment recipient settings", loadError);
      setError(getFriendlyErrorMessage(loadError, "Payment settings could not be loaded. Please try again."));
    } finally {
      setLoading(false);
    }
  }, [fbUser, apiUrl]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const updateSetting = (field, value) => {
    setSettings((current) => ({ ...current, [field]: value }));
    setError("");
    setNotice("");
  };

  const updateWallet = (index, field, value) => {
    setSettings((current) => ({
      ...current,
      wallets: current.wallets.map((wallet, walletIndex) =>
        walletIndex === index ? { ...wallet, [field]: value } : wallet
      ),
    }));
    setError("");
    setNotice("");
  };

  const saveSettings = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/admin/payment-config`, {
        method: "PUT",
        body: JSON.stringify(settings),
      });
      setSettings(data.settings);
      setSource(data.source || "admin");
      invalidateApiCache(`${apiUrl}/api/admin/payment-config`);
      invalidateApiCache(`${apiUrl}/api/payments/config`);
      setNotice(
        data.settings.email || data.settings.payId || data.settings.wallets?.length
          ? "Payment recipients saved. Users can now load these payment instructions."
          : "Settings saved with no recipients. User checkout remains disabled until a recipient is added."
      );
    } catch (saveError) {
      logFrontendError("Could not save payment recipient settings", saveError);
      setError(getFriendlyErrorMessage(saveError, "Payment settings could not be saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="admin-payment-settings">
      <div className="admin-payment-settings-heading">
        <div>
          <h3>Binance payment recipients</h3>
          <p className="muted">
            Add the accounts and wallet networks users should pay. Checkout uses the configured details below.
          </p>
        </div>
        <span className={`payment-config-source ${source}`}>
          {source === "admin" ? "Admin settings" : source === "environment" ? "Environment settings" : "Not configured"}
        </span>
      </div>
      {source === "environment" && (
        <p className="admin-payment-config-note">
          Showing the current environment configuration. Saving here replaces it with these editable settings.
        </p>
      )}
      {!loading && !error &&
        !settings.email && !settings.payId && !settings.wallets.length && (
        <p className="admin-payment-config-warning" role="status">
          The administrator has not configured a Binance email, Pay ID, or wallet address. Do not send funds yet.
        </p>
      )}
      {error && <div className="inline-error" role="alert">{error}</div>}
      {notice && <div className="inline-success" role="status">{notice}</div>}
      {loading ? (
        <div className="loading-state"><Loader2 className="icon spin" /> Loading payment settings…</div>
      ) : (
        <form className="admin-payment-settings-form" onSubmit={saveSettings}>
          <div className="admin-payment-settings-grid">
            <label className="notes-field">
              <span>Payment asset for Email / Pay ID</span>
              <input
                value={settings.asset}
                onChange={(event) => updateSetting("asset", event.target.value.toUpperCase())}
                maxLength={12}
                placeholder="USDT"
                required
              />
            </label>
            <label className="notes-field">
              <span>Binance payment email <span className="muted">(optional)</span></span>
              <input
                type="email"
                value={settings.email}
                onChange={(event) => updateSetting("email", event.target.value)}
                maxLength={254}
                placeholder="payments@example.com"
              />
            </label>
            <label className="notes-field">
              <span>Binance Pay ID <span className="muted">(optional)</span></span>
              <input
                value={settings.payId}
                onChange={(event) => updateSetting("payId", event.target.value)}
                maxLength={100}
                placeholder="Enter your Binance Pay ID"
              />
            </label>
          </div>

          <div className="admin-payment-wallet-heading">
            <div>
              <strong>Wallet transfers</strong>
              <span className="muted">Every address must have its exact network and asset.</span>
            </div>
            <button type="button" className="button button-small button-secondary"
              onClick={() => updateSetting("wallets", [
                ...settings.wallets,
                { asset: settings.asset || "USDT", network: "", address: "" },
              ])}
              disabled={settings.wallets.length >= 10}>
              Add wallet
            </button>
          </div>
          {settings.wallets.map((wallet, index) => (
            <div className="admin-payment-wallet-row" key={`wallet-${index}`}>
              <label className="notes-field">
                <span>Asset</span>
                <input value={wallet.asset}
                  onChange={(event) => updateWallet(index, "asset", event.target.value.toUpperCase())}
                  maxLength={12} placeholder="USDT" required />
              </label>
              <label className="notes-field">
                <span>Network</span>
                <input value={wallet.network}
                  onChange={(event) => updateWallet(index, "network", event.target.value)}
                  maxLength={60} placeholder="BEP20" required />
              </label>
              <label className="notes-field wallet-address-field">
                <span>Wallet address</span>
                <input value={wallet.address}
                  onChange={(event) => updateWallet(index, "address", event.target.value)}
                  maxLength={200} placeholder="Enter the receiving address" required />
              </label>
              <button type="button" className="icon-button admin-wallet-remove"
                onClick={() => updateSetting("wallets", settings.wallets.filter((_, walletIndex) => walletIndex !== index))}
                aria-label={`Remove wallet ${index + 1}`}>
                <X />
              </button>
            </div>
          ))}
          {!settings.wallets.length && (
            <p className="admin-payment-wallet-empty">No wallet methods added.</p>
          )}

          <div className="admin-payment-settings-actions">
            <p className="muted">Leave unused recipient fields blank. Double-check every address and network before saving.</p>
            <button type="submit" className="button button-primary" disabled={saving}>
              {saving ? <Loader2 className="icon spin" /> : null}
              {saving ? "Saving…" : "Save payment settings"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
