const DEFAULT_CACHE_TTL_MS = 30_000;
const DEFAULT_STALE_IF_ERROR_MS = 2 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;

const cache = new Map();
const inflight = new Map();

function now() {
  return Date.now();
}

function pruneCache() {
  if (cache.size <= MAX_CACHE_ENTRIES) return;
  for (const [key, entry] of cache) {
    if (entry.staleUntil <= now()) cache.delete(key);
    if (cache.size <= MAX_CACHE_ENTRIES) return;
  }
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

function setCache(key, value, ttlMs) {
  cache.set(key, {
    value,
    expiresAt: now() + ttlMs,
    staleUntil: now() + ttlMs + DEFAULT_STALE_IF_ERROR_MS,
  });
  pruneCache();
  return value;
}

function canUseStale(entry) {
  return Boolean(entry && entry.staleUntil > now());
}

function responseError(message, status, code) {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}

async function parseResponse(response, fallbackMessage) {
  const responseText = await response.text();
  let data = {};
  if (responseText) {
    try {
      data = JSON.parse(responseText);
    } catch {
      if (!response.ok) {
        throw responseError(fallbackMessage, response.status);
      }
      throw responseError("The server returned an unreadable response.", response.status);
    }
  }
  if (!response.ok) {
    const defaultMessage = response.status === 413
      ? "The request is too large. Choose a smaller file and try again."
      : fallbackMessage || `Request failed (${response.status}).`;
    throw responseError(
      data.error || defaultMessage,
      response.status,
      data.code
    );
  }
  return data;
}

async function requestJson(url, {
  fbUser,
  method = "GET",
  body,
  headers = {},
  force = false,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  staleIfError = true,
  cache: cacheEnabled = true,
  signal,
  timeoutMs = 0,
} = {}) {
  const isRead = method === "GET";
  const cacheKey = isRead
    ? `${fbUser ? `auth:${fbUser.uid}:` : "public:"}${url}`
    : "";

  if (isRead && !force && cacheEnabled) {
    const entry = cache.get(cacheKey);
    if (entry && entry.expiresAt > now()) return entry.value;
    if (inflight.has(cacheKey)) return inflight.get(cacheKey);
  }

  const promise = (async () => {
    const token = fbUser ? await fbUser.getIdToken() : "";
    const requestHeaders = {
      ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(force ? { "x-cache-refresh": "1" } : {}),
      ...headers,
    };
    let response;
    let timeoutId;
    let controller = null;
    let abortListener = null;
    if (timeoutMs > 0 || signal) {
      controller = new AbortController();
      if (signal) {
        if (signal.aborted) controller.abort();
        else {
          abortListener = () => controller.abort();
          signal.addEventListener("abort", abortListener, { once: true });
        }
      }
      if (timeoutMs > 0) {
        timeoutId = setTimeout(() => controller.abort(), timeoutMs);
      }
    }
    try {
      response = await fetch(url, {
        method,
        body,
        headers: requestHeaders,
        cache: force ? "no-store" : "default",
        signal: controller ? controller.signal : undefined,
      });
    } catch (networkError) {
      clearTimeout(timeoutId);
      if (abortListener) signal.removeEventListener("abort", abortListener);
      if (networkError?.name === "AbortError") throw networkError;
      if (isRead && !force && staleIfError && cacheEnabled) {
        const entry = cache.get(cacheKey);
        if (canUseStale(entry)) return entry.value;
      }
      throw networkError;
    }
    clearTimeout(timeoutId);
    if (abortListener) signal.removeEventListener("abort", abortListener);

    if (!response.ok && isRead && !force && staleIfError && cacheEnabled) {
      const entry = cache.get(cacheKey);
      const retryable = response.status >= 500 || response.status === 429;
      if (retryable && canUseStale(entry)) {
        return entry.value;
      }
    }

    const data = await parseResponse(response, "The service could not complete your request. Please try again.");
    if (isRead && cacheEnabled && cacheTtlMs > 0) {
      setCache(cacheKey, data, cacheTtlMs);
    }
    return data;
  })();

  if (isRead && cacheEnabled && !force) {
    inflight.set(cacheKey, promise);
  }

  try {
    return await promise;
  } finally {
    if (isRead && inflight.get(cacheKey) === promise) inflight.delete(cacheKey);
  }
}

export function getJson(url, options = {}) {
  return requestJson(url, {
    ...options,
    method: "GET",
    cacheTtlMs: options.cacheTtlMs ?? 60_000,
  });
}

export function authenticatedJson(fbUser, url, options = {}) {
  const { method = "GET", body, force, ...rest } = options;
  return requestJson(url, {
    ...rest,
    fbUser,
    method,
    body,
    force,
  });
}

export function invalidateApiCache(prefixOrUrl) {
  if (!prefixOrUrl) {
    cache.clear();
    inflight.clear();
    return;
  }
  for (const key of [...cache.keys()]) {
    if (key.includes(prefixOrUrl)) cache.delete(key);
  }
  for (const key of [...inflight.keys()]) {
    if (key.includes(prefixOrUrl)) inflight.delete(key);
  }
}

export function invalidateUserApiCache(uid) {
  if (!uid) return;
  invalidateApiCache(`auth:${uid}:`);
}
