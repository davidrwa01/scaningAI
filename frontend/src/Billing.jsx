import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Clock3,
  Copy,
  CreditCard,
  Eye,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";

const MAX_ORIGINAL_PROOF_BYTES = 5 * 1024 * 1024;
const MAX_COMPRESSED_PROOF_BYTES = 600 * 1024;
const ACCEPTED_PROOF_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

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
  const responseText = await response.text();
  let data = {};
  try {
    data = responseText ? JSON.parse(responseText) : {};
  } catch (parseError) {
    logFrontendError("Payment service returned an unreadable response", {
      status: response.status,
      error: parseError,
    });
    if (response.status === 413) {
      throw new Error("The payment screenshot request is too large. Choose an image no larger than 5 MB.");
    }
    if (!response.ok) {
      throw new Error("The payment service could not complete your request. Please try again.");
    }
    throw new Error("The payment service returned an unreadable response.");
  }
  if (!response.ok) {
    if (data.error) throw new Error(data.error);
    if (response.status === 413) {
      throw new Error("The payment screenshot request is too large. Choose an image no larger than 5 MB.");
    }
    throw new Error("The payment service could not complete your request. Please try again.");
  }
  return data;
}

function formatPrice(value) {
  return `$${Number(value).toFixed(2)}`;
}

function formatFxRate(value) {
  return Number(value).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatDate(value) {
  if (!value) return "Not available";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Not available"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function FxRateReadout({ quote, loading, error }) {
  if (!quote) {
    return (
      <div className="fx-rate-readout" role="status">
        {loading ? "Loading USD/RWF exchange rate…" : error || "USD/RWF exchange rate is unavailable."}
      </div>
    );
  }
  return (
    <div className={`fx-rate-readout ${quote.isFallback ? "fallback" : ""}`}>
      <strong>{quote.isFallback ? "Fallback USD/RWF rate" : "Live USD/RWF rate"}</strong>
      <span className="tabular">1 USD ≈ {formatFxRate(quote.rate)} RWF</span>
      <small>Updated {formatDate(quote.updatedAt)} · {quote.source}</small>
      {quote.isFallback && <small>Live provider was unavailable; this estimate can differ from the transfer quote.</small>}
    </div>
  );
}

async function compressProof(file) {
  const sourceUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("This image could not be opened. Choose a JPEG, PNG, or WebP screenshot."));
      image.src = sourceUrl;
    });

    const pixels = image.naturalWidth * image.naturalHeight;
    if (!pixels || pixels > 40000000) {
      throw new Error("This image is too large to process. Choose a smaller screenshot.");
    }

    const initialScale = Math.min(1, 2000 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not prepare the payment image.");

    for (const dimensionScale of [1, 0.85, 0.7, 0.55, 0.4]) {
      const scale = initialScale * dimensionScale;
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);

      for (const quality of [0.85, 0.7, 0.55, 0.4]) {
        const blob = await new Promise((resolve, reject) => {
          canvas.toBlob((result) => {
            if (result) resolve(result);
            else reject(new Error("Your browser could not compress the payment image."));
          }, "image/jpeg", quality);
        });
        if (!ACCEPTED_PROOF_TYPES.has(blob.type)) {
          throw new Error("Your browser returned an unsupported image format.");
        }
        if (blob.size > MAX_COMPRESSED_PROOF_BYTES) continue;

        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
          reader.onerror = () => reject(new Error("Could not read the compressed payment image."));
          reader.readAsDataURL(blob);
        });
        const base64 = dataUrl.split(",")[1];
        if (!base64) throw new Error("Could not read the compressed payment image.");
        return {
          base64,
          mimeType: blob.type,
          previewUrl: URL.createObjectURL(blob),
          fileName: file.name,
          size: blob.size,
        };
      }
    }
    throw new Error("This screenshot could not be compressed enough. Choose a smaller image.");
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

export default function Billing({
  fbUser,
  apiUrl,
  onBack,
  onProfileRefresh,
  profile,
  lockedPage = false,
  initialPlanId = "",
}) {
  const [config, setConfig] = useState(null);
  const [payments, setPayments] = useState([]);
  const [subscription, setSubscription] = useState(null);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [selectedMethodId, setSelectedMethodId] = useState("");
  const [selectedLocalAmount, setSelectedLocalAmount] = useState(null);
  const [amountModalOpen, setAmountModalOpen] = useState(false);
  const [amountInput, setAmountInput] = useState("");
  const [amountError, setAmountError] = useState("");
  const [amountTouched, setAmountTouched] = useState(false);
  const [fxQuote, setFxQuote] = useState(null);
  const [fxLoading, setFxLoading] = useState(false);
  const [fxError, setFxError] = useState("");
  const [reference, setReference] = useState("");
  const [proof, setProof] = useState(null);
  const [proofPreview, setProofPreview] = useState("");
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");
  const [error, setError] = useState("");
  const [statusError, setStatusError] = useState("");
  const [success, setSuccess] = useState("");
  const [pendingProofUrl, setPendingProofUrl] = useState("");
  const [pendingProofLoading, setPendingProofLoading] = useState(false);
  const [pendingProofError, setPendingProofError] = useState("");
  const [proofModalOpen, setProofModalOpen] = useState(false);

  const selectedPlan = useMemo(
    () => config?.plans?.find((plan) => plan.id === selectedPlanId) || null,
    [config, selectedPlanId]
  );
  const paymentMethods = useMemo(
    () => [...(config?.methods || []), ...(config?.localMethods || [])],
    [config]
  );
  const selectedMethod = useMemo(
    () => paymentMethods.find((method) => method.id === selectedMethodId) || null,
    [paymentMethods, selectedMethodId]
  );
  const isLocalPayment = selectedMethod?.type === "local";
  const isRwfLocalPayment = isLocalPayment && selectedMethod.currency === "RWF";
  const convertedLocalAmount = isRwfLocalPayment && selectedPlan && fxQuote
    ? Math.round(selectedPlan.priceUsd * fxQuote.rate)
    : null;
  const suggestedLocalAmount = isRwfLocalPayment
    ? convertedLocalAmount
    : isLocalPayment
      ? selectedMethod.suggestedAmountsByPlan?.[selectedPlan?.id]
      : null;
  const confirmedLocalAmount = selectedLocalAmount?.methodId === selectedMethod?.id &&
    selectedLocalAmount?.planId === selectedPlan?.id
    ? selectedLocalAmount
    : null;
  const pendingPaymentRequest = payments.find((payment) => payment.status === "pending") || null;
  const pendingPayment = Boolean(pendingPaymentRequest);
  const latestPayment = payments[0] || null;
  const expiryTimestamp = subscription?.subscriptionExpiresAt
    ? Date.parse(subscription.subscriptionExpiresAt)
    : NaN;
  const subscriptionExpired = Number.isFinite(expiryTimestamp) && expiryTimestamp <= Date.now();
  const subscriptionLabel = subscriptionExpired
    ? subscription?.billingStatus === "pending_verification"
      ? "expired · renewal pending"
      : "expired"
    : subscription?.subscriptionStatus
      ? subscription.subscriptionStatus.replace(/_/g, " ")
      : subscription?.billingStatus
        ? subscription.billingStatus.replace(/_/g, " ")
        : subscription?.isApproved
          ? "manual access · no expiry"
          : "no subscription payment recorded";
  const amountToCopy = selectedPlan && selectedMethod
    ? isLocalPayment
      ? confirmedLocalAmount
        ? `${Number(confirmedLocalAmount.amountEntered).toLocaleString()} ${confirmedLocalAmount.currency}`
        : suggestedLocalAmount
          ? `${Number(suggestedLocalAmount).toLocaleString()} ${selectedMethod.currency}`
          : ""
      : selectedMethod.asset === "USDT"
        ? `${selectedPlan.priceUsd.toFixed(2)} USDT`
        : `${formatPrice(selectedPlan.priceUsd)} USD`
    : "";
  const cryptoAmountInstruction = selectedPlan && selectedMethod && !isLocalPayment
    ? selectedMethod.asset === "USDT"
      ? `Send exactly ${selectedPlan.priceUsd.toFixed(2)} USDT.`
      : `The plan is priced at ${formatPrice(selectedPlan.priceUsd)} USD. Confirm Binance's displayed ${selectedMethod.asset} equivalent before sending.`
    : "";

  const loadPaymentConfig = useCallback(async (isActive = () => true) => {
    setLoadingConfig(true);
    setError("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/payments/config`);
      if (!isActive()) return;
      setConfig(data);
      const availableMethods = [...(data.methods || []), ...(data.localMethods || [])];
      setSelectedPlanId((current) =>
        data.plans?.some((plan) => plan.id === current)
          ? current
          : data.plans?.some((plan) => plan.id === initialPlanId)
            ? initialPlanId
            : data.plans?.[0]?.id || ""
      );
      setSelectedMethodId((current) =>
        availableMethods.some((method) => method.id === current)
          ? current
          : data.methods?.[0]?.id || data.localMethods?.[0]?.id || ""
      );
    } catch (loadError) {
      if (isActive()) {
        setError(getFriendlyErrorMessage(loadError, "Payment instructions could not be loaded. Please try again."));
      }
      throw loadError;
    } finally {
      if (isActive()) setLoadingConfig(false);
    }
  }, [fbUser, apiUrl, initialPlanId]);

  const loadPaymentStatus = useCallback(async () => {
    setLoadingStatus(true);
    setStatusError("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/payments/my`);
      setPayments(Array.isArray(data.payments) ? data.payments : []);
      setSubscription(data.subscription || null);
      return data;
    } catch (loadError) {
      setStatusError(getFriendlyErrorMessage(loadError, "Subscription status could not be loaded. Please try again."));
      throw loadError;
    } finally {
      setLoadingStatus(false);
    }
  }, [fbUser, apiUrl]);

  useEffect(() => {
    let active = true;
    loadPaymentConfig(() => active).catch((loadError) => {
      logFrontendError("Could not load payment instructions", loadError);
    });
    loadPaymentStatus().catch((loadError) => {
      logFrontendError("Could not load billing status", loadError);
    });
    return () => { active = false; };
  }, [loadPaymentConfig, loadPaymentStatus]);

  useEffect(() => {
    if (!isRwfLocalPayment) {
      setFxQuote(null);
      setFxError("");
      setFxLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    let active = true;
    setFxQuote(null);
    setFxError("");
    setFxLoading(true);
    (async () => {
      try {
        const response = await fetch(`${apiUrl}/api/fx/usd-rwf`, { signal: controller.signal });
        const data = await response.json();
        const rate = Number(data?.rate);
        if (!response.ok || !Number.isFinite(rate) || rate <= 0) {
          throw new Error(data?.error || "The USD/RWF exchange rate is unavailable.");
        }
        if (active) {
          setFxQuote({
            rate,
            updatedAt: data.updatedAt,
            source: data.source || "FX provider",
            isFallback: Boolean(data.isFallback),
          });
        }
      } catch (loadError) {
        if (active && loadError.name !== "AbortError") {
          logFrontendError("Could not load USD/RWF exchange rate", loadError);
          setFxError("Live exchange rate unavailable. Enter the exact RWF amount manually.");
        }
      } finally {
        if (active) setFxLoading(false);
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [apiUrl, isRwfLocalPayment, selectedMethod?.id]);

  useEffect(() => {
    if (amountModalOpen && isRwfLocalPayment && convertedLocalAmount !== null && !amountTouched) {
      setAmountInput(String(convertedLocalAmount));
    }
  }, [amountModalOpen, amountTouched, convertedLocalAmount, isRwfLocalPayment]);

  useEffect(() => () => {
    if (proofPreview) URL.revokeObjectURL(proofPreview);
  }, [proofPreview]);

  useEffect(() => {
    const payment = pendingPaymentRequest;
    let active = true;
    let objectUrl = "";
    setPendingProofUrl("");
    setPendingProofError("");
    setPendingProofLoading(false);
    if (!payment?.proofAvailable) return undefined;

    setPendingProofLoading(true);
    (async () => {
      try {
        const token = await fbUser.getIdToken();
        const response = await fetch(
          `${apiUrl}/api/payments/my/${encodeURIComponent(payment.id)}/proof`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!response.ok) {
          let data = {};
          try {
            data = await response.json();
          } catch {
            data = {};
          }
          throw new Error(data.error || "Could not load receipt preview.");
        }
        const blob = await response.blob();
        const nextUrl = URL.createObjectURL(blob);
        if (active) {
          objectUrl = nextUrl;
          setPendingProofUrl(nextUrl);
        } else {
          URL.revokeObjectURL(nextUrl);
        }
      } catch (previewError) {
        logFrontendError("Could not load payment receipt preview", previewError);
        if (active) {
          setPendingProofError(getFriendlyErrorMessage(previewError, "The receipt preview could not be loaded. Please try again."));
        }
      } finally {
        if (active) setPendingProofLoading(false);
      }
    })();

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fbUser, apiUrl, pendingPaymentRequest?.id, pendingPaymentRequest?.proofAvailable]);

  useEffect(() => {
    if (!proofModalOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setProofModalOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [proofModalOpen]);

  useEffect(() => {
    if (!amountModalOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setAmountModalOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [amountModalOpen]);

  const copyValue = async (label, value) => {
    try {
      await navigator.clipboard.writeText(String(value));
      setCopyMessage(`${label} copied.`);
    } catch (copyError) {
      logFrontendError("Could not copy payment details", copyError);
      setCopyMessage(`Could not copy ${label.toLowerCase()}.`);
    }
  };

  const openAmountModal = () => {
    setAmountInput(suggestedLocalAmount === undefined || suggestedLocalAmount === null
      ? ""
      : String(suggestedLocalAmount));
    setAmountTouched(false);
    setAmountError("");
    setCopyMessage("");
    setError("");
    setAmountModalOpen(true);
  };

  const confirmLocalAmount = (event) => {
    event.preventDefault();
    const amount = Number(amountInput);
    if (!selectedMethod || !selectedPlan || !isLocalPayment ||
      !Number.isFinite(amount) || amount <= 0 ||
      amount > 1_000_000_000 ||
      (selectedMethod.currency === "RWF" && !Number.isInteger(amount))) {
      setAmountError("Enter a valid payment amount in the selected currency.");
      return;
    }
    setSelectedLocalAmount({
      methodId: selectedMethod.id,
      planId: selectedPlan.id,
      amountEntered: amount,
      currency: selectedMethod.currency,
      fxRateUsed: isRwfLocalPayment ? fxQuote?.rate ?? null : null,
      fxUpdatedAt: isRwfLocalPayment ? fxQuote?.updatedAt || null : null,
      fxSource: isRwfLocalPayment ? fxQuote?.source || null : null,
      fxIsFallback: isRwfLocalPayment ? Boolean(fxQuote?.isFallback) : false,
    });
    setAmountModalOpen(false);
    setAmountError("");
  };

  const handleProofSelect = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    setError("");
    setSuccess("");
    if (!file) return;
    if (!ACCEPTED_PROOF_TYPES.has(file.type)) {
      setProof(null);
      setProofPreview("");
      setError("Choose a JPEG, PNG, or WebP payment screenshot.");
      return;
    }
    if (file.size > MAX_ORIGINAL_PROOF_BYTES) {
      setProof(null);
      setProofPreview("");
      setError("The original payment screenshot must be 5 MB or smaller.");
      return;
    }
    try {
      const compressed = await compressProof(file);
      setProof(compressed);
      setProofPreview(compressed.previewUrl);
    } catch (compressionError) {
      logFrontendError("Could not process payment screenshot", compressionError);
      setProof(null);
      setProofPreview("");
      setError(getFriendlyErrorMessage(compressionError, "We couldn't process this image. Please choose another supported screenshot."));
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (config?.proofUploadAvailable === false) {
      setError("Payment submission is temporarily unavailable. Please contact support before sending funds.");
      return;
    }
    if (!selectedPlan || !selectedMethod || !proof) {
      setError("Choose a plan and payment method, then attach your payment screenshot.");
      return;
    }
    if (isLocalPayment && !confirmedLocalAmount) {
      setError("Confirm the local payment amount before submitting your proof.");
      return;
    }
    setSubmitting(true);
    setError("");
    setSuccess("");
    setCopyMessage("");
    try {
      const amountEntered = isLocalPayment
        ? confirmedLocalAmount.amountEntered
        : selectedPlan.priceUsd;
      const currency = isLocalPayment ? confirmedLocalAmount.currency : "USD";
      const proofImageDataUrl = `data:${proof.mimeType};base64,${proof.base64}`;
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/payments/submit`, {
        method: "POST",
        body: JSON.stringify({
          planId: selectedPlan.id,
          planName: selectedPlan.name,
          amountUsd: selectedPlan.priceUsd,
          planAmountUsd: selectedPlan.priceUsd,
          paymentMethodId: selectedMethod.id,
          paymentMethod: selectedMethod.paymentMethod || selectedMethod.label,
          amountEntered,
          currency,
          ...(isLocalPayment && currency === "RWF" ? {
            amountRwf: amountEntered,
            fxRateUsed: confirmedLocalAmount.fxRateUsed,
            fxUpdatedAt: confirmedLocalAmount.fxUpdatedAt,
            fxSource: confirmedLocalAmount.fxSource,
            fxIsFallback: confirmedLocalAmount.fxIsFallback,
          } : {}),
          ...(isLocalPayment ? {} : {
            cryptoAsset: selectedMethod.asset,
            network: selectedMethod.network,
          }),
          txIdOrReference: reference.trim(),
          referenceOrTxId: reference.trim(),
          proofImageDataUrl,
          proofImageBase64: proof.base64,
          proofMimeType: proof.mimeType,
        }),
      });
      setSuccess(`Payment proof submitted for ${data.payment.planName}. Scanning access will not change until an admin reviews it.`);
      setReference("");
      setProof(null);
      setProofPreview("");
      setSelectedLocalAmount(null);
      try {
        await loadPaymentStatus();
        await onProfileRefresh?.();
      } catch (refreshError) {
        logFrontendError("Payment submitted, but status refresh failed", refreshError);
        setStatusError("Payment was submitted, but the latest status could not be refreshed.");
      }
    } catch (submitError) {
      logFrontendError("Could not submit payment proof", submitError);
      setError(getFriendlyErrorMessage(submitError, "Your payment proof could not be submitted. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  const paymentSummary = selectedPlan && selectedMethod
    ? isLocalPayment
      ? [
        `SMART-KORAFX ${selectedPlan.name}`,
        `Plan price: ${formatPrice(selectedPlan.priceUsd)} USD`,
        `Payment method: ${selectedMethod.paymentMethod}`,
        `Amount paid: ${amountToCopy || `Enter amount in ${selectedMethod.currency}`}`,
        selectedMethod.instructions,
      ].filter(Boolean).join("\n")
      : [
        `SMART-KORAFX ${selectedPlan.name}`,
        `Amount: ${formatPrice(selectedPlan.priceUsd)} USD${selectedMethod.asset === "USDT" ? ` (${selectedPlan.priceUsd.toFixed(2)} USDT)` : ""}`,
        `Asset: ${selectedMethod.asset}`,
        `Method/network: ${selectedMethod.label} / ${selectedMethod.network}`,
        `Recipient: ${selectedMethod.recipient}`,
      ].join("\n")
    : "";

  return (
    <section className="billing-page">
      <div className="page-heading billing-heading">
        <div>
          <p className="eyebrow">SUBSCRIPTION</p>
          <h1>{lockedPage ? "Choose a plan" : "Plans & billing"}</h1>
          <p className="muted">Select a plan, pay, then submit your transaction reference and receipt.</p>
        </div>
        {onBack && <button className="button button-secondary" onClick={onBack}><ArrowLeft className="icon" /> Back</button>}
      </div>

      {error && <div className="inline-error" role="alert">{error}</div>}
      {success && <div className="inline-success" role="status">{success}</div>}

      <section className="panel billing-status-panel">
        <div className="billing-status-heading">
          <div className="billing-status-icon"><ShieldCheck className="icon" /></div>
          <div>
            <h2>Subscription status</h2>
            <p className="muted">{subscriptionLabel}</p>
          </div>
          <button className="button button-secondary button-small billing-refresh-button" onClick={() => {
            loadPaymentStatus().then(() => onProfileRefresh?.()).catch((refreshError) => {
              logFrontendError("Could not refresh subscription status", refreshError);
            });
          }} disabled={loadingStatus}>
            {loadingStatus ? <Loader2 className="icon spin" /> : <RefreshCw className="icon" />}
            Check Approval Status
          </button>
        </div>
        {(subscription?.subscriptionExpiresAt || profile?.subscriptionExpiresAt) && (
          <p className="billing-expiry">Plan ended / expires: <strong>{formatDate(subscription?.subscriptionExpiresAt || profile.subscriptionExpiresAt)}</strong></p>
        )}
        {pendingPaymentRequest && (
          <div className="payment-pending-card">
            <div className="payment-pending-copy">
              <strong>Waiting for Admin Approval</strong>
              <span>{pendingPaymentRequest.planName} · {pendingPaymentRequest.planDurationDays} days · {formatPrice(pendingPaymentRequest.amountUsd)} USD</span>
              <span>{pendingPaymentRequest.paymentMethod || pendingPaymentRequest.paymentMethodLabel || "Payment method"} · {pendingPaymentRequest.amountEntered != null
                ? `${Number(pendingPaymentRequest.amountEntered).toLocaleString()} ${pendingPaymentRequest.currency || "USD"}`
                : `${pendingPaymentRequest.cryptoAsset} / ${pendingPaymentRequest.network}`}</span>
              <span>Reference: <b className="tabular">{pendingPaymentRequest.referenceOrTxId || pendingPaymentRequest.txIdOrReference}</b></span>
              <span>Submitted {formatDate(pendingPaymentRequest.createdAt)}</span>
            </div>
            <div className="pending-proof-preview">
              {pendingProofLoading && <span className="muted"><Loader2 className="icon spin" /> Loading receipt…</span>}
              {pendingProofUrl && (
                <button type="button" className="pending-proof-button" onClick={() => setProofModalOpen(true)}>
                  <img src={pendingProofUrl} alt="Submitted payment receipt preview" />
                  <span><Eye className="icon" /> View receipt</span>
                </button>
              )}
              {pendingProofError && <span className="billing-inline-error">{pendingProofError}</span>}
            </div>
          </div>
        )}
        {latestPayment?.status === "rejected" && (
          <div className="payment-rejected-notice" role="status">
            <strong>Payment proof rejected</strong>
            <span>{latestPayment.rejectionReason || "The administrator did not provide a reason."}</span>
            <span>You can choose a plan and submit a new payment proof below.</span>
          </div>
        )}
        {statusError && <p className="billing-inline-error">{statusError}</p>}
      </section>

      <section className="billing-section">
        <div className="section-heading">
          <div><h2>1. Choose plan</h2></div>
        </div>
        {loadingConfig ? (
          <div className="loading-state"><Loader2 className="icon spin" /> Loading plans and payment instructions…</div>
        ) : config?.plans?.length ? (
          <div className="plan-grid">
            {config.plans.map((plan) => {
              const planBenefits = Array.isArray(plan.features)
                ? plan.features.filter((feature) => typeof feature === "string" && feature.trim()).slice(0, 4)
                : [];
              const benefits = planBenefits.length
                ? planBenefits
                : ["AI chart scans", "Scan history", "Market breakdown"];
              return (
                <button
                  type="button"
                  key={plan.id}
                  className={`plan-card ${selectedPlanId === plan.id ? "selected" : ""}`}
                  aria-pressed={selectedPlanId === plan.id}
                  onClick={() => {
                    setSelectedPlanId(plan.id);
                    setSelectedLocalAmount(null);
                  }}
                >
                  <span className="plan-card-top">
                    <strong>{plan.name}</strong>
                    <span>{plan.days} days</span>
                  </span>
                  <strong className="plan-price tabular">{formatPrice(plan.priceUsd)}</strong>
                  <span className="plan-benefits">
                    {benefits.map((benefit, index) => (
                      <span className="plan-benefit" key={`${plan.id}-${index}`}>{benefit}</span>
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="inline-error">Subscription plans aren't available right now. Please try again later.</div>
        )}
      </section>

      <section className="panel payment-instructions">
        <div className="section-heading">
          <div>
            <h2><CreditCard className="icon" /> 2. Select payment method &amp; complete</h2>
          </div>
          <button type="button" className="icon-button billing-refresh-button"
            onClick={() => loadPaymentConfig().catch((loadError) => {
              logFrontendError("Could not refresh payment instructions", loadError);
            })}
            disabled={loadingConfig}
            aria-label="Refresh payment instructions"
            title="Refresh payment instructions">
            {loadingConfig ? <Loader2 className="icon spin" /> : <RefreshCw className="icon" />}
          </button>
        </div>
        {selectedPlan && (
          <div className="payment-amount-line">
            <span>{selectedPlan.name} · {selectedPlan.days} days</span>
            <strong className="tabular">{formatPrice(selectedPlan.priceUsd)} USD</strong>
            {amountToCopy && <button type="button" className="button button-small button-secondary"
              onClick={() => copyValue("Amount", amountToCopy)}>
              <Copy className="icon" /> Copy amount
            </button>}
            {isLocalPayment && amountToCopy && <span className="local-amount-hint">{amountToCopy}</span>}
            {cryptoAmountInstruction && <span className="payment-crypto-amount">{cryptoAmountInstruction}</span>}
          </div>
        )}

        {paymentMethods.length ? (
          <>
            {config.proofUploadAvailable === false && (
              <p className="billing-inline-error">
                Payment submission is temporarily unavailable. Please contact support before sending funds.
              </p>
            )}
            {config.localMethodsWarning && <p className="payment-warning">{config.localMethodsWarning}</p>}
            <div className="payment-method-grid" role="group" aria-label="Payment method">
              {paymentMethods.map((method) => (
                <button type="button" key={method.id}
                  className={`payment-method-card ${selectedMethodId === method.id ? "selected" : ""}`}
                  aria-pressed={selectedMethodId === method.id}
                  onClick={() => {
                    setSelectedMethodId(method.id);
                    setSelectedLocalAmount(null);
                  }}>
                  <strong>{method.label}</strong>
                  <span>{method.type === "local"
                    ? `${method.currency}${method.ussdCode ? ` · ${method.ussdCode}` : " · Local payment"}`
                    : `${method.asset} · ${method.network}`}</span>
                </button>
              ))}
            </div>
            {selectedMethod && !isLocalPayment && (
              <div className="recipient-details">
                <div>
                  <span>Send to · {selectedMethod.label}</span>
                  <strong className="recipient-value">{selectedMethod.recipient}</strong>
                </div>
                <button type="button" className="button button-small button-secondary"
                  onClick={() => copyValue("Recipient", selectedMethod.recipient)}>
                  <Copy className="icon" /> Copy recipient
                </button>
              </div>
            )}
            {isLocalPayment && (
              <div className="local-payment-details">
                <p className="muted">{selectedMethod.instructions || "Complete the transfer using this local payment method."}</p>
                {isRwfLocalPayment && <FxRateReadout quote={fxQuote} loading={fxLoading} error={fxError} />}
                {selectedMethod.ussdCode ? (
                  <button type="button" className="button button-primary local-payment-dial-button"
                    onClick={openAmountModal}>
                    Dial {selectedMethod.ussdCode} ({selectedMethod.label})
                  </button>
                ) : (
                  <button type="button" className="button button-primary local-payment-dial-button"
                    onClick={openAmountModal}>
                    Confirm {selectedMethod.currency} amount
                  </button>
                )}
                {confirmedLocalAmount ? (
                  <div className="local-amount-confirmed">
                    <strong>Amount to submit: {Number(confirmedLocalAmount.amountEntered).toLocaleString()} {confirmedLocalAmount.currency}</strong>
                    <button type="button" className="text-link" onClick={openAmountModal}>Edit amount</button>
                  </div>
                ) : (
                  <p className="payment-warning">
                    {isRwfLocalPayment && fxLoading
                      ? "Fetching the USD/RWF rate to calculate a suggested amount."
                      : isRwfLocalPayment && fxError
                        ? "Enter the exact RWF amount you paid; the backend will record its current rate at submission."
                        : suggestedLocalAmount
                      ? `Suggested amount for this plan: ${Number(suggestedLocalAmount).toLocaleString()} ${selectedMethod.currency}. Confirm or edit it before uploading proof.`
                      : `No suggested ${selectedMethod.currency} amount is configured for this plan. Confirm the amount with the administrator before paying.`}
                  </p>
                )}
              </div>
            )}
            {cryptoAmountInstruction && selectedMethod?.asset !== "USDT" && (
              <p className="payment-warning">{cryptoAmountInstruction}</p>
            )}
            {!isLocalPayment && config.warning && <p className="payment-warning">{config.warning}</p>}
            {paymentSummary && (
              <button type="button" className="text-link payment-copy-summary"
                onClick={() => copyValue("Payment summary", paymentSummary)}>
                <Copy className="icon" /> Copy payment summary
              </button>
            )}
          </>
        ) : !loadingConfig && (
          <p className="billing-inline-error">Payment options aren't available right now. Please try again later.</p>
        )}
        {copyMessage && <p className="copy-feedback" role="status">{copyMessage}</p>}

        <div className="payment-submit-panel">
          <div className="section-heading">
            <div><h3>Complete payment</h3></div>
          </div>
          {pendingPayment && (
            <div className="payment-pending-notice"><Clock3 className="icon" />
              A payment is already waiting for review. You can submit another after it is approved or rejected.
            </div>
          )}
          <form className="payment-proof-form" onSubmit={handleSubmit}>
            {isLocalPayment && (
              <div className="local-amount-confirmed">
                <span>
                  {confirmedLocalAmount
                    ? `Selected: ${selectedMethod.paymentMethod} · ${Number(confirmedLocalAmount.amountEntered).toLocaleString()} ${confirmedLocalAmount.currency}`
                    : "Confirm your local payment amount before continuing."}
                </span>
                <button type="button" className="text-link" onClick={openAmountModal}>
                  {confirmedLocalAmount ? "Change amount" : "Enter amount"}
                </button>
              </div>
            )}
            <label className="notes-field">{isLocalPayment
              ? "Mobile money transaction ID or sender reference"
              : "Binance order ID, TxID, or sender reference"}
              <input maxLength={200} required value={reference} onChange={(event) => setReference(event.target.value)}
                placeholder={isLocalPayment ? "Enter the MTN MoMo reference" : "Enter the transfer reference"} />
            </label>
            <label className="payment-proof-picker">
              <Upload className="icon" />
              <span>{proof ? `${proof.fileName} · ${(proof.size / 1024).toFixed(0)} KB after compression` : "Choose payment screenshot (JPEG, PNG, WebP; up to 5 MB)"}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleProofSelect} />
            </label>
            {proofPreview && <img className="payment-proof-preview" src={proofPreview} alt="Compressed payment proof preview" />}
            <button className="button button-primary" type="submit"
              disabled={submitting || loadingConfig || pendingPayment || config?.proofUploadAvailable === false ||
                !selectedPlan || !selectedMethod || !proof || (isLocalPayment && !confirmedLocalAmount)}>
              {submitting ? <><Loader2 className="icon spin" /> Submitting proof…</> : "Submit for admin review"}
            </button>
          </form>
          {pendingPayment && (
            <p className="billing-muted-note">Your existing scanning access is not extended by a pending request. It changes only after approval.</p>
          )}
        </div>
      </section>

      <section className="panel payment-history-panel">
        <div className="section-heading">
          <div><h2>Payment history</h2><p className="muted">Review status and any administrator feedback.</p></div>
        </div>
        {loadingStatus && !payments.length ? (
          <div className="loading-state"><Loader2 className="icon spin" /> Loading payment history…</div>
        ) : payments.length ? (
          <div className="payment-history-list">
            {payments.map((payment) => (
              <article className="payment-history-row" key={payment.id}>
                <div className={`payment-status-badge ${payment.status}`}>{payment.status}</div>
                <div className="payment-history-main">
                  <strong>{payment.planName} · {formatPrice(payment.amountUsd)} USD</strong>
                  <span>{formatDate(payment.createdAt)} · {payment.paymentMethod || payment.paymentMethodLabel || payment.paymentMethodId || "Payment method"}
                    {payment.paymentMethodType !== "local" && payment.cryptoAsset
                      ? ` · ${payment.cryptoAsset}${payment.network ? ` / ${payment.network}` : ""}`
                      : ""}</span>
                  <span>Amount entered: {payment.amountEntered != null
                    ? `${Number(payment.amountEntered).toLocaleString()} ${payment.currency || "USD"}`
                    : `${formatPrice(payment.amountUsd)} USD`}</span>
                  <span>Reference: {payment.referenceOrTxId || payment.txIdOrReference || "Not provided"}</span>
                  {payment.status === "rejected" && payment.rejectionReason && (
                    <span className="payment-rejection-reason">Reason: {payment.rejectionReason}</span>
                  )}
                  {payment.status === "approved" && payment.subscriptionExpiresAt && (
                    <span>Access until {formatDate(payment.subscriptionExpiresAt)}</span>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <p className="empty-state">No payments submitted yet.</p>
        )}
      </section>
      {proofModalOpen && pendingProofUrl && (
        <div className="modal-backdrop proof-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setProofModalOpen(false);
        }}>
          <div className="proof-modal" role="dialog" aria-modal="true" aria-label="Payment receipt preview">
            <div className="proof-modal-heading">
              <strong>{pendingPaymentRequest?.planName || "Payment receipt"}</strong>
              <button type="button" className="icon-button" onClick={() => setProofModalOpen(false)} aria-label="Close receipt preview">×</button>
            </div>
            <img src={pendingProofUrl} alt="Full-size submitted payment receipt" />
          </div>
        </div>
      )}
      {amountModalOpen && isLocalPayment && selectedPlan && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setAmountModalOpen(false);
        }}>
          <form className="confirm-modal local-payment-modal" role="dialog" aria-modal="true"
            aria-labelledby="local-payment-title" onSubmit={confirmLocalAmount}>
            <h2 id="local-payment-title">Confirm payment amount</h2>
            <p>
              {selectedPlan.name} · {formatPrice(selectedPlan.priceUsd)} USD.
              {isRwfLocalPayment && fxLoading
                ? " Fetching the current USD/RWF rate."
                : isRwfLocalPayment && fxError
                  ? " Enter the exact RWF amount you intend to pay."
                  : suggestedLocalAmount
                ? ` Suggested local amount: ${Number(suggestedLocalAmount).toLocaleString()} ${selectedMethod.currency}.`
                : ` No suggested ${selectedMethod.currency} amount is configured for this plan.`}
            </p>
            {isRwfLocalPayment && <FxRateReadout quote={fxQuote} loading={fxLoading} error={fxError} />}
            <label className="notes-field local-amount-field">
              Amount to pay ({selectedMethod.currency})
              <input type="number" inputMode="decimal" min={selectedMethod.currency === "RWF" ? "1" : "0.01"}
                step={selectedMethod.currency === "RWF" ? "1" : "0.01"}
                required value={amountInput}
                onChange={(event) => {
                  setAmountInput(event.target.value);
                  setAmountTouched(true);
                  setAmountError("");
                }} />
            </label>
            {amountError && <p className="billing-inline-error" role="alert">{amountError}</p>}
            {selectedMethod.ussdCode && (
              <div className="local-payment-modal-actions">
                <a className="button button-primary local-dialer-link"
                  href={`tel:${encodeURIComponent(selectedMethod.ussdCode)}`}>
                  Open Phone Dialer ({selectedMethod.ussdCode})
                </a>
                <button type="button" className="button button-secondary"
                  onClick={() => copyValue("USSD code", selectedMethod.ussdCode)}>
                  <Copy className="icon" /> Copy Code ({selectedMethod.ussdCode})
                </button>
              </div>
            )}
            {copyMessage && <p className="copy-feedback" role="status">{copyMessage}</p>}
            <div className="modal-actions local-payment-modal-footer">
              <button type="button" className="button button-secondary" onClick={() => setAmountModalOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="button button-primary">
                Continue to Upload Proof
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
