const EXCHANGE_PREFIX = /^[A-Z0-9]+:/i;
const YAHOO_SUFFIX = /=X$/i;
const LONG_QUOTE_PAIR = /^([A-Z]{2,5})(USDT|USDC)$/;

export function normalizeTradingSymbol(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const compact = raw
    .replace(EXCHANGE_PREFIX, "")
    .replace(YAHOO_SUFFIX, "")
    .replace(/[\s/_-]+/g, "")
    .toUpperCase();
  if (/^[A-Z]{6}$/.test(compact)) {
    return `${compact.slice(0, 3)}/${compact.slice(3)}`;
  }
  const longQuoteMatch = LONG_QUOTE_PAIR.exec(compact);
  if (longQuoteMatch) {
    return `${longQuoteMatch[1]}/${longQuoteMatch[2]}`;
  }
  return raw;
}

export function formatScanSymbol(scan) {
  const value = scan?.displaySymbol || scan?.symbol || scan?.marketSymbol;
  return normalizeTradingSymbol(value) || "Chart scan";
}
