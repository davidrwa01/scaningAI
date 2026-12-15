import assert from "node:assert/strict";
import test from "node:test";
import { createEmailNotifications } from "./emailNotifications.js";
import { entryZoneAlertEmail } from "./emailService.js";
import {
  buildEntryAlertRecord,
  buildScanEntryAlert,
  createEntryAlertMonitor,
  evaluateEntryZoneAlert,
} from "./entryAlerts.js";

const BAR_SECONDS = 900;
const BASE_TIME = 1_700_000_000;
const SCAN_CREATED_SEC = BASE_TIME + BAR_SECONDS;
const CREATED_AT = new Date(SCAN_CREATED_SEC * 1000).toISOString();
const NOW_MS = (SCAN_CREATED_SEC + BAR_SECONDS * 3) * 1000;

const bullishSetup = {
  direction: "BULLISH",
  orderType: "BUY_LIMIT",
  entryLow: 100,
  entryHigh: 101,
  stopLoss: 98,
  takeProfit1: 104,
  takeProfit2: 106,
  invalidationLevel: 99.2,
};

const bearishSetup = {
  direction: "BEARISH",
  orderType: "SELL_LIMIT",
  entryLow: 100,
  entryHigh: 101,
  stopLoss: 103,
  takeProfit1: 96,
  takeProfit2: 94,
  invalidationLevel: 101.5,
};

function candle(time, open, high, low, close) {
  return { time, open, high, low, close, volume: 100 };
}

function createFakeDb() {
  const docs = new Map();
  let nextId = 0;
  let transactionTail = Promise.resolve();

  function makeCollection(collectionPath) {
    const makeQuery = (state) => ({
      where(field, op, value) {
        return makeQuery({ ...state, filters: [...state.filters, [field, op, value]] });
      },
      limit(count) {
        return makeQuery({ ...state, limitCount: count });
      },
      startAfter(document) {
        return makeQuery({ ...state, afterId: document?.id || null });
      },
      async get() {
        let entries = [...docs.entries()]
          .filter(([path]) => {
            if (!path.startsWith(`${collectionPath}/`)) return false;
            const remainder = path.slice(collectionPath.length + 1);
            return remainder.length > 0 && !remainder.includes("/");
          })
          .map(([path, value]) => ({ id: path.slice(collectionPath.length + 1), data: value }));
        for (const [field, op, value] of state.filters) {
          if (op === "==") entries = entries.filter((entry) => entry.data[field] === value);
        }
        if (state.afterId) {
          const index = entries.findIndex((entry) => entry.id === state.afterId);
          entries = index === -1 ? [] : entries.slice(index + 1);
        }
        if (state.limitCount !== null) entries = entries.slice(0, state.limitCount);
        return {
          docs: entries.map((entry) => ({
            id: entry.id,
            data: () => ({ ...entry.data }),
          })),
        };
      },
    });

    return {
      doc(id = `auto-${++nextId}`) {
        const path = `${collectionPath}/${id}`;
        return {
          id,
          path,
          collection: (subcollection) => makeCollection(`${path}/${subcollection}`),
          async get() {
            const value = docs.get(path);
            return {
              exists: value !== undefined,
              id,
              data: () => (value === undefined ? undefined : { ...value }),
            };
          },
          async set(value, options = {}) {
            docs.set(path, options.merge ? { ...(docs.get(path) || {}), ...value } : { ...value });
          },
          async create(value) {
            if (docs.has(path)) throw new Error("Document already exists.");
            docs.set(path, { ...value });
          },
          async update(value) {
            if (!docs.has(path)) throw new Error("Document does not exist.");
            docs.set(path, { ...docs.get(path), ...value });
          },
        };
      },
      where(field, op, value) {
        return makeQuery({ filters: [[field, op, value]], limitCount: null, afterId: null });
      },
      limit(count) {
        return makeQuery({ filters: [], limitCount: count, afterId: null });
      },
      async get() {
        return makeQuery({ filters: [], limitCount: null, afterId: null }).get();
      },
    };
  }

  return {
    collection: makeCollection,
    docs,
    seedDoc(path, value) {
      docs.set(path, { ...value });
    },
    getDoc(path) {
      const value = docs.get(path);
      return value === undefined ? undefined : { ...value };
    },
    async runTransaction(callback) {
      const previous = transactionTail;
      let release;
      transactionTail = new Promise((resolve) => { release = resolve; });
      await previous;
      const writes = [];
      try {
        const result = await callback({
          get: (reference) => reference.get(),
          set: (reference, value, options) => writes.push(() => reference.set(value, options)),
        });
        for (const write of writes) await write();
        return result;
      } finally {
        release();
      }
    },
  };
}

function seedAlert(db, {
  id = "alert-1",
  scanId = "scan-1",
  userId = "user-1",
  setup = bullishSetup,
  scanOverrides = {},
  alertOverrides = {},
} = {}) {
  const scan = {
    symbol: "EUR/USD",
    displaySymbol: "EUR/USD",
    marketSymbol: "OANDA:EUR_USD",
    resolution: "15",
    timeframe: "15m",
    createdAt: CREATED_AT,
    smc: { riskReward: { ratioTp1: 1.4, ratioTp2: 2.2 } },
    ...scanOverrides,
  };
  const alert = {
    ...buildEntryAlertRecord({
      userId,
      userEmail: "trader@example.com",
      displayName: "Trader",
      scanId,
      scan,
      setup,
      now: new Date(CREATED_AT),
    }),
    ...alertOverrides,
  };
  db.seedDoc(`users/${userId}/scans/${scanId}`, {
    ...scan,
    mode: "live",
    smc: { ...scan.smc, ...setup },
    entryAlert: buildScanEntryAlert({ alertId: id, setup, status: "watching", now: CREATED_AT }),
  });
  db.seedDoc(`entryAlerts/${id}`, alert);
  return alert;
}

function seedUser(db, userId = "user-1", overrides = {}) {
  const user = {
    uid: userId,
    email: "trader@example.com",
    displayName: "Trader",
    role: "user",
    status: "active",
    ...overrides,
  };
  db.seedDoc(`users/${userId}`, user);
  return user;
}

function makeMonitor(db, {
  notifyEntryZoneEntered = async () => ({ success: true, sentAt: new Date(NOW_MS).toISOString() }),
  fetchCandles = async () => ({ candles: [] }),
  now = () => NOW_MS,
  maxAgeMs,
  resolved = [],
} = {}) {
  const calls = { fetch: [], notify: [], resolved };
  const monitor = createEntryAlertMonitor({
    db,
    notifyEntryZoneEntered: async (payload) => {
      calls.notify.push(payload);
      return notifyEntryZoneEntered(payload);
    },
    fetchCandles: async (...args) => {
      calls.fetch.push(args);
      return fetchCandles(...args);
    },
    getRange: () => "1d",
    normalizeSymbol: (symbol) => String(symbol || "").toUpperCase(),
    marketSymbolPattern: /^OANDA:[A-Z]{3}_[A-Z]{3}$/,
    marketResolutionSeconds: { 15: BAR_SECONDS },
    onAlertResolved: (userId) => resolved.push(userId),
    now,
    intervalMs: 60_000,
    maxAgeMs,
    logger: { error() {}, warn() {} },
  });
  return { monitor, calls };
}

test("evaluateEntryZoneAlert triggers when a post-scan candle trades into a bullish or bearish entry zone", () => {
  const bullishEntry = candle(SCAN_CREATED_SEC, 102, 102.4, 100.6, 101.2);
  const bullish = evaluateEntryZoneAlert({
    setup: bullishSetup,
    candles: [bullishEntry],
    createdAt: CREATED_AT,
    barSeconds: BAR_SECONDS,
    nowMs: NOW_MS,
  });
  assert.equal(bullish.status, "entered");
  assert.equal(bullish.triggerPrice, 101);
  assert.equal(bullish.lastPrice, 101.2);
  assert.equal(bullish.triggerCandleTime, SCAN_CREATED_SEC);
  assert.equal(bullish.triggeredAt, new Date((SCAN_CREATED_SEC + BAR_SECONDS) * 1000).toISOString());

  const bearishEntry = candle(SCAN_CREATED_SEC, 99, 100.8, 99.5, 100.4);
  const bearish = evaluateEntryZoneAlert({
    setup: bearishSetup,
    candles: [bearishEntry],
    createdAt: CREATED_AT,
    barSeconds: BAR_SECONDS,
    nowMs: NOW_MS,
  });
  assert.equal(bearish.status, "entered");
  assert.equal(bearish.triggerPrice, 100.4);
  assert.match(bearish.reason, /SELL_LIMIT/);
});

test("evaluateEntryZoneAlert handles the scan candle conservatively and invalidates only on a closed candle", () => {
  const midCandleCreatedSec = BASE_TIME + Math.floor(BAR_SECONDS / 2);
  const midCandleCreatedAt = new Date(midCandleCreatedSec * 1000).toISOString();
  const straddlingCandle = candle(BASE_TIME, 103, 104, 100.5, 103.5);
  const straddling = evaluateEntryZoneAlert({
    setup: bullishSetup,
    candles: [straddlingCandle],
    createdAt: midCandleCreatedAt,
    barSeconds: BAR_SECONDS,
    nowMs: NOW_MS,
  });
  assert.equal(straddling.status, "watching");
  assert.equal(straddling.lastPrice, 103.5);

  const straddlingInsideZone = evaluateEntryZoneAlert({
    setup: bullishSetup,
    candles: [candle(BASE_TIME, 103, 104, 100.5, 100.8)],
    createdAt: midCandleCreatedAt,
    barSeconds: BAR_SECONDS,
    nowMs: NOW_MS,
  });
  assert.equal(straddlingInsideZone.status, "entered");
  assert.equal(straddlingInsideZone.triggerPrice, 100.8);

  const openInvalidation = evaluateEntryZoneAlert({
    setup: bullishSetup,
    candles: [candle(SCAN_CREATED_SEC, 99.1, 99.3, 98.5, 98.8)],
    createdAt: CREATED_AT,
    barSeconds: BAR_SECONDS,
    nowMs: SCAN_CREATED_SEC * 1000 + 60_000,
  });
  assert.equal(openInvalidation.status, "watching");

  const invalidated = evaluateEntryZoneAlert({
    setup: bullishSetup,
    candles: [candle(SCAN_CREATED_SEC, 99.1, 99.3, 98.5, 98.8)],
    createdAt: CREATED_AT,
    barSeconds: BAR_SECONDS,
    nowMs: NOW_MS,
  });
  assert.equal(invalidated.status, "invalidated");
  assert.equal(invalidated.triggerPrice, null);
  assert.match(invalidated.reason, /invalidation level 99\.2/);
});

test("evaluateEntryZoneAlert detects an earlier missed entry and rejects invalid inputs", () => {
  const candles = [
    candle(SCAN_CREATED_SEC, 102, 102.5, 100.5, 101),
    candle(SCAN_CREATED_SEC + BAR_SECONDS, 101, 101.4, 100.2, 100.4),
    candle(SCAN_CREATED_SEC + BAR_SECONDS * 2, 100.4, 103, 100.2, 102.8),
  ];
  const evaluation = evaluateEntryZoneAlert({
    setup: bullishSetup,
    candles,
    createdAt: CREATED_AT,
    barSeconds: BAR_SECONDS,
    nowMs: NOW_MS,
  });
  assert.equal(evaluation.status, "entered");
  assert.equal(evaluation.triggerCandleTime, SCAN_CREATED_SEC);
  assert.equal(evaluation.lastPrice, 102.8);

  assert.throws(
    () => evaluateEntryZoneAlert({ setup: { direction: "BULLISH" }, candles, createdAt: CREATED_AT, barSeconds: BAR_SECONDS }),
    (error) => error.status === 400
  );
  assert.throws(
    () => evaluateEntryZoneAlert({ setup: bullishSetup, candles, createdAt: "not-a-date", barSeconds: BAR_SECONDS }),
    (error) => error.status === 400
  );
});

test("buildEntryAlertRecord and buildScanEntryAlert normalize setup, risk/reward, and summary fields", () => {
  const scan = {
    symbol: "EUR/USD",
    displaySymbol: "EUR/USD",
    marketSymbol: "OANDA:EUR_USD",
    resolution: "15",
    timeframe: "15m",
    createdAt: CREATED_AT,
  };
  const record = buildEntryAlertRecord({
    userId: "user-1",
    userEmail: " Trader@Example.com ",
    displayName: "Trader",
    scanId: "scan-1",
    scan,
    setup: bullishSetup,
    now: new Date(CREATED_AT),
  });
  assert.equal(record.userEmail, "Trader@Example.com");
  assert.equal(record.mode, "live");
  assert.equal(record.marketSymbol, "OANDA:EUR_USD");
  assert.equal(record.displaySymbol, "EUR/USD");
  assert.equal(record.resolution, "15");
  assert.equal(record.timeframeLabel, "15m");
  assert.equal(record.status, "pending");
  assert.equal(record.emailStatus, "pending");
  assert.deepEqual(record.setup, bullishSetup);
  assert.equal(record.riskReward.ratioTp1, 1.4);
  assert.equal(record.riskReward.ratioTp2, 2.2);
  assert.match(record.reason, /100 - 101/);

  const summary = buildScanEntryAlert({
    alertId: "alert-1",
    setup: bullishSetup,
    status: "watching",
    reason: "Watching for entry.",
    now: CREATED_AT,
  });
  assert.equal(summary.alertId, "alert-1");
  assert.equal(summary.direction, "BULLISH");
  assert.equal(summary.emailStatus, "pending");
  assert.equal(summary.checkedAt, CREATED_AT);
  assert.equal(buildEntryAlertRecord({ userId: "", scanId: "scan-1", scan, setup: bullishSetup }), null);
});

test("entry alert monitor groups pending alerts by market, notifies once, and updates queue, scan, and cache", async () => {
  const db = createFakeDb();
  seedUser(db);
  seedAlert(db, { id: "alert-1", scanId: "scan-1" });
  seedAlert(db, { id: "alert-2", scanId: "scan-2", alertOverrides: { status: "pending" } });
  const resolved = [];
  const { monitor, calls } = makeMonitor(db, {
    resolved,
    fetchCandles: async () => ({
      candles: [candle(SCAN_CREATED_SEC, 102, 102.4, 100.6, 101.2)],
    }),
  });

  const stats = await monitor.runCheck();
  assert.equal(stats.checked, 2);
  assert.equal(stats.entered, 2);
  assert.equal(stats.errors, 0);
  assert.equal(calls.fetch.length, 1);
  assert.equal(calls.fetch[0][0], "OANDA:EUR_USD");
  assert.equal(calls.fetch[0][1], "15");
  assert.equal(calls.fetch[0][2], SCAN_CREATED_SEC);
  assert.equal(calls.fetch[0][3], Math.floor(NOW_MS / 1000) + BAR_SECONDS);
  assert.equal(calls.fetch[0][4].range, "1d");
  assert.equal(calls.fetch[0][4].limit, 0);
  assert.equal(calls.notify.length, 2);
  assert.equal(calls.notify[0].evaluation.status, "entered");
  assert.equal(calls.notify[0].user.uid, "user-1");

  for (const [id, scanId] of [["alert-1", "scan-1"], ["alert-2", "scan-2"]]) {
    const queue = db.getDoc(`entryAlerts/${id}`);
    assert.equal(queue.status, "entered");
    assert.equal(queue.emailStatus, "sent");
    assert.equal(queue.triggerPrice, 101);
    assert.ok(queue.emailSentAt);
    assert.equal(queue.error, "");
    const scan = db.getDoc(`users/user-1/scans/${scanId}`);
    assert.equal(scan.entryAlert.alertId, id);
    assert.equal(scan.entryAlert.status, "entered");
    assert.equal(scan.entryAlert.emailStatus, "sent");
    assert.equal(scan.entryAlert.triggerPrice, 101);
  }
  assert.deepEqual(resolved, ["user-1", "user-1"]);

  const secondRun = await monitor.runCheck();
  assert.equal(secondRun.checked, 0);
  assert.equal(calls.fetch.length, 1);
});

test("entry alert monitor marks invalidated setups without sending email", async () => {
  const db = createFakeDb();
  seedUser(db);
  seedAlert(db);
  const { monitor, calls } = makeMonitor(db, {
    fetchCandles: async () => ({
      candles: [candle(SCAN_CREATED_SEC, 99.1, 99.3, 98.5, 98.8)],
    }),
  });

  const stats = await monitor.runCheck();
  assert.equal(stats.invalidated, 1);
  assert.equal(stats.entered, 0);
  assert.equal(calls.notify.length, 0);
  const queue = db.getDoc("entryAlerts/alert-1");
  assert.equal(queue.status, "invalidated");
  assert.equal(queue.emailStatus, "not_sent");
  assert.equal(queue.triggerPrice, null);
  const scan = db.getDoc("users/user-1/scans/scan-1");
  assert.equal(scan.entryAlert.status, "invalidated");
  assert.equal(scan.entryAlert.emailStatus, "not_sent");
});

test("entry alert monitor keeps pending alerts after transient fetch failures and retries on the next run", async () => {
  const db = createFakeDb();
  seedUser(db);
  seedAlert(db);
  let attempt = 0;
  const { monitor, calls } = makeMonitor(db, {
    fetchCandles: async () => {
      attempt += 1;
      if (attempt === 1) throw new Error("Market data is temporarily unavailable.");
      return { candles: [candle(SCAN_CREATED_SEC, 102, 102.4, 100.6, 101.2)] };
    },
  });

  const firstStats = await monitor.runCheck();
  assert.equal(firstStats.errors, 1);
  assert.equal(firstStats.entered, 0);
  assert.equal(calls.notify.length, 0);
  assert.equal(db.getDoc("entryAlerts/alert-1").status, "pending");
  assert.match(db.getDoc("entryAlerts/alert-1").error, /temporarily unavailable/);
  assert.equal(db.getDoc("users/user-1/scans/scan-1").entryAlert.status, "watching");

  const secondStats = await monitor.runCheck();
  assert.equal(secondStats.entered, 1);
  assert.equal(calls.notify.length, 1);
  assert.equal(db.getDoc("entryAlerts/alert-1").status, "entered");
  assert.equal(db.getDoc("entryAlerts/alert-1").error, "");
});

test("entry alert monitor cancels ineligible accounts, expires stale alerts, and records exhausted delivery", async () => {
  const db = createFakeDb();
  seedUser(db, "user-1", { deletionPending: true });
  seedAlert(db, { id: "alert-1", scanId: "scan-1" });

  seedUser(db, "user-2");
  seedAlert(db, {
    id: "alert-2",
    scanId: "scan-2",
    userId: "user-2",
    scanOverrides: { marketSymbol: "OANDA:EUR_USD", createdAt: new Date((SCAN_CREATED_SEC - 900) * 1000).toISOString() },
  });

  seedUser(db, "user-3");
  seedAlert(db, {
    id: "alert-3",
    scanId: "scan-3",
    userId: "user-3",
    alertOverrides: { createdAt: new Date(0).toISOString() },
  });

  seedUser(db, "user-4");
  seedAlert(db, { id: "alert-4", scanId: "scan-4", userId: "user-4" });

  const notifyPayloads = [];
  const { monitor, calls } = makeMonitor(db, {
    maxAgeMs: 60 * 60 * 1000,
    notifyEntryZoneEntered: async (payload) => {
      notifyPayloads.push(payload);
      if (payload.alert.scanId === "scan-4") {
        return { success: false, exhausted: true, error: "Resend is unavailable." };
      }
      return { success: true, sentAt: new Date(NOW_MS).toISOString() };
    },
    fetchCandles: async () => ({
      candles: [candle(SCAN_CREATED_SEC, 102, 102.4, 100.6, 101.2)],
    }),
  });

  const stats = await monitor.runCheck();
  assert.equal(stats.cancelled, 1);
  assert.equal(stats.expired, 1);
  assert.equal(stats.entered, 2);
  assert.equal(stats.errors, 0);
  assert.equal(calls.fetch.length, 1);
  assert.equal(notifyPayloads.length, 2);
  assert.deepEqual(notifyPayloads.map((payload) => payload.alert.scanId), ["scan-2", "scan-4"]);

  const cancelled = db.getDoc("entryAlerts/alert-1");
  assert.equal(cancelled.status, "cancelled");
  assert.match(cancelled.error, /not eligible/);
  assert.equal(cancelled.emailStatus, "not_sent");

  const sent = db.getDoc("entryAlerts/alert-2");
  assert.equal(sent.status, "entered");
  assert.equal(sent.emailStatus, "sent");
  const expired = db.getDoc("entryAlerts/alert-3");
  assert.equal(expired.status, "expired");
  assert.equal(expired.emailStatus, "not_sent");

  const exhausted = db.getDoc("entryAlerts/alert-4");
  assert.equal(exhausted.status, "entered");
  assert.equal(exhausted.emailStatus, "failed");
  assert.match(exhausted.error, /Resend is unavailable/);
  const failedScan = db.getDoc("users/user-4/scans/scan-4");
  assert.equal(failedScan.entryAlert.status, "entered");
  assert.equal(failedScan.entryAlert.emailStatus, "failed");
});

test("entry alert monitor delivers the entry-zone email through email notifications and keeps delivery idempotent", async () => {
  const oldEnvironment = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    APP_URL: process.env.APP_URL,
  };
  const originalFetch = globalThis.fetch;
  const requests = [];
  process.env.RESEND_API_KEY = "test-key";
  process.env.EMAIL_FROM = "Smart-Korafx <test@example.com>";
  process.env.APP_URL = "https://www.smartkora.site/";
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: `message-${requests.length}` }),
    };
  };

  try {
    const db = createFakeDb();
    const user = seedUser(db);
    seedAlert(db);
    const notifications = createEmailNotifications({
      db,
      auth: { getUser: async () => ({ disabled: false }) },
      hasActiveSubscription: () => true,
    });
    const { monitor, calls } = makeMonitor(db, {
      notifyEntryZoneEntered: (payload) => notifications.notifyEntryZoneEntered(payload),
      fetchCandles: async () => ({
        candles: [candle(SCAN_CREATED_SEC, 102, 102.4, 100.6, 101.2)],
      }),
    });

    const stats = await monitor.runCheck();
    assert.equal(stats.entered, 1);
    assert.equal(stats.errors, 0);
    assert.equal(calls.fetch.length, 1);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "https://api.resend.com/emails");
    const body = JSON.parse(requests[0].options.body);
    assert.deepEqual(body.to, ["trader@example.com"]);
    assert.match(body.subject, /EUR\/USD LONG entry zone reached at 101/);
    assert.match(body.text, /Trigger price: 101/);
    assert.match(body.text, /Entry zone: 100 - 101/);
    assert.match(body.text, /Risk \/ reward: 1:1\.4 \/ 1:2\.2/);

    const queue = db.getDoc("entryAlerts/alert-1");
    assert.equal(queue.status, "entered");
    assert.equal(queue.emailStatus, "sent");
    assert.equal(queue.triggerPrice, 101);
    const scan = db.getDoc("users/user-1/scans/scan-1");
    assert.equal(scan.entryAlert.status, "entered");
    assert.equal(scan.entryAlert.emailStatus, "sent");
    assert.equal(scan.entryAlert.triggerPrice, 101);

    const duplicate = await notifications.notifyEntryZoneEntered({
      alert: { id: "alert-1", ...queue },
      user,
      evaluation: {
        triggerPrice: queue.triggerPrice,
        triggeredAt: queue.triggeredAt,
      },
    });
    assert.equal(duplicate.success, true);
    assert.equal(duplicate.alreadySent, true);
    assert.equal(requests.length, 1);
    const emailLogs = [...db.docs.entries()].filter(
      ([path, doc]) => path.startsWith("emailLogs/") && doc.workflow === "entry_zone_entered"
    );
    assert.equal(emailLogs.length, 1);
    assert.equal(emailLogs[0][1].status, "sent");
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(oldEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("entryZoneAlertEmail renders setup details and a CTA, and notifyEntryZoneEntered sends once idempotently", async () => {
  const oldEnvironment = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    APP_URL: process.env.APP_URL,
  };
  const originalFetch = globalThis.fetch;
  const requests = [];
  process.env.RESEND_API_KEY = "test-key";
  process.env.EMAIL_FROM = "Smart-Korafx <test@example.com>";
  process.env.APP_URL = "https://www.smartkora.site/";
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: `message-${requests.length}` }),
    };
  };

  try {
    const mail = entryZoneAlertEmail({
      displayName: "<Trader>",
      displaySymbol: "EUR/USD",
      timeframeLabel: "15m",
      direction: "BULLISH",
      orderType: "BUY_LIMIT",
      entryLow: 100,
      entryHigh: 101,
      triggerPrice: 100.5,
      stopLoss: 98,
      takeProfit1: 104,
      takeProfit2: 106,
      riskReward: { ratioTp1: 1.4, ratioTp2: 2.2 },
      triggeredAt: new Date(NOW_MS).toISOString(),
    });
    assert.match(mail.subject, /EUR\/USD LONG entry zone reached at 100\.5/);
    assert.match(mail.html, /&lt;Trader&gt;/);
    assert.match(mail.html, /https:\/\/www\.smartkora\.site\//);
    assert.match(mail.text, /Entry zone: 100 - 101/);
    assert.match(mail.text, /Risk \/ reward: 1:1\.4 \/ 1:2\.2/);

    const db = createFakeDb();
    const notifications = createEmailNotifications({
      db,
      auth: { getUser: async () => ({ disabled: false }) },
      hasActiveSubscription: () => true,
    });
    const alert = {
      ...buildEntryAlertRecord({
        userId: "user-1",
        userEmail: "trader@example.com",
        displayName: "Trader",
        scanId: "scan-1",
        scan: {
          symbol: "EUR/USD",
          displaySymbol: "EUR/USD",
          marketSymbol: "OANDA:EUR_USD",
          resolution: "15",
          timeframe: "15m",
          createdAt: CREATED_AT,
          smc: { riskReward: { ratioTp1: 1.4, ratioTp2: 2.2 } },
        },
        setup: bullishSetup,
        now: new Date(CREATED_AT),
      }),
      id: "alert-1",
    };
    const user = seedUser(db);
    const evaluation = {
      status: "entered",
      triggerPrice: 100.5,
      triggeredAt: new Date(NOW_MS).toISOString(),
    };

    const first = await notifications.notifyEntryZoneEntered({ alert, user, evaluation });
    assert.equal(first.success, true);
    assert.equal(first.alreadySent, false);
    const second = await notifications.notifyEntryZoneEntered({ alert, user, evaluation });
    assert.equal(second.success, true);
    assert.equal(second.alreadySent, true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "https://api.resend.com/emails");
    const body = JSON.parse(requests[0].options.body);
    assert.deepEqual(body.to, ["trader@example.com"]);
    assert.match(body.subject, /EUR\/USD LONG entry zone reached at 100\.5/);
    assert.match(body.text, /Entry zone: 100 - 101/);
    const emailLogs = [...db.docs.entries()].filter(
      ([path, doc]) => path.startsWith("emailLogs/") && doc.workflow === "entry_zone_entered"
    );
    assert.equal(emailLogs.length, 1);
    assert.equal(emailLogs[0][1].status, "sent");
    const stateDocs = [...db.docs.entries()].filter(
      ([path, doc]) => path.startsWith("emailNotificationStates/") && doc.workflow === "entry_zone_entered"
    );
    assert.equal(stateDocs.length, 1);
    assert.equal(stateDocs[0][1].status, "sent");
    assert.equal(stateDocs[0][1].attempts, 1);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(oldEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
