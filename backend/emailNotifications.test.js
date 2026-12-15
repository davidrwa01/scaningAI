import assert from "node:assert/strict";
import test from "node:test";
import {
  createEmailNotifications,
  DEFAULT_EMAIL_SETTINGS,
  getEmailSettings,
  isReminderEligible,
} from "./emailNotifications.js";
import { welcomeEmail } from "./emailService.js";

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

function createFakeFirestore() {
  const collections = new Map();
  let nextId = 0;
  let transactionTail = Promise.resolve();

  const collection = (name) => {
    if (!collections.has(name)) collections.set(name, new Map());
    const records = collections.get(name);
    return {
      doc(id = `test-${++nextId}`) {
        return {
          id,
          async get() {
            const value = records.get(id);
            return { exists: value !== undefined, data: () => value };
          },
          async create(value) {
            if (records.has(id)) throw new Error("Document already exists.");
            records.set(id, value);
          },
          async set(value, options = {}) {
            records.set(id, options.merge ? { ...(records.get(id) || {}), ...value } : value);
          },
          async update(value) {
            if (!records.has(id)) throw new Error("Document does not exist.");
            records.set(id, { ...records.get(id), ...value });
          },
        };
      },
    };
  };

  return {
    collection,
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
    records: collections,
  };
}

test("welcome email includes the activation steps, CTA, and escaped name", () => {
  const email = welcomeEmail({ displayName: "<Trader>" });
  assert.match(email.text, /1\. Log in to your Smart-Korafx account\./);
  assert.match(email.text, /6\. Access premium features after your subscription is activated\./);
  assert.match(email.html, /&lt;Trader&gt;/);
  assert.match(email.html, /https:\/\/www\.smartkora\.site\/subscription/);
});

test("six-hour eligibility excludes young, active, pending, and ineligible accounts", () => {
  const now = Date.now();
  const eligibleUser = {
    uid: "user-1",
    email: "trader@example.com",
    role: "user",
    createdAt: new Date(now - SIX_HOURS_MS).toISOString(),
  };
  assert.equal(isReminderEligible(eligibleUser, now), true);
  assert.equal(isReminderEligible({
    ...eligibleUser,
    createdAt: new Date(now - SIX_HOURS_MS + 1000).toISOString(),
  }, now), false);
  assert.equal(isReminderEligible({ ...eligibleUser, deletionPending: true }, now), false);
  assert.equal(isReminderEligible({ ...eligibleUser, suspended: true }, now), false);
  assert.equal(isReminderEligible({ ...eligibleUser, disabled: true }, now), false);
  assert.equal(isReminderEligible({ ...eligibleUser, pendingPaymentRequestId: "pending" }, now), false);
  assert.equal(isReminderEligible({
    ...eligibleUser,
    subscriptionExpiresAt: new Date(now + 60_000).toISOString(),
  }, now), false);
});

test("concurrent registration observations send each automated email only once", async () => {
  const oldEnvironment = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
  };
  const originalFetch = globalThis.fetch;
  const requests = [];
  process.env.RESEND_API_KEY = "test-key";
  process.env.EMAIL_FROM = "Smart-Korafx <test@example.com>";
  process.env.ADMIN_NOTIFICATION_EMAIL = "admin@example.com";
  globalThis.fetch = async (_url, options) => {
    requests.push(options);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: `message-${requests.length}` }),
    };
  };

  try {
    const db = createFakeFirestore();
    await db.collection("settings").doc("emailConfig").set({
      sendWelcomeEmail: true,
      sendAdminRegAlert: true,
      sendFollowup6h: false,
    });
    const notifications = createEmailNotifications({
      db,
      auth: { getUser: async () => ({ disabled: false }) },
      hasActiveSubscription: () => false,
    });
    const user = {
      uid: "user-1",
      email: "trader@example.com",
      displayName: "Trader",
      role: "user",
      createdAt: new Date().toISOString(),
    };
    await Promise.all([
      notifications.notifyNewRegistration(user),
      notifications.notifyNewRegistration(user),
    ]);

    assert.equal(requests.length, 2);
    assert.equal(db.records.get("emailLogs").size, 2);
    assert.equal(db.records.get("emailNotificationStates").size, 2);
    assert.ok([...db.records.get("emailNotificationStates").values()].every((state) => state.status === "sent"));
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(oldEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("missing email settings use safe defaults and disabled registration workflows do not send", async () => {
  const db = createFakeFirestore();
  const oldEnvironment = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
  };
  const originalFetch = globalThis.fetch;
  let sendCount = 0;
  process.env.RESEND_API_KEY = "test-key";
  process.env.EMAIL_FROM = "Smart-Korafx <test@example.com>";
  globalThis.fetch = async (_url, options) => {
    sendCount += 1;
    assert.deepEqual(options.body && JSON.parse(options.body).to, ["trader@example.com"]);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: "welcome-message" }),
    };
  };

  try {
    const settings = await getEmailSettings(db);
    assert.deepEqual(settings, DEFAULT_EMAIL_SETTINGS);
    assert.equal(settings.sendWelcomeEmail, false);
    assert.equal(settings.sendAdminRegAlert, false);
    assert.equal(settings.sendFollowup6h, false);

    const notifications = createEmailNotifications({
      db,
      auth: { getUser: async () => ({ disabled: false }) },
      hasActiveSubscription: () => false,
    });
    await notifications.notifyNewRegistration({
      uid: "user-2",
      email: "trader@example.com",
      role: "user",
    });

    assert.equal(sendCount, 0);
    assert.equal(db.records.has("emailNotificationStates"), false);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(oldEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("disabled six-hour automation exits before loading users", async () => {
  const db = createFakeFirestore();
  const notifications = createEmailNotifications({
    db,
    auth: { getUser: async () => ({ disabled: false }) },
    hasActiveSubscription: () => false,
  });

  await notifications.runReminderCheck();

  assert.equal(db.records.has("users"), false);
});
