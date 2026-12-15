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

## Live market scans, SMC overlays, and setup outcomes

- Added live-market scanning from the scanner controls: pick a catalog market and timeframe to load OHLC candles and analysis without uploading a chart.
- Live candles use Finnhub first with automatic Yahoo Finance fallback (including 4-hour aggregation), with per-provider cooldowns so auth/rate-limit failures fall back quickly. A public cached catalog endpoint (`GET /api/market/symbols`) supplies the market groupings and timeframes.
- Added deterministic Smart Money Concepts analysis in `backend/smc.js`: swing-pivot BOS/CHoCH structure, order blocks, fair value gaps, OB/FVG confluence entries, invalidation rules, ATR-based stops, and 2R/3R take-profit levels. Screenshot scans retain the existing AI chart analysis.
- Added a lightweight-charts live candlestick view with Entry/SL/TP levels, SMC order-block/FVG/invalidation overlays, BOS/CHoCH markers, and a Show/Hide SMC toggle.
- Added setup-outcome tracking for live scans through `POST /api/scans/:scanId/check-outcome`. Outcomes move through `PENDING`, `TP1_HIT`, `TP2_HIT`, `SL_HIT`, and `INVALIDATED` using closed post-scan candles; same-candle stop-before-target is handled conservatively, a filled setup keeps `TP1_HIT` if later stopped, and invalidation can occur before entry fills.
- Live scans persist scan metadata and outcome fields in Firestore and show outcome badges, reasons, check timestamps, and a Check TP/SL action in the live analysis panel and scan history.
- Added `backend/smc.test.js` covering deterministic setup generation and outcome transitions; `node --test smc.test.js` passes.

## Position tool and entry-zone email alerts

- Added a TradingView-style Long/Short Position tool to the live chart with Entry, Stop Loss, TP1, and TP2 zones, plus risk/reward labels (`R:R`); the tool adapts to light/dark themes and chart resizing.
- Added entry-zone email alerts for live scans. Scans with a valid limit setup create an `entryAlerts` document and scan `entryAlert` summary; a background monitor checks pending alerts every 60 seconds, emails the account once when price enters the zone via Resend, and records queue, scan, email-log, and idempotency state.
- Added `GET /api/scans/:scanId/entry-alert` and frontend polling so live scans and history show Watching, Entered, Invalidated, Expired, and Cancelled states plus email delivery status.
- Alerts expire after seven days, are cancelled for ineligible accounts, and invalidate when a closed candle closes beyond the invalidation level before entry. Monitoring runs inside the Render backend process, so alerts require the service to be awake.
- Added `backend/entryAlerts.js` and `backend/entryAlerts.test.js`; the entry-alert, email, and SMC test suite passes (`node --test entryAlerts.test.js emailNotifications.test.js emailService.test.js smc.test.js`).

## Deployment safety and verification

- Added a production-build check that requires `VITE_API_URL` and rejects localhost/loopback backend URLs. This prevents a Vercel build from shipping API requests aimed at each visitor's own computer.
- Added a Vercel same-origin `/api/**` rewrite to Render so browsers and app clients do not need to resolve the Render hostname.
- Restricted the localhost API fallback to development mode.
- Pinned Firebase's vulnerable transitive `@grpc/grpc-js` dependency to patched version `1.13.6`; the dependency audit then reported zero vulnerabilities.
- Verified the production build with a hosted-style API URL, confirmed that a localhost API URL is rejected for production, and passed `git diff --check`.
- A health request against the local `.env` API setting returned HTTP 200. That setting currently points to localhost, so the public Render endpoint has **not** yet been verified.

## Before deploying

1. In Vercel and local/Capacitor builds, set `VITE_API_URL` to `https://www.smartkora.site`, the stable API proxy origin. Do not point browser or app clients directly at Render.
2. Ensure the deployed Vercel domain is authorized in Firebase Authentication and allowed by the backend's CORS configuration.
3. Configure the Firebase web-app environment values used by the frontend in Vercel (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, and `VITE_FIREBASE_APP_ID`).
4. Verify `https://www.smartkora.site/api/health` and `https://www.smartkora.site/api/plans`, then test sign-in, `/api/scan`, history, and admin functions on a Vercel Preview deployment before promoting it.

No GitHub push or Vercel deployment was performed as part of these changes.
