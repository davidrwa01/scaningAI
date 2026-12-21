import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Clock3,
  DollarSign,
  Loader2,
  MessageCircle,
  RefreshCw,
  Search,
  ShoppingCart,
  Shield,
  Trash2,
  Users,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import AdminPayments from "./AdminPayments.jsx";
import AdminPerformanceMetrics from "./AdminPerformanceMetrics.jsx";
import AdminSubscriptionSettings from "./AdminSubscriptionSettings.jsx";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";
import { authenticatedJson, invalidateApiCache } from "./apiClient.js";

const filters = ["All", "Approved", "Pending", "Expired", "Admins"];
const ADMIN_USERS_PAGE_SIZE = 100;
const DEFAULT_EMAIL_SETTINGS = {
  sendWelcomeEmail: false,
  sendAdminRegAlert: false,
  sendFollowup6h: false,
};
const EMAIL_AUTOMATION_OPTIONS = [
  { key: "sendWelcomeEmail", label: "Welcome Email", detail: "New Users" },
  { key: "sendAdminRegAlert", label: "Admin Registration Alert", detail: "New registrations" },
  { key: "sendFollowup6h", label: "6-Hour Unpaid Follow-Up", detail: "Unpaid accounts" },
];

function asDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value) {
  const date = asDate(value);
  return date
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date)
    : "Never";
}

function formatUsd(value) {
  return Number(value).toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  });
}

function formatPaymentAmount(value, currency = "USD") {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "Not provided";
  return amount.toLocaleString(undefined, {
    style: "currency",
    currency,
    maximumFractionDigits: currency === "RWF" ? 0 : 2,
  });
}

const DEFAULT_WHATSAPP_GREETING = "Hello from SMART-KORAFX!";

function buildWhatsAppUrl(rawNumber, message) {
  const digits = String(rawNumber ?? "").replace(/\D/g, "");
  if (digits.length < 8) return null;
  const text = typeof message === "string" ? message.trim() : "";
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

function formatWhatsAppNumber(rawNumber) {
  const trimmed = typeof rawNumber === "string" ? rawNumber.trim() : "";
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 8) return trimmed;
  return `+${digits.replace(/(\d{3})(?=\d)/g, "$1 ")}`;
}

function initials(user) {
  const name = user.displayName || user.email || "U";
  return name
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

export default function AdminDashboard({ fbUser, profile, apiUrl }) {
  const [users, setUsers] = useState([]);
  const [userTotal, setUserTotal] = useState(0);
  const [userNextCursor, setUserNextCursor] = useState("");
  const [usersHasMore, setUsersHasMore] = useState(false);
  const [loadingMoreUsers, setLoadingMoreUsers] = useState(false);
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState("");
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [userError, setUserError] = useState("");
  const [health, setHealth] = useState({ status: "checking", latency: null, service: "" });
  const [healthLoading, setHealthLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [searchApplied, setSearchApplied] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searchPage, setSearchPage] = useState(1);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const [loadingSearchUsers, setLoadingSearchUsers] = useState(false);
  const [loadingMoreSearchUsers, setLoadingMoreSearchUsers] = useState(false);
  const [searchError, setSearchError] = useState("");
  const searchRequestId = useRef(0);
  const [filter, setFilter] = useState("All");
  const [busyUsers, setBusyUsers] = useState(() => new Set());
  const [actionError, setActionError] = useState("");
  const [roleConfirmation, setRoleConfirmation] = useState(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState(null);
  const [deletePhrase, setDeletePhrase] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [activeToolsTab, setActiveToolsTab] = useState("users");
  const [pendingReview, setPendingReview] = useState(null);
  const [pendingReviewLoading, setPendingReviewLoading] = useState(false);
  const [pendingReviewBusy, setPendingReviewBusy] = useState(false);
  const [pendingReviewError, setPendingReviewError] = useState("");
  const [pendingReviewReason, setPendingReviewReason] = useState("");
  const [proofZoom, setProofZoom] = useState(1);
  const pendingReviewRequestId = useRef(0);
  const emailSettingsStatusTimeout = useRef(null);
  const [emailAudience, setEmailAudience] = useState("single_user");
  const [emailTargetUid, setEmailTargetUid] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailMessage, setEmailMessage] = useState("");
  const [emailSending, setEmailSending] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [emailNotice, setEmailNotice] = useState("");
  const [unsubscribedCount, setUnsubscribedCount] = useState(null);
  const [unsubscribedCountLoading, setUnsubscribedCountLoading] = useState(false);
  const [unsubscribedCountError, setUnsubscribedCountError] = useState("");
  const [emailLogs, setEmailLogs] = useState([]);
  const [emailLogCampaignId, setEmailLogCampaignId] = useState("");
  const [emailLogsLoading, setEmailLogsLoading] = useState(false);
  const [emailLogsError, setEmailLogsError] = useState("");
  const [emailSettings, setEmailSettings] = useState(DEFAULT_EMAIL_SETTINGS);
  const [emailSettingsLoading, setEmailSettingsLoading] = useState(true);
  const [emailSettingsSaving, setEmailSettingsSaving] = useState(false);
  const [emailSettingsStatus, setEmailSettingsStatus] = useState("");
  const [emailSettingsError, setEmailSettingsError] = useState("");

  const loadUsers = async (force = false) => {
    setLoadingUsers(true);
    setUserError("");
    try {
      const data = await authenticatedJson(
        fbUser,
        `${apiUrl}/api/admin/users?limit=${ADMIN_USERS_PAGE_SIZE}`,
        {
          force: force === true,
          cacheTtlMs: 20_000,
        }
      );
      setUsers(Array.isArray(data.users) ? data.users : []);
      setUserTotal(Number(data.total) || 0);
      setUserNextCursor(data.nextCursor || "");
      setUsersHasMore(data.hasMore === true);
    } catch (error) {
      logFrontendError("Failed to fetch admin users", error);
      setUserError(getFriendlyErrorMessage(error, "User accounts could not be loaded. Please try again."));
    } finally {
      setLoadingUsers(false);
    }
  };

  const loadMoreUsers = async () => {
    if (loadingMoreUsers || !userNextCursor) return;
    setLoadingMoreUsers(true);
    setUserError("");
    try {
      const data = await authenticatedJson(
        fbUser,
        `${apiUrl}/api/admin/users?limit=${ADMIN_USERS_PAGE_SIZE}&cursor=${encodeURIComponent(userNextCursor)}`,
        { cacheTtlMs: 20_000 }
      );
      const nextUsers = Array.isArray(data.users) ? data.users : [];
      setUsers((current) => {
        const known = new Set(current.map((user) => user.uid));
        return [...current, ...nextUsers.filter((user) => !known.has(user.uid))];
      });
      setUserTotal(Number(data.total) || 0);
      setUserNextCursor(data.nextCursor || "");
      setUsersHasMore(data.hasMore === true);
    } catch (error) {
      logFrontendError("Failed to load more admin users", error);
      setUserError(getFriendlyErrorMessage(error, "More user accounts could not be loaded. Please try again."));
    } finally {
      setLoadingMoreUsers(false);
    }
  };

  const loadSearchUsers = async (query, page = 1, { append = false, force = false } = {}) => {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return;
    if (append && (loadingMoreSearchUsers || loadingSearchUsers)) return;

    const requestId = ++searchRequestId.current;
    if (append) {
      setLoadingMoreSearchUsers(true);
    } else {
      setLoadingSearchUsers(true);
      setLoadingMoreSearchUsers(false);
      setSearchResults([]);
      setSearchTotal(0);
      setSearchPage(1);
      setSearchHasMore(false);
    }
    setSearchError("");
    try {
      const params = new URLSearchParams({
        limit: String(ADMIN_USERS_PAGE_SIZE),
        search: normalizedQuery,
        page: String(page),
      });
      const data = await authenticatedJson(
        fbUser,
        `${apiUrl}/api/admin/users?${params.toString()}`,
        {
          force: force === true,
          cacheTtlMs: 20_000,
        }
      );
      if (requestId !== searchRequestId.current) return;
      const pageUsers = Array.isArray(data.users) ? data.users : [];
      setSearchResults((current) => {
        if (!append) return pageUsers;
        const known = new Set(current.map((user) => user.uid));
        return [...current, ...pageUsers.filter((user) => !known.has(user.uid))];
      });
      setSearchTotal(Number(data.total) || 0);
      setSearchHasMore(data.hasMore === true);
      setSearchPage(Number(data.page) || page);
    } catch (error) {
      if (requestId !== searchRequestId.current) return;
      logFrontendError(append ? "Failed to load more user search results" : "Failed to search admin users", error);
      setSearchError(getFriendlyErrorMessage(
        error,
        append
          ? "More search results could not be loaded. Please try again."
          : "User search failed. Please try again."
      ));
    } finally {
      if (requestId !== searchRequestId.current) return;
      if (append) setLoadingMoreSearchUsers(false);
      else setLoadingSearchUsers(false);
    }
  };

  const loadMoreSearchUsers = async () => {
    if (loadingMoreSearchUsers || loadingSearchUsers || !searchHasMore || !searchApplied) return;
    await loadSearchUsers(searchApplied, searchPage + 1, { append: true });
  };

  const loadOverview = async (force = false) => {
    setOverviewLoading(true);
    setOverviewError("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/admin/overview`, {
        force: force === true,
        cacheTtlMs: 20_000,
      });
      setOverview(data);
    } catch (error) {
      logFrontendError("Failed to fetch admin overview", error);
      setOverviewError(getFriendlyErrorMessage(error, "The platform overview could not be loaded. Please try again."));
    } finally {
      setOverviewLoading(false);
    }
  };

  const refreshAdminData = async () => {
    await Promise.all([
      loadUsers(true),
      loadOverview(true),
      searchApplied ? loadSearchUsers(searchApplied, 1, { force: true }) : Promise.resolve(),
    ]);
  };

  const openPendingReview = async (user) => {
    const requestId = ++pendingReviewRequestId.current;
    setPendingReview({ user, payment: null });
    setPendingReviewLoading(true);
    setPendingReviewError("");
    setPendingReviewReason("");
    setProofZoom(1);
    setActionError("");
    setActionNotice("");
    try {
      const data = await authenticatedJson(
        fbUser,
        `${apiUrl}/api/admin/users/${encodeURIComponent(user.uid)}/pending-payment`,
        { cache: false }
      );
      if (requestId === pendingReviewRequestId.current) {
        setPendingReview({ user: { ...user, ...data.user }, payment: data.payment });
      }
    } catch (error) {
      logFrontendError("Could not load pending user payment", error);
      if (requestId === pendingReviewRequestId.current) {
        setPendingReviewError(getFriendlyErrorMessage(
          error,
          "The pending payment details could not be loaded. Please try again."
        ));
      }
    } finally {
      if (requestId === pendingReviewRequestId.current) setPendingReviewLoading(false);
    }
  };

  const reviewPendingPayment = async (action) => {
    const payment = pendingReview?.payment;
    if (!payment || pendingReviewBusy) return;
    if (action === "reject" && !pendingReviewReason.trim()) {
      setPendingReviewError("Add a brief reason before rejecting this payment.");
      return;
    }
    setPendingReviewBusy(true);
    setPendingReviewError("");
    try {
      const result = await authenticatedJson(
        fbUser,
        `${apiUrl}/api/admin/payments/${encodeURIComponent(payment.id)}/review`,
        {
          method: "POST",
          body: JSON.stringify({
            action,
            rejectionReason: action === "reject" ? pendingReviewReason.trim() : "",
          }),
        }
      );
      setPendingReview(null);
      setPendingReviewReason("");
      setActionNotice(action === "approve"
        ? `Payment approved through ${formatDate(result.subscriptionExpiresAt)}.`
        : "Payment rejected. The user can submit a corrected proof.");
      await refreshAdminData();
    } catch (error) {
      logFrontendError("Could not review pending user payment", error);
      setPendingReviewError(getFriendlyErrorMessage(
        error,
        "The payment could not be reviewed. Please try again."
      ));
    } finally {
      setPendingReviewBusy(false);
    }
  };

  const closePendingReview = () => {
    if (pendingReviewBusy) return;
    pendingReviewRequestId.current += 1;
    setPendingReview(null);
    setPendingReviewLoading(false);
    setPendingReviewReason("");
    setPendingReviewError("");
  };

  const refreshHealth = async () => {
    setHealthLoading(true);
    const startedAt = performance.now();
    try {
      const response = await fetch(`${apiUrl}/api/health`, { cache: "no-store" });
      const latency = Math.round(performance.now() - startedAt);
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(`Health check failed (${response.status}).`);
      setHealth({ status: "online", latency, service: data.service || "Backend API" });
    } catch (error) {
      logFrontendError("Backend health check failed", error);
      setHealth({ status: "offline", latency: Math.round(performance.now() - startedAt), service: "" });
    } finally {
      setHealthLoading(false);
    }
  };

  const loadEmailLogs = async (campaignId = emailLogCampaignId, force = false) => {
    setEmailLogsLoading(true);
    setEmailLogsError("");
    try {
      const campaignQuery = campaignId ? `?campaignId=${encodeURIComponent(campaignId)}` : "";
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/admin/email-logs${campaignQuery}`, {
        force: force === true,
        cacheTtlMs: 15_000,
      });
      setEmailLogs(Array.isArray(data.emails) ? data.emails : []);
    } catch (error) {
      logFrontendError("Could not load email delivery history", error);
      setEmailLogsError(getFriendlyErrorMessage(error, "Email delivery history could not be loaded."));
    } finally {
      setEmailLogsLoading(false);
    }
  };

  const loadEmailSettings = async () => {
    setEmailSettingsLoading(true);
    setEmailSettingsError("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/admin/email-settings`);
      setEmailSettings({ ...DEFAULT_EMAIL_SETTINGS, ...data.settings });
    } catch (error) {
      logFrontendError("Could not load email automation settings", error);
      setEmailSettingsError(getFriendlyErrorMessage(
        error,
        "Email automation settings could not be loaded."
      ));
    } finally {
      setEmailSettingsLoading(false);
    }
  };

  const saveEmailSettings = async (key, value) => {
    if (emailSettingsSaving || emailSettingsLoading) return;
    clearTimeout(emailSettingsStatusTimeout.current);
    const previousSettings = emailSettings;
    const nextSettings = { ...previousSettings, [key]: value };
    setEmailSettings(nextSettings);
    setEmailSettingsSaving(true);
    setEmailSettingsStatus("Saving…");
    setEmailSettingsError("");
    try {
      const result = await authenticatedJson(fbUser, `${apiUrl}/api/admin/email-settings`, {
        method: "POST",
        body: JSON.stringify(nextSettings),
      });
      setEmailSettings({ ...DEFAULT_EMAIL_SETTINGS, ...result.settings });
      invalidateApiCache(`${apiUrl}/api/admin/email-settings`);
      setEmailSettingsStatus("Saved");
      emailSettingsStatusTimeout.current = setTimeout(() => setEmailSettingsStatus(""), 2000);
    } catch (error) {
      logFrontendError("Could not save email automation settings", error);
      setEmailSettings(previousSettings);
      setEmailSettingsStatus("");
      setEmailSettingsError(getFriendlyErrorMessage(
        error,
        "Email automation settings could not be saved."
      ));
    } finally {
      setEmailSettingsSaving(false);
    }
  };

  const loadUnsubscribedCount = async (force = false) => {
    setUnsubscribedCountLoading(true);
    setUnsubscribedCount(null);
    setUnsubscribedCountError("");
    try {
      const data = await authenticatedJson(
        fbUser,
        `${apiUrl}/api/admin/emails/no-subscription/count`,
        { force: force === true, cacheTtlMs: 15_000 }
      );
      setUnsubscribedCount(Number.isInteger(data.count) ? data.count : 0);
    } catch (error) {
      logFrontendError("Could not count unsubscribed email recipients", error);
      setUnsubscribedCountError(
        getFriendlyErrorMessage(error, "The unsubscribed recipient count could not be loaded.")
      );
    } finally {
      setUnsubscribedCountLoading(false);
    }
  };

  const sendManualEmail = async (event) => {
    event.preventDefault();
    if (
      emailSending ||
      (emailAudience === "single_user" && !emailTargetUid) ||
      (emailAudience === "no_subscription" && (!unsubscribedCount || unsubscribedCountLoading))
    ) return;
    setEmailSending(true);
    setEmailError("");
    setEmailNotice("");
    try {
      const result = await authenticatedJson(fbUser, `${apiUrl}/api/admin/emails/send`, {
        method: "POST",
        body: JSON.stringify({
          audience: emailAudience,
          ...(emailAudience === "single_user" ? { userId: emailTargetUid } : {}),
          ...(emailAudience === "no_subscription" ? { expectedRecipientCount: unsubscribedCount } : {}),
          subject: emailSubject.trim(),
          message: emailMessage.trim(),
        }),
      });
      if (emailAudience === "no_subscription") {
        const summary = `Bulk email finished: ${result.sent} sent, ${result.failed} failed.`;
        if (result.failed) setEmailError(summary);
        else setEmailNotice(summary);
        setEmailLogCampaignId(result.campaignId || "");
        await loadEmailLogs(result.campaignId || "", true);
        await loadUnsubscribedCount(true);
      } else {
        setEmailNotice(`Email sent to ${result.recipientEmail || users.find((user) => user.uid === emailTargetUid)?.email || "the selected user"}.`);
        setEmailLogCampaignId("");
        await loadEmailLogs("", true);
      }
      setEmailSubject("");
      setEmailMessage("");
    } catch (error) {
      logFrontendError("Could not send admin email", error);
      setEmailError(getFriendlyErrorMessage(error, "The email could not be sent. Please try again."));
      if (emailAudience === "no_subscription") await loadUnsubscribedCount();
    } finally {
      setEmailSending(false);
    }
  };

  useEffect(() => {
    loadUsers();
    loadOverview();
    refreshHealth();
    loadEmailSettings();
  }, [fbUser, apiUrl]);

  useEffect(() => () => clearTimeout(emailSettingsStatusTimeout.current), []);

  const normalizedSearch = search.trim();
  const searchActive = normalizedSearch.length > 0;
  const searchPending = searchActive && normalizedSearch !== searchApplied;

  useEffect(() => {
    if (!normalizedSearch) {
      searchRequestId.current += 1;
      setSearchApplied("");
      setSearchResults([]);
      setSearchTotal(0);
      setSearchPage(1);
      setSearchHasMore(false);
      setLoadingSearchUsers(false);
      setLoadingMoreSearchUsers(false);
      setSearchError("");
      return;
    }
    const timer = setTimeout(() => {
      setSearchApplied(normalizedSearch);
      setSearchPage(1);
      void loadSearchUsers(normalizedSearch, 1);
    }, 300);
    return () => clearTimeout(timer);
  }, [normalizedSearch, fbUser, apiUrl]);

  const tableUsers = searchActive ? searchResults : users;
  const tableTotal = searchActive ? searchTotal : userTotal;
  const tableHasMore = searchActive ? searchHasMore : usersHasMore;
  const tableError = searchActive ? searchError : userError;
  const tableLoading = searchActive ? (searchPending || loadingSearchUsers) : loadingUsers;
  const tableLoadingMore = searchActive ? loadingMoreSearchUsers : loadingMoreUsers;

  const hasLoadedExpiredUser = tableUsers.some((user) =>
    user.role === "user" && user.subscriptionStatus === "expired"
  );
  const loadingExpiredUsers = filter === "Expired" &&
    !tableLoading &&
    !hasLoadedExpiredUser &&
    tableHasMore &&
    !tableError;
  useEffect(() => {
    if (
      filter !== "Expired" ||
      hasLoadedExpiredUser ||
      tableLoading ||
      tableLoadingMore ||
      !tableHasMore ||
      tableError
    ) return;
    if (searchActive) {
      if (!searchApplied || searchPending) return;
      void loadMoreSearchUsers();
      return;
    }
    if (!userNextCursor) return;
    void loadMoreUsers();
  }, [
    filter,
    hasLoadedExpiredUser,
    tableLoading,
    tableLoadingMore,
    tableHasMore,
    tableError,
    searchActive,
    searchApplied,
    searchPending,
    userNextCursor,
  ]);

  const metrics = useMemo(() => {
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const approved = users.filter((user) =>
      user.role === "user" && user.subscriptionStatus === "active"
    ).length;
    const pending = users.filter((user) =>
      user.role === "user" && user.subscriptionStatus === "pending_approval"
    ).length;
    const scansToday = users.filter((user) => {
      const timestamp = asDate(user.lastScanAt)?.getTime();
      return timestamp && timestamp >= dayAgo && timestamp <= Date.now();
    }).length;
    const scanTotal = users.reduce((total, user) => total + (Number(user.scanCount) || 0), 0);
    const recent = [...users]
      .filter((user) => asDate(user.lastScanAt))
      .sort((a, b) => asDate(b.lastScanAt) - asDate(a.lastScanAt))
      .slice(0, 6);
    return { approved, pending, scansToday, scanTotal, recent };
  }, [users]);

  const filteredUsers = useMemo(() => {
    return tableUsers.filter((user) => {
      const matchesFilter =
        filter === "All" ||
        (filter === "Approved" && user.role === "user" && user.subscriptionStatus === "active") ||
        (filter === "Pending" && user.role === "user" && user.subscriptionStatus === "pending_approval") ||
        (filter === "Expired" && user.role === "user" && user.subscriptionStatus === "expired") ||
        (filter === "Admins" && user.role === "admin");
      return matchesFilter;
    });
  }, [tableUsers, filter]);

  const markBusy = (uid, busy) => {
    setBusyUsers((current) => {
      const updated = new Set(current);
      if (busy) updated.add(uid);
      else updated.delete(uid);
      return updated;
    });
  };

  const patchUserLists = (uid, updater) => {
    setUsers((current) =>
      current.map((item) => (item.uid === uid ? updater(item) : item))
    );
    setSearchResults((current) =>
      current.map((item) => (item.uid === uid ? updater(item) : item))
    );
  };

  const toggleAccess = async (user) => {
    const nextApproval = !user.isApproved;
    setActionError("");
    setActionNotice("");
    markBusy(user.uid, true);
    patchUserLists(user.uid, (item) => ({
      ...item,
      isApproved: nextApproval,
      subscriptionStatus: nextApproval
        ? "active"
        : item.pendingPaymentRequestId ? "pending_approval" : "unsubscribed",
    }));
    try {
      await authenticatedJson(fbUser, `${apiUrl}/api/admin/users/${user.uid}/access`, {
        method: "PATCH",
        body: JSON.stringify({ isApproved: nextApproval }),
      });
      await loadOverview(true);
    } catch (error) {
      patchUserLists(user.uid, () => user);
      logFrontendError("Could not update account access", error);
      setActionError(getFriendlyErrorMessage(error, "Account access could not be updated. Please try again."));
    } finally {
      markBusy(user.uid, false);
    }
  };

  const toggleManualAccess = async (user) => {
    const action = user.manualAccess === true ? "revoke" : "grant";
    setActionError("");
    setActionNotice("");
    markBusy(user.uid, true);
    try {
      await authenticatedJson(fbUser, `${apiUrl}/api/admin/users/${encodeURIComponent(user.uid)}/manual-access`, {
        method: "PATCH",
        body: JSON.stringify({ action }),
      });
      setActionNotice(action === "grant"
        ? `Free tester access granted to ${user.displayName || user.email || "the user"} until revoked.`
        : `Free tester access revoked for ${user.displayName || user.email || "the user"}.`);
      await refreshAdminData();
    } catch (error) {
      logFrontendError("Could not update free tester access", error);
      setActionError(getFriendlyErrorMessage(error, "Free tester access could not be updated. Please try again."));
    } finally {
      markBusy(user.uid, false);
    }
  };

  const changeRole = async () => {
    if (!roleConfirmation) return;
    const { user, role } = roleConfirmation;
    setRoleConfirmation(null);
    setActionError("");
    setActionNotice("");
    markBusy(user.uid, true);
    patchUserLists(user.uid, (item) => ({
      ...item,
      role,
      ...(role === "admin"
        ? { isApproved: true, subscriptionStatus: "active" }
        : {
          subscriptionStatus: asDate(item.subscriptionExpiresAt)?.getTime() > Date.now() &&
            item.isApproved === true
            ? "active"
            : item.pendingPaymentRequestId ? "pending_approval" : "unsubscribed",
        }),
    }));
    try {
      await authenticatedJson(fbUser, `${apiUrl}/api/admin/users/${user.uid}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      });
      await refreshAdminData();
    } catch (error) {
      patchUserLists(user.uid, () => user);
      logFrontendError("Could not change user role", error);
      setActionError(getFriendlyErrorMessage(error, "The user role could not be changed. Please try again."));
    } finally {
      markBusy(user.uid, false);
    }
  };

  const requestUserDeletion = (user) => {
    setDeleteConfirmation(user);
    setDeletePhrase("");
    setActionError("");
    setActionNotice("");
  };

  const deleteUser = async () => {
    if (!deleteConfirmation) return;
    const user = deleteConfirmation;
    const expectedPhrase = user.email || user.uid;
    if (deletePhrase.trim().toLowerCase() !== expectedPhrase.toLowerCase()) return;

    markBusy(user.uid, true);
    setActionError("");
    setActionNotice("");
    try {
      await authenticatedJson(fbUser, `${apiUrl}/api/admin/users/${encodeURIComponent(user.uid)}`, {
        method: "DELETE",
      });
      setUsers((current) => current.filter((item) => item.uid !== user.uid));
      setSearchResults((current) => current.filter((item) => item.uid !== user.uid));
      setSearchTotal((current) => Math.max(0, current - 1));
      setDeleteConfirmation(null);
      setDeletePhrase("");
      setActionNotice(`Deleted ${user.displayName || user.email || user.uid} and associated user data.`);
      await refreshAdminData();
    } catch (error) {
      logFrontendError("Could not delete user", error);
      setActionError(getFriendlyErrorMessage(error, "The user could not be deleted. Please try again."));
      await loadUsers(true);
    } finally {
      markBusy(user.uid, false);
    }
  };

  const isSelf = (user) => user.uid === profile.uid;
  const pendingPayment = pendingReview?.payment;
  const pendingUser = pendingReview?.user;
  const paymentCurrency = pendingPayment?.currency || "USD";
  const submittedAmount = paymentCurrency === "RWF"
    ? pendingPayment?.amountRwf ?? pendingPayment?.amountEntered
    : pendingPayment?.amountEntered ?? pendingPayment?.amountUsd;
  const emailRecipients = users.filter((user) =>
    typeof user.email === "string" && user.email.trim() && !user.deletionPending && !user.deleted
  );

  return (
    <section className="admin-dashboard">
      <div className="admin-heading">
        <div>
          <p className="eyebrow">OPERATIONS</p>
          <h1>System monitoring</h1>
          <p className="muted">Service health, platform activity, and account access.</p>
        </div>
        <button className="button button-secondary"
          onClick={() => Promise.all([refreshHealth(), loadOverview(true)])}
          disabled={healthLoading || overviewLoading}>
          {healthLoading ? <Loader2 className="icon spin" /> : <RefreshCw className="icon" />}
          Refresh status
        </button>
      </div>

      <div className={`health-panel health-${health.status}`}>
        <span className="health-indicator" />
        <div className="health-copy">
          <strong>
            {health.status === "online"
              ? "Platform services available"
              : health.status === "offline"
                ? "Platform services unavailable"
                : "Checking platform services"}
          </strong>
          <span>
            {health.status === "online"
              ? "All services are responding"
              : health.status === "offline"
                ? "Please try again in a moment"
                : "Service availability is being checked"}
          </span>
        </div>
        <div className="health-latency">
          <span>Response time</span>
          <strong>{health.latency === null ? "--" : `${health.latency} ms`}</strong>
        </div>
      </div>

      <section className="admin-metric-section" aria-labelledby="admin-revenue-heading">
        <div className="admin-metric-heading">
          <h2 id="admin-revenue-heading">Revenue &amp; orders</h2>
          <span>All-time approved payments · USD</span>
        </div>
        <div className="admin-revenue-grid">
          <MetricCard icon={<DollarSign />} label="Total revenue"
            value={overviewLoading || overviewError ? "—" : overview?.totalRevenueUsd ?? 0}
            formatter={formatUsd} />
          <MetricCard icon={<ShoppingCart />} label="Pending orders"
            value={overviewLoading || overviewError ? "—" : overview?.pendingOrders ?? 0} />
          <MetricCard icon={<Users />} label="Active subscribers"
            value={overviewLoading || overviewError ? "—" : overview?.activeSubscribers ?? 0} />
        </div>
        {overviewError && <div className="inline-error" role="alert">{overviewError}</div>}
      </section>

      <section className="admin-metric-section" aria-labelledby="admin-activity-heading">
        <div className="admin-metric-heading">
          <h2 id="admin-activity-heading">Platform activity</h2>
          <span>Current account and scan totals</span>
        </div>
        <div className="kpi-grid">
          <MetricCard icon={<Users />} label="Registered users" value={overview?.platform?.registeredUsers ?? users.length} />
          <MetricCard icon={<CheckCircle2 />} label="Active subscriptions" value={overview?.platform?.activeSubscriptions ?? metrics.approved} />
          <MetricCard icon={<Clock3 />} label="Pending approvals" value={overview?.platform?.pendingApprovals ?? metrics.pending} />
          <MetricCard icon={<Activity />} label="AI chart scans" value={overview?.platform?.aiChartScans ?? metrics.scanTotal} />
          <MetricCard icon={<Activity />} label="Active scans today" value={overview?.platform?.activeScansToday ?? metrics.scansToday} />
        </div>
      </section>

      <section className="panel activity-panel">
        <div className="section-heading">
          <div>
            <h2>Recent system activity</h2>
            <p className="muted">Most recently active users</p>
          </div>
        </div>
        {metrics.recent.length ? (
          <div className="activity-list">
            {metrics.recent.map((user) => (
              <div className="activity-item" key={user.uid}>
                <Avatar user={user} />
                <div className="activity-user">
                  <strong>{user.displayName || "Trader"}</strong>
                  <span>{formatDate(user.lastScanAt)}</span>
                </div>
                <span className="activity-scans tabular">{Number(user.scanCount) || 0} scans</span>
                <StatusBadge approved={user.subscriptionStatus === "active"} />
              </div>
            ))}
          </div>
        ) : (
          <p className="empty-state">No scan activity recorded yet.</p>
        )}
      </section>

      <section className="admin-tools">
        <div className="admin-tools-heading">
          <div>
            <p className="eyebrow">MANAGE PLATFORM</p>
            <h2>Admin tools</h2>
          </div>
        </div>
        <div className="admin-tools-tabs" role="tablist" aria-label="Admin tools">
          <button type="button" role="tab" aria-selected={activeToolsTab === "users"}
            aria-controls="admin-tool-users" className={`admin-tools-tab ${activeToolsTab === "users" ? "selected" : ""}`}
            onClick={() => setActiveToolsTab("users")}>User control</button>
          <button type="button" role="tab" aria-selected={activeToolsTab === "payments"}
            aria-controls="admin-tool-payments" className={`admin-tools-tab ${activeToolsTab === "payments" ? "selected" : ""}`}
            onClick={() => setActiveToolsTab("payments")}>Binance payment recipients</button>
          <button type="button" role="tab" aria-selected={activeToolsTab === "plans"}
            aria-controls="admin-tool-plans" className={`admin-tools-tab ${activeToolsTab === "plans" ? "selected" : ""}`}
            onClick={() => setActiveToolsTab("plans")}>Subscription settings</button>
          <button type="button" role="tab" aria-selected={activeToolsTab === "metrics"}
            aria-controls="admin-tool-metrics" className={`admin-tools-tab ${activeToolsTab === "metrics" ? "selected" : ""}`}
            onClick={() => setActiveToolsTab("metrics")}>Performance metrics</button>
          <button type="button" role="tab" aria-selected={activeToolsTab === "emails"}
            aria-controls="admin-tool-emails" className={`admin-tools-tab ${activeToolsTab === "emails" ? "selected" : ""}`}
            onClick={() => {
              setActiveToolsTab("emails");
              loadEmailLogs();
            }}>Email management</button>
        </div>

        {activeToolsTab === "payments" && (
          <div id="admin-tool-payments" role="tabpanel">
            <AdminPayments fbUser={fbUser} apiUrl={apiUrl} onPaymentsUpdated={refreshAdminData} />
          </div>
        )}
        {activeToolsTab === "plans" && (
          <div id="admin-tool-plans" role="tabpanel">
            <AdminSubscriptionSettings fbUser={fbUser} apiUrl={apiUrl} />
          </div>
        )}
        {activeToolsTab === "metrics" && (
          <div id="admin-tool-metrics" role="tabpanel">
            <AdminPerformanceMetrics fbUser={fbUser} apiUrl={apiUrl} />
          </div>
        )}
        {activeToolsTab === "emails" && (
          <section id="admin-tool-emails" role="tabpanel" className="panel admin-email-panel">
            <div className="section-heading">
              <div>
                <h2>Email management</h2>
                <p className="muted">Send a message to one account or all users without an active subscription.</p>
              </div>
            </div>
            <section className="email-automation-card" aria-labelledby="email-automation-title">
              <div className="email-automation-heading">
                <div>
                  <h3 id="email-automation-title">Email Automation Controls</h3>
                  <p className="muted">Choose which automatic emails are enabled.</p>
                </div>
                {emailSettingsStatus && (
                  <span className="email-automation-status" role="status">{emailSettingsStatus}</span>
                )}
              </div>
              {emailSettingsError && <div className="inline-error" role="alert">{emailSettingsError}</div>}
              <div className="email-automation-options">
                {EMAIL_AUTOMATION_OPTIONS.map(({ key, label, detail }) => (
                  <label className="email-automation-option" key={key}>
                    <span>
                      <strong>{label}</strong>
                      <small>{detail}</small>
                    </span>
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label={label}
                      checked={emailSettings[key]}
                      disabled={emailSettingsLoading || emailSettingsSaving}
                      onChange={(event) => saveEmailSettings(key, event.target.checked)}
                    />
                  </label>
                ))}
              </div>
            </section>
            <div className="admin-email-layout">
              <form className="admin-email-form" onSubmit={sendManualEmail}>
                {emailError && <div className="inline-error" role="alert">{emailError}</div>}
                {emailNotice && <div className="inline-success" role="status">{emailNotice}</div>}
                <label className="notes-field">
                  Audience
                  <select value={emailAudience} onChange={(event) => {
                    const audience = event.target.value;
                    setEmailAudience(audience);
                    if (audience === "no_subscription") void loadUnsubscribedCount();
                  }}>
                    <option value="single_user">Single user</option>
                    <option value="no_subscription">All users without subscription</option>
                  </select>
                </label>
                {emailAudience === "single_user" ? (
                  <>
                    <label className="notes-field">
                      Recipient
                      <select required value={emailTargetUid} onChange={(event) => setEmailTargetUid(event.target.value)}>
                        <option value="">Select a registered account</option>
                        {emailRecipients.map((user) => (
                          <option key={user.uid} value={user.uid}>
                            {user.displayName || user.email} · {user.email}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!emailRecipients.length && (
                      <p className="empty-state">No registered accounts with email addresses are available.</p>
                    )}
                  </>
                ) : (
                  unsubscribedCountError
                    ? <div className="inline-error" role="alert">{unsubscribedCountError}</div>
                    : <div className="inline-success" role="status">
                      {unsubscribedCountLoading
                        ? "Counting eligible users…"
                        : `${unsubscribedCount ?? 0} users without an active subscription and with a valid email address will receive this email.`}
                    </div>
                )}
                <label className="notes-field">
                  Subject
                  <input required maxLength={160} value={emailSubject}
                    onChange={(event) => setEmailSubject(event.target.value)} />
                </label>
                <label className="notes-field">
                  Message
                  <textarea required maxLength={10000} rows={8} value={emailMessage}
                    onChange={(event) => setEmailMessage(event.target.value)} />
                </label>
                <button className="button button-primary" type="submit"
                  disabled={
                    emailSending ||
                    !emailSubject.trim() ||
                    !emailMessage.trim() ||
                    (emailAudience === "single_user" && (!emailRecipients.length || !emailTargetUid)) ||
                    (emailAudience === "no_subscription" && (
                      unsubscribedCountLoading ||
                      unsubscribedCountError ||
                      unsubscribedCount === null ||
                      unsubscribedCount === 0
                    ))
                  }>
                  {emailSending
                    ? <><Loader2 className="icon spin" /> Sending email…</>
                    : emailAudience === "no_subscription"
                      ? `Send to ${unsubscribedCount ?? 0} unsubscribed users`
                      : "Send email"}
                </button>
              </form>

              <section className="admin-email-history" aria-labelledby="admin-email-history-title">
                <div className="section-heading">
                  <div>
                    <h3 id="admin-email-history-title">Recent delivery activity</h3>
                    <p className="muted">
                      {emailLogCampaignId ? "All delivery results for the latest bulk email." : "Latest 100 send attempts."}
                    </p>
                  </div>
                  <button type="button" className="icon-button" aria-label="Refresh email history"
                    onClick={() => loadEmailLogs(undefined, true)} disabled={emailLogsLoading}>
                    {emailLogsLoading ? <Loader2 className="icon spin" /> : <RefreshCw className="icon" />}
                  </button>
                </div>
                {emailLogsError && <div className="inline-error" role="alert">{emailLogsError}</div>}
                {emailLogsLoading && !emailLogs.length ? (
                  <div className="loading-state"><Loader2 className="icon spin" /> Loading email history…</div>
                ) : emailLogs.length ? (
                  <div className="admin-email-log-list">
                    {emailLogs.map((entry) => (
                      <article className="admin-email-log" key={entry.id}>
                        <div className="admin-email-log-heading">
                          <strong>{entry.subject || "Email notification"}</strong>
                          <span className={`admin-email-status ${entry.status}`}>{entry.status}</span>
                        </div>
                        <span>{entry.recipientEmail} · {formatDate(entry.sentAt || entry.attemptedAt)}</span>
                        <small>{entry.workflow.replace(/_/g, " ")}</small>
                        {entry.error && <small className="admin-email-log-error">{entry.error}</small>}
                      </article>
                    ))}
                  </div>
                ) : !emailLogsError ? (
                  <p className="empty-state">No email activity recorded yet.</p>
                ) : null}
              </section>
            </div>
          </section>
        )}

      {activeToolsTab === "users" && (<section id="admin-tool-users" role="tabpanel" className="panel users-panel">
        <div className="section-heading users-heading">
          <div>
            <h2>User control</h2>
            <p className="muted">Manage account access and administrator roles.</p>
          </div>
          <label className="search-field">
            <Search className="icon" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name, email, or WhatsApp"
              aria-label="Search users by name, email, or WhatsApp"
            />
          </label>
        </div>

        <div className="filter-tabs" role="tablist" aria-label="Filter users">
          {filters.map((item) => (
            <button
              key={item}
              role="tab"
              aria-selected={filter === item}
              className={`filter-tab ${filter === item ? "selected" : ""}`}
              onClick={() => setFilter(item)}
            >
              {item}
            </button>
          ))}
        </div>

        {tableError && <div className="inline-error">{tableError}</div>}
        {actionError && <div className="inline-error">{actionError}</div>}
        {actionNotice && <div className="inline-success" role="status">{actionNotice}</div>}
        {tableLoading ? (
          <div className="loading-state">
            <Loader2 className="icon spin" /> {searchActive ? "Searching users…" : "Loading users…"}
          </div>
        ) : (
          <>
            <div className="user-table-wrap">
              <table className="user-table">
                <thead>
                  <tr>
                    <th>User</th><th>WhatsApp</th><th>Role</th><th>Scans</th><th>Last scan</th>
                    <th>Created</th><th>Subscription</th><th className="align-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map((user) => (
                    <UserRow
                      key={user.uid}
                      user={user}
                      self={isSelf(user)}
                      busy={busyUsers.has(user.uid)}
                      onToggleAccess={toggleAccess}
                      onChangeRole={(target) =>
                        setRoleConfirmation({ user, role: target })
                      }
                      onDeleteUser={requestUserDeletion}
                      onReviewPayment={openPendingReview}
                      onToggleManualAccess={toggleManualAccess}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            <div className="user-cards">
              {filteredUsers.map((user) => (
                <UserCard
                  key={user.uid}
                  user={user}
                  self={isSelf(user)}
                  busy={busyUsers.has(user.uid)}
                  onToggleAccess={toggleAccess}
                  onChangeRole={(target) => setRoleConfirmation({ user, role: target })}
                  onDeleteUser={requestUserDeletion}
                  onReviewPayment={openPendingReview}
                  onToggleManualAccess={toggleManualAccess}
                />
              ))}
            </div>
            {!filteredUsers.length && filter === "Expired" && (tableLoadingMore || loadingExpiredUsers) ? (
              <div className="loading-state"><Loader2 className="icon spin" /> Loading expired users...</div>
            ) : !filteredUsers.length && !tableError && (
              <p className="empty-state">
                {searchActive
                  ? `No users found for "${searchApplied || normalizedSearch}".`
                  : "No users match this search."}
              </p>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "10px", marginTop: "12px" }}>
              <span className="muted">
                Showing {tableUsers.length} of {tableTotal} {searchActive ? "matching users" : "users"}
              </span>
              {tableHasMore && (
                <button
                  type="button"
                  className="button button-secondary button-small"
                  onClick={searchActive ? loadMoreSearchUsers : loadMoreUsers}
                  disabled={tableLoadingMore}
                >
                  {tableLoadingMore ? <Loader2 className="icon spin" /> : null}
                  {tableLoadingMore ? "Loading…" : searchActive ? "Load more matches" : "Load more users"}
                </button>
              )}
            </div>
          </>
        )}
      </section>)}
      </section>

      {roleConfirmation && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setRoleConfirmation(null);
        }}>
          <div className="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="role-title">
            <button className="icon-button modal-close" onClick={() => setRoleConfirmation(null)} aria-label="Close">
              <X className="icon" />
            </button>
            <div className="modal-symbol"><Shield /></div>
            <h2 id="role-title">{roleConfirmation.role === "admin" ? "Promote to admin?" : "Demote to user?"}</h2>
            <p>
              Change <strong>{roleConfirmation.user.displayName || roleConfirmation.user.email}</strong>
              {" "}to the {roleConfirmation.role === "admin" ? "administrator" : "standard user"} role?
            </p>
            <div className="modal-actions">
              <button className="button button-secondary" onClick={() => setRoleConfirmation(null)}>Cancel</button>
              <button className="button button-primary" onClick={changeRole}>Confirm change</button>
            </div>
          </div>
        </div>
      )}
      {deleteConfirmation && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busyUsers.has(deleteConfirmation.uid)) {
            setDeleteConfirmation(null);
            setDeletePhrase("");
          }
        }}>
          <div className="confirm-modal delete-user-modal" role="dialog" aria-modal="true" aria-labelledby="delete-user-title">
            <button
              className="icon-button modal-close"
              onClick={() => {
                if (!busyUsers.has(deleteConfirmation.uid)) {
                  setDeleteConfirmation(null);
                  setDeletePhrase("");
                }
              }}
              aria-label="Close"
              disabled={busyUsers.has(deleteConfirmation.uid)}
            >
              <X className="icon" />
            </button>
            <div className="modal-symbol delete-modal-symbol"><Trash2 /></div>
            <h2 id="delete-user-title">
              {deleteConfirmation.deletionPending ? "Retry user deletion?" : "Permanently delete this user?"}
            </h2>
            <p>
              This removes <strong>{deleteConfirmation.displayName || deleteConfirmation.email || deleteConfirmation.uid}</strong>,
              their Firebase sign-in, profile, scans, subscription history, payment requests, and private payment receipts.
              This cannot be undone. An incomplete deletion keeps the account locked until cleanup succeeds.
            </p>
            <label className="delete-confirm-field">
              Type <strong>{deleteConfirmation.email || deleteConfirmation.uid}</strong> to confirm
              <input
                autoComplete="off"
                value={deletePhrase}
                onChange={(event) => setDeletePhrase(event.target.value)}
                disabled={busyUsers.has(deleteConfirmation.uid)}
              />
            </label>
            <div className="modal-actions">
              <button
                className="button button-secondary"
                onClick={() => {
                  setDeleteConfirmation(null);
                  setDeletePhrase("");
                }}
                disabled={busyUsers.has(deleteConfirmation.uid)}
              >
                Cancel
              </button>
              <button
                className="button button-danger"
                onClick={deleteUser}
                disabled={
                  busyUsers.has(deleteConfirmation.uid) ||
                  deletePhrase.trim().toLowerCase() !== (deleteConfirmation.email || deleteConfirmation.uid).toLowerCase()
                }
              >
                {busyUsers.has(deleteConfirmation.uid)
                  ? <><Loader2 className="icon spin" /> Deleting…</>
                  : <><Trash2 className="icon" /> {deleteConfirmation.deletionPending ? "Retry delete" : "Delete permanently"}</>}
              </button>
            </div>
          </div>
        </div>
      )}
      {pendingReview && (
        <div className="modal-backdrop pending-review-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) closePendingReview();
        }}>
          <section className="pending-review-modal" role="dialog" aria-modal="true"
            aria-labelledby="pending-review-title">
            <header className="pending-review-heading">
              <div>
                <p className="eyebrow">PAYMENT REVIEW</p>
                <h2 id="pending-review-title">Pending approval</h2>
              </div>
              <button type="button" className="icon-button" onClick={closePendingReview}
                disabled={pendingReviewBusy} aria-label="Close payment review">
                <X className="icon" />
              </button>
            </header>

            <div className="pending-review-body">
              <div className="pending-review-user">
                <Avatar user={pendingUser || {}} />
                <div>
                  <strong>{pendingUser?.displayName || "Trader"}</strong>
                  <span>{pendingUser?.email || "Email unavailable"}</span>
                </div>
              </div>

              {pendingReviewLoading ? (
                <div className="loading-state"><Loader2 className="icon spin" /> Loading payment details…</div>
              ) : pendingPayment ? (
                <>
                  <dl className="pending-review-details">
                    <div><dt>Plan</dt><dd>{pendingPayment.planName || "Subscription plan"}</dd></div>
                    <div><dt>Duration</dt><dd>{pendingPayment.planDurationDays ? `${pendingPayment.planDurationDays} days` : "Not provided"}</dd></div>
                    <div><dt>Plan price</dt><dd className="tabular">{formatPaymentAmount(pendingPayment.planAmountUsd ?? pendingPayment.amountUsd, "USD")}</dd></div>
                    <div><dt>Amount submitted</dt><dd className="tabular">{formatPaymentAmount(submittedAmount, paymentCurrency)}</dd></div>
                    <div><dt>Payment method</dt><dd>{pendingPayment.paymentMethod || pendingPayment.paymentMethodLabel || "Not provided"}</dd></div>
                    <div><dt>Submitted</dt><dd>{formatDate(pendingPayment.createdAt)}</dd></div>
                    <div><dt>Reference</dt><dd>{pendingPayment.referenceOrTxId || pendingPayment.txIdOrReference || "Not provided"}</dd></div>
                  </dl>

                  <div className="pending-proof-section">
                    <div className="pending-proof-heading">
                      <strong>Payment receipt</strong>
                      {pendingPayment.proofImageDataUrl && (
                        <div className="pending-proof-zoom">
                          <button type="button" className="icon-button" aria-label="Zoom out"
                            disabled={proofZoom <= 1} onClick={() => setProofZoom((zoom) => Math.max(1, zoom - 0.5))}>
                            <ZoomOut className="icon" />
                          </button>
                          <span>{Math.round(proofZoom * 100)}%</span>
                          <button type="button" className="icon-button" aria-label="Zoom in"
                            disabled={proofZoom >= 2.5} onClick={() => setProofZoom((zoom) => Math.min(2.5, zoom + 0.5))}>
                            <ZoomIn className="icon" />
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="pending-proof-viewport">
                      {pendingPayment.proofImageDataUrl ? (
                        <img
                          src={pendingPayment.proofImageDataUrl}
                          alt={`Payment receipt from ${pendingUser?.displayName || pendingUser?.email || "user"}`}
                          style={{ width: `${proofZoom * 100}%` }}
                        />
                      ) : (
                        <p className="empty-state">No receipt image is attached to this payment request.</p>
                      )}
                    </div>
                  </div>

                  <label className="notes-field pending-review-reason">Rejection reason
                    <textarea maxLength={500} value={pendingReviewReason}
                      onChange={(event) => setPendingReviewReason(event.target.value)}
                      placeholder="Required to reject this payment" />
                  </label>
                </>
              ) : pendingReviewError ? null : (
                <p className="empty-state">No pending payment request was found for this user.</p>
              )}
              {pendingReviewError && <div className="inline-error" role="alert">{pendingReviewError}</div>}
            </div>

            <footer className="pending-review-actions">
              <button type="button" className="button button-secondary" onClick={closePendingReview}
                disabled={pendingReviewBusy}>Close</button>
              <button type="button" className="button button-danger"
                onClick={() => reviewPendingPayment("reject")}
                disabled={!pendingPayment || pendingReviewLoading || pendingReviewBusy || !pendingReviewReason.trim()}>
                {pendingReviewBusy ? <Loader2 className="icon spin" /> : <XCircle className="icon" />}
                Reject
              </button>
              <button type="button" className="button button-primary"
                onClick={() => reviewPendingPayment("approve")}
                disabled={!pendingPayment || pendingReviewLoading || pendingReviewBusy}>
                {pendingReviewBusy ? <Loader2 className="icon spin" /> : <CheckCircle2 className="icon" />}
                Approve
              </button>
            </footer>
          </section>
        </div>
      )}
    </section>
  );
}

function MetricCard({ icon, label, value, formatter }) {
  const displayValue = typeof value === "number"
    ? formatter ? formatter(value) : value.toLocaleString()
    : value;
  return (
    <article className="metric-card">
      <span className="metric-icon">{icon}</span>
      <span className="metric-label">{label}</span>
      <strong className="metric-value tabular">{displayValue}</strong>
    </article>
  );
}

function Avatar({ user }) {
  return <span className="user-avatar" aria-hidden="true">{initials(user)}</span>;
}

function StatusBadge({ approved }) {
  return (
    <span className={`status-badge ${approved ? "approved" : "pending"}`}>
      {approved ? "Active" : "Locked"}
    </span>
  );
}

function UserIdentity({ user }) {
  return (
    <div className="user-identity">
      <Avatar user={user} />
      <span><strong>{user.displayName || "Trader"}</strong><small>{user.email || "No email"}</small></span>
    </div>
  );
}

function WhatsAppContact({ user }) {
  const rawNumber = typeof user.whatsappNumber === "string" ? user.whatsappNumber.trim() : "";
  const whatsappUrl = buildWhatsAppUrl(rawNumber, DEFAULT_WHATSAPP_GREETING);
  if (!whatsappUrl) {
    return <span className="user-whatsapp-missing">Not provided</span>;
  }
  const displayNumber = formatWhatsAppNumber(rawNumber);
  const displayName = user.displayName || user.email || "user";
  return (
    <a
      className="user-whatsapp-link"
      href={whatsappUrl}
      target="_blank"
      rel="noopener noreferrer"
      title={`Open a WhatsApp chat with ${displayName}`}
      aria-label={`Chat with ${displayName} on WhatsApp at ${displayNumber}`}
    >
      <MessageCircle aria-hidden="true" />
      <span>{displayNumber}</span>
    </a>
  );
}

function UserActions({
  user,
  self,
  busy,
  onToggleAccess,
  onToggleManualAccess,
  onChangeRole,
  onDeleteUser,
}) {
  if (self) return <span className="self-label">You</span>;
  const deletionPending = Boolean(user.deletionPending);
  const manualAccess = user.manualAccess === true;
  const expiry = asDate(user.subscriptionExpiresAt);
  const canRestore = !manualAccess && expiry && expiry.getTime() > Date.now();
  const canRevoke = !manualAccess && user.isApproved &&
    user.subscriptionStatus === "active" && user.role === "user";
  const canChangeAccess = canRevoke || (!user.isApproved && canRestore);
  const canGrantManualAccess = user.role === "user" &&
    !manualAccess &&
    !deletionPending &&
    !user.pendingPaymentRequestId &&
    user.billingStatus !== "pending_verification" &&
    !canChangeAccess &&
    user.subscriptionStatus !== "pending_approval";
  const accessLabel = user.role === "admin"
    ? "Admin access"
    : canRevoke
      ? "Revoke access"
      : canChangeAccess
        ? "Restore access"
        : "Payment required";
  return (
    <div className="user-actions">
      {!manualAccess && !canGrantManualAccess && (
        <button
          className={`button button-small ${canRevoke ? "button-danger" : canChangeAccess ? "button-success" : "button-secondary"}`}
          disabled={busy || deletionPending || !canChangeAccess || user.role === "admin"}
          onClick={() => onToggleAccess(user)}
          title={!canChangeAccess && user.role !== "admin" ? "An active paid subscription is required" : undefined}
        >
          {busy ? <Loader2 className="icon spin" /> : null}
          {accessLabel}
        </button>
      )}
      {(manualAccess || canGrantManualAccess) && (
        <button
          className={`button button-small ${manualAccess ? "button-danger" : "button-success"}`}
          disabled={busy || deletionPending}
          onClick={() => onToggleManualAccess(user)}
          title={manualAccess ? "Revoke free tester access" : "Grant free access until manually revoked"}
        >
          {busy ? <Loader2 className="icon spin" /> : null}
          {manualAccess ? "Revoke free access" : "Grant free access"}
        </button>
      )}
      <button className="button button-small button-secondary" disabled={busy || deletionPending}
        onClick={() => onChangeRole(user.role === "admin" ? "user" : "admin")}>
        {user.role === "admin" ? "Demote" : "Promote"}
      </button>
      <button
        className="button button-small button-danger user-delete-button"
        disabled={busy}
        onClick={() => onDeleteUser(user)}
        aria-label={`Delete ${user.displayName || user.email || "user"}`}
        title={deletionPending ? "Retry incomplete user deletion" : "Delete user and all associated data"}
      >
        {busy ? <Loader2 className="icon spin" /> : <Trash2 className="icon" />} Delete
      </button>
    </div>
  );
}

function SubscriptionDetail({ user, onReviewPayment }) {
  const expiry = asDate(user.subscriptionExpiresAt);
  if (user.deletionPending) {
    return <span className="subscription-detail expired"><strong>Deletion pending</strong></span>;
  }
  if (user.role === "admin") {
    return <span className="subscription-detail active"><strong>Admin access</strong></span>;
  }
  if (user.manualAccess === true) {
    return (
      <span className="subscription-detail active manual-access-detail">
        <strong>Free tester access</strong>
        <small>Until revoked</small>
      </span>
    );
  }
  if (user.subscriptionStatus === "active") {
    return (
      <span className="subscription-detail active">
        <strong>{user.activePlanName || "Active plan"} · {user.remainingDays}d left</strong>
        <small>Expires {formatDate(user.subscriptionExpiresAt)}</small>
      </span>
    );
  }
  if (user.subscriptionStatus === "expired") {
    return (
      <span className="subscription-detail expired">
        <strong>Expired</strong>
        <small>Ended {formatDate(user.subscriptionExpiresAt)}</small>
      </span>
    );
  }
  if (user.subscriptionStatus === "pending_approval") {
    return (
      <button type="button" className="subscription-detail pending pending-review-trigger"
        onClick={() => onReviewPayment(user)} aria-label={`Review pending payment from ${user.displayName || user.email || "user"}`}>
        <strong>Pending approval</strong>
        <small>Open receipt and review</small>
      </button>
    );
  }
  return (
    <span className="subscription-detail locked">
      <strong>Locked{expiry && expiry.getTime() > Date.now() ? ` · ${user.remainingDays}d remain` : ""}</strong>
      {expiry && <small>Expiry {formatDate(user.subscriptionExpiresAt)}</small>}
    </span>
  );
}

function UserRow({
  user,
  self,
  busy,
  onToggleAccess,
  onToggleManualAccess,
  onChangeRole,
  onDeleteUser,
  onReviewPayment,
}) {
  return (
    <tr>
      <td><UserIdentity user={user} /></td>
      <td className="user-whatsapp-cell"><WhatsAppContact user={user} /></td>
      <td><span className={`role-badge ${user.role === "admin" ? "admin" : ""}`}>{user.role === "admin" ? "ADMIN" : "USER"}</span></td>
      <td className="tabular">{Number(user.scanCount) || 0}</td>
      <td>{formatDate(user.lastScanAt)}</td>
      <td>{formatDate(user.createdAt)}</td>
      <td><SubscriptionDetail user={user} onReviewPayment={onReviewPayment} /></td>
      <td className="align-right">
        <UserActions {...{ user, self, busy, onToggleAccess, onToggleManualAccess, onChangeRole, onDeleteUser }} />
      </td>
    </tr>
  );
}

function UserCard({
  user,
  self,
  busy,
  onToggleAccess,
  onToggleManualAccess,
  onChangeRole,
  onDeleteUser,
  onReviewPayment,
}) {
  return (
    <article className="user-card">
      <div className="user-card-top">
        <UserIdentity user={user} />
        <span className={`role-badge ${user.role === "admin" ? "admin" : ""}`}>{user.role === "admin" ? "ADMIN" : "USER"}</span>
      </div>
      <div className="user-card-data">
        <span>Scans <strong className="tabular">{Number(user.scanCount) || 0}</strong></span>
        <span>Subscription <SubscriptionDetail user={user} onReviewPayment={onReviewPayment} /></span>
        <span>Last scan <strong>{formatDate(user.lastScanAt)}</strong></span>
        <span>Created <strong>{formatDate(user.createdAt)}</strong></span>
        <span className="user-card-whatsapp">WhatsApp <WhatsAppContact user={user} /></span>
      </div>
      <UserActions {...{ user, self, busy, onToggleAccess, onToggleManualAccess, onChangeRole, onDeleteUser }} />
    </article>
  );
}
