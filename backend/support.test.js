import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSupportPreview,
  createSupportService,
  getSupportSubscriptionStatus,
  SUPPORT_MAX_MESSAGE_LENGTH,
  SupportValidationError,
  validateSupportMessageBody,
} from "./support.js";

function createFakeSupabase({ conversations = [], messages = [], users = {}, tableErrors = {} } = {}) {
  const state = {
    support_conversations: conversations.map((row) => ({ ...row })),
    support_messages: messages.map((row) => ({ ...row })),
  };

  function compareRows(a, b, orders) {
    for (const [column, ascending] of orders) {
      const left = a?.[column] ?? "";
      const right = b?.[column] ?? "";
      if (left === right) continue;
      const result = left > right ? 1 : -1;
      return ascending ? result : -result;
    }
    return 0;
  }

  async function resolveQuery(context, mode) {
    const injectedError = tableErrors[context.table];
    if (injectedError) return { data: null, error: injectedError };

    if (context.table === "users") {
      const ids = context.inFilter?.[1] || [];
      const data = ids
        .filter((uid) => users[uid])
        .map((uid) => ({ firebase_uid: uid, data: users[uid] }));
      return { data, error: null };
    }

    const rows = state[context.table];
    if (!rows) return { data: null, error: { code: "42P01", message: `Unknown table ${context.table}` } };
    const matches = (row) => context.filters.every(([column, value]) => row[column] === value);

    if (context.action === "select") {
      const result = rows
        .filter(matches)
        .sort((left, right) => compareRows(left, right, context.orders))
        .map((row) => ({ ...row }));
      if (mode === "maybe") return { data: result[0] || null, error: null };
      if (mode === "single") {
        if (result.length === 1) return { data: result[0], error: null };
        return { data: null, error: { code: "PGRST116", message: "Expected one row." } };
      }
      return { data: result, error: null };
    }

    if (context.action === "insert") {
      const inserted = { ...context.payload };
      rows.push(inserted);
      return { data: { ...inserted }, error: null };
    }

    if (context.action === "update") {
      const updated = [];
      for (let index = 0; index < rows.length; index += 1) {
        if (!matches(rows[index])) continue;
        rows[index] = { ...rows[index], ...context.payload };
        updated.push({ ...rows[index] });
      }
      if (mode === "maybe") return { data: updated[0] || null, error: null };
      if (mode === "single") {
        if (updated.length === 1) return { data: updated[0], error: null };
        return { data: null, error: { code: "PGRST116", message: "Expected one row." } };
      }
      return { data: updated, error: null };
    }

    if (context.action === "delete") {
      const remaining = rows.filter((row) => !matches(row));
      const removed = rows.length - remaining.length;
      state[context.table] = remaining;
      return { data: removed, error: null };
    }

    return { data: null, error: { code: "PGRST000", message: "Unsupported action" } };
  }

  return {
    state,
    from(table) {
      const context = { table, action: "select", filters: [], orders: [], payload: null, inFilter: null };
      const builder = {
        select() {
          return builder;
        },
        insert(payload) {
          context.action = "insert";
          context.payload = payload;
          return builder;
        },
        update(payload) {
          context.action = "update";
          context.payload = payload;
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
        order(column, options = {}) {
          context.orders.push([column, options.ascending !== false]);
          return builder;
        },
        maybeSingle() {
          return resolveQuery(context, "maybe");
        },
        single() {
          return resolveQuery(context, "single");
        },
        then(onFulfilled, onRejected) {
          return resolveQuery(context, "many").then(onFulfilled, onRejected);
        },
      };
      return builder;
    },
  };
}

function sequentialIds(prefix = "id") {
  let next = 0;
  return () => `${prefix}-${++next}`;
}

test("support helpers validate messages, build previews, and classify subscription status", () => {
  assert.equal(validateSupportMessageBody("  Hello there  "), "Hello there");
  assert.equal(validateSupportMessageBody("x".repeat(SUPPORT_MAX_MESSAGE_LENGTH)).length, SUPPORT_MAX_MESSAGE_LENGTH);
  for (const invalid of ["", "   ", null, undefined, 42, "x".repeat(SUPPORT_MAX_MESSAGE_LENGTH + 1)]) {
    assert.throws(
      () => validateSupportMessageBody(invalid),
      (error) => error instanceof SupportValidationError
        && error.code === "INVALID_SUPPORT_MESSAGE"
        && error.statusCode === 400
    );
  }

  assert.equal(buildSupportPreview("  line one\n\tline   two  "), "line one line two");
  const longPreview = buildSupportPreview("a".repeat(200));
  assert.equal(longPreview.length, 160);
  assert.equal(longPreview.endsWith("..."), true);

  const now = Date.parse("2026-01-01T10:00:00.000Z");
  assert.equal(getSupportSubscriptionStatus({ role: "admin" }, now), "active");
  assert.equal(
    getSupportSubscriptionStatus({ role: "user", isApproved: true, manualAccess: true }, now),
    "active"
  );
  assert.equal(
    getSupportSubscriptionStatus(
      { role: "user", isApproved: true, subscriptionExpiresAt: "2026-01-02T00:00:00.000Z" },
      now
    ),
    "active"
  );
  assert.equal(
    getSupportSubscriptionStatus(
      { role: "user", isApproved: true, subscriptionExpiresAt: "2025-12-31T23:59:59.000Z" },
      now
    ),
    "expired"
  );
  assert.equal(
    getSupportSubscriptionStatus({ role: "user", isApproved: true, subscriptionStatus: "expired" }, now),
    "expired"
  );
  assert.equal(getSupportSubscriptionStatus({ role: "user", isApproved: false }, now), "none");
  assert.equal(
    getSupportSubscriptionStatus({ role: "user", isApproved: true, manualAccess: true, deletionPending: true }, now),
    "none"
  );
  assert.equal(getSupportSubscriptionStatus(null, now), "none");
});

test("support service creates a thread, tracks unread counters, and returns mapped messages", async () => {
  const fake = createFakeSupabase();
  const service = createSupportService({
    getClient: () => fake,
    now: () => new Date("2026-01-01T10:00:00.000Z"),
    idGenerator: sequentialIds(),
  });
  const user = {
    uid: "user-1",
    email: "trader@example.com",
    displayName: "Trader One",
    role: "user",
    isApproved: true,
    subscriptionExpiresAt: "2026-02-01T00:00:00.000Z",
  };
  const admin = { uid: "admin-1", role: "admin" };

  const sent = await service.sendUserMessage(user, "  Hello admin  ");
  assert.equal(sent.ok, true);
  assert.equal(sent.message.id, "id-2");
  assert.equal(sent.message.body, "Hello admin");
  assert.equal(sent.message.senderRole, "user");
  assert.equal(sent.conversation.id, "id-1");
  assert.equal(sent.conversation.lastMessagePreview, "Hello admin");
  assert.equal(sent.conversation.unreadForAdmin, 1);
  assert.equal(sent.conversation.subscriptionStatus, "active");
  assert.equal(fake.state.support_conversations.length, 1);
  assert.equal(fake.state.support_conversations[0].last_message_at, "2026-01-01T10:00:00.000Z");

  const thread = await service.getConversationMessages("id-1");
  assert.equal(thread.conversation.unreadForAdmin, 0);
  assert.equal(thread.messages.length, 1);
  assert.equal(thread.messages[0].body, "Hello admin");

  const reply = await service.replyAsAdmin(admin, "id-1", "  We are on it  ");
  assert.equal(reply.ok, true);
  assert.equal(reply.message.senderRole, "admin");
  assert.equal(reply.message.body, "We are on it");
  assert.equal(reply.message.senderId, "admin-1");

  const userView = await service.getUserThread("user-1", { markRead: false, profile: user });
  assert.equal(userView.unreadCount, 1);
  assert.equal(userView.conversation.unreadForUser, 1);
  assert.equal(userView.messages.length, 2);
  assert.deepEqual(userView.messages.map((message) => message.senderRole), ["user", "admin"]);

  const readView = await service.getUserThread("user-1", { markRead: true, profile: user });
  assert.equal(readView.unreadCount, 0);
  assert.equal(readView.conversation.unreadForUser, 0);

  const secondSend = await service.sendUserMessage(user, "One more question");
  assert.equal(secondSend.message.id, "id-4");
  assert.equal(secondSend.conversation.id, "id-1");
  assert.equal(secondSend.conversation.unreadForAdmin, 1);
  assert.equal(fake.state.support_conversations.length, 1);
  assert.equal(fake.state.support_messages.length, 3);
});

test("support inbox lists conversation plans, searches users, and preserves total unread", async () => {
  const fake = createFakeSupabase({
    conversations: [
      {
        id: "c1",
        user_id: "u1",
        user_email: "active@example.com",
        user_name: "Active Trader",
        last_message_preview: "Thanks",
        last_message_at: "2026-01-01T09:00:00.000Z",
        unread_for_admin: 0,
        unread_for_user: 0,
      },
      {
        id: "c2",
        user_id: "u2",
        user_email: "alice@example.com",
        user_name: "Alice",
        last_message_preview: "Payment help",
        last_message_at: "2026-01-01T10:00:00.000Z",
        unread_for_admin: 2,
        unread_for_user: 0,
      },
      {
        id: "c3",
        user_id: "u3",
        user_email: "bob@example.com",
        user_name: "Bob",
        last_message_preview: "Trial question",
        last_message_at: "2026-01-01T11:00:00.000Z",
        unread_for_admin: 1,
        unread_for_user: 0,
      },
    ],
    users: {
      u1: {
        role: "user",
        isApproved: true,
        subscriptionExpiresAt: "2026-02-01T00:00:00.000Z",
        trialScansRemaining: 0,
        hasUsedTrialScan: true,
      },
      u2: {
        role: "user",
        isApproved: true,
        subscriptionExpiresAt: "2025-12-01T00:00:00.000Z",
        trialScansRemaining: 0,
        hasUsedTrialScan: true,
      },
      u3: {
        role: "user",
        isApproved: false,
        trialScansRemaining: 1,
        hasUsedTrialScan: false,
      },
    },
  });
  const service = createSupportService({
    getClient: () => fake,
    now: () => new Date("2026-01-01T12:00:00.000Z"),
  });

  const all = await service.listConversations("");
  assert.deepEqual(all.conversations.map((conversation) => conversation.id), ["c2", "c3", "c1"]);
  assert.equal(all.totalUnread, 3);
  assert.equal(all.conversations[0].subscriptionStatus, "expired");
  assert.equal(all.conversations[1].subscriptionStatus, "none");
  assert.equal(all.conversations[1].trialScansRemaining, 1);
  assert.equal(all.conversations[1].hasUsedTrialScan, false);
  assert.equal(all.conversations[2].subscriptionStatus, "active");

  const byName = await service.listConversations("ALICE");
  assert.deepEqual(byName.conversations.map((conversation) => conversation.id), ["c2"]);
  assert.equal(byName.totalUnread, 3);

  const byEmail = await service.listConversations("bob@example.com");
  assert.deepEqual(byEmail.conversations.map((conversation) => conversation.id), ["c3"]);

  const noMatch = await service.listConversations("nobody");
  assert.deepEqual(noMatch.conversations, []);
  assert.equal(noMatch.totalUnread, 3);
});

test("support service validates admin input and maps missing conversations and schema failures", async () => {
  const fake = createFakeSupabase();
  const service = createSupportService({ getClient: () => fake });

  await assert.rejects(
    () => service.replyAsAdmin({ uid: "admin-1" }, "missing", "Hello"),
    (error) => error.code === "SUPPORT_CONVERSATION_NOT_FOUND" && error.statusCode === 404
  );
  await assert.rejects(
    () => service.getConversationMessages("missing"),
    (error) => error.code === "SUPPORT_CONVERSATION_NOT_FOUND" && error.statusCode === 404
  );
  await assert.rejects(
    () => service.replyAsAdmin({ uid: "admin-1" }, "missing", "   "),
    (error) => error.code === "INVALID_SUPPORT_MESSAGE" && error.statusCode === 400
  );

  const missingSchema = createSupportService({
    getClient: () => createFakeSupabase({
      tableErrors: {
        support_conversations: { code: "42P01", message: "relation support_conversations does not exist" },
      },
    }),
  });
  await assert.rejects(
    () => missingSchema.listConversations(""),
    (error) => error.code === "DATABASE_SCHEMA_MISSING"
      && error.statusCode === 503
      && /schema\.sql/i.test(error.message)
  );
});

test("support service triggers push hooks without failing saves when notification callbacks fail", async () => {
  const userEvents = [];
  const adminEvents = [];
  const logs = [];
  let failHooks = false;
  const fake = createFakeSupabase();
  const service = createSupportService({
    getClient: () => fake,
    now: () => new Date("2026-01-01T10:00:00.000Z"),
    idGenerator: sequentialIds(),
    onUserMessage: (event) => {
      userEvents.push(event);
      if (failHooks) throw new Error("push service down");
    },
    onAdminReply: async (event) => {
      adminEvents.push(event);
      if (failHooks) throw new Error("push service down asynchronously");
    },
    logger: { error: (...args) => logs.push(args) },
  });
  const user = {
    uid: "user-1",
    email: "trader@example.com",
    displayName: "Trader One",
    role: "user",
  };
  const admin = { uid: "admin-1", role: "admin" };

  const sent = await service.sendUserMessage(user, "Need payment help");
  assert.equal(sent.ok, true);
  assert.equal(userEvents.length, 1);
  assert.equal(userEvents[0].conversation.id, sent.conversation.id);
  assert.equal(userEvents[0].message.body, "Need payment help");
  assert.equal(userEvents[0].userProfile.uid, "user-1");

  const reply = await service.replyAsAdmin(admin, sent.conversation.id, "Checking now");
  assert.equal(reply.ok, true);
  assert.equal(adminEvents.length, 1);
  assert.equal(adminEvents[0].conversation.id, sent.conversation.id);
  assert.equal(adminEvents[0].conversation.userId, "user-1");
  assert.equal(adminEvents[0].message.body, "Checking now");

  failHooks = true;
  const secondSend = await service.sendUserMessage(user, "Any update?");
  assert.equal(secondSend.ok, true);
  assert.equal(secondSend.message.body, "Any update?");
  const secondReply = await service.replyAsAdmin(admin, sent.conversation.id, "Almost done");
  assert.equal(secondReply.ok, true);
  assert.equal(secondReply.message.body, "Almost done");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(userEvents.length, 2);
  assert.equal(adminEvents.length, 2);
  assert.ok(logs.length >= 2);
});
