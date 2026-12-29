import { randomUUID } from "node:crypto";
import { createAdapterError } from "./db/supabaseAdapter.js";

export const SUPPORT_MAX_MESSAGE_LENGTH = 2000;

const PREVIEW_LENGTH = 160;
const PROFILE_CHUNK_SIZE = 200;
const CONVERSATIONS_TABLE = "support_conversations";
const MESSAGES_TABLE = "support_messages";

export class SupportValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "SupportValidationError";
    this.code = "INVALID_SUPPORT_MESSAGE";
    this.status = 400;
    this.statusCode = 400;
  }
}

function invalidSupportInput(message) {
  return new SupportValidationError(message);
}

function conversationNotFoundError() {
  return createAdapterError(
    "SUPPORT_CONVERSATION_NOT_FOUND",
    "Support conversation not found.",
    404
  );
}

export function validateSupportMessageBody(body) {
  if (typeof body !== "string" || !body.trim()) {
    throw invalidSupportInput("Enter a message before sending.");
  }
  const normalized = body.trim();
  if (normalized.length > SUPPORT_MAX_MESSAGE_LENGTH) {
    throw invalidSupportInput(
      `Message must be ${SUPPORT_MAX_MESSAGE_LENGTH} characters or fewer.`
    );
  }
  return normalized;
}

export function buildSupportPreview(body) {
  const compact = String(body || "").replace(/\s+/g, " ").trim();
  if (compact.length <= PREVIEW_LENGTH) return compact;
  return `${compact.slice(0, PREVIEW_LENGTH - 3)}...`;
}

function normalizeSupportDatabaseError(error, fallbackMessage) {
  if (error?.__adapterError) return error;
  const code = String(error?.code || "");
  const message = String(error?.message || fallbackMessage);
  if (["42P01", "42703", "PGRST202", "PGRST204", "PGRST205"].includes(code)) {
    return createAdapterError(
      "DATABASE_SCHEMA_MISSING",
      "The support messaging tables are missing. Apply backend/supabase/schema.sql.",
      503,
      error
    );
  }
  if (["42501", "28P01", "PGRST301", "PGRST302"].includes(code)) {
    return createAdapterError(
      "DATABASE_AUTH_ERROR",
      "The backend could not authenticate with Supabase while handling support messages.",
      503,
      error
    );
  }
  if (code === "429" || /quota|rate limit|too many requests/i.test(message)) {
    return createAdapterError(
      "429",
      "Support messaging is temporarily rate limited. Please retry shortly.",
      429,
      error
    );
  }
  if (
    !code ||
    ["500", "502", "503", "504"].includes(code) ||
    /fetch failed|network|timed out|timeout|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket/i.test(message)
  ) {
    return createAdapterError(
      "DATABASE_UNAVAILABLE",
      "The support messaging service is temporarily unavailable. Please retry shortly.",
      503,
      error
    );
  }
  return createAdapterError(
    code || "DATABASE_ERROR",
    `Support database error: ${message}`,
    500,
    error
  );
}

function dataOrThrow(response, fallbackMessage) {
  if (response?.error) throw normalizeSupportDatabaseError(response.error, fallbackMessage);
  return response?.data;
}

function getExpiryTimestamp(value) {
  if (value && typeof value.toDate === "function") {
    const timestamp = value.toDate().getTime();
    return Number.isFinite(timestamp) ? timestamp : null;
  }
  const timestamp = typeof value === "number"
    ? value
    : typeof value === "string"
      ? Date.parse(value)
      : NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
}

function hasActiveSupportSubscription(user, nowMs) {
  if (!user) return false;
  if (user.role === "admin") return true;
  if (user.role !== "user" || user.deletionPending || user.isApproved !== true) return false;
  if (user.manualAccess === true) return true;
  const expiry = getExpiryTimestamp(user.subscriptionExpiresAt);
  return expiry !== null && expiry > nowMs;
}

export function getSupportSubscriptionStatus(user, now = Date.now()) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const reference = Number.isFinite(nowMs) ? nowMs : Date.now();
  if (!user || user.deletionPending) return "none";
  if (hasActiveSupportSubscription(user, reference)) return "active";
  const expiry = getExpiryTimestamp(user.subscriptionExpiresAt);
  if (
    (expiry !== null && expiry <= reference) ||
    user.subscriptionStatus === "expired" ||
    user.billingStatus === "expired"
  ) {
    return "expired";
  }
  return "none";
}

function normalizeTrialScansRemaining(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
}

function resolveProfileName(profile) {
  const displayName = typeof profile?.displayName === "string" ? profile.displayName.trim() : "";
  if (displayName) return displayName;
  const email = typeof profile?.email === "string" ? profile.email.trim() : "";
  if (email) return email.split("@")[0] || "Trader";
  return "Trader";
}

function resolveProfileEmail(profile) {
  return typeof profile?.email === "string" && profile.email.trim()
    ? profile.email.trim()
    : null;
}

function mapMessage(row) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    senderRole: row.sender_role,
    body: row.body,
    createdAt: row.created_at || null,
  };
}

function mapConversation(row, profile, nowMs) {
  const fallbackName = resolveProfileName(profile || {
    email: row.user_email,
    displayName: row.user_name,
  });
  return {
    id: row.id,
    userId: row.user_id,
    userEmail: row.user_email || resolveProfileEmail(profile) || "",
    userName: row.user_name || fallbackName,
    lastMessagePreview: row.last_message_preview || "",
    lastMessageAt: row.last_message_at || null,
    unreadForAdmin: Number(row.unread_for_admin) || 0,
    unreadForUser: Number(row.unread_for_user) || 0,
    createdAt: row.created_at || null,
    subscriptionStatus: getSupportSubscriptionStatus(profile, nowMs),
    trialScansRemaining: normalizeTrialScansRemaining(profile?.trialScansRemaining),
    hasUsedTrialScan: profile?.hasUsedTrialScan === true,
  };
}

function uniqueProfileIds(ids) {
  return [...new Set(ids.filter((id) => typeof id === "string" && id.trim()))];
}

export function createSupportService({
  getClient,
  now = () => new Date(),
  idGenerator = randomUUID,
  onUserMessage = null,
  onAdminReply = null,
  logger = console,
} = {}) {
  function currentDate() {
    const value = typeof now === "function" ? now() : new Date();
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? new Date() : date;
  }

  function notifyInBackground(callback, event, label) {
    if (typeof callback !== "function") return;
    try {
      const pending = callback(event);
      if (pending && typeof pending.then === "function") {
        Promise.resolve(pending).catch((error) => {
          try {
            logger?.error?.(`${label} notification failed:`, error?.code || "", error?.message || error);
          } catch {
          }
        });
      }
    } catch (error) {
      try {
        logger?.error?.(`${label} notification failed:`, error?.code || "", error?.message || error);
      } catch {
      }
    }
  }

  async function withSupportDatabase(operation, fallbackMessage) {
    try {
      return await operation();
    } catch (error) {
      if (
        error instanceof SupportValidationError ||
        error?.code === "SUPPORT_CONVERSATION_NOT_FOUND" ||
        error?.__adapterError
      ) {
        throw error;
      }
      throw normalizeSupportDatabaseError(error, fallbackMessage);
    }
  }

  async function fetchProfiles(client, userIds) {
    const profiles = new Map();
    const ids = uniqueProfileIds(userIds);
    for (let index = 0; index < ids.length; index += PROFILE_CHUNK_SIZE) {
      const chunk = ids.slice(index, index + PROFILE_CHUNK_SIZE);
      const response = await client
        .from("users")
        .select("firebase_uid, data")
        .in("firebase_uid", chunk);
      const rows = dataOrThrow(response, "Could not load support user profiles.") || [];
      for (const row of rows) {
        profiles.set(row.firebase_uid, row.data || {});
      }
    }
    return profiles;
  }

  async function findConversationByUser(client, userId) {
    const response = await client
      .from(CONVERSATIONS_TABLE)
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();
    return dataOrThrow(response, "Could not load support conversation.");
  }

  async function getOrCreateConversation(client, profile, nowIso) {
    const userId = String(profile?.uid || "").trim();
    if (!userId) throw invalidSupportInput("A signed-in user is required.");
    const existing = await findConversationByUser(client, userId);
    if (existing) return { row: existing, created: false };

    const insertResponse = await client
      .from(CONVERSATIONS_TABLE)
      .insert({
        id: idGenerator(),
        user_id: userId,
        user_email: resolveProfileEmail(profile),
        user_name: resolveProfileName(profile),
        last_message_preview: null,
        last_message_at: nowIso,
        unread_for_admin: 0,
        unread_for_user: 0,
        created_at: nowIso,
      })
      .select("*")
      .single();
    if (insertResponse.error?.code === "23505") {
      const raced = await findConversationByUser(client, userId);
      if (raced) return { row: raced, created: false };
    }
    const row = dataOrThrow(insertResponse, "Could not create support conversation.");
    return { row, created: true };
  }

  async function deleteQuietly(query) {
    try {
      await query;
    } catch {
      // Cleanup is best-effort; the original request error is returned.
    }
  }

  async function getUserThread(userId, { markRead = false, profile = null } = {}) {
    const uid = String(userId || "").trim();
    return withSupportDatabase(async () => {
      if (!uid) return { conversation: null, messages: [], unreadCount: 0 };
      const client = getClient();
      const row = await findConversationByUser(client, uid);
      if (!row) return { conversation: null, messages: [], unreadCount: 0 };

      const nowMs = currentDate().getTime();
      let conversationRow = row;
      if (markRead && Number(row.unread_for_user) > 0) {
        const updateResponse = await client
          .from(CONVERSATIONS_TABLE)
          .update({ unread_for_user: 0 })
          .eq("id", row.id)
          .select("*")
          .maybeSingle();
        const updated = dataOrThrow(updateResponse, "Could not mark support messages as read.");
        conversationRow = updated || { ...row, unread_for_user: 0 };
      }

      const messagesResponse = await client
        .from(MESSAGES_TABLE)
        .select("*")
        .eq("conversation_id", row.id)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true });
      const messageRows = dataOrThrow(messagesResponse, "Could not load support messages.") || [];

      const effectiveProfile = profile || null;
      return {
        conversation: mapConversation(conversationRow, effectiveProfile, nowMs),
        messages: messageRows.map(mapMessage),
        unreadCount: markRead ? 0 : (Number(conversationRow.unread_for_user) || 0),
      };
    }, "Could not load support messages.");
  }

  async function sendUserMessage(profile, body) {
    const normalizedBody = validateSupportMessageBody(body);
    return withSupportDatabase(async () => {
      const client = getClient();
      const date = currentDate();
      const nowIso = date.toISOString();
      const nowMs = date.getTime();
      const { row: conversation, created } = await getOrCreateConversation(client, profile, nowIso);

      const messageId = idGenerator();
      const insertResponse = await client
        .from(MESSAGES_TABLE)
        .insert({
          id: messageId,
          conversation_id: conversation.id,
          sender_id: String(profile.uid),
          sender_role: "user",
          body: normalizedBody,
          created_at: nowIso,
        })
        .select("*")
        .single();
      let messageRow;
      try {
        messageRow = dataOrThrow(insertResponse, "Could not send support message.");
      } catch (error) {
        if (created) {
          await deleteQuietly(client.from(CONVERSATIONS_TABLE).delete().eq("id", conversation.id));
        }
        throw error;
      }

      const updateResponse = await client
        .from(CONVERSATIONS_TABLE)
        .update({
          user_email: resolveProfileEmail(profile),
          user_name: resolveProfileName(profile),
          last_message_preview: buildSupportPreview(normalizedBody),
          last_message_at: nowIso,
          unread_for_admin: (Number(conversation.unread_for_admin) || 0) + 1,
        })
        .eq("id", conversation.id)
        .select("*")
        .single();
      let updatedConversation;
      try {
        updatedConversation = dataOrThrow(updateResponse, "Could not update support conversation.");
      } catch (error) {
        await deleteQuietly(client.from(MESSAGES_TABLE).delete().eq("id", messageId));
        if (created) {
          await deleteQuietly(client.from(CONVERSATIONS_TABLE).delete().eq("id", conversation.id));
        }
        throw error;
      }

      const result = {
        ok: true,
        message: mapMessage(messageRow),
        conversation: mapConversation(updatedConversation, profile, nowMs),
      };
      notifyInBackground(onUserMessage, {
        conversation: result.conversation,
        message: result.message,
        userProfile: profile,
      }, "Support user message");
      return result;
    }, "Could not send support message.");
  }

  async function listConversations(query = "") {
    const search = typeof query === "string" ? query.trim().toLowerCase() : "";
    return withSupportDatabase(async () => {
      const client = getClient();
      const response = await client
        .from(CONVERSATIONS_TABLE)
        .select("*")
        .order("unread_for_admin", { ascending: false })
        .order("last_message_at", { ascending: false });
      const rows = dataOrThrow(response, "Could not load support conversations.") || [];
      const profiles = await fetchProfiles(client, rows.map((row) => row.user_id));
      const nowMs = currentDate().getTime();
      const conversations = rows.map((row) =>
        mapConversation(row, profiles.get(row.user_id) || null, nowMs)
      );
      const totalUnread = conversations.reduce(
        (sum, conversation) => sum + conversation.unreadForAdmin,
        0
      );
      const filtered = search
        ? conversations.filter((conversation) =>
          conversation.userName.toLowerCase().includes(search) ||
          conversation.userEmail.toLowerCase().includes(search)
        )
        : conversations;
      return { conversations: filtered, totalUnread };
    }, "Could not load support conversations.");
  }

  async function getConversationMessages(conversationId) {
    const id = String(conversationId || "").trim();
    return withSupportDatabase(async () => {
      if (!id) throw conversationNotFoundError();
      const client = getClient();
      const response = await client
        .from(CONVERSATIONS_TABLE)
        .select("*")
        .eq("id", id)
        .maybeSingle();
      const row = dataOrThrow(response, "Could not load support conversation.");
      if (!row) throw conversationNotFoundError();

      let conversationRow = row;
      if (Number(row.unread_for_admin) > 0) {
        const updateResponse = await client
          .from(CONVERSATIONS_TABLE)
          .update({ unread_for_admin: 0 })
          .eq("id", row.id)
          .select("*")
          .maybeSingle();
        const updated = dataOrThrow(updateResponse, "Could not mark support conversation as read.");
        conversationRow = updated || { ...row, unread_for_admin: 0 };
      }

      const messagesResponse = await client
        .from(MESSAGES_TABLE)
        .select("*")
        .eq("conversation_id", row.id)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true });
      const messageRows = dataOrThrow(messagesResponse, "Could not load support messages.") || [];
      const profiles = await fetchProfiles(client, [row.user_id]);
      const profile = profiles.get(row.user_id) || null;

      return {
        conversation: mapConversation(conversationRow, profile, currentDate().getTime()),
        messages: messageRows.map(mapMessage),
      };
    }, "Could not load support conversation messages.");
  }

  async function replyAsAdmin(adminProfile, conversationId, body) {
    const normalizedBody = validateSupportMessageBody(body);
    const id = String(conversationId || "").trim();
    return withSupportDatabase(async () => {
      if (!id) throw conversationNotFoundError();
      const client = getClient();
      const response = await client
        .from(CONVERSATIONS_TABLE)
        .select("*")
        .eq("id", id)
        .maybeSingle();
      const conversation = dataOrThrow(response, "Could not load support conversation.");
      if (!conversation) throw conversationNotFoundError();

      const date = currentDate();
      const nowIso = date.toISOString();
      const messageId = idGenerator();
      const insertResponse = await client
        .from(MESSAGES_TABLE)
        .insert({
          id: messageId,
          conversation_id: conversation.id,
          sender_id: String(adminProfile?.uid || "admin"),
          sender_role: "admin",
          body: normalizedBody,
          created_at: nowIso,
        })
        .select("*")
        .single();
      const messageRow = dataOrThrow(insertResponse, "Could not send support reply.");

      const updateResponse = await client
        .from(CONVERSATIONS_TABLE)
        .update({
          last_message_preview: buildSupportPreview(normalizedBody),
          last_message_at: nowIso,
          unread_for_user: (Number(conversation.unread_for_user) || 0) + 1,
        })
        .eq("id", conversation.id)
        .select("*")
        .single();
      try {
        dataOrThrow(updateResponse, "Could not update support conversation.");
      } catch (error) {
        await deleteQuietly(client.from(MESSAGES_TABLE).delete().eq("id", messageId));
        throw error;
      }

      const result = { ok: true, message: mapMessage(messageRow) };
      notifyInBackground(onAdminReply, {
        conversation: { id: conversation.id, userId: conversation.user_id },
        message: result.message,
        adminProfile: adminProfile ? { uid: adminProfile.uid } : null,
      }, "Support admin reply");
      return result;
    }, "Could not send support reply.");
  }

  return {
    getUserThread,
    sendUserMessage,
    listConversations,
    getConversationMessages,
    replyAsAdmin,
  };
}
