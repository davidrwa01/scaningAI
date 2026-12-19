const DEFAULT_CALENDAR_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const HIGH_IMPACT = "high";

export function currenciesForSymbol(symbol) {
  const match = String(symbol || "").toUpperCase().match(/([A-Z]{3})_([A-Z]{3})$/);
  return match ? [match[1], match[2]] : [];
}

function normalizeImpact(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function normalizeEvent(item) {
  const time = Date.parse(item?.date);
  const currency = typeof item?.country === "string" ? item.country.trim().toUpperCase() : "";
  const title = typeof item?.title === "string" ? item.title.trim() : "";
  const impact = normalizeImpact(item?.impact);
  if (!Number.isFinite(time) || !currency || !title || !impact) return null;
  return { time, currency, title, impact };
}

function describeTiming(deltaMinutes) {
  if (deltaMinutes >= -1 && deltaMinutes <= 1) return "is releasing now";
  const minutes = Math.round(Math.abs(deltaMinutes));
  return deltaMinutes > 0 ? `in ${minutes} min` : `${minutes} min ago`;
}

export function assessNewsRisk(
  events,
  { currencies = [], nowMs = Date.now(), blockMinutes = 30, warnMinutes = 60 } = {}
) {
  if (!Array.isArray(events)) {
    return {
      status: "unavailable",
      summary: "Economic calendar is unavailable; check high-impact news manually before risking capital.",
      event: null,
    };
  }
  const wanted = new Set(currencies.filter(Boolean).map((currency) => currency.toUpperCase()));
  if (!wanted.size) {
    return {
      status: "clear",
      summary: "No currency news filter applies to this market.",
      event: null,
    };
  }

  let nearest = null;
  for (const event of events) {
    if (!event || event.impact !== HIGH_IMPACT || !wanted.has(event.currency)) continue;
    const deltaMinutes = (event.time - nowMs) / 60000;
    if (deltaMinutes < -warnMinutes || deltaMinutes > warnMinutes) continue;
    if (!nearest || Math.abs(deltaMinutes) < Math.abs(nearest.deltaMinutes)) {
      nearest = { ...event, deltaMinutes };
    }
  }

  if (!nearest) {
    return {
      status: "clear",
      summary: `No high-impact ${[...wanted].join("/")} events within ${warnMinutes} minutes.`,
      event: null,
    };
  }

  const status = Math.abs(nearest.deltaMinutes) <= blockMinutes ? "block" : "warn";
  return {
    status,
    summary: `High-impact ${nearest.currency} ${nearest.title} ${describeTiming(nearest.deltaMinutes)}.`,
    event: {
      title: nearest.title,
      currency: nearest.currency,
      impact: nearest.impact,
      time: nearest.time,
    },
  };
}

export function createEconomicCalendar({
  url = DEFAULT_CALENDAR_URL,
  fetchImpl = globalThis.fetch,
  cacheTtlMs = 15 * 60 * 1000,
  retryFailedMs = 5 * 60 * 1000,
  timeoutMs = 6000,
  now = () => Date.now(),
} = {}) {
  let cache = { events: null, fetchedAt: 0, ok: false };

  async function loadEvents(nowMs) {
    const ttl = cache.ok ? cacheTtlMs : retryFailedMs;
    if (cache.events !== null && nowMs - cache.fetchedAt < ttl) return cache.events;
    if (typeof fetchImpl !== "function") {
      cache = { events: null, fetchedAt: nowMs, ok: false };
      return null;
    }
    try {
      const response = await fetchImpl(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`Calendar request failed with status ${response.status}.`);
      const payload = await response.json();
      const events = Array.isArray(payload) ? payload.map(normalizeEvent).filter(Boolean) : [];
      cache = { events, fetchedAt: nowMs, ok: true };
      return events;
    } catch (error) {
      console.warn(`Economic calendar unavailable: ${error.message}`);
      cache = { events: null, fetchedAt: nowMs, ok: false };
      return null;
    }
  }

  async function getNewsRiskForSymbol(symbol, nowMs = now()) {
    const currencies = currenciesForSymbol(symbol);
    const events = await loadEvents(nowMs);
    return assessNewsRisk(events, { currencies, nowMs });
  }

  return {
    getNewsRiskForSymbol,
    getCachedEvents: () => cache.events,
  };
}
