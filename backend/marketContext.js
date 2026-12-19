const HOUR_MS = 3_600_000;

function sessionSummary(session) {
  return {
    id: session.id,
    label: session.label,
    quality: session.quality,
    summary: session.summary,
  };
}

export function getTradingSession(timeMs = Date.now()) {
  const timestamp = Number(timeMs);
  const date = new Date(Number.isFinite(timestamp) ? timestamp : Date.now());
  const day = date.getUTCDay();
  const hour = date.getUTCHours() + date.getUTCMinutes() / 60;

  const weekend = day === 6 || (day === 5 && hour >= 21) || (day === 0 && hour < 22);
  if (weekend) {
    return sessionSummary({
      id: "closed",
      label: "Market closed",
      quality: "dead",
      summary: "The forex market is closed for the weekend; no new entries.",
    });
  }
  if (hour >= 21 && hour < 22) {
    return sessionSummary({
      id: "rollover",
      label: "Rollover hour",
      quality: "dead",
      summary: "The 21:00-22:00 UTC rollover hour has thin liquidity and wide spreads; avoid new entries.",
    });
  }
  if (hour >= 22 || hour < 7) {
    return sessionSummary({
      id: "asia",
      label: "Asia / Sydney",
      quality: "quiet",
      summary: "Asian session: favor range sweeps over breakout continuation; volatility is usually lower.",
    });
  }
  if (hour >= 7 && hour < 12) {
    return sessionSummary({
      id: "london",
      label: "London",
      quality: "prime",
      summary: "London session: deep liquidity and the best conditions for trend and sweep entries.",
    });
  }
  if (hour >= 12 && hour < 16) {
    return sessionSummary({
      id: "overlap",
      label: "London / New York overlap",
      quality: "prime",
      summary: "London/New York overlap: deepest liquidity and cleanest expansion of the day.",
    });
  }
  if (hour >= 16 && hour < 21) {
    return sessionSummary({
      id: "newyork",
      label: "New York",
      quality: "active",
      summary: "New York session: expect US data volatility; do not carry risk into the 21:00 UTC close.",
    });
  }
  return sessionSummary({
    id: "asia",
    label: "Asia / Sydney",
    quality: "quiet",
    summary: "Late session: liquidity is thinning; reduce size and avoid fresh breakout entries.",
  });
}

function validCandles(candles) {
  if (!Array.isArray(candles)) return [];
  return candles
    .filter((candle) =>
      candle &&
      Number.isFinite(Number(candle.time)) &&
      Number.isFinite(Number(candle.high)) &&
      Number.isFinite(Number(candle.low)) &&
      Number.isFinite(Number(candle.close))
    )
    .sort((left, right) => Number(left.time) - Number(right.time));
}

export function computeAtrSeries(candles, period = 14) {
  const normalized = validCandles(candles);
  if (normalized.length < period + 1) return null;
  const trueRanges = [];
  for (let index = 1; index < normalized.length; index++) {
    const high = Number(normalized[index].high);
    const low = Number(normalized[index].low);
    const previousClose = Number(normalized[index - 1].close);
    trueRanges.push(Math.max(
      high - low,
      Math.abs(high - previousClose),
      Math.abs(low - previousClose)
    ));
  }
  if (trueRanges.length < period) return null;
  const series = [];
  let sum = trueRanges.slice(0, period).reduce((total, value) => total + value, 0);
  series.push(sum / period);
  for (let index = period; index < trueRanges.length; index++) {
    sum += trueRanges[index] - trueRanges[index - period];
    series.push(sum / period);
  }
  return { atr: series[series.length - 1], series };
}

export function assessVolatility(candles, precision = 5) {
  const result = computeAtrSeries(candles, 14);
  if (!result) {
    return {
      available: false,
      atr: null,
      percentile: null,
      regime: "unknown",
      summary: "Not enough candles to measure ATR volatility.",
    };
  }
  const history = result.series.slice(-60);
  const below = history.filter((value) => value < result.atr).length;
  const equal = history.filter((value) => value === result.atr).length;
  const percentile = Math.round(((below + equal / 2) / history.length) * 100);
  const regime = percentile >= 80 ? "high" : percentile <= 20 ? "low" : "normal";
  const atr = Number(result.atr.toFixed(precision));
  const summary = regime === "high"
    ? `ATR(14) ${atr} is in the top ${100 - percentile}% of recent volatility; expect expanded ranges and wider stops.`
    : regime === "low"
      ? `ATR(14) ${atr} is compressed (${percentile}th percentile); breakouts and aggressive triggers are less reliable.`
      : `ATR(14) ${atr} is in a normal ${percentile}th-percentile volatility regime.`;
  return {
    available: true,
    atr,
    percentile,
    regime,
    summary,
  };
}

export function buildMarketContext({ candles = [], timeMs = Date.now(), precision = 5 } = {}) {
  const normalized = validCandles(candles);
  const lastTime = Number(normalized[normalized.length - 1]?.time);
  const timestamp = Number(timeMs);
  const referenceTime = Number.isFinite(timestamp)
    ? timestamp
    : Number.isFinite(lastTime)
      ? lastTime * 1000
      : Date.now();
  return {
    session: getTradingSession(referenceTime),
    volatility: assessVolatility(normalized, precision),
    referenceTime: Number.isFinite(referenceTime) ? referenceTime : Date.now(),
    hoursToClose: Number.isFinite(referenceTime)
      ? Math.max(0, Math.ceil((HOUR_MS - (referenceTime % HOUR_MS)) / HOUR_MS))
      : null,
  };
}
