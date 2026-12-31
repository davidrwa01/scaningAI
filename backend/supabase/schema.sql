-- SMART-KORAFX / scaningAI
-- Supabase PostgreSQL schema (idempotent)
--
-- Design notes:
-- * Every table keeps the canonical document payload in `data` (JSONB)
--   so response shapes and unknown/legacy fields are preserved exactly.
-- * Typed projection columns are maintained by BEFORE INSERT/UPDATE triggers
--   from `data`; the backend adapter only needs to write the primary/parent
--   keys plus `data`.
-- * User primary keys are Firebase Authentication UIDs, so existing Firebase
--   Auth sessions keep working without password resets.
-- * RLS is enabled on every table with no anon/authenticated policies because
--   the frontend never reads Supabase directly (Firebase Auth + backend API
--   only). The backend uses the service_role key, which bypasses RLS.

-- ---------------------------------------------------------------------------
-- Safe casting helpers for trigger-maintained typed columns
-- ---------------------------------------------------------------------------

create or replace function public.try_timestamptz(p_value text)
returns timestamptz
language plpgsql
stable
as $$
begin
  if p_value is null or btrim(p_value) = '' then
    return null;
  end if;
  return p_value::timestamptz;
exception
  when others then
    return null;
end;
$$;

create or replace function public.try_numeric(p_value text)
returns numeric
language plpgsql
stable
as $$
begin
  if p_value is null or btrim(p_value) = '' then
    return null;
  end if;
  return p_value::numeric;
exception
  when others then
    return null;
end;
$$;

create or replace function public.try_integer(p_value text)
returns integer
language plpgsql
stable
as $$
begin
  if p_value is null or btrim(p_value) = '' then
    return null;
  end if;
  return (p_value::numeric)::integer;
exception
  when others then
    return null;
end;
$$;

create or replace function public.try_bigint(p_value text)
returns bigint
language plpgsql
stable
as $$
begin
  if p_value is null or btrim(p_value) = '' then
    return null;
  end if;
  return (p_value::numeric)::bigint;
exception
  when others then
    return null;
end;
$$;

create or replace function public.try_boolean(p_value text)
returns boolean
language plpgsql
stable
as $$
begin
  if p_value is null or btrim(p_value) = '' then
    return null;
  end if;
  return p_value::boolean;
exception
  when others then
    return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- Collection: users (document ID = Firebase Auth UID)
create table if not exists public.users (
  firebase_uid text primary key,
  email text,
  display_name text,
  whatsapp_number text,
  role text,
  is_approved boolean,
  manual_access boolean,
  manual_access_previous_state jsonb,
  manual_access_granted_at timestamptz,
  manual_access_granted_by text,
  manual_access_revoked_at timestamptz,
  manual_access_revoked_by text,
  subscription_status text,
  subscription_expires_at timestamptz,
  billing_status text,
  active_plan_id text,
  active_plan_name text,
  pending_payment_request_id text,
  deletion_pending boolean,
  deletion_requested_at timestamptz,
  deletion_requested_by text,
  deleted boolean,
  suspended boolean,
  disabled boolean,
  status text,
  scan_count integer default 0,
  trial_scans_remaining integer not null default 1,
  has_used_trial_scan boolean not null default false,
  last_scan_at timestamptz,
  followup_reminder_at timestamptz,
  followup_reminder_status text,
  created_at timestamptz default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

alter table public.users add column if not exists whatsapp_number text;
alter table public.users add column if not exists trial_scans_remaining integer not null default 1;
alter table public.users add column if not exists has_used_trial_scan boolean not null default false;

-- Collection: paymentRequests
create table if not exists public.payment_requests (
  id text primary key,
  user_id text not null references public.users(firebase_uid) on delete cascade,
  user_email text,
  user_display_name text,
  plan_id text,
  plan_name text,
  plan_duration_days integer,
  amount_usd numeric,
  plan_amount_usd numeric,
  amount_entered numeric,
  currency text,
  amount_rwf numeric,
  fx_rate_used numeric,
  fx_updated_at timestamptz,
  fx_source text,
  fx_is_fallback boolean,
  payment_method_id text,
  payment_method text,
  payment_method_label text,
  payment_method_type text,
  recipient text,
  crypto_asset text,
  network text,
  ussd_code text,
  tx_id_or_reference text,
  reference_or_tx_id text,
  proof_mime_type text,
  proof_storage_path text,
  status text,
  rejection_reason text,
  reviewed_at timestamptz,
  reviewed_by jsonb,
  subscription_expires_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

-- Subcollection: users/{uid}/scans
create table if not exists public.scans (
  user_id text not null references public.users(firebase_uid) on delete cascade,
  id text not null,
  symbol text,
  timeframe text,
  trend text,
  bias text,
  confidence text,
  entry_zone text,
  stop_loss text,
  take_profit_1 text,
  take_profit_2 text,
  key_levels jsonb,
  patterns jsonb,
  reasoning text,
  mode text,
  resolution text,
  market_symbol text,
  display_symbol text,
  provider text,
  smc jsonb,
  top_down jsonb,
  analysis jsonb,
  candles jsonb,
  entry_alert jsonb,
  outcome text,
  outcome_checked_at timestamptz,
  outcome_reason text,
  created_at timestamptz default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb,
  primary key (user_id, id)
);

-- Subcollection: users/{uid}/subscriptionHistory (document ID = payment ID)
create table if not exists public.subscription_history (
  user_id text not null references public.users(firebase_uid) on delete cascade,
  id text not null,
  plan_id text,
  plan_name text,
  duration_days integer,
  amount_usd numeric,
  started_at timestamptz,
  subscription_expires_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb,
  primary key (user_id, id)
);

-- Collection: entryAlerts
create table if not exists public.entry_alerts (
  id text primary key,
  user_id text,
  user_email text,
  display_name text,
  scan_id text,
  mode text,
  market_symbol text,
  display_symbol text,
  resolution text,
  timeframe_label text,
  setup jsonb,
  risk_reward jsonb,
  status text,
  reason text,
  last_price numeric,
  triggered_at timestamptz,
  trigger_price numeric,
  trigger_candle_time bigint,
  last_checked_at timestamptz,
  email_status text,
  email_sent_at timestamptz,
  error text,
  created_at timestamptz default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

-- Collection: systemConfig
-- Documents: paymentSettings, subscriptionPlans, performanceMetrics
create table if not exists public.system_config (
  id text primary key,
  plans jsonb,
  asset text,
  email text,
  pay_id text,
  wallets jsonb,
  tracked_win_rate numeric,
  tracked_sample_size integer,
  tracked_win_rate_note text,
  average_risk_reward numeric,
  average_risk_reward_note text,
  average_scan_seconds numeric,
  average_scan_speed_note text,
  updated_by text,
  created_at timestamptz default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

-- Collection: settings (document: emailConfig)
create table if not exists public.settings (
  id text primary key,
  send_welcome_email boolean,
  send_admin_reg_alert boolean,
  send_followup_6h boolean,
  created_at timestamptz default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

-- Centralized site-wide settings. Single row keyed by id = 'global'; the config
-- JSONB document is managed by the backend Admin Site Settings API.
create table if not exists public.site_settings (
  id text primary key default 'global',
  config jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);

-- Collection: emailLogs
create table if not exists public.email_logs (
  id text primary key,
  workflow text,
  campaign_id text,
  user_id text,
  triggered_by_uid text,
  recipient_email text,
  subject text,
  body_text text,
  status text,
  attempted_at timestamptz,
  sent_at timestamptz,
  failed_at timestamptz,
  provider_message_id text,
  error text,
  created_at timestamptz default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

-- Collection: emailNotificationStates
create table if not exists public.email_notification_states (
  id text primary key,
  workflow text,
  user_id text,
  status text,
  attempts integer,
  first_attempt_at timestamptz,
  last_attempt_at timestamptz,
  lease_expires_at timestamptz,
  sent_at timestamptz,
  failed_at timestamptz,
  email_log_id text,
  provider_message_id text,
  error text,
  last_cutoff timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

-- Real-time support messaging: one thread per registered user.
create table if not exists public.support_conversations (
  id text primary key,
  user_id text not null unique,
  user_email text,
  user_name text,
  last_message_preview text,
  last_message_at timestamptz default now(),
  unread_for_admin integer not null default 0,
  unread_for_user integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.support_messages (
  id text primary key,
  conversation_id text not null references public.support_conversations(id) on delete cascade,
  sender_id text not null,
  sender_role text not null check (sender_role in ('user', 'admin')),
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  role text not null default 'user',
  fcm_token text not null unique,
  device_label text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- Fallback table for any unexpected or legacy collection path.
create table if not exists public.legacy_documents (
  collection_path text not null,
  doc_id text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (collection_path, doc_id)
);

-- ---------------------------------------------------------------------------
-- Indexes (commonly queried columns)
-- ---------------------------------------------------------------------------

create index if not exists idx_users_created_at on public.users (created_at desc);
create index if not exists idx_users_role on public.users (role);
create index if not exists idx_users_is_approved on public.users (is_approved);
create index if not exists idx_users_manual_access on public.users (manual_access);
create index if not exists idx_users_billing_status on public.users (billing_status);
create index if not exists idx_users_subscription_expires_at on public.users (subscription_expires_at);
create index if not exists idx_users_last_scan_at on public.users (last_scan_at);
create index if not exists idx_users_role_approved_expires on public.users (role, is_approved, subscription_expires_at);
create index if not exists idx_users_role_approved_manual on public.users (role, is_approved, manual_access);
create index if not exists idx_users_role_billing_status on public.users (role, billing_status);

create index if not exists idx_payment_requests_user_id on public.payment_requests (user_id);
create index if not exists idx_payment_requests_status on public.payment_requests (status);
create index if not exists idx_payment_requests_created_at on public.payment_requests (created_at desc);
create index if not exists idx_payment_requests_user_created_at on public.payment_requests (user_id, created_at desc);
create index if not exists idx_payment_requests_status_created_at on public.payment_requests (status, created_at desc);
create index if not exists idx_payment_requests_status_amount on public.payment_requests (status, amount_usd);
create index if not exists idx_payment_requests_user_status_created_at on public.payment_requests (user_id, status, created_at desc);

create index if not exists idx_scans_user_created_at on public.scans (user_id, created_at desc);
create index if not exists idx_scans_symbol on public.scans (symbol);
create index if not exists idx_scans_outcome on public.scans (outcome);
create index if not exists idx_scans_created_at on public.scans (created_at desc);
create index if not exists idx_scans_market_symbol on public.scans (market_symbol);

create index if not exists idx_subscription_history_user_id on public.subscription_history (user_id);

create index if not exists idx_entry_alerts_status on public.entry_alerts (status);
create index if not exists idx_entry_alerts_user_id on public.entry_alerts (user_id);
create index if not exists idx_entry_alerts_created_at on public.entry_alerts (created_at desc);
create index if not exists idx_entry_alerts_status_created_at on public.entry_alerts (status, created_at);

create index if not exists idx_support_conversations_last_message_at
  on public.support_conversations (last_message_at desc);
create index if not exists idx_support_messages_conversation_created_at
  on public.support_messages (conversation_id, created_at asc);
create index if not exists idx_push_subs_user_id
  on public.push_subscriptions (user_id);
create index if not exists idx_push_subs_role
  on public.push_subscriptions (role);

create index if not exists idx_email_logs_campaign_id on public.email_logs (campaign_id);
create index if not exists idx_email_logs_created_at on public.email_logs (created_at desc);
create index if not exists idx_email_logs_status on public.email_logs (status);
create index if not exists idx_email_logs_user_id on public.email_logs (user_id);

create index if not exists idx_email_notification_states_status on public.email_notification_states (status);

-- ---------------------------------------------------------------------------
-- Column projection triggers (data JSONB is the source of truth)
-- ---------------------------------------------------------------------------

create or replace function public.sync_users_columns()
returns trigger
language plpgsql
as $$
begin
  new.email := new.data->>'email';
  new.display_name := new.data->>'displayName';
  new.whatsapp_number := new.data->>'whatsappNumber';
  new.role := new.data->>'role';
  new.is_approved := public.try_boolean(new.data->>'isApproved');
  new.manual_access := public.try_boolean(new.data->>'manualAccess');
  new.manual_access_previous_state := new.data->'manualAccessPreviousState';
  new.manual_access_granted_at := public.try_timestamptz(new.data->>'manualAccessGrantedAt');
  new.manual_access_granted_by := new.data->>'manualAccessGrantedBy';
  new.manual_access_revoked_at := public.try_timestamptz(new.data->>'manualAccessRevokedAt');
  new.manual_access_revoked_by := new.data->>'manualAccessRevokedBy';
  new.subscription_status := new.data->>'subscriptionStatus';
  new.subscription_expires_at := public.try_timestamptz(new.data->>'subscriptionExpiresAt');
  new.billing_status := new.data->>'billingStatus';
  new.active_plan_id := new.data->>'activePlanId';
  new.active_plan_name := new.data->>'activePlanName';
  new.pending_payment_request_id := new.data->>'pendingPaymentRequestId';
  new.deletion_pending := public.try_boolean(new.data->>'deletionPending');
  new.deletion_requested_at := public.try_timestamptz(new.data->>'deletionRequestedAt');
  new.deletion_requested_by := new.data->>'deletionRequestedBy';
  new.deleted := public.try_boolean(new.data->>'deleted');
  new.suspended := public.try_boolean(new.data->>'suspended');
  new.disabled := public.try_boolean(new.data->>'disabled');
  new.status := new.data->>'status';
  new.scan_count := public.try_integer(new.data->>'scanCount');
  new.trial_scans_remaining := coalesce(public.try_integer(new.data->>'trialScansRemaining'), 0);
  new.has_used_trial_scan := coalesce(public.try_boolean(new.data->>'hasUsedTrialScan'), false);
  new.last_scan_at := public.try_timestamptz(new.data->>'lastScanAt');
  new.followup_reminder_at := public.try_timestamptz(new.data->>'followupReminderAt');
  new.followup_reminder_status := new.data->>'followupReminderStatus';
  new.created_at := coalesce(public.try_timestamptz(new.data->>'createdAt'), new.created_at, now());
  new.updated_at := coalesce(public.try_timestamptz(new.data->>'updatedAt'), now());
  return new;
end;
$$;

drop trigger if exists trg_users_sync_columns on public.users;
create trigger trg_users_sync_columns
before insert or update on public.users
for each row execute function public.sync_users_columns();

create or replace function public.sync_payment_requests_columns()
returns trigger
language plpgsql
as $$
begin
  new.user_id := new.data->>'userId';
  new.user_email := new.data->>'userEmail';
  new.user_display_name := new.data->>'userDisplayName';
  new.plan_id := new.data->>'planId';
  new.plan_name := new.data->>'planName';
  new.plan_duration_days := public.try_integer(new.data->>'planDurationDays');
  new.amount_usd := public.try_numeric(new.data->>'amountUsd');
  new.plan_amount_usd := public.try_numeric(new.data->>'planAmountUsd');
  new.amount_entered := public.try_numeric(new.data->>'amountEntered');
  new.currency := new.data->>'currency';
  new.amount_rwf := public.try_numeric(new.data->>'amountRwf');
  new.fx_rate_used := public.try_numeric(new.data->>'fxRateUsed');
  new.fx_updated_at := public.try_timestamptz(new.data->>'fxUpdatedAt');
  new.fx_source := new.data->>'fxSource';
  new.fx_is_fallback := public.try_boolean(new.data->>'fxIsFallback');
  new.payment_method_id := new.data->>'paymentMethodId';
  new.payment_method := new.data->>'paymentMethod';
  new.payment_method_label := new.data->>'paymentMethodLabel';
  new.payment_method_type := new.data->>'paymentMethodType';
  new.recipient := new.data->>'recipient';
  new.crypto_asset := new.data->>'cryptoAsset';
  new.network := new.data->>'network';
  new.ussd_code := new.data->>'ussdCode';
  new.tx_id_or_reference := new.data->>'txIdOrReference';
  new.reference_or_tx_id := new.data->>'referenceOrTxId';
  new.proof_mime_type := new.data->>'proofMimeType';
  new.proof_storage_path := new.data->>'proofStoragePath';
  new.status := new.data->>'status';
  new.rejection_reason := new.data->>'rejectionReason';
  new.reviewed_at := public.try_timestamptz(new.data->>'reviewedAt');
  new.reviewed_by := new.data->'reviewedBy';
  new.subscription_expires_at := public.try_timestamptz(new.data->>'subscriptionExpiresAt');
  new.created_at := coalesce(public.try_timestamptz(new.data->>'createdAt'), new.created_at, now());
  new.updated_at := coalesce(public.try_timestamptz(new.data->>'updatedAt'), now());
  return new;
end;
$$;

drop trigger if exists trg_payment_requests_sync_columns on public.payment_requests;
create trigger trg_payment_requests_sync_columns
before insert or update on public.payment_requests
for each row execute function public.sync_payment_requests_columns();

create or replace function public.sync_scans_columns()
returns trigger
language plpgsql
as $$
begin
  new.symbol := new.data->>'symbol';
  new.timeframe := new.data->>'timeframe';
  new.trend := new.data->>'trend';
  new.bias := new.data->>'bias';
  new.confidence := new.data->>'confidence';
  new.entry_zone := new.data->>'entryZone';
  new.stop_loss := new.data->>'stopLoss';
  new.take_profit_1 := new.data->>'takeProfit1';
  new.take_profit_2 := new.data->>'takeProfit2';
  new.key_levels := new.data->'keyLevels';
  new.patterns := new.data->'patterns';
  new.reasoning := new.data->>'reasoning';
  new.mode := new.data->>'mode';
  new.resolution := new.data->>'resolution';
  new.market_symbol := new.data->>'marketSymbol';
  new.display_symbol := new.data->>'displaySymbol';
  new.provider := new.data->>'provider';
  new.smc := new.data->'smc';
  new.top_down := new.data->'topDown';
  new.analysis := new.data->'analysis';
  new.candles := new.data->'candles';
  new.entry_alert := new.data->'entryAlert';
  new.outcome := new.data->>'outcome';
  new.outcome_checked_at := public.try_timestamptz(new.data->>'outcomeCheckedAt');
  new.outcome_reason := new.data->>'outcomeReason';
  new.created_at := coalesce(public.try_timestamptz(new.data->>'createdAt'), new.created_at, now());
  new.updated_at := coalesce(public.try_timestamptz(new.data->>'updatedAt'), now());
  return new;
end;
$$;

drop trigger if exists trg_scans_sync_columns on public.scans;
create trigger trg_scans_sync_columns
before insert or update on public.scans
for each row execute function public.sync_scans_columns();

create or replace function public.sync_subscription_history_columns()
returns trigger
language plpgsql
as $$
begin
  new.plan_id := new.data->>'planId';
  new.plan_name := new.data->>'planName';
  new.duration_days := public.try_integer(new.data->>'durationDays');
  new.amount_usd := public.try_numeric(new.data->>'amountUsd');
  new.started_at := public.try_timestamptz(new.data->>'startedAt');
  new.subscription_expires_at := public.try_timestamptz(new.data->>'subscriptionExpiresAt');
  new.reviewed_at := public.try_timestamptz(new.data->>'reviewedAt');
  new.reviewed_by := new.data->'reviewedBy';
  new.created_at := coalesce(public.try_timestamptz(new.data->>'createdAt'), new.created_at, now());
  new.updated_at := coalesce(public.try_timestamptz(new.data->>'updatedAt'), now());
  return new;
end;
$$;

drop trigger if exists trg_subscription_history_sync_columns on public.subscription_history;
create trigger trg_subscription_history_sync_columns
before insert or update on public.subscription_history
for each row execute function public.sync_subscription_history_columns();

create or replace function public.sync_entry_alerts_columns()
returns trigger
language plpgsql
as $$
begin
  new.user_id := new.data->>'userId';
  new.user_email := new.data->>'userEmail';
  new.display_name := new.data->>'displayName';
  new.scan_id := new.data->>'scanId';
  new.mode := new.data->>'mode';
  new.market_symbol := new.data->>'marketSymbol';
  new.display_symbol := new.data->>'displaySymbol';
  new.resolution := new.data->>'resolution';
  new.timeframe_label := new.data->>'timeframeLabel';
  new.setup := new.data->'setup';
  new.risk_reward := new.data->'riskReward';
  new.status := new.data->>'status';
  new.reason := new.data->>'reason';
  new.last_price := public.try_numeric(new.data->>'lastPrice');
  new.triggered_at := public.try_timestamptz(new.data->>'triggeredAt');
  new.trigger_price := public.try_numeric(new.data->>'triggerPrice');
  new.trigger_candle_time := public.try_bigint(new.data->>'triggerCandleTime');
  new.last_checked_at := public.try_timestamptz(new.data->>'lastCheckedAt');
  new.email_status := new.data->>'emailStatus';
  new.email_sent_at := public.try_timestamptz(new.data->>'emailSentAt');
  new.error := new.data->>'error';
  new.created_at := coalesce(public.try_timestamptz(new.data->>'createdAt'), new.created_at, now());
  new.updated_at := coalesce(public.try_timestamptz(new.data->>'updatedAt'), now());
  return new;
end;
$$;

drop trigger if exists trg_entry_alerts_sync_columns on public.entry_alerts;
create trigger trg_entry_alerts_sync_columns
before insert or update on public.entry_alerts
for each row execute function public.sync_entry_alerts_columns();

create or replace function public.sync_system_config_columns()
returns trigger
language plpgsql
as $$
begin
  new.plans := new.data->'plans';
  new.asset := new.data->>'asset';
  new.email := new.data->>'email';
  new.pay_id := new.data->>'payId';
  new.wallets := new.data->'wallets';
  new.tracked_win_rate := public.try_numeric(new.data->>'trackedWinRate');
  new.tracked_sample_size := public.try_integer(new.data->>'trackedSampleSize');
  new.tracked_win_rate_note := new.data->>'trackedWinRateNote';
  new.average_risk_reward := public.try_numeric(new.data->>'averageRiskReward');
  new.average_risk_reward_note := new.data->>'averageRiskRewardNote';
  new.average_scan_seconds := public.try_numeric(new.data->>'averageScanSeconds');
  new.average_scan_speed_note := new.data->>'averageScanSpeedNote';
  new.updated_by := new.data->>'updatedBy';
  new.created_at := coalesce(public.try_timestamptz(new.data->>'createdAt'), new.created_at, now());
  new.updated_at := coalesce(public.try_timestamptz(new.data->>'updatedAt'), now());
  return new;
end;
$$;

drop trigger if exists trg_system_config_sync_columns on public.system_config;
create trigger trg_system_config_sync_columns
before insert or update on public.system_config
for each row execute function public.sync_system_config_columns();

create or replace function public.sync_settings_columns()
returns trigger
language plpgsql
as $$
begin
  new.send_welcome_email := public.try_boolean(new.data->>'sendWelcomeEmail');
  new.send_admin_reg_alert := public.try_boolean(new.data->>'sendAdminRegAlert');
  new.send_followup_6h := public.try_boolean(new.data->>'sendFollowup6h');
  new.created_at := coalesce(public.try_timestamptz(new.data->>'createdAt'), new.created_at, now());
  new.updated_at := coalesce(public.try_timestamptz(new.data->>'updatedAt'), now());
  return new;
end;
$$;

drop trigger if exists trg_settings_sync_columns on public.settings;
create trigger trg_settings_sync_columns
before insert or update on public.settings
for each row execute function public.sync_settings_columns();

create or replace function public.sync_email_logs_columns()
returns trigger
language plpgsql
as $$
begin
  new.workflow := new.data->>'workflow';
  new.campaign_id := new.data->>'campaignId';
  new.user_id := new.data->>'userId';
  new.triggered_by_uid := new.data->>'triggeredByUid';
  new.recipient_email := new.data->>'recipientEmail';
  new.subject := new.data->>'subject';
  new.body_text := new.data->>'text';
  new.status := new.data->>'status';
  new.attempted_at := public.try_timestamptz(new.data->>'attemptedAt');
  new.sent_at := public.try_timestamptz(new.data->>'sentAt');
  new.failed_at := public.try_timestamptz(new.data->>'failedAt');
  new.provider_message_id := new.data->>'providerMessageId';
  new.error := new.data->>'error';
  new.created_at := coalesce(public.try_timestamptz(new.data->>'createdAt'), new.created_at, now());
  new.updated_at := coalesce(public.try_timestamptz(new.data->>'updatedAt'), now());
  return new;
end;
$$;

drop trigger if exists trg_email_logs_sync_columns on public.email_logs;
create trigger trg_email_logs_sync_columns
before insert or update on public.email_logs
for each row execute function public.sync_email_logs_columns();

create or replace function public.sync_email_notification_states_columns()
returns trigger
language plpgsql
as $$
begin
  new.workflow := new.data->>'workflow';
  new.user_id := new.data->>'userId';
  new.status := new.data->>'status';
  new.attempts := public.try_integer(new.data->>'attempts');
  new.first_attempt_at := public.try_timestamptz(new.data->>'firstAttemptAt');
  new.last_attempt_at := public.try_timestamptz(new.data->>'lastAttemptAt');
  new.lease_expires_at := public.try_timestamptz(new.data->>'leaseExpiresAt');
  new.sent_at := public.try_timestamptz(new.data->>'sentAt');
  new.failed_at := public.try_timestamptz(new.data->>'failedAt');
  new.email_log_id := new.data->>'emailLogId';
  new.provider_message_id := new.data->>'providerMessageId';
  new.error := new.data->>'error';
  new.last_cutoff := public.try_timestamptz(new.data->>'lastCutoff');
  new.created_at := coalesce(public.try_timestamptz(new.data->>'createdAt'), new.created_at, now());
  new.updated_at := coalesce(public.try_timestamptz(new.data->>'updatedAt'), now());
  return new;
end;
$$;

drop trigger if exists trg_email_notification_states_sync_columns on public.email_notification_states;
create trigger trg_email_notification_states_sync_columns
before insert or update on public.email_notification_states
for each row execute function public.sync_email_notification_states_columns();

-- ---------------------------------------------------------------------------
-- Atomic scan counter increment (used by the Supabase adapter)
-- ---------------------------------------------------------------------------

create or replace function public.increment_user_scan_count(p_firebase_uid text, p_last_scan_at text)
returns boolean
language plpgsql
as $$
declare
  affected integer;
begin
  update public.users
  set data = jsonb_set(
    jsonb_set(
      coalesce(data, '{}'::jsonb),
      '{scanCount}',
      to_jsonb(coalesce(public.try_integer(data->>'scanCount'), 0) + 1),
      true
    ),
    '{lastScanAt}',
    to_jsonb(p_last_scan_at),
    true
  )
  where firebase_uid = p_firebase_uid;

  get diagnostics affected = row_count;
  return affected > 0;
end;
$$;

-- ---------------------------------------------------------------------------
-- Atomic one-time free trial scan claim (used by the Supabase adapter)
-- ---------------------------------------------------------------------------

create or replace function public.claim_free_trial_scan(p_firebase_uid text)
returns boolean
language plpgsql
as $$
declare
  affected integer;
begin
  update public.users
  set data = jsonb_set(
    jsonb_set(
      jsonb_set(
        coalesce(data, '{}'::jsonb),
        '{trialScansRemaining}',
        '0'::jsonb,
        true
      ),
      '{hasUsedTrialScan}',
      'true'::jsonb,
      true
    ),
    '{updatedAt}',
    to_jsonb(to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
    true
  )
  where firebase_uid = p_firebase_uid
    and coalesce(data->>'role', '') = 'user'
    and coalesce(public.try_boolean(data->>'deletionPending'), false) = false
    and not (
      coalesce(public.try_boolean(data->>'isApproved'), false)
      and (
        coalesce(public.try_boolean(data->>'manualAccess'), false)
        or coalesce(public.try_timestamptz(data->>'subscriptionExpiresAt'), to_timestamp(0)) > now()
      )
    )
    and coalesce(public.try_boolean(data->>'hasUsedTrialScan'), false) = false
    and coalesce(public.try_integer(data->>'trialScansRemaining'), 0) > 0;

  get diagnostics affected = row_count;
  return affected > 0;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.users enable row level security;
alter table public.payment_requests enable row level security;
alter table public.scans enable row level security;
alter table public.subscription_history enable row level security;
alter table public.entry_alerts enable row level security;
alter table public.system_config enable row level security;
alter table public.settings enable row level security;
alter table public.site_settings enable row level security;
alter table public.email_logs enable row level security;
alter table public.email_notification_states enable row level security;
alter table public.support_conversations enable row level security;
alter table public.support_messages enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.legacy_documents enable row level security;

revoke all on function public.increment_user_scan_count(text, text) from public, anon, authenticated;
grant execute on function public.increment_user_scan_count(text, text) to service_role;

revoke all on function public.claim_free_trial_scan(text) from public, anon, authenticated;
grant execute on function public.claim_free_trial_scan(text) to service_role;

-- No anon/authenticated policies are created on purpose. Frontend clients do
-- not query Supabase directly; only the backend API (service_role) does.

-- Optional one-time backfill: grant 1 free trial scan to existing non-subscribed
-- users who do not yet have trial fields. Review before running in SQL Editor.
-- update public.users
-- set data = jsonb_set(
--   jsonb_set(coalesce(data, '{}'::jsonb), '{trialScansRemaining}', '1'::jsonb, true),
--   '{hasUsedTrialScan}',
--   'false'::jsonb,
--   true
-- )
-- where coalesce(data->>'role', '') = 'user'
--   and coalesce(public.try_boolean(data->>'deletionPending'), false) = false
--   and not (
--     coalesce(public.try_boolean(data->>'isApproved'), false)
--     and (
--       coalesce(public.try_boolean(data->>'manualAccess'), false)
--       or coalesce(public.try_timestamptz(data->>'subscriptionExpiresAt'), to_timestamp(0)) > now()
--     )
--   )
--   and not (coalesce(data, '{}'::jsonb) ? 'trialScansRemaining');
