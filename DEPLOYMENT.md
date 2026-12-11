# SMART-KORAFX production deployment

## Deployment targets

- **Render Web Service:** Node.js backend. Set the service root directory to `backend`, build command to `npm ci`, start command to `npm start`, and health-check path to `/api/health`. The backend requires Node.js **22.19.0 or newer**.
- **Vercel:** Production web frontend. Set the project root directory to `frontend`. The Vercel rewrite in `frontend/vercel.json` proxies `/api/**` to Render server-side, so browsers use the website origin instead of resolving the Render hostname.
- **Firebase:** Authentication and Firestore. Firebase Hosting remains available for static hosting, but it does not use the Vercel API proxy.
- **Capacitor:** Uses the bundled web build (`frontend/dist`), not a separate API server. Build with production Vite variables before running Capacitor sync/build commands.

## Environment variables

### Render backend

Set these in the Render service environment. Render supplies `PORT`; do not hardcode a port.

| Variable | Required | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | Yes | Secret used by chart analysis and assistant features. Keep it only on the backend. |
| `FIREBASE_PROJECT_ID` | Yes | Firebase project ID used by Firebase Admin. |
| `FIREBASE_CLIENT_EMAIL` | Yes | Firebase Admin service-account email. |
| `FIREBASE_PRIVATE_KEY` | Yes | Firebase Admin private key; preserve newlines or use `\n` sequences. Never commit it. |
| `NODE_ENV` | Yes on Render | Set to `production` so the backend requires a configured CORS allowlist. |
| `CORS_ORIGINS` | Yes in production | Comma-separated exact browser origins, with no trailing slash. Include the Firebase Hosting domain and any custom domain. |
| `ADMIN_EMAIL` | Optional | Promotes this Firebase-authenticated email to the initial admin profile. Otherwise grant admin role through the existing trusted admin process. |
| `RESEND_API_KEY` | Required for email delivery | Resend API key. Keep it only in the backend environment. |
| `EMAIL_FROM` | Required for email delivery | Verified Resend sender, for example `Smart-Korafx <notifications@your-domain.example>`. |
| `ADMIN_NOTIFICATION_EMAIL` | Required for registration alerts | Destination for new-user registration notifications. |
| `APP_SUBSCRIPTION_URL` | Optional | HTTPS subscription page linked from emails; defaults to `https://www.smartkora.site/subscription`. |
| `SUBSCRIPTION_PLANS_JSON` | Optional | Backend-authoritative plan defaults; saved Admin Tools plans take precedence. |
| `BINANCE_PAYMENT_EMAIL`, `BINANCE_PAY_ID`, `BINANCE_PAYMENT_ASSET` | Optional | Fallback Binance Email / Pay ID instructions; admin-managed recipient settings take precedence. |
| `BINANCE_WALLET_ADDRESSES_JSON` or `BINANCE_WALLET_ADDRESS` + `BINANCE_NETWORK` | Optional | Fallback on-chain recipient configuration. |
| `LOCAL_PAYMENT_METHODS_JSON` | Optional | Local payment instructions and USSD methods; built-in MTN Mobile Money configuration is used when omitted. |
| `FX_API_URL`, `BINANCE_PAYMENT_WARNING` | Optional | FX provider override and payment network warning. |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`, `GEMINI_TIMEOUT_MS` | Optional | AI model and timeout overrides. |

`FIREBASE_STORAGE_BUCKET` is **not required or read**. Payment proof images are compressed in the browser and stored as Base64 in Firestore `paymentRequests` documents; no Cloud Storage bucket or Blaze plan is needed. `ADMIN_PASSCODE` is not read by the current backend and must not be used as an access-control mechanism.

Email delivery uses the Resend API from the backend. Registration notification errors are logged without affecting profile creation, subscription activation mail is queued only after the existing approval transaction commits, and the backend checks for six-hour reminders every 15 minutes. Reminder candidates must be regular user accounts with an email, must have no active/pending subscription, must not be deletion-pending/suspended/disabled, and must still exist in Firebase Authentication. Registration messages are triggered when the backend first creates the Firestore profile for a successfully authenticated Firebase user. These automated notifications and reminders remain enabled.

Admin Tools → Email management also supports manual messages to one registered account or all non-deleted user accounts without an active subscription and with a valid email address. Bulk sends use individualized messages in batches of up to 100. Each recipient's manual result is stored in Firestore `emailLogs`; the dashboard shows all results for the latest bulk campaign and the latest 100 entries for general activity.

### Firebase Hosting / Capacitor frontend build

Set these for the production Vite build (for example, in the ignored `frontend/.env.production` file or the build environment):

| Variable | Required | Notes |
| --- | --- | --- |
| `VITE_API_URL` | Yes | Absolute **HTTPS** Render service URL, without a trailing slash. Production builds reject localhost and non-HTTPS URLs. Vercel web builds use the same-origin rewrite; Capacitor and non-Vercel builds use this URL directly. |
| `VITE_FIREBASE_API_KEY` | Yes | Firebase Web App configuration; this is a public client identifier, not an Admin credential. |
| `VITE_FIREBASE_AUTH_DOMAIN` | Yes | Firebase Authentication domain. |
| `VITE_FIREBASE_PROJECT_ID` | Yes | Same Firebase project used by the backend. |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Yes | Firebase Web App configuration. |
| `VITE_FIREBASE_APP_ID` | Yes | Firebase Web App configuration. |

`VITE_FIREBASE_STORAGE_BUCKET` and `VITE_FIREBASE_MEASUREMENT_ID` are not needed by this app. Never put `GEMINI_API_KEY`, `FIREBASE_PRIVATE_KEY`, service-account JSON, or other server credentials in a `VITE_` variable.

For production, configure Render `CORS_ORIGINS` with the exact deployed web origin(s), e.g. `https://<project-id>.web.app,https://<project-id>.firebaseapp.com,https://your-custom-domain.example`. Local Vite origins are explicitly allowed for development; Capacitor's `capacitor://localhost` and `http://localhost` origins are supported.

### Vercel API proxy

The public `www.smartkora.site` domain is served through Vercel. Keep Vercel's system environment variables enabled so its build exposes `VERCEL=1`. Vercel web builds then send API requests to the same origin (`/api/...`), and `frontend/vercel.json` forwards them to Render. Capacitor builds continue to use `VITE_API_URL` directly. After deploying, verify `https://www.smartkora.site/api/health` and `https://www.smartkora.site/api/plans`; browser Network requests should use `www.smartkora.site`, not `korafx-pypr.onrender.com`.

## Firebase security and deployment

The frontend uses Firebase Authentication but does not access Firestore directly; Firestore reads/writes go through the authenticated backend using the Firebase Admin SDK. [firestore.rules](./firestore.rules) therefore denies all client SDK reads and writes by default. Firebase Admin SDK operations on Render bypass these client rules.

1. In Firebase Console, create/choose the project, enable Firestore, and enable the Authentication providers the app uses (Email/Password and Google). Add the Hosting domains and any custom domain to Firebase Authentication's authorized domains.
2. Create a Firebase service account with the required Firestore and Authentication Admin permissions. Put its project ID, client email, and private key in Render's environment only; do not upload its JSON key into the repository.
3. Configure Render as above and set `CORS_ORIGINS`. Verify `/api/health` reports healthy after deployment.
4. Create `frontend/.env.production` with the frontend variables. Build and deploy from the repository root:

   ```sh
   cd frontend
   npm ci
   npm run build
   cd ..
   firebase deploy --only firestore:rules,hosting --project <firebase-project-id>
   ```

   The repository does not pin or install the Firebase CLI; run the deploy command in an environment where the Firebase CLI is already available and authenticated.
5. To build Capacitor assets, use the same production frontend environment, run `npm run cap:sync` from `frontend`, then build Android with Android Studio/Gradle. iOS builds require macOS and Xcode.

## Post-deployment smoke tests

Use staging accounts and test payment references; do not send real funds for UI testing.

1. **Health and CORS:** Open the Render `/` and `/api/health` routes; both should return the backend service status. From the deployed site and `http://localhost:5173`, confirm API requests are not blocked by CORS. An unlisted web origin should not receive CORS permission.
2. **Auth and access:** Register/sign in with each enabled provider. Confirm an unapproved account remains gated, an approved subscription works, and expired/no-expiry non-admin accounts remain gated.
3. **Chart scan:** From an approved staging account, upload a chart and complete `/api/scan`; verify analysis and history still work. Confirm the request uses the Render HTTPS API URL.
4. **Payment proof without Storage:** Submit Binance and configured local/USSD payment proofs. Confirm Firestore stores the proof in `paymentRequests.proofImageBase64`, no `FIREBASE_STORAGE_BUCKET` is configured, and no Storage API is called.
5. **Admin review:** Open a pending user's proof modal, verify the Base64 image/details, then test approve and reject on separate staging requests. Confirm the user status and dashboard counts refresh.
6. **Tester access:** Grant and revoke free tester access from Admin Tools. Confirm access changes without adding an approved payment or increasing paid revenue.
7. **Revenue recalculation:** Create an approved test payment, note Total revenue, delete that test user, then refresh Admin Overview and confirm the user's paid order is gone and revenue decreases.
8. **Landing Page metrics:** Save metrics in Admin Tools and confirm the Landing Page updates (including another open tab); clear them and verify all publishable cards return to “Not published”. The win rate requires a sample size and method note.
9. **Firestore rules:** Verify direct client SDK reads/writes are denied while the app's authenticated backend operations continue to work.
10. **Capacitor:** Install a staging Android build and verify sign-in, API calls, and payment instructions. Build/test iOS on a macOS/Xcode runner.
11. **Email delivery:** Configure a verified Resend sender, verify registration and subscription-activation notifications and the six-hour reminder, then test manual delivery to one staging account and a confirmed unsubscribed audience. Verify the audience count, final sent/failed totals, and individual results in Recent Delivery Activity.

## Verification notes

Validate with `npm run build` in `frontend`, `node --check server.js` in `backend`, and `node --test emailNotifications.test.js emailService.test.js` in `backend`; run the staging smoke tests above for Firebase/Render behavior. Do not treat a successful static build as proof that production credentials, Firestore rules, or payment flows work.
