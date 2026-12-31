import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SITE_SETTINGS,
  SITE_SETTINGS_ID,
  SITE_SETTINGS_TABLE,
  SiteSettingsValidationError,
  normalizeSiteSettings,
  readSiteSettings,
  writeSiteSettings,
} from "./siteSettings.js";

function pickRow(row) {
  return {
    config: row.config,
    updated_by: row.updated_by,
    updated_at: row.updated_at,
  };
}

function createFakeClient({ row = null, readError = null, writeError = null } = {}) {
  let storedRow = row;
  const calls = [];
  return {
    calls,
    get row() {
      return storedRow;
    },
    from(table) {
      calls.push(["from", table]);
      const state = { operation: null };
      const builder = {
        select(columns) {
          calls.push(["select", columns]);
          if (!state.operation) state.operation = "select";
          return builder;
        },
        eq(column, value) {
          calls.push(["eq", column, value]);
          state.eq = [column, value];
          return builder;
        },
        upsert(payload, options) {
          calls.push(["upsert", payload, options]);
          state.operation = "upsert";
          state.payload = payload;
          return builder;
        },
        async maybeSingle() {
          if (state.operation === "select") {
            if (readError) return { data: null, error: readError };
            const match = storedRow && state.eq?.[0] === "id" && state.eq?.[1] === storedRow.id;
            return { data: match ? pickRow(storedRow) : null, error: null };
          }
          if (writeError) return { data: null, error: writeError };
          storedRow = { ...state.payload };
          return { data: pickRow(storedRow), error: null };
        },
      };
      return builder;
    },
  };
}

test("site settings fall back to safe defaults when no stored row exists", async () => {
  const client = createFakeClient();
  const result = await readSiteSettings(client);
  assert.deepEqual(result.settings, DEFAULT_SITE_SETTINGS);
  assert.deepEqual(result.source, "default");
  assert.equal(result.updatedAt, null);
  assert.deepEqual(client.calls[0], ["from", SITE_SETTINGS_TABLE]);
});

test("lenient normalization fills missing and invalid stored fields from defaults", () => {
  const settings = normalizeSiteSettings({
    brand: { name: "  Smart Kora  ", communityName: 42 },
    links: { telegram: "javascript:alert(1)", instagram: "" },
    landing: {
      heroTitle: "Custom hero",
      markets: ["Forex", "", "Forex", 123, "Gold"],
      faqs: [{ question: "Q?", answer: "A." }, { question: "", answer: "bad" }],
    },
  });
  assert.equal(settings.brand.name, "Smart Kora");
  assert.equal(settings.brand.communityName, DEFAULT_SITE_SETTINGS.brand.communityName);
  assert.equal(settings.links.telegram, DEFAULT_SITE_SETTINGS.links.telegram);
  assert.equal(settings.links.instagram, "");
  assert.equal(settings.landing.heroTitle, "Custom hero");
  assert.deepEqual(settings.landing.markets, ["Forex", "Gold"]);
  assert.deepEqual(settings.landing.faqs, [{ question: "Q?", answer: "A." }]);
  assert.equal(settings.landing.heroLede, DEFAULT_SITE_SETTINGS.landing.heroLede);
  assert.equal(settings.footer.disclaimer, DEFAULT_SITE_SETTINGS.footer.disclaimer);
});

test("strict normalization rejects invalid site settings with clear messages", () => {
  assert.throws(
    () => normalizeSiteSettings({ links: { telegram: "not a url" } }, { strict: true }),
    (error) => error instanceof SiteSettingsValidationError && /Telegram link must be a valid/.test(error.message)
  );
  assert.throws(
    () => normalizeSiteSettings({ landing: { faqs: [] } }, { strict: true }),
    (error) => error instanceof SiteSettingsValidationError && /at least one FAQ/.test(error.message)
  );
  assert.throws(
    () => normalizeSiteSettings({ landing: { markets: ["  "] } }, { strict: true }),
    (error) => error instanceof SiteSettingsValidationError && /at least one supported market/.test(error.message)
  );
  assert.throws(
    () => normalizeSiteSettings({ brand: { name: "   " } }, { strict: true }),
    (error) => error instanceof SiteSettingsValidationError && /Brand name cannot be empty/.test(error.message)
  );
});

test("writing site settings validates, upserts the global row, and reads it back", async () => {
  const client = createFakeClient();
  const input = {
    ...DEFAULT_SITE_SETTINGS,
    brand: { ...DEFAULT_SITE_SETTINGS.brand, name: "KoraFX" },
    links: { ...DEFAULT_SITE_SETTINGS.links, telegram: "" },
  };
  const saved = await writeSiteSettings(input, "admin-uid", client);
  assert.equal(saved.source, "admin");
  assert.equal(saved.settings.brand.name, "KoraFX");
  assert.equal(saved.settings.links.telegram, "");
  const upsertCall = client.calls.find((call) => call[0] === "upsert");
  assert.ok(upsertCall);
  assert.equal(upsertCall[1].id, SITE_SETTINGS_ID);
  assert.deepEqual(upsertCall[2], { onConflict: "id" });
  assert.equal(upsertCall[1].updated_by, "admin-uid");

  const readBack = await readSiteSettings(client);
  assert.equal(readBack.source, "admin");
  assert.equal(readBack.settings.brand.name, "KoraFX");
  assert.equal(readBack.updatedBy, "admin-uid");
  assert.ok(readBack.updatedAt);
});

test("stored site settings are merged with defaults and database errors are marked unavailable", async () => {
  const client = createFakeClient({
    row: {
      id: SITE_SETTINGS_ID,
      config: { dashboard: { welcomePrefix: "Hello again" } },
      updated_by: "admin-1",
      updated_at: "2026-01-02T03:04:05.000Z",
    },
  });
  const result = await readSiteSettings(client);
  assert.equal(result.settings.dashboard.welcomePrefix, "Hello again");
  assert.equal(result.settings.dashboard.telegramTitle, DEFAULT_SITE_SETTINGS.dashboard.telegramTitle);
  assert.equal(result.settings.brand.name, DEFAULT_SITE_SETTINGS.brand.name);
  assert.equal(result.updatedAt, "2026-01-02T03:04:05.000Z");

  const broken = createFakeClient({ readError: { code: "PGRST205", message: "missing table" } });
  await assert.rejects(
    () => readSiteSettings(broken),
    (error) => error.code === "PGRST205" && error.statusCode === 503
  );
  await assert.rejects(
    () => writeSiteSettings({ brand: { name: "" } }, "admin-uid", createFakeClient()),
    (error) => error instanceof SiteSettingsValidationError
  );
});
