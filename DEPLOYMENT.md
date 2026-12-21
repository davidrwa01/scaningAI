# SMART-KORAFX production deployment

## Deployment targets

- **Render Web Service:** Node.js backend. Set the service root directory to `backend`, build command to `npm ci`, start command to `npm start`, and health-check path to `/api/health`. The backend requires Node.js **22.19.0 or newer**.
- **Vercel:** Production web frontend. Set the project root directory to `frontend`. The Vercel rewrite in `frontend/vercel.json` proxies `/api/**` to Render server-side, so browsers use the website origin instead of resolving the Render hostname.
- **Firebase:** Authentication only (Email/Password and Google). Firebase Hosting remains available for static hosting, but it does not use the Vercel API proxy.
- **Supabase:** PostgreSQL database for all application data. The frontend never connects to Supabase directly; the Render backend accesses it with the service-role key.
- **Capacitor:** Uses the bundled web build (`frontend/dist`), not a separate API server. Build with production Vite variables before running Capacitor sync/build commands.

## Environment variables

### Render backend

Set these in the Render service environment. Render supplies `PORT`; do not hardcode a port.

| Variable | Required | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | Yes | Secret used by chart analysis and assistant features. Keep it only on the backend. |
| `FINNHUB_API_KEY` | No | Backend-only Finnhub API token tried first for live-market candle scans; Yahoo Finance is used automatically as a fallback. |
| `FIREBASE_PROJECT_ID` | Yes | Firebase project ID used to verify Firebase Authentication tokens. |
| `FIREBASE_CLIENT_EMAIL` | Yes | Firebase Admin service-account email used for Authentication only. |
| `FIREBASE_PRIVATE_KEY` | Yes | Firebase Admin private key used for Authentication only; preserve newlines or use `\n` sequences. Never commit it. |
| `SUPABASE_URL` | Yes | Supabase project URL. Backend-only; never expose it as a client database endpoint. |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase service-role key used exclusively by the backend. Never expose it to the frontend or commit it. |
| `NODE_ENV` | Yes on Render | Set to `production` so the backend requires a configured CORS allowlist. |
| `CORS_ORIGINS` | Yes in production | Comma-separated exact browser origins, with no trailing slash. Include the Firebase Hosting domain and any custom domain. |
| `ADMIN_EMAIL` | Optional | Promotes this Firebase-authenticated email to the initial admin profile and serves as one fallback admin alert recipient. Otherwise grant admin role through the existing trusted admin process. |
| `RESEND_API_KEY` | Required for email delivery | Resend API key. Keep it only in the backend environment. |
| `EMAIL_FROM` | Required for email delivery | Verified Resend sender, for example `Smart-Korafx <notifications@your-domain.example>`. |
| `ADMIN_NOTIFICATION_EMAIL` | Optional | Comma-separated admin recipient(s) for access-request and subscription-payment alerts; falls back to `ADMIN_EMAIL` or active administrator account emails when unset. |
| `APP_SUBSCRIPTION_URL` | Optional | HTTPS subscription page linked from emails; defaults to `https://www.smartkora.site/subscription`. |
| `APP_URL` | Optional | HTTPS app URL used by the entry-zone alert email CTA; defaults to `https://www.smartkora.site/`. |
| `ENTRY_ALERT_SCAN_INTERVAL_MS` | Optional | How often the backend checks pending entry alerts (default 60000 ms, minimum 15000 ms). |
| `ENTRY_ALERT_MAX_AGE_MS` | Optional | How long a pending entry alert stays active before expiring (default 7 days). |
| `SUBSCRIPTION_PLANS_JSON` | Optional | Backend-authoritative plan defaults; saved Admin Tools plans take precedence. |
| `BINANCE_PAYMENT_EMAIL`, `BINANCE_PAY_ID`, `BINANCE_PAYMENT_ASSET` | Optional | Fallback Binance Email / Pay ID instructions; admin-managed recipient settings take precedence. |
| `BINANCE_WALLET_ADDRESSES_JSON` or `BINANCE_WALLET_ADDRESS` + `BINANCE_NETWORK` | Optional | Fallback on-chain recipient configuration. |
| `LOCAL_PAYMENT_METHODS_JSON` | Optional | Local payment instructions and USSD methods; built-in MTN Mobile Money configuration is used when omitted. |
| `FX_API_URL`, `BINANCE_PAYMENT_WARNING` | Optional | FX provider override and payment network warning. |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`, `GEMINI_TIMEOUT_MS` | Optional | AI model and timeout overrides. |
| `PROFILE_CACHE_TTL_MS`, `PROFILE_CACHE_STALE_MS` | Optional | In-memory profile cache freshness and stale-if-error window (defaults 60000 and 900000 ms). |
| `CONFIG_CACHE_TTL_MS`, `CONFIG_CACHE_STALE_MS` | Optional | Plans/payment/metrics cache windows (defaults 60000 and 600000 ms). |
| `USER_DATA_CACHE_TTL_MS`, `USER_DATA_CACHE_STALE_MS` | Optional | User payment/history and email-recipient cache windows (defaults 30000 and 300000 ms). |
| `ADMIN_CACHE_TTL_MS`, `ADMIN_CACHE_STALE_MS` | Optional | Admin users/overview/payment queue cache windows (defaults 30000 and 300000 ms). |
| `CACHE_ERROR_COOLDOWN_MS` | Optional | How long a failed Supabase read is served from stale cache before retrying (default 10000 ms). |
| `PAYMENT_HISTORY_LIMIT`, `ADMIN_PAYMENTS_PAGE_SIZE` | Optional | Maximum payment-history rows per user (default 25, max 100) and admin payment page size (default 50, max 200). |

Apply the database schema once per Supabase project from `backend` with `SUPABASE_DB_URL` set in the local environment and `npm run schema:apply`. `SUPABASE_DB_URL` is only required for schema application and does not need to be set on Render.

`FIREBASE_STORAGE_BUCKET` is **not required or read**. Payment proof images are compressed in the browser and stored as Base64 in Supabase `payment_requests` records; no Cloud Storage bucket or Blaze plan is needed. `ADMIN_PASSCODE` is not read by the current backend and must not be used as an access-control mechanism.

Email delivery uses the Resend API from the backend. Registration notification errors are logged without affecting profile creation, subscription activation mail is queued only after the existing approval transaction commits, and the backend checks for six-hour reminders every 15 minutes. Reminder candidates must be regular user accounts with an email, must have no active/pending subscription, must not be deletion-pending/suspended/disabled, and must still exist in Firebase Authentication. Registration messages are triggered when the backend first creates the Supabase user profile for a successfully authenticated Firebase user. These automated notifications and reminders remain enabled.

Live scans with a valid limit setup also create an entry-zone alert (`entryAlerts` collection and the scan's `entryAlert` summary). While the Render backend process is running, it checks pending alerts every 60 seconds by default, groups market-data fetches by symbol/timeframe, and emails the user once when a closed or open post-scan candle enters the entry zone. Alerts are invalidated when a closed candle closes beyond the invalidation level before entry, cancelled when the account becomes ineligible, and expire after seven days by default. The frontend polls `GET /api/scans/:scanId/entry-alert` while the app is open. Because monitoring runs inside the Express process, Render must stay awake for alerts to fire when no browser is open; sleeping free-tier services may miss alerts until resumed.

Admin Tools → Email management also supports manual messages to one registered account or all non-deleted user accounts without an active subscription and with a valid email address. Bulk sends use individualized messages in batches of up to 100. Each recipient's manual result is stored in Supabase `email_logs`; the dashboard shows all results for the latest bulk campaign and the latest 100 entries for general activity.

### Firebase Hosting / Capacitor frontend build

Set these for the production Vite build (for example, in the ignored `frontend/.env.production` file or the build environment):

| Variable | Required | Notes |
| --- | --- | --- |
| `VITE_API_URL` | Yes | Absolute **HTTPS** API origin, without a trailing slash. Use `https://www.smartkora.site` so local development, Capacitor, and non-Vercel builds use the Vercel proxy instead of making clients resolve Render. Vercel web builds use the same-origin rewrite. |
| `VITE_FIREBASE_API_KEY` | Yes | Firebase Web App configuration; this is a public client identifier, not an Admin credential. |
| `VITE_FIREBASE_AUTH_DOMAIN` | Yes | Firebase Authentication domain. |
| `VITE_FIREBASE_PROJECT_ID` | Yes | Same Firebase project used by the backend. |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Yes | Firebase Web App configuration. |
| `VITE_FIREBASE_APP_ID` | Yes | Firebase Web App configuration. |

`VITE_FIREBASE_STORAGE_BUCKET` and `VITE_FIREBASE_MEASUREMENT_ID` are not needed by this app. Never put `GEMINI_API_KEY`, `FINNHUB_API_KEY`, `FIREBASE_PRIVATE_KEY`, service-account JSON, or other server credentials in a `VITE_` variable.

For production, configure Render `CORS_ORIGINS` with the exact deployed web origin(s), e.g. `https://<project-id>.web.app,https://<project-id>.firebaseapp.com,https://your-custom-domain.example`. Local Vite origins are explicitly allowed for development; Capacitor's `capacitor://localhost` and `http://localhost` origins are supported.

### Vercel API proxy

The public `www.smartkora.site` domain is served through Vercel. Keep Vercel's system environment variables enabled so its build exposes `VERCEL=1`. Vercel web builds send API requests to the same origin (`/api/...`), and `frontend/vercel.json` forwards them to Render. For local development and Capacitor builds, set `VITE_API_URL=https://www.smartkora.site` so those clients also use the proxy; reserve the Render URL for server-to-server use. After deploying, verify `https://www.smartkora.site/api/health` and `https://www.smartkora.site/api/plans`; browser Network requests should use `www.smartkora.site`, not `korafx-pypr.onrender.com`.

## Firebase Authentication, Supabase, and deployment

The frontend uses Firebase Authentication only. All application reads and writes go through the authenticated backend to Supabase PostgreSQL; the frontend has no direct database access and no Supabase credentials. Row Level Security is enabled on all Supabase tables with no client policies, so only the backend service-role key can read or write application data. Keep `SUPABASE_SERVICE_ROLE_KEY` on Render only.

1. In Firebase Console, choose the project and enable the Authentication providers the app uses (Email/Password and Google). Add the Hosting domains and any custom domain to Firebase Authentication's authorized domains.
2. Create a Firebase service account with Firebase Authentication Admin permissions. Put its project ID, client email, and private key in Render's environment only; do not upload its JSON key into the repository.
3. In Supabase, create/choose the project and apply `backend/supabase/schema.sql` using `SUPABASE_DB_URL` and `npm run schema:apply` from `backend`. Put only `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in Render's environment.
4. Configure Render as above and set `CORS_ORIGINS`. Verify `/api/health` reports healthy after deployment.
5. Create `frontend/.env.production` with the frontend variables. Build and deploy from the repository root:

   ```sh
   cd frontend
   npm ci
   npm run build
   cd ..
   firebase deploy --only hosting --project <firebase-project-id>
   ```

   The Vercel frontend deployment is the primary web deployment. The repository does not pin or install the Firebase CLI; run the Firebase Hosting deploy command only in an environment where the Firebase CLI is already available and authenticated.
6. To build Capacitor assets, use the same production frontend environment, run `npm run cap:sync` from `frontend`, then build Android with Android Studio/Gradle. iOS builds require macOS and Xcode.

## Post-deployment smoke tests

Use staging accounts and test payment references; do not send real funds for UI testing.

1. **Health and CORS:** Open the Render `/` and `/api/health` routes; both should return the backend service status. From the deployed site and `http://localhost:5173`, confirm API requests are not blocked by CORS. An unlisted web origin should not receive CORS permission.
2. **Auth and access:** Register/sign in with each enabled provider. Confirm an unapproved account remains gated, an approved subscription works, and expired/no-expiry non-admin accounts remain gated.
3. **Chart scan:** From an approved staging account, upload a chart and complete `/api/scan`; verify analysis and history still work. Confirm the request uses the Render HTTPS API URL.
4. **Live SMC scan and outcome:** Run a live scan with a catalog market/timeframe; confirm Yahoo/Finnhub candles, SMC facts/summary, chart OB/FVG/invalidation lines, BOS/CHoCH markers, the Show/Hide SMC toggle, and the Long/Short position tool overlay with Entry/SL/TP zones and R:R labels. Use **Check TP/SL** in the live panel and history; confirm the outcome/reason/timestamp update and persist in Supabase. Repeat on a newer scan that has not closed a candle yet and verify it remains `PENDING` with the waiting reason.
5. **Entry-zone email alert:** Run a live scan while price is outside the entry zone; verify a Supabase `entry_alerts` record and scan `entryAlert` summary are created, the UI shows **Watching**, and the monitor checks it. Wait for price to enter the zone (or use a staging market/timeframe close to entry); confirm the UI updates to **Entered**, the email arrives once, and `email_logs`/`email_notification_states` record one `entry_zone_entered` send. Also verify an invalidated setup cancels without email.
6. **Payment proof without Storage:** Submit Binance and configured local/USSD payment proofs. Confirm Supabase stores the proof in the `payment_requests` record's `proofImageBase64` field, no `FIREBASE_STORAGE_BUCKET` is configured, and no Storage API is called.
7. **Admin review:** Open a pending user's proof modal, verify the Base64 image/details, then test approve and reject on separate staging requests. Confirm the user status and dashboard counts refresh.
8. **Tester access:** Grant and revoke free tester access from Admin Tools. Confirm access changes without adding an approved payment or increasing paid revenue.
9. **Revenue recalculation:** Create an approved test payment, note Total revenue, delete that test user, then refresh Admin Overview and confirm the user's paid order is gone and revenue decreases.
10. **Landing Page metrics:** Save metrics in Admin Tools and confirm the Landing Page updates (including another open tab); clear them and verify all publishable cards return to “Not published”. The win rate requires a sample size and method note.
11. **Database access:** Verify the frontend bundle has no Supabase credentials, direct anonymous Supabase reads/writes are denied by RLS, and authenticated app requests continue to work through the backend.
12. **Capacitor:** Install a staging Android build and verify sign-in, API calls, and payment instructions. Build/test iOS on a macOS/Xcode runner.
13. **Email delivery:** Configure a verified Resend sender, verify registration and subscription-activation notifications and the six-hour reminder, then test manual delivery to one staging account and a confirmed unsubscribed audience. Verify the audience count, final sent/failed totals, and individual results in Recent Delivery Activity.

## Verification notes

Validate with `npm run build` in `frontend`, `node --check server.js` and `node --check entryAlerts.js` in `backend`, and `node --test` in `backend`; live market tests require outbound access to Yahoo Finance (and Finnhub when configured). Run the staging smoke tests above for Firebase/Render/Supabase behavior. Do not treat a successful static build as proof that production credentials, Supabase RLS, payment flows, or live data providers work.
