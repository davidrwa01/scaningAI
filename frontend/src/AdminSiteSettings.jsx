import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, RefreshCw, Save, Trash2 } from "lucide-react";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";
import { authenticatedJson, invalidateApiCache } from "./apiClient.js";
import {
  DEFAULT_SITE_SETTINGS,
  SITE_SETTINGS_CHANNEL,
  SITE_SETTINGS_EVENT,
  mergeSiteSettings,
} from "./siteSettings.js";

const MAX_MARKETS = 8;
const MAX_FAQS = 12;

const SECTION_DEFS = [
  {
    id: "brand",
    kicker: "Identity",
    title: "Brand & social links",
    description: "Control the public brand name and the links shown across the platform. Leave a social link blank to hide it.",
    groups: [
      {
        section: "brand",
        title: "Brand identity",
        fields: [
          { key: "name", label: "Brand name", max: 60 },
          { key: "communityName", label: "Community name", max: 40 },
          { key: "supportName", label: "Support name", max: 80 },
        ],
      },
      {
        section: "links",
        title: "Public links",
        hint: "Only valid http(s) links are accepted. A blank link hides the matching button or icon.",
        fields: [
          { key: "telegram", label: "Telegram link", max: 300, url: true },
          { key: "instagram", label: "Instagram link", max: 300, url: true },
          { key: "facebook", label: "Facebook link", max: 300, url: true },
          { key: "tiktok", label: "TikTok link", max: 300, url: true },
          { key: "youtube", label: "YouTube link", max: 300, url: true },
          { key: "whatsapp", label: "WhatsApp link", max: 300, url: true },
        ],
      },
    ],
  },
  {
    id: "landing",
    kicker: "Public website",
    title: "Landing page",
    description: "Edit the marketing copy, markets, pricing introduction, risk disclosure, and FAQs on the Landing Page.",
    groups: [
      {
        section: "landing",
        title: "Hero section",
        fields: [
          { key: "eyebrow", label: "Eyebrow label", max: 80 },
          { key: "heroTitle", label: "Hero title line 1", max: 120 },
          { key: "heroTitleAccent", label: "Hero accent line", max: 120 },
          { key: "heroLede", label: "Hero description", max: 400, multiline: true },
          { key: "__markets", label: "Supported markets", max: 0, markets: true },
          { key: "primaryCta", label: "Primary button label", max: 80 },
          { key: "sampleLink", label: "Sample link label", max: 80 },
          { key: "heroNote", label: "Hero note", max: 240, multiline: true },
        ],
      },
      {
        section: "landing",
        title: "Performance & risk",
        fields: [
          { key: "performanceEyebrow", label: "Performance eyebrow", max: 80 },
          { key: "performanceTitle", label: "Performance title", max: 160 },
          { key: "performanceDescription", label: "Performance description", max: 300, multiline: true },
          { key: "riskTitle", label: "Risk disclosure title", max: 120 },
          { key: "riskDisclosure", label: "Risk disclosure", max: 600, multiline: true },
        ],
      },
      {
        section: "landing",
        title: "Workflow & pricing",
        fields: [
          { key: "workflowEyebrow", label: "Workflow eyebrow", max: 80 },
          { key: "workflowTitle", label: "Workflow title", max: 160 },
          { key: "pricingEyebrow", label: "Pricing eyebrow", max: 80 },
          { key: "pricingTitle", label: "Pricing title", max: 160 },
          { key: "pricingDescription", label: "Pricing description", max: 300, multiline: true },
          { key: "pricingNote", label: "Pricing note", max: 300, multiline: true },
          { key: "faqEyebrow", label: "FAQ eyebrow", max: 80 },
          { key: "faqTitle", label: "FAQ title", max: 160 },
        ],
      },
    ],
  },
  {
    id: "dashboard",
    kicker: "Workspace",
    title: "User dashboard",
    description: "Adjust the workspace greeting and Telegram community card shown to signed-in users.",
    groups: [
      {
        section: "dashboard",
        title: "Dashboard copy",
        fields: [
          { key: "eyebrow", label: "Dashboard eyebrow", max: 80 },
          { key: "welcomePrefix", label: "Welcome prefix", max: 60 },
          { key: "telegramKicker", label: "Telegram card kicker", max: 80 },
          { key: "telegramTitle", label: "Telegram card title", max: 120 },
          { key: "telegramDescription", label: "Telegram card description", max: 240, multiline: true },
          { key: "telegramButtonLabel", label: "Telegram card button", max: 60 },
        ],
      },
    ],
  },
  {
    id: "scanner",
    kicker: "Chart scanner",
    title: "Scanner copy",
    description: "Update scanner headings, trial upgrade messages, paywall copy, and the educational disclaimer.",
    groups: [
      {
        section: "scanner",
        title: "Scanner & trial messaging",
        fields: [
          { key: "eyebrow", label: "Scanner eyebrow", max: 80 },
          { key: "title", label: "Scanner title", max: 120 },
          { key: "description", label: "Scanner description", max: 240, multiline: true },
          { key: "telegramLinkLabel", label: "Telegram link label", max: 120 },
          { key: "trialUpgradeTitle", label: "Trial upgrade title", max: 120 },
          { key: "trialUpgradeDescription", label: "Trial upgrade description", max: 300, multiline: true },
          { key: "paywallTitle", label: "Paywall title", max: 120 },
          { key: "paywallMessage", label: "Paywall message", max: 240, multiline: true },
          { key: "disclaimerTitle", label: "Disclaimer title", max: 100 },
          { key: "disclaimer", label: "Educational disclaimer", max: 600, multiline: true },
        ],
      },
    ],
  },
  {
    id: "billing",
    kicker: "Checkout",
    title: "Billing page",
    description: "Edit the heading and description shown above the subscription checkout flow.",
    groups: [
      {
        section: "billing",
        title: "Billing copy",
        fields: [
          { key: "eyebrow", label: "Billing eyebrow", max: 80 },
          { key: "title", label: "Billing title", max: 120 },
          { key: "lockedTitle", label: "Locked/waiting page title", max: 120 },
          { key: "description", label: "Billing description", max: 300, multiline: true },
        ],
      },
    ],
  },
  {
    id: "support",
    kicker: "Support",
    title: "Support chat",
    description: "Control the support panel labels, empty-state message, and Telegram prompt.",
    groups: [
      {
        section: "support",
        title: "Support widget copy",
        fields: [
          { key: "panelTitle", label: "Panel title", max: 100 },
          { key: "panelSubtitle", label: "Panel subtitle", max: 120 },
          { key: "emptyState", label: "Empty-state message", max: 400, multiline: true },
          { key: "launcherLabel", label: "Launcher label", max: 80 },
          { key: "telegramTitle", label: "Telegram prompt title", max: 120 },
          { key: "telegramDescription", label: "Telegram prompt description", max: 240, multiline: true },
          { key: "telegramCta", label: "Telegram prompt CTA", max: 60 },
        ],
      },
    ],
  },
  {
    id: "footer",
    kicker: "Footer",
    title: "Footer content",
    description: "Set the footer description, app tagline, disclaimer, and copyright name.",
    groups: [
      {
        section: "footer",
        title: "Footer copy",
        fields: [
          { key: "description", label: "Landing footer description", max: 240, multiline: true },
          { key: "appTagline", label: "App footer tagline", max: 160 },
          { key: "disclaimerTitle", label: "Footer disclaimer title", max: 100 },
          { key: "disclaimer", label: "Footer disclaimer", max: 600, multiline: true },
          { key: "copyrightName", label: "Copyright name", max: 80 },
        ],
      },
    ],
  },
];

function normalizeForForm(settings) {
  return mergeSiteSettings(settings);
}

function validatePayload(settings, marketsText) {
  const markets = marketsText
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (!markets.length) throw new Error("Add at least one supported market.");
  if (markets.length > MAX_MARKETS) throw new Error(`Add no more than ${MAX_MARKETS} supported markets.`);
  const uniqueMarkets = [...new Set(markets)];
  if (uniqueMarkets.some((market) => market.length > 40)) {
    throw new Error("Each supported market must be 40 characters or fewer.");
  }

  const faqs = settings.landing.faqs.map((item, index) => {
    const question = String(item.question ?? "").trim();
    const answer = String(item.answer ?? "").trim();
    if (!question || !answer) {
      throw new Error(`FAQ ${index + 1} needs both a question and an answer.`);
    }
    if (question.length > 160) throw new Error(`FAQ ${index + 1} question must be 160 characters or fewer.`);
    if (answer.length > 1000) throw new Error(`FAQ ${index + 1} answer must be 1000 characters or fewer.`);
    return { question, answer };
  });
  if (!faqs.length) throw new Error("Add at least one FAQ.");
  if (faqs.length > MAX_FAQS) throw new Error(`Add no more than ${MAX_FAQS} FAQs.`);

  const linkFields = SECTION_DEFS.find((section) => section.id === "brand")
    .groups.find((group) => group.section === "links")
    .fields;
  for (const field of linkFields) {
    const raw = String(settings.links[field.key] ?? "").trim();
    if (!raw) continue;
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error(`${field.label} must be a valid http(s) URL.`);
    }
    if (!["http:", "https:"].includes(parsed.protocol)) {
      throw new Error(`${field.label} must be a valid http(s) URL.`);
    }
  }

  return {
    ...settings,
    landing: {
      ...settings.landing,
      markets: uniqueMarkets.slice(0, MAX_MARKETS),
      faqs,
    },
  };
}

export default function AdminSiteSettings({ fbUser, apiUrl }) {
  const [settings, setSettings] = useState(() => normalizeForForm(DEFAULT_SITE_SETTINGS));
  const [marketsText, setMarketsText] = useState(() => DEFAULT_SITE_SETTINGS.landing.markets.join("\n"));
  const [source, setSource] = useState("default");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const clearStatus = () => {
    setError("");
    setNotice("");
  };

  const applyLoadedSettings = useCallback((nextSettings, nextSource) => {
    const merged = normalizeForForm(nextSettings);
    setSettings(merged);
    setMarketsText(merged.landing.markets.join("\n"));
    setSource(nextSource || "default");
  }, []);

  const loadSettings = useCallback(async (force = false) => {
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/admin/site-settings`, {
        force: force === true,
        cacheTtlMs: 30_000,
      });
      applyLoadedSettings(data?.settings, data?.source);
    } catch (loadError) {
      logFrontendError("Could not load site settings", loadError);
      setError(getFriendlyErrorMessage(loadError, "Site settings could not be loaded. Please try again."));
    } finally {
      setLoading(false);
    }
  }, [fbUser, apiUrl, applyLoadedSettings]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const updateField = (section, key, value) => {
    setSettings((current) => ({
      ...current,
      [section]: { ...current[section], [key]: value },
    }));
    clearStatus();
  };

  const updateFaq = (index, field, value) => {
    setSettings((current) => ({
      ...current,
      landing: {
        ...current.landing,
        faqs: current.landing.faqs.map((faq, faqIndex) =>
          faqIndex === index ? { ...faq, [field]: value } : faq
        ),
      },
    }));
    clearStatus();
  };

  const addFaq = () => {
    setSettings((current) => {
      if (current.landing.faqs.length >= MAX_FAQS) return current;
      return {
        ...current,
        landing: {
          ...current.landing,
          faqs: [...current.landing.faqs, { question: "", answer: "" }],
        },
      };
    });
    clearStatus();
  };

  const removeFaq = (index) => {
    setSettings((current) => {
      if (current.landing.faqs.length <= 1) return current;
      return {
        ...current,
        landing: {
          ...current.landing,
          faqs: current.landing.faqs.filter((_, faqIndex) => faqIndex !== index),
        },
      };
    });
    clearStatus();
  };

  const saveSettings = async (event) => {
    event.preventDefault();
    let payload;
    try {
      payload = validatePayload(settings, marketsText);
    } catch (validationError) {
      setNotice("");
      setError(validationError.message);
      return;
    }

    setSaving(true);
    setError("");
    setNotice("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/admin/site-settings`, {
        method: "PUT",
        body: JSON.stringify({ settings: payload }),
        force: true,
      });
      const saved = normalizeForForm(data?.settings);
      applyLoadedSettings(saved, data?.source || "admin");
      invalidateApiCache(`${apiUrl}/api/admin/site-settings`);
      invalidateApiCache(`${apiUrl}/api/site-settings`);
      try {
        window.dispatchEvent(new CustomEvent(SITE_SETTINGS_EVENT, { detail: saved }));
        if (typeof BroadcastChannel !== "undefined") {
          const channel = new BroadcastChannel(SITE_SETTINGS_CHANNEL);
          channel.postMessage(saved);
          channel.close();
        }
      } catch (syncError) {
        logFrontendError("Could not notify open pages about saved site settings", syncError);
      }
      setNotice("Site settings saved. Open pages now use the updated content.");
    } catch (saveError) {
      logFrontendError("Could not save site settings", saveError);
      setError(getFriendlyErrorMessage(saveError, "Site settings could not be saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const faqs = settings.landing.faqs;

  return (
    <div className="admin-site-settings">
      <section className="adm-panel admin-site-head">
        <div>
          <p className="adm-kicker"><span />Site content</p>
          <h2>Site settings</h2>
          <p>Edit public branding, links, landing page content, scanner messages, and footer copy. Changes go live on open pages as soon as they are saved.</p>
        </div>
        <div className="admin-plan-settings-actions">
          <span className={`plan-config-source ${source}`}>{source} configuration</span>
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => loadSettings(true)}
            disabled={loading || saving}
            aria-label="Refresh site settings"
          >
            {loading ? <Loader2 className="icon spin" /> : <RefreshCw className="icon" />} Refresh
          </button>
        </div>
      </section>

      {error && <div className="inline-error" role="alert">{error}</div>}
      {notice && <div className="inline-success" role="status">{notice}</div>}

      {loading ? (
        <div className="adm-panel loading-state"><Loader2 className="icon spin" /> Loading site settings…</div>
      ) : (
        <form className="admin-site-form" onSubmit={saveSettings} noValidate>
          {SECTION_DEFS.map((section) => (
            <section className="adm-panel admin-site-section" key={section.id}>
              <header className="admin-site-section-head">
                <p className="admin-site-section-kicker">{section.kicker}</p>
                <h3>{section.title}</h3>
                <p>{section.description}</p>
              </header>

              {section.groups.map((group) => (
                <div className="admin-site-group" key={`${group.section}-${group.title}`}>
                  <div className="admin-site-group-head">
                    <h4>{group.title}</h4>
                    {group.hint && <p>{group.hint}</p>}
                  </div>
                  <div className="admin-site-grid">
                    {group.fields.map((field) => {
                      if (field.markets) {
                        return (
                          <label className="notes-field admin-site-field admin-site-field-wide" key={field.key}>
                            <span>Supported markets <small>One per line, up to {MAX_MARKETS}</small></span>
                            <textarea
                              rows={4}
                              value={marketsText}
                              onChange={(event) => {
                                setMarketsText(event.target.value);
                                clearStatus();
                              }}
                              placeholder={"Forex\nGold\nCrypto"}
                            />
                          </label>
                        );
                      }
                      const value = settings[group.section]?.[field.key] ?? "";
                      const FieldTag = field.multiline ? "textarea" : "input";
                      return (
                        <label
                          className={`notes-field admin-site-field${field.multiline ? " admin-site-field-wide" : ""}`}
                          key={`${group.section}-${field.key}`}
                        >
                          <span>{field.label} <small>Max {field.max}</small></span>
                          <FieldTag
                            {...(field.multiline ? { rows: 2 } : { type: field.url ? "url" : "text" })}
                            value={value}
                            maxLength={field.max}
                            onChange={(event) => updateField(group.section, field.key, event.target.value)}
                            placeholder={field.url ? "https://" : ""}
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}

              {section.id === "landing" && (
                <div className="admin-site-group admin-site-faq-block">
                  <div className="admin-site-group-head admin-site-faq-head">
                    <div>
                      <h4>Frequently asked questions</h4>
                      <p>Displayed in the Landing Page FAQ section. Up to {MAX_FAQS} entries.</p>
                    </div>
                    <button
                      type="button"
                      className="button button-secondary button-small"
                      onClick={addFaq}
                      disabled={faqs.length >= MAX_FAQS || saving}
                    >
                      <Plus className="icon" /> Add FAQ
                    </button>
                  </div>
                  <div className="admin-site-faq-list">
                    {faqs.map((faq, index) => (
                      <article className="admin-site-faq-row" key={index}>
                        <span className="admin-site-faq-index" aria-hidden="true">{index + 1}</span>
                        <label className="notes-field admin-site-field">
                          <span>Question <small>Max 160</small></span>
                          <input
                            maxLength={160}
                            value={faq.question}
                            onChange={(event) => updateFaq(index, "question", event.target.value)}
                            placeholder="Question shown to visitors"
                          />
                        </label>
                        <label className="notes-field admin-site-field">
                          <span>Answer <small>Max 1000</small></span>
                          <textarea
                            rows={2}
                            maxLength={1000}
                            value={faq.answer}
                            onChange={(event) => updateFaq(index, "answer", event.target.value)}
                            placeholder="Clear, helpful answer"
                          />
                        </label>
                        <button
                          type="button"
                          className="admin-site-faq-remove"
                          onClick={() => removeFaq(index)}
                          disabled={faqs.length <= 1 || saving}
                          aria-label={`Remove FAQ ${index + 1}`}
                        >
                          <Trash2 className="icon" />
                        </button>
                      </article>
                    ))}
                  </div>
                </div>
              )}
            </section>
          ))}

          <div className="adm-panel admin-site-savebar">
            <p>Changes apply to the Landing Page, workspace, scanner, billing, support chat, and footer immediately after saving.</p>
            <button type="submit" className="button button-primary" disabled={saving}>
              {saving ? <Loader2 className="icon spin" /> : <Save className="icon" />}
              {saving ? "Saving…" : "Save site settings"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
