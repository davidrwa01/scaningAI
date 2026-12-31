import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  CreditCard,
  DollarSign,
  Gauge,
  Globe,
  LayoutDashboard,
  ListChecks,
  Loader2,
  LogOut,
  Mail,
  Menu,
  MessageCircle,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  RefreshCw,
  ScanLine,
  Search,
  Settings,
  Shield,
  ShoppingCart,
  SlidersHorizontal,
  Sun,
  Trash2,
  UserCheck,
  Users,
  UserX,
  Wallet,
  X,
  XCircle,
  Zap,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import AdminPayments, { PaymentRecipientSettings } from "./AdminPayments.jsx";
import AdminPerformanceMetrics from "./AdminPerformanceMetrics.jsx";
import AdminSiteSettings from "./AdminSiteSettings.jsx";
import AdminSubscriptionSettings from "./AdminSubscriptionSettings.jsx";
import AdminSupportInbox from "./AdminSupportInbox.jsx";
import SupportPushBridge from "./SupportPushBridge.jsx";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";
import { authenticatedJson, invalidateApiCache } from "./apiClient.js";
import "./admin.css";

const ADMIN_NAV_GROUPS = [
  {
    label: "Overview",
    items: [
      { id: "overview", view: "overview", label: "Dashboard", icon: LayoutDashboard },
      { id: "activity", view: "activity", label: "Daily Activity", icon: Activity },
      { id: "analytics", view: "analytics", label: "Performance Analytics", icon: BarChart3 },
    ],
  },
  {
    label: "Customer Management",
    items: [
      { id: "all-users", view: "users", filter: "All", label: "All Users", icon: Users },
      { id: "active-subscribers", view: "users", filter: "Approved", label: "Active Subscribers", icon: UserCheck },
      { id: "pending-users", view: "users", filter: "Pending", label: "Pending Users", icon: Clock3 },
      { id: "expired-users", view: "users", filter: "Expired", label: "Expired Subscriptions", icon: UserX },
    ],
  },
  {
    label: "Financial Operations",
    items: [
      { id: "revenue", view: "revenue", label: "Revenue & Transactions", icon: DollarSign },
      { id: "approvals", view: "approvals", label: "Payment Approvals", icon: ReceiptText },
      { id: "plans", view: "plans", label: "Subscription Plans", icon: CreditCard },
      { id: "recipients", view: "recipients", label: "Payment Recipients", icon: Wallet },
    ],
  },
  {
    label: "AI Operations",
    items: [
      { id: "scanner-analytics", view: "scanner-analytics", label: "AI Scanner Analytics", icon: Gauge },
      { id: "scan-activity", view: "scan-activity", label: "Scan Activity", icon: ScanLine },
      { id: "monitoring", view: "monitoring", label: "System Monitoring", icon: Monitor },
    ],
  },
  {
    label: "Communication",
    items: [
      { id: "messages", view: "messages", label: "Messages", icon: MessageCircle },
      { id: "emails", view: "emails", label: "Email Management", icon: Mail },
      { id: "notifications", view: "notifications", label: "Notifications", icon: Bell },
    ],
  },
  {
    label: "Administration",
    items: [
      { id: "site-settings", view: "site-settings", label: "Site Settings", icon: Globe },
      { id: "tools", view: "tools", label: "Admin Tools", icon: SlidersHorizontal },
      { id: "settings", view: "settings", label: "Platform Settings", icon: Settings },
    ],
  },
];

const ADMIN_VIEW_META = {
  overview: {
    group: "Overview",
    title: "Command overview",
    description: "Live platform performance, operational workload, and service health.",
  },
  activity: {
    group: "Overview",
    title: "Daily Activity",
    description: "Scan momentum and account activity derived from live account records.",
  },
  analytics: {
    group: "Overview",
    title: "Performance Analytics",
    description: "Published performance metrics and scanner adoption across the platform.",
  },
  revenue: {
    group: "Financial Operations",
    title: "Revenue & Transactions",
    description: "All-time approved revenue and the complete payment request ledger.",
  },
  approvals: {
    group: "Financial Operations",
    title: "Payment Approvals",
    description: "Review submitted receipts before access is granted or extended.",
  },
  plans: {
    group: "Financial Operations",
    title: "Subscription Plans",
    description: "Control plan pricing, access periods, and checkout availability.",
  },
  recipients: {
    group: "Financial Operations",
    title: "Payment Recipients",
    description: "Manage Binance Pay and wallet destinations used at checkout.",
  },
  "scanner-analytics": {
    group: "AI Operations",
    title: "AI Scanner Analytics",
    description: "Usage depth, adoption, and top scanner accounts from loaded records.",
  },
  "scan-activity": {
    group: "AI Operations",
    title: "Scan Activity",
    description: "The most recent scan recorded for each loaded account.",
  },
  monitoring: {
    group: "AI Operations",
    title: "System Monitoring",
    description: "Service availability, response time, and live operational signals.",
  },
  emails: {
    group: "Communication",
    title: "Email Management",
    description: "Automation controls, manual campaigns, and delivery history.",
  },
  notifications: {
    group: "Communication",
    title: "Notifications",
    description: "Actionable operational alerts generated from live admin data.",
  },
  messages: {
    group: "Communication",
    title: "Messages",
    description: "Reply directly to registered users in real time from the support inbox.",
  },
  "site-settings": {
    group: "Administration",
    title: "Site Settings",
    description: "Central content, branding, links, and public copy for every page.",
  },
  tools: {
    group: "Administration",
    title: "Admin Tools",
    description: "A focused launcher for every administrative workspace.",
  },
  settings: {
    group: "Administration",
    title: "Platform Settings",
    description: "Subscription, payment, and public performance configuration.",
  },
};

const USER_FILTER_META = {
  All: {
    title: "All Users",
    description: "Search, review, and manage every registered account.",
  },
  Approved: {
    title: "Active Subscribers",
    description: "Accounts with active paid, admin, or manually granted access.",
  },
  Pending: {
    title: "Pending Users",
    description: "Accounts waiting for payment verification or access approval.",
  },
  Expired: {
    title: "Expired Subscriptions",
    description: "Accounts whose subscription period has ended.",
  },
  Admins: {
    title: "Administrators",
    description: "Accounts with administrative access to the platform.",
  },
};

function getAdminViewMeta(view, filter) {
  if (view === "users") {
    const meta = USER_FILTER_META[filter] || USER_FILTER_META.All;
    return {
      group: "Customer Management",
      title: meta.title,
      description: meta.description,
    };
  }
  return ADMIN_VIEW_META[view] || ADMIN_VIEW_META.overview;
}

function getActiveNavKey(view, filter) {
  if (view !== "users") return view;
  if (filter === "Approved") return "active-subscribers";
  if (filter === "Pending") return "pending-users";
  if (filter === "Expired") return "expired-users";
  return "all-users";
}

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

export default function AdminDashboard({
  fbUser,
  profile,
  apiUrl,
  theme = "light",
  toggleTheme,
  onExit,
  onSignOut,
}) {
  const [users, setUsers] = useState([]);
  const [userTotal, setUserTotal] = useState(0);
  const [userNextCursor, setUserNextCursor] = useState("");
  const [usersHasMore, setUsersHasMore] = useState(false);
  const [loadingMoreUsers, setLoadingMoreUsers] = useState(false);
  const [overview, setOverview] = useState(null);
  const [supportUnreadTotal, setSupportUnreadTotal] = useState(0);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState("");
  const [overviewUpdatedAt, setOverviewUpdatedAt] = useState(null);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [userError, setUserError] = useState("");
  const [health, setHealth] = useState({ status: "checking", latency: null, service: "", checkedAt: null });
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
  const [activeView, setActiveView] = useState("overview");
  const [adminSidebarOpen, setAdminSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef(null);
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
      setOverviewUpdatedAt(new Date().toISOString());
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
      setHealth({
        status: "online",
        latency,
        service: data.service || "Backend API",
        checkedAt: new Date().toISOString(),
      });
    } catch (error) {
      logFrontendError("Backend health check failed", error);
      setHealth({
        status: "offline",
        latency: Math.round(performance.now() - startedAt),
        service: "",
        checkedAt: new Date().toISOString(),
      });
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

  useEffect(() => {
    if (!fbUser || activeView === "messages") return undefined;
    let cancelled = false;
    const loadSupportUnread = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const data = await authenticatedJson(
          fbUser,
          `${apiUrl}/api/admin/support/conversations`,
          { force: true }
        );
        if (!cancelled) setSupportUnreadTotal(Number(data?.totalUnread) || 0);
      } catch {
        // The unread badge poll is best-effort and must not disrupt the admin view.
      }
    };
    void loadSupportUnread();
    const interval = window.setInterval(loadSupportUnread, 30_000);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void loadSupportUnread();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [fbUser, apiUrl, activeView]);

  useEffect(() => {
    if (!profileMenuOpen) return undefined;
    const handlePointerDown = (event) => {
      if (!profileMenuRef.current?.contains(event.target)) setProfileMenuOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setProfileMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [profileMenuOpen]);

  const adminModalOpen = Boolean(roleConfirmation || deleteConfirmation || pendingReview);
  useEffect(() => {
    if (!adminModalOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [adminModalOpen]);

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

  const userInsights = useMemo(() => {
    const now = Date.now();
    const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
    const regularUsers = users.filter((user) => user.role === "user");
    const pendingUsers = regularUsers.filter((user) => user.subscriptionStatus === "pending_approval");
    const expiredUsers = regularUsers.filter((user) => user.subscriptionStatus === "expired");
    const activeUsers = regularUsers.filter((user) => user.subscriptionStatus === "active");
    const lockedUsers = regularUsers.filter((user) =>
      !["active", "pending_approval", "expired"].includes(user.subscriptionStatus)
    );
    const scanningUsers = users.filter((user) => (Number(user.scanCount) || 0) > 0);
    const topScanners = [...scanningUsers]
      .sort((a, b) => (Number(b.scanCount) || 0) - (Number(a.scanCount) || 0))
      .slice(0, 5);
    const recentScans = [...users]
      .filter((user) => asDate(user.lastScanAt))
      .sort((a, b) => asDate(b.lastScanAt) - asDate(a.lastScanAt));
    const recentlyActive = users.filter((user) => {
      const time = asDate(user.lastScanAt)?.getTime();
      return time && time >= weekAgo && time <= now;
    }).length;
    const createdLastWeek = users.filter((user) => {
      const time = asDate(user.createdAt)?.getTime();
      return time && time >= weekAgo && time <= now;
    }).length;
    const dailyActivity = Array.from({ length: 7 }, (_, index) => {
      const day = new Date(now);
      day.setHours(0, 0, 0, 0);
      day.setDate(day.getDate() - (6 - index));
      const nextDay = new Date(day);
      nextDay.setDate(nextDay.getDate() + 1);
      const count = users.filter((user) => {
        const time = asDate(user.lastScanAt)?.getTime();
        return time && time >= day.getTime() && time < nextDay.getTime();
      }).length;
      return {
        key: day.toISOString(),
        label: new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(day),
        fullLabel: new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(day),
        count,
        isToday: index === 6,
      };
    });
    return {
      active: activeUsers.length,
      pending: pendingUsers.length,
      expired: expiredUsers.length,
      locked: lockedUsers.length,
      admins: users.filter((user) => user.role === "admin").length,
      manualAccess: regularUsers.filter((user) => user.manualAccess === true).length,
      scanning: scanningUsers.length,
      powerScanners: scanningUsers.filter((user) => (Number(user.scanCount) || 0) >= 10).length,
      recentlyActive,
      createdLastWeek,
      averageScans: scanningUsers.length
        ? Math.round((metrics.scanTotal / scanningUsers.length) * 10) / 10
        : 0,
      topScanners,
      recentScans,
      dailyActivity,
      pendingUsers,
    };
  }, [users, metrics.scanTotal]);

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

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const adminFirstName = (profile?.displayName || "Administrator").trim().split(/\s+/)[0];
  const viewMeta = getAdminViewMeta(activeView, filter);
  const activeNavKey = getActiveNavKey(activeView, filter);
  const pendingOrdersCount = Number(overview?.pendingOrders) || 0;
  const platformSnapshot = overview?.platform || {};
  const overviewUnavailable = overviewLoading && !overview;
  const displayRegistered = platformSnapshot.registeredUsers ?? userTotal ?? users.length;
  const displayActiveSubs = platformSnapshot.activeSubscriptions ?? metrics.approved;
  const displayPendingApprovals = platformSnapshot.pendingApprovals ?? metrics.pending;
  const displayTotalScans = platformSnapshot.aiChartScans ?? metrics.scanTotal;
  const displayScansToday = platformSnapshot.activeScansToday ?? metrics.scansToday;
  const loadedScopeNote = userTotal > users.length
    ? `derived from the first ${users.length} of ${userTotal.toLocaleString()} loaded user records`
    : `derived from ${users.length} loaded user records`;

  const openView = (view, nextFilter) => {
    setActiveView(view);
    if (typeof nextFilter === "string") setFilter(nextFilter);
    setAdminSidebarOpen(false);
    setProfileMenuOpen(false);
    if (view === "emails" || view === "notifications") {
      void loadEmailLogs();
    }
  };

  const handleExit = () => {
    setProfileMenuOpen(false);
    setAdminSidebarOpen(false);
    onExit?.();
  };

  const handleSignOut = () => {
    setProfileMenuOpen(false);
    setAdminSidebarOpen(false);
    onSignOut?.();
  };

  const renderAdminView = () => {
    if (activeView === "messages") {
      return (
        <div className="adm-view">
          <AdminSupportInbox
            fbUser={fbUser}
            apiUrl={apiUrl}
            onUnreadChange={setSupportUnreadTotal}
          />
        </div>
      );
    }

    if (activeView === "site-settings") {
      return (
        <div className="adm-view">
          <AdminSiteSettings fbUser={fbUser} apiUrl={apiUrl} />
        </div>
      );
    }

    if (activeView === "overview") {
      const compositionActive = overview ? displayActiveSubs : userInsights.active;
      const compositionPending = overview ? displayPendingApprovals : userInsights.pending;
      const compositionLocked = Math.max(0, displayRegistered - compositionActive - compositionPending);
      const compositionBase = Math.max(1, compositionActive + compositionPending + compositionLocked);
      const quickActions = [
        {
          view: "approvals",
          icon: <ReceiptText />,
          title: "Review payments",
          text: pendingOrdersCount ? `${pendingOrdersCount} order${pendingOrdersCount === 1 ? "" : "s"} awaiting review` : "No pending payment orders",
        },
        {
          view: "users",
          filter: "All",
          icon: <Users />,
          title: "Manage users",
          text: "Access, roles, and account records",
        },
        {
          view: "scanner-analytics",
          icon: <Zap />,
          title: "Scanner analytics",
          text: `${displayTotalScans.toLocaleString()} total AI chart scans`,
        },
        {
          view: "notifications",
          icon: <Bell />,
          title: "Operational alerts",
          text: "Live signals requiring attention",
        },
      ];

      return (
        <div className="adm-view adm-view-overview">
          <section className="adm-hero">
            <div className="adm-hero-copy">
              <p className="adm-kicker"><span />Live administration</p>
              <h2>{greeting}, {adminFirstName}.</h2>
              <p>Monitor revenue, access, AI scanning, and platform health from one operational command view.</p>
              <div className="adm-hero-actions">
                <button type="button" className="adm-btn adm-btn-primary" onClick={() => openView("approvals")}>
                  <ReceiptText /> Review payments
                  {pendingOrdersCount > 0 && <span className="adm-btn-count">{pendingOrdersCount}</span>}
                </button>
                <button type="button" className="adm-btn" onClick={() => openView("users", "All")}>
                  <Users /> Manage users
                </button>
              </div>
            </div>
            <div className="adm-hero-status">
              <div className="adm-hero-status-top">
                <span className={`adm-status-dot ${health.status}`} />
                <span>
                  {health.status === "online"
                    ? "Systems operational"
                    : health.status === "offline"
                      ? "Service check failed"
                      : "Checking services"}
                </span>
              </div>
              <strong>{health.latency === null ? "—" : `${health.latency} ms`}</strong>
              <small>API response · {health.service || "Backend service"}</small>
              <button
                type="button"
                className="adm-link-btn"
                onClick={() => Promise.all([refreshHealth(), loadOverview(true)])}
                disabled={healthLoading || overviewLoading}
              >
                {healthLoading ? <Loader2 className="spin" /> : <RefreshCw />}
                Refresh live data
              </button>
            </div>
          </section>

          {overviewError && (
            <div className="adm-alert" role="alert">
              <AlertTriangle />
              <span>{overviewError}</span>
              <button type="button" onClick={() => loadOverview(true)} disabled={overviewLoading}>Retry</button>
            </div>
          )}

          <section className="adm-kpi-grid" aria-label="Key platform indicators">
            <AdminStatCard
              icon={<DollarSign />}
              label="Total revenue"
              value={overviewError && !overview ? "—" : formatUsd(overview?.totalRevenueUsd ?? 0)}
              hint="All-time approved payments · USD"
              loading={overviewUnavailable}
              featured
            />
            <AdminStatCard
              icon={<ShoppingCart />}
              label="Pending orders"
              value={overviewError && !overview ? "—" : pendingOrdersCount.toLocaleString()}
              hint="Orders awaiting receipt review"
              loading={overviewUnavailable}
            />
            <AdminStatCard
              icon={<UserCheck />}
              label="Active subscribers"
              value={displayActiveSubs.toLocaleString()}
              hint="Current paid or approved access"
              loading={overviewUnavailable && !users.length}
            />
            <AdminStatCard
              icon={<Users />}
              label="Registered users"
              value={displayRegistered.toLocaleString()}
              hint="All accounts on the platform"
              loading={overviewUnavailable && !users.length}
            />
            <AdminStatCard
              icon={<ScanLine />}
              label="AI chart scans"
              value={displayTotalScans.toLocaleString()}
              hint="Lifetime recorded scans"
              loading={overviewUnavailable && !users.length}
            />
            <AdminStatCard
              icon={<Activity />}
              label="Active scans today"
              value={displayScansToday.toLocaleString()}
              hint="Scanning activity in the last 24h"
              loading={overviewUnavailable && !users.length}
            />
          </section>

          <div className="adm-overview-grid">
            <div className="adm-stack">
              <section className="adm-panel">
                <AdminPanelHeading
                  eyebrow="Platform"
                  title="Subscription composition"
                  description={overview ? "Live snapshot from platform totals." : `Snapshot ${loadedScopeNote}.`}
                  action={(
                    <button type="button" className="adm-text-btn" onClick={() => openView("users", "All")}>
                      View users <ArrowRight />
                    </button>
                  )}
                />
                <div className="adm-composition-figures">
                  <div>
                    <span>Registered</span>
                    <strong className="tabular">{displayRegistered.toLocaleString()}</strong>
                  </div>
                  <div>
                    <span>Active</span>
                    <strong className="tabular">{compositionActive.toLocaleString()}</strong>
                  </div>
                  <div>
                    <span>Pending</span>
                    <strong className="tabular">{compositionPending.toLocaleString()}</strong>
                  </div>
                </div>
                <div className="adm-composition-bar" aria-hidden="true">
                  <span className="is-active" style={{ width: `${(compositionActive / compositionBase) * 100}%` }} />
                  <span className="is-pending" style={{ width: `${(compositionPending / compositionBase) * 100}%` }} />
                </div>
                <div className="adm-legend">
                  <span><i className="is-active" />Active access <strong>{compositionActive.toLocaleString()}</strong></span>
                  <span><i className="is-pending" />Pending approvals <strong>{compositionPending.toLocaleString()}</strong></span>
                  <span><i className="is-locked" />Other / locked <strong>{compositionLocked.toLocaleString()}</strong></span>
                </div>
              </section>

              <section className="adm-panel">
                <AdminPanelHeading
                  eyebrow="Queue"
                  title="Pending payment reviews"
                  description="Accounts whose submitted receipt needs a decision."
                  action={(
                    <button type="button" className="adm-text-btn" onClick={() => openView("approvals")}>
                      Open queue <ArrowRight />
                    </button>
                  )}
                />
                {userInsights.pendingUsers.length ? (
                  <div className="adm-queue-list">
                    {userInsights.pendingUsers.slice(0, 5).map((user) => (
                      <div className="adm-queue-row" key={user.uid}>
                        <Avatar user={user} />
                        <div className="adm-queue-copy">
                          <strong>{user.displayName || "Trader"}</strong>
                          <span>{user.email || "Email unavailable"}</span>
                        </div>
                        <button
                          type="button"
                          className="adm-btn adm-btn-small adm-btn-ghost"
                          onClick={() => openPendingReview(user)}
                        >
                          Review <ChevronRight />
                        </button>
                      </div>
                    ))}
                    {userInsights.pendingUsers.length > 5 && (
                      <button type="button" className="adm-list-more" onClick={() => openView("users", "Pending")}>
                        View all {userInsights.pendingUsers.length} pending users <ArrowRight />
                      </button>
                    )}
                  </div>
                ) : (
                  <AdminEmptyState
                    icon={<CheckCircle2 />}
                    title="Queue is clear"
                    description="No pending payment approvals in the loaded user records."
                  />
                )}
              </section>
            </div>

            <div className="adm-stack">
              <section className="adm-panel">
                <AdminPanelHeading
                  eyebrow="Infrastructure"
                  title="System status"
                  description="Live checks from this admin session."
                />
                <div className="adm-system-card">
                  <div className="adm-system-head">
                    <span className={`adm-status-dot ${health.status}`} />
                    <div>
                      <strong>{health.status === "online" ? "API reachable" : health.status === "offline" ? "API unreachable" : "Checking API"}</strong>
                      <span>{health.service || "Backend health endpoint"}</span>
                    </div>
                  </div>
                  <div className="adm-system-metric">
                    <span>Response time</span>
                    <strong className="tabular">{health.latency === null ? "—" : `${health.latency} ms`}</strong>
                  </div>
                </div>
                <div className="adm-status-list">
                  <div><span>Health endpoint</span><strong>{health.status === "online" ? "Online" : health.status === "offline" ? "Offline" : "Checking"}</strong></div>
                  <div><span>Admin overview API</span><strong>{overviewError ? "Error" : overviewLoading ? "Syncing" : "Connected"}</strong></div>
                  <div><span>Last health check</span><strong>{health.checkedAt ? formatDate(health.checkedAt) : "Pending"}</strong></div>
                </div>
                <button
                  type="button"
                  className="adm-btn adm-btn-full"
                  onClick={() => Promise.all([refreshHealth(), loadOverview(true)])}
                  disabled={healthLoading || overviewLoading}
                >
                  {healthLoading || overviewLoading ? <Loader2 className="spin" /> : <RefreshCw />}
                  Refresh status
                </button>
              </section>

              <section className="adm-panel">
                <AdminPanelHeading
                  eyebrow="Activity"
                  title="Recent system activity"
                  description="Most recently active user accounts."
                  action={(
                    <button type="button" className="adm-text-btn" onClick={() => openView("scan-activity")}>
                      View all <ArrowRight />
                    </button>
                  )}
                />
                {metrics.recent.length ? (
                  <div className="adm-activity-list">
                    {metrics.recent.map((user) => (
                      <div className="adm-activity-row" key={user.uid}>
                        <Avatar user={user} />
                        <div className="adm-activity-copy">
                          <strong>{user.displayName || "Trader"}</strong>
                          <span>{formatDate(user.lastScanAt)}</span>
                        </div>
                        <span className="adm-activity-count tabular">{Number(user.scanCount) || 0} scans</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <AdminEmptyState
                    icon={<Activity />}
                    title="No scan activity yet"
                    description="Recent scan activity will appear here once users run the scanner."
                  />
                )}
              </section>
            </div>
          </div>

          <section className="adm-panel">
            <AdminPanelHeading
              eyebrow="Shortcuts"
              title="Quick actions"
              description="Move directly to the operational areas that need attention."
            />
            <div className="adm-quick-grid">
              {quickActions.map((action) => (
                <button
                  type="button"
                  className="adm-quick-action"
                  key={action.view}
                  onClick={() => openView(action.view, action.filter)}
                >
                  <span className="adm-quick-icon">{action.icon}</span>
                  <span className="adm-quick-copy">
                    <strong>{action.title}</strong>
                    <small>{action.text}</small>
                  </span>
                  <ArrowRight className="adm-quick-arrow" />
                </button>
              ))}
            </div>
          </section>
        </div>
      );
    }

    if (activeView === "activity") {
      const maxDaily = Math.max(1, ...userInsights.dailyActivity.map((day) => day.count));
      return (
        <div className="adm-view">
          <div className="adm-kpi-grid">
            <AdminStatCard icon={<Activity />} label="Active scans today" value={displayScansToday.toLocaleString()} hint="Accounts scanned in the last 24h" loading={overviewUnavailable && !users.length} featured />
            <AdminStatCard icon={<ScanLine />} label="Total chart scans" value={displayTotalScans.toLocaleString()} hint="Lifetime scanner volume" loading={overviewUnavailable && !users.length} />
            <AdminStatCard icon={<Clock3 />} label="Active in last 7 days" value={userInsights.recentlyActive.toLocaleString()} hint={`Users with a recent scan · ${loadedScopeNote}`} />
            <AdminStatCard icon={<Users />} label="New accounts in 7 days" value={userInsights.createdLastWeek.toLocaleString()} hint={`Registrations · ${loadedScopeNote}`} />
          </div>

          <section className="adm-panel">
            <AdminPanelHeading
              eyebrow="Last 7 days"
              title="Daily scan activity"
              description={`Users whose latest recorded scan falls on each day · ${loadedScopeNote}.`}
              action={(
                <button type="button" className="adm-icon-btn" onClick={() => Promise.all([loadUsers(true), loadOverview(true)])} disabled={loadingUsers || overviewLoading} aria-label="Refresh daily activity">
                  {loadingUsers ? <Loader2 className="spin" /> : <RefreshCw />}
                </button>
              )}
            />
            {userInsights.recentScans.length ? (
              <>
                <div className="adm-bar-chart" aria-label="Daily scan activity for the last seven days">
                  {userInsights.dailyActivity.map((day) => (
                    <div className={`adm-bar-col ${day.isToday ? "is-today" : ""}`} key={day.key}>
                      <span className="adm-bar-value tabular">{day.count}</span>
                      <div className="adm-bar-track">
                        <div className="adm-bar-fill" style={{ height: `${(day.count / maxDaily) * 100}%` }} />
                      </div>
                      <span className="adm-bar-label">{day.label}</span>
                      <small>{day.fullLabel}</small>
                    </div>
                  ))}
                </div>
                <p className="adm-note">
                  <AlertTriangle />
                  Daily activity counts the most recent scan stored on each loaded account, not every scan event. Figures are {loadedScopeNote}.
                </p>
              </>
            ) : (
              <AdminEmptyState
                icon={<BarChart3 />}
                title="No scan activity to chart"
                description="Activity bars appear after users complete AI chart scans."
              />
            )}
          </section>

          <section className="adm-panel">
            <AdminPanelHeading
              eyebrow="Latest events"
              title="Recent scan activity"
              description="The latest scan recorded for each account, ordered by recency."
            />
            {userInsights.recentScans.length ? (
              <div className="adm-activity-list adm-activity-list-wide">
                {userInsights.recentScans.slice(0, 10).map((user) => (
                  <div className="adm-activity-row" key={user.uid}>
                    <Avatar user={user} />
                    <div className="adm-activity-copy">
                      <strong>{user.displayName || "Trader"}</strong>
                      <span>{user.email || "Email unavailable"}</span>
                    </div>
                    <span className="adm-activity-count tabular">{Number(user.scanCount) || 0} total scans</span>
                    <span className="adm-activity-time">{formatDate(user.lastScanAt)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <AdminEmptyState icon={<ScanLine />} title="No recorded scans" description="Recent scan records will appear here." />
            )}
          </section>
        </div>
      );
    }

    if (activeView === "analytics") {
      const maxScans = Math.max(1, ...userInsights.topScanners.map((user) => Number(user.scanCount) || 0));
      return (
        <div className="adm-view">
          <div className="adm-kpi-grid">
            <AdminStatCard icon={<ScanLine />} label="Accounts with scan history" value={userInsights.scanning.toLocaleString()} hint={`Loaded users who have scanned · ${loadedScopeNote}`} featured />
            <AdminStatCard icon={<Gauge />} label="Average scans per scanner" value={userInsights.averageScans.toLocaleString()} hint="Scans divided by loaded scanning accounts" />
            <AdminStatCard icon={<Zap />} label="Power scanners (10+ scans)" value={userInsights.powerScanners.toLocaleString()} hint="High-engagement loaded accounts" />
            <AdminStatCard icon={<Activity />} label="Scanned in last 7 days" value={userInsights.recentlyActive.toLocaleString()} hint="Loaded accounts with recent scan activity" />
          </div>

          <section className="adm-panel">
            <AdminPanelHeading
              eyebrow="Scanner adoption"
              title="Scan depth by loaded account"
              description={`Top scanner accounts ranked by recorded scan count · ${loadedScopeNote}.`}
              action={(
                <button type="button" className="adm-text-btn" onClick={() => openView("scanner-analytics")}>
                  Full scanner analytics <ArrowRight />
                </button>
              )}
            />
            {userInsights.topScanners.length ? (
              <div className="adm-rank-list">
                {userInsights.topScanners.map((user, index) => {
                  const count = Number(user.scanCount) || 0;
                  return (
                    <div className="adm-rank-row" key={user.uid}>
                      <span className="adm-rank-index tabular">{String(index + 1).padStart(2, "0")}</span>
                      <Avatar user={user} />
                      <div className="adm-rank-copy">
                        <strong>{user.displayName || "Trader"}</strong>
                        <span>{user.email || "Email unavailable"}</span>
                      </div>
                      <div className="adm-rank-bar" aria-hidden="true">
                        <span style={{ width: `${(count / maxScans) * 100}%` }} />
                      </div>
                      <strong className="adm-rank-value tabular">{count.toLocaleString()}</strong>
                    </div>
                  );
                })}
              </div>
            ) : (
              <AdminEmptyState icon={<BarChart3 />} title="No scanner usage recorded" description="Usage rankings will appear once loaded accounts complete scans." />
            )}
          </section>

          <AdminPerformanceMetrics fbUser={fbUser} apiUrl={apiUrl} />
        </div>
      );
    }

    if (activeView === "scanner-analytics") {
      const maxScans = Math.max(1, ...userInsights.topScanners.map((user) => Number(user.scanCount) || 0));
      const noScanUsers = Math.max(0, users.length - userInsights.scanning);
      return (
        <div className="adm-view">
          <div className="adm-kpi-grid">
            <AdminStatCard icon={<ScanLine />} label="AI chart scans" value={displayTotalScans.toLocaleString()} hint="Lifetime platform scan volume" loading={overviewUnavailable && !users.length} featured />
            <AdminStatCard icon={<Activity />} label="Active scans today" value={displayScansToday.toLocaleString()} hint="Accounts scanned in the last 24h" loading={overviewUnavailable && !users.length} />
            <AdminStatCard icon={<Users />} label="Loaded scanning accounts" value={userInsights.scanning.toLocaleString()} hint={loadedScopeNote} />
            <AdminStatCard icon={<Gauge />} label="Average scans per scanner" value={userInsights.averageScans.toLocaleString()} hint="Across loaded accounts with scans" />
          </div>

          <div className="adm-two-col">
            <section className="adm-panel">
              <AdminPanelHeading
                eyebrow="Leaderboard"
                title="Top scanner accounts"
                description={`Ranked by recorded scan count · ${loadedScopeNote}.`}
              />
              {userInsights.topScanners.length ? (
                <div className="adm-rank-list">
                  {userInsights.topScanners.map((user, index) => {
                    const count = Number(user.scanCount) || 0;
                    return (
                      <div className="adm-rank-row" key={user.uid}>
                        <span className="adm-rank-index tabular">{String(index + 1).padStart(2, "0")}</span>
                        <Avatar user={user} />
                        <div className="adm-rank-copy">
                          <strong>{user.displayName || "Trader"}</strong>
                          <span>{user.email || "Email unavailable"}</span>
                        </div>
                        <div className="adm-rank-bar" aria-hidden="true">
                          <span style={{ width: `${(count / maxScans) * 100}%` }} />
                        </div>
                        <strong className="adm-rank-value tabular">{count.toLocaleString()}</strong>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <AdminEmptyState icon={<ScanLine />} title="No scanner usage recorded" description="Top accounts will appear after scans are completed." />
              )}
            </section>

            <section className="adm-panel">
              <AdminPanelHeading
                eyebrow="Adoption"
                title="Scanner engagement mix"
                description={`Distribution across loaded accounts · ${loadedScopeNote}.`}
              />
              <div className="adm-meter-list">
                <div className="adm-meter-row">
                  <div><span>Power scanners</span><strong className="tabular">{userInsights.powerScanners.toLocaleString()}</strong></div>
                  <div className="adm-meter-track"><span style={{ width: `${users.length ? (userInsights.powerScanners / users.length) * 100 : 0}%` }} /></div>
                  <small>10 or more recorded scans</small>
                </div>
                <div className="adm-meter-row">
                  <div><span>Active scanners</span><strong className="tabular">{Math.max(0, userInsights.scanning - userInsights.powerScanners).toLocaleString()}</strong></div>
                  <div className="adm-meter-track"><span style={{ width: `${users.length ? (Math.max(0, userInsights.scanning - userInsights.powerScanners) / users.length) * 100 : 0}%` }} /></div>
                  <small>1 to 9 recorded scans</small>
                </div>
                <div className="adm-meter-row">
                  <div><span>No scans yet</span><strong className="tabular">{noScanUsers.toLocaleString()}</strong></div>
                  <div className="adm-meter-track is-muted"><span style={{ width: `${users.length ? (noScanUsers / users.length) * 100 : 0}%` }} /></div>
                  <small>Accounts without scanner activity</small>
                </div>
              </div>
              <div className="adm-panel-actions">
                <button type="button" className="adm-btn" onClick={() => openView("scan-activity")}>
                  <ListChecks /> Open scan activity
                </button>
                <button type="button" className="adm-btn adm-btn-ghost" onClick={() => openView("users", "All")}>
                  <Users /> Manage users
                </button>
              </div>
            </section>
          </div>
        </div>
      );
    }

    if (activeView === "scan-activity") {
      return (
        <div className="adm-view">
          <section className="adm-panel">
            <AdminPanelHeading
              eyebrow="AI Operations"
              title="Latest scan by account"
              description={`Most recent scan recorded for each loaded account, ordered by recency · ${loadedScopeNote}.`}
              action={(
                <button type="button" className="adm-icon-btn" onClick={() => loadUsers(true)} disabled={loadingUsers} aria-label="Refresh scan activity">
                  {loadingUsers ? <Loader2 className="spin" /> : <RefreshCw />}
                </button>
              )}
            />
            {userInsights.recentScans.length ? (
              <div className="adm-table-wrap">
                <table className="adm-data-table">
                  <thead>
                    <tr>
                      <th>Account</th>
                      <th>Scans</th>
                      <th>Last scan</th>
                      <th>Subscription</th>
                    </tr>
                  </thead>
                  <tbody>
                    {userInsights.recentScans.map((user) => (
                      <tr key={user.uid}>
                        <td><UserIdentity user={user} /></td>
                        <td className="tabular">{Number(user.scanCount) || 0}</td>
                        <td>{formatDate(user.lastScanAt)}</td>
                        <td><SubscriptionDetail user={user} onReviewPayment={openPendingReview} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <AdminEmptyState icon={<ScanLine />} title="No scan activity recorded" description="Latest account scans will appear here once users run the chart scanner." />
            )}
            <p className="adm-note">
              <AlertTriangle />
              This workspace shows the latest scan stored on each loaded account. A full per-scan archive requires a dedicated history API.
            </p>
          </section>
        </div>
      );
    }

    if (activeView === "monitoring") {
      const failedEmailCount = emailLogs.filter((entry) => entry.status === "failed").length;
      const clientAlerts = [...new Set([
        overviewError,
        tableError,
        health.status === "offline" ? "Backend health check failed." : "",
        emailLogsError,
        actionError,
      ].filter(Boolean))];
      const signalCount = [health.status === "offline", Boolean(overviewError), pendingOrdersCount > 0, userInsights.pending > 0, failedEmailCount > 0].filter(Boolean).length;
      const latencyPercent = health.latency === null ? 0 : Math.min(100, Math.max(4, (health.latency / 500) * 100));
      const statusLabel = health.status === "online" ? "Operational" : health.status === "offline" ? "Unavailable" : "Checking";
      return (
        <div className="adm-view">
          <section className={`adm-health-hero is-${health.status}`}>
            <div className="adm-health-hero-copy">
              <div className="adm-health-hero-top">
                <span className={`adm-status-dot ${health.status}`} />
                <span>{health.status === "online" ? "Platform services available" : health.status === "offline" ? "Platform services unavailable" : "Checking platform services"}</span>
              </div>
              <h2>{health.status === "online" ? "All monitored services are responding." : health.status === "offline" ? "The backend health check did not respond." : "Running live service checks."}</h2>
              <p>
                {health.status === "online"
                  ? "Health endpoint, admin overview data, and account directory are reachable from this session."
                  : health.status === "offline"
                    ? "Retry the health check. Existing admin data remains visible until the next refresh."
                    : "Service availability is being verified against the live backend endpoint."}
              </p>
            </div>
            <div className="adm-health-hero-metrics">
              <div>
                <span>Response time</span>
                <strong className="tabular">{health.latency === null ? "—" : `${health.latency} ms`}</strong>
              </div>
              <div>
                <span>Last checked</span>
                <strong>{health.checkedAt ? formatDate(health.checkedAt) : "Pending"}</strong>
              </div>
              <button
                type="button"
                className="adm-btn adm-btn-primary"
                onClick={() => Promise.all([refreshHealth(), loadOverview(true), loadUsers(true)])}
                disabled={healthLoading || overviewLoading || loadingUsers}
              >
                {healthLoading ? <Loader2 className="spin" /> : <RefreshCw />}
                Refresh checks
              </button>
            </div>
          </section>

          <div className="adm-kpi-grid">
            <AdminStatCard icon={<Monitor />} label="Health endpoint" value={statusLabel} hint={health.service || "Backend service"} featured />
            <AdminStatCard icon={<Gauge />} label="API response time" value={health.latency === null ? "—" : `${health.latency} ms`} hint="Measured from this browser" />
            <AdminStatCard icon={<ReceiptText />} label="Pending orders" value={overviewError && !overview ? "—" : pendingOrdersCount.toLocaleString()} hint="Awaiting receipt review" loading={overviewUnavailable} />
            <AdminStatCard icon={<AlertTriangle />} label="Active signals" value={signalCount.toLocaleString()} hint="Items requiring operator attention" />
          </div>

          <div className="adm-two-col">
            <section className="adm-panel">
              <AdminPanelHeading
                eyebrow="Checks"
                title="Operational checklist"
                description="Status is derived only from live endpoints and loaded admin data."
              />
              <div className="adm-check-list">
                <AdminCheckRow
                  label="Backend health endpoint"
                  detail={health.service ? `${health.service} · ${health.latency ?? "—"} ms` : "GET /api/health"}
                  badge={statusLabel}
                  tone={health.status === "online" ? "good" : health.status === "offline" ? "attention" : "neutral"}
                />
                <AdminCheckRow
                  label="Admin overview API"
                  detail={overviewError || (overviewUpdatedAt ? `Last synced ${formatDate(overviewUpdatedAt)}` : "Loading platform snapshot")}
                  badge={overviewError ? "Error" : overviewLoading ? "Syncing" : "Connected"}
                  tone={overviewError ? "attention" : overviewLoading ? "neutral" : "good"}
                />
                <AdminCheckRow
                  label="User directory API"
                  detail={userError || `${userTotal.toLocaleString()} accounts indexed`}
                  badge={userError ? "Error" : loadingUsers ? "Syncing" : "Connected"}
                  tone={userError ? "attention" : loadingUsers ? "neutral" : "good"}
                />
                <AdminCheckRow
                  label="Payment review queue"
                  detail={pendingOrdersCount ? `${pendingOrdersCount} order${pendingOrdersCount === 1 ? "" : "s"} awaiting a decision` : "No pending orders"}
                  badge={pendingOrdersCount ? "Attention" : "Clear"}
                  tone={pendingOrdersCount ? "attention" : "good"}
                />
                <AdminCheckRow
                  label="Email delivery"
                  detail={emailLogsError || (emailLogs.length ? `${emailLogs.length} recent delivery attempts loaded` : "Delivery history loads in Email Management")}
                  badge={emailLogsError ? "Error" : emailLogsLoading ? "Loading" : emailLogs.length ? `${failedEmailCount} failed` : "Available"}
                  tone={emailLogsError || failedEmailCount ? "attention" : "neutral"}
                />
              </div>
            </section>

            <section className="adm-panel">
              <AdminPanelHeading
                eyebrow="Latency"
                title="Response time"
                description="Measured from this browser to the backend health endpoint."
              />
              <div className="adm-latency-block">
                <strong className="tabular">{health.latency === null ? "—" : health.latency}</strong>
                <span>milliseconds</span>
              </div>
              <div className="adm-meter-track adm-latency-track" aria-hidden="true">
                <span style={{ width: `${latencyPercent}%` }} />
              </div>
              <div className="adm-latency-scale"><span>0 ms</span><span>500 ms</span></div>
              <div className="adm-mini-block">
                <span>Current client alerts</span>
                {clientAlerts.length ? (
                  <ul>
                    {clientAlerts.map((message) => <li key={message}>{message}</li>)}
                  </ul>
                ) : (
                  <p>No active client-side alerts in this session.</p>
                )}
              </div>
            </section>
          </div>
        </div>
      );
    }

    if (activeView === "revenue") {
      return (
        <div className="adm-view">
          <div className="adm-kpi-grid adm-kpi-grid-3">
            <AdminStatCard icon={<DollarSign />} label="Total revenue" value={overviewError && !overview ? "—" : formatUsd(overview?.totalRevenueUsd ?? 0)} hint="All-time approved payments · USD" loading={overviewUnavailable} featured />
            <AdminStatCard icon={<ShoppingCart />} label="Pending orders" value={overviewError && !overview ? "—" : pendingOrdersCount.toLocaleString()} hint="Awaiting receipt review" loading={overviewUnavailable} />
            <AdminStatCard icon={<UserCheck />} label="Active subscribers" value={displayActiveSubs.toLocaleString()} hint="Current paid or approved access" loading={overviewUnavailable && !users.length} />
          </div>
          <AdminPayments
            key="revenue-ledger"
            fbUser={fbUser}
            apiUrl={apiUrl}
            onPaymentsUpdated={refreshAdminData}
            initialFilter="all"
            showRecipientSettings={false}
            heading="Revenue & transactions"
            description="Complete payment request ledger. All-time revenue counts approved payments only."
          />
        </div>
      );
    }

    if (activeView === "approvals") {
      return (
        <div className="adm-view">
          <div className="adm-kpi-grid adm-kpi-grid-3">
            <AdminStatCard icon={<ReceiptText />} label="Pending orders" value={overviewError && !overview ? "—" : pendingOrdersCount.toLocaleString()} hint="Awaiting receipt review" loading={overviewUnavailable} featured />
            <AdminStatCard icon={<Clock3 />} label="Pending user accounts" value={userInsights.pending.toLocaleString()} hint={`Loaded records awaiting approval · ${loadedScopeNote}`} />
            <AdminStatCard icon={<UserCheck />} label="Active subscribers" value={displayActiveSubs.toLocaleString()} hint="Current paid or approved access" loading={overviewUnavailable && !users.length} />
          </div>
          <AdminPayments
            key="approval-queue"
            fbUser={fbUser}
            apiUrl={apiUrl}
            onPaymentsUpdated={refreshAdminData}
            initialFilter="pending"
            showRecipientSettings={false}
            heading="Payment approvals"
            description="Review submitted receipts before changing a user’s scanning access."
          />
        </div>
      );
    }

    if (activeView === "plans") {
      return (
        <div className="adm-view">
          <AdminSubscriptionSettings fbUser={fbUser} apiUrl={apiUrl} />
        </div>
      );
    }

    if (activeView === "recipients") {
      return (
        <div className="adm-view">
          <section className="adm-panel adm-recipient-view">
            <AdminPanelHeading
              eyebrow="Financial Operations"
              title="Payment recipients"
              description="Manage the Binance Pay and wallet destinations used for manual checkout."
            />
            <PaymentRecipientSettings fbUser={fbUser} apiUrl={apiUrl} />
          </section>
        </div>
      );
    }

    if (activeView === "users") {
      const meta = USER_FILTER_META[filter] || USER_FILTER_META.All;
      return (
        <div className="adm-view">
          <section className="panel users-panel adm-panel">
            <div className="adm-panel-head adm-users-head">
              <div>
                <p className="adm-kicker">Customer management</p>
                <h2>{meta.title}</h2>
                <p className="adm-muted">{meta.description}</p>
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
                  type="button"
                  role="tab"
                  aria-selected={filter === item}
                  className={`filter-tab ${filter === item ? "selected" : ""}`}
                  onClick={() => setFilter(item)}
                >
                  {item}
                </button>
              ))}
            </div>

            {tableError && <div className="inline-error" role="alert">{tableError}</div>}
            {actionError && <div className="inline-error" role="alert">{actionError}</div>}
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
                          onChangeRole={(target) => setRoleConfirmation({ user, role: target })}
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
                  <AdminEmptyState
                    icon={<Users />}
                    title="No matching accounts"
                    description={searchActive ? `No users found for "${searchApplied || normalizedSearch}".` : "No users match this filter."}
                  />
                )}
                <div className="adm-users-footer">
                  <span className="adm-muted">
                    Showing {filteredUsers.length} of {tableTotal} {searchActive ? "matching users" : "users"}
                  </span>
                  {tableHasMore && (
                    <button
                      type="button"
                      className="adm-btn adm-btn-small"
                      onClick={searchActive ? loadMoreSearchUsers : loadMoreUsers}
                      disabled={tableLoadingMore}
                    >
                      {tableLoadingMore ? <Loader2 className="spin" /> : null}
                      {tableLoadingMore ? "Loading…" : searchActive ? "Load more matches" : "Load more users"}
                    </button>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      );
    }

    if (activeView === "emails") {
      return (
        <div className="adm-view">
          <section id="admin-tool-emails" role="tabpanel" className="panel admin-email-panel adm-panel">
            <AdminPanelHeading
              eyebrow="Communication"
              title="Email center"
              description="Send a message to one account or all users without an active subscription."
              action={(
                <button type="button" className="adm-icon-btn" aria-label="Refresh email history" onClick={() => loadEmailLogs(undefined, true)} disabled={emailLogsLoading}>
                  {emailLogsLoading ? <Loader2 className="spin" /> : <RefreshCw />}
                </button>
              )}
            />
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
                  <button type="button" className="adm-icon-btn" aria-label="Refresh email history"
                    onClick={() => loadEmailLogs(undefined, true)} disabled={emailLogsLoading}>
                    {emailLogsLoading ? <Loader2 className="spin" /> : <RefreshCw />}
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
        </div>
      );
    }

    if (activeView === "notifications") {
      const failedEmailCount = emailLogs.filter((entry) => entry.status === "failed").length;
      const notifications = [];
      if (health.status === "offline") {
        notifications.push({
          id: "health",
          tone: "attention",
          icon: <Monitor />,
          title: "Backend health check failed",
          detail: "The platform health endpoint did not respond from this browser session.",
          action: "Open monitoring",
          view: "monitoring",
        });
      }
      if (overviewError) {
        notifications.push({
          id: "overview",
          tone: "attention",
          icon: <AlertTriangle />,
          title: "Admin overview data could not be refreshed",
          detail: overviewError,
          action: "Open monitoring",
          view: "monitoring",
        });
      }
      if (pendingOrdersCount > 0) {
        notifications.push({
          id: "orders",
          tone: "attention",
          icon: <ReceiptText />,
          title: `${pendingOrdersCount} payment order${pendingOrdersCount === 1 ? "" : "s"} awaiting review`,
          detail: "Submitted receipts are waiting for an approval or rejection decision.",
          action: "Open approval queue",
          view: "approvals",
        });
      }
      if (userInsights.pending > 0) {
        notifications.push({
          id: "users",
          tone: "attention",
          icon: <Clock3 />,
          title: `${userInsights.pending} user account${userInsights.pending === 1 ? "" : "s"} pending approval`,
          detail: `Pending user records in the loaded directory · ${loadedScopeNote}.`,
          action: "Open pending users",
          view: "users",
          filter: "Pending",
        });
      }
      if (failedEmailCount > 0) {
        notifications.push({
          id: "email-failed",
          tone: "attention",
          icon: <Mail />,
          title: `${failedEmailCount} recent email delivery attempt${failedEmailCount === 1 ? "" : "s"} failed`,
          detail: "Open Email Management to inspect the failed recipient and error detail.",
          action: "Open email center",
          view: "emails",
        });
      }
      if (emailLogsError) {
        notifications.push({
          id: "email-log-error",
          tone: "attention",
          icon: <AlertTriangle />,
          title: "Email delivery history could not be loaded",
          detail: emailLogsError,
          action: "Retry email history",
          view: "emails",
        });
      }
      const sentEmailCount = emailLogs.filter((entry) => entry.status === "sent").length;
      return (
        <div className="adm-view">
          <section className="adm-panel">
            <AdminPanelHeading
              eyebrow="Live alerts"
              title="Operational notifications"
              description="Generated from current platform signals. No placeholder alerts."
              action={(
                <button
                  type="button"
                  className="adm-icon-btn"
                  onClick={() => Promise.all([refreshHealth(), loadOverview(true), loadEmailLogs(undefined, true)])}
                  disabled={healthLoading || overviewLoading || emailLogsLoading}
                  aria-label="Refresh notifications"
                >
                  {healthLoading || overviewLoading || emailLogsLoading ? <Loader2 className="spin" /> : <RefreshCw />}
                </button>
              )}
            />
            {notifications.length ? (
              <div className="adm-notification-list">
                {notifications.map((item) => (
                  <article className="adm-notification-row" key={item.id}>
                    <span className="adm-notification-icon">{item.icon}</span>
                    <div className="adm-notification-copy">
                      <strong>{item.title}</strong>
                      <p>{item.detail}</p>
                    </div>
                    <button type="button" className="adm-btn adm-btn-small adm-btn-ghost" onClick={() => openView(item.view, item.filter)}>
                      {item.action} <ChevronRight />
                    </button>
                  </article>
                ))}
              </div>
            ) : (
              <AdminEmptyState
                icon={<CheckCircle2 />}
                title="No active alerts"
                description="Payments, access, email delivery, and service health show no immediate issues."
              />
            )}
          </section>

          <section className="adm-panel">
            <AdminPanelHeading
              eyebrow="Email delivery"
              title="Recent delivery snapshot"
              description="Latest attempts from the existing email log endpoint."
              action={(
                <button type="button" className="adm-text-btn" onClick={() => openView("emails")}>
                  Open email center <ArrowRight />
                </button>
              )}
            />
            {emailLogsLoading && !emailLogs.length ? (
              <div className="loading-state"><Loader2 className="icon spin" /> Loading email delivery history…</div>
            ) : emailLogs.length ? (
              <>
                <div className="adm-composition-figures adm-composition-figures-3">
                  <div><span>Loaded attempts</span><strong className="tabular">{emailLogs.length.toLocaleString()}</strong></div>
                  <div><span>Delivered</span><strong className="tabular">{sentEmailCount.toLocaleString()}</strong></div>
                  <div><span>Failed</span><strong className="tabular">{failedEmailCount.toLocaleString()}</strong></div>
                </div>
                <div className="adm-notification-list adm-notification-list-compact">
                  {emailLogs.slice(0, 5).map((entry) => (
                    <div className="adm-notification-row" key={entry.id}>
                      <span className="adm-notification-icon"><Mail /></span>
                      <div className="adm-notification-copy">
                        <strong>{entry.subject || "Email notification"}</strong>
                        <p>{entry.recipientEmail} · {formatDate(entry.sentAt || entry.attemptedAt)}</p>
                      </div>
                      <span className={`adm-email-pill ${entry.status}`}>{entry.status}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : emailLogsError ? (
              <div className="inline-error" role="alert">{emailLogsError}</div>
            ) : (
              <AdminEmptyState icon={<Mail />} title="No email attempts recorded" description="Delivery attempts will appear here after automatic or manual emails are sent." />
            )}
          </section>
        </div>
      );
    }

    if (activeView === "tools") {
      const toolCards = [
        {
          view: "users",
          filter: "All",
          icon: <Users />,
          title: "User management",
          description: "Search accounts, manage access, change roles, and review free tester access.",
          meta: `${userTotal.toLocaleString()} registered accounts`,
          action: "Open users",
        },
        {
          view: "approvals",
          icon: <ReceiptText />,
          title: "Payment approvals",
          description: "Inspect submitted receipts and approve or reject pending payments.",
          meta: `${pendingOrdersCount} pending order${pendingOrdersCount === 1 ? "" : "s"}`,
          action: "Open approvals",
        },
        {
          view: "revenue",
          icon: <DollarSign />,
          title: "Revenue & transactions",
          description: "Review all-time approved revenue and the complete payment ledger.",
          meta: overviewError && !overview ? "Overview unavailable" : `${formatUsd(overview?.totalRevenueUsd ?? 0)} approved`,
          action: "Open revenue",
        },
        {
          view: "recipients",
          icon: <Wallet />,
          title: "Payment recipients",
          description: "Update Binance Pay details and wallet networks used by checkout.",
          meta: "Binance Pay & wallet routing",
          action: "Open recipients",
        },
        {
          view: "plans",
          icon: <CreditCard />,
          title: "Subscription plans",
          description: "Control plan names, prices, access periods, and enabled plans.",
          meta: "Pricing & access periods",
          action: "Open plans",
        },
        {
          view: "site-settings",
          icon: <Globe />,
          title: "Site settings",
          description: "Edit branding, social links, landing page content, scanner messages, and footer copy.",
          meta: "Public copy & live content",
          action: "Open site settings",
        },
        {
          view: "emails",
          icon: <Mail />,
          title: "Email management",
          description: "Toggle automation, send campaigns, and review delivery history.",
          meta: "Automation, campaigns & delivery logs",
          action: "Open email center",
        },
        {
          view: "messages",
          icon: <MessageCircle />,
          title: "Messages",
          description: "Reply directly to registered users in real time from the shared support inbox.",
          meta: supportUnreadTotal > 0
            ? `${supportUnreadTotal} unread message${supportUnreadTotal === 1 ? "" : "s"}`
            : "Support inbox",
          action: "Open messages",
        },
        {
          view: "analytics",
          icon: <BarChart3 />,
          title: "Performance analytics",
          description: "Publish measured results and inspect scanner usage depth.",
          meta: "Public metrics & scanner adoption",
          action: "Open analytics",
        },
        {
          view: "monitoring",
          icon: <Monitor />,
          title: "System monitoring",
          description: "Check service availability, latency, and live operational signals.",
          meta: health.status === "online" ? "Health endpoint online" : health.status === "offline" ? "Health endpoint offline" : "Health check pending",
          action: "Open monitoring",
        },
      ];
      return (
        <div className="adm-view">
          <section className="adm-panel adm-tools-intro">
            <div>
              <p className="adm-kicker"><span />Administration</p>
              <h2>One control surface for every platform operation.</h2>
              <p>Open a workspace below. Each tool uses the existing administrative permissions, audit rules, and live data sources.</p>
            </div>
            <div className="adm-tools-summary">
              <div><span>Accounts</span><strong className="tabular">{userTotal.toLocaleString()}</strong></div>
              <div><span>Pending orders</span><strong className="tabular">{pendingOrdersCount.toLocaleString()}</strong></div>
              <div><span>Service</span><strong>{health.status === "online" ? "Online" : health.status === "offline" ? "Offline" : "Checking"}</strong></div>
            </div>
          </section>

          <div className="adm-tool-grid">
            {toolCards.map((tool) => (
              <button
                type="button"
                className="adm-tool-card"
                key={tool.view}
                onClick={() => openView(tool.view, tool.filter)}
              >
                <span className="adm-tool-icon">{tool.icon}</span>
                <span className="adm-tool-copy">
                  <strong>{tool.title}</strong>
                  <p>{tool.description}</p>
                  <small>{tool.meta}</small>
                </span>
                <span className="adm-tool-action">{tool.action} <ArrowRight /></span>
              </button>
            ))}
          </div>

          <section className="adm-panel">
            <AdminPanelHeading
              eyebrow="Access snapshot"
              title="Account distribution"
              description={`Current status mix across loaded user records · ${loadedScopeNote}.`}
            />
            <div className="adm-access-grid">
              <button type="button" onClick={() => openView("users", "Approved")}>
                <span>Active subscribers</span><strong className="tabular">{userInsights.active.toLocaleString()}</strong><small>Open segment <ArrowRight /></small>
              </button>
              <button type="button" onClick={() => openView("users", "Pending")}>
                <span>Pending users</span><strong className="tabular">{userInsights.pending.toLocaleString()}</strong><small>Open segment <ArrowRight /></small>
              </button>
              <button type="button" onClick={() => openView("users", "Expired")}>
                <span>Expired subscriptions</span><strong className="tabular">{userInsights.expired.toLocaleString()}</strong><small>Open segment <ArrowRight /></small>
              </button>
              <button type="button" onClick={() => openView("users", "Admins")}>
                <span>Administrators</span><strong className="tabular">{userInsights.admins.toLocaleString()}</strong><small>Open segment <ArrowRight /></small>
              </button>
            </div>
          </section>
        </div>
      );
    }

    if (activeView === "settings") {
      return (
        <div className="adm-view">
          <section className="adm-panel">
            <AdminPanelHeading
              eyebrow="Configuration"
              title="Platform settings"
              description="Live configuration that controls checkout, payment instructions, and published performance."
            />
            <div className="adm-settings-links">
              <button type="button" onClick={() => openView("site-settings")}>
                <span className="adm-quick-icon"><Globe /></span>
                <span><strong>Site content & branding</strong><small>Landing copy, links, scanner messages, and footer</small></span>
                <ArrowRight />
              </button>
              <button type="button" onClick={() => openView("recipients")}>
                <span className="adm-quick-icon"><Wallet /></span>
                <span><strong>Payment recipients</strong><small>Binance Pay email, Pay ID, and wallet networks</small></span>
                <ArrowRight />
              </button>
              <button type="button" onClick={() => openView("emails")}>
                <span className="adm-quick-icon"><Mail /></span>
                <span><strong>Email automation</strong><small>Welcome, admin alert, and follow-up controls</small></span>
                <ArrowRight />
              </button>
              <button type="button" onClick={() => openView("notifications")}>
                <span className="adm-quick-icon"><Bell /></span>
                <span><strong>Operational alerts</strong><small>Live queue, delivery, and health notifications</small></span>
                <ArrowRight />
              </button>
            </div>
          </section>
          <AdminSubscriptionSettings fbUser={fbUser} apiUrl={apiUrl} />
          <AdminPerformanceMetrics fbUser={fbUser} apiUrl={apiUrl} />
        </div>
      );
    }

    return null;
  };

  return (
    <div
      className={`adm-shell ${sidebarCollapsed ? "is-collapsed" : ""} ${adminSidebarOpen ? "is-sidebar-open" : ""}`}
      data-admin-theme={theme === "dark" ? "dark" : "light"}
    >
      <a className="adm-skip-link" href="#admin-main-content">Skip to admin content</a>
      <aside className="adm-sidebar" id="admin-sidebar" aria-label="Admin navigation">
        <div className="adm-sidebar-head">
          <button type="button" className="adm-brand" onClick={() => openView("overview")} title="Admin overview">
            <img src="/logo.png" alt="" className="adm-brand-logo" />
            <span className="adm-brand-copy">
              <strong>SMART-KORAFX</strong>
            </span>
          </button>
          <button
            type="button"
            className="adm-collapse-btn"
            onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
            aria-label={sidebarCollapsed ? "Expand admin navigation" : "Collapse admin navigation"}
            aria-expanded={!sidebarCollapsed}
            aria-controls="admin-sidebar"
          >
            {sidebarCollapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </button>
        </div>

        <nav className="adm-sidebar-scroll" aria-label="Admin sections">
          {ADMIN_NAV_GROUPS.map((group) => (
            <div className="adm-nav-group" key={group.label}>
              <p className="adm-nav-label">{group.label}</p>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeNavKey === item.id;
                return (
                  <button
                    type="button"
                    key={item.id}
                    className={`adm-nav-item ${active ? "is-active" : ""}`}
                    onClick={() => openView(item.view, item.filter)}
                    aria-current={active ? "page" : undefined}
                    title={sidebarCollapsed ? item.label : undefined}
                  >
                    <Icon className="adm-nav-icon" aria-hidden="true" />
                    <span className="adm-nav-text">{item.label}</span>
                    {item.id === "approvals" && pendingOrdersCount > 0 && (
                      <span className="adm-nav-count">{pendingOrdersCount}</span>
                    )}
                    {item.id === "messages" && supportUnreadTotal > 0 && (
                      <span className="adm-nav-count">
                        {supportUnreadTotal > 99 ? "99+" : supportUnreadTotal}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="adm-sidebar-foot">
          <div className={`adm-sidebar-health is-${health.status}`}>
            <span className={`adm-status-dot ${health.status}`} />
            <div>
              <strong>{health.status === "online" ? "Systems operational" : health.status === "offline" ? "Service check failed" : "Checking service"}</strong>
              <small>{health.latency === null ? "Live monitoring" : `${health.latency} ms response`}</small>
            </div>
          </div>
          <button type="button" className="adm-sidebar-exit" onClick={handleExit}>
            <LogOut aria-hidden="true" />
            <span>Back to workspace</span>
          </button>
        </div>
      </aside>

      {adminSidebarOpen && (
        <button
          type="button"
          className="adm-sidebar-backdrop"
          onClick={() => setAdminSidebarOpen(false)}
          aria-label="Close admin navigation"
        />
      )}

      <div className="adm-main">
        <header className="adm-topbar">
          <div className="adm-topbar-heading">
            <button
              type="button"
              className="adm-icon-btn adm-mobile-menu"
              onClick={() => setAdminSidebarOpen((open) => !open)}
              aria-label={adminSidebarOpen ? "Close admin navigation" : "Open admin navigation"}
              aria-expanded={adminSidebarOpen}
              aria-controls="admin-sidebar"
            >
              {adminSidebarOpen ? <X /> : <Menu />}
            </button>
            <div>
              <p>{viewMeta.group}</p>
              <h1>{viewMeta.title}</h1>
            </div>
          </div>

          <label className="adm-global-search">
            <Search aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => {
                const nextSearch = event.target.value;
                setSearch(nextSearch);
                if (nextSearch.trim() && activeView !== "users") {
                  setFilter("All");
                  setActiveView("users");
                  setAdminSidebarOpen(false);
                }
              }}
              placeholder="Search users by name, email, or WhatsApp"
              aria-label="Global user search"
            />
            {search && (
              <button type="button" className="adm-search-clear" onClick={() => setSearch("")} aria-label="Clear user search">
                <X />
              </button>
            )}
          </label>

          <div className="adm-topbar-actions">
            <button
              type="button"
              className="adm-icon-btn adm-bell"
              onClick={() => openView("notifications")}
              aria-label={`Open notifications${pendingOrdersCount ? `, ${pendingOrdersCount} pending orders` : ""}`}
              title="Notifications"
            >
              <Bell />
              {(pendingOrdersCount > 0 || health.status === "offline") && (
                <span className="adm-bell-badge">{pendingOrdersCount > 0 ? pendingOrdersCount : "!"}</span>
              )}
            </button>
            {typeof toggleTheme === "function" && (
              <button
                type="button"
                className="adm-icon-btn"
                onClick={toggleTheme}
                aria-label={`Switch site appearance to ${theme === "dark" ? "light" : "dark"} mode`}
                title={`Site appearance: ${theme === "dark" ? "Dark" : "Light"}`}
              >
                {theme === "dark" ? <Sun /> : <Moon />}
              </button>
            )}
            <div className="adm-profile" ref={profileMenuRef}>
              <button
                type="button"
                className="adm-profile-trigger"
                onClick={() => setProfileMenuOpen((open) => !open)}
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
                aria-label="Open administrator menu"
              >
                <span className="adm-profile-avatar" aria-hidden="true">
                  {(profile?.displayName || profile?.email || "A").trim().charAt(0).toUpperCase()}
                </span>
                <span className="adm-profile-copy">
                  <strong>{profile?.displayName || "Administrator"}</strong>
                  <small>Administrator</small>
                </span>
                <ChevronDown className="adm-profile-chevron" aria-hidden="true" />
              </button>
              {profileMenuOpen && (
                <div className="adm-profile-menu" role="menu">
                  <div className="adm-profile-menu-head">
                    <strong>{profile?.displayName || "Administrator"}</strong>
                    <span>{profile?.email || "Admin account"}</span>
                  </div>
                  <button type="button" role="menuitem" onClick={handleExit}>
                    <LayoutDashboard aria-hidden="true" />
                    Back to workspace
                  </button>
                  <button type="button" role="menuitem" className="is-danger" onClick={handleSignOut}>
                    <LogOut aria-hidden="true" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="adm-main-content" id="admin-main-content" tabIndex={-1}>
          {actionNotice && activeView !== "users" && (
            <div className="adm-alert adm-alert-success" role="status">
              <CheckCircle2 aria-hidden="true" />
              <span>{actionNotice}</span>
              <button type="button" onClick={() => setActionNotice("")}>Dismiss</button>
            </div>
          )}
          {renderAdminView()}
        </main>
      </div>

      {roleConfirmation && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setRoleConfirmation(null);
        }}>
          <div className="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="role-title">
            <button type="button" className="icon-button modal-close" onClick={() => setRoleConfirmation(null)} aria-label="Close">
              <X className="icon" />
            </button>
            <div className="modal-symbol"><Shield /></div>
            <h2 id="role-title">{roleConfirmation.role === "admin" ? "Promote to admin?" : "Demote to user?"}</h2>
            <p>
              Change <strong>{roleConfirmation.user.displayName || roleConfirmation.user.email}</strong>
              {" "}to the {roleConfirmation.role === "admin" ? "administrator" : "standard user"} role?
            </p>
            <div className="modal-actions">
              <button type="button" className="button button-secondary" onClick={() => setRoleConfirmation(null)}>Cancel</button>
              <button type="button" className="button button-primary" onClick={changeRole}>Confirm change</button>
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
              type="button"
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
                type="button"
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
                type="button"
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

      <SupportPushBridge
        fbUser={fbUser}
        apiUrl={apiUrl}
        onOpenSupport={() => openView("messages")}
      />
    </div>
  );
}

function AdminStatCard({ icon, label, value, hint, loading = false, featured = false }) {
  return (
    <article className={`adm-kpi ${featured ? "is-featured" : ""}`} aria-busy={loading || undefined}>
      <div className="adm-kpi-top">
        <span className="adm-kpi-icon" aria-hidden="true">
          {loading ? <Loader2 className="spin" /> : icon}
        </span>
        <span className="adm-kpi-label">{label}</span>
      </div>
      <strong className="adm-kpi-value tabular">{value}</strong>
      <span className="adm-kpi-hint">{hint}</span>
    </article>
  );
}

function AdminPanelHeading({ eyebrow, title, description, action }) {
  return (
    <div className="adm-panel-heading">
      <div>
        {eyebrow && <p className="adm-kicker">{eyebrow}</p>}
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {action && <div className="adm-panel-heading-action">{action}</div>}
    </div>
  );
}

function AdminEmptyState({ icon, title, description }) {
  return (
    <div className="adm-empty">
      <span className="adm-empty-icon" aria-hidden="true">{icon}</span>
      <strong>{title}</strong>
      <p>{description}</p>
    </div>
  );
}

function AdminCheckRow({ label, detail, badge, tone = "neutral" }) {
  return (
    <div className="adm-check-row">
      <span className={`adm-check-dot is-${tone}`} aria-hidden="true" />
      <div className="adm-check-copy">
        <strong>{label}</strong>
        <span>{detail}</span>
      </div>
      <span className={`adm-pill is-${tone}`}>{badge}</span>
    </div>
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
