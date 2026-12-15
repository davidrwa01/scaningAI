export const OUTCOME_LABELS = {
  PENDING: "Pending",
  TP1_HIT: "TP1 hit",
  TP2_HIT: "TP2 hit",
  SL_HIT: "SL hit",
  INVALIDATED: "Invalidated",
};

export const FINAL_OUTCOMES = new Set(["TP2_HIT", "SL_HIT", "INVALIDATED"]);

export function formatOutcomeLabel(status) {
  return OUTCOME_LABELS[status] || OUTCOME_LABELS.PENDING;
}

export function getOutcomeTone(status) {
  if (status === "TP1_HIT" || status === "TP2_HIT") return "target";
  if (status === "SL_HIT") return "stop";
  if (status === "INVALIDATED") return "invalidated";
  return "pending";
}

export function isOutcomeFinal(status) {
  return FINAL_OUTCOMES.has(status);
}

export function hasTrackableOutcome(scan) {
  return Boolean(scan?.outcome && scan?.smc?.orderType !== "NO_SETUP");
}
