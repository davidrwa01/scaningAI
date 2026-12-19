# SMART-KORAFX Manual Subscription Payments

This feature accepts manually reviewed Binance payments. It does not call Binance, verify a transfer automatically, or grant access on submission. A user receives or extends scanning access only after an administrator approves the request.

Admins can grant separate, unpaid tester access from **Admin tools → User control**. Tester access remains active until an admin revokes it and is excluded from paid revenue because it creates no approved payment record.

## Plan configuration

The backend is authoritative for plan IDs, duration, and price. Defaults are:

| Plan ID | Plan | Duration | Price USD |
| --- | --- | ---: | ---: |
| `1-month` | 1-Month Standard | 30 days | $19.99 |
| `7-day` | 7-Day Sprint Pass | 7 days | $7.99 |
| `3-month` | 3-Month Trader | 90 days | $49.99 |
| `6-month` | 6-Month Pro | 180 days | $89.99 |

To customize, set `SUBSCRIPTION_PLANS_JSON` in the backend environment to a JSON array, for example:

```json
[
  { "id": "1-month", "name": "1-Month Standard", "days": 30, "priceUsd": 19.99 },
  { "id": "3-month", "name": "3-Month Trader", "days": 90, "priceUsd": 49.99 }
]
```

IDs must be unique lowercase letters/numbers/hyphens, durations must be 1–3650 days, and prices must be positive USD values. The effective monthly rate shown in the UI is calculated from price and duration.

The current scanner remains synchronous and does not have a priority queue. Plan tiers change price/duration and access period only; do not advertise priority processing until a separate queue scheduler is implemented.

Admins can also edit prices, durations, names, and enabled status in **Admin Tools → Subscription settings**. Saved admin settings in Supabase (`system_config` / `subscriptionPlans`) override `SUBSCRIPTION_PLANS_JSON`; at least one plan must remain enabled. New checkouts use the current configured values. Payment requests already submitted retain the plan amount and duration recorded at submission.

## Public performance metrics

Admins can publish the tracked setup win rate, its sample size and method note, average risk-to-reward, and average scan speed in **Admin Tools → Performance metrics**. Values are stored in Supabase in the `system_config` document `performanceMetrics` and are read by the Landing Page through `GET /api/performance-metrics`. Publishing a win rate requires both a positive sample size and a method note. Use **Clear published metrics** to remove all displayed values; the Landing Page then returns to its “Not published” state. Publish only verified historical figures with a clearly stated method; results do not guarantee future outcomes.

## Backend environment (local `backend/.env` and Render)

Set these in Render's backend service environment settings. Do not commit credentials or real recipient values to Git.

| Variable | Required | Purpose |
| --- | --- | --- |
| `BINANCE_PAYMENT_EMAIL` | Optional fallback | Binance email recipient shown to signed-in users when admin settings have not been saved. |
| `BINANCE_PAY_ID` | Optional fallback | Binance Pay ID shown to signed-in users when admin settings have not been saved. |
| `BINANCE_PAYMENT_ASSET` | No; defaults to `USDT` | Asset label for Binance email/Pay ID payments. |
| `BINANCE_WALLET_ADDRESS` | Optional wallet method | Single on-chain destination; configure together with `BINANCE_NETWORK`. |
| `BINANCE_NETWORK` | Required with wallet address | Exact network name shown beside the wallet recipient. |
| `BINANCE_WALLET_ADDRESSES_JSON` | No | JSON array of on-chain recipients. Each item requires `asset`, `network`, and `address`, e.g. `[{"asset":"USDT","network":"BEP20","address":"YOUR_PUBLIC_WALLET_ADDRESS"}]`. |
| `BINANCE_PAYMENT_WARNING` | No | Optional replacement for the warning reminding users to select the exact network. |
| `SUBSCRIPTION_PLANS_JSON` | No | Optional backend-authoritative plan list; see the example above. |
| `LOCAL_PAYMENT_METHODS_JSON` | No | Optional JSON array configuring local payment methods, instructions, USSD codes, and per-plan suggested amounts. When omitted, the built-in MTN MoMo method is enabled. |
| `FX_API_URL` | No | Optional USD-base FX endpoint returning an `{"rates":{"RWF":...}}` field. Defaults to `https://open.er-api.com/v6/latest/USD`. |

Example `LOCAL_PAYMENT_METHODS_JSON` for MTN Mobile Money:

```json
[
  {
    "id": "mtn-momo-rw",
    "label": "MTN Mobile Money (Rwanda)",
    "paymentMethod": "MTN MoMo (*182*8*1*583894#)",
    "currency": "RWF",
    "ussdCode": "*182*8*1*583894#",
    "instructions": "Dial the USSD code and follow the MTN Mobile Money prompts to complete payment."
  }
]
```

The backend fetches and caches the USD/RWF quote for 10 minutes. If the provider is unavailable, the endpoint responds with the fallback rate `1480.81` and marks it `isFallback: true`; checkout labels fallback rates clearly. RWF checkout pre-fills `round(plan USD price × rate)`, but users can adjust the amount to match the transfer. Optional `suggestedAmountsByPlan` may be used for other local currencies; it is not used to replace the live RWF conversion. The submitted RWF amount, USD plan price, rate, source, timestamp, and fallback status are recorded for admin review. The plan's configured USD price remains authoritative for subscription activation.

Keep `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (Firebase Authentication token verification), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `GEMINI_API_KEY` configured on the backend. Payment-proof uploads do not require Firebase Storage, a Storage bucket, or new frontend payment secrets. Receipt images are compressed in the browser to 600 KiB or less and stored as Base64 with their MIME type in each Supabase `payment_requests` record. Keep payment requests and subscription-entitlement fields server-managed; users receive their own status through the authenticated API, not direct database writes.

### Troubleshooting payment-proof submission

- Payment proof upload does not use Firebase Storage. If Supabase cannot save a submission, check the backend logs, `SUPABASE_SERVICE_ROLE_KEY`, and that the schema has been applied with `npm run schema:apply`.
- `You already have a payment request waiting for review`: the backend prevents duplicate pending requests. Check the payment-status panel; wait for admin review before submitting another.
- Invalid plan, amount, payment method, reference, or image errors: refresh checkout instructions and submit a configured plan/method with the exact amount, a non-empty reference, and a valid JPEG/PNG/WebP image. The browser compresses the image to 600 KiB or less before submission.
- Request too large: the server returns HTTP 413 with a JSON error; choose a smaller screenshot. The app compresses selected images before upload.
- Temporary Supabase unavailability or rate limiting: retry after a short wait. Persistent errors are logged by the backend; check Supabase credentials, RLS/schema state, and backend logs.
- Cannot reach payment service: verify the frontend `VITE_API_URL`, backend deployment/availability, and network connection.

## Frontend environment (local `frontend/.env` and Vercel)

Set the existing frontend variables in both Vercel Preview and Production:

| Variable | Purpose |
| --- | --- |
| `VITE_API_URL` | Public API proxy origin, normally `https://www.smartkora.site`, with no trailing slash. This keeps browser and Capacitor clients from resolving Render directly. |
| `VITE_FIREBASE_API_KEY` | Firebase web-app configuration. |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase Authentication domain. |
| `VITE_FIREBASE_PROJECT_ID` | Firebase project ID. |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase web-app configuration. |
| `VITE_FIREBASE_APP_ID` | Firebase web-app configuration. |

An administrator can configure Binance Email, Pay ID, and up to 10 wallet/network recipients in **Admin Tools → Binance payment recipients**. These settings are stored in the Supabase `system_config` document `paymentSettings` and override the backend environment values. When no admin settings document exists, `BINANCE_PAYMENT_EMAIL`, `BINANCE_PAY_ID`, and wallet environment values remain the fallback. The settings editor is admin-only; users receive the resulting instructions through the authenticated `GET /api/payments/config` response, not through Vite environment variables.
The default `USDT` option displays an exact USDT amount equal to the USD plan price. If configuring another asset, the UI asks the user/admin to confirm Binance's USD-equivalent quote; no exchange-rate feed is integrated.
The checkout combines configured Binance and local methods. For MTN MoMo, users confirm the amount in RWF, may open the device dialer using the encoded `tel:` link or copy the USSD code, then attach a receipt and transaction reference. On devices or browsers that do not handle USSD `tel:` links, users can dial the copied code manually.

## API additions

- `POST /api/assistant` — authenticated kodaAi platform support; does not require an active subscription. It limits prompts to SMART-KORAFX product help and returns the official WhatsApp, YouTube, and TikTok links for out-of-scope questions. Chat history is kept in the user's browser only.
- `GET /api/payments/config` — signed-in user plan list, Binance and local payment methods, network warning, and proof-upload availability.
- `GET /api/fx/usd-rwf` — cached USD/RWF quote with update time, provider source, and fallback status.
- `GET /api/plans` — public list of currently enabled plans for the marketing page.
- `GET /api/admin/overview` — admin-only revenue, order, subscriber, user, and scan metrics.
- `GET /api/admin/payment-config` — admin-only effective recipient settings and configuration source.
- `PUT /api/admin/payment-config` — admin-only validated recipient settings update; email/Pay ID and wallet methods can be left blank to disable them.
- `GET /api/admin/subscription-plans` — admin-only plan settings and configuration source.
- `PUT /api/admin/subscription-plans` — admin-only validated plan update; prices and periods are used by subsequent payment requests.
- `GET /api/performance-metrics` — public, no-cache read of the configured Landing Page performance metrics.
- `GET /api/admin/performance-metrics` — admin-only read of performance metric values and configuration source.
- `PUT /api/admin/performance-metrics` — admin-only validated save or clear of public performance metric values.
- `POST /api/payments/submit` — validates plan, method, reference, local `amountEntered`/`currency` and FX metadata when applicable, and a JPEG, PNG, or WebP proof (maximum 600 KiB); stores its Base64 data and MIME type in a pending Supabase `payment_requests` record. A submitted proof never approves payment automatically.
- `GET /api/payments/my` — the signed-in user's payment history and subscription status.
- `GET /api/payments/my/:paymentId/proof` — authenticated owner-only receipt preview.
- `GET /api/admin/payments?status=all|pending|approved|rejected` — admin-only payment queue.
- `GET /api/admin/users/:uid/pending-payment` — admin-only details for the user's pending `payment_requests` record, including its receipt as a Base64 data URL when valid.
- `PATCH /api/admin/users/:uid/manual-access` — admin-only grant/revoke for free tester access; does not create or alter payment records.
- `GET /api/admin/payments/:paymentId/proof` — admin-only private proof image.
- `POST /api/admin/payments/:paymentId/review` — admin-only approve/reject operation.
- `DELETE /api/admin/users/:uid` — admin-only permanent removal of the Firebase Auth account, Supabase user profile and related records, and payment requests (including embedded receipt images). Self-deletion and deleting the last active admin are blocked; incomplete cleanup locks the target account and can be retried.

The Admin overview calculates total revenue from approved payment request documents rather than a stored counter. Deleting a user removes their payment requests, so the refreshed revenue and pending-order totals are recalculated from the remaining records.

Non-admin dashboard, scan, and history access requires both `isApproved === true` and a future `subscriptionExpiresAt`. Admins bypass the subscription gate. Submitting proof never grants access; approval sets the active plan and exact expiry, stacking onto any still-active expiry. Rejection records the admin's reason without granting or extending access. When a regular user's tracked expiry passes, authenticated requests to `/api/me`, `/api/scan`, or `/api/history` set `isApproved: false` and `subscriptionStatus: "expired"` in Supabase. `/api/me` also returns `subscriptionStatus`, `activePlanName`, `subscriptionExpiresAt`, and `remainingDays`.

This strict gate also locks older manually approved non-admin profiles that have no expiry date. Review existing users and approve a paid plan before deployment if they should retain access; do not add a bypass for accounts without an active expiry.

## Staging verification checklist

Use a staging Firebase Authentication project and a staging Supabase project, and a test transfer/testnet where possible. Do not send real funds just to test the UI.

1. Deploy the backend without setting `FIREBASE_STORAGE_BUCKET`; verify `GET /api/health` succeeds.
2. Sign in as a staging admin, open **Admin Tools → Binance payment recipients**, configure at least one recipient (including the exact network for any wallet), and save. Verify `GET /api/admin/payment-config` returns the saved values only to an admin.
3. Register/sign in as a staging user. Confirm the `1-Month Standard` plan displays **30 days** and **$19.99** and that the configured recipient/network are shown and copyable through `GET /api/payments/config`.
4. Before approval, verify that the user cannot call `POST /api/scan` successfully.
5. Submit a test payment reference and proof image. Confirm the user sees `Pending`, Supabase has a `payment_requests` row with `status: "pending"`, `proofMimeType`, and `proofImageBase64`, and the stored image is no larger than 600 KiB before Base64 encoding.
6. Sign in as an admin. Filter pending requests, inspect the proof and reference, then approve the staging request.
7. Confirm the payment is `approved`, user `isApproved` is true, `subscriptionStatus` is `active`, `activePlanName` is `1-Month Standard`, `billingStatus` is `active`, and `subscriptionExpiresAt` is about 30 days from approval. Confirm a subscription history entry exists.
8. Click **Check Approval Status** on the waiting page (or sign in again). Confirm the full dashboard unlocks and `/api/scan` returns its existing `{ "analysis": ... }` response.
9. Test a separate staging request rejection. Confirm the rejection reason and pending receipt appear on the waiting page and a rejected request can be resubmitted.
10. In staging only, set an approved user's expiry to the past. Call `/api/me` and verify it returns `subscriptionStatus: "expired"` and Supabase updates `isApproved` to false. Verify `/api/scan` and `/api/history` both return HTTP 403 with `{ "error": "Active subscription required.", "code": "SUBSCRIPTION_REQUIRED" }`.
11. In staging only, set `isApproved: true` but remove `subscriptionExpiresAt`. Confirm the dashboard stays locked and `/api/scan` and `/api/history` return the same `SUBSCRIPTION_REQUIRED` response. Confirm an admin account still bypasses the subscription gate.
12. Configure the MTN local method and a test RWF suggestion in staging. From an Android/iOS device, confirm the amount modal, try **Open Phone Dialer**, and verify the trailing `#` is preserved; if the device does not open a USSD composer, use **Copy Code** and dial it manually. Do not complete a real transfer for UI testing.
13. Submit a staging local-payment proof with an amount, currency, and transaction reference. Confirm the user's pending status and Admin payment review both show the MTN method and entered RWF amount, and that scanning access changes only after the admin manually verifies and approves the transfer.
14. Select MTN in checkout and verify the 1 USD rate, updated time, USD plan price, and rounded RWF prefill. Edit the amount and submit a staging proof; confirm Admin review shows the exact entered RWF amount and `fxRateUsed`. Simulate an unavailable FX provider and confirm the fallback badge and manual amount entry remain available.

Never approve a payment based only on the user's submitted amount/reference; manually verify the transfer in Binance and confirm the exact asset and network.
