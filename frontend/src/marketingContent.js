export const SAMPLE_SCAN_PREVIEW = {
  symbol: "XAUUSD",
  timeframe: "H1",
  bias: "BULLISH",
  entryZone: "2,348.00 – 2,354.00",
  stopLoss: "2,338.00",
  takeProfit1: "2,370.00",
  takeProfit2: "2,386.00",
  patterns: ["Order Block", "Fair Value Gap", "Liquidity sweep"],
  reasoning:
    "Illustrative example of how structure, liquidity, and invalidation can be organized for review. This is not a live setup or a recommendation.",
};

export const SUBSCRIPTION_PLANS = [
  { id: "7-day", name: "7-Day Sprint Pass", days: 7, priceUsd: 7.99, detail: "Short-term access" },
  { id: "1-month", name: "1-Month Standard Plan", days: 30, priceUsd: 19.99, detail: "Full scanner and history", popular: true },
  { id: "3-month", name: "3-Month Trader Bundle", days: 90, priceUsd: 49.99, detail: "Three months of access" },
  { id: "6-month", name: "6-Month Pro Plan", days: 180, priceUsd: 89.99, detail: "Long-term access" },
];

export const LANDING_FAQS = [
  {
    question: "Which markets and chart timeframes can I scan?",
    answer:
      "SMART-KORAFX is designed for Forex, Gold, Crypto, and Synthetic Index chart images. Upload a clear chart with its symbol and timeframe visible; the analysis depends on the information present in the image.",
  },
  {
    question: "How do Binance payments and approval work?",
    answer:
      "Choose a plan, follow the Binance Email / Pay ID or wallet instructions shown after registration, then submit your transaction reference and payment screenshot. Scanner access begins after an administrator verifies and approves the payment.",
  },
  {
    question: "What happens when my subscription expires?",
    answer:
      "Dashboard, chart scanning, and history access are locked when the paid period ends. You can renew from the waiting page; access returns after the renewal is approved.",
  },
  {
    question: "Can I use SMART-KORAFX on Android and iOS?",
    answer:
      "The interface is responsive for mobile browsers and is configured for Capacitor Android and iOS builds. App-store availability depends on the current release status.",
  },
  {
    question: "Does the AI guarantee profitable trades?",
    answer:
      "No. AI outputs can be incomplete or incorrect and do not predict or guarantee market outcomes. They are educational decision-support only, not financial advice.",
  },
];
