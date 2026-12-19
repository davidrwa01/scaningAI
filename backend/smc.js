export const SMC_OUTCOMES = ["PENDING", "TP1_HIT", "TP2_HIT", "SL_HIT", "INVALIDATED"];

function roundPrice(value, decimals = 5) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function getPricePrecision(displaySymbol, symbol) {
  const label = `${displaySymbol || ""} ${symbol || ""}`.toUpperCase();
  if (label.includes("XAU")) return 2;
  if (label.includes("XAG")) return 3;
  if (label.includes("JPY")) return 3;
  return 5;
}

function formatPrice(value, decimals = 5) {
  const rounded = roundPrice(Number(value), decimals);
  return rounded === null ? "" : rounded.toFixed(decimals);
}

function normalizeCandles(candles) {
  const normalized = [];
  const seenTimes = new Set();
  for (const candle of Array.isArray(candles) ? candles : []) {
    const time = Math.floor(Number(candle?.time));
    const open = Number(candle?.open);
    const high = Number(candle?.high);
    const low = Number(candle?.low);
    const close = Number(candle?.close);
    if (![time, open, high, low, close].every(Number.isFinite)) continue;
    if ([time, open, high, low, close].some((value) => value <= 0)) continue;
    if (seenTimes.has(time)) continue;
    seenTimes.add(time);
    normalized.push({
      time,
      open,
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
    });
  }
  return normalized.sort((left, right) => left.time - right.time);
}

function findPivotPoints(candles, pivotLength) {
  const points = [];
  if (pivotLength < 1) return points;
  for (let index = pivotLength; index < candles.length - pivotLength; index++) {
    let isHigh = true;
    let isLow = true;
    let strictHigh = false;
    let strictLow = false;
    for (let neighbor = index - pivotLength; neighbor <= index + pivotLength; neighbor++) {
      if (neighbor === index) continue;
      if (candles[neighbor].high > candles[index].high) {
        isHigh = false;
      } else if (candles[neighbor].high < candles[index].high) {
        strictHigh = true;
      }
      if (candles[neighbor].low < candles[index].low) {
        isLow = false;
      } else if (candles[neighbor].low > candles[index].low) {
        strictLow = true;
      }
    }
    if (isHigh && strictHigh) {
      points.push({
        type: "HIGH",
        index,
        confirmIndex: index + pivotLength,
        time: candles[index].time,
        price: candles[index].high,
      });
    }
    if (isLow && strictLow) {
      points.push({
        type: "LOW",
        index,
        confirmIndex: index + pivotLength,
        time: candles[index].time,
        price: candles[index].low,
      });
    }
  }
  return points.sort((left, right) =>
    left.confirmIndex - right.confirmIndex || left.index - right.index
  );
}

function findLiquiditySweeps(candles, { pivotLength = 2, lookback = 40 } = {}) {
  if (!candles.length) return [];
  const pivots = findPivotPoints(candles, pivotLength);
  const startIndex = Math.max(0, candles.length - lookback);
  const sweeps = [];
  for (const pivot of pivots) {
    if (pivot.index < startIndex) continue;
    for (let index = Math.max(pivot.confirmIndex, pivot.index + 1); index < candles.length; index++) {
      const candle = candles[index];
      if (pivot.type === "HIGH" && candle.high > pivot.price && candle.close < pivot.price) {
        sweeps.push({
          type: "SWEEP_HIGH",
          direction: "BEARISH",
          level: pivot.price,
          pivotTime: pivot.time,
          index,
          time: candle.time,
          close: candle.close,
        });
        break;
      }
      if (pivot.type === "LOW" && candle.low < pivot.price && candle.close > pivot.price) {
        sweeps.push({
          type: "SWEEP_LOW",
          direction: "BULLISH",
          level: pivot.price,
          pivotTime: pivot.time,
          index,
          time: candle.time,
          close: candle.close,
        });
        break;
      }
    }
  }
  return sweeps.sort((left, right) => left.index - right.index);
}

function sanitizeLiquiditySweep(sweep, precision) {
  if (!sweep) return null;
  return {
    type: sweep.type,
    direction: sweep.direction,
    level: roundPrice(sweep.level, precision),
    pivotTime: sweep.pivotTime,
    sweptAt: sweep.time,
    close: roundPrice(sweep.close, precision),
  };
}

function replayStructure(candles, pivotLength) {
  const pivots = findPivotPoints(candles, pivotLength);
  const events = [];
  let structure = "RANGE";
  let lastSwingHigh = null;
  let lastSwingLow = null;
  let highBroken = false;
  let lowBroken = false;
  let lastBos = null;
  let choch = null;
  let activeBreak = null;
  let pivotCursor = 0;

  for (let index = 0; index < candles.length; index++) {
    while (pivotCursor < pivots.length && pivots[pivotCursor].confirmIndex === index) {
      const pivot = pivots[pivotCursor++];
      if (pivot.type === "HIGH") {
        lastSwingHigh = pivot;
        highBroken = false;
      } else {
        lastSwingLow = pivot;
        lowBroken = false;
      }
    }

    const candle = candles[index];
    const breaksHigh = Boolean(lastSwingHigh && !highBroken && candle.close > lastSwingHigh.price);
    const breaksLow = Boolean(lastSwingLow && !lowBroken && candle.close < lastSwingLow.price);
    if (!breaksHigh && !breaksLow) continue;

    let direction;
    if (breaksHigh && breaksLow) {
      direction = candle.close >= candle.open ? "BULLISH" : "BEARISH";
    } else {
      direction = breaksHigh ? "BULLISH" : "BEARISH";
    }

    const pivot = direction === "BULLISH" ? lastSwingHigh : lastSwingLow;
    const type = structure !== "RANGE" && structure !== direction ? "CHoCH" : "BOS";
    if (direction === "BULLISH") {
      highBroken = true;
    } else {
      lowBroken = true;
    }
    structure = direction;

    const event = {
      type,
      direction,
      level: pivot.price,
      brokenAt: candle.time,
      close: candle.close,
      brokenAtIndex: index,
      pivotTime: pivot.time,
      pivotIndex: pivot.index,
      label: type,
    };
    events.push(event);
    activeBreak = event;
    if (type === "CHoCH") {
      choch = event;
    } else {
      lastBos = event;
    }
  }

  return { structure, events, lastBos, choch, activeBreak };
}

function findRollingBreak(candles) {
  const n = candles.length;
  const windowSize = Math.min(10, Math.max(3, Math.floor(n / 5)));
  for (let index = n - 1; index >= windowSize; index--) {
    const window = candles.slice(index - windowSize, index);
    const priorHigh = Math.max(...window.map((candle) => candle.high));
    const priorLow = Math.min(...window.map((candle) => candle.low));
    const candle = candles[index];
    let direction = null;
    let level = null;
    if (candle.close > priorHigh) {
      direction = "BULLISH";
      level = priorHigh;
    } else if (candle.close < priorLow) {
      direction = "BEARISH";
      level = priorLow;
    }
    if (!direction) continue;
    const event = {
      type: "BOS",
      direction,
      level,
      brokenAt: candle.time,
      close: candle.close,
      brokenAtIndex: index,
      pivotTime: window[window.length - 1]?.time || candle.time,
      pivotIndex: Math.max(0, index - windowSize),
      label: "BOS",
    };
    return {
      structure: direction,
      events: [event],
      lastBos: event,
      choch: null,
      activeBreak: event,
    };
  }
  return {
    structure: "RANGE",
    events: [],
    lastBos: null,
    choch: null,
    activeBreak: null,
  };
}

function findOrderBlock(candles, breakEvent) {
  const breakIndex = Math.max(0, Math.min(candles.length - 1, breakEvent.brokenAtIndex));
  const direction = breakEvent.direction;
  const windowStart = Math.max(0, breakIndex - 20);
  let candidateIndex = -1;

  for (let index = breakIndex - 1; index >= windowStart; index--) {
    const candle = candles[index];
    const isOpposing = direction === "BULLISH"
      ? candle.close < candle.open
      : candle.close > candle.open;
    if (isOpposing) {
      candidateIndex = index;
      break;
    }
  }

  if (candidateIndex === -1) {
    let extreme = direction === "BULLISH" ? Infinity : -Infinity;
    for (let index = windowStart; index < breakIndex; index++) {
      const candle = candles[index];
      if (direction === "BULLISH" ? candle.low < extreme : candle.high > extreme) {
        extreme = direction === "BULLISH" ? candle.low : candle.high;
        candidateIndex = index;
      }
    }
  }

  if (candidateIndex === -1) {
    candidateIndex = breakIndex > 0 ? breakIndex - 1 : 0;
  }

  const candle = candles[candidateIndex];
  const breakCandle = candles[breakIndex];
  return {
    direction,
    high: candle.high,
    low: candle.low,
    index: candidateIndex,
    startTime: candle.time,
    endTime: breakCandle.time,
  };
}

function findFairValueGap(candles, breakEvent, orderBlock) {
  const breakIndex = Math.max(0, Math.min(candles.length - 1, breakEvent.brokenAtIndex));
  const searchStart = Math.max(2, breakIndex - 30);
  const direction = breakEvent.direction;
  const candidates = [];

  for (let index = breakIndex; index >= searchStart; index--) {
    const first = candles[index - 2];
    const third = candles[index];
    if (direction === "BULLISH") {
      const low = first.high;
      const high = third.low;
      if (low < high) {
        candidates.push({
          direction,
          low,
          high,
          index,
          startTime: first.time,
          middleTime: candles[index - 1].time,
          endTime: third.time,
        });
      }
    } else {
      const low = third.high;
      const high = first.low;
      if (low < high) {
        candidates.push({
          direction,
          low,
          high,
          index,
          startTime: first.time,
          middleTime: candles[index - 1].time,
          endTime: third.time,
        });
      }
    }
  }

  if (!candidates.length) return null;
  const overlapping = candidates.find((candidate) =>
    candidate.index >= orderBlock.index &&
    candidate.low < orderBlock.high &&
    candidate.high > orderBlock.low
  );
  if (overlapping) return overlapping;
  return candidates.find((candidate) => candidate.index >= orderBlock.index) || candidates[0];
}

function chooseEntryRange({ direction, orderBlock, fvg, latestClose, tick }) {
  const isBullish = direction === "BULLISH";
  const isValid = (low, high) => high > low && (isBullish ? high < latestClose : low > latestClose);

  if (fvg) {
    const overlapLow = Math.max(orderBlock.low, fvg.low);
    const overlapHigh = Math.min(orderBlock.high, fvg.high);
    if (isValid(overlapLow, overlapHigh)) {
      return { low: overlapLow, high: overlapHigh, source: "OB+FVG" };
    }
  }

  if (isValid(orderBlock.low, orderBlock.high)) {
    return { low: orderBlock.low, high: orderBlock.high, source: "OB" };
  }

  if (isBullish) {
    const high = Math.min(orderBlock.high, latestClose - tick);
    if (high > orderBlock.low) {
      return { low: orderBlock.low, high, source: "OB" };
    }
  } else {
    const low = Math.max(orderBlock.low, latestClose + tick);
    if (low < orderBlock.high) {
      return { low, high: orderBlock.high, source: "OB" };
    }
  }
  return null;
}

function calculateAtr(candles, period = 14) {
  if (candles.length < 2) return 0;
  const slice = candles.slice(-(period + 1));
  let total = 0;
  let count = 0;
  for (let index = 1; index < slice.length; index++) {
    const candle = slice[index];
    const previous = slice[index - 1];
    const trueRange = Math.max(
      candle.high - candle.low,
      Math.abs(candle.high - previous.close),
      Math.abs(candle.low - previous.close)
    );
    if (Number.isFinite(trueRange)) {
      total += trueRange;
      count += 1;
    }
  }
  return count ? total / count : 0;
}

function sanitizeEvent(event, precision) {
  if (!event) return null;
  return {
    type: event.type,
    direction: event.direction,
    label: event.label || event.type,
    level: roundPrice(event.level, precision),
    brokenAt: event.brokenAt,
    close: roundPrice(event.close, precision),
  };
}

function buildNoSetupResult({ normalized, structure, precision, displaySymbol, symbol, timeframeLabel, resolution }) {
  const recent = normalized.slice(-20);
  const support = recent.length ? Math.min(...recent.map((candle) => candle.low)) : null;
  const resistance = recent.length ? Math.max(...recent.map((candle) => candle.high)) : null;
  const sweeps = findLiquiditySweeps(normalized);
  const liquiditySweep = sanitizeLiquiditySweep(sweeps[sweeps.length - 1], precision);
  const keyLevels = [];
  if (support !== null) keyLevels.push(`Support ${formatPrice(support, precision)}`);
  if (resistance !== null) keyLevels.push(`Resistance ${formatPrice(resistance, precision)}`);
  if (liquiditySweep) {
    keyLevels.push(`Liquidity sweep ${liquiditySweep.type === "SWEEP_HIGH" ? "above" : "below"} ${formatPrice(liquiditySweep.level, precision)}`);
  }
  const smc = {
    orderType: "NO_SETUP",
    structure: structure?.structure || "RANGE",
    lastBos: sanitizeEvent(structure?.lastBos, precision),
    choch: sanitizeEvent(structure?.choch, precision),
    events: (structure?.events || []).map((event) => sanitizeEvent(event, precision)),
    orderBlock: null,
    fvg: null,
    entryRange: null,
    entrySource: null,
    invalidationLevel: null,
    invalidationRule: "",
    riskReward: null,
    stopLoss: null,
    takeProfit1: null,
    takeProfit2: null,
    liquiditySweep,
  };
  return {
    smc,
    analysis: {
      symbol: displaySymbol || symbol,
      timeframe: timeframeLabel || resolution,
      trend: structure?.structure === "BULLISH"
        ? "Bullish structure without a valid entry zone"
        : structure?.structure === "BEARISH"
          ? "Bearish structure without a valid entry zone"
          : "Ranging market structure",
      bias: "NEUTRAL",
      confidence: "No setup",
      entryZone: "",
      stopLoss: "",
      takeProfit1: "",
      takeProfit2: "",
      keyLevels,
      patterns: liquiditySweep
        ? [liquiditySweep.type === "SWEEP_HIGH" ? "Liquidity sweep above highs" : "Liquidity sweep below lows"]
        : [],
      reasoning: "No confirmed structural break produced a valid order block entry zone beyond the latest close. Wait for a clean BOS or CHoCH before planning a limit setup.",
      smc,
    },
  };
}

export function analyzeSmcCandles({ candles, symbol, displaySymbol, resolution, timeframeLabel }) {
  const normalized = normalizeCandles(candles);
  const precision = getPricePrecision(displaySymbol, symbol);
  const tick = 10 ** -precision;

  if (normalized.length < 5) {
    return buildNoSetupResult({
      normalized,
      structure: { structure: "RANGE", events: [], lastBos: null, choch: null },
      precision,
      displaySymbol,
      symbol,
      timeframeLabel,
      resolution,
    });
  }

  let structure = replayStructure(normalized, 2);
  if (!structure.activeBreak) {
    structure = replayStructure(normalized, 1);
  }
  if (!structure.activeBreak) {
    structure = findRollingBreak(normalized);
  }
  if (!structure.activeBreak) {
    return buildNoSetupResult({
      normalized,
      structure,
      precision,
      displaySymbol,
      symbol,
      timeframeLabel,
      resolution,
    });
  }

  const activeBreak = structure.activeBreak;
  const direction = activeBreak.direction;
  const isBullish = direction === "BULLISH";
  const latestCandle = normalized[normalized.length - 1];
  const latestClose = roundPrice(latestCandle.close, precision);
  const sweeps = findLiquiditySweeps(normalized);
  const liquiditySweep = sanitizeLiquiditySweep(sweeps[sweeps.length - 1], precision);
  const orderBlock = findOrderBlock(normalized, activeBreak);
  const fvg = findFairValueGap(normalized, activeBreak, orderBlock);
  const entry = chooseEntryRange({ direction, orderBlock, fvg, latestClose, tick });

  if (!entry || !(orderBlock.high > orderBlock.low)) {
    return buildNoSetupResult({
      normalized,
      structure,
      precision,
      displaySymbol,
      symbol,
      timeframeLabel,
      resolution,
    });
  }

  let entryLow = roundPrice(entry.low, precision);
  let entryHigh = roundPrice(entry.high, precision);
  if (isBullish) {
    if (entryHigh >= latestClose) entryHigh = roundPrice(latestClose - tick, precision);
    if (entryLow >= entryHigh) entryLow = roundPrice(entryHigh - tick, precision);
  } else {
    if (entryLow <= latestClose) entryLow = roundPrice(latestClose + tick, precision);
    if (entryHigh <= entryLow) entryHigh = roundPrice(entryLow + tick, precision);
  }
  const entryLowPositive = entryLow > 0;
  const entryHighPositive = entryHigh > 0;
  if (!entryLowPositive || !entryHighPositive || entryLow >= entryHigh) {
    return buildNoSetupResult({
      normalized,
      structure,
      precision,
      displaySymbol,
      symbol,
      timeframeLabel,
      resolution,
    });
  }

  const entryMid = roundPrice((entryLow + entryHigh) / 2, precision);
  const atr = calculateAtr(normalized, 14);
  const buffer = Math.max(atr > 0 ? atr * 0.2 : latestClose * 0.0005, tick * 2);
  const invalidationLevel = roundPrice(isBullish ? orderBlock.low : orderBlock.high, precision);
  let stopLoss = roundPrice(isBullish ? orderBlock.low - buffer : orderBlock.high + buffer, precision);
  if (isBullish && stopLoss >= invalidationLevel) stopLoss = roundPrice(invalidationLevel - tick, precision);
  if (!isBullish && stopLoss <= invalidationLevel) stopLoss = roundPrice(invalidationLevel + tick, precision);

  const risk = Math.abs(entryMid - stopLoss);
  if (!(risk > 0) || !Number.isFinite(risk)) {
    return buildNoSetupResult({
      normalized,
      structure,
      precision,
      displaySymbol,
      symbol,
      timeframeLabel,
      resolution,
    });
  }

  let takeProfit1 = roundPrice(isBullish ? entryMid + 2 * risk : entryMid - 2 * risk, precision);
  let takeProfit2 = roundPrice(isBullish ? entryMid + 3 * risk : entryMid - 3 * risk, precision);
  if (isBullish) {
    let guard = 0;
    while ((takeProfit1 < entryMid + 2 * risk || takeProfit1 <= entryMid) && guard++ < 100) {
      takeProfit1 = roundPrice(takeProfit1 + tick, precision);
    }
    guard = 0;
    while ((takeProfit2 <= takeProfit1 || takeProfit2 < entryMid + 3 * risk) && guard++ < 100) {
      takeProfit2 = roundPrice(takeProfit2 + tick, precision);
    }
  } else {
    let guard = 0;
    while ((takeProfit1 > entryMid - 2 * risk || takeProfit1 >= entryMid) && guard++ < 100) {
      takeProfit1 = roundPrice(takeProfit1 - tick, precision);
    }
    guard = 0;
    while ((takeProfit2 >= takeProfit1 || takeProfit2 > entryMid - 3 * risk) && guard++ < 100) {
      takeProfit2 = roundPrice(takeProfit2 - tick, precision);
    }
  }

  const targetsOrdered = isBullish
    ? stopLoss < entryLow && entryHigh < takeProfit1 && takeProfit1 < takeProfit2
    : stopLoss > entryHigh && entryLow > takeProfit1 && takeProfit1 > takeProfit2;
  if (!targetsOrdered || takeProfit1 <= 0 || takeProfit2 <= 0) {
    return buildNoSetupResult({
      normalized,
      structure,
      precision,
      displaySymbol,
      symbol,
      timeframeLabel,
      resolution,
    });
  }

  const orderType = isBullish ? "BUY_LIMIT" : "SELL_LIMIT";
  const sanitizedEvents = structure.events.map((event) => sanitizeEvent(event, precision));
  const lastBos = sanitizeEvent(structure.lastBos, precision);
  const choch = sanitizeEvent(structure.choch, precision);
  const orderBlockResult = {
    direction,
    high: roundPrice(orderBlock.high, precision),
    low: roundPrice(orderBlock.low, precision),
    startTime: orderBlock.startTime,
    endTime: orderBlock.endTime,
  };
  const fvgResult = fvg
    ? {
      direction: fvg.direction,
      high: roundPrice(fvg.high, precision),
      low: roundPrice(fvg.low, precision),
      startTime: fvg.startTime,
      middleTime: fvg.middleTime,
      endTime: fvg.endTime,
    }
    : null;
  const invalidationRule = `Cancel the pending ${orderType} if a candle closes ${isBullish ? "below" : "above"} ${formatPrice(invalidationLevel, precision)} before entry fills. After entry, use the stop loss at ${formatPrice(stopLoss, precision)}.`;
  const rewardTp1 = Math.abs(takeProfit1 - entryMid);
  const rewardTp2 = Math.abs(takeProfit2 - entryMid);
  const riskReward = {
    entry: entryMid,
    risk: roundPrice(risk, precision),
    rewardTp1: roundPrice(rewardTp1, precision),
    rewardTp2: roundPrice(rewardTp2, precision),
    ratioTp1: Number((rewardTp1 / risk).toFixed(2)),
    ratioTp2: Number((rewardTp2 / risk).toFixed(2)),
  };

  const smc = {
    orderType,
    structure: structure.structure,
    lastBos,
    choch,
    events: sanitizedEvents,
    orderBlock: orderBlockResult,
    fvg: fvgResult,
    entryRange: { low: entryLow, high: entryHigh },
    entrySource: entry.source,
    invalidationLevel,
    invalidationRule,
    riskReward,
    stopLoss,
    takeProfit1,
    takeProfit2,
    liquiditySweep,
  };

  const patterns = [];
  patterns.push(isBullish ? "Bullish order block" : "Bearish order block");
  if (fvgResult) {
    patterns.push(isBullish ? "Bullish fair value gap" : "Bearish fair value gap");
  }
  if (sanitizedEvents.some((event) => event.type === "BOS")) patterns.push("BOS");
  if (sanitizedEvents.some((event) => event.type === "CHoCH")) patterns.push("CHoCH");
  if (entry.source === "OB+FVG") patterns.push("OB + FVG confluence");
  if (liquiditySweep) {
    patterns.push(liquiditySweep.type === "SWEEP_HIGH" ? "Liquidity sweep above highs" : "Liquidity sweep below lows");
  }

  const keyLevels = [];
  if (lastBos) keyLevels.push(`BOS ${lastBos.direction} @ ${formatPrice(lastBos.level, precision)}`);
  if (choch) keyLevels.push(`CHoCH ${choch.direction} @ ${formatPrice(choch.level, precision)}`);
  keyLevels.push(`Order block ${formatPrice(orderBlockResult.low, precision)} - ${formatPrice(orderBlockResult.high, precision)}`);
  if (fvgResult) {
    keyLevels.push(`FVG ${formatPrice(fvgResult.low, precision)} - ${formatPrice(fvgResult.high, precision)}`);
  }
  if (liquiditySweep) {
    keyLevels.push(`Liquidity sweep ${liquiditySweep.type === "SWEEP_HIGH" ? "above" : "below"} ${formatPrice(liquiditySweep.level, precision)}`);
  }
  keyLevels.push(`Invalidation ${formatPrice(invalidationLevel, precision)}`);

  let confidenceScore = 66;
  if (entry.source === "OB+FVG") confidenceScore += 10;
  if (choch) confidenceScore += 4;
  if (structure.structure === direction) confidenceScore += 5;
  if (activeBreak.brokenAtIndex >= normalized.length - 15) confidenceScore += 5;
  if (liquiditySweep && liquiditySweep.direction === direction) confidenceScore += 4;
  confidenceScore = Math.min(confidenceScore, 92);
  const confidenceLabel = confidenceScore >= 80 ? "High" : confidenceScore >= 70 ? "Medium" : "Moderate";
  const confidence = `${confidenceLabel} (${confidenceScore}%)`;

  const directionWord = isBullish ? "bullish" : "bearish";
  const sweepReasoning = liquiditySweep
    ? ` Liquidity was swept ${liquiditySweep.type === "SWEEP_HIGH" ? "above" : "below"} ${formatPrice(liquiditySweep.level, precision)} and reclaimed at ${formatPrice(liquiditySweep.close, precision)}.`
    : "";
  const fvgReasoning = fvgResult
    ? entry.source === "OB+FVG"
      ? ` that overlaps the ${formatPrice(fvgResult.low, precision)} - ${formatPrice(fvgResult.high, precision)} fair value gap`
      : `, with a separate fair value gap at ${formatPrice(fvgResult.low, precision)} - ${formatPrice(fvgResult.high, precision)},`
    : "";
  const reasoning = [
    `Price shifted ${directionWord} with ${activeBreak.type === "CHoCH" ? "a CHoCH" : "a BOS"} beyond ${formatPrice(activeBreak.level, precision)} at ${formatPrice(activeBreak.close, precision)}.`,
    `The ${directionWord} order block at ${formatPrice(orderBlockResult.low, precision)} - ${formatPrice(orderBlockResult.high, precision)}${fvgReasoning} gives a ${orderType} entry at ${formatPrice(entryLow, precision)} - ${formatPrice(entryHigh, precision)}.`,
    `Invalidation is a close ${isBullish ? "below" : "above"} ${formatPrice(invalidationLevel, precision)} before fill; stop loss is ${formatPrice(stopLoss, precision)}, TP1 is ${formatPrice(takeProfit1, precision)} (${riskReward.ratioTp1}R), and TP2 is ${formatPrice(takeProfit2, precision)} (${riskReward.ratioTp2}R).${sweepReasoning}`,
  ].join(" ");

  const analysis = {
    symbol: displaySymbol || symbol,
    timeframe: timeframeLabel || resolution,
    trend: isBullish ? "Bullish market structure" : "Bearish market structure",
    bias: isBullish ? "BULLISH" : "BEARISH",
    confidence,
    entryZone: formatPrice(entryMid, precision),
    stopLoss: formatPrice(stopLoss, precision),
    takeProfit1: formatPrice(takeProfit1, precision),
    takeProfit2: formatPrice(takeProfit2, precision),
    keyLevels,
    patterns,
    reasoning,
    smc,
  };

  return { analysis, smc };
}

function parseNumeric(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/,/g, "");
  const direct = Number(cleaned.trim());
  if (Number.isFinite(direct)) return direct;
  const numbers = cleaned.match(/\d+(?:\.\d+)?/g);
  if (!numbers?.length) return null;
  const parsed = numbers.map(Number).filter(Number.isFinite);
  if (parsed.length === 1) return parsed[0];
  return parsed.length >= 2 ? (parsed[0] + parsed[1]) / 2 : parsed[0];
}

export function buildOutcomeSetup(scan) {
  if (!scan || typeof scan !== "object") return null;
  const smc = scan.smc && typeof scan.smc === "object" ? scan.smc : {};
  let orderType = smc.orderType;
  let direction = null;

  if (orderType === "BUY_LIMIT") direction = "BULLISH";
  if (orderType === "SELL_LIMIT") direction = "BEARISH";

  if (!direction && (!scan.mode || scan.mode === "live")) {
    if (scan.bias === "BULLISH") {
      direction = "BULLISH";
      orderType = "BUY_LIMIT";
    } else if (scan.bias === "BEARISH") {
      direction = "BEARISH";
      orderType = "SELL_LIMIT";
    }
  }
  if (!direction) return null;

  let entryLow = null;
  let entryHigh = null;
  let hasRange = false;
  if (smc.entryRange && typeof smc.entryRange === "object") {
    const rangeLow = parseNumeric(smc.entryRange.low);
    const rangeHigh = parseNumeric(smc.entryRange.high);
    if (rangeLow !== null && rangeHigh !== null && rangeHigh > rangeLow) {
      entryLow = rangeLow;
      entryHigh = rangeHigh;
      hasRange = true;
    }
  }
  if (!hasRange) {
    const entry = parseNumeric(scan.entryZone);
    if (entry === null || entry <= 0) return null;
    entryLow = entry;
    entryHigh = entry;
  }

  const stopLoss = parseNumeric(smc.stopLoss ?? scan.stopLoss);
  const takeProfit1 = parseNumeric(smc.takeProfit1 ?? scan.takeProfit1);
  const takeProfit2 = parseNumeric(smc.takeProfit2 ?? scan.takeProfit2);
  const invalidationLevel = parseNumeric(smc.invalidationLevel ?? scan.invalidationLevel ?? stopLoss);
  const values = [entryLow, entryHigh, stopLoss, takeProfit1, takeProfit2, invalidationLevel];
  if (values.some((value) => value === null || !Number.isFinite(value) || value <= 0)) return null;
  if (hasRange && entryLow >= entryHigh) return null;

  const entryMid = (entryLow + entryHigh) / 2;
  if (direction === "BULLISH") {
    if (!(stopLoss < entryLow && takeProfit1 > entryHigh && takeProfit2 > takeProfit1)) return null;
  } else if (!(stopLoss > entryHigh && takeProfit1 < entryLow && takeProfit2 < takeProfit1)) {
    return null;
  }

  return {
    orderType,
    direction,
    entryLow,
    entryHigh,
    stopLoss,
    takeProfit1,
    takeProfit2,
    invalidationLevel,
  };
}

function roundSetupLevel(value) {
  return Number.isFinite(value) ? Number(value.toPrecision(8)) : null;
}

function timeLabel(unixSeconds) {
  return new Date(unixSeconds * 1000).toISOString();
}

export function evaluateSetupOutcome({ setup, candles, createdAt }) {
  if (!setup || !["BULLISH", "BEARISH"].includes(setup.direction)) {
    const invalidSetupError = new Error("A valid limit setup is required to evaluate outcomes.");
    invalidSetupError.status = 400;
    throw invalidSetupError;
  }

  const requiredNumbers = [
    setup.entryLow,
    setup.entryHigh,
    setup.stopLoss,
    setup.takeProfit1,
    setup.takeProfit2,
    setup.invalidationLevel,
  ];
  if (requiredNumbers.some((value) => !Number.isFinite(Number(value)) || Number(value) <= 0)) {
    const invalidLevelsError = new Error("The scan setup levels are incomplete.");
    invalidLevelsError.status = 400;
    throw invalidLevelsError;
  }

  const direction = setup.direction;
  const isBullish = direction === "BULLISH";
  const entryLow = Number(setup.entryLow);
  const entryHigh = Number(setup.entryHigh);
  const stopLoss = Number(setup.stopLoss);
  const takeProfit1 = Number(setup.takeProfit1);
  const takeProfit2 = Number(setup.takeProfit2);
  const invalidationLevel = Number(setup.invalidationLevel);
  const orderType = setup.orderType || (isBullish ? "BUY_LIMIT" : "SELL_LIMIT");
  const createdMs = Date.parse(createdAt);
  const createdSec = Number.isFinite(createdMs) ? Math.floor(createdMs / 1000) : null;
  const orderedCandles = normalizeCandles(candles)
    .filter((candle) => createdSec === null || candle.time >= createdSec);

  const baseResult = {
    entered: false,
    entryCandleTime: null,
    exitCandleTime: null,
    tp1CandleTime: null,
    checkedCandles: orderedCandles.length,
    firstEvaluatedCandleTime: orderedCandles[0]?.time ?? null,
    lastEvaluatedCandleTime: orderedCandles[orderedCandles.length - 1]?.time ?? null,
  };
  const result = (outcome, outcomeReason, extra = {}) => ({
    ...baseResult,
    ...extra,
    outcome,
    outcomeReason,
  });

  if (!orderedCandles.length) {
    return result("PENDING", "Waiting for a completed candle after the scan time.");
  }

  let entered = false;
  let entryCandleTime = null;
  let tp1Hit = false;
  let tp1CandleTime = null;

  for (const candle of orderedCandles) {
    if (!entered) {
      const wouldFill = candle.low <= entryHigh && candle.high >= entryLow;
      const closesBeyondInvalidation = isBullish
        ? candle.close < invalidationLevel
        : candle.close > invalidationLevel;
      if (!wouldFill) {
        if (closesBeyondInvalidation) {
          return result(
            "INVALIDATED",
            `Candle closed at ${roundSetupLevel(candle.close)} beyond the invalidation level ${roundSetupLevel(invalidationLevel)} before the ${orderType} filled (${timeLabel(candle.time)}).`,
            { exitCandleTime: candle.time }
          );
        }
        continue;
      }
      entered = true;
      entryCandleTime = candle.time;
    }

    const hitStop = isBullish ? candle.low <= stopLoss : candle.high >= stopLoss;
    const hitTp1 = isBullish ? candle.high >= takeProfit1 : candle.low <= takeProfit1;
    const hitTp2 = isBullish ? candle.high >= takeProfit2 : candle.low <= takeProfit2;

    if (hitStop) {
      if (tp1Hit) {
        return result(
          "TP1_HIT",
          `TP1 ${roundSetupLevel(takeProfit1)} was reached at ${timeLabel(tp1CandleTime)}; stop loss ${roundSetupLevel(stopLoss)} was later hit at ${timeLabel(candle.time)}.`,
          { entered: true, entryCandleTime, tp1CandleTime, exitCandleTime: candle.time }
        );
      }
      return result(
        "SL_HIT",
        `Stop loss ${roundSetupLevel(stopLoss)} was hit at ${timeLabel(candle.time)} before TP1 ${roundSetupLevel(takeProfit1)}.`,
        { entered: true, entryCandleTime, exitCandleTime: candle.time }
      );
    }

    if (hitTp2) {
      return result(
        "TP2_HIT",
        `Take profit 2 ${roundSetupLevel(takeProfit2)} was reached at ${timeLabel(candle.time)}.`,
        { entered: true, entryCandleTime, tp1CandleTime, exitCandleTime: candle.time }
      );
    }

    if (hitTp1 && !tp1Hit) {
      tp1Hit = true;
      tp1CandleTime = candle.time;
    }
  }

  if (tp1Hit) {
    return result(
      "TP1_HIT",
      `Take profit 1 ${roundSetupLevel(takeProfit1)} was reached at ${timeLabel(tp1CandleTime)}; waiting for TP2 ${roundSetupLevel(takeProfit2)} or stop loss ${roundSetupLevel(stopLoss)}.`,
      { entered: true, entryCandleTime, tp1CandleTime }
    );
  }

  if (entered) {
    return result(
      "PENDING",
      `Entry zone ${roundSetupLevel(entryLow)} - ${roundSetupLevel(entryHigh)} was filled at ${timeLabel(entryCandleTime)}; waiting for TP1 ${roundSetupLevel(takeProfit1)} or stop loss ${roundSetupLevel(stopLoss)}.`,
      { entered: true, entryCandleTime }
    );
  }

  return result(
    "PENDING",
    `Waiting for price to reach the ${orderType} entry zone ${roundSetupLevel(entryLow)} - ${roundSetupLevel(entryHigh)}; invalidation is a candle close ${isBullish ? "below" : "above"} ${roundSetupLevel(invalidationLevel)}.`
  );
}
