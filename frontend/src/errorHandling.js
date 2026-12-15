const CONNECTION_MESSAGE = "Connection problem. Please check your internet connection and try again.";

function sanitizeMessage(message) {
  return message
    .replace(/\b(Bearer\s+)[^\s]+/gi, "$1[redacted]")
    .replace(/\b(password|token|api[_ -]?key|secret|authorization)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]");
}

function safeErrorDetails(error) {
  if (!error || typeof error !== "object") return { message: sanitizeMessage(String(error)) };
  const details = {};
  for (const key of ["name", "code", "status", "message"]) {
    if (typeof error[key] === "string" || typeof error[key] === "number") {
      details[key] = error[key];
    }
  }
  if (error.error && typeof error.error === "object") {
    details.cause = safeErrorDetails(error.error);
  }
  if (typeof details.message === "string") {
    details.message = sanitizeMessage(details.message);
  }
  return details;
}

export function logFrontendError(context, error) {
  console.error(`[SMART-KORAFX ERROR]: ${context}`, safeErrorDetails(error));
}

export function getFriendlyErrorMessage(error, fallback) {
  const detail = typeof error?.message === "string" ? error.message : "";
  if (typeof error?.code === "string" && error.code.startsWith("auth/")) {
    return getFriendlyAuthError(error);
  }
  if (
    /failed to fetch|fetch failed|network error|network request failed|load failed|connection (?:refused|lost|problem)/i.test(detail)
  ) {
    return CONNECTION_MESSAGE;
  }
  if (error?.name === "TimeoutError" || error?.name === "AbortError") {
    return "The request timed out. Please check your connection and try again.";
  }
  if (
    Number.isInteger(error?.status) &&
    error.status >= 400 &&
    error.status <= 599 &&
    detail.trim().length > 0 &&
    detail.length <= 260
  ) {
    return sanitizeMessage(detail.trim());
  }
  return fallback;
}

export function getFriendlyAuthError(error, action) {
  const code = error?.code;
  if (code === "auth/network-request-failed") return CONNECTION_MESSAGE;
  if (["auth/user-token-expired", "auth/id-token-expired", "auth/requires-recent-login"].includes(code)) {
    return "Your session has expired. Please sign in again.";
  }
  if (code === "auth/too-many-requests") {
    return "Too many attempts. Please wait a moment before trying again.";
  }
  if (code === "auth/invalid-email") return "Enter a valid email address.";
  if (code === "auth/user-disabled") return "This account is unavailable. Please contact support.";
  if (code === "auth/email-already-in-use") return "An account with this email already exists. Sign in instead.";
  if (code === "auth/weak-password") return "Choose a stronger password and try again.";
  if (["auth/user-not-found", "auth/wrong-password", "auth/invalid-credential"].includes(code)) {
    return "The email or password is incorrect. Check your details and try again.";
  }
  if (code === "auth/popup-closed-by-user") return "Sign-in was cancelled. Try again when you're ready.";
  if (["auth/popup-blocked", "auth/unauthorized-domain"].includes(code)) {
    return "This sign-in option is temporarily unavailable. Try signing in with email.";
  }
  if (action === "passwordReset") {
    return "We couldn't send a password reset link. Check the email and try again.";
  }
  return "We couldn't complete your request. Please try again.";
}
