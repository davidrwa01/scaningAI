const PROFIT_FILL = "rgba(34, 197, 94, 0.10)";
const PROFIT_EXTENSION_FILL = "rgba(34, 197, 94, 0.14)";
const RISK_FILL = "rgba(239, 68, 68, 0.12)";
const ENTRY_FILL = "rgba(59, 130, 246, 0.22)";
const PROFIT_STROKE = "rgba(34, 197, 94, 0.62)";
const RISK_STROKE = "rgba(239, 68, 68, 0.6)";
const ENTRY_STROKE = "rgba(59, 130, 246, 0.9)";
const LABEL_FILL = "rgba(9, 9, 11, 0.84)";
const LABEL_TEXT = "#ffffff";
const FONT_FAMILY = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

function toPositivePrice(value) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

export function parsePriceValues(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? [value] : [];
  }
  const matches = String(value ?? "").match(/\d[\d,]*(?:\.\d+)?/g) || [];
  return matches
    .map((item) => toPositivePrice(item))
    .filter((price) => price !== null);
}

export function formatToolPrice(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "-";
  return Number(numeric.toPrecision(8)).toString();
}

export function formatToolZone(tool) {
  if (!tool) return "-";
  if (tool.entryHigh > tool.entryLow) {
    return `${formatToolPrice(tool.entryLow)} - ${formatToolPrice(tool.entryHigh)}`;
  }
  return formatToolPrice(tool.entry);
}

export function getPositionTool(analysis, smc = null) {
  if (!analysis && !smc) return null;
  const activeSmc = smc || analysis?.smc || null;
  let side = null;
  let orderLabel = "";
  if (activeSmc?.orderType === "BUY_LIMIT") {
    side = "LONG";
    orderLabel = "Buy limit";
  } else if (activeSmc?.orderType === "SELL_LIMIT") {
    side = "SHORT";
    orderLabel = "Sell limit";
  } else if (analysis?.bias === "BULLISH") {
    side = "LONG";
    orderLabel = "Long setup";
  } else if (analysis?.bias === "BEARISH") {
    side = "SHORT";
    orderLabel = "Short setup";
  }
  if (!side) return null;

  let entryLow = null;
  let entryHigh = null;
  const rangeLow = toPositivePrice(activeSmc?.entryRange?.low);
  const rangeHigh = toPositivePrice(activeSmc?.entryRange?.high);
  if (rangeLow !== null && rangeHigh !== null && rangeHigh > rangeLow) {
    entryLow = rangeLow;
    entryHigh = rangeHigh;
  } else {
    const parsedEntry = parsePriceValues(analysis?.entryZone);
    if (parsedEntry.length >= 2) {
      entryLow = Math.min(parsedEntry[0], parsedEntry[1]);
      entryHigh = Math.max(parsedEntry[0], parsedEntry[1]);
    } else if (parsedEntry.length === 1) {
      entryLow = parsedEntry[0];
      entryHigh = parsedEntry[0];
    }
  }
  if (entryLow === null || entryHigh === null || entryLow > entryHigh) return null;
  const entry = (entryLow + entryHigh) / 2;

  const stopLoss = toPositivePrice(activeSmc?.stopLoss ?? analysis?.stopLoss);
  const parsedTargets = [
    toPositivePrice(activeSmc?.takeProfit1 ?? analysis?.takeProfit1),
    toPositivePrice(activeSmc?.takeProfit2 ?? analysis?.takeProfit2),
  ].filter((price) => price !== null);
  const stopIsValid = stopLoss !== null && (side === "LONG" ? stopLoss < entry : stopLoss > entry);
  const targets = parsedTargets
    .filter((price) => (side === "LONG" ? price > entry : price < entry))
    .sort((left, right) => (side === "LONG" ? left - right : right - left));
  if (!stopIsValid || !targets.length) return null;

  const takeProfit1 = targets[0];
  const takeProfit2 = targets[1] ?? targets[0];
  const hasSecondTarget = takeProfit2 !== takeProfit1;
  const risk = Math.abs(entry - stopLoss);
  const rewardTp1 = Math.abs(takeProfit1 - entry);
  const rewardTp2 = Math.abs(takeProfit2 - entry);
  const ratioTp1 = Number((rewardTp1 / risk).toFixed(2));
  const ratioTp2 = Number((rewardTp2 / risk).toFixed(2));

  return {
    side,
    orderLabel,
    entry,
    entryLow,
    entryHigh,
    stopLoss,
    takeProfit1,
    takeProfit2,
    hasSecondTarget,
    finalTargetLabel: hasSecondTarget ? "TP2" : "TP1",
    ratioTp1,
    ratioTp2,
  };
}

function roundedRectPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawLabelPill(ctx, text, x, y, maxWidth) {
  ctx.font = `600 10px ${FONT_FAMILY}`;
  const labelWidth = Math.ceil(ctx.measureText(text).width) + 14;
  const labelHeight = 18;
  if (labelWidth > maxWidth || maxWidth < 40) return;
  roundedRectPath(ctx, x, y, labelWidth, labelHeight, 4);
  ctx.fillStyle = LABEL_FILL;
  ctx.fill();
  ctx.fillStyle = LABEL_TEXT;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 7, y + labelHeight / 2 + 0.5);
}

function drawBoxes(target, tool, series) {
  if (!tool || !series) return;
  target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
    const width = mediaSize.width;
    const yEntry = series.priceToCoordinate(tool.entry);
    const yEntryLow = series.priceToCoordinate(tool.entryLow);
    const yEntryHigh = series.priceToCoordinate(tool.entryHigh);
    const yStop = series.priceToCoordinate(tool.stopLoss);
    const yTp1 = series.priceToCoordinate(tool.takeProfit1);
    const yTp2 = series.priceToCoordinate(tool.takeProfit2);
    if (![yEntry, yStop, yTp1, yTp2].every(Number.isFinite)) return;

    const profitTop = Math.min(yEntry, yTp2);
    const profitHeight = Math.abs(yTp2 - yEntry);
    const riskTop = Math.min(yEntry, yStop);
    const riskHeight = Math.abs(yStop - yEntry);
    if (profitHeight > 0) {
      ctx.fillStyle = PROFIT_FILL;
      ctx.fillRect(0, profitTop, width, profitHeight);
      if (Math.abs(yTp2 - yTp1) > 0.5) {
        ctx.fillStyle = PROFIT_EXTENSION_FILL;
        ctx.fillRect(0, Math.min(yTp1, yTp2), width, Math.abs(yTp2 - yTp1));
      }
      ctx.strokeStyle = PROFIT_STROKE;
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, profitTop + 0.5, Math.max(width - 1, 0), Math.max(profitHeight - 1, 0));
    }
    if (riskHeight > 0) {
      ctx.fillStyle = RISK_FILL;
      ctx.fillRect(0, riskTop, width, riskHeight);
      ctx.strokeStyle = RISK_STROKE;
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, riskTop + 0.5, Math.max(width - 1, 0), Math.max(riskHeight - 1, 0));
    }

    if (Number.isFinite(yEntryLow) && Number.isFinite(yEntryHigh)) {
      const bandTop = Math.min(yEntryLow, yEntryHigh);
      const bandHeight = Math.max(Math.abs(yEntryHigh - yEntryLow), 1);
      ctx.fillStyle = ENTRY_FILL;
      ctx.fillRect(0, bandTop, width, bandHeight);
      ctx.strokeStyle = ENTRY_STROKE;
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, bandTop + 0.5, Math.max(width - 1, 0), Math.max(bandHeight - 1, 0));
    }

    ctx.strokeStyle = ENTRY_STROKE;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, yEntry);
    ctx.lineTo(width, yEntry);
    ctx.stroke();
  });
}

function drawLabels(target, tool, series) {
  if (!tool || !series) return;
  target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
    const width = mediaSize.width;
    const yEntry = series.priceToCoordinate(tool.entry);
    const yStop = series.priceToCoordinate(tool.stopLoss);
    const yTp2 = series.priceToCoordinate(tool.takeProfit2);
    if (![yEntry, yStop, yTp2].every(Number.isFinite)) return;

    const profitTop = Math.min(yEntry, yTp2);
    const profitHeight = Math.abs(yTp2 - yEntry);
    const riskTop = Math.min(yEntry, yStop);
    const riskHeight = Math.abs(yStop - yEntry);
    const maxLabelWidth = Math.max(width - 20, 0);

    if (profitHeight >= 24) {
      const targetSide = yTp2 < yEntry ? yTp2 + 6 : yTp2 - 24;
      const labelY = Math.min(Math.max(targetSide, profitTop + 4), profitTop + profitHeight - 22);
      const rewardText = tool.hasSecondTarget ? `1:${tool.ratioTp2}` : `1:${tool.ratioTp1}`;
      drawLabelPill(
        ctx,
        `${tool.finalTargetLabel} PROFIT ZONE  R:R ${rewardText}`,
        8,
        labelY,
        maxLabelWidth
      );
    }
    if (riskHeight >= 24) {
      const stopSide = yStop < yEntry ? yStop + 6 : yStop - 24;
      const labelY = Math.min(Math.max(stopSide, riskTop + 4), riskTop + riskHeight - 22);
      drawLabelPill(ctx, "RISK ZONE  -1R", 8, labelY, maxLabelWidth);
    }
  });
}

class PositionBoxRenderer {
  constructor(source) {
    this._source = source;
  }

  draw(target) {
    drawBoxes(target, this._source._data, this._source._series);
  }
}

class PositionLabelRenderer {
  constructor(source) {
    this._source = source;
  }

  draw(target) {
    drawLabels(target, this._source._data, this._source._series);
  }
}

class PositionBoxPaneView {
  constructor(source) {
    this._source = source;
    this._renderer = new PositionBoxRenderer(source);
  }

  zOrder() {
    return "normal";
  }

  renderer() {
    return this._source._data ? this._renderer : null;
  }
}

class PositionLabelPaneView {
  constructor(source) {
    this._source = source;
    this._renderer = new PositionLabelRenderer(source);
  }

  zOrder() {
    return "top";
  }

  renderer() {
    return this._source._data ? this._renderer : null;
  }
}

export class PositionToolPrimitive {
  constructor() {
    this._data = null;
    this._series = null;
    this._requestUpdate = null;
    this._paneViews = [
      new PositionBoxPaneView(this),
      new PositionLabelPaneView(this),
    ];
  }

  attached({ series, requestUpdate }) {
    this._series = series;
    this._requestUpdate = requestUpdate;
  }

  detached() {
    this._series = null;
    this._requestUpdate = null;
  }

  setData(data) {
    this._data = data || null;
    this._requestUpdate?.();
  }

  updateAllViews() {}

  paneViews() {
    return this._paneViews;
  }

  autoscaleInfo() {
    const tool = this._data;
    if (!tool) return null;
    const values = [
      tool.entryLow,
      tool.entryHigh,
      tool.stopLoss,
      tool.takeProfit1,
      tool.takeProfit2,
    ].filter((value) => Number.isFinite(value));
    if (!values.length) return null;
    return {
      priceRange: {
        minValue: Math.min(...values),
        maxValue: Math.max(...values),
      },
    };
  }
}
