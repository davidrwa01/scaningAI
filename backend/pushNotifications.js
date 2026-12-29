import { createAdapterError } from "./db/supabaseAdapter.js";

export const PUSH_SUBSCRIPTIONS_TABLE = "push_subscriptions";
export const MAX_PUSH_TOKEN_LENGTH = 4096;
export const MAX_PUSH_DEVICE_LABEL_LENGTH = 120;
export const MAX_PUSH_TOKENS_PER_BATCH = 500;
export const MAX_PUSH_TITLE_LENGTH = 120;
export const MAX_PUSH_BODY_LENGTH = 180;

export const INVALID_FCM_TOKEN_CODES = Object.freeze(new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "registration-token-not-registered",
  "invalid-registration-token",
]));

export class PushValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "PushValidationError";
    this.code = "INVALID_PUSH_SUBSCRIPTION";
    this.status = 400;
    this.statusCode = 400;
  }
}

function invalidPushInput(message) {
  return new PushValidationError(message);
}

export function normalizePushToken(token) {
  if (typeof token !== "string") {
    throw invalidPushInput("Enter a valid push notification token.");
  }
  const normalized = token.trim();
  if (
    !normalized ||
    normalized.length > MAX_PUSH_TOKEN_LENGTH ||
    /\s/.test(normalized)
  ) {
    throw invalidPushInput("Enter a valid push notification token.");
  }
  return normalized;
}

export function normalizePushDeviceLabel(label) {
  if (typeof label !== "string") return "Web browser";
  const normalized = label.replace(/\s+/g, " ").trim();
  if (!normalized) return "Web browser";
  return normalized.slice(0, MAX_PUSH_DEVICE_LABEL_LENGTH);
}

export function normalizePushRole(role) {
  return role === "admin" ? "admin" : "user";
}

function compactText(value, maxLength) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (text.length <= maxLength) return text;
  if (maxLength <= 3) return text.slice(0, maxLength);
  return `${text.slice(0, maxLength - 3).trimEnd()}...`;
}

export function buildSupportPushPayload({
  recipientRole = "user",
  conversationId = "",
  senderName = "",
  body = "",
} = {}) {
  const isAdminRecipient = recipientRole === "admin";
  const conversationKey = String(conversationId || "").trim();
  const sender = compactText(senderName, 60) || "Trader";
  const title = isAdminRecipient
    ? compactText(`New support message from ${sender}`, MAX_PUSH_TITLE_LENGTH)
    : "New reply from SMART-KORAFX Support";
  const notificationBody = compactText(body, MAX_PUSH_BODY_LENGTH) ||
    "You have a new support message.";
  const clickData = {
    type: "support_message",
    conversationId: conversationKey,
    url: "/",
  };

  return {
    notification: {
      title,
      body: notificationBody,
    },
    data: {
      ...clickData,
      title,
      body: notificationBody,
    },
    webpush: {
      notification: {
        title,
        body: notificationBody,
        icon: "/logo.png",
        badge: "/logo.png",
        tag: `support-${conversationKey || "message"}`,
        data: clickData,
      },
    },
    android: {
      priority: "high",
      notification: {
        sound: "default",
      },
    },
    apns: {
      payload: {
        aps: {
          sound: "default",
        },
      },
    },
  };
}

export function chunkTokens(tokens, size = MAX_PUSH_TOKENS_PER_BATCH) {
  const chunkSize = Number.isInteger(size) && size > 0 ? size : MAX_PUSH_TOKENS_PER_BATCH;
  const chunks = [];
  for (let index = 0; index < tokens.length; index += chunkSize) {
    chunks.push(tokens.slice(index, index + chunkSize));
  }
  return chunks;
}

function normalizePushDatabaseError(error, fallbackMessage) {
  if (error?.__adapterError) return error;
  const code = String(error?.code || "");
  const message = String(error?.message || fallbackMessage);
  if (["42P01", "42703", "PGRST202", "PGRST204", "PGRST205"].includes(code)) {
    return createAdapterError(
      "DATABASE_SCHEMA_MISSING",
      "The push notification tables are missing. Apply backend/supabase/schema.sql.",
      503,
      error
    );
  }
  if (["42501", "28P01", "PGRST301", "PGRST302"].includes(code)) {
    return createAdapterError(
      "DATABASE_AUTH_ERROR",
      "The backend could not authenticate with Supabase while saving push subscriptions.",
      503,
      error
    );
  }
  if (code === "429" || /quota|rate limit|too many requests/i.test(message)) {
    return createAdapterError(
      "DATABASE_RATE_LIMITED",
      "Push notification settings are temporarily rate limited. Please retry shortly.",
      503,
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
      "Push notification settings are temporarily unavailable. Please retry shortly.",
      503,
      error
    );
  }
  return createAdapterError(
    code || "DATABASE_ERROR",
    `Push notification database error: ${message}`,
    500,
    error
  );
}

function dataOrThrow(response, fallbackMessage) {
  if (response?.error) throw normalizePushDatabaseError(response.error, fallbackMessage);
  return response?.data;
}

function resolveSenderName(profile, conversation) {
  const displayName = compactText(profile?.displayName || profile?.userName, 60);
  if (displayName) return displayName;
  const email = String(
    profile?.email || conversation?.userEmail || conversation?.user_email || ""
  ).trim();
  if (email.includes("@")) {
    const localPart = compactText(email.split("@")[0], 60);
    if (localPart) return localPart;
  }
  return compactText(conversation?.userName || conversation?.user_name, 60) || "Trader";
}

function logPushFailure(label, error, logger) {
  try {
    if (typeof logger?.error === "function") {
      logger.error(label, error?.code || "", error?.message || error);
    }
  } catch {
  }
}

export function createPushNotificationService({
  getClient,
  getMessagingClient = null,
  sendMulticast = null,
  now = () => new Date(),
  logger = console,
} = {}) {
  function currentIso() {
    const value = typeof now === "function" ? now() : new Date();
    const date = value instanceof Date ? value : new Date(value);
    return (Number.isNaN(date.getTime()) ? new Date() : date).toISOString();
  }

  async function withPushDatabase(operation, fallbackMessage) {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof PushValidationError || error?.__adapterError) throw error;
      throw normalizePushDatabaseError(error, fallbackMessage);
    }
  }

  async function registerSubscription({
    userId,
    role,
    token,
    deviceLabel,
  } = {}) {
    const normalizedUserId = typeof userId === "string" ? userId.trim() : "";
    if (!normalizedUserId) {
      throw invalidPushInput("A signed-in user is required to enable notifications.");
    }
    const normalizedToken = normalizePushToken(token);
    const normalizedRole = normalizePushRole(role);
    const normalizedDeviceLabel = normalizePushDeviceLabel(deviceLabel);
    const updatedAt = currentIso();

    return withPushDatabase(async () => {
      const client = getClient();
      const response = await client
        .from(PUSH_SUBSCRIPTIONS_TABLE)
        .upsert({
          user_id: normalizedUserId,
          role: normalizedRole,
          fcm_token: normalizedToken,
          device_label: normalizedDeviceLabel,
          updated_at: updatedAt,
        }, { onConflict: "fcm_token" });
      dataOrThrow(response, "Could not save push notification settings.");
      return {
        ok: true,
        subscription: {
          userId: normalizedUserId,
          role: normalizedRole,
          deviceLabel: normalizedDeviceLabel,
          updatedAt,
        },
      };
    }, "Could not save push notification settings.");
  }

  async function removeSubscription({ userId, token } = {}) {
    const normalizedUserId = typeof userId === "string" ? userId.trim() : "";
    if (!normalizedUserId) {
      throw invalidPushInput("A signed-in user is required to update notifications.");
    }
    const normalizedToken = normalizePushToken(token);

    return withPushDatabase(async () => {
      const client = getClient();
      const response = await client
        .from(PUSH_SUBSCRIPTIONS_TABLE)
        .delete()
        .eq("fcm_token", normalizedToken)
        .eq("user_id", normalizedUserId);
      dataOrThrow(response, "Could not update push notification settings.");
      return { ok: true };
    }, "Could not update push notification settings.");
  }

  async function dispatchMulticast(tokens, payload) {
    if (typeof sendMulticast === "function") {
      return sendMulticast({ tokens, ...payload });
    }
    const messagingClient = typeof getMessagingClient === "function"
      ? getMessagingClient()
      : null;
    if (!messagingClient || typeof messagingClient.sendEachForMulticast !== "function") {
      const error = new Error("Firebase Cloud Messaging is not configured.");
      error.code = "messaging/not-configured";
      throw error;
    }
    return messagingClient.sendEachForMulticast({ tokens, ...payload });
  }

  async function deleteInvalidTokens(client, tokens, logLabel) {
    if (!tokens.length) return;
    try {
      const response = await client
        .from(PUSH_SUBSCRIPTIONS_TABLE)
        .delete()
        .in("fcm_token", tokens);
      if (response?.error) {
        logPushFailure(`${logLabel} subscription cleanup failed`, response.error, logger);
      }
    } catch (error) {
      logPushFailure(`${logLabel} subscription cleanup failed`, error, logger);
    }
  }

  async function deliverSupportPush({
    filterColumn,
    filterValue,
    payload,
    logLabel,
  }) {
    try {
      const client = getClient();
      const response = await client
        .from(PUSH_SUBSCRIPTIONS_TABLE)
        .select("fcm_token")
        .eq(filterColumn, filterValue);
      const rows = dataOrThrow(response, `Could not load ${logLabel} subscriptions.`) || [];
      const tokens = [...new Set(
        rows
          .map((row) => (typeof row?.fcm_token === "string" ? row.fcm_token.trim() : ""))
          .filter(Boolean)
      )];
      if (!tokens.length) {
        return { sentCount: 0, failedCount: 0, invalidTokenCount: 0, skipped: true };
      }

      let sentCount = 0;
      let failedCount = 0;
      const invalidTokens = new Set();

      for (const chunk of chunkTokens(tokens)) {
        let result;
        try {
          result = await dispatchMulticast(chunk, payload);
        } catch (error) {
          failedCount += chunk.length;
          logPushFailure(`${logLabel} push batch failed`, error, logger);
          continue;
        }
        sentCount += Number(result?.successCount) || 0;
        failedCount += Number(result?.failureCount) || 0;
        const responses = Array.isArray(result?.responses) ? result.responses : [];
        responses.forEach((entry, index) => {
          if (entry?.success) return;
          const code = String(entry?.error?.code || "");
          if (INVALID_FCM_TOKEN_CODES.has(code)) invalidTokens.add(chunk[index]);
        });
      }

      await deleteInvalidTokens(client, [...invalidTokens], logLabel);
      return {
        sentCount,
        failedCount,
        invalidTokenCount: invalidTokens.size,
        skipped: false,
      };
    } catch (error) {
      logPushFailure(`${logLabel} push failed`, error, logger);
      return { sentCount: 0, failedCount: 0, invalidTokenCount: 0, error: true };
    }
  }

  async function notifyAdminsOfUserMessage({
    conversation,
    message,
    userProfile,
  } = {}) {
    try {
      const conversationId = String(
        message?.conversationId || conversation?.id || ""
      ).trim();
      const payload = buildSupportPushPayload({
        recipientRole: "admin",
        conversationId,
        senderName: resolveSenderName(userProfile, conversation),
        body: message?.body || conversation?.lastMessagePreview || "",
      });
      return await deliverSupportPush({
        filterColumn: "role",
        filterValue: "admin",
        payload,
        logLabel: "Admin support message",
      });
    } catch (error) {
      logPushFailure("Admin support message push failed", error, logger);
      return { sentCount: 0, failedCount: 0, invalidTokenCount: 0, error: true };
    }
  }

  async function notifyUserOfAdminReply({ conversation, message } = {}) {
    try {
      const userId = String(conversation?.userId || conversation?.user_id || "").trim();
      if (!userId) {
        return { sentCount: 0, failedCount: 0, invalidTokenCount: 0, skipped: true };
      }
      const conversationId = String(
        conversation?.id || message?.conversationId || ""
      ).trim();
      const payload = buildSupportPushPayload({
        recipientRole: "user",
        conversationId,
        body: message?.body || conversation?.lastMessagePreview || "",
      });
      return await deliverSupportPush({
        filterColumn: "user_id",
        filterValue: userId,
        payload,
        logLabel: "User support reply",
      });
    } catch (error) {
      logPushFailure("User support reply push failed", error, logger);
      return { sentCount: 0, failedCount: 0, invalidTokenCount: 0, error: true };
    }
  }

  return {
    registerSubscription,
    removeSubscription,
    notifyAdminsOfUserMessage,
    notifyUserOfAdminReply,
  };
}
