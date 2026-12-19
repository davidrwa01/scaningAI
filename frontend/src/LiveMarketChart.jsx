import { useEffect, useRef, useState } from "react";
import { CandlestickChart, Loader2, Maximize2, Minimize2, RotateCcw } from "lucide-react";
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  LineStyle,
} from "lightweight-charts";
import {
  formatToolPrice,
  formatToolZone,
  getPositionTool,
  PositionToolPrimitive,
} from "./positionTool.js";

function getChartPrice(value) {
  const prices = String(value ?? "").match(/(?<![A-Za-z0-9])\d[\d,]*(?:\.\d+)?(?![A-Za-z0-9])/g) || [];
  const parsed = prices.map((price) => Number(price.replace(/,/g, ""))).filter(Number.isFinite);
  if (!parsed.length) return null;
  return parsed.length > 1 ? (parsed[0] + parsed[1]) / 2 : parsed[0];
}

function formatChartSymbol(symbol) {
  const value = String(symbol || "");
  const match = /^[A-Z]+:([A-Z]{3})_([A-Z]{3})$/.exec(value);
  if (match) return `${match[1]}/${match[2]}`;
  return value || "Live market";
}

function formatMarketTimestamp(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const date = new Date(seconds * 1000);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  return date.toLocaleString([], {
    ...(sameDay ? {} : { weekday: "short", month: "short", day: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });
}

function formatUpdateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

const PROVIDER_LABELS = {
  finnhub: "Market data via Finnhub",
  yahoo: "Market data via Yahoo Finance",
};
const SMC_COLORS = {
  orderBlock: "#f59e0b",
  fvg: "#8b5cf6",
  invalidation: "#ea580c",
  bosBullish: "#16a34a",
  bosBearish: "#dc2626",
  choch: "#f59e0b",
};

export default function LiveMarketChart({
  candles = [],
  analysis,
  smc,
  loading,
  error,
  symbol,
  resolution,
  provider,
  updatedAt,
  latestCandleTime,
  marketStatus,
  refreshing = false,
  refreshError = "",
  theme,
}) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const seriesRef = useRef(null);
  const markersRef = useRef(null);
  const priceLinesRef = useRef([]);
  const positionToolRef = useRef(null);
  const viewKeyRef = useRef("");
  const dataLengthRef = useRef(0);
  const [showSmc, setShowSmc] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const timeframeLabel = {
    "1": "1m",
    "5": "5m",
    "15": "15m",
    "30": "30m",
    "60": "1H",
    "240": "4H",
    D: "1D",
    W: "1W",
    M: "1M",
  }[resolution] || resolution;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const styles = window.getComputedStyle(container);
    const surfaceColor = styles.getPropertyValue("--surface").trim() || "#ffffff";
    const textColor = styles.getPropertyValue("--text").trim() || "#1f2937";
    const borderColor = styles.getPropertyValue("--border").trim() || "#d1d5db";
    const chart = createChart(container, {
      autoSize: true,
      height: 420,
      layout: {
        background: { type: ColorType.Solid, color: surfaceColor },
        textColor,
      },
      grid: {
        vertLines: { color: borderColor },
        horzLines: { color: borderColor },
      },
      rightPriceScale: { borderColor },
      timeScale: { borderColor, timeVisible: true, secondsVisible: false },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        axisPressedMouseMove: true,
        axisDoubleClickReset: true,
        mouseWheel: true,
        pinch: true,
      },
      kineticScroll: { mouse: false, touch: true },
    });
    const series = chart.addSeries(CandlestickSeries, {
      upColor: "#16a34a",
      downColor: "#dc2626",
      borderVisible: false,
      wickUpColor: "#16a34a",
      wickDownColor: "#dc2626",
    });
    const positionTool = new PositionToolPrimitive();
    series.attachPrimitive(positionTool);
    chartRef.current = chart;
    seriesRef.current = series;
    markersRef.current = createSeriesMarkers(series, []);
    positionToolRef.current = positionTool;

    return () => {
      series.detachPrimitive(positionTool);
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      markersRef.current = null;
      positionToolRef.current = null;
      priceLinesRef.current = [];
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    const container = containerRef.current;
    if (!chart || !container) return;
    const styles = window.getComputedStyle(container);
    const surfaceColor = styles.getPropertyValue("--surface").trim() || "#ffffff";
    const textColor = styles.getPropertyValue("--text").trim() || "#1f2937";
    const borderColor = styles.getPropertyValue("--border").trim() || "#d1d5db";
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: surfaceColor },
        textColor,
      },
      grid: {
        vertLines: { color: borderColor },
        horzLines: { color: borderColor },
      },
      rightPriceScale: { borderColor },
      timeScale: { borderColor },
    });
  }, [theme]);

  useEffect(() => {
    if (!expanded) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [expanded]);

  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;

    for (const priceLine of priceLinesRef.current) {
      series.removePriceLine(priceLine);
    }
    priceLinesRef.current = [];
    markersRef.current?.setMarkers([]);

    const activeSmc = smc || analysis?.smc || null;
    const positionTool = getPositionTool(analysis, activeSmc);
    positionToolRef.current?.setData(positionTool);

    const rawCandles = Array.isArray(candles) ? candles : [];
    const chartCandles = [];
    const seenTimes = new Set();
    for (const candle of rawCandles) {
      const time = Number(candle?.time);
      const open = Number(candle?.open);
      const high = Number(candle?.high);
      const low = Number(candle?.low);
      const close = Number(candle?.close);
      if (![time, open, high, low, close].every(Number.isFinite)) continue;
      if ([time, open, high, low, close].some((value) => value <= 0)) continue;
      const candleTime = Math.floor(time);
      if (seenTimes.has(candleTime)) continue;
      seenTimes.add(candleTime);
      chartCandles.push({
        time: candleTime,
        open,
        high: Math.max(high, open, close),
        low: Math.min(low, open, close),
        close,
      });
    }
    chartCandles.sort((a, b) => a.time - b.time);

    const visibleRange = chart.timeScale().getVisibleLogicalRange();
    const previousLength = dataLengthRef.current;
    const wasAtRightEdge = Boolean(
      visibleRange &&
      previousLength > 0 &&
      visibleRange.to >= previousLength - 2
    );
    series.setData(chartCandles);
    dataLengthRef.current = chartCandles.length;

    if (!chartCandles.length) {
      viewKeyRef.current = "";
      return;
    }
    const viewKey = [symbol || "", resolution || ""].join("|");
    const shouldFitView = viewKey !== viewKeyRef.current;
    if (shouldFitView) {
      viewKeyRef.current = viewKey;
      chart.timeScale().fitContent();
    } else if (chartCandles.length && wasAtRightEdge) {
      chart.timeScale().scrollToRealTime();
    } else if (chartCandles.length && visibleRange) {
      chart.timeScale().setVisibleLogicalRange(visibleRange);
    }
    if (!analysis) return;

    const dataMin = Math.min(...chartCandles.map((candle) => candle.low));
    const dataMax = Math.max(...chartCandles.map((candle) => candle.high));
    const pricePadding = Math.max((dataMax - dataMin) * 0.5, dataMax * 0.01);
    const canPlotPrice = (price) =>
      Number.isFinite(price) &&
      price > 0 &&
      price >= dataMin - pricePadding &&
      price <= dataMax + pricePadding;
    const addPriceLine = ({ title, price, color, lineStyle = LineStyle.Dashed, ignoreRange = false }) => {
      const numericPrice = Number(price);
      if (!Number.isFinite(numericPrice) || numericPrice <= 0) return;
      if (!ignoreRange && !canPlotPrice(numericPrice)) return;
      priceLinesRef.current.push(series.createPriceLine({
        price: numericPrice,
        color,
        lineWidth: 1,
        lineStyle,
        axisLabelVisible: true,
        title,
      }));
    };
    const levels = positionTool
      ? [
        { title: "Entry", value: positionTool.entry, color: "#2563eb" },
        { title: "Stop loss", value: positionTool.stopLoss, color: "#dc2626" },
        { title: "Take profit 1", value: positionTool.takeProfit1, color: "#16a34a" },
        { title: "Take profit 2", value: positionTool.takeProfit2, color: "#15803d" },
      ]
      : [
        { title: "Entry", value: getChartPrice(analysis.entryZone), color: "#2563eb" },
        { title: "Stop loss", value: getChartPrice(analysis.stopLoss), color: "#dc2626" },
        { title: "Take profit 1", value: getChartPrice(analysis.takeProfit1), color: "#16a34a" },
        { title: "Take profit 2", value: getChartPrice(analysis.takeProfit2), color: "#15803d" },
      ];
    for (const level of levels) {
      addPriceLine({
        title: level.title,
        price: level.value,
        color: level.color,
        ignoreRange: Boolean(positionTool),
      });
    }

    if (!showSmc || !activeSmc) return;

    if (activeSmc.orderBlock) {
      addPriceLine({ title: "OB high", price: activeSmc.orderBlock.high, color: SMC_COLORS.orderBlock });
      addPriceLine({ title: "OB low", price: activeSmc.orderBlock.low, color: SMC_COLORS.orderBlock });
    }
    if (activeSmc.fvg) {
      addPriceLine({
        title: "FVG high",
        price: activeSmc.fvg.high,
        color: SMC_COLORS.fvg,
        lineStyle: LineStyle.Dotted,
      });
      addPriceLine({
        title: "FVG low",
        price: activeSmc.fvg.low,
        color: SMC_COLORS.fvg,
        lineStyle: LineStyle.Dotted,
      });
    }
    addPriceLine({
      title: "Invalidation",
      price: activeSmc.invalidationLevel,
      color: SMC_COLORS.invalidation,
      lineStyle: LineStyle.Dotted,
    });

    const candleTimes = new Set(chartCandles.map((candle) => candle.time));
    const rawEvents = Array.isArray(activeSmc.events) && activeSmc.events.length
      ? activeSmc.events
      : [activeSmc.lastBos, activeSmc.choch].filter(Boolean);
    const seenMarkers = new Set();
    const markers = [];
    for (const event of rawEvents) {
      if (!event) continue;
      const time = Math.floor(Number(event.brokenAt ?? event.time));
      if (!Number.isFinite(time) || !candleTimes.has(time)) continue;
      const type = event.type === "CHoCH" ? "CHoCH" : "BOS";
      const direction = event.direction === "BEARISH" ? "BEARISH" : "BULLISH";
      const key = `${time}-${type}-${direction}`;
      if (seenMarkers.has(key)) continue;
      seenMarkers.add(key);
      const bullish = direction === "BULLISH";
      markers.push({
        time,
        position: bullish ? "belowBar" : "aboveBar",
        color: type === "CHoCH" ? SMC_COLORS.choch : bullish ? SMC_COLORS.bosBullish : SMC_COLORS.bosBearish,
        shape: bullish ? "arrowUp" : "arrowDown",
        text: type,
        size: 1,
      });
    }
    markers.sort((left, right) => left.time - right.time);
    markersRef.current?.setMarkers(markers);
  }, [candles, analysis, smc, showSmc, symbol, resolution]);

  const resetChartView = () => {
    chartRef.current?.timeScale().fitContent();
  };

  const chartSymbol = formatChartSymbol(symbol);
  const providerLabel = PROVIDER_LABELS[provider] || "Live market data";
  const activeSmc = smc || analysis?.smc || null;
  const positionTool = getPositionTool(analysis, activeSmc);
  const positionClass = positionTool ? `position-tool-${positionTool.side.toLowerCase()}` : "";
  const hasSmcOverlay = Boolean(
    activeSmc &&
    (activeSmc.orderBlock ||
      activeSmc.fvg ||
      activeSmc.invalidationLevel ||
      activeSmc.events?.length ||
      activeSmc.lastBos ||
      activeSmc.choch)
  );
  const normalizedStatus = marketStatus === "CLOSED" || marketStatus === "DELAYED"
    ? marketStatus
    : "LIVE";
  const statusLabel = refreshError
    ? "Live updates paused"
    : normalizedStatus === "CLOSED"
      ? "Market closed"
      : normalizedStatus === "DELAYED"
        ? "Feed delayed"
        : "Live";
  const statusDetail = normalizedStatus === "LIVE"
    ? (updatedAt ? `Updated ${formatUpdateTime(updatedAt)}` : "")
    : latestCandleTime
      ? `Last candle ${formatMarketTimestamp(latestCandleTime)}`
      : updatedAt
        ? `Updated ${formatUpdateTime(updatedAt)}`
        : "";

  return (
    <>
      {expanded && (
        <div
          className="chart-focus-backdrop"
          onClick={() => setExpanded(false)}
          aria-hidden="true"
        />
      )}
      <section
        className={`live-chart-panel panel${expanded ? " live-chart-panel-expanded" : ""}`}
        aria-label={expanded ? "Live market chart focus view" : undefined}
      >
        <div className="live-chart-heading">
          <div><p className="eyebrow">LIVE MARKET</p><h2>{chartSymbol} <span>{timeframeLabel}</span></h2></div>
          <div className="live-chart-heading-actions">
            {candles.length > 0 && (
              <span
                className={`live-data-status ${normalizedStatus.toLowerCase()}${refreshing ? " refreshing" : ""}${refreshError ? " error" : ""}`}
                role="status"
                aria-live="polite"
                title={refreshError || statusDetail}
              >
                <i aria-hidden="true" />
                <span>{statusLabel}</span>
                {statusDetail && <small>{statusDetail}</small>}
              </span>
            )}
            <span className="live-chart-move-hint">Drag to pan · scroll to zoom</span>
            {hasSmcOverlay && (
              <button
                type="button"
                className={`smc-toggle ${showSmc ? "active" : ""}`}
                onClick={() => setShowSmc((current) => !current)}
                aria-pressed={showSmc}
              >
                {showSmc ? "Hide SMC" : "Show SMC"}
              </button>
            )}
            <button
              type="button"
              className="chart-icon-button"
              onClick={resetChartView}
              title="Reset chart view"
              aria-label="Reset chart view"
            >
              <RotateCcw className="icon" />
            </button>
            <button
              type="button"
              className={`chart-view-button ${expanded ? "active" : ""}`}
              onClick={() => setExpanded((current) => !current)}
              title={expanded ? "Exit fixed focus view" : "Open fixed focus view"}
              aria-label={expanded ? "Exit fixed focus view" : "Open fixed focus view"}
              aria-pressed={expanded}
            >
              {expanded ? <Minimize2 className="icon" /> : <Maximize2 className="icon" />}
              <span>{expanded ? "Exit focus" : "Focus"}</span>
            </button>
            <CandlestickChart aria-hidden="true" />
          </div>
        </div>
      {positionTool && (
        <div className={`position-tool-bar ${positionClass}`} role="group" aria-label={`${positionTool.side} position tool`}>
          <span className="position-tool-badge">{positionTool.side} POSITION TOOL</span>
          <span className="position-tool-detail position-tool-entry">
            <i aria-hidden="true" />Entry zone <strong className="tabular">{formatToolZone(positionTool)}</strong>
          </span>
          <span className="position-tool-detail position-tool-profit">
            <i aria-hidden="true" />Profit zone <strong className="tabular">TP1 {formatToolPrice(positionTool.takeProfit1)}{positionTool.hasSecondTarget ? ` / TP2 ${formatToolPrice(positionTool.takeProfit2)}` : ""}</strong>
          </span>
          <span className="position-tool-detail position-tool-risk">
            <i aria-hidden="true" />Risk zone <strong className="tabular">SL {formatToolPrice(positionTool.stopLoss)}</strong>
          </span>
          <span className="position-tool-rr">R:R <strong className="tabular">1:{positionTool.ratioTp1}{positionTool.hasSecondTarget ? ` / 1:${positionTool.ratioTp2}` : ""}</strong></span>
        </div>
      )}
      <div className="live-chart-frame">
        <div ref={containerRef} className="live-chart-canvas" aria-label={`${chartSymbol} ${timeframeLabel} candlestick chart`} />
        {loading && (
          <div className="live-chart-overlay" role="status">
            <Loader2 className="icon spin" /> Loading candles and analyzing market…
          </div>
        )}
        {!loading && error && (
          <div className="live-chart-overlay live-chart-error" role="alert">{error}</div>
        )}
        {!loading && !error && !candles.length && (
          <div className="live-chart-overlay">Choose a market and run live analysis to load the chart.</div>
        )}
      </div>
      {hasSmcOverlay && showSmc && (
        <div className="smc-legend" aria-label="Smart Money Concepts overlay legend">
          <span><i className="smc-swatch smc-swatch-ob" />Order block</span>
          <span><i className="smc-swatch smc-swatch-fvg" />FVG</span>
          <span><i className="smc-swatch smc-swatch-bos" />BOS</span>
          <span><i className="smc-swatch smc-swatch-choch" />CHoCH</span>
          <span><i className="smc-swatch smc-swatch-invalidation" />Invalidation</span>
        </div>
      )}
      <div className="live-chart-attribution">
        <span>{providerLabel}</span>
        <span>
          <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">TradingView Lightweight Charts™</a>
          {" · "}Copyright © 2025 TradingView, Inc.
        </span>
      </div>
      </section>
    </>
  );
}
