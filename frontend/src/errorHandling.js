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
  if (["auth/popup-closed-by-user", "auth/cancelled-popup-request"].includes(code)) {
    return "Sign-in was cancelled. Try again when you're ready.";
  }
  if (code === "auth/popup-blocked") {
    return "Your browser blocked the Google sign-in window. Allow popups for this site and try again, or sign in with email.";
  }
  if (code === "auth/unauthorized-domain") {
    return "Google sign-in is not authorized for this address. Use email and password or contact support.";
  }
  if (code === "auth/operation-not-allowed") {
    return "This sign-in method is not enabled yet. Use email and password or contact support.";
  }
  if (code === "auth/operation-not-supported-in-this-environment") {
    return "Google sign-in is not available in this browser. Try signing in with email.";
  }
  if (code === "auth/account-exists-with-different-credential") {
    return "An account with this email already exists using another sign-in method. Sign in with your email and password instead.";
  }
  if (code === "auth/web-storage-unsupported") {
    return "Your browser is blocking the storage needed to sign in. Allow cookies/site data for this site and try again.";
  }
  if (action === "passwordReset") {
    return "We couldn't send a password reset link. Check the email and try again.";
  }
  return "We couldn't complete your request. Please try again.";
}
