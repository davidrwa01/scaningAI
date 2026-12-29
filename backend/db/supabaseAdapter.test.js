import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseAdapter } from "./supabaseAdapter.js";
import { AggregateField, FieldValue } from "./fieldValues.js";
import { TABLES } from "./schema.js";

const iso = (n) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();

function snakeToCamel(column) {
  return column.replace(/_([a-z0-9])/g, (_match, character) => character.toUpperCase());
}

function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let quoted = false;
  let escaped = false;
  let current = "";
  for (const character of text) {
    if (quoted) {
      current += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') {
      quoted = true;
      current += character;
    } else if (character === "(") {
      depth += 1;
      current += character;
    } else if (character === ")") {
      depth -= 1;
      current += character;
    } else if (character === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  if (current || text.endsWith(",")) parts.push(current);
  return parts;
}

function parseLiteral(rawValue) {
  const raw = rawValue.trim();
  if (raw === "null") return null;
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  const number = Number(raw);
  return Number.isFinite(number) && raw !== "" ? number : raw;
}

function parseValueOrList(rawValue) {
  const raw = rawValue.trim();
  if (raw.startsWith("(") && raw.endsWith(")")) {
    return splitTopLevel(raw.slice(1, -1)).map(parseLiteral);
  }
  return parseLiteral(raw);
}

function createFakeSupabase() {
  const tables = new Map();
  const configByTable = new Map(
    Object.values(TABLES).map((config) => [config.table, {
      ...config,
      columnFields: Object.fromEntries(
        Object.entries(config.fieldColumns).map(([field, column]) => [column, field])
      ),
    }])
  );
  let nextError = null;
  let nextErrorMatch = null;

  function rows(table) {
    if (!tables.has(table)) tables.set(table, []);
    return tables.get(table);
  }

  function configFor(table) {
    return configByTable.get(table) || { pkColumns: ["id"], idColumn: "id", columnFields: {} };
  }

  function valueForColumn(row, column, table) {
    if (column.includes("->>")) return row.data?.[column.split("->>")[1]];
    if (column !== "data" && Object.prototype.hasOwnProperty.call(row, column)) return row[column];
    const field = configFor(table).columnFields[column] || snakeToCamel(column);
    return row.data?.[field];
  }

  function isNullValue(value) {
    return value === null || value === undefined;
  }

  function compareValues(left, operator, right) {
    if (operator === "is.null") return isNullValue(left);
    if (operator === "not.is.null") return !isNullValue(left);
    if (operator === "in") return !isNullValue(left) && right.includes(left);
    if (operator === "not.in") return isNullValue(left) || !right.includes(left);
    if (operator === "eq") return !isNullValue(left) && left === right;
    if (operator === "neq") return !isNullValue(left) && left !== right;
    if (isNullValue(left) || isNullValue(right)) return false;
    if (operator === "gt") return left > right;
    if (operator === "gte") return left >= right;
    if (operator === "lt") return left < right;
    if (operator === "lte") return left <= right;
    throw new Error(`Fake does not support operator ${operator}`);
  }

  function applyCondition(row, table, column, operator, value) {
    const left = valueForColumn(row, column, table);
    return compareValues(left, operator, value);
  }

  function evaluateTerm(row, table, term) {
    const trimmed = term.trim();
    if (trimmed.startsWith("and(") && trimmed.endsWith(")")) {
      return splitTopLevel(trimmed.slice(4, -1)).every((part) => evaluateTerm(row, table, part));
    }
    if (trimmed.startsWith("or(") && trimmed.endsWith(")")) {
      return splitTopLevel(trimmed.slice(3, -1)).some((part) => evaluateTerm(row, table, part));
    }
    const match = trimmed.match(
      /^([A-Za-z_][A-Za-z0-9_]*(?:->>?[A-Za-z_][A-Za-z0-9_]*)?)\.(not\.is\.null|is\.null|not\.in|in|eq|neq|gt|gte|lt|lte)\.(.*)$/
    );
    if (!match) throw new Error(`Fake could not parse condition: ${trimmed}`);
    const [, column, operator, rawValue] = match;
    return applyCondition(row, table, column, operator, parseValueOrList(rawValue));
  }

  function sortValue(left, right) {
    if (isNullValue(left) && isNullValue(right)) return 0;
    if (isNullValue(left)) return 1;
    if (isNullValue(right)) return -1;
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  }

  function rowKey(row, pkColumns) {
    return pkColumns.map((column) => String(row[column])).join("\u0000");
  }

  class Builder {
    constructor(table) {
      this.table = table;
      this.action = "select";
      this.filters = [];
      this.orders = [];
      this.fromIndex = null;
      this.toIndex = null;
      this.limitCount = null;
      this.countMode = null;
      this.head = false;
      this.payload = null;
      this.conflictColumns = null;
    }

    select(_columns, options = {}) {
      if (options.count) this.countMode = options.count;
      if (options.head) this.head = true;
      return this;
    }

    eq(column, value) {
      this.filters.push((row) => compareValues(valueForColumn(row, column, this.table), "eq", value));
      return this;
    }

    neq(column, value) {
      this.filters.push((row) => compareValues(valueForColumn(row, column, this.table), "neq", value));
      return this;
    }

    gt(column, value) {
      this.filters.push((row) => compareValues(valueForColumn(row, column, this.table), "gt", value));
      return this;
    }

    gte(column, value) {
      this.filters.push((row) => compareValues(valueForColumn(row, column, this.table), "gte", value));
      return this;
    }

    lt(column, value) {
      this.filters.push((row) => compareValues(valueForColumn(row, column, this.table), "lt", value));
      return this;
    }

    lte(column, value) {
      this.filters.push((row) => compareValues(valueForColumn(row, column, this.table), "lte", value));
      return this;
    }

    is(column, value) {
      this.filters.push((row) => compareValues(valueForColumn(row, column, this.table), "is.null", value));
      return this;
    }

    not(column, operator, value) {
      if (operator === "is") {
        this.filters.push((row) => {
          const left = valueForColumn(row, column, this.table);
          return value === null ? !isNullValue(left) : left !== value;
        });
        return this;
      }
      if (operator === "in") {
        const list = typeof value === "string" ? parseValueOrList(value) : value;
        this.filters.push((row) => compareValues(valueForColumn(row, column, this.table), "not.in", list));
        return this;
      }
      throw new Error(`Fake does not support not.${operator}`);
    }

    in(column, values) {
      this.filters.push((row) => compareValues(valueForColumn(row, column, this.table), "in", values));
      return this;
    }

    contains(column, values) {
      this.filters.push((row) => {
        const left = valueForColumn(row, column, this.table);
        return Array.isArray(left) && values.every((value) => left.includes(value));
      });
      return this;
    }

    overlaps(column, values) {
      this.filters.push((row) => {
        const left = valueForColumn(row, column, this.table);
        return Array.isArray(left) && values.some((value) => left.includes(value));
      });
      return this;
    }

    filter(column, operator, value) {
      if (operator === "cs") {
        const parsed = JSON.parse(value);
        this.filters.push((row) => {
          const left = valueForColumn(row, column, this.table);
          return Array.isArray(left) && parsed.every((item) => left.includes(item));
        });
        return this;
      }
      throw new Error(`Fake does not support filter operator ${operator}`);
    }

    or(expression) {
      this.filters.push((row) => {
        const terms = splitTopLevel(expression);
        return terms.some((term) => evaluateTerm(row, this.table, term));
      });
      return this;
    }

    order(column, options = {}) {
      this.orders.push({ column, ascending: options.ascending !== false });
      return this;
    }

    range(from, to) {
      this.fromIndex = from;
      this.toIndex = to;
      return this;
    }

    limit(count) {
      this.limitCount = count;
      return this;
    }

    insert(payload) {
      this.action = "insert";
      this.payload = payload;
      return this;
    }

    upsert(payload, options = {}) {
      this.action = "upsert";
      this.payload = payload;
      this.conflictColumns = options.onConflict
        ? String(options.onConflict).split(",").map((column) => column.trim())
        : configFor(this.table).pkColumns;
      return this;
    }

    update(payload) {
      this.action = "update";
      this.payload = payload;
      return this;
    }

    delete() {
      this.action = "delete";
      return this;
    }

    then(onFulfilled, onRejected) {
      return Promise.resolve().then(() => this.execute()).then(onFulfilled, onRejected);
    }

    execute() {
      const errorMatches = nextError &&
        (!nextErrorMatch ||
          ((!nextErrorMatch.table || nextErrorMatch.table === this.table) &&
            (!nextErrorMatch.action || nextErrorMatch.action === this.action)));
      if (errorMatches) {
        const error = nextError;
        nextError = null;
        nextErrorMatch = null;
        return { data: null, error, count: null, status: 400 };
      }
      const tableRows = rows(this.table);
      const payloadRows = Array.isArray(this.payload)
        ? this.payload.map((row) => structuredClone(row))
        : this.payload
          ? [structuredClone(this.payload)]
          : [];

      if (this.action === "insert") {
        const pkColumns = configFor(this.table).pkColumns;
        for (const row of payloadRows) {
          const key = rowKey(row, pkColumns);
          if (tableRows.some((existing) => rowKey(existing, pkColumns) === key)) {
            return {
              data: null,
              error: { code: "23505", message: "duplicate key value violates unique constraint" },
              count: null,
              status: 409,
            };
          }
        }
        tableRows.push(...payloadRows);
        return { data: payloadRows, error: null, count: null, status: 201 };
      }

      if (this.action === "upsert") {
        const conflictColumns = this.conflictColumns || configFor(this.table).pkColumns;
        for (const row of payloadRows) {
          const key = rowKey(row, conflictColumns);
          const index = tableRows.findIndex((existing) => rowKey(existing, conflictColumns) === key);
          if (index === -1) tableRows.push(row);
          else tableRows[index] = row;
        }
        return { data: payloadRows, error: null, count: null, status: 201 };
      }

      const matches = tableRows.filter((row) => this.filters.every((filter) => filter(row)));

      if (this.action === "update") {
        const updated = [];
        for (const row of matches) {
          Object.assign(row, structuredClone(this.payload));
          updated.push(structuredClone(row));
        }
        return { data: updated, error: null, count: null, status: 200 };
      }

      if (this.action === "delete") {
        const matchedSet = new Set(matches);
        const remaining = tableRows.filter((row) => !matchedSet.has(row));
        tables.set(this.table, remaining);
        return { data: matches.map((row) => structuredClone(row)), error: null, count: null, status: 200 };
      }

      const sorted = [...matches];
      if (this.orders.length) {
        sorted.sort((left, right) => {
          for (const order of this.orders) {
            const comparison = sortValue(
              valueForColumn(left, order.column, this.table),
              valueForColumn(right, order.column, this.table)
            );
            if (comparison !== 0) return order.ascending ? comparison : -comparison;
          }
          return 0;
        });
      }

      const exactCount = this.countMode === "exact" ? sorted.length : null;
      if (this.head) return { data: null, error: null, count: exactCount, status: 200 };

      const start = this.fromIndex ?? 0;
      const end = this.toIndex === null ? undefined : this.toIndex + 1;
      let result = sorted.slice(start, end);
      if (this.limitCount !== null) result = result.slice(0, this.limitCount);
      return {
        data: result.map((row) => structuredClone(row)),
        error: null,
        count: exactCount,
        status: 200,
      };
    }
  }

  return {
    from(table) {
      return new Builder(table);
    },
    rpc(functionName, args) {
      if (functionName === "increment_user_scan_count") {
        const userRow = rows("users").find((row) => row.firebase_uid === args.p_firebase_uid);
        if (!userRow) return Promise.resolve({ data: false, error: null });
        userRow.data = {
          ...userRow.data,
          scanCount: (Number(userRow.data.scanCount) || 0) + 1,
          lastScanAt: args.p_last_scan_at,
        };
        return Promise.resolve({ data: true, error: null });
      }
      if (functionName === "claim_free_trial_scan") {
        const userRow = rows("users").find((row) => row.firebase_uid === args.p_firebase_uid);
        if (!userRow) return Promise.resolve({ data: false, error: null });
        const user = userRow.data || {};
        const expiry = user.subscriptionExpiresAt ? Date.parse(user.subscriptionExpiresAt) : NaN;
        const hasActiveAccess =
          user.isApproved === true &&
          (user.manualAccess === true || (Number.isFinite(expiry) && expiry > Date.now()));
        const canClaim =
          user.role === "user" &&
          user.deletionPending !== true &&
          !hasActiveAccess &&
          user.hasUsedTrialScan !== true &&
          (Number(user.trialScansRemaining) || 0) > 0;
        if (!canClaim) return Promise.resolve({ data: false, error: null });
        userRow.data = {
          ...user,
          trialScansRemaining: 0,
          hasUsedTrialScan: true,
          updatedAt: new Date().toISOString(),
        };
        return Promise.resolve({ data: true, error: null });
      }
      return Promise.resolve({ data: null, error: { code: "PGRST202", message: "unknown function" } });
    },
    setNextError(error, match = null) {
      nextError = error;
      nextErrorMatch = match;
    },
    rows(table) {
      return rows(table);
    },
  };
}

test("CRUD supports set, merge, update, delete sentinels, and create conflicts", async () => {
  const fake = createFakeSupabase();
  const db = createSupabaseAdapter({ getClient: () => fake });
  const userRef = db.collection("users").doc("u1");

  await userRef.set({
    uid: "u1",
    email: "u1@example.com",
    displayName: "One",
    role: "user",
    isApproved: false,
    manualAccess: true,
    scanCount: 2,
    createdAt: iso(1),
  });
  let snapshot = await userRef.get();
  assert.equal(snapshot.exists, true);
  assert.equal(snapshot.data().email, "u1@example.com");
  assert.equal(snapshot.get("scanCount"), 2);

  await userRef.set({ displayName: "Updated", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  snapshot = await userRef.get();
  assert.equal(snapshot.data().email, "u1@example.com");
  assert.equal(snapshot.data().displayName, "Updated");
  assert.equal(typeof snapshot.data().updatedAt, "string");
  assert.ok(!Number.isNaN(Date.parse(snapshot.data().updatedAt)));

  await userRef.update({ role: "admin", manualAccess: FieldValue.delete() });
  snapshot = await userRef.get();
  assert.equal(snapshot.data().role, "admin");
  assert.equal(Object.prototype.hasOwnProperty.call(snapshot.data(), "manualAccess"), false);

  await assert.rejects(
    userRef.create({ uid: "u1", email: "duplicate@example.com" }),
    (error) => error.code === "ALREADY_EXISTS" && error.status === 409
  );

  const otherRef = db.collection("users").doc("u2");
  await otherRef.create({ uid: "u2", email: "u2@example.com", role: "user", createdAt: iso(2) });
  assert.equal((await otherRef.get()).exists, true);

  await otherRef.delete();
  const deleted = await otherRef.get();
  assert.equal(deleted.exists, false);
  assert.equal(deleted.data(), undefined);

  await assert.rejects(
    db.collection("users").doc("missing").update({ role: "admin" }),
    (error) => error.code === "NOT_FOUND" && error.status === 404
  );
});

test("queries filter, order, project, paginate with cursors, count, and aggregate", async () => {
  const fake = createFakeSupabase();
  const db = createSupabaseAdapter({ getClient: () => fake });
  for (let index = 1; index <= 6; index += 1) {
    await db.collection("users").doc(`u${index}`).set({
      uid: `u${index}`,
      email: `u${index}@example.com`,
      role: "user",
      isApproved: index % 2 === 0,
      scanCount: index,
      createdAt: iso(index),
    });
  }
  await db.collection("users").doc("admin").set({
    uid: "admin",
    email: "admin@example.com",
    role: "admin",
    isApproved: true,
    scanCount: 100,
    createdAt: iso(10),
  });
  await db.collection("users").doc("no-date").set({
    uid: "no-date",
    email: "nodate@example.com",
    role: "user",
    isApproved: true,
    scanCount: 5,
  });

  const snapshot = await db.collection("users")
    .where("role", "==", "user")
    .where("isApproved", "==", true)
    .orderBy("createdAt", "desc")
    .limit(3)
    .select("email", "createdAt")
    .get();
  assert.deepEqual(snapshot.docs.map((document) => document.id), ["u6", "u4", "u2"]);
  assert.deepEqual(Object.keys(snapshot.docs[0].data()).sort(), ["createdAt", "email"]);
  assert.equal(snapshot.docs[0].get("email"), "u6@example.com");

  const countSnapshot = await db.collection("users").where("role", "==", "user").count().get();
  assert.equal(countSnapshot.data().count, 7);

  const sumSnapshot = await db.collection("users")
    .where("role", "==", "user")
    .aggregate({ total: AggregateField.sum("scanCount") })
    .get();
  assert.equal(sumSnapshot.data().total, 26);

  const scalarCursor = await db.collection("users")
    .orderBy("createdAt", "desc")
    .startAfter(iso(4))
    .limit(10)
    .get();
  assert.deepEqual(scalarCursor.docs.map((document) => document.id), ["u3", "u2", "u1"]);

  const firstPage = await db.collection("users")
    .orderBy("createdAt", "asc")
    .limit(2)
    .get();
  assert.deepEqual(firstPage.docs.map((document) => document.id), ["u1", "u2"]);
  const secondPage = await db.collection("users")
    .orderBy("createdAt", "asc")
    .startAfter(firstPage.docs[1])
    .limit(2)
    .get();
  assert.deepEqual(secondPage.docs.map((document) => document.id), ["u3", "u4"]);

  const emptyLimit = await db.collection("users").limit(0).get();
  assert.equal(emptyLimit.empty, true);
  assert.equal(emptyLimit.size, 0);
});

test("document cursors break ties with document ID and support default ID ordering", async () => {
  const fake = createFakeSupabase();
  const db = createSupabaseAdapter({ getClient: () => fake });
  for (const id of ["a", "b", "c"]) {
    await db.collection("users").doc(id).set({ uid: id, role: "user", createdAt: iso(1) });
  }
  await db.collection("users").doc("d").set({ uid: "d", role: "user", createdAt: iso(2) });

  const first = await db.collection("users").orderBy("createdAt", "asc").limit(2).get();
  assert.deepEqual(first.docs.map((document) => document.id), ["a", "b"]);
  const second = await db.collection("users")
    .orderBy("createdAt", "asc")
    .startAfter(first.docs[1])
    .limit(2)
    .get();
  assert.deepEqual(second.docs.map((document) => document.id), ["c", "d"]);

  for (const id of ["alert-b", "alert-a", "alert-c"]) {
    await db.collection("entryAlerts").doc(id).set({ status: "pending", createdAt: iso(3) });
  }
  const alertPage = await db.collection("entryAlerts").where("status", "==", "pending").limit(2).get();
  assert.deepEqual(alertPage.docs.map((document) => document.id), ["alert-a", "alert-b"]);
  const nextAlerts = await db.collection("entryAlerts")
    .where("status", "==", "pending")
    .startAfter(alertPage.docs[1])
    .limit(2)
    .get();
  assert.deepEqual(nextAlerts.docs.map((document) => document.id), ["alert-c"]);
});

test("subcollections, batches, scan increments, transactions, and recursive deletion work", async () => {
  const fake = createFakeSupabase();
  const db = createSupabaseAdapter({ getClient: () => fake });
  const userRef = db.collection("users").doc("u1");
  await userRef.set({ uid: "u1", email: "u1@example.com", scanCount: 0, createdAt: iso(1) });
  const scans = userRef.collection("scans");

  await scans.doc("s1").set({ userId: "u1", symbol: "EURUSD", createdAt: iso(2) });
  await scans.doc("s2").set({ userId: "u1", symbol: "GBPUSD", createdAt: iso(3) });

  const batch = db.batch();
  batch.update(userRef, { scanCount: FieldValue.increment(1), lastScanAt: iso(4) });
  batch.set(scans.doc("s3"), { userId: "u1", symbol: "USDJPY", createdAt: iso(4) });
  batch.set(db.collection("entryAlerts").doc("al1"), { userId: "u1", status: "pending", createdAt: iso(4) });
  await batch.commit();

  let userSnapshot = await userRef.get();
  assert.equal(userSnapshot.data().scanCount, 1);
  assert.equal(userSnapshot.data().lastScanAt, iso(4));

  const scanSnapshot = await db.doc("users/u1/scans/s1").get();
  assert.equal(scanSnapshot.exists, true);
  assert.equal(scanSnapshot.data().symbol, "EURUSD");
  assert.equal((await scans.doc("missing").get()).exists, false);

  const orderedScans = await scans.orderBy("createdAt", "desc").get();
  assert.deepEqual(orderedScans.docs.map((document) => document.id), ["s3", "s2", "s1"]);

  const subcollections = await userRef.listCollections();
  assert.deepEqual(subcollections.map((collection) => collection.id).sort(), ["scans", "subscriptionHistory"]);
  assert.deepEqual(await scans.doc("s1").listCollections(), []);

  const transactionResult = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(userRef);
    assert.equal(snapshot.exists, true);
    transaction.set(db.collection("paymentRequests").doc("p1"), {
      userId: "u1",
      status: "pending",
      amountUsd: 25,
      createdAt: iso(5),
    });
    transaction.update(userRef, {
      pendingPaymentRequestId: "p1",
      manualAccess: FieldValue.delete(),
    });
    return snapshot.data().email;
  });
  assert.equal(transactionResult, "u1@example.com");
  assert.equal((await db.collection("paymentRequests").doc("p1").get()).data().status, "pending");
  userSnapshot = await userRef.get();
  assert.equal(userSnapshot.data().pendingPaymentRequestId, "p1");

  const secondUserRef = db.collection("users").doc("u2");
  await secondUserRef.set({ uid: "u2", email: "u2@example.com", createdAt: iso(1) });
  await secondUserRef.collection("scans").doc("s1").set({ userId: "u2", symbol: "AUDUSD", createdAt: iso(2) });
  await db.recursiveDelete(scans);
  assert.equal((await scans.get()).size, 0);
  assert.equal((await userRef.get()).exists, true);
  assert.equal((await secondUserRef.collection("scans").doc("s1").get()).exists, true);

  await db.recursiveDelete(userRef);
  assert.equal((await userRef.get()).exists, false);
  assert.equal((await db.collection("users").doc("u2").get()).exists, true);
});

test("claimFreeTrialScan atomically claims only once and requires an eligible user", async () => {
  const fake = createFakeSupabase();
  const db = createSupabaseAdapter({ getClient: () => fake });
  const setUser = (uid, data) => db.collection("users").doc(uid).set({
    uid,
    role: "user",
    trialScansRemaining: 1,
    hasUsedTrialScan: false,
    createdAt: iso(1),
    ...data,
  });

  await setUser("u1", { email: "u1@example.com", isApproved: false });
  assert.equal(await db.claimFreeTrialScan("u1"), true);
  let user = fake.rows("users").find((row) => row.firebase_uid === "u1");
  assert.equal(user.data.trialScansRemaining, 0);
  assert.equal(user.data.hasUsedTrialScan, true);
  assert.equal(typeof user.data.updatedAt, "string");
  assert.equal(await db.claimFreeTrialScan("u1"), false);

  await setUser("u2", {
    email: "u2@example.com",
    isApproved: true,
    manualAccess: true,
  });
  await setUser("u3", {
    email: "u3@example.com",
    isApproved: true,
    subscriptionExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  await setUser("u4", {
    email: "u4@example.com",
    isApproved: false,
    hasUsedTrialScan: true,
    trialScansRemaining: 0,
  });

  assert.equal(await db.claimFreeTrialScan("u2"), false);
  assert.equal(await db.claimFreeTrialScan("u3"), false);
  assert.equal(await db.claimFreeTrialScan("u4"), false);
  assert.equal(await db.claimFreeTrialScan("missing"), false);
  assert.equal(fake.rows("users").find((row) => row.firebase_uid === "u2").data.trialScansRemaining, 1);

  await assert.rejects(
    db.claimFreeTrialScan(""),
    (error) => error.code === "INVALID_ARGUMENT" && error.status === 400
  );
});

test("failed transactions and batches restore prior document state", async () => {
  const fake = createFakeSupabase();
  const db = createSupabaseAdapter({ getClient: () => fake });
  const userRef = db.collection("users").doc("u1");
  await userRef.set({ uid: "u1", email: "u1@example.com", scanCount: 0, manualAccess: true, createdAt: iso(1) });
  const scans = userRef.collection("scans");

  fake.setNextError(
    { code: "503", message: "simulated write failure" },
    { table: "entry_alerts", action: "upsert" }
  );
  const batch = db.batch();
  batch.update(userRef, { scanCount: FieldValue.increment(1), lastScanAt: iso(2) });
  batch.set(scans.doc("s1"), { userId: "u1", symbol: "EURUSD", createdAt: iso(2) });
  batch.set(db.collection("entryAlerts").doc("al1"), { userId: "u1", status: "pending", createdAt: iso(2) });
  await assert.rejects(batch.commit(), (error) => error.code === "DATABASE_UNAVAILABLE" && error.status === 503);

  let userSnapshot = await userRef.get();
  assert.equal(userSnapshot.data().scanCount, 0);
  assert.equal(userSnapshot.data().lastScanAt, undefined);
  assert.equal((await scans.doc("s1").get()).exists, false);
  assert.equal((await db.collection("entryAlerts").doc("al1").get()).exists, false);

  fake.setNextError(
    { code: "503", message: "simulated write failure" },
    { table: "subscription_history", action: "upsert" }
  );
  await assert.rejects(
    db.runTransaction(async (transaction) => {
      const paymentRef = db.collection("paymentRequests").doc("p1");
      await transaction.get(paymentRef);
      transaction.set(paymentRef, { userId: "u1", status: "pending", createdAt: iso(3) });
      transaction.update(userRef, {
        billingStatus: "pending_verification",
        pendingPaymentRequestId: "p1",
        manualAccess: FieldValue.delete(),
      });
      transaction.set(userRef.collection("subscriptionHistory").doc("p1"), {
        planId: "pro",
        createdAt: iso(3),
      });
    }),
    (error) => error.code === "DATABASE_UNAVAILABLE" && error.status === 503
  );

  userSnapshot = await userRef.get();
  assert.equal(userSnapshot.data().manualAccess, true);
  assert.equal(userSnapshot.data().pendingPaymentRequestId, undefined);
  assert.equal((await db.collection("paymentRequests").doc("p1").get()).exists, false);
  assert.equal((await userRef.collection("subscriptionHistory").doc("p1").get()).exists, false);

  await assert.rejects(
    db.runTransaction(async (transaction) => {
      await transaction.get(userRef);
      transaction.create(userRef, { uid: "u1", email: "duplicate@example.com" });
    }),
    (error) => error.code === "ALREADY_EXISTS"
  );
  userSnapshot = await userRef.get();
  assert.equal(userSnapshot.exists, true);
  assert.equal(userSnapshot.data().email, "u1@example.com");
  assert.equal(userSnapshot.data().manualAccess, true);
});

test("database configuration and Supabase failures map to stable adapter errors", async () => {
  const unconfigured = createSupabaseAdapter({ getClient: () => null });
  await assert.rejects(
    unconfigured.collection("users").get(),
    (error) => error.code === "DATABASE_NOT_CONFIGURED" && error.status === 503
  );

  const fake = createFakeSupabase();
  const db = createSupabaseAdapter({ getClient: () => fake });

  fake.setNextError({ code: "42P01", message: 'relation "users" does not exist' });
  await assert.rejects(
    db.collection("users").get(),
    (error) => error.code === "DATABASE_SCHEMA_MISSING" && error.status === 503
  );

  fake.setNextError({ code: "", message: "TypeError: fetch failed" });
  await assert.rejects(
    db.collection("users").doc("u1").get(),
    (error) => error.code === "DATABASE_UNAVAILABLE" && error.status === 503
  );

  fake.setNextError({ code: "42501", message: "permission denied for table users" });
  await assert.rejects(
    db.collection("users").get(),
    (error) => error.code === "DATABASE_AUTH_ERROR" && error.status === 503
  );
});
