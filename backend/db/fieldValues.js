import { cloneData, toPlainValue } from "./values.js";

export const FieldValue = Object.freeze({
  serverTimestamp() {
    return { __smartKorafxFieldValue: "serverTimestamp" };
  },
  increment(amount) {
    return { __smartKorafxFieldValue: "increment", value: Number(amount) || 0 };
  },
  delete() {
    return { __smartKorafxFieldValue: "delete" };
  },
});

export const AggregateField = Object.freeze({
  sum(field) {
    return { aggregateType: "sum", type: "AggregateField", field };
  },
});

export function getFieldValueOperation(value) {
  if (!value || typeof value !== "object") return null;
  if (typeof value.__smartKorafxFieldValue === "string") {
    if (value.__smartKorafxFieldValue === "increment") {
      return { type: "increment", value: Number(value.value) || 0 };
    }
    return { type: value.__smartKorafxFieldValue };
  }
  const constructorName = value.constructor?.name;
  if (constructorName === "ServerTimestampTransform") return { type: "serverTimestamp" };
  if (constructorName === "DeleteTransform") return { type: "delete" };
  if (constructorName === "NumericIncrementTransform") {
    return { type: "increment", value: Number(value.operand) || 0 };
  }
  return null;
}

export function isIncrementFieldValue(value) {
  return getFieldValueOperation(value)?.type === "increment";
}

export function applyPatch(existingData, patch, { merge = true } = {}) {
  const target = merge ? cloneData(existingData && typeof existingData === "object" ? existingData : {}) : {};
  const entries = patch && typeof patch === "object" ? Object.entries(patch) : [];
  for (const [field, rawValue] of entries) {
    const operation = getFieldValueOperation(rawValue);
    if (operation) {
      if (operation.type === "delete") {
        delete target[field];
      } else if (operation.type === "serverTimestamp") {
        target[field] = new Date().toISOString();
      } else if (operation.type === "increment") {
        target[field] = (Number(target[field]) || 0) + operation.value;
      }
      continue;
    }
    const plain = toPlainValue(rawValue);
    if (plain !== undefined) target[field] = plain;
  }
  return target;
}
