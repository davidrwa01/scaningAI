const DEFAULT_SCAN_INTERVAL_MS = 60_000;
const MIN_SCAN_INTERVAL_MS = 15_000;
const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_PAGE_SIZE = 25;
const DEFAULT_MAX_ALERTS_PER_RUN = 100;

function roundPrice(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Number(numeric.toPrecision(8)) : null;
}

function formatPrice(value) {
  const rounded = roundPrice(value);
  return rounded === null ? "-" : String(rounded);
}

function formatEntryZone(entryLow, entryHigh) {
  return entryHigh > entryLow
    ? `${formatPrice(entryLow)} - ${formatPrice(entryHigh)}`
    : formatPrice(entryLow);
}

function normalizeCandles(candles) {
  const normalized = [];
  const seenTimes = new Set();
  for (const candle of Array.isArray(candles) ? candles : []) {
    const time = Math.floor(Number(candle?.time));
    const open = Number(candle?.open);
    const high = Number(candle?.high);
    const low = Number(candle?.low);
    const close = Number(candle?.close);
    if (![time, open, high, low, close].every(Number.isFinite)) continue;
    if ([time, open, high, low, close].some((value) => value <= 0)) continue;
    if (seenTimes.has(time)) continue;
    seenTimes.add(time);
    normalized.push({
      time,
      open,
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
    });
  }
  return normalized.sort((left, right) => left.time - right.time);
}

function calculateRiskReward(setup, riskReward = null) {
  const ratioTp1 = Number(riskReward?.ratioTp1);
  const ratioTp2 = Number(riskReward?.ratioTp2);
  if (Number.isFinite(ratioTp1) && ratioTp1 > 0 && Number.isFinite(ratioTp2) && ratioTp2 > 0) {
    return { ratioTp1, ratioTp2 };
  }
  const entry = (Number(setup.entryLow) + Number(setup.entryHigh)) / 2;
  const risk = Math.abs(entry - Number(setup.stopLoss));
  if (!(risk > 0) || !Number.isFinite(risk)) return null;
  const rewardTp1 = Math.abs(Number(setup.takeProfit1) - entry);
  const rewardTp2 = Math.abs(Number(setup.takeProfit2) - entry);
  return {
    ratioTp1: Number((rewardTp1 / risk).toFixed(2)),
    ratioTp2: Number((rewardTp2 / risk).toFixed(2)),
  };
}

function getAccountIneligibleReason(user) {
  if (!user) return "Account is no longer available.";
  const status = String(user.status || "").toLowerCase();
  if (
    user.deletionPending ||
    user.deleted ||
    user.suspended ||
    user.isSuspended ||
    user.disabled ||
    user.isDisabled ||
    ["deleted", "suspended", "disabled", "unverified"].includes(status)
  ) {
    return "This account is not eligible for entry alerts.";
  }
  if (typeof user.email !== "string" || !user.email.trim()) {
    return "A valid recipient email address is required.";
  }
  return "";
}

export function buildEntryAlertRecord({
  userId,
  userEmail,
  displayName = "",
  scanId,
  scan,
  setup,
  now = new Date(),
}) {
  if (!userId || !scanId || !scan || !setup) return null;
  const createdAt = typeof scan.createdAt === "string" && Number.isFinite(Date.parse(scan.createdAt))
    ? scan.createdAt
    : now.toISOString();
  const timeframeLabel = scan.timeframe || scan.resolution || "";
  const entryZone = formatEntryZone(setup.entryLow, setup.entryHigh);
  return {
    userId,
    userEmail: typeof userEmail === "string" ? userEmail.trim() : "",
    displayName: displayName || "",
    scanId,
    mode: "live",
    marketSymbol: scan.marketSymbol || scan.symbol || "",
    displaySymbol: scan.displaySymbol || scan.symbol || "",
    resolution: scan.resolution || "",
    timeframeLabel,
    setup: {
      orderType: setup.orderType,
      direction: setup.direction,
      entryLow: setup.entryLow,
      entryHigh: setup.entryHigh,
      stopLoss: setup.stopLoss,
      takeProfit1: setup.takeProfit1,
      takeProfit2: setup.takeProfit2,
      invalidationLevel: setup.invalidationLevel,
    },
    riskReward: calculateRiskReward(setup, scan.smc?.riskReward),
    status: "pending",
    reason: `Watching for price to enter the ${setup.orderType} entry zone ${entryZone}.`,
    createdAt,
    updatedAt: createdAt,
    lastCheckedAt: null,
    lastPrice: null,
    triggeredAt: null,
    triggerPrice: null,
    triggerCandleTime: null,
    emailStatus: "pending",
    emailSentAt: null,
    error: "",
  };
}

export function buildScanEntryAlert({
  alertId = "",
  setup = null,
  status = "watching",
  reason = "",
  lastPrice = null,
  now = new Date().toISOString(),
  triggeredAt = null,
  triggerPrice = null,
  triggerCandleTime = null,
  emailStatus = status === "watching" ? "pending" : "not_sent",
  emailSentAt = null,
  error = "",
} = {}) {
  return {
    alertId,
    direction: setup?.direction || null,
    orderType: setup?.orderType || null,
    entryLow: setup?.entryLow ?? null,
    entryHigh: setup?.entryHigh ?? null,
    stopLoss: setup?.stopLoss ?? null,
    takeProfit1: setup?.takeProfit1 ?? null,
    takeProfit2: setup?.takeProfit2 ?? null,
    status,
    reason,
    lastPrice,
    triggeredAt,
    triggerPrice,
    triggerCandleTime,
    emailStatus,
    emailSentAt,
    checkedAt: now,
    error,
  };
}

function buildScanAlertFromRecord(alert, nowIso) {
  return buildScanEntryAlert({
    alertId: alert.id || "",
    setup: alert.setup,
    status: alert.status,
    reason: alert.reason || "",
    lastPrice: alert.lastPrice ?? null,
    now: nowIso,
    triggeredAt: alert.triggeredAt || null,
    triggerPrice: alert.triggerPrice ?? null,
    triggerCandleTime: alert.triggerCandleTime ?? null,
    emailStatus: alert.emailStatus || "not_sent",
    emailSentAt: alert.emailSentAt || null,
    error: alert.error || "",
  });
}

export function evaluateEntryZoneAlert({
  setup,
  candles,
  createdAt,
  barSeconds,
  nowMs = Date.now(),
}) {
  if (!setup || !["BULLISH", "BEARISH"].includes(setup.direction)) {
    const invalidSetup = new Error("A valid limit setup is required to evaluate entry alerts.");
    invalidSetup.status = 400;
    throw invalidSetup;
  }
  const required = [
    setup.entryLow,
    setup.entryHigh,
    setup.stopLoss,
    setup.takeProfit1,
    setup.takeProfit2,
    setup.invalidationLevel,
  ].map(Number);
  if (required.some((value) => !Number.isFinite(value) || value <= 0) || required[1] < required[0]) {
    const invalidLevels = new Error("The entry alert setup levels are incomplete.");
    invalidLevels.status = 400;
    throw invalidLevels;
  }
  const createdMs = Date.parse(createdAt);
  if (!Number.isFinite(createdMs)) {
    const invalidDate = new Error("The scan timestamp is invalid.");
    invalidDate.status = 400;
    throw invalidDate;
  }
  const secondsPerBar = Number(barSeconds);
  if (!Number.isFinite(secondsPerBar) || secondsPerBar <= 0) {
    const invalidBar = new Error("A valid scan timeframe is required.");
    invalidBar.status = 400;
    throw invalidBar;
  }

  const direction = setup.direction;
  const isBullish = direction === "BULLISH";
  const [entryLow, entryHigh, , , , invalidationLevel] = required;
  const orderType = setup.orderType || (isBullish ? "BUY_LIMIT" : "SELL_LIMIT");
  const createdSec = Math.floor(createdMs / 1000);
  const nowSec = Math.floor(nowMs / 1000);
  const normalized = normalizeCandles(candles);
  const latestCandle = normalized[normalized.length - 1] || null;
  const lastPrice = latestCandle ? roundPrice(latestCandle.close) : null;
  const entryZone = formatEntryZone(entryLow, entryHigh);
  const closesBeyondInvalidation = (candle) =>
    isBullish ? candle.close < invalidationLevel : candle.close > invalidationLevel;
  const triggerPriceFor = (candle) => {
    const rounded = roundPrice(candle.close);
    if (rounded >= entryLow && rounded <= entryHigh) return rounded;
    return rounded > entryHigh ? roundPrice(entryHigh) : roundPrice(entryLow);
  };
  const entered = (candle, isClosed) => ({
    status: "entered",
    reason: `Price entered the ${orderType} entry zone ${entryZone} at ${formatPrice(triggerPriceFor(candle))}.`,
    triggeredAt: isClosed
      ? new Date((candle.time + secondsPerBar) * 1000).toISOString()
      : new Date(nowMs).toISOString(),
    triggerPrice: triggerPriceFor(candle),
    triggerCandleTime: candle.time,
    lastPrice,
  });

  for (const candle of normalized) {
    if (candle.time + secondsPerBar <= createdSec) continue;
    const startedAfterScan = candle.time >= createdSec;
    const isClosed = candle.time + secondsPerBar <= nowSec;

    if (!startedAfterScan) {
      const closeInZone = candle.close >= entryLow && candle.close <= entryHigh;
      if (closeInZone) return entered(candle, isClosed);
      if (isClosed && closesBeyondInvalidation(candle)) {
        return {
          status: "invalidated",
          reason: `Candle closed at ${formatPrice(candle.close)} beyond the invalidation level ${formatPrice(invalidationLevel)} before the ${orderType} filled.`,
          triggeredAt: null,
          triggerPrice: null,
          triggerCandleTime: null,
          lastPrice,
        };
      }
      continue;
    }

    const overlapsZone = candle.low <= entryHigh && candle.high >= entryLow;
    if (overlapsZone) return entered(candle, isClosed);
    if (isClosed && closesBeyondInvalidation(candle)) {
      return {
        status: "invalidated",
        reason: `Candle closed at ${formatPrice(candle.close)} beyond the invalidation level ${formatPrice(invalidationLevel)} before the ${orderType} filled.`,
        triggeredAt: null,
        triggerPrice: null,
        triggerCandleTime: null,
        lastPrice,
      };
    }
  }

  return {
    status: "watching",
    reason: normalized.length
      ? `Watching for price to enter the ${orderType} entry zone ${entryZone}; invalidation is a candle close ${isBullish ? "below" : "above"} ${formatPrice(invalidationLevel)}.`
      : "Waiting for fresh price data after the scan.",
    triggeredAt: null,
    triggerPrice: null,
    triggerCandleTime: null,
    lastPrice,
  };
}

export function createEntryAlertMonitor({
  db,
  notifyEntryZoneEntered,
  fetchCandles,
  getRange = () => null,
  normalizeSymbol = (symbol) => String(symbol || "").trim().toUpperCase(),
  marketSymbolPattern = /^[A-Z]+:[A-Z]{3}_[A-Z]{3}$/,
  marketResolutionSeconds = {},
  onAlertResolved = null,
  now = () => Date.now(),
  intervalMs = Number(process.env.ENTRY_ALERT_SCAN_INTERVAL_MS) || DEFAULT_SCAN_INTERVAL_MS,
  maxAgeMs = Number(process.env.ENTRY_ALERT_MAX_AGE_MS) || DEFAULT_MAX_AGE_MS,
  pageSize = DEFAULT_PAGE_SIZE,
  maxAlertsPerRun = DEFAULT_MAX_ALERTS_PER_RUN,
  logger = console,
} = {}) {
  const alertCollection = () => db.collection("entryAlerts");
  const scanDocument = (alert) =>
    db.collection("users").doc(alert.userId).collection("scans").doc(alert.scanId);

  async function updateQueueRecord(alert, patch, nowIso) {
    const update = { ...patch, updatedAt: nowIso };
    await alertCollection().doc(alert.id).update(update);
    return { ...alert, ...update };
  }

  async function resolveAlert(alert, patch, nowIso) {
    const updated = await updateQueueRecord(alert, patch, nowIso);
    try {
      await scanDocument(alert).update({ entryAlert: buildScanAlertFromRecord(updated, nowIso) });
    } catch (scanError) {
      logger.error?.("Entry alert scan update failed:", scanError?.code, scanError?.message);
    }
    try {
      onAlertResolved?.(alert.userId);
    } catch (cacheError) {
      logger.error?.("Entry alert cache invalidation failed:", cacheError?.message);
    }
    return updated;
  }

  async function loadPendingAlerts() {
    const alerts = [];
    let lastDoc = null;
    while (alerts.length < maxAlertsPerRun) {
      const remaining = maxAlertsPerRun - alerts.length;
      let query = alertCollection()
        .where("status", "==", "pending")
        .limit(Math.min(pageSize, remaining));
      if (lastDoc && typeof query.startAfter === "function") query = query.startAfter(lastDoc);
      const snapshot = await query.get();
      const docs = Array.isArray(snapshot?.docs) ? snapshot.docs : [];
      if (!docs.length) break;
      for (const document of docs) alerts.push({ id: document.id, ...document.data() });
      lastDoc = docs[docs.length - 1];
      if (docs.length < pageSize || typeof query.startAfter !== "function") break;
    }
    return alerts.slice(0, maxAlertsPerRun);
  }

  async function runCheck() {
    const stats = { checked: 0, entered: 0, invalidated: 0, expired: 0, cancelled: 0, errors: 0 };
    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString();
    const nowSec = Math.floor(nowMs / 1000);
    const pendingAlerts = await loadPendingAlerts();
    const groups = new Map();

    for (const alert of pendingAlerts) {
      const createdMs = Date.parse(alert.createdAt);
      if (!Number.isFinite(createdMs) || nowMs - createdMs > maxAgeMs) {
        stats.expired += 1;
        try {
          await resolveAlert(alert, {
            status: "expired",
            reason: "Entry alert expired before price reached the entry zone.",
            emailStatus: "not_sent",
            error: "",
          }, nowIso);
        } catch (expireError) {
          stats.errors += 1;
          logger.error?.("Entry alert expiry update failed:", expireError?.code, expireError?.message);
        }
        continue;
      }

      const resolution = alert.resolution;
      const barSeconds = Number(marketResolutionSeconds[resolution]);
      const symbol = normalizeSymbol(alert.marketSymbol || alert.symbol);
      if (!alert.setup || !barSeconds || !marketSymbolPattern.test(symbol)) {
        stats.cancelled += 1;
        try {
          await resolveAlert(alert, {
            status: "cancelled",
            reason: "The market setup for this alert is not supported for live monitoring.",
            emailStatus: "not_sent",
            error: "",
          }, nowIso);
        } catch (cancelError) {
          stats.errors += 1;
          logger.error?.("Entry alert cancellation update failed:", cancelError?.code, cancelError?.message);
        }
        continue;
      }

      const key = `${symbol}:${resolution}`;
      if (!groups.has(key)) {
        groups.set(key, { symbol, resolution, barSeconds, alerts: [] });
      }
      groups.get(key).alerts.push({ ...alert, _createdMs: createdMs });
    }

    for (const group of groups.values()) {
      const oldestCreatedMs = Math.min(...group.alerts.map((alert) => alert._createdMs));
      const oldestCreatedSec = Math.floor(oldestCreatedMs / 1000);
      const ageSeconds = Math.max(0, nowSec - oldestCreatedSec);
      const range = getRange(group.resolution, ageSeconds);
      let marketData;
      try {
        marketData = await fetchCandles(
          group.symbol,
          group.resolution,
          oldestCreatedSec,
          nowSec + group.barSeconds,
          { limit: 0, range }
        );
      } catch (fetchError) {
        const message = String(fetchError?.message || "Market data is unavailable.").slice(0, 500);
        for (const alert of group.alerts) {
          stats.errors += 1;
          try {
            await alertCollection().doc(alert.id).update({
              lastCheckedAt: nowIso,
              error: message,
              updatedAt: nowIso,
            });
          } catch (updateError) {
            logger.error?.("Entry alert fetch error update failed:", updateError?.code, updateError?.message);
          }
        }
        logger.warn?.(`Entry alert market data unavailable for ${group.symbol} ${group.resolution}: ${message}`);
        continue;
      }

      const candles = Array.isArray(marketData?.candles) ? marketData.candles : [];
      for (const alert of group.alerts) {
        stats.checked += 1;
        try {
          const evaluation = evaluateEntryZoneAlert({
            setup: alert.setup,
            candles,
            createdAt: alert.createdAt,
            barSeconds: group.barSeconds,
            nowMs,
          });

          if (evaluation.status === "watching") {
            await alertCollection().doc(alert.id).update({
              lastCheckedAt: nowIso,
              lastPrice: evaluation.lastPrice,
              reason: evaluation.reason,
              error: "",
              updatedAt: nowIso,
            });
            continue;
          }

          if (evaluation.status === "invalidated") {
            stats.invalidated += 1;
            await resolveAlert(alert, {
              status: "invalidated",
              reason: evaluation.reason,
              lastPrice: evaluation.lastPrice,
              triggeredAt: null,
              triggerPrice: null,
              triggerCandleTime: null,
              lastCheckedAt: nowIso,
              emailStatus: "not_sent",
              emailSentAt: null,
              error: "",
            }, nowIso);
            continue;
          }

          const userSnapshot = await db.collection("users").doc(alert.userId).get();
          const user = userSnapshot?.exists
            ? { uid: alert.userId, ...userSnapshot.data() }
            : null;
          const ineligibleReason = getAccountIneligibleReason(user);
          if (ineligibleReason) {
            stats.cancelled += 1;
            await resolveAlert(alert, {
              status: "cancelled",
              reason: "The alert was cancelled because the account is not eligible for email alerts.",
              lastPrice: evaluation.lastPrice,
              lastCheckedAt: nowIso,
              emailStatus: "not_sent",
              emailSentAt: null,
              error: ineligibleReason,
            }, nowIso);
            continue;
          }

          const delivery = await notifyEntryZoneEntered({ alert, user, evaluation });
          if (delivery?.success || delivery?.alreadySent) {
            stats.entered += 1;
            await resolveAlert(alert, {
              status: "entered",
              reason: evaluation.reason,
              lastPrice: evaluation.lastPrice,
              triggeredAt: evaluation.triggeredAt,
              triggerPrice: evaluation.triggerPrice,
              triggerCandleTime: evaluation.triggerCandleTime,
              lastCheckedAt: nowIso,
              emailStatus: "sent",
              emailSentAt: delivery.sentAt || nowIso,
              error: "",
            }, nowIso);
            continue;
          }

          if (delivery?.skipped) {
            stats.cancelled += 1;
            await resolveAlert(alert, {
              status: "cancelled",
              reason: "The alert was cancelled because the account is not eligible for email alerts.",
              lastPrice: evaluation.lastPrice,
              lastCheckedAt: nowIso,
              emailStatus: "not_sent",
              emailSentAt: null,
              error: delivery.error || ineligibleReason,
            }, nowIso);
            continue;
          }

          if (delivery?.exhausted) {
            stats.entered += 1;
            await resolveAlert(alert, {
              status: "entered",
              reason: evaluation.reason,
              lastPrice: evaluation.lastPrice,
              triggeredAt: evaluation.triggeredAt,
              triggerPrice: evaluation.triggerPrice,
              triggerCandleTime: evaluation.triggerCandleTime,
              lastCheckedAt: nowIso,
              emailStatus: "failed",
              emailSentAt: null,
              error: String(delivery.error || "Email delivery failed.").slice(0, 500),
            }, nowIso);
            continue;
          }

          stats.errors += 1;
          await alertCollection().doc(alert.id).update({
            lastCheckedAt: nowIso,
            lastPrice: evaluation.lastPrice,
            error: String(delivery?.error || "Email delivery failed.").slice(0, 500),
            updatedAt: nowIso,
          });
        } catch (evaluationError) {
          stats.errors += 1;
          logger.error?.("Entry alert evaluation failed:", evaluationError?.code, evaluationError?.message);
          try {
            await alertCollection().doc(alert.id).update({
              lastCheckedAt: nowIso,
              error: String(evaluationError?.message || "Entry alert check failed.").slice(0, 500),
              updatedAt: nowIso,
            });
          } catch (updateError) {
            logger.error?.("Entry alert error update failed:", updateError?.code, updateError?.message);
          }
        }
      }
    }

    return stats;
  }

  function start() {
    let running = false;
    const runSafely = async () => {
      if (running) return;
      running = true;
      try {
        await runCheck();
      } catch (error) {
        logger.error?.("Entry alert job failed:", error?.code, error?.message);
      } finally {
        running = false;
      }
    };
    const effectiveInterval = Math.max(MIN_SCAN_INTERVAL_MS, Number(intervalMs) || DEFAULT_SCAN_INTERVAL_MS);
    const timer = setInterval(() => { void runSafely(); }, effectiveInterval);
    timer.unref?.();
    void runSafely();
    return () => clearInterval(timer);
  }

  return { runCheck, start };
}
