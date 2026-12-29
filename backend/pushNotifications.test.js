import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSupportPushPayload,
  chunkTokens,
  createPushNotificationService,
  MAX_PUSH_BODY_LENGTH,
  normalizePushDeviceLabel,
  normalizePushToken,
  PushValidationError,
} from "./pushNotifications.js";

function createFakePushSupabase({ subscriptions = [], tableError = null } = {}) {
  let idCounter = subscriptions.length;
  const state = {
    push_subscriptions: subscriptions.map((row, index) => ({
      id: `sub-${index + 1}`,
      created_at: "2026-01-01T00:00:00.000Z",
      ...row,
    })),
  };

  function matches(row, context) {
    if (!context.filters.every(([column, value]) => row[column] === value)) return false;
    if (context.inFilter) {
      const [column, values] = context.inFilter;
      if (!values.includes(row[column])) return false;
    }
    return true;
  }

  async function resolveQuery(context) {
    if (tableError) return { data: null, error: tableError };
    const rows = state[context.table] || [];
    if (context.action === "select") {
      return { data: rows.filter((row) => matches(row, context)).map((row) => ({ ...row })), error: null };
    }
    if (context.action === "upsert") {
      assert.equal(context.options?.onConflict, "fcm_token");
      const index = rows.findIndex((row) => row.fcm_token === context.payload.fcm_token);
      if (index >= 0) {
        rows[index] = { ...rows[index], ...context.payload };
        return { data: [{ ...rows[index] }], error: null };
      }
      const row = {
        id: `sub-${++idCounter}`,
        created_at: context.payload.updated_at || "2026-01-01T00:00:00.000Z",
        ...context.payload,
      };
      rows.push(row);
      return { data: [{ ...row }], error: null };
    }
    if (context.action === "delete") {
      state[context.table] = rows.filter((row) => !matches(row, context));
      return { data: null, error: null };
    }
    return { data: null, error: { code: "PGRST000", message: "Unsupported action" } };
  }

  return {
    state,
    from(table) {
      const context = {
        table,
        action: "select",
        filters: [],
        inFilter: null,
        payload: null,
        options: null,
      };
      const builder = {
        select() {
          return builder;
        },
        upsert(payload, options) {
          context.action = "upsert";
          context.payload = payload;
          context.options = options;
          return builder;
        },
        delete() {
          context.action = "delete";
          return builder;
        },
        eq(column, value) {
          context.filters.push([column, value]);
          return builder;
        },
        in(column, values) {
          context.inFilter = [column, values];
          return builder;
        },
        then(onFulfilled, onRejected) {
          return resolveQuery(context).then(onFulfilled, onRejected);
        },
      };
      return builder;
    },
  };
}

test("push helpers normalize tokens and device labels and build concise support payloads", () => {
  assert.equal(normalizePushToken("  fcm-token_123:abc  "), "fcm-token_123:abc");
  for (const invalid of ["", "   ", "bad token", null, undefined, 42, "x".repeat(4097)]) {
    assert.throws(
      () => normalizePushToken(invalid),
      (error) => error instanceof PushValidationError
        && error.code === "INVALID_PUSH_SUBSCRIPTION"
        && error.statusCode === 400
    );
  }

  assert.equal(normalizePushDeviceLabel("  Windows   Chrome  "), "Windows Chrome");
  assert.equal(normalizePushDeviceLabel(""), "Web browser");
  assert.equal(normalizePushDeviceLabel(null), "Web browser");
  assert.equal(normalizePushDeviceLabel("x".repeat(200)).length, 120);

  const adminPayload = buildSupportPushPayload({
    recipientRole: "admin",
    conversationId: "conv-1",
    senderName: "Alice",
    body: `  First line\nsecond line ${"x".repeat(300)}  `,
  });
  assert.equal(adminPayload.notification.title, "New support message from Alice");
  assert.equal(adminPayload.notification.body.length, MAX_PUSH_BODY_LENGTH);
  assert.equal(adminPayload.notification.body.endsWith("..."), true);
  assert.equal(adminPayload.data.type, "support_message");
  assert.equal(adminPayload.data.conversationId, "conv-1");
  assert.equal(adminPayload.data.url, "/");
  assert.equal(adminPayload.webpush.notification.data.url, "/");
  assert.equal(adminPayload.webpush.notification.tag, "support-conv-1");
  assert.equal(adminPayload.android.priority, "high");

  const userPayload = buildSupportPushPayload({
    recipientRole: "user",
    conversationId: "conv-2",
    body: "We are checking your payment now.",
  });
  assert.equal(userPayload.notification.title, "New reply from SMART-KORAFX Support");
  assert.equal(userPayload.notification.body, "We are checking your payment now.");
  assert.equal(userPayload.webpush.notification.data.url, "/");

  assert.deepEqual(chunkTokens(["a", "b", "c", "d", "e"], 2), [["a", "b"], ["c", "d"], ["e"]]);
});

test("push service upserts one token per device and removes subscriptions only for the owning user", async () => {
  const fake = createFakePushSupabase();
  const service = createPushNotificationService({
    getClient: () => fake,
    now: () => new Date("2026-01-01T10:00:00.000Z"),
  });

  const first = await service.registerSubscription({
    userId: "admin-1",
    role: "admin",
    token: " device-token-1 ",
    deviceLabel: "Android phone",
  });
  assert.equal(first.ok, true);
  assert.equal(first.subscription.userId, "admin-1");
  assert.equal(first.subscription.role, "admin");
  assert.equal(first.subscription.deviceLabel, "Android phone");
  assert.equal(first.subscription.updatedAt, "2026-01-01T10:00:00.000Z");

  await service.registerSubscription({
    userId: "admin-1",
    role: "admin",
    token: "device-token-2",
    deviceLabel: "Desktop browser",
  });
  assert.equal(fake.state.push_subscriptions.length, 2);

  await service.registerSubscription({
    userId: "user-1",
    role: "user",
    token: "device-token-1",
    deviceLabel: "iPhone",
  });
  assert.equal(fake.state.push_subscriptions.length, 2);
  const moved = fake.state.push_subscriptions.find((row) => row.fcm_token === "device-token-1");
  assert.equal(moved.user_id, "user-1");
  assert.equal(moved.role, "user");
  assert.equal(moved.device_label, "iPhone");
  assert.equal(moved.updated_at, "2026-01-01T10:00:00.000Z");

  await service.removeSubscription({ userId: "admin-1", token: "device-token-1" });
  assert.equal(fake.state.push_subscriptions.some((row) => row.fcm_token === "device-token-1"), true);

  await service.removeSubscription({ userId: "user-1", token: "device-token-1" });
  assert.equal(fake.state.push_subscriptions.some((row) => row.fcm_token === "device-token-1"), false);
  assert.equal(fake.state.push_subscriptions.length, 1);

  await assert.rejects(
    () => service.registerSubscription({ userId: "", role: "user", token: "device-token-3" }),
    (error) => error instanceof PushValidationError && error.statusCode === 400
  );
  await assert.rejects(
    () => service.registerSubscription({ userId: "user-1", role: "user", token: "bad token" }),
    (error) => error instanceof PushValidationError && error.statusCode === 400
  );
});

test("support pushes fan out to admin devices, target conversation users, and prune invalid tokens", async () => {
  const fake = createFakePushSupabase({
    subscriptions: [
      { user_id: "admin-1", role: "admin", fcm_token: "token-admin-1" },
      { user_id: "admin-1", role: "admin", fcm_token: "token-admin-2" },
      { user_id: "admin-2", role: "admin", fcm_token: "token-admin-3" },
      { user_id: "user-1", role: "user", fcm_token: "token-user-1" },
      { user_id: "user-1", role: "user", fcm_token: "token-user-2" },
      { user_id: "user-2", role: "user", fcm_token: "token-user-3" },
    ],
  });
  const calls = [];
  const invalidToken = "token-admin-2";
  const messagingClient = {
    async sendEachForMulticast(message) {
      calls.push(message);
      return {
        successCount: message.tokens.filter((token) => token !== invalidToken).length,
        failureCount: message.tokens.includes(invalidToken) ? 1 : 0,
        responses: message.tokens.map((token) => (
          token === invalidToken
            ? { success: false, error: { code: "messaging/registration-token-not-registered" } }
            : { success: true }
        )),
      };
    },
  };
  const loggedErrors = [];
  const service = createPushNotificationService({
    getClient: () => fake,
    getMessagingClient: () => messagingClient,
    now: () => new Date("2026-01-01T10:00:00.000Z"),
    logger: { error: (...args) => loggedErrors.push(args) },
  });

  const adminResult = await service.notifyAdminsOfUserMessage({
    conversation: { id: "conv-1" },
    message: { conversationId: "conv-1", body: "Hello admin team" },
    userProfile: { uid: "user-1", displayName: "Alice" },
  });
  assert.equal(calls.length, 1);
  assert.deepEqual([...calls[0].tokens].sort(), ["token-admin-1", "token-admin-2", "token-admin-3"]);
  assert.equal(calls[0].notification.title, "New support message from Alice");
  assert.equal(calls[0].notification.body, "Hello admin team");
  assert.equal(adminResult.sentCount, 2);
  assert.equal(adminResult.failedCount, 1);
  assert.equal(adminResult.invalidTokenCount, 1);
  assert.equal(adminResult.skipped, false);
  assert.equal(fake.state.push_subscriptions.some((row) => row.fcm_token === invalidToken), false);
  assert.equal(fake.state.push_subscriptions.some((row) => row.fcm_token === "token-user-1"), true);
  assert.equal(loggedErrors.length, 0);

  const userResult = await service.notifyUserOfAdminReply({
    conversation: { id: "conv-1", userId: "user-1" },
    message: { body: "We are checking your payment now." },
  });
  assert.equal(calls.length, 2);
  assert.deepEqual([...calls[1].tokens].sort(), ["token-user-1", "token-user-2"]);
  assert.equal(calls[1].notification.title, "New reply from SMART-KORAFX Support");
  assert.equal(calls[1].notification.body, "We are checking your payment now.");
  assert.equal(userResult.sentCount, 2);
  assert.equal(userResult.failedCount, 0);
  assert.equal(userResult.invalidTokenCount, 0);

  const noTokens = await service.notifyUserOfAdminReply({
    conversation: { id: "conv-1", userId: "user-without-devices" },
    message: { body: "No device registered." },
  });
  assert.equal(noTokens.skipped, true);
  assert.equal(noTokens.sentCount, 0);
});

test("push delivery failures are caught and logged without exposing tokens", async () => {
  const failures = [];
  const fcmDown = createPushNotificationService({
    getClient: () => createFakePushSupabase({
      subscriptions: [{ user_id: "admin-1", role: "admin", fcm_token: "secret-device-token" }],
    }),
    sendMulticast: async () => {
      throw new Error("FCM network unavailable");
    },
    logger: { error: (...args) => failures.push(args) },
  });
  const result = await fcmDown.notifyAdminsOfUserMessage({
    conversation: { id: "conv-1" },
    message: { body: "Help me please" },
    userProfile: { displayName: "Alice" },
  });
  assert.equal(result.sentCount, 0);
  assert.equal(result.failedCount, 1);
  assert.equal(result.error, undefined);
  assert.equal(failures.length, 1);
  assert.match(String(failures[0][0]), /push batch failed/);
  assert.equal(failures[0].join(" ").includes("secret-device-token"), false);
  assert.equal(failures[0].join(" ").includes("Help me please"), false);

  const dbFailures = [];
  const tableError = { code: "42P01", message: "relation push_subscriptions does not exist" };
  const dbDown = createPushNotificationService({
    getClient: () => createFakePushSupabase({ tableError }),
    sendMulticast: async () => {
      throw new Error("should not be called");
    },
    logger: { error: (...args) => dbFailures.push(args) },
  });
  const dbResult = await dbDown.notifyUserOfAdminReply({
    conversation: { id: "conv-1", userId: "user-1" },
    message: { body: "Reply" },
  });
  assert.equal(dbResult.error, true);
  assert.equal(dbResult.sentCount, 0);
  assert.ok(dbFailures.length >= 1);
  await assert.rejects(
    () => dbDown.registerSubscription({ userId: "user-1", role: "user", token: "device-token" }),
    (error) => error.code === "DATABASE_SCHEMA_MISSING" && error.statusCode === 503
  );
});
