// Maps application collection names and camelCase document fields to Supabase
// PostgreSQL tables/columns. `data` (JSONB) remains the canonical document
// payload; triggers maintain the typed projection columns in PostgreSQL.

const USERS = {
  table: "users",
  idColumn: "firebase_uid",
  pkColumns: ["firebase_uid"],
  parentColumn: null,
  fieldColumns: {
    uid: "firebase_uid",
    email: "email",
    displayName: "display_name",
    whatsappNumber: "whatsapp_number",
    fcmToken: "fcm_token",
    role: "role",
    isApproved: "is_approved",
    manualAccess: "manual_access",
    subscriptionStatus: "subscription_status",
    subscriptionExpiresAt: "subscription_expires_at",
    billingStatus: "billing_status",
    activePlanId: "active_plan_id",
    activePlanName: "active_plan_name",
    pendingPaymentRequestId: "pending_payment_request_id",
    deletionPending: "deletion_pending",
    deleted: "deleted",
    suspended: "suspended",
    disabled: "disabled",
    status: "status",
    scanCount: "scan_count",
    lastScanAt: "last_scan_at",
    followupReminderAt: "followup_reminder_at",
    followupReminderStatus: "followup_reminder_status",
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
};

const PAYMENT_REQUESTS = {
  table: "payment_requests",
  idColumn: "id",
  pkColumns: ["id"],
  parentColumn: null,
  fieldColumns: {
    userId: "user_id",
    userEmail: "user_email",
    userDisplayName: "user_display_name",
    planId: "plan_id",
    planName: "plan_name",
    planDurationDays: "plan_duration_days",
    amountUsd: "amount_usd",
    planAmountUsd: "plan_amount_usd",
    amountEntered: "amount_entered",
    currency: "currency",
    amountRwf: "amount_rwf",
    fxRateUsed: "fx_rate_used",
    fxUpdatedAt: "fx_updated_at",
    fxSource: "fx_source",
    fxIsFallback: "fx_is_fallback",
    paymentMethodId: "payment_method_id",
    paymentMethod: "payment_method",
    paymentMethodLabel: "payment_method_label",
    paymentMethodType: "payment_method_type",
    recipient: "recipient",
    cryptoAsset: "crypto_asset",
    network: "network",
    ussdCode: "ussd_code",
    txIdOrReference: "tx_id_or_reference",
    referenceOrTxId: "reference_or_tx_id",
    proofMimeType: "proof_mime_type",
    proofStoragePath: "proof_storage_path",
    status: "status",
    rejectionReason: "rejection_reason",
    reviewedAt: "reviewed_at",
    reviewedBy: "reviewed_by",
    subscriptionExpiresAt: "subscription_expires_at",
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
};

const SCANS = {
  table: "scans",
  idColumn: "id",
  pkColumns: ["user_id", "id"],
  parentColumn: "user_id",
  fieldColumns: {
    userId: "user_id",
    symbol: "symbol",
    timeframe: "timeframe",
    trend: "trend",
    bias: "bias",
    confidence: "confidence",
    entryZone: "entry_zone",
    stopLoss: "stop_loss",
    takeProfit1: "take_profit_1",
    takeProfit2: "take_profit_2",
    reasoning: "reasoning",
    mode: "mode",
    resolution: "resolution",
    marketSymbol: "market_symbol",
    displaySymbol: "display_symbol",
    provider: "provider",
    outcome: "outcome",
    outcomeCheckedAt: "outcome_checked_at",
    outcomeReason: "outcome_reason",
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
};

const SUBSCRIPTION_HISTORY = {
  table: "subscription_history",
  idColumn: "id",
  pkColumns: ["user_id", "id"],
  parentColumn: "user_id",
  fieldColumns: {
    userId: "user_id",
    planId: "plan_id",
    planName: "plan_name",
    durationDays: "duration_days",
    amountUsd: "amount_usd",
    startedAt: "started_at",
    subscriptionExpiresAt: "subscription_expires_at",
    reviewedAt: "reviewed_at",
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
};

const ENTRY_ALERTS = {
  table: "entry_alerts",
  idColumn: "id",
  pkColumns: ["id"],
  parentColumn: null,
  fieldColumns: {
    userId: "user_id",
    userEmail: "user_email",
    displayName: "display_name",
    scanId: "scan_id",
    mode: "mode",
    marketSymbol: "market_symbol",
    displaySymbol: "display_symbol",
    resolution: "resolution",
    timeframeLabel: "timeframe_label",
    status: "status",
    reason: "reason",
    lastPrice: "last_price",
    triggeredAt: "triggered_at",
    triggerPrice: "trigger_price",
    triggerCandleTime: "trigger_candle_time",
    lastCheckedAt: "last_checked_at",
    emailStatus: "email_status",
    emailSentAt: "email_sent_at",
    error: "error",
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
};

const SYSTEM_CONFIG = {
  table: "system_config",
  idColumn: "id",
  pkColumns: ["id"],
  parentColumn: null,
  fieldColumns: {
    asset: "asset",
    email: "email",
    payId: "pay_id",
    updatedBy: "updated_by",
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
};

const SETTINGS = {
  table: "settings",
  idColumn: "id",
  pkColumns: ["id"],
  parentColumn: null,
  fieldColumns: {
    sendWelcomeEmail: "send_welcome_email",
    sendAdminRegAlert: "send_admin_reg_alert",
    sendFollowup6h: "send_followup_6h",
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
};

const EMAIL_LOGS = {
  table: "email_logs",
  idColumn: "id",
  pkColumns: ["id"],
  parentColumn: null,
  fieldColumns: {
    workflow: "workflow",
    campaignId: "campaign_id",
    userId: "user_id",
    triggeredByUid: "triggered_by_uid",
    recipientEmail: "recipient_email",
    subject: "subject",
    status: "status",
    attemptedAt: "attempted_at",
    sentAt: "sent_at",
    failedAt: "failed_at",
    providerMessageId: "provider_message_id",
    error: "error",
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
};

const EMAIL_NOTIFICATION_STATES = {
  table: "email_notification_states",
  idColumn: "id",
  pkColumns: ["id"],
  parentColumn: null,
  fieldColumns: {
    workflow: "workflow",
    userId: "user_id",
    status: "status",
    attempts: "attempts",
    firstAttemptAt: "first_attempt_at",
    lastAttemptAt: "last_attempt_at",
    leaseExpiresAt: "lease_expires_at",
    sentAt: "sent_at",
    failedAt: "failed_at",
    emailLogId: "email_log_id",
    providerMessageId: "provider_message_id",
    error: "error",
    lastCutoff: "last_cutoff",
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
};

const NOTIFICATIONS = {
  table: "notifications",
  idColumn: "id",
  pkColumns: ["id"],
  parentColumn: null,
  fieldColumns: {
    title: "title",
    message: "message",
    audience: "audience",
    targetUserId: "target_user_id",
    actionUrl: "action_url",
    sentCount: "sent_count",
    failedCount: "failed_count",
    createdBy: "created_by",
    createdAt: "created_at",
  },
};

const LEGACY_DOCUMENTS = {
  table: "legacy_documents",
  idColumn: "doc_id",
  pkColumns: ["collection_path", "doc_id"],
  parentColumn: null,
  fieldColumns: {
    collectionPath: "collection_path",
    docId: "doc_id",
    createdAt: "created_at",
  },
};

export const TABLES = Object.freeze({
  users: USERS,
  paymentRequests: PAYMENT_REQUESTS,
  scans: SCANS,
  subscriptionHistory: SUBSCRIPTION_HISTORY,
  entryAlerts: ENTRY_ALERTS,
  systemConfig: SYSTEM_CONFIG,
  settings: SETTINGS,
  emailLogs: EMAIL_LOGS,
  emailNotificationStates: EMAIL_NOTIFICATION_STATES,
  notifications: NOTIFICATIONS,
  legacyDocuments: LEGACY_DOCUMENTS,
});

export const TOP_LEVEL_COLLECTIONS = Object.freeze({
  users: USERS,
  paymentRequests: PAYMENT_REQUESTS,
  entryAlerts: ENTRY_ALERTS,
  systemConfig: SYSTEM_CONFIG,
  settings: SETTINGS,
  emailLogs: EMAIL_LOGS,
  emailNotificationStates: EMAIL_NOTIFICATION_STATES,
  notifications: NOTIFICATIONS,
});

export const SUBCOLLECTIONS = Object.freeze({
  scans: SCANS,
  subscriptionHistory: SUBSCRIPTION_HISTORY,
});

export const COLLECTION_TABLE_NAMES = Object.freeze({
  users: "users",
  paymentRequests: "payment_requests",
  entryAlerts: "entry_alerts",
  systemConfig: "system_config",
  settings: "settings",
  emailLogs: "email_logs",
  emailNotificationStates: "email_notification_states",
  notifications: "notifications",
});

export function resolveCollectionPath(segments) {
  if (!Array.isArray(segments) || !segments.length) {
    throw new Error("A collection path is required.");
  }
  if (segments.length === 1) {
    const config = TOP_LEVEL_COLLECTIONS[segments[0]];
    if (!config) {
      const error = new Error(`Unsupported database collection: ${segments[0]}`);
      error.code = "UNSUPPORTED_COLLECTION";
      throw error;
    }
    return { config, parentUserId: null };
  }
  if (segments[0] === "users" && segments.length === 3) {
    const config = SUBCOLLECTIONS[segments[2]];
    if (config) {
      return { config, parentUserId: String(segments[1]) };
    }
  }
  const error = new Error(`Unsupported database collection path: ${segments.join("/")}`);
  error.code = "UNSUPPORTED_COLLECTION";
  throw error;
}

export function resolveFieldColumn(config, field) {
  if (!config) return null;
  if (Object.prototype.hasOwnProperty.call(config.fieldColumns, field)) {
    return config.fieldColumns[field];
  }
  return null;
}
