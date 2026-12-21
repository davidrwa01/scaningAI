import { createHash, randomUUID } from "node:crypto";
import { Resend } from "resend";

const RESEND_API_URL = "https://api.resend.com/emails";
const EMAIL_SEND_TIMEOUT_MS = 12_000;
let resendBatchQueue = Promise.resolve();
let lastResendBatchStartedAt = 0;

async function sendResendBatch(resend, messages) {
  const previousRequest = resendBatchQueue;
  let releaseRequest;
  resendBatchQueue = new Promise((resolve) => { releaseRequest = resolve; });
  await previousRequest;

  try {
    const waitMs = 110 - (Date.now() - lastResendBatchStartedAt);
    if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
    lastResendBatchStartedAt = Date.now();
    return await resend.batch.send(messages, { batchValidation: "permissive" });
  } finally {
    releaseRequest();
  }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]);
}

function subscriptionUrl() {
  const configuredUrl = process.env.APP_SUBSCRIPTION_URL?.trim() ||
    "https://www.smartkora.site/subscription";
  const parsedUrl = new URL(configuredUrl);
  if (parsedUrl.protocol !== "https:") {
    throw new Error("APP_SUBSCRIPTION_URL must use HTTPS.");
  }
  return parsedUrl.toString();
}

function appUrl() {
  const configuredUrl = process.env.APP_URL?.trim() || "https://www.smartkora.site/";
  const parsedUrl = new URL(configuredUrl);
  if (parsedUrl.protocol !== "https:") {
    throw new Error("APP_URL must use HTTPS.");
  }
  return parsedUrl.toString();
}

function formatAlertPrice(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? String(Number(numeric.toPrecision(8))) : "Not available";
}

function emailLayout({ preheader, title, content, ctaLabel, ctaUrl }) {
  const cta = ctaLabel && ctaUrl
    ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:26px 0 8px"><tr><td bgcolor="#FACC15" style="border-radius:6px"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:13px 20px;color:#09090B;font-family:Arial,sans-serif;font-size:14px;font-weight:bold;text-decoration:none">${escapeHtml(ctaLabel)}</a></td></tr></table>`
    : "";
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#F4F4F5;color:#18181B;font-family:Arial,Helvetica,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#F4F4F5;padding:28px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background:#FFFFFF;border:1px solid #E4E4E7;border-radius:10px;overflow:hidden">
        <tr><td style="padding:20px 24px;background:#09090B;color:#FFFFFF;font-size:14px;font-weight:bold;letter-spacing:1px">SMART-KORAFX</td></tr>
        <tr><td style="height:4px;background:#FACC15;font-size:0;line-height:0">&nbsp;</td></tr>
        <tr><td style="padding:28px 24px 12px">
          <h1 style="margin:0 0 14px;color:#09090B;font-size:24px;line-height:1.25">${escapeHtml(title)}</h1>
          ${content}
          ${cta}
        </td></tr>
        <tr><td style="padding:16px 24px 22px;border-top:1px solid #E4E4E7;color:#71717A;font-size:11px;line-height:1.6">Smart-Korafx · AI-assisted chart intelligence<br>This is an account notification. Do not reply with passwords or payment credentials.</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

function formatEmailDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "Not available";
  return `${new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "long",
    timeZone: "UTC",
  }).format(date)} (UTC)`;
}

function detailRows(rows) {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:18px 0;border-collapse:collapse">${rows.map(([label, value, href]) => {
    const cellContent = href
      ? `<a href="${escapeHtml(href)}" style="color:#18181B;font-weight:bold;text-decoration:underline">${escapeHtml(value)}</a>`
      : escapeHtml(value);
    return `<tr><td style="width:34%;padding:10px 8px;border-bottom:1px solid #E4E4E7;color:#71717A;font-size:12px">${escapeHtml(label)}</td><td style="padding:10px 8px;border-bottom:1px solid #E4E4E7;color:#18181B;font-size:13px;overflow-wrap:anywhere">${cellContent}</td></tr>`;
  }).join("")}</table>`;
}

function normalizeWhatsappNumber(value) {
  if (typeof value !== "string") return "";
  const compact = value.trim().replace(/[\s().-]/g, "");
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : "";
}

function whatsappChatUrl(value) {
  const normalized = normalizeWhatsappNumber(value);
  return normalized ? `https://wa.me/${normalized.slice(1)}` : "";
}

function whatsappDetailRow(value) {
  const normalized = normalizeWhatsappNumber(value);
  if (!normalized) return ["WhatsApp", "Not provided"];
  return ["WhatsApp", normalized, whatsappChatUrl(normalized)];
}

function whatsappTextLines(value) {
  const normalized = normalizeWhatsappNumber(value);
  if (!normalized) return "WhatsApp: Not provided";
  return `WhatsApp: ${normalized}\nWhatsApp chat: ${whatsappChatUrl(normalized)}`;
}

function formatUsdAmount(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "";
  return `$${numeric.toFixed(2)}`;
}

function formatSubmittedAmount(amount, currency) {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric)) return "";
  const formatted = Number.isInteger(numeric) ? String(numeric) : String(Number(numeric.toFixed(8)));
  return `${formatted} ${String(currency || "USD").trim().toUpperCase() || "USD"}`;
}

function subjectName(value) {
  return String(value || "Trader").replace(/[\r\n]+/g, " ").trim().slice(0, 140) || "Trader";
}

export function registrationAdminEmail({ displayName, email, createdAt, whatsappNumber }) {
  const registeredAt = formatEmailDate(createdAt);
  const content = `<p style="margin:0;color:#52525B;font-size:14px;line-height:1.65">A new user account has been created.</p>${detailRows([
    ["Full name", displayName || "Name not provided"],
    ["Email", email],
    whatsappDetailRow(whatsappNumber),
    ["Registered", registeredAt],
  ])}`;
  return {
    subject: "New Smart-Korafx user registration",
    html: emailLayout({ preheader: "A new user has registered.", title: "New registration", content }),
    text: `A new user account has been created.\n\nFull name: ${displayName || "Name not provided"}\nEmail: ${email}\n${whatsappTextLines(whatsappNumber)}\nRegistered: ${registeredAt}`,
  };
}

export function accessRequestAdminEmail({
  displayName,
  email,
  whatsappNumber,
  createdAt,
  requestedAt,
}) {
  const name = subjectName(displayName || email);
  const registeredAt = createdAt ? formatEmailDate(createdAt) : "Not available";
  const requestedAtLabel = formatEmailDate(requestedAt || new Date().toISOString());
  const chatUrl = whatsappChatUrl(whatsappNumber);
  const url = chatUrl || appUrl();
  const content = `<p style="margin:0;color:#52525B;font-size:14px;line-height:1.65">A user has completed registration and provided their WhatsApp number to request access to SMART-KORAFX.</p>${detailRows([
    ["Full name", displayName || "Name not provided"],
    ["Email", email || "Not provided"],
    whatsappDetailRow(whatsappNumber),
    ["Registered", registeredAt],
    ["Access requested", requestedAtLabel],
  ])}<p style="margin:0;color:#71717A;font-size:12px;line-height:1.65">${chatUrl ? "Use the WhatsApp link above to contact the user directly." : "No WhatsApp number was provided with this request."} Review payment requests in the Admin Dashboard before granting access.</p>`;
  return {
    subject: `New Smart-Korafx access request - ${name}`,
    html: emailLayout({
      preheader: `${name} is requesting access to SMART-KORAFX.`,
      title: "New access request",
      content,
      ctaLabel: chatUrl ? "Chat on WhatsApp" : "Open Smart-Korafx",
      ctaUrl: url,
    }),
    text: `A user has completed registration and provided their WhatsApp number to request access to SMART-KORAFX.\n\nFull name: ${displayName || "Name not provided"}\nEmail: ${email || "Not provided"}\n${whatsappTextLines(whatsappNumber)}\nRegistered: ${registeredAt}\nAccess requested: ${requestedAtLabel}\n\n${chatUrl ? `Chat on WhatsApp: ${chatUrl}` : `Open Smart-Korafx: ${url}`}`,
  };
}

export function subscriptionPaymentAdminEmail({
  displayName,
  email,
  whatsappNumber,
  planName,
  planDurationDays,
  amountUsd,
  amountEntered,
  currency,
  paymentMethodLabel,
  paymentMethod,
  reference,
  paymentId,
  createdAt,
}) {
  const name = subjectName(displayName || email);
  const planPrice = formatUsdAmount(amountUsd) || "Not provided";
  const submittedAmount = formatSubmittedAmount(amountEntered, currency) || planPrice;
  const methodLabel = paymentMethodLabel || paymentMethod || "Not provided";
  const durationDays = Number(planDurationDays);
  const durationLabel = Number.isFinite(durationDays) && durationDays > 0
    ? ` (${durationDays} ${durationDays === 1 ? "day" : "days"})`
    : "";
  const planLabel = planName ? `${planName}${durationLabel}` : "Not provided";
  const submittedAt = formatEmailDate(createdAt || new Date().toISOString());
  const rows = [
    ["User", displayName || "Name not provided"],
    ["Email", email || "Not provided"],
    whatsappDetailRow(whatsappNumber),
    ["Plan", planLabel],
    ["Plan price", planPrice],
    ["Amount submitted", submittedAmount],
    ["Payment method", methodLabel],
  ];
  if (reference) rows.push(["Reference / TX ID", reference]);
  if (paymentId) rows.push(["Payment ID", paymentId]);
  rows.push(["Status", "Pending admin review"]);
  rows.push(["Submitted", submittedAt]);

  const url = appUrl();
  const intro = "A user has submitted a subscription payment request. Review the reference and payment proof in the Admin Dashboard before approving access.";
  const textLines = [
    intro,
    "",
    `User: ${displayName || "Name not provided"}`,
    `Email: ${email || "Not provided"}`,
    whatsappTextLines(whatsappNumber),
    `Plan: ${planLabel}`,
    `Plan price: ${planPrice}`,
    `Amount submitted: ${submittedAmount}`,
    `Payment method: ${methodLabel}`,
  ];
  if (reference) textLines.push(`Reference / TX ID: ${reference}`);
  if (paymentId) textLines.push(`Payment ID: ${paymentId}`);
  textLines.push("Status: Pending admin review");
  textLines.push(`Submitted: ${submittedAt}`);

  return {
    subject: `New Smart-Korafx payment submission - ${name}`,
    html: emailLayout({
      preheader: `${name} submitted a subscription payment for review.`,
      title: "Payment submitted for review",
      content: `<p style="margin:0;color:#52525B;font-size:14px;line-height:1.65">${intro}</p>${detailRows(rows)}<p style="margin:0;color:#71717A;font-size:12px;line-height:1.65">A submitted payment proof does not activate access automatically. Verify the payment first, then approve it in the Admin Dashboard.</p>`,
      ctaLabel: "Open Smart-Korafx",
      ctaUrl: url,
    }),
    text: `${textLines.join("\n")}\n\nOpen Smart-Korafx: ${url}`,
  };
}

export function welcomeEmail({ displayName }) {
  const url = subscriptionUrl();
  const name = displayName || "there";
  const steps = [
    "Log in to your Smart-Korafx account.",
    "Open the Subscription / Pricing section.",
    "Review the available subscription plans.",
    "Select the plan that suits you.",
    "Follow the payment instructions and submit your reference and receipt.",
    "Access premium features after your subscription is activated.",
  ];
  const content = `<p style="margin:0;color:#52525B;font-size:14px;line-height:1.65">Hi ${escapeHtml(name)}, your account has been created. Follow these steps to activate your subscription:</p><ol style="padding-left:22px;color:#3F3F46;font-size:13px;line-height:1.8">${steps.map((step) => `<li style="padding:2px 0">${escapeHtml(step)}</li>`).join("")}</ol>`;
  return {
    subject: "Welcome to Smart-Korafx",
    html: emailLayout({
      preheader: "Your account is ready. Choose a subscription plan to get started.",
      title: "Welcome to Smart-Korafx",
      content,
      ctaLabel: "View subscription plans",
      ctaUrl: url,
    }),
    text: `Hi ${name},\n\nYour Smart-Korafx account has been created. To activate your subscription:\n${steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}\n\nView subscription plans: ${url}`,
  };
}

export function subscriptionReminderEmail({ displayName }) {
  const url = subscriptionUrl();
  const name = displayName || "there";
  const content = `<p style="margin:0;color:#52525B;font-size:14px;line-height:1.7">Hi ${escapeHtml(name)}, your Smart-Korafx account is ready, but there is no active subscription yet. Choose a plan and complete the payment steps to unlock premium scanning and history.</p>`;
  return {
    subject: "Choose a Smart-Korafx subscription plan",
    html: emailLayout({
      preheader: "Continue setup by choosing a subscription plan.",
      title: "Ready to get started?",
      content,
      ctaLabel: "Choose a subscription plan",
      ctaUrl: url,
    }),
    text: `Hi ${name},\n\nYour Smart-Korafx account is ready, but there is no active subscription yet. Log in, open Subscription / Pricing, choose a plan, then follow the payment instructions and submit your reference and receipt.\n\nChoose a subscription plan: ${url}`,
  };
}

export function subscriptionActivatedEmail({ displayName, planName, subscriptionExpiresAt }) {
  const expiry = subscriptionExpiresAt
    ? formatEmailDate(subscriptionExpiresAt)
    : "Not available";
  const name = displayName || "there";
  const plan = planName || "Your subscription";
  const content = `<p style="margin:0;color:#52525B;font-size:14px;line-height:1.7">Hi ${escapeHtml(name)}, your payment has been approved and your Smart-Korafx subscription is active.</p>${detailRows([
    ["Plan", plan],
    ["Access until", expiry],
  ])}`;
  return {
    subject: "Your Smart-Korafx subscription is active",
    html: emailLayout({ preheader: "Your payment was approved and subscription activated.", title: "Subscription activated", content }),
    text: `Hi ${name},\n\nYour payment has been approved and your Smart-Korafx subscription is active.\n\nPlan: ${plan}\nAccess until: ${expiry}`,
  };
}

export function entryZoneAlertEmail({
  displayName,
  displaySymbol,
  timeframeLabel,
  direction,
  orderType,
  entryLow,
  entryHigh,
  triggerPrice,
  stopLoss,
  takeProfit1,
  takeProfit2,
  riskReward,
  triggeredAt,
}) {
  const url = appUrl();
  const name = displayName || "there";
  const side = direction === "BEARISH" ? "SHORT" : "LONG";
  const orderLabel = orderType === "SELL_LIMIT" ? "SELL LIMIT" : orderType === "BUY_LIMIT" ? "BUY LIMIT" : side;
  const symbolLabel = displaySymbol || "your market";
  const timeframe = timeframeLabel ? ` (${timeframeLabel})` : "";
  const entryZone = entryHigh > entryLow
    ? `${formatAlertPrice(entryLow)} - ${formatAlertPrice(entryHigh)}`
    : formatAlertPrice(entryLow);
  const rrLabel = riskReward
    ? `1:${riskReward.ratioTp1} / 1:${riskReward.ratioTp2}`
    : "Not available";
  const content = `<p style="margin:0;color:#52525B;font-size:14px;line-height:1.7">Hi ${escapeHtml(name)}, price has entered your ${escapeHtml(side)} position entry zone for ${escapeHtml(symbolLabel)}${escapeHtml(timeframe)}.</p>${detailRows([
    ["Market", `${symbolLabel}${timeframe}`],
    ["Position tool", `${side} / ${orderLabel}`],
    ["Trigger price", formatAlertPrice(triggerPrice)],
    ["Entry zone", entryZone],
    ["Stop loss", formatAlertPrice(stopLoss)],
    ["Take profit 1", formatAlertPrice(takeProfit1)],
    ["Take profit 2", formatAlertPrice(takeProfit2)],
    ["Risk / reward", rrLabel],
    ["Triggered at", formatEmailDate(triggeredAt)],
  ])}<p style="margin:0;color:#71717A;font-size:12px;line-height:1.65">Open the chart to review price action and manage risk. This alert is informational and is not financial advice.</p>`;
  return {
    subject: `${symbolLabel} ${side} entry zone reached at ${formatAlertPrice(triggerPrice)}`,
    html: emailLayout({
      preheader: `Price entered your ${symbolLabel} ${side} entry zone.`,
      title: `${side} entry zone reached`,
      content,
      ctaLabel: "Open Smart-Korafx",
      ctaUrl: url,
    }),
    text: `Hi ${name},\n\nPrice has entered your ${side} position entry zone for ${symbolLabel}${timeframe}.\n\nPosition tool: ${side} / ${orderLabel}\nTrigger price: ${formatAlertPrice(triggerPrice)}\nEntry zone: ${entryZone}\nStop loss: ${formatAlertPrice(stopLoss)}\nTake profit 1: ${formatAlertPrice(takeProfit1)}\nTake profit 2: ${formatAlertPrice(takeProfit2)}\nRisk / reward: ${rrLabel}\nTriggered at: ${formatEmailDate(triggeredAt)}\n\nOpen Smart-Korafx: ${url}`,
  };
}

export function customAdminEmail({ subject, message }) {
  const paragraphs = message.split(/\r?\n/).map((line) =>
    line ? `<p style="margin:0 0 12px;color:#3F3F46;font-size:14px;line-height:1.7">${escapeHtml(line)}</p>` : "<br>"
  ).join("");
  return {
    subject,
    html: emailLayout({
      preheader: subject,
      title: "A message from Smart-Korafx",
      content: paragraphs,
    }),
    text: message,
  };
}

export function automatedEmailIdempotencyKey(workflowKey) {
  const digest = createHash("sha256").update(workflowKey).digest("hex");
  return `smartkorafx-${digest}`;
}

export async function sendTransactionalEmail(db, {
  to,
  subject,
  html,
  text,
  workflow,
  userId = "",
  triggeredByUid = "",
  idempotencyKey = "",
}) {
  const logRef = db.collection("emailLogs").doc();
  const attemptedAt = new Date().toISOString();
  const logEntry = {
    workflow,
    userId,
    triggeredByUid,
    recipientEmail: to,
    subject,
    text,
    status: "sending",
    attemptedAt,
    createdAt: attemptedAt,
  };

  try {
    await logRef.create(logEntry);
  } catch (logError) {
    console.error("Could not create email delivery log:", logError.code, logError.message);
    return { success: false, error: "Email delivery could not be logged." };
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from) {
    const error = new Error("Email delivery is not configured. Set RESEND_API_KEY and EMAIL_FROM.");
    await markEmailFailed(logRef, error);
    return { success: false, logId: logRef.id, error: error.message };
  }
  if (typeof to !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim())) {
    const error = new Error("A valid recipient email address is required.");
    await markEmailFailed(logRef, error);
    return { success: false, logId: logRef.id, error: error.message };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), EMAIL_SEND_TIMEOUT_MS);
  try {
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    };
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

    const response = await fetch(RESEND_API_URL, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({ from, to: [to], subject, html, text }),
    });
    const responseText = await response.text();
    let responseData = {};
    try {
      responseData = responseText ? JSON.parse(responseText) : {};
    } catch (parseError) {
      if (response.ok) throw new Error("The email provider returned an unreadable response.");
    }
    if (!response.ok) {
      throw new Error(responseData.message || responseData.error || `Email provider request failed (${response.status}).`);
    }

    const sentAt = new Date().toISOString();
    await logRef.update({
      status: "sent",
      sentAt,
      providerMessageId: responseData.id || "",
      error: "",
    });
    return { success: true, logId: logRef.id, providerMessageId: responseData.id || "" };
  } catch (error) {
    await markEmailFailed(logRef, error);
    return {
      success: false,
      logId: logRef.id,
      error: error.name === "AbortError" ? "Email provider request timed out." : error.message,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendAdminEmailBatch(db, {
  recipients,
  subject,
  html,
  text,
  triggeredByUid = "",
  resendClient = null,
}) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  const resend = resendClient || (apiKey && from ? new Resend(apiKey) : null);
  let sent = 0;
  let failed = 0;
  const campaignId = randomUUID();

  for (let offset = 0; offset < recipients.length; offset += 100) {
    const batch = recipients.slice(offset, offset + 100);
    const attemptedAt = new Date().toISOString();
    const logs = batch.map((recipient) => {
      const logRef = db.collection("emailLogs").doc();
      return {
        recipient,
        logRef,
        entry: {
          workflow: "admin_campaign",
          campaignId,
          userId: recipient.uid,
          triggeredByUid,
          recipientEmail: recipient.email,
          subject,
          text,
          status: "sending",
          attemptedAt,
          createdAt: attemptedAt,
        },
      };
    });

    const logBatch = db.batch();
    for (const { logRef, entry } of logs) logBatch.create(logRef, entry);
    await logBatch.commit();

    if (!resend) {
      const error = "Email delivery is not configured. Set RESEND_API_KEY and EMAIL_FROM.";
      await Promise.all(logs.map(({ logRef }) => logRef.update({
        status: "failed",
        failedAt: new Date().toISOString(),
        error,
      })));
      failed += batch.length;
      continue;
    }

    let response;
    try {
      response = await sendResendBatch(
        resend,
        batch.map((recipient) => ({
          from,
          to: recipient.email,
          subject,
          html,
          text,
        })),
      );
    } catch (error) {
      response = { error };
    }

    if (response.error) {
      const error = String(response.error.message || "Email provider batch request failed.").slice(0, 1000);
      await Promise.all(logs.map(({ logRef }) => logRef.update({
        status: "failed",
        failedAt: new Date().toISOString(),
        error,
      })));
      failed += batch.length;
      continue;
    }

    const responseData = response.data;
    if (!responseData || !Array.isArray(responseData.data)) {
      const error = "Email provider returned an unreadable batch response.";
      await Promise.all(logs.map(({ logRef }) => logRef.update({
        status: "failed",
        failedAt: new Date().toISOString(),
        error,
      })));
      failed += batch.length;
      continue;
    }

    const batchErrors = new Map(
      (Array.isArray(responseData.errors) ? responseData.errors : [])
        .map((item) => [item.index, item.message])
    );
    let resultIndex = 0;
    const updates = logs.map(({ logRef }, index) => {
      const itemError = batchErrors.get(index);
      if (batchErrors.has(index)) {
        failed += 1;
        return logRef.update({
          status: "failed",
          failedAt: new Date().toISOString(),
          error: String(itemError || "Email provider rejected this recipient.").slice(0, 1000),
        });
      }

      const result = responseData.data[resultIndex++];
      if (!result?.id) {
        failed += 1;
        return logRef.update({
          status: "failed",
          failedAt: new Date().toISOString(),
          error: "Email provider returned no result for this recipient.",
        });
      }

      sent += 1;
      return logRef.update({
        status: "sent",
        sentAt: new Date().toISOString(),
        providerMessageId: result.id,
        error: "",
      });
    });
    await Promise.all(updates);
  }

  return { sent, failed, campaignId };
}

async function markEmailFailed(logRef, error) {
  const message = error.name === "AbortError"
    ? "Email provider request timed out."
    : String(error.message || "Email delivery failed.").slice(0, 1000);
  try {
    await logRef.update({
      status: "failed",
      failedAt: new Date().toISOString(),
      error: message,
    });
  } catch (logError) {
    console.error("Could not update failed email log:", logError.code, logError.message);
  }
  console.error("Email delivery failed:", message);
}
