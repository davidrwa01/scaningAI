import { randomBytes } from "node:crypto";
import { resolveCollectionPath } from "./schema.js";
import { applyPatch, getFieldValueOperation } from "./fieldValues.js";
import {
  cloneData,
  isTimestampLike,
  timestampToIso,
  toIsoString,
  toPlainValue,
} from "./values.js";

const DEFAULT_PAGE_SIZE = (() => {
  const configured = Number(process.env.SUPABASE_PAGE_SIZE);
  return Number.isInteger(configured) && configured > 0 ? Math.min(configured, 1000) : 1000;
})();
const MAX_DOCUMENT_ID_LENGTH = 1500;
const QUERY_OPERATORS = new Set([
  "==",
  "!=",
  "<",
  "<=",
  ">",
  ">=",
  "in",
  "not-in",
  "array-contains",
  "array-contains-any",
]);

export function createAdapterError(code, message, status = 500, cause = undefined) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  error.statusCode = status;
  error.__adapterError = true;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function invalidArgument(message) {
  return createAdapterError("INVALID_ARGUMENT", message, 400);
}

function notFoundError(path) {
  return createAdapterError("NOT_FOUND", `Document not found: ${path}`, 404);
}

function mapSupabaseError(error) {
  if (error?.__adapterError) return error;
  const code = String(error?.code ?? "");
  const message = String(error?.message ?? "Database request failed.");
  if (code === "23505" || /duplicate key/i.test(message)) {
    return createAdapterError("ALREADY_EXISTS", `Document already exists: ${message}`, 409, error);
  }
  if (code === "23503") {
    return createAdapterError(
      "FAILED_PRECONDITION",
      `Referenced document does not exist: ${message}`,
      409,
      error
    );
  }
  if (code === "42P01" || code === "42703" || code === "PGRST202" || code === "PGRST204" || code === "PGRST205") {
    return createAdapterError(
      "DATABASE_SCHEMA_MISSING",
      "The Supabase database schema is missing or outdated. Apply backend/supabase/schema.sql.",
      503,
      error
    );
  }
  if (["22001", "22003", "22007", "22P02"].includes(code)) {
    return createAdapterError(
      "INVALID_ARGUMENT",
      `Invalid database request value: ${message}`,
      400,
      error
    );
  }
  if (code === "42501" || code === "28P01" || code === "PGRST301" || code === "PGRST302") {
    return createAdapterError(
      "DATABASE_AUTH_ERROR",
      "The backend could not authenticate with Supabase. Check the service role key and RLS setup.",
      503,
      error
    );
  }
  if (code === "429" || /quota|rate limit|too many requests/i.test(message)) {
    return createAdapterError(
      "429",
      "The database is temporarily rate limited. Please retry shortly.",
      429,
      error
    );
  }
  if (
    !code ||
    ["500", "502", "503", "504"].includes(code) ||
    /fetch failed|network|timed out|timeout|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket/i.test(message)
  ) {
    return createAdapterError(
      "DATABASE_UNAVAILABLE",
      "The database is temporarily unavailable. Please retry.",
      503,
      error
    );
  }
  return createAdapterError(
    code || "DATABASE_ERROR",
    `Supabase database error: ${message}`,
    500,
    error
  );
}

async function runQuery(builder) {
  try {
    const response = await builder;
    if (response?.error) throw mapSupabaseError(response.error);
    return response || { data: null, error: null };
  } catch (error) {
    if (error?.__adapterError) throw error;
    throw createAdapterError(
      "DATABASE_UNAVAILABLE",
      "The database is temporarily unavailable. Please retry.",
      503,
      error
    );
  }
}

function assertPlainDataObject(value, label = "Document data") {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value instanceof Date ||
    isTimestampLike(value) ||
    getFieldValueOperation(value)
  ) {
    throw invalidArgument(`${label} must be a plain object.`);
  }
}

function assertDocumentId(id) {
  if (
    typeof id !== "string" ||
    !id ||
    id.length > MAX_DOCUMENT_ID_LENGTH ||
    id.includes("/") ||
    id === "." ||
    id === ".."
  ) {
    throw invalidArgument("A valid non-empty document ID is required.");
  }
  return id;
}

function generateDocumentId() {
  return randomBytes(15).toString("base64url");
}

function assertFieldName(field) {
  if (typeof field !== "string" || !field) throw invalidArgument("A field name is required.");
  return field;
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function normalizeColumnValue(value) {
  if (value === null) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (isTimestampLike(value)) return timestampToIso(value);
  return value;
}

function normalizeJsonValue(value) {
  if (value === null) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  if (isTimestampLike(value)) return timestampToIso(value);
  if (typeof value === "object") return JSON.stringify(toPlainValue(value));
  return String(value);
}

function normalizeCursorValue(target, value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (target.kind === "json") return normalizeJsonValue(value);
  return normalizeColumnValue(value);
}

function resolveDocumentSegments(segments) {
  if (segments.length === 2) {
    const resolved = resolveCollectionPath([segments[0]]);
    return {
      ...resolved,
      id: segments[1],
      collectionSegments: [segments[0]],
    };
  }
  if (segments.length === 4) {
    const resolved = resolveCollectionPath([segments[0], segments[1], segments[2]]);
    return {
      ...resolved,
      id: segments[3],
      collectionSegments: segments.slice(0, 3),
    };
  }
  throw createAdapterError("UNSUPPORTED_COLLECTION", `Unsupported document path: ${segments.join("/")}`, 400);
}

export function createSupabaseAdapter({ getClient } = {}) {
  function client() {
    let resolved;
    try {
      resolved = typeof getClient === "function" ? getClient() : null;
    } catch (error) {
      if (error?.__adapterError) throw error;
      throw createAdapterError(
        "DATABASE_NOT_CONFIGURED",
        "Database is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
        503,
        error
      );
    }
    if (!resolved) {
      throw createAdapterError(
        "DATABASE_NOT_CONFIGURED",
        "Database is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
        503
      );
    }
    return resolved;
  }

  let writeQueue = Promise.resolve();

  function withWriteLock(operation) {
    const previous = writeQueue;
    let release;
    writeQueue = new Promise((resolve) => { release = resolve; });
    return (async () => {
      await previous;
      try {
        return await operation();
      } finally {
        release();
      }
    })();
  }

  function selectColumnsFor(config) {
    const columns = [config.idColumn];
    if (config.parentColumn && !columns.includes(config.parentColumn)) columns.push(config.parentColumn);
    columns.push("data");
    return [...new Set(columns)].join(",");
  }

  function storedData(row) {
    return isPlainObject(row?.data) ? row.data : {};
  }

  function buildRow(info, data) {
    const row = { data };
    row[info.config.idColumn] = info.id;
    if (info.config.parentColumn && info.parentUserId != null) {
      row[info.config.parentColumn] = info.parentUserId;
    }
    return row;
  }

  function applyKeyFilters(builder, info) {
    let scoped = builder.eq(info.config.idColumn, info.id);
    if (info.config.parentColumn && info.parentUserId != null) {
      scoped = scoped.eq(info.config.parentColumn, info.parentUserId);
    }
    return scoped;
  }

  function resolveTarget(config, field) {
    assertFieldName(field);
    if (field === "__name__") {
      return {
        field,
        kind: "docId",
        column: config.idColumn,
        expr: config.idColumn,
        isDocId: true,
      };
    }
    if (Object.prototype.hasOwnProperty.call(config.fieldColumns, field)) {
      const column = config.fieldColumns[field];
      return { field, kind: "column", column, expr: column };
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(field)) {
      throw invalidArgument(`Unsupported field name: ${field}`);
    }
    return {
      field,
      kind: "json",
      column: null,
      expr: `data->>${field}`,
      jsonbExpr: `data->${field}`,
    };
  }

  function quoteLogicString(value) {
    return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }

  function formatLogicLiteral(value, { booleanAsBool = true } = {}) {
    if (value === null || value === undefined) return "null";
    if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
    if (typeof value === "boolean") return booleanAsBool ? (value ? "true" : "false") : quoteLogicString(String(value));
    return quoteLogicString(value);
  }

  function logicCondition(target, operator, normalizedValue) {
    const expr = target.kind === "json" ? target.expr : target.column;
    if (operator === "is.null") return `${expr}.is.null`;
    if (operator === "not.is.null") return `${expr}.not.is.null`;
    if (operator === "in") {
      return `${expr}.in.(${normalizedValue.map((item) => formatLogicLiteral(item)).join(",")})`;
    }
    if (operator === "not.in") {
      return `${expr}.not.in.(${normalizedValue.map((item) => formatLogicLiteral(item)).join(",")})`;
    }
    return `${expr}.${operator}.${formatLogicLiteral(normalizedValue)}`;
  }

  function applyFilter(builder, target, operator, rawValue) {
    const isJson = target.kind === "json";
    const expr = isJson ? target.expr : target.column;
    const normalize = isJson ? normalizeJsonValue : normalizeColumnValue;

    if (rawValue === undefined) throw invalidArgument("Query filter values cannot be undefined.");

    if (operator === "==") {
      const value = normalize(rawValue);
      if (value === null) return { builder: builder.is(expr, null), alwaysFalse: false };
      return { builder: builder.eq(expr, value), alwaysFalse: false };
    }
    if (operator === "!=") {
      const value = normalize(rawValue);
      if (value === null) return { builder: builder.not(expr, "is", null), alwaysFalse: false };
      return { builder: builder.neq(expr, value), alwaysFalse: false };
    }
    if (["<", "<=", ">", ">="].includes(operator)) {
      const value = normalize(rawValue);
      if (value === null) return { builder, alwaysFalse: true };
      const method = { "<": "lt", "<=": "lte", ">": "gt", ">=": "gte" }[operator];
      return { builder: builder[method](expr, value), alwaysFalse: false };
    }
    if (operator === "in") {
      if (!Array.isArray(rawValue)) throw invalidArgument("The 'in' operator requires an array.");
      if (!rawValue.length) return { builder, alwaysFalse: true };
      const values = rawValue.map(normalize);
      const nullCount = values.filter((value) => value === null).length;
      if (nullCount === values.length) return { builder: builder.is(expr, null), alwaysFalse: false };
      if (nullCount === 0) return { builder: builder.in(expr, values), alwaysFalse: false };
      const nonNull = values.filter((value) => value !== null);
      const condition = `${logicCondition(target, "is.null", null)},${logicCondition(target, "in", nonNull)}`;
      return { builder: builder.or(condition), alwaysFalse: false };
    }
    if (operator === "not-in") {
      if (!Array.isArray(rawValue)) throw invalidArgument("The 'not-in' operator requires an array.");
      if (!rawValue.length) return { builder, alwaysFalse: false };
      const values = rawValue.map(normalize).filter((value) => value !== null);
      if (!values.length) return { builder, alwaysFalse: false };
      return {
        builder: builder.not(expr, "in", `(${values.map((item) => formatLogicLiteral(item)).join(",")})`),
        alwaysFalse: false,
      };
    }
    if (operator === "array-contains") {
      const value = normalize(rawValue);
      if (value === null) return { builder, alwaysFalse: true };
      if (isJson) {
        return {
          builder: builder.filter(target.jsonbExpr, "cs", JSON.stringify([toPlainValue(rawValue)])),
          alwaysFalse: false,
        };
      }
      return { builder: builder.contains(expr, [value]), alwaysFalse: false };
    }
    if (operator === "array-contains-any") {
      if (!Array.isArray(rawValue)) throw invalidArgument("The 'array-contains-any' operator requires an array.");
      if (!rawValue.length) return { builder, alwaysFalse: true };
      if (isJson) throw invalidArgument("array-contains-any is not supported on unmapped JSON fields.");
      const values = rawValue.map(normalize).filter((value) => value !== null);
      if (!values.length) return { builder, alwaysFalse: true };
      return { builder: builder.overlaps(expr, values), alwaysFalse: false };
    }
    throw invalidArgument(`Unsupported query operator: ${operator}`);
  }

  function docIdTarget(config) {
    return {
      field: "__name__",
      kind: "docId",
      column: config.idColumn,
      expr: config.idColumn,
      isDocId: true,
    };
  }

  function buildOrderKeys(state, config) {
    const keys = state.orders.map((order) => ({
      target: resolveTarget(config, order.field),
      direction: order.direction,
      isDocId: order.field === "__name__",
    }));
    if (!keys.length) {
      return [{ target: docIdTarget(config), direction: "asc", isDocId: true }];
    }
    const last = keys[keys.length - 1];
    const isDocIdOrder = last.target.kind === "docId" ||
      (last.target.kind === "column" && last.target.column === config.idColumn);
    if (!isDocIdOrder) {
      keys.push({ target: docIdTarget(config), direction: "asc", isDocId: true });
    }
    return keys;
  }

  function applyOrdering(builder, orderKeys) {
    let ordered = builder;
    for (const key of orderKeys) {
      const expr = key.target.kind === "json" ? key.target.expr : key.target.column;
      if (!key.isDocId) ordered = ordered.not(expr, "is", null);
      ordered = ordered.order(expr, { ascending: key.direction !== "desc" });
    }
    return ordered;
  }

  function readCursorOrderValue(key, cursor) {
    if (key.isDocId) return cursor.id;
    if (!Object.prototype.hasOwnProperty.call(cursor.data, key.target.field)) {
      throw invalidArgument(`Cursor document is missing ordered field: ${key.target.field}`);
    }
    return normalizeCursorValue(key.target, cursor.data[key.target.field]);
  }

  function applyCursor(builder, state, config, orderKeys) {
    const cursor = state.cursor;
    if (!cursor) return { builder, alwaysFalse: false };

    if (cursor.kind === "scalar") {
      if (!state.orders.length) {
        const target = docIdTarget(config);
        const value = normalizeCursorValue(target, cursor.value);
        if (value === null || value === undefined) return { builder, alwaysFalse: true };
        return { builder: builder.gt(target.column, value), alwaysFalse: false };
      }
      const key = orderKeys[0];
      const expr = key.target.kind === "json" ? key.target.expr : key.target.column;
      const value = normalizeCursorValue(key.target, cursor.value);
      if (value === null || value === undefined) return { builder, alwaysFalse: true };
      return {
        builder: key.direction === "desc" ? builder.lt(expr, value) : builder.gt(expr, value),
        alwaysFalse: false,
      };
    }

    const values = orderKeys.map((key) => readCursorOrderValue(key, cursor));
    if (values.some((value) => value === null || value === undefined)) {
      return { builder, alwaysFalse: true };
    }
    if (orderKeys.length === 1) {
      const key = orderKeys[0];
      return {
        builder: key.direction === "desc"
          ? builder.lt(key.target.column, values[0])
          : builder.gt(key.target.column, values[0]),
        alwaysFalse: false,
      };
    }

    const parts = [];
    for (let index = 0; index < orderKeys.length; index += 1) {
      const key = orderKeys[index];
      const strictOperator = key.direction === "desc" ? "lt" : "gt";
      const terms = [];
      for (let previous = 0; previous < index; previous += 1) {
        terms.push(logicCondition(orderKeys[previous].target, "eq", values[previous]));
      }
      terms.push(logicCondition(key.target, strictOperator, values[index]));
      parts.push(terms.length === 1 ? terms[0] : `and(${terms.join(",")})`);
    }
    return { builder: builder.or(parts.join(",")), alwaysFalse: false };
  }

  function applyConstraints(builder, info, state, orderKeys, { withOrder = true } = {}) {
    let constrained = info.parentUserId != null
      ? builder.eq(info.config.parentColumn, info.parentUserId)
      : builder;
    for (const filter of state.filters) {
      const target = resolveTarget(info.config, filter.field);
      const result = applyFilter(constrained, target, filter.operator, filter.value);
      if (result.alwaysFalse) return { builder: constrained, alwaysFalse: true };
      constrained = result.builder;
    }
    if (withOrder) constrained = applyOrdering(constrained, orderKeys);
    const cursorResult = applyCursor(constrained, state, info.config, orderKeys);
    return { builder: cursorResult.builder, alwaysFalse: cursorResult.alwaysFalse };
  }

  function resolveCollectionInfo(collectionRef) {
    const resolved = resolveCollectionPath(collectionRef._segments);
    return {
      collectionSegments: collectionRef._segments,
      config: resolved.config,
      parentUserId: resolved.parentUserId,
    };
  }

  function pickField(data, parts) {
    let current = data;
    for (const part of parts) {
      if (!isPlainObject(current) || !Object.prototype.hasOwnProperty.call(current, part)) {
        return { found: false, value: undefined };
      }
      current = current[part];
    }
    return { found: true, value: current };
  }

  function projectData(data, fields) {
    if (!fields) return data;
    const projected = {};
    for (const field of fields) {
      const parts = String(field).split(".");
      const result = pickField(data, parts);
      if (!result.found) continue;
      let cursor = projected;
      for (let index = 0; index < parts.length - 1; index += 1) {
        if (!isPlainObject(cursor[parts[index]])) cursor[parts[index]] = {};
        cursor = cursor[parts[index]];
      }
      cursor[parts[parts.length - 1]] = cloneData(result.value);
    }
    return projected;
  }

  function snapshotFromRow(collectionRef, config, parentUserId, row, selectedFields) {
    const id = String(row[config.idColumn]);
    const ref = new DocumentReference([...collectionRef._segments, id]);
    const data = storedData(row);
    return new DocumentSnapshot(ref, true, projectData(data, selectedFields));
  }

  function missingSnapshot(collectionRef, id) {
    return new DocumentSnapshot(new DocumentReference([...collectionRef._segments, id]), false, undefined);
  }

  function incrementScanCountPatch(config, patch) {
    if (config.table !== "users") return null;
    const keys = Object.keys(patch);
    if (!keys.length || !keys.every((key) => key === "scanCount" || key === "lastScanAt")) return null;
    if (!keys.includes("scanCount") || !keys.includes("lastScanAt")) return null;
    if (getFieldValueOperation(patch.lastScanAt)) return null;
    const operation = getFieldValueOperation(patch.scanCount);
    if (!operation || operation.type !== "increment" || operation.value !== 1) return null;
    const plainLastScanAt = toPlainValue(patch.lastScanAt);
    if (typeof plainLastScanAt !== "string") return null;
    return { lastScanAt: plainLastScanAt };
  }

  async function incrementScanCount(info, lastScanAt) {
    const supabase = client();
    const response = await runQuery(supabase.rpc("increment_user_scan_count", {
      p_firebase_uid: info.id,
      p_last_scan_at: lastScanAt,
    }));
    if (response.data === true || response.data === "true") return;
    throw notFoundError(info.collectionSegments.concat(info.id).join("/"));
  }

  async function claimFreeTrialScan(uid) {
    if (typeof uid !== "string" || !uid.trim()) {
      throw invalidArgument("claimFreeTrialScan() requires a user ID.");
    }
    const supabase = client();
    const response = await runQuery(supabase.rpc("claim_free_trial_scan", {
      p_firebase_uid: uid,
    }));
    return response.data === true || response.data === "true";
  }

  async function readRowByRef(ref) {
    const info = resolveDocumentSegments(ref._segments);
    const supabase = client();
    const builder = applyKeyFilters(
      supabase.from(info.config.table).select(selectColumnsFor(info.config)),
      info
    ).limit(1);
    const response = await runQuery(builder);
    const rows = Array.isArray(response.data) ? response.data : [];
    return { info, row: rows[0] || null };
  }

  async function readDocInternal(ref) {
    const info = resolveDocumentSegments(ref._segments);
    const { row } = await readRowByRef(ref);
    if (!row) return new DocumentSnapshot(ref, false, undefined);
    return new DocumentSnapshot(ref, true, storedData(row));
  }

  async function setDocInternal(ref, data, options = {}) {
    assertPlainDataObject(data);
    const info = resolveDocumentSegments(ref._segments);
    const merge = Boolean(options?.merge);
    if (!merge) {
      const nextData = applyPatch({}, data, { merge: false });
      const row = buildRow(info, nextData);
      const response = await runQuery(
        client().from(info.config.table).upsert(row, { onConflict: info.config.pkColumns.join(",") })
      );
      return response.data;
    }
    const { row: existingRow } = await readRowByRef(ref);
    const nextData = applyPatch(existingRow ? storedData(existingRow) : {}, data, { merge: true });
    const row = buildRow(info, nextData);
    const response = await runQuery(
      client().from(info.config.table).upsert(row, { onConflict: info.config.pkColumns.join(",") })
    );
    return response.data;
  }

  async function createDocInternal(ref, data) {
    assertPlainDataObject(data);
    const info = resolveDocumentSegments(ref._segments);
    const nextData = applyPatch({}, data, { merge: false });
    const row = buildRow(info, nextData);
    const response = await runQuery(client().from(info.config.table).insert(row));
    return response.data;
  }

  async function updateDocInternal(ref, patch) {
    assertPlainDataObject(patch, "Update data");
    if (!Object.keys(patch).length) throw invalidArgument("Update data must contain at least one field.");
    const info = resolveDocumentSegments(ref._segments);
    const scanPatch = incrementScanCountPatch(info.config, patch);
    if (scanPatch) return incrementScanCount(info, scanPatch.lastScanAt);

    const { row: existingRow } = await readRowByRef(ref);
    if (!existingRow) throw notFoundError(info.collectionSegments.concat(info.id).join("/"));
    const nextData = applyPatch(storedData(existingRow), patch, { merge: true });
    const response = await runQuery(
      applyKeyFilters(
        client().from(info.config.table).update({ data: nextData }),
        info
      ).select(info.config.pkColumns.join(","))
    );
    const rows = Array.isArray(response.data) ? response.data : [];
    if (!rows.length) throw notFoundError(info.collectionSegments.concat(info.id).join("/"));
    return rows[0];
  }

  async function deleteDocInternal(ref) {
    const info = resolveDocumentSegments(ref._segments);
    await runQuery(applyKeyFilters(client().from(info.config.table).delete(), info));
  }

  class DocumentSnapshot {
    constructor(ref, exists, data) {
      this.ref = ref;
      this.id = ref.id;
      this.exists = exists;
      this._data = data;
    }

    data() {
      return this.exists ? cloneData(this._data) : undefined;
    }

    get(field) {
      if (!this.exists) return undefined;
      const result = pickField(this._data, String(field).split("."));
      return result.found ? cloneData(result.value) : undefined;
    }
  }

  class QuerySnapshot {
    constructor(docs) {
      this.docs = docs;
      this.size = docs.length;
      this.empty = docs.length === 0;
    }

    forEach(callback) {
      this.docs.forEach((document, index) => callback(document, index));
    }
  }

  class AggregateSnapshot {
    constructor(data) {
      this._data = data;
      this.docs = [];
      this.size = 0;
      this.empty = true;
    }

    data() {
      return cloneData(this._data);
    }
  }

  class DocumentReference {
    constructor(segments) {
      this._segments = segments;
      this.id = segments[segments.length - 1];
      this.path = segments.join("/");
    }

    collection(collectionName) {
      if (typeof collectionName !== "string" || !collectionName) {
        throw invalidArgument("A collection name is required.");
      }
      return new CollectionReference([...this._segments, collectionName]);
    }

    async get() {
      return readDocInternal(this);
    }

    async set(data, options = {}) {
      return withWriteLock(() => setDocInternal(this, data, options));
    }

    async update(data) {
      return withWriteLock(() => updateDocInternal(this, data));
    }

    async create(data) {
      return withWriteLock(() => createDocInternal(this, data));
    }

    async delete() {
      return withWriteLock(() => deleteDocInternal(this));
    }

    async listCollections() {
      const info = resolveDocumentSegments(this._segments);
      if (!(info.collectionSegments.length === 1 && info.collectionSegments[0] === "users")) {
        return [];
      }
      const supabase = client();
      const response = await runQuery(
        supabase.from(info.config.table)
          .select(info.config.idColumn)
          .eq(info.config.idColumn, info.id)
          .limit(1)
      );
      if (!Array.isArray(response.data) || !response.data.length) return [];
      return ["scans", "subscriptionHistory"].map(
        (name) => new CollectionReference(["users", info.id, name])
      );
    }
  }

  class CollectionReference {
    constructor(segments) {
      resolveCollectionPath(segments);
      this._segments = segments;
      this.id = segments[segments.length - 1];
      this.path = segments.join("/");
    }

    doc(id = undefined) {
      const documentId = id === undefined ? generateDocumentId() : assertDocumentId(id);
      return new DocumentReference([...this._segments, documentId]);
    }

    where(field, operator, value) {
      return new Query(this).where(field, operator, value);
    }

    orderBy(field, direction = "asc") {
      return new Query(this).orderBy(field, direction);
    }

    limit(limitValue) {
      return new Query(this).limit(limitValue);
    }

    select(...fields) {
      return new Query(this).select(...fields);
    }

    startAfter(...values) {
      return new Query(this).startAfter(...values);
    }

    count() {
      return new Query(this).count();
    }

    aggregate(spec) {
      return new Query(this).aggregate(spec);
    }

    async get() {
      return new Query(this).get();
    }

    async add(data) {
      const ref = this.doc();
      await ref.set(data);
      return ref;
    }
  }

  class Query {
    constructor(collectionRef, state = undefined) {
      this._collection = collectionRef;
      this._state = state || {
        filters: [],
        orders: [],
        limit: null,
        selectedFields: null,
        cursor: null,
      };
    }

    _withState(patch) {
      return new Query(this._collection, { ...this._state, ...patch });
    }

    where(field, operator, value) {
      assertFieldName(field);
      if (!QUERY_OPERATORS.has(operator)) throw invalidArgument(`Unsupported query operator: ${operator}`);
      if (value === undefined) throw invalidArgument("Query filter values cannot be undefined.");
      return this._withState({
        filters: [...this._state.filters, { field, operator, value }],
      });
    }

    orderBy(field, direction = "asc") {
      assertFieldName(field);
      if (!["asc", "desc"].includes(direction)) {
        throw invalidArgument("orderBy direction must be 'asc' or 'desc'.");
      }
      return this._withState({
        orders: [...this._state.orders, { field, direction }],
      });
    }

    limit(limitValue) {
      if (!Number.isInteger(limitValue) || limitValue < 0) {
        throw invalidArgument("limit() requires a non-negative integer.");
      }
      return this._withState({ limit: limitValue });
    }

    select(...fields) {
      const selected = fields.flat(Infinity);
      if (!selected.length || selected.some((field) => typeof field !== "string" || !field)) {
        throw invalidArgument("select() requires at least one field name.");
      }
      return this._withState({ selectedFields: [...new Set(selected)] });
    }

    startAfter(...values) {
      if (values.length !== 1) {
        throw invalidArgument("startAfter() expects a single cursor value or document snapshot.");
      }
      const [value] = values;
      if (value === undefined) throw invalidArgument("startAfter() requires a cursor.");
      if (
        value &&
        typeof value === "object" &&
        typeof value.id === "string" &&
        typeof value.data === "function"
      ) {
        const documentData = value.data() || {};
        return this._withState({
          cursor: {
            kind: "doc",
            id: value.id,
            data: isPlainObject(documentData) ? cloneData(documentData) : {},
          },
        });
      }
      return this._withState({ cursor: { kind: "scalar", value } });
    }

    count() {
      return new AggregateQuery(this, "count", null);
    }

    aggregate(spec) {
      if (!isPlainObject(spec) || !Object.keys(spec).length) {
        throw invalidArgument("aggregate() requires at least one aggregate field.");
      }
      const normalizedSpec = {};
      for (const [alias, aggregate] of Object.entries(spec)) {
        if (!aggregate || aggregate.aggregateType !== "sum" || typeof aggregate.field !== "string") {
          throw invalidArgument("Only AggregateField.sum(field) aggregates are supported.");
        }
        normalizedSpec[alias] = { aggregateType: "sum", field: aggregate.field };
      }
      return new AggregateQuery(this, "aggregate", normalizedSpec);
    }

    async get() {
      const info = resolveCollectionInfo(this._collection);
      const state = this._state;
      if (state.limit === 0) return new QuerySnapshot([]);
      const supabase = client();
      const orderKeys = buildOrderKeys(state, info.config);
      const columns = selectColumnsFor(info.config);
      const rows = [];
      let offset = 0;

      while (state.limit === null || rows.length < state.limit) {
        const remaining = state.limit === null
          ? DEFAULT_PAGE_SIZE
          : Math.min(DEFAULT_PAGE_SIZE, state.limit - rows.length);
        if (remaining <= 0) break;
        const constrained = applyConstraints(
          supabase.from(info.config.table).select(columns),
          info,
          state,
          orderKeys
        );
        if (constrained.alwaysFalse) break;
        const response = await runQuery(
          constrained.builder.range(offset, offset + remaining - 1)
        );
        const page = Array.isArray(response.data) ? response.data : [];
        if (!page.length) break;
        rows.push(...page);
        offset += page.length;
        if (page.length < remaining) break;
      }

      const limitedRows = state.limit === null ? rows : rows.slice(0, state.limit);
      const docs = limitedRows.map((row) =>
        snapshotFromRow(this._collection, info.config, info.parentUserId, row, state.selectedFields)
      );
      return new QuerySnapshot(docs);
    }
  }

  class AggregateQuery {
    constructor(query, kind, spec) {
      this._query = query;
      this._kind = kind;
      this._spec = spec;
    }

    async get() {
      const query = this._query;
      const info = resolveCollectionInfo(query._collection);
      const state = query._state;
      const supabase = client();
      const orderKeys = buildOrderKeys(state, info.config);

      if (this._kind === "count") {
        if (state.limit === 0) return new AggregateSnapshot({ count: 0 });
        const constrained = applyConstraints(
          supabase.from(info.config.table).select(info.config.idColumn, { count: "exact" }),
          info,
          state,
          orderKeys,
          { withOrder: false }
        );
        if (constrained.alwaysFalse) return new AggregateSnapshot({ count: 0 });
        const response = await runQuery(constrained.builder.limit(0));
        const total = Number(response.count) || 0;
        return new AggregateSnapshot({
          count: state.limit === null ? total : Math.min(total, state.limit),
        });
      }

      const rows = [];
      let offset = 0;
      while (state.limit === null || rows.length < state.limit) {
        const remaining = state.limit === null
          ? DEFAULT_PAGE_SIZE
          : Math.min(DEFAULT_PAGE_SIZE, state.limit - rows.length);
        if (remaining <= 0) break;
        const constrained = applyConstraints(
          supabase.from(info.config.table).select(selectColumnsFor(info.config)),
          info,
          state,
          orderKeys
        );
        if (constrained.alwaysFalse) break;
        const response = await runQuery(
          constrained.builder.range(offset, offset + remaining - 1)
        );
        const page = Array.isArray(response.data) ? response.data : [];
        if (!page.length) break;
        rows.push(...page);
        offset += page.length;
        if (page.length < remaining) break;
      }

      const totals = {};
      for (const [alias, aggregate] of Object.entries(this._spec)) {
        let total = 0;
        for (const row of rows) {
          const value = storedData(row)[aggregate.field];
          if (typeof value === "number" && Number.isFinite(value)) {
            total += value;
          } else if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
            total += Number(value);
          }
        }
        totals[alias] = total;
      }
      return new AggregateSnapshot(totals);
    }
  }

  class WriteBatch {
    constructor() {
      this._operations = [];
      this._committed = false;
    }

    _assertActive() {
      if (this._committed) throw invalidArgument("This write batch has already been committed.");
    }

    _add(operation) {
      this._assertActive();
      this._operations.push(operation);
      return this;
    }

    set(ref, data, options = {}) {
      if (!(ref instanceof DocumentReference)) throw invalidArgument("batch.set() requires a DocumentReference.");
      assertPlainDataObject(data);
      return this._add({ type: "set", ref, data, options });
    }

    update(ref, data) {
      if (!(ref instanceof DocumentReference)) throw invalidArgument("batch.update() requires a DocumentReference.");
      assertPlainDataObject(data, "Update data");
      return this._add({ type: "update", ref, data });
    }

    create(ref, data) {
      if (!(ref instanceof DocumentReference)) throw invalidArgument("batch.create() requires a DocumentReference.");
      assertPlainDataObject(data);
      return this._add({ type: "create", ref, data });
    }

    delete(ref) {
      if (!(ref instanceof DocumentReference)) throw invalidArgument("batch.delete() requires a DocumentReference.");
      return this._add({ type: "delete", ref });
    }

    async commit() {
      this._assertActive();
      this._committed = true;
      const operations = [...this._operations];
      if (!operations.length) return;
      const needsRollback = operations.some((operation) => operation.type !== "delete");
      return withWriteLock(async () => {
        if (needsRollback) {
          await applyOperationsWithRollback(operations);
          return;
        }
        for (const operation of operations) await applyBufferedOperation(operation);
      });
    }
  }

  class Transaction {
    constructor() {
      this._operations = [];
      this._closed = false;
    }

    _assertActive() {
      if (this._closed) throw invalidArgument("This transaction is no longer active.");
    }

    async get(target) {
      this._assertActive();
      if (target instanceof DocumentReference) return readDocInternal(target);
      if (target instanceof Query || target instanceof CollectionReference) return target.get();
      throw invalidArgument("transaction.get() requires a DocumentReference or Query.");
    }

    set(ref, data, options = {}) {
      this._assertActive();
      if (!(ref instanceof DocumentReference)) throw invalidArgument("transaction.set() requires a DocumentReference.");
      assertPlainDataObject(data);
      this._operations.push({ type: "set", ref, data, options });
      return this;
    }

    update(ref, data) {
      this._assertActive();
      if (!(ref instanceof DocumentReference)) throw invalidArgument("transaction.update() requires a DocumentReference.");
      assertPlainDataObject(data, "Update data");
      this._operations.push({ type: "update", ref, data });
      return this;
    }

    create(ref, data) {
      this._assertActive();
      if (!(ref instanceof DocumentReference)) throw invalidArgument("transaction.create() requires a DocumentReference.");
      assertPlainDataObject(data);
      this._operations.push({ type: "create", ref, data });
      return this;
    }

    delete(ref) {
      this._assertActive();
      if (!(ref instanceof DocumentReference)) throw invalidArgument("transaction.delete() requires a DocumentReference.");
      this._operations.push({ type: "delete", ref });
      return this;
    }
  }

  async function applyBufferedOperation(operation) {
    switch (operation.type) {
      case "set":
        return setDocInternal(operation.ref, operation.data, operation.options);
      case "update":
        return updateDocInternal(operation.ref, operation.data);
      case "create":
        return createDocInternal(operation.ref, operation.data);
      case "delete":
        return deleteDocInternal(operation.ref);
      default:
        throw invalidArgument(`Unsupported write operation: ${operation.type}`);
    }
  }

  async function capturePreImages(operations) {
    const preImages = [];
    const seenPaths = new Set();
    for (const operation of operations) {
      if (!operation.ref || seenPaths.has(operation.ref.path)) continue;
      seenPaths.add(operation.ref.path);
      const { row } = await readRowByRef(operation.ref);
      preImages.push({
        ref: operation.ref,
        data: row ? storedData(row) : null,
      });
    }
    return preImages;
  }

  async function applyOperationsWithRollback(operations) {
    if (!operations.length) return;
    const preImages = await capturePreImages(operations);
    const appliedPaths = [];
    try {
      for (const operation of operations) {
        await applyBufferedOperation(operation);
        if (operation.ref && !appliedPaths.includes(operation.ref.path)) {
          appliedPaths.push(operation.ref.path);
        }
      }
    } catch (error) {
      const rollbackErrors = [];
      for (const path of [...appliedPaths].reverse()) {
        const preImage = preImages.find((entry) => entry.ref.path === path);
        if (!preImage) continue;
        try {
          if (preImage.data === null) await deleteDocInternal(preImage.ref);
          else await setDocInternal(preImage.ref, preImage.data, { merge: false });
        } catch (rollbackError) {
          rollbackErrors.push({
            path,
            code: rollbackError?.code || "ROLLBACK_FAILED",
            message: String(rollbackError?.message || rollbackError),
          });
        }
      }
      if (rollbackErrors.length && error && typeof error === "object") {
        error.rollbackErrors = rollbackErrors;
      }
      throw error;
    }
  }

  async function runTransaction(callback) {
    if (typeof callback !== "function") throw invalidArgument("runTransaction() requires a callback.");
    return withWriteLock(async () => {
      const transaction = new Transaction();
      let result;
      try {
        result = await callback(transaction);
      } finally {
        transaction._closed = true;
      }
      await applyOperationsWithRollback(transaction._operations);
      return result;
    });
  }

  async function deleteCollectionInternal(collectionRef) {
    const info = resolveCollectionInfo(collectionRef);
    let builder = client().from(info.config.table).delete();
    builder = info.parentUserId != null
      ? builder.eq(info.config.parentColumn, info.parentUserId)
      : builder.not(info.config.pkColumns[0], "is", null);
    await runQuery(builder);
  }

  async function recursiveDelete(target) {
    if (target instanceof CollectionReference) {
      return withWriteLock(() => deleteCollectionInternal(target));
    }
    if (target instanceof DocumentReference) {
      const collections = await target.listCollections();
      return withWriteLock(async () => {
        for (const collection of collections) await deleteCollectionInternal(collection);
        await deleteDocInternal(target);
      });
    }
    throw invalidArgument("recursiveDelete() requires a DocumentReference or CollectionReference.");
  }

  return {
    collection(name) {
      if (typeof name !== "string" || !name || name.includes("/")) {
        throw invalidArgument("A valid top-level collection name is required.");
      }
      return new CollectionReference([name]);
    },
    doc(path) {
      if (typeof path !== "string" || !path) throw invalidArgument("A document path is required.");
      const segments = path.split("/");
      if (segments.length % 2 !== 0 || segments.some((segment) => !segment)) {
        throw invalidArgument("A valid document path is required.");
      }
      const ref = new DocumentReference(segments);
      resolveDocumentSegments(segments);
      return ref;
    },
    batch() {
      return new WriteBatch();
    },
    runTransaction,
    claimFreeTrialScan,
    recursiveDelete,
  };
}
