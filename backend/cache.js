const DEFAULT_TTL_MS = 30_000;
const DEFAULT_STALE_IF_ERROR_MS = 5 * 60 * 1000;
const DEFAULT_ERROR_COOLDOWN_MS = 10_000;
const DEFAULT_MAX_ENTRIES = 5_000;

export function isFirestoreQuotaError(error) {
  if (!error) return false;
  const code = String(error.code ?? "").toUpperCase();
  const message = String(error.message ?? "");
  return (
    code === "8" ||
    code === "429" ||
    code === "RESOURCE_EXHAUSTED" ||
    code.includes("RESOURCE_EXHAUSTED") ||
    /quota\s*(?:exceeded|limit)|resource\s*exhausted|too many requests/i.test(message)
  );
}

export function isFirestoreMissingIndexError(error) {
  if (!error) return false;
  const code = String(error.code ?? "").toUpperCase();
  const message = String(error.message ?? "");
  return (
    ((code === "9" || code === "FAILED_PRECONDITION") && /index/i.test(message)) ||
    /requires an index|missing index/i.test(message)
  );
}

export function createTtlCache({
  name = "cache",
  ttlMs = DEFAULT_TTL_MS,
  staleIfErrorMs = DEFAULT_STALE_IF_ERROR_MS,
  errorCooldownMs = DEFAULT_ERROR_COOLDOWN_MS,
  maxEntries = DEFAULT_MAX_ENTRIES,
} = {}) {
  const entries = new Map();
  const inflight = new Map();
  const failures = new Map();

  function prune(now) {
    if (entries.size <= maxEntries) return;
    for (const [key, entry] of entries) {
      if (entry.staleUntil <= now) entries.delete(key);
      if (entries.size <= maxEntries) break;
    }
    while (entries.size > maxEntries) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      entries.delete(oldestKey);
    }
  }

  function set(key, value, { ttlMs: customTtlMs } = {}) {
    const now = Date.now();
    const effectiveTtl = Number.isFinite(customTtlMs) && customTtlMs >= 0
      ? customTtlMs
      : ttlMs;
    entries.set(key, {
      value,
      expiresAt: now + effectiveTtl,
      staleUntil: now + effectiveTtl + staleIfErrorMs,
    });
    failures.delete(key);
    prune(now);
    return value;
  }

  function peek(key) {
    return entries.get(key)?.value;
  }

  function deleteKey(key) {
    entries.delete(key);
    failures.delete(key);
    inflight.delete(key);
  }

  function deleteByPrefix(prefix) {
    for (const key of [...entries.keys()]) {
      if (key.startsWith(prefix)) entries.delete(key);
    }
    for (const key of [...failures.keys()]) {
      if (key.startsWith(prefix)) failures.delete(key);
    }
    for (const key of [...inflight.keys()]) {
      if (key.startsWith(prefix)) inflight.delete(key);
    }
  }

  function clear() {
    entries.clear();
    failures.clear();
    inflight.clear();
  }

  async function getOrLoad(key, loader, { force = false, ttlMs: customTtlMs, staleIfError = true } = {}) {
    const now = Date.now();
    const entry = entries.get(key);
    if (!force && entry && entry.expiresAt > now) return entry.value;

    const failure = failures.get(key);
    if (!force && failure && failure.until > now) {
      if (staleIfError && entry && entry.staleUntil > now) {
        console.warn(`[${name}] ${key} is in error cooldown; serving stale data.`);
        return entry.value;
      }
      throw failure.error;
    }

    if (!force && inflight.has(key)) return inflight.get(key);

    const promise = (async () => {
      try {
        const value = await loader();
        set(key, value, { ttlMs: customTtlMs });
        return value;
      } catch (error) {
        if (staleIfError && !force && entry && entry.staleUntil > Date.now()) {
          console.warn(
            `[${name}] ${key} read failed (${error.code || error.message}); serving stale data for up to ${Math.round((entry.staleUntil - Date.now()) / 1000)}s.`
          );
          failures.set(key, { until: Date.now() + errorCooldownMs, error });
          return entry.value;
        }
        failures.set(key, { until: Date.now() + errorCooldownMs, error });
        throw error;
      } finally {
        if (inflight.get(key) === promise) inflight.delete(key);
      }
    })();

    inflight.set(key, promise);
    return promise;
  }

  return { getOrLoad, set, peek, delete: deleteKey, deleteByPrefix, clear };
}
