import { useEffect, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  Check,
  Clock3,
  Facebook,
  Instagram,
  Layers3,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Upload,
  Youtube,
  Music2,
} from "lucide-react";
import {
  LANDING_FAQS,
  SAMPLE_SCAN_PREVIEW,
  SUBSCRIPTION_PLANS,
} from "./marketingContent.js";
import { logFrontendError } from "./errorHandling.js";
import "./LandingPage.css";

const MARKETS = ["Forex", "Gold", "Crypto", "Synthetic indices"];

function formatPrice(value) {
  return `$${value.toFixed(2)}`;
}

function formatMonthlyRate(plan) {
  return formatPrice((plan.priceUsd / plan.days) * 30);
}

function WhatsappIcon() {
  return (
    <svg viewBox="0 0 24 24" role="img" aria-label="WhatsApp">
      <path fill="currentColor" d="M12.04 2a9.87 9.87 0 0 0-8.5 14.89L2 22l5.24-1.37A9.93 9.93 0 1 0 12.04 2Zm0 18.08a8.17 8.17 0 0 1-4.17-1.14l-.3-.18-3.1.81.83-3.02-.2-.31a8.18 8.18 0 1 1 6.94 3.84Zm4.49-6.13c-.25-.12-1.48-.73-1.71-.81-.23-.08-.4-.12-.57.12-.17.25-.65.81-.8.98-.14.16-.29.18-.54.06-.25-.13-1.05-.39-2-.1-.74-.67-1.23-1.5-1.37-1.75-.15-.25-.02-.38.11-.5.11-.11.25-.29.38-.43.13-.15.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.36-.77-1.86-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.23.25-.87.85-.87 2.08s.89 2.42 1.01 2.59c.13.16 1.75 2.67 4.24 3.74.59.25 1.05.4 1.4.51.59.19 1.13.16 1.55.1.47-.07 1.48-.61 1.69-1.2.21-.59.21-1.1.15-1.2-.06-.12-.23-.16-.48-.28Z" />
    </svg>
  );
}

export default function LandingPage({ theme, toggleTheme, onAuthOpen, apiUrl }) {
  const [plans, setPlans] = useState(SUBSCRIPTION_PLANS);
  const [planLoadStatus, setPlanLoadStatus] = useState("loading");
  const [performanceMetrics, setPerformanceMetrics] = useState({
    trackedWinRate: null,
    trackedSampleSize: null,
    trackedWinRateNote: "",
    averageRiskReward: null,
    averageRiskRewardNote: "",
    averageScanSeconds: null,
    averageScanSpeedNote: "",
  });
  const winRateVerified = performanceMetrics.trackedWinRate !== null &&
    Number.isFinite(performanceMetrics.trackedWinRate) &&
    Number.isInteger(performanceMetrics.trackedSampleSize) &&
    performanceMetrics.trackedSampleSize > 0;
  const preferredPlan = plans.find((plan) => plan.id === "1-month") || plans[0];

  useEffect(() => {
    let active = true;
    const applyMetrics = (metrics) => {
      if (!metrics || typeof metrics !== "object") return;
      setPerformanceMetrics({
        trackedWinRate: Number.isFinite(Number(metrics.trackedWinRate)) && metrics.trackedWinRate !== null
          ? Number(metrics.trackedWinRate) : null,
        trackedSampleSize: Number.isInteger(Number(metrics.trackedSampleSize)) && metrics.trackedSampleSize !== null
          ? Number(metrics.trackedSampleSize) : null,
        trackedWinRateNote: typeof metrics.trackedWinRateNote === "string" ? metrics.trackedWinRateNote : "",
        averageRiskReward: Number.isFinite(Number(metrics.averageRiskReward)) && metrics.averageRiskReward !== null
          ? Number(metrics.averageRiskReward) : null,
        averageRiskRewardNote: typeof metrics.averageRiskRewardNote === "string" ? metrics.averageRiskRewardNote : "",
        averageScanSeconds: Number.isFinite(Number(metrics.averageScanSeconds)) && metrics.averageScanSeconds !== null
          ? Number(metrics.averageScanSeconds) : null,
        averageScanSpeedNote: typeof metrics.averageScanSpeedNote === "string" ? metrics.averageScanSpeedNote : "",
      });
    };
    const handleMetricsUpdate = (event) => applyMetrics(event.detail);
    window.addEventListener("smartkorafx:performance-metrics", handleMetricsUpdate);
    let channel;
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("smartkorafx-performance-metrics");
      channel.addEventListener("message", (event) => applyMetrics(event.data));
    }

    fetch(`${apiUrl}/api/performance-metrics`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `Could not load performance metrics (${response.status}).`);
        if (active) applyMetrics(data.metrics);
      })
      .catch((error) => {
        logFrontendError("Could not load public performance metrics", error);
      });
    return () => {
      active = false;
      window.removeEventListener("smartkorafx:performance-metrics", handleMetricsUpdate);
      if (channel) channel.close();
    };
  }, [apiUrl]);

  useEffect(() => {
    let active = true;
    fetch(`${apiUrl}/api/plans`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `Could not load plans (${response.status}).`);
        const livePlans = Array.isArray(data.plans) ? data.plans.filter((plan) =>
          typeof plan.id === "string" &&
          typeof plan.name === "string" &&
          Number.isInteger(Number(plan.days)) &&
          Number.isFinite(Number(plan.priceUsd))
        ) : [];
        if (!livePlans.length) throw new Error("No active subscription plans are available.");
        if (active) {
          setPlans(livePlans.map((plan) => ({
            ...plan,
            days: Number(plan.days),
            priceUsd: Number(plan.priceUsd),
            detail: Array.isArray(plan.features) && plan.features.length
              ? plan.features.join(" · ")
              : `${plan.days} days of scanning and history`,
            popular: plan.id === "1-month",
          })));
          setPlanLoadStatus("ready");
        }
      })
      .catch((error) => {
        logFrontendError("Could not load current subscription plans", error);
        if (active) setPlanLoadStatus("unavailable");
      });
    return () => { active = false; };
  }, [apiUrl]);

  return (
    <div className="marketing-site">
      <header className="marketing-header">
        <a className="marketing-brand" href="#home" aria-label="SMART-KORAFX home">
          <img src="/logo.png" alt="SMART-KORAFX logo" />
          <span>SMART-KORAFX</span>
        </a>
        <nav className="marketing-nav" aria-label="Main navigation">
          <a href="#how-it-works">How It Works</a>
          <a href="#winrate">Win-Rate &amp; Accuracy</a>
          <a href="#pricing">Pricing</a>
          <a href="#faq">FAQ</a>
        </nav>
        <div className="marketing-actions">
          <button
            type="button"
            className="theme-toggle theme-toggle-compact"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          >
            {theme === "dark" ? <Sun className="icon" /> : <Moon className="icon" />}
          </button>
          <button type="button" className="button marketing-signin" onClick={() => onAuthOpen("signin")}>
            Sign in
          </button>
          <button type="button" className="button button-primary marketing-start" onClick={() => onAuthOpen("register")}>
            Start scanning
          </button>
        </div>
      </header>

      <main id="home">
        <section className="marketing-hero section-wrap">
          <div className="marketing-hero-copy">
            <p className="marketing-eyebrow"><span /> AI-ASSISTED CHART INTELLIGENCE</p>
            <h1>AI Forex chart analysis.<br /><span>See the structure.</span></h1>
            <p className="marketing-hero-lede">
              Turn a Forex, Gold, Crypto, or Synthetic Index chart into a structured
              market breakdown with bias, entry zone, stop loss, and profit targets.
            </p>
            <div className="marketing-market-list" aria-label="Supported markets">
              {MARKETS.map((market) => <span key={market}>{market}</span>)}
            </div>
            <div className="marketing-hero-actions">
              <button
                type="button"
                className="button button-primary marketing-main-cta"
                onClick={() => onAuthOpen(
                  "register",
                  preferredPlan?.id || "1-month",
                  preferredPlan?.name || "1-Month Standard Plan"
                )}
              >
                Create account &amp; choose plan <ArrowRight className="icon" />
              </button>
              <a className="marketing-sample-link" href="#sample-scan">
                See sample scan <span aria-hidden="true">↓</span>
              </a>
            </div>
            <p className="marketing-hero-note">Start with a chart image. Review every level before making your own decision.</p>
          </div>
          <SampleScanPreview />
        </section>

        <section className="marketing-section marketing-performance" id="winrate">
          <div className="section-wrap">
            <div className="marketing-section-heading">
              <div>
                <p className="marketing-eyebrow">TRANSPARENT PERFORMANCE</p>
                <h2>Show the process, not promises.</h2>
                <p>Performance figures are only meaningful with a defined method and a disclosed sample.</p>
              </div>
              <span className="marketing-section-index">01 / PERFORMANCE</span>
            </div>
            <div className="marketing-metrics">
              <MetricCard
                label="Tracked setup win rate"
                value={winRateVerified ? `${performanceMetrics.trackedWinRate.toFixed(1)}%` : "Not published"}
                note={winRateVerified
                  ? `${performanceMetrics.trackedWinRateNote} · n=${performanceMetrics.trackedSampleSize}`
                  : "No verified sample-size data is published yet."}
              />
              <MetricCard
                label="Average risk-to-reward"
                value={performanceMetrics.averageRiskReward !== null && Number.isFinite(performanceMetrics.averageRiskReward)
                  ? `1 : ${performanceMetrics.averageRiskReward.toFixed(1)}`
                  : "Not published"}
                note={performanceMetrics.averageRiskRewardNote || "A verified average will be added when tracked data is available."}
              />
              <MetricCard
                label="Average scan speed"
                value={performanceMetrics.averageScanSeconds !== null && Number.isFinite(performanceMetrics.averageScanSeconds)
                  ? `${performanceMetrics.averageScanSeconds.toFixed(1)} sec`
                  : "Not published"}
                note={performanceMetrics.averageScanSpeedNote || "Timing varies by image, connection, and service load."}
              />
              <MetricCard
                label="Supported markets"
                value="4 categories"
                note="Forex · Gold · Crypto · Synthetic indices"
              />
            </div>
            <div className="marketing-method-grid">
              <article className="marketing-method-intro">
                <p className="marketing-eyebrow">WHAT THE BREAKDOWN LOOKS AT</p>
                <h3>A repeatable review framework.</h3>
                <p>AI-generated observations help organize a chart. They are not confirmation that a trade will succeed.</p>
              </article>
              <ul className="marketing-check-list">
                <li><Check /> Market structure and directional context</li>
                <li><Check /> Liquidity sweeps and nearby levels</li>
                <li><Check /> Order Blocks and Fair Value Gap context</li>
                <li><Check /> Entry area with a clear invalidation level</li>
              </ul>
            </div>
            <aside className="marketing-risk-notice" aria-label="Trading risk disclosure">
              <ShieldCheck />
              <div>
                <strong>Risk &amp; performance disclosure</strong>
                <p>
                  Any future win-rate figures will be historical tracked or backtested results
                  with a stated sample size and method. Past performance does not guarantee
                  future results. AI output is for educational decision-support only and is not
                  financial or investment advice. Forex trading carries substantial risk.
                </p>
              </div>
            </aside>
          </div>
        </section>

        <section className="marketing-section" id="how-it-works">
          <div className="section-wrap">
            <div className="marketing-section-heading">
              <div>
                <p className="marketing-eyebrow">A SIMPLE WORKFLOW</p>
                <h2>From chart image to structured review.</h2>
              </div>
              <span className="marketing-section-index">02 / HOW IT WORKS</span>
            </div>
            <div className="marketing-steps">
              <StepCard number="01" icon={<ShieldCheck />} title="Register & choose a plan">
                Create an account, choose a subscription, and submit your payment reference and receipt for review.
              </StepCard>
              <StepCard number="02" icon={<Upload />} title="Upload a chart image">
                Select a clear TradingView or MT5 screenshot from desktop, Android, or iOS.
              </StepCard>
              <StepCard number="03" icon={<BarChart3 />} title="Review structured levels">
                Examine the bias, entry zone, stop loss, targets, and chart observations before deciding what to do.
              </StepCard>
            </div>
          </div>
        </section>

        <section className="marketing-section marketing-pricing" id="pricing">
          <div className="section-wrap">
            <div className="marketing-section-heading">
              <div>
                <p className="marketing-eyebrow">CLEAR, FIXED PRICING</p>
                <h2>Choose the access period that fits.</h2>
                <p>Every plan includes chart scanning and scan history while your subscription is active.</p>
              </div>
              <span className="marketing-section-index">03 / PLANS</span>
            </div>
            <div className="marketing-plan-grid">
              {SUBSCRIPTION_PLANS.map((plan) => (
                <article className={`marketing-plan-card ${plan.popular ? "popular" : ""}`} key={plan.id}>
                  {plan.popular && <span className="marketing-popular">MOST POPULAR</span>}
                  <p className="marketing-plan-duration">{plan.days} days access</p>
                  <h3>{plan.name}</h3>
                  <p className="marketing-plan-price tabular">{formatPrice(plan.priceUsd)}</p>
                  <p className="marketing-plan-rate tabular">≈ {formatMonthlyRate(plan)} per 30 days</p>
                  <p className="marketing-plan-detail">{plan.detail}</p>
                  <button
                    type="button"
                    className={`button ${plan.popular ? "button-primary" : "button-secondary"} marketing-plan-button`}
                    onClick={() => onAuthOpen("register", plan.id, plan.name)}
                  >
                    Select plan <ArrowRight className="icon" />
                  </button>
                </article>
              ))}
            </div>
            <p className="marketing-payment-note">
              <span className="marketing-payment-mark"><Check /></span>
              Payment options appear at checkout. Access activates after an administrator verifies your payment.
            </p>
            {planLoadStatus === "unavailable" && (
              <p className="marketing-plan-status" role="status">
                Live plan pricing could not be loaded. Listed prices are defaults; confirm the current amount and duration at checkout before paying.
              </p>
            )}
          </div>
        </section>

        <section className="marketing-section" id="faq">
          <div className="section-wrap marketing-faq-wrap">
            <div className="marketing-section-heading">
              <div>
                <p className="marketing-eyebrow">GOOD TO KNOW</p>
                <h2>Frequently asked questions.</h2>
              </div>
              <span className="marketing-section-index">04 / FAQ</span>
            </div>
            <div className="marketing-faq-list">
              {LANDING_FAQS.map((item) => (
                <details key={item.question}>
                  <summary>{item.question}<span aria-hidden="true">+</span></summary>
                  <p>{item.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="marketing-footer">
        <div className="section-wrap">
          <div className="marketing-footer-top">
            <a className="marketing-brand" href="#home">
              <img src="/logo.png" alt="SMART-KORAFX logo" />
              <span>SMART-KORAFX</span>
            </a>
            <p>AI-assisted chart intelligence for independent traders.</p>
            <nav className="marketing-socials" aria-label="SMART-KORAFX social links">
              <a href="https://www.instagram.com/smartkora_fx/" target="_blank" rel="noreferrer" aria-label="SMART-KORAFX on Instagram"><Instagram /></a>
              <a href="https://www.facebook.com/profile.php?id=61596746326165" target="_blank" rel="noreferrer" aria-label="SMART-KORAFX on Facebook"><Facebook /></a>
              <a href="https://www.tiktok.com/@smart_korafx" target="_blank" rel="noreferrer" aria-label="SMART-KORAFX on TikTok"><Music2 /></a>
              <a href="https://www.youtube.com/@smart-korafx" target="_blank" rel="noreferrer" aria-label="SMART-KORAFX on YouTube"><Youtube /></a>
              <a href="https://wa.me/250799387258" target="_blank" rel="noreferrer" aria-label="Contact SMART-KORAFX on WhatsApp"><WhatsappIcon /></a>
            </nav>
          </div>
          <div className="marketing-footer-disclaimer">
            <strong>Educational purposes only.</strong> The technical analysis, price levels, and trade setups generated by
            SMART-KORAFX are powered by artificial intelligence for informational and educational purposes only.
            They do not constitute financial or investment advice. Foreign exchange trading carries a high level of risk;
            always conduct your own due diligence and manage risk responsibly. Past performance does not guarantee future results.
          </div>
          <div className="marketing-footer-bottom">
            <span>© {new Date().getFullYear()} SMART-KORAFX</span>
            <button type="button" onClick={() => onAuthOpen("signin")}>Sign in to your account</button>
          </div>
        </div>
      </footer>
    </div>
  );
}

function MetricCard({ label, value, note }) {
  return (
    <article className="marketing-metric-card">
      <p>{label}</p>
      <strong className="tabular">{value}</strong>
      <span>{note}</span>
    </article>
  );
}

function StepCard({ number, icon, title, children }) {
  return (
    <article className="marketing-step-card">
      <div className="marketing-step-top"><span>{number}</span><span className="marketing-step-icon">{icon}</span></div>
      <h3>{title}</h3>
      <p>{children}</p>
    </article>
  );
}

function SampleScanPreview() {
  const sample = SAMPLE_SCAN_PREVIEW;
  return (
    <article className="sample-scan-card" id="sample-scan" aria-label="Illustrative SMART-KORAFX scan preview">
      <div className="sample-scan-header">
        <div className="sample-scan-title">
          <span className="sample-scan-symbol"><BarChart3 /></span>
          <span><strong>Chart analysis</strong><small>Illustrative sample · not live</small></span>
        </div>
        <span className="sample-scan-status"><span /> COMPLETE</span>
      </div>
      <div className="sample-market-row">
        <div><h2>{sample.symbol}</h2><span>{sample.timeframe} · Gold / US Dollar</span></div>
        <span className="sample-bias">{sample.bias}</span>
      </div>
      <div className="sample-chart" aria-hidden="true">
        <svg viewBox="0 0 420 150" preserveAspectRatio="none">
          <line x1="0" y1="25" x2="420" y2="25" />
          <line x1="0" y1="60" x2="420" y2="60" />
          <line x1="0" y1="95" x2="420" y2="95" />
          <line x1="0" y1="130" x2="420" y2="130" />
          <path d="M12 116 L42 105 L70 111 L98 84 L124 94 L153 73 L178 81 L205 54 L235 67 L260 38 L284 57 L310 44 L340 58 L370 26 L405 34" />
          <line className="sample-line-target" x1="0" y1="25" x2="420" y2="25" />
          <line className="sample-line-target" x1="0" y1="49" x2="420" y2="49" />
          <line className="sample-line-entry" x1="0" y1="83" x2="420" y2="83" />
          <line className="sample-line-stop" x1="0" y1="128" x2="420" y2="128" />
        </svg>
        <span className="sample-chart-label target-one">TP2</span>
        <span className="sample-chart-label target-two">TP1</span>
        <span className="sample-chart-label entry">ENTRY</span>
        <span className="sample-chart-label stop">SL</span>
      </div>
      <div className="sample-level-grid">
        <div className="sample-level entry"><span>Entry zone</span><strong>{sample.entryZone}</strong></div>
        <div className="sample-level stop"><span>Stop loss</span><strong>{sample.stopLoss}</strong></div>
        <div className="sample-level target"><span>Take profit 1</span><strong>{sample.takeProfit1}</strong></div>
        <div className="sample-level target"><span>Take profit 2</span><strong>{sample.takeProfit2}</strong></div>
      </div>
      <div className="sample-pattern-list" aria-label="Detected chart patterns">
        {sample.patterns.map((pattern) => <span key={pattern}><Layers3 />{pattern}</span>)}
      </div>
      <div className="sample-analysis">
        <span><Sparkles /> Analyst breakdown</span>
        <p>{sample.reasoning}</p>
      </div>
      <div className="sample-scan-footer"><Clock3 /> Example preview only. AI results may be inaccurate.</div>
    </article>
  );
}
