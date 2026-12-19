export function isTimestampLike(value) {
  if (!value || typeof value !== "object") return false;
  if (typeof value.toDate === "function") return true;
  return typeof value._seconds === "number" && typeof value._nanoseconds === "number";
}

export function isDocumentReference(value) {
  return Boolean(
    value &&
    typeof value === "object" &&
    typeof value.id === "string" &&
    typeof value.path === "string"
  );
}

export function isGeoPoint(value) {
  if (!value || typeof value !== "object") return false;
  const latitude = typeof value.latitude === "number" ? value.latitude : value._latitude;
  const longitude = typeof value.longitude === "number" ? value.longitude : value._longitude;
  return typeof latitude === "number" && typeof longitude === "number" &&
    (value.constructor?.name === "GeoPoint" || typeof value._latitude === "number");
}

export function geoPointCoordinates(value) {
  return {
    latitude: typeof value.latitude === "number" ? value.latitude : value._latitude,
    longitude: typeof value.longitude === "number" ? value.longitude : value._longitude,
  };
}

export function isBytes(value) {
  return Buffer.isBuffer(value) ||
    value instanceof Uint8Array ||
    Boolean(value && typeof value === "object" && typeof value.toBase64 === "function");
}

export function bytesToBase64(value) {
  if (typeof value?.toBase64 === "function" && !Buffer.isBuffer(value) && !(value instanceof Uint8Array)) {
    return value.toBase64();
  }
  return Buffer.from(value).toString("base64");
}

export function timestampToIso(value) {
  if (!isTimestampLike(value)) return null;
  try {
    if (typeof value.toDate === "function") {
      const date = value.toDate();
      const ms = date instanceof Date ? date.getTime() : NaN;
      return Number.isFinite(ms) ? date.toISOString() : null;
    }
    const seconds = Number(value._seconds);
    const nanoseconds = Number(value._nanoseconds || 0);
    if (!Number.isFinite(seconds)) return null;
    return new Date(seconds * 1000 + Math.floor(nanoseconds / 1e6)).toISOString();
  } catch {
    return null;
  }
}

export function toIsoString(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (isTimestampLike(value)) return timestampToIso(value);
  if (typeof value === "number") {
    return Number.isFinite(value) ? new Date(value).toISOString() : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  return null;
}

// Converts legacy timestamp/reference objects into clean JSON-serialisable
// PostgreSQL/JSONB values (timestamps -> ISO-8601 strings, references -> paths).
export function toPlainValue(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (isTimestampLike(value)) return timestampToIso(value);
  if (isDocumentReference(value)) return value.path;
  if (isGeoPoint(value)) return geoPointCoordinates(value);
  if (isBytes(value)) return bytesToBase64(value);
  if (Array.isArray(value)) {
    return value.map((item) => {
      const plain = toPlainValue(item);
      return plain === undefined ? null : plain;
    });
  }
  if (typeof value === "object") {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      const plain = toPlainValue(item);
      if (plain !== undefined) result[key] = plain;
    }
    return result;
  }
  return String(value);
}

export function cloneData(value) {
  if (value === null || value === undefined) return value;
  return structuredClone(value);
}

export function deepEqual(left, right) {
  if (left === right) return true;
  if (typeof left === "number" && typeof right === "number") {
    return Number.isNaN(left) && Number.isNaN(right);
  }
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((item, index) => deepEqual(item, right[index]));
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(right, key)) return false;
    if (!deepEqual(left[key], right[key])) return false;
  }
  return true;
}
