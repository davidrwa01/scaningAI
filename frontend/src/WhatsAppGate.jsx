import { useEffect, useRef, useState } from "react";
import { Loader2, MessageCircle, ShieldCheck } from "lucide-react";
import { authenticatedJson } from "./apiClient.js";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";

const WHATSAPP_NUMBER_PATTERN = /^\+[1-9]\d{7,14}$/;

function normalizeWhatsappNumber(value) {
  if (typeof value !== "string") return "";
  const compact = value.trim().replace(/[\s().-]/g, "");
  return WHATSAPP_NUMBER_PATTERN.test(compact) ? compact : "";
}

export default function WhatsAppGate({ fbUser, apiUrl, profile, onSaved }) {
  const [number, setNumber] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    inputRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (saving) return;

    const trimmed = number.trim();
    if (!trimmed) {
      setError("Enter your WhatsApp number to continue.");
      inputRef.current?.focus();
      return;
    }
    const normalized = normalizeWhatsappNumber(trimmed);
    if (!normalized) {
      setError("Enter a valid number with your country code, for example +250788123456.");
      inputRef.current?.focus();
      return;
    }

    setSaving(true);
    setError("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/me/whatsapp`, {
        method: "PATCH",
        body: JSON.stringify({ whatsappNumber: normalized }),
        timeoutMs: 20_000,
      });
      if (!data?.ok || !data?.whatsappNumber) {
        throw new Error("The account service did not confirm the WhatsApp number.");
      }
      onSaved(data.whatsappNumber);
    } catch (saveError) {
      logFrontendError("WhatsApp number save failed", saveError);
      setError(getFriendlyErrorMessage(saveError, "Your WhatsApp number could not be saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const firstName = String(profile?.displayName || "").trim().split(/\s+/)[0];

  return (
    <div
      className="whatsapp-gate"
      role="dialog"
      aria-modal="true"
      aria-labelledby="whatsapp-gate-title"
      aria-describedby="whatsapp-gate-description"
    >
      <section className="whatsapp-gate-card">
        <span className="whatsapp-gate-brand">SMART-KORAFX</span>
        <div className="whatsapp-gate-icon" aria-hidden="true">
          <MessageCircle />
        </div>
        <span className="whatsapp-gate-eyebrow">{firstName ? `Welcome, ${firstName}` : "One last step"}</span>
        <h1 id="whatsapp-gate-title">Add your WhatsApp number</h1>
        <p id="whatsapp-gate-description">
          We use WhatsApp for trade alerts, account updates, and support. Add your number with the country code to
          continue to your workspace.
        </p>

        <form className="whatsapp-gate-form" onSubmit={handleSubmit} noValidate>
          <label htmlFor="whatsapp-number">WhatsApp number</label>
          <div className={`whatsapp-gate-input${error ? " has-error" : ""}`}>
            <MessageCircle aria-hidden="true" />
            <input
              ref={inputRef}
              id="whatsapp-number"
              name="whatsappNumber"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+250 788 123 456"
              maxLength={24}
              value={number}
              onChange={(event) => {
                setNumber(event.target.value);
                if (error) setError("");
              }}
              aria-invalid={error ? "true" : "false"}
              aria-describedby={error ? "whatsapp-gate-error" : "whatsapp-gate-hint"}
              disabled={saving}
            />
          </div>
          <span id="whatsapp-gate-hint" className="whatsapp-gate-hint">
            Include your country code, for example +250788123456.
          </span>
          {error && (
            <div id="whatsapp-gate-error" className="whatsapp-gate-error" role="alert">
              {error}
            </div>
          )}
          <button className="button button-primary button-full whatsapp-gate-submit" type="submit" disabled={saving}>
            {saving ? <Loader2 className="icon spin" aria-hidden="true" /> : <ShieldCheck className="icon" aria-hidden="true" />}
            {saving ? "Saving..." : "Save and continue"}
          </button>
        </form>

        <p className="whatsapp-gate-note">
          <ShieldCheck aria-hidden="true" />
          Your number is used only for SMART-KORAFX alerts and support.
        </p>
      </section>
    </div>
  );
}
