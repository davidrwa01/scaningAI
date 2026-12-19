import test from "node:test";
import assert from "node:assert/strict";
import { assessNewsRisk, createEconomicCalendar, currenciesForSymbol } from "./economicCalendar.js";

const NOW = Date.UTC(2026, 0, 6, 12, 0, 0);

function event(overrides = {}) {
  return { time: NOW, currency: "USD", title: "CPI", impact: "high", ...overrides };
}

test("currenciesForSymbol extracts both legs of a normalized forex symbol", () => {
  assert.deepEqual(currenciesForSymbol("OANDA:EUR_USD"), ["EUR", "USD"]);
  assert.deepEqual(currenciesForSymbol("EUR_USD"), ["EUR", "USD"]);
  assert.deepEqual(currenciesForSymbol("XAU_USD"), ["XAU", "USD"]);
  assert.deepEqual(currenciesForSymbol("not-a-symbol"), []);
});

test("high-impact events inside the block window block new entries", () => {
  const risk = assessNewsRisk(
    [event({ time: NOW + 10 * 60_000 })],
    { currencies: ["EUR", "USD"], nowMs: NOW }
  );

  assert.equal(risk.status, "block");
  assert.match(risk.summary, /USD CPI in 10 min/);
  assert.equal(risk.event.currency, "USD");
});

test("events inside the warning window warn and unrelated currencies stay clear", () => {
  const warn = assessNewsRisk(
    [event({ time: NOW + 45 * 60_000 })],
    { currencies: ["EUR", "USD"], nowMs: NOW }
  );
  assert.equal(warn.status, "warn");

  const clear = assessNewsRisk(
    [event({ currency: "GBP", time: NOW + 10 * 60_000 })],
    { currencies: ["EUR", "USD"], nowMs: NOW }
  );
  assert.equal(clear.status, "clear");
  assert.match(clear.summary, /No high-impact EUR\/USD/);
});

test("post-release window still blocks, medium impact is ignored, and unavailable calendars are flagged", () => {
  const recent = assessNewsRisk(
    [event({ time: NOW - 20 * 60_000 })],
    { currencies: ["USD"], nowMs: NOW }
  );
  assert.equal(recent.status, "block");
  assert.match(recent.summary, /20 min ago/);

  const medium = assessNewsRisk(
    [event({ impact: "medium", time: NOW })],
    { currencies: ["USD"], nowMs: NOW }
  );
  assert.equal(medium.status, "clear");

  const unavailable = assessNewsRisk(null, { currencies: ["USD"], nowMs: NOW });
  assert.equal(unavailable.status, "unavailable");
});

test("calendar loader normalizes a feed and degrades to unavailable on failure", async () => {
  const feed = [
    {
      title: "Nonfarm Payrolls",
      country: "USD",
      date: new Date(NOW + 15 * 60_000).toISOString(),
      impact: "High",
    },
    { title: "Bad row", country: "USD", date: "not-a-date", impact: "High" },
  ];
  const calendar = createEconomicCalendar({
    fetchImpl: async () => ({ ok: true, json: async () => feed }),
    now: () => NOW,
  });
  const risk = await calendar.getNewsRiskForSymbol("EUR_USD");
  assert.equal(risk.status, "block");
  assert.match(risk.summary, /Nonfarm Payrolls/);

  const failing = createEconomicCalendar({
    fetchImpl: async () => {
      throw new Error("offline");
    },
    now: () => NOW,
  });
  const unavailable = await failing.getNewsRiskForSymbol("EUR_USD");
  assert.equal(unavailable.status, "unavailable");
});
