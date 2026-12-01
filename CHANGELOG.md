# SMART-KORAFX Change Summary

This file summarizes the frontend and deployment-preparation changes made for SMART-KORAFX. Chart-analysis behavior and Firebase token verification remain unchanged.

## Brand, theme, and layout

- Applied SMART-KORAFX branding to the web app and Capacitor app configuration; placed the supplied logo in `frontend/public/logo.png` so the app and web manifest can serve it.
- Added persistent Light/Dark themes using `localStorage` (`smart-korafx-theme`) and the system color preference on first visit. Dark mode uses pure black base surfaces.
- Added mobile safe-area spacing and responsive layouts for phones, tablets, and desktop.
- Added a sidebar for app navigation, theme selection, and sign-out. Scanner and History are accessed from the dashboard/sidebar rather than the header.
- In portrait mode, the dashboard keeps its overview compact and exposes Daily activity, Account information, and Recent scans through sidebar links. Landscape mode shows the full dashboard.
- Removed the dashboard date chip and large dashboard logo image.

## User experience and authentication

- Added a public, responsive landing page for signed-out visitors with an illustrative scan preview, plan selection, FAQ, and sign-in/registration modal; selected plans carry through to subscription checkout.
- Lazy-loaded both authenticated user and admin dashboards. Unverified performance statistics are labeled unpublished instead of presenting invented results.
- Added a user dashboard with profile information, scan totals, daily activity, and recent scans.
- Kept history descriptions collapsed until the user expands them.
- Added a Firebase password-reset flow and a Google-branded sign-in button.
- Added profile-sync error feedback/retry handling and popup-auth response headers.
- Added the educational-purpose and trading-risk disclaimer.
- Added a mandatory waiting/subscription page with expired-plan, pending-approval, receipt-preview, rejection, and WhatsApp support states.
- Added kodaAi as an authenticated, platform-only assistant on the dashboard and waiting page; unrelated questions are redirected to official WhatsApp, YouTube, and TikTok support.

## Admin dashboard

- Added a lazily loaded admin dashboard with backend health/latency status, user KPI summaries, and recent activity.
- Added revenue, pending-order, active-subscriber, and platform scan metrics, plus three Admin Tools tabs for user control, Binance recipients/payment reviews, and subscription plan settings.
- Added persistent admin plan management for names, USD prices, durations, and enabled/disabled plans. New checkout and landing-page requests load the current enabled prices from the backend.
- Added searchable and filterable user management with subscription expiry details, access and role actions, and self-action protection.
- Added typed-confirmation account deletion that removes the Firebase Auth account, Firestore profile/subcollections, payment records, and private receipt files; self-deletion and last-admin deletion are blocked.
- Added admin-managed Binance Email, Pay ID, and wallet/network recipients. Saved settings are stored in Firestore and used by checkout; environment-based payment details remain the fallback until an admin saves settings.

## Trading levels and social links

- Color-coded Entry zone yellow, Stop loss red, and both Take profit levels green in chart analysis and scan history, with theme-aware tinted colors.
- Made the supplied TikTok and YouTube profiles clickable in the footer:
  - https://www.tiktok.com/@smart_korafx
  - https://www.youtube.com/@smart-korafx
- WhatsApp remains linked to the supplied contact. Instagram and Facebook icons remain display-only until profile URLs are provided.

## Native app support

- Added Capacitor configuration for app ID `com.smartkorafx.app`, app name `SMART-KORAFX`, and web output directory `dist`.
- Added Android and iOS project scaffolds and Capacitor dependencies/scripts.
- Added theme-aware native status-bar styling and native-friendly viewport/safe-area support.
- Kept chart image selection compatible with standard mobile file/photo pickers.

## Manual subscriptions and payment review

- Added configurable subscription plans and Binance email, Pay ID, and on-chain payment instructions.
- Added compressed, validated proof upload; receipts up to 600 KiB are stored as Base64 in Firestore payment documents without Firebase Storage.
- Added user payment history/status and authenticated owner/admin proof previews with transactional approve/reject actions.
- Added actionable payment submission errors for Firestore failures, oversized requests, duplicate pending requests, and unreachable API responses.
- Enforced a strict subscription gate on the frontend and `/api/scan` + `/api/history`: non-admin accounts need approval and a future expiry. Expired access is revoked in Firestore during authenticated requests and the client locks at expiry.
- Payment approval stores the active plan name/status and exact plan expiry; admin user controls show remaining plan time and cannot grant access without a paid active expiry.
- Added setup variables and staging verification steps in [PAYMENT_SETUP.md](./PAYMENT_SETUP.md).

## Deployment safety and verification

- Added a production-build check that requires `VITE_API_URL` and rejects localhost/loopback backend URLs. This prevents a Vercel build from shipping API requests aimed at each visitor's own computer.
- Restricted the localhost API fallback to development mode.
- Pinned Firebase's vulnerable transitive `@grpc/grpc-js` dependency to patched version `1.13.6`; the dependency audit then reported zero vulnerabilities.
- Verified the production build with a hosted-style API URL, confirmed that a localhost API URL is rejected for production, and passed `git diff --check`.
- A health request against the local `.env` API setting returned HTTP 200. That setting currently points to localhost, so the public Render endpoint has **not** yet been verified.

## Before deploying

1. In Vercel, set `VITE_API_URL` to the public Render backend base URL for both Preview and Production. Do not use `localhost`.
2. Ensure the deployed Vercel domain is authorized in Firebase Authentication and allowed by the backend's CORS configuration.
3. Configure the Firebase web-app environment values used by the frontend in Vercel (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, and `VITE_FIREBASE_APP_ID`).
4. Verify the Render `/api/health` endpoint and test sign-in, `/api/scan`, history, and admin functions on a Vercel Preview deployment before promoting it.

No GitHub push or Vercel deployment was performed as part of these changes.
