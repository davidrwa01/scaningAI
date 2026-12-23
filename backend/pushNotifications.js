import { FieldValue } from "./db/supabaseClient.js";
import { messaging } from "./firebaseAdmin.js";

export const PUSH_AUDIENCES = Object.freeze(new Set(["all", "active", "expired", "none", "single"]));
export const MAX_PUSH_TOKENS_PER_BATCH = 500;
export const MAX_PUSH_TOKEN_LENGTH = 4096;
export const MAX_PUSH_TITLE_LENGTH = 120;
export const MAX_PUSH_MESSAGE_LENGTH = 1000;
export const MAX_PUSH_ACTION_URL_LENGTH = 500;

const INVALID_TOKEN_ERROR_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "registration-token-not-registered",
  "invalid-registration-token",
]);

export function normalizePushActionUrl(value) {
  if (value === undefined || value === null) return "/";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return "/";
  if (trimmed.length > MAX_PUSH_ACTION_URL_LENGTH) return null;
  if (trimmed.startsWith("/")) {
    return trimmed.startsWith("//") ? null : trimmed;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol === "http:" || url.protocol === "https:") return url.href;
  } catch {
    return null;
  }
  return null;
}

export function buildPushPayload({ title, message, actionUrl }) {
  return {
    notification: {
      title,
      body: message,
    },
    data: {
      url: actionUrl,
    },
    webpush: {
      notification: {
        icon: "/favicon.ico",
        badge: "/favicon.ico",
      },
      fcmOptions: {
        link: actionUrl,
      },
    },
  };
}

export function chunkTokens(tokens, size = MAX_PUSH_TOKENS_PER_BATCH) {
  const chunks = [];
  for (let index = 0; index < tokens.length; index += size) {
    chunks.push(tokens.slice(index, index + size));
  }
  return chunks;
}

export async function sendPushMulticastChunked(tokens, payload) {
  let sentCount = 0;
  let failedCount = 0;
  const invalidTokens = new Set();

  for (const chunk of chunkTokens(tokens)) {
    const response = await messaging.sendEachForMulticast({
      tokens: chunk,
      ...payload,
    });
    sentCount += response.successCount || 0;
    failedCount += response.failureCount || 0;
    response.responses.forEach((result, index) => {
      if (result.success) return;
      const code = String(result.error?.code || "");
      if (INVALID_TOKEN_ERROR_CODES.has(code)) invalidTokens.add(chunk[index]);
    });
  }

  return { sentCount, failedCount, invalidTokens: [...invalidTokens] };
}

export async function clearInvalidPushTokens(db, recipients, invalidTokens, updatedAt) {
  if (!invalidTokens.length) return;
  const invalidSet = new Set(invalidTokens);
  const uidsByToken = new Map();
  for (const recipient of recipients) {
    if (!invalidSet.has(recipient.token)) continue;
    if (!uidsByToken.has(recipient.token)) uidsByToken.set(recipient.token, new Set());
    uidsByToken.get(recipient.token).add(recipient.uid);
  }

  const operations = [];
  for (const uidSet of uidsByToken.values()) {
    for (const uid of uidSet) {
      operations.push(
        db.collection("users").doc(uid).update({
          fcmToken: FieldValue.delete(),
          updatedAt,
        }).catch((error) => {
          console.error("Could not clear invalid push token:", error?.code || "", error?.message || error);
        })
      );
    }
  }
  await Promise.all(operations);
}

export function serializePushNotification(document) {
  const data = document.data() || {};
  const sentCount = Number(data.sentCount);
  const failedCount = Number(data.failedCount);
  return {
    id: document.id,
    title: typeof data.title === "string" ? data.title : "",
    message: typeof data.message === "string" ? data.message : "",
    audience: typeof data.audience === "string" ? data.audience : "all",
    targetUserId: typeof data.targetUserId === "string" ? data.targetUserId : "",
    actionUrl: typeof data.actionUrl === "string" ? data.actionUrl : "/",
    sentCount: Number.isFinite(sentCount) ? sentCount : 0,
    failedCount: Number.isFinite(failedCount) ? failedCount : 0,
    createdBy: typeof data.createdBy === "string" ? data.createdBy : "",
    createdAt: typeof data.createdAt === "string" ? data.createdAt : "",
  };
}
