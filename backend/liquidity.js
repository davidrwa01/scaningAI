const DAY_SECONDS = 86_400;
const HOUR_SECONDS = 3_600;

function candlesOf(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((candle) =>
    candle &&
    Number.isFinite(Number(candle.time)) &&
    Number.isFinite(Number(candle.high)) &&
    Number.isFinite(Number(candle.low)) &&
    Number.isFinite(Number(candle.close))
  );
}

function roundPrice(value, precision) {
  return Number.isFinite(Number(value)) ? Number(Number(value).toFixed(precision)) : null;
}

function dayStart(time) {
  return Math.floor(time / DAY_SECONDS) * DAY_SECONDS;
}

function weekStart(time) {
  const date = new Date(time * 1000);
  const offset = (date.getUTCDay() + 6) % 7;
  return Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - offset) / 1000
  );
}

function asianSessionRange(time) {
  const startOfDay = dayStart(time);
  const sessionEnd = startOfDay + 7 * HOUR_SECONDS;
  return time < sessionEnd
    ? [startOfDay - DAY_SECONDS, startOfDay]
    : [startOfDay, sessionEnd];
}

function pickIntradayCandles(timeframes, entryResolution) {
  const hourly = candlesOf(timeframes["60"]);
  if (hourly.length >= 12) return hourly;
  const intradayResolutions = ["1", "5", "15", "30", "60"];
  if (intradayResolutions.includes(entryResolution)) {
    const entryCandles = candlesOf(timeframes[entryResolution]);
    if (entryCandles.length) return entryCandles;
  }
  return hourly;
}

function findSweep(candles, level, kind, since) {
  const sinceTime = Number.isFinite(Number(since)) ? Number(since) : -Infinity;
  let found = null;
  for (const candle of candles) {
    if (Number(candle.time) < sinceTime) continue;
    const high = Number(candle.high);
    const low = Number(candle.low);
    const close = Number(candle.close);
    if ((kind === "high" || kind === "open") && high > level && close < level) {
      found = { type: "SWEEP_HIGH", time: Number(candle.time) };
    }
    if ((kind === "low" || kind === "open") && low < level && close > level) {
      found = { type: "SWEEP_LOW", time: Number(candle.time) };
    }
  }
  return found;
}

export function buildLiquidityMap({
  timeframes = {},
  entryResolution,
  precision = 5,
  latestPrice = null,
} = {}) {
  const daily = candlesOf(timeframes.D).sort((left, right) => Number(left.time) - Number(right.time));
  const reactionCandles = pickIntradayCandles(timeframes, entryResolution);
  const referencePrice = Number.isFinite(Number(latestPrice))
    ? Number(latestPrice)
    : Number(reactionCandles[reactionCandles.length - 1]?.close) || Number(daily[daily.length - 1]?.close) || null;
  const levels = [];

  const addLevel = ({ id, label, kind, price, since }) => {
    const numericPrice = Number(price);
    if (!Number.isFinite(numericPrice)) return;
    const normalizedPrice = roundPrice(numericPrice, precision);
    const swept = findSweep(reactionCandles, normalizedPrice, kind, since);
    levels.push({
      id,
      label,
      kind,
      price: normalizedPrice,
      side: referencePrice === null || normalizedPrice >= referencePrice ? "above" : "below",
      swept: Boolean(swept),
      sweepType: swept?.type || null,
      sweptAt: swept?.time || null,
    });
  };

  if (daily.length >= 3) {
    const current = daily[daily.length - 1];
    const previous = daily[daily.length - 2];
    const currentDayStart = dayStart(Number(current.time));
    const currentWeekStart = weekStart(Number(current.time));
    addLevel({ id: "pdh", label: "Previous day high", kind: "high", price: previous.high, since: currentDayStart });
    addLevel({ id: "pdl", label: "Previous day low", kind: "low", price: previous.low, since: currentDayStart });
    addLevel({ id: "daily-open", label: "Daily open", kind: "open", price: current.open, since: currentDayStart });

    const weeks = new Map();
    for (const candle of daily) {
      const key = weekStart(Number(candle.time));
      if (!weeks.has(key)) weeks.set(key, []);
      weeks.get(key).push(candle);
    }
    const previousWeekKey = [...weeks.keys()]
      .filter((key) => key < currentWeekStart)
      .sort((left, right) => right - left)[0];
    if (previousWeekKey !== undefined) {
      const previousWeek = weeks.get(previousWeekKey);
      addLevel({
        id: "pwh",
        label: "Previous week high",
        kind: "high",
        price: Math.max(...previousWeek.map((candle) => Number(candle.high))),
        since: currentWeekStart,
      });
      addLevel({
        id: "pwl",
        label: "Previous week low",
        kind: "low",
        price: Math.min(...previousWeek.map((candle) => Number(candle.low))),
        since: currentWeekStart,
      });
    }
  }

  const latestIntradayTime = Number(reactionCandles[reactionCandles.length - 1]?.time);
  if (Number.isFinite(latestIntradayTime)) {
    const [sessionStart, sessionEnd] = asianSessionRange(latestIntradayTime);
    const session = reactionCandles.filter((candle) => {
      const time = Number(candle.time);
      return time >= sessionStart && time < sessionEnd;
    });
    if (session.length >= 2) {
      addLevel({
        id: "asian-high",
        label: "Asian session high",
        kind: "high",
        price: Math.max(...session.map((candle) => Number(candle.high))),
        since: sessionEnd,
      });
      addLevel({
        id: "asian-low",
        label: "Asian session low",
        kind: "low",
        price: Math.min(...session.map((candle) => Number(candle.low))),
        since: sessionEnd,
      });
    }
  }

  return levels.sort((left, right) => right.price - left.price);
}
