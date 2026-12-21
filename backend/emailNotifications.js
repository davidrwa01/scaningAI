import {
  accessRequestAdminEmail,
  automatedEmailIdempotencyKey,
  entryZoneAlertEmail,
  registrationAdminEmail,
  sendTransactionalEmail,
  subscriptionActivatedEmail,
  subscriptionPaymentAdminEmail,
  subscriptionReminderEmail,
  welcomeEmail,
} from "./emailService.js";

const REMINDER_AFTER_MS = 6 * 60 * 60 * 1000;
const REMINDER_SCAN_INTERVAL_MS = 60 * 60 * 1000;
const REMINDER_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
const USER_PAGE_SIZE = 100;
const REMINDER_MAX_USERS_PER_RUN = 400;
const AUTH_CHECK_CONCURRENCY = 5;
const MAX_NOTIFICATION_ATTEMPTS = 5;
const MAX_ATTEMPTS_PER_RUN = 3;
const SENDING_LEASE_MS = 2 * 60 * 1000;
const EMAIL_ADDRESS_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const DEFAULT_EMAIL_SETTINGS = Object.freeze({
  sendWelcomeEmail: false,
  sendAdminRegAlert: false,
  sendFollowup6h: false,
});

export async function getEmailSettings(db) {
  const snapshot = await db.collection("settings").doc("emailConfig").get();
  if (!snapshot.exists) return { ...DEFAULT_EMAIL_SETTINGS };

  const settings = snapshot.data() || {};
  return Object.fromEntries(
    Object.entries(DEFAULT_EMAIL_SETTINGS).map(([key, defaultValue]) => [
      key,
      typeof settings[key] === "boolean" ? settings[key] : defaultValue,
    ])
  );
}

function getTimestamp(value) {
  if (value && typeof value.toDate === "function") {
    const timestamp = value.toDate().getTime();
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  return null;
}

export function isReminderEligible(user, now = Date.now()) {
  if (
    !user ||
    user.role !== "user" ||
    user.deletionPending ||
    user.deleted ||
    user.suspended ||
    user.isSuspended ||
    user.disabled ||
    user.isDisabled ||
    user.followupReminderAt ||
    ["deleted", "suspended", "disabled"].includes(String(user.status || "").toLowerCase()) ||
    user.manualAccess === true ||
    user.pendingPaymentRequestId ||
    user.billingStatus === "pending_verification" ||
    typeof user.email !== "string" ||
    !user.email.trim()
  ) return false;

  const registeredAt = getTimestamp(user.createdAt);
  const expiry = getTimestamp(user.subscriptionExpiresAt);
  if (registeredAt === null || now - registeredAt < REMINDER_AFTER_MS) return false;
  if (expiry !== null && expiry > now) return false;

  return true;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseEmailAddresses(value) {
  if (typeof value !== "string") return [];
  return value
    .split(/[,;]+/)
    .map((entry) => entry.trim())
    .filter((entry) => EMAIL_ADDRESS_PATTERN.test(entry));
}

function uniqueEmailAddresses(values) {
  const seen = new Set();
  const unique = [];
  for (const value of values) {
    const email = String(value || "").trim();
    const key = email.toLowerCase();
    if (!EMAIL_ADDRESS_PATTERN.test(email) || seen.has(key)) continue;
    seen.add(key);
    unique.push(email);
  }
  return unique;
}

export function createEmailNotifications({ db, auth, hasActiveSubscription }) {
  async function sendAutomated({ workflow, workflowKey, userId, to, mail, triggeredByUid = "" }) {
    const idempotencyKey = automatedEmailIdempotencyKey(workflowKey);
    const stateRef = db.collection("emailNotificationStates").doc(idempotencyKey);

    for (let runAttempt = 0; runAttempt < MAX_ATTEMPTS_PER_RUN; runAttempt += 1) {
      let claimedAttempt = null;
      try {
        claimedAttempt = await db.runTransaction(async (transaction) => {
          const stateSnap = await transaction.get(stateRef);
          const current = stateSnap.exists ? stateSnap.data() : {};
          const attempts = Number(current.attempts) || 0;
          const leaseExpiresAt = getTimestamp(current.leaseExpiresAt);
          if (
            current.status === "sent" ||
            attempts >= MAX_NOTIFICATION_ATTEMPTS ||
            (current.status === "sending" && leaseExpiresAt !== null && leaseExpiresAt > Date.now())
          ) return null;

          const now = Date.now();
          const attempt = attempts + 1;
          transaction.set(stateRef, {
            workflow,
            userId,
            status: "sending",
            attempts: attempt,
            firstAttemptAt: current.firstAttemptAt || new Date(now).toISOString(),
            lastAttemptAt: new Date(now).toISOString(),
            leaseExpiresAt: new Date(now + SENDING_LEASE_MS).toISOString(),
            error: "",
          }, { merge: true });
          return attempt;
        });
      } catch (claimError) {
        console.error(`Could not claim ${workflow} email:`, claimError?.code, claimError?.message);
        return { success: false, error: "Email notification could not be claimed." };
      }

      if (claimedAttempt === null) {
        try {
          const stateSnap = await stateRef.get();
          const current = stateSnap?.exists ? stateSnap.data() : {};
          if (current.status === "sent") {
            return {
              success: true,
              alreadySent: true,
              sentAt: current.sentAt || "",
              emailLogId: current.emailLogId || "",
            };
          }
          const attempts = Number(current.attempts) || 0;
          const leaseExpiresAt = getTimestamp(current.leaseExpiresAt);
          return {
            success: false,
            exhausted: attempts >= MAX_NOTIFICATION_ATTEMPTS,
            inProgress: current.status === "sending" && leaseExpiresAt !== null && leaseExpiresAt > Date.now(),
            error: current.error || "",
          };
        } catch (stateReadError) {
          console.error(`Could not read ${workflow} email state:`, stateReadError?.code, stateReadError?.message);
          return { success: false, error: "Email notification state could not be read." };
        }
      }

      const delivery = await sendTransactionalEmail(db, {
        ...mail,
        to,
        workflow,
        userId,
        triggeredByUid,
        idempotencyKey,
      });

      const failureMessage = String(delivery.error || "Email delivery failed.").slice(0, 1000);
      try {
        if (delivery.success) {
          const sentAt = new Date().toISOString();
          await stateRef.set({
            status: "sent",
            sentAt,
            emailLogId: delivery.logId,
            providerMessageId: delivery.providerMessageId || "",
            error: "",
          }, { merge: true });
          return {
            success: true,
            alreadySent: false,
            sentAt,
            emailLogId: delivery.logId,
            providerMessageId: delivery.providerMessageId || "",
          };
        }
        await stateRef.set({
          status: "failed",
          failedAt: new Date().toISOString(),
          emailLogId: delivery.logId || "",
          error: failureMessage,
        }, { merge: true });
      } catch (stateError) {
        console.error(`Could not update ${workflow} email state:`, stateError?.code, stateError?.message);
        return { success: false, exhausted: false, error: failureMessage };
      }

      if (claimedAttempt >= MAX_NOTIFICATION_ATTEMPTS || runAttempt + 1 >= MAX_ATTEMPTS_PER_RUN) {
        return {
          success: false,
          exhausted: claimedAttempt >= MAX_NOTIFICATION_ATTEMPTS,
          error: failureMessage,
        };
      }
      await wait(runAttempt === 0 ? 500 : 1500);
    }
    return { success: false, error: "Email delivery failed." };
  }

  async function resolveAdminNotificationRecipients() {
    const configured = parseEmailAddresses(process.env.ADMIN_NOTIFICATION_EMAIL);
    const fallback = configured.length ? configured : parseEmailAddresses(process.env.ADMIN_EMAIL);
    if (fallback.length) return uniqueEmailAddresses(fallback);

    try {
      const snapshot = await db.collection("users")
        .where("role", "==", "admin")
        .select("email", "role", "deletionPending", "deleted")
        .limit(20)
        .get();
      const adminEmails = (snapshot.docs || [])
        .filter((document) => {
          const profile = document.data() || {};
          return !profile.deletionPending && !profile.deleted;
        })
        .map((document) => document.data()?.email);
      return uniqueEmailAddresses(adminEmails);
    } catch (error) {
      console.error("Could not resolve administrator notification emails:", error.code, error.message);
      return [];
    }
  }

  async function sendAdminNotification({ workflow, workflowKey, userId, mail, triggeredByUid = "" }) {
    const recipients = await resolveAdminNotificationRecipients();
    if (!recipients.length) {
      console.warn(`Skipped ${workflow} email because no administrator notification email is configured.`);
      return { success: false, skipped: true, error: "No administrator notification email is configured." };
    }

    const results = await Promise.all(recipients.map((to) => sendAutomated({
      workflow,
      workflowKey: `${workflowKey}:${to.toLowerCase()}`,
      userId,
      to,
      mail,
      triggeredByUid,
    })));
    if (results.length === 1) return results[0];
    return {
      success: results.every((result) => result?.success || result?.alreadySent),
      results,
    };
  }

  async function notifyNewRegistration(user) {
    if (!user || user.role !== "user" || user.deletionPending || !user.email) return;
    const displayName = user.displayName || user.email.split("@")[0] || "Trader";
    const createdAt = user.createdAt || new Date().toISOString();
    const settings = await getEmailSettings(db);

    await Promise.all([
      settings.sendAdminRegAlert ? sendAdminNotification({
        workflow: "registration_admin_notification",
        workflowKey: `registration-admin:${user.uid}`,
        userId: user.uid,
        mail: registrationAdminEmail({
          displayName,
          email: user.email,
          createdAt,
          whatsappNumber: user.whatsappNumber,
        }),
      }) : Promise.resolve(),
      settings.sendWelcomeEmail ? sendAutomated({
        workflow: "registration_welcome",
        workflowKey: `registration-welcome:${user.uid}`,
        userId: user.uid,
        to: user.email,
        mail: welcomeEmail({ displayName }),
      }) : Promise.resolve(),
    ]);
  }

  async function notifyAccessRequested(user, { requestedAt } = {}) {
    const email = typeof user?.email === "string" ? user.email.trim() : "";
    const whatsappNumber = typeof user?.whatsappNumber === "string" ? user.whatsappNumber.trim() : "";
    if (
      !user?.uid ||
      user.role === "admin" ||
      user.isApproved === true ||
      user.deletionPending ||
      user.deleted ||
      !EMAIL_ADDRESS_PATTERN.test(email) ||
      !whatsappNumber
    ) {
      return { success: false, skipped: true, error: "Access request notification details are incomplete." };
    }

    const displayName = user.displayName || email.split("@")[0] || "Trader";
    return sendAdminNotification({
      workflow: "access_request_admin_notification",
      workflowKey: `access-request-admin:${user.uid}`,
      userId: user.uid,
      mail: accessRequestAdminEmail({
        displayName,
        email,
        whatsappNumber,
        createdAt: user.createdAt || "",
        requestedAt: requestedAt || new Date().toISOString(),
      }),
    });
  }

  async function notifyPaymentSubmitted(user, payment, {
    paymentId = payment?.id || payment?.paymentId || "",
  } = {}) {
    const email = typeof user?.email === "string" ? user.email.trim() : "";
    if (
      !user?.uid ||
      user.role === "admin" ||
      user.deletionPending ||
      user.deleted ||
      !EMAIL_ADDRESS_PATTERN.test(email) ||
      !payment ||
      !paymentId ||
      !payment.planName
    ) {
      return { success: false, skipped: true, error: "Payment notification details are incomplete." };
    }

    const displayName = user.displayName || email.split("@")[0] || "Trader";
    const reference = payment.txIdOrReference || payment.referenceOrTxId || payment.reference || "";
    return sendAdminNotification({
      workflow: "payment_submitted_admin_notification",
      workflowKey: `payment-submitted-admin:${paymentId}`,
      userId: user.uid,
      mail: subscriptionPaymentAdminEmail({
        displayName,
        email,
        whatsappNumber: user.whatsappNumber || "",
        planName: payment.planName,
        planDurationDays: payment.planDurationDays,
        amountUsd: payment.amountUsd,
        amountEntered: payment.amountEntered,
        currency: payment.currency,
        paymentMethodLabel: payment.paymentMethodLabel,
        paymentMethod: payment.paymentMethod,
        reference,
        paymentId,
        createdAt: payment.createdAt || new Date().toISOString(),
      }),
    });
  }

  async function notifySubscriptionActivated(user, { paymentId } = {}) {
    if (!user?.uid || !user.email || !paymentId) return;
    const displayName = user.displayName || user.email.split("@")[0] || "Trader";
    await sendAutomated({
      workflow: "subscription_activated",
      workflowKey: `subscription-activated:${user.uid}:${paymentId}`,
      userId: user.uid,
      to: user.email,
      mail: subscriptionActivatedEmail({
        displayName,
        planName: user.activePlanName,
        subscriptionExpiresAt: user.subscriptionExpiresAt,
      }),
    });
  }

  async function notifyEntryZoneEntered({ alert, user, evaluation }) {
    if (!alert || !alert.scanId || !user?.uid) {
      return { success: false, skipped: true, error: "Entry alert details are incomplete." };
    }
    const accountStatus = String(user.status || "").toLowerCase();
    if (
      user.deletionPending ||
      user.deleted ||
      user.suspended ||
      user.isSuspended ||
      user.disabled ||
      user.isDisabled ||
      ["deleted", "suspended", "disabled", "unverified"].includes(accountStatus)
    ) {
      return { success: false, skipped: true, error: "This account is not eligible for entry alerts." };
    }
    if (typeof user.email !== "string" || !user.email.trim()) {
      return { success: false, skipped: true, error: "A valid recipient email address is required." };
    }
    const setup = alert.setup || {};
    const displayName = user.displayName || user.email.split("@")[0] || "Trader";
    return sendAutomated({
      workflow: "entry_zone_entered",
      workflowKey: `entry-zone-entered:${user.uid}:${alert.scanId}`,
      userId: user.uid,
      to: user.email.trim(),
      mail: entryZoneAlertEmail({
        displayName,
        displaySymbol: alert.displaySymbol || alert.marketSymbol || "",
        timeframeLabel: alert.timeframeLabel || alert.resolution || "",
        direction: setup.direction,
        orderType: setup.orderType,
        entryLow: setup.entryLow,
        entryHigh: setup.entryHigh,
        triggerPrice: evaluation?.triggerPrice,
        stopLoss: setup.stopLoss,
        takeProfit1: setup.takeProfit1,
        takeProfit2: setup.takeProfit2,
        riskReward: alert.riskReward || null,
        triggeredAt: evaluation?.triggeredAt || new Date().toISOString(),
      }),
    });
  }

  async function sendSixHourReminder(user, settings) {
    if (!settings.sendFollowup6h) return { skipped: "disabled" };
    if (!isReminderEligible(user)) return { skipped: "ineligible" };
    if (hasActiveSubscription(user)) return { skipped: "active" };
    try {
      const authUser = await auth.getUser(user.uid);
      if (authUser.disabled) return { skipped: "disabled_account" };
    } catch (authError) {
      if (authError.code !== "auth/user-not-found") {
        console.error("Could not verify reminder recipient account:", authError.code, authError.message);
      }
      return { skipped: "auth_unavailable" };
    }

    const displayName = user.displayName || user.email.split("@")[0] || "Trader";
    return sendAutomated({
      workflow: "subscription_reminder_6h",
      workflowKey: `subscription-reminder-6h:${user.uid}`,
      userId: user.uid,
      to: user.email,
      mail: subscriptionReminderEmail({ displayName }),
    });
  }

  async function markReminderProcessed(user, status) {
    try {
      await db.collection("users").doc(user.uid).set({
        followupReminderAt: new Date().toISOString(),
        followupReminderStatus: status,
      }, { merge: true });
    } catch (error) {
      console.error("Could not record reminder status:", error.code, error.message);
    }
  }

  async function readReminderWatermark() {
    try {
      const snapshot = await db.collection("emailNotificationStates").doc("reminder-scan").get();
      if (!snapshot?.exists) return null;
      const watermark = Date.parse(snapshot.data()?.lastCutoff);
      return Number.isFinite(watermark) ? watermark : null;
    } catch (error) {
      console.error("Could not read reminder watermark:", error.code, error.message);
      return null;
    }
  }

  async function writeReminderWatermark(lastCreatedAt) {
    try {
      const stateRef = db.collection("emailNotificationStates").doc("reminder-scan");
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(stateRef);
        const current = snapshot?.exists ? Date.parse(snapshot.data()?.lastCutoff) : NaN;
        const next = Date.parse(lastCreatedAt);
        if (!Number.isFinite(next)) return;
        if (Number.isFinite(current) && current >= next) return;
        transaction.set(stateRef, {
          lastCutoff: lastCreatedAt,
          updatedAt: new Date().toISOString(),
        }, { merge: true });
      });
    } catch (error) {
      console.error("Could not save reminder watermark:", error.code, error.message);
    }
  }

  async function runReminderCheck(now = Date.now()) {
    const settings = await getEmailSettings(db);
    if (!settings.sendFollowup6h) return;

    const cutoffMs = now - REMINDER_AFTER_MS;
    const cutoff = new Date(cutoffMs).toISOString();
    const earliest = cutoffMs - REMINDER_LOOKBACK_MS;
    const watermark = await readReminderWatermark();
    const lowerMs = Math.min(Math.max(watermark ?? earliest, earliest), cutoffMs);
    const lowerIso = new Date(lowerMs).toISOString();

    let query = db.collection("users")
      .where("createdAt", ">", lowerIso)
      .where("createdAt", "<=", cutoff)
      .orderBy("createdAt")
      .limit(USER_PAGE_SIZE);
    let snapshot;
    let processed = 0;
    let lastProcessedAt = "";

    do {
      snapshot = await query.get();
      const recentProfiles = snapshot.docs
        .map((document) => ({ uid: document.id, ...document.data() }))
        .filter((user) => {
          const createdAt = getTimestamp(user.createdAt);
          return createdAt !== null && createdAt <= cutoffMs;
        });
      const eligibleProfiles = recentProfiles.filter((user) =>
        isReminderEligible(user, now) && !hasActiveSubscription(user)
      );

      for (let index = 0; index < eligibleProfiles.length; index += AUTH_CHECK_CONCURRENCY) {
        const batch = eligibleProfiles.slice(index, index + AUTH_CHECK_CONCURRENCY);
        await Promise.all(batch.map(async (user) => {
          const delivery = await sendSixHourReminder(user, settings);
          if (delivery?.success || delivery?.alreadySent) {
            await markReminderProcessed(user, "sent");
          } else if (delivery?.exhausted) {
            await markReminderProcessed(user, "failed");
          }
        }));
      }

      const lastDocument = snapshot.docs[snapshot.docs.length - 1];
      const lastCreatedMs = getTimestamp(lastDocument?.data()?.createdAt);
      if (lastCreatedMs !== null && lastCreatedMs > lowerMs) {
        lastProcessedAt = new Date(lastCreatedMs).toISOString();
      }

      processed += snapshot.size;
      if (snapshot.size < USER_PAGE_SIZE) break;
      if (processed >= REMINDER_MAX_USERS_PER_RUN) break;
      query = db.collection("users")
        .where("createdAt", ">", lowerIso)
        .where("createdAt", "<=", cutoff)
        .orderBy("createdAt")
        .startAfter(lastDocument)
        .limit(USER_PAGE_SIZE);
    } while (!snapshot.empty);

    if (lastProcessedAt) await writeReminderWatermark(lastProcessedAt);
  }

  function startReminderJob() {
    let running = false;
    const runSafely = async () => {
      if (running) return;
      running = true;
      try {
        await runReminderCheck();
      } catch (error) {
        console.error("Six-hour subscription reminder check failed:", error.code, error.message);
      } finally {
        running = false;
      }
    };

    const timer = setInterval(() => { void runSafely(); }, REMINDER_SCAN_INTERVAL_MS);
    timer.unref?.();
    void runSafely();
    return () => clearInterval(timer);
  }

  return {
    notifyNewRegistration,
    notifyAccessRequested,
    notifyPaymentSubmitted,
    notifySubscriptionActivated,
    notifyEntryZoneEntered,
    runReminderCheck,
    startReminderJob,
  };
}
