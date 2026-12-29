import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, BellRing, Loader2, MessageCircle, RefreshCw, Search, Send } from "lucide-react";
import { authenticatedJson } from "./apiClient.js";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";
import { useSupportPushOptIn } from "./SupportPushBridge.jsx";

const SUPPORT_MAX_MESSAGE_LENGTH = 2000;
const QUICK_REPLIES = [
  {
    label: "Check Billing",
    text: "Please check the Plans & Billing tab in your dashboard for your current subscription status.",
  },
  {
    label: "Payment received",
    text: "Payment received. We are reviewing it and will update your subscription access shortly.",
  },
];

function formatSupportTimestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function getSubscriptionBadge(conversation) {
  if (!conversation) return { label: "No plan", tone: "none" };
  if (conversation.subscriptionStatus === "active") return { label: "Active", tone: "active" };
  if (conversation.subscriptionStatus === "expired") return { label: "Expired", tone: "expired" };
  if (Number(conversation.trialScansRemaining) > 0 && !conversation.hasUsedTrialScan) {
    return { label: "Trial", tone: "trial" };
  }
  return { label: "No plan", tone: "none" };
}

export default function AdminSupportInbox({ fbUser, apiUrl, onUnreadChange }) {
  const [conversations, setConversations] = useState([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [messages, setMessages] = useState([]);
  const [activeConversation, setActiveConversation] = useState(null);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [error, setError] = useState("");
  const [threadError, setThreadError] = useState("");
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState(null);

  const selectedIdRef = useRef("");
  const conversationsRef = useRef([]);
  const messagesEndRef = useRef(null);
  const replyInputRef = useRef(null);
  const pushOptIn = useSupportPushOptIn(fbUser, apiUrl);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    onUnreadChange?.(totalUnread);
  }, [totalUnread, onUnreadChange]);

  useEffect(() => {
    const timer = setTimeout(() => setAppliedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const loadConversations = useCallback(async ({ silent = false, query = appliedSearch } = {}) => {
    if (!silent) setLoadingConversations(true);
    try {
      const suffix = query ? `?q=${encodeURIComponent(query)}` : "";
      const data = await authenticatedJson(
        fbUser,
        `${apiUrl}/api/admin/support/conversations${suffix}`,
        { force: true }
      );
      const list = Array.isArray(data?.conversations) ? data.conversations : [];
      conversationsRef.current = list;
      setConversations(list);
      setTotalUnread(Number(data?.totalUnread) || 0);
      setError("");
      setLastSyncAt(new Date().toISOString());

      const currentSelected = selectedIdRef.current;
      const match = currentSelected
        ? list.find((conversation) => conversation.id === currentSelected)
        : null;
      if (match) {
        setActiveConversation((current) =>
          current && current.id === match.id ? { ...current, ...match } : current || match
        );
      } else if (list.length) {
        selectedIdRef.current = list[0].id;
        setSelectedId(list[0].id);
      } else if (currentSelected) {
        selectedIdRef.current = "";
        setSelectedId("");
        setActiveConversation(null);
        setMessages([]);
      }
    } catch (requestError) {
      if (!silent) {
        logFrontendError("Admin support conversations load failed", requestError);
        setError(getFriendlyErrorMessage(requestError, "Support conversations could not be loaded. Please try again."));
      }
    } finally {
      if (!silent) setLoadingConversations(false);
    }
  }, [fbUser, apiUrl, appliedSearch]);

  const loadMessages = useCallback(async (conversationId, { silent = false } = {}) => {
    if (!conversationId) {
      setMessages([]);
      setActiveConversation(null);
      return;
    }
    if (!silent) setLoadingMessages(true);
    try {
      const data = await authenticatedJson(
        fbUser,
        `${apiUrl}/api/admin/support/conversations/${encodeURIComponent(conversationId)}/messages`,
        { force: true }
      );
      if (selectedIdRef.current !== conversationId) return;
      setMessages(Array.isArray(data?.messages) ? data.messages : []);
      if (data?.conversation) setActiveConversation(data.conversation);
      setThreadError("");

      const localUnread = Number(
        conversationsRef.current.find((conversation) => conversation.id === conversationId)?.unreadForAdmin
      ) || 0;
      if (localUnread > 0) {
        setConversations((current) => {
          const next = current.map((conversation) =>
            conversation.id === conversationId
              ? { ...conversation, unreadForAdmin: 0 }
              : conversation
          );
          conversationsRef.current = next;
          return next;
        });
        setTotalUnread((current) => Math.max(0, current - localUnread));
      }
    } catch (requestError) {
      if (!silent && selectedIdRef.current === conversationId) {
        logFrontendError("Admin support thread load failed", requestError);
        setThreadError(getFriendlyErrorMessage(requestError, "This support conversation could not be loaded. Please try again."));
      }
    } finally {
      if (!silent) setLoadingMessages(false);
    }
  }, [fbUser, apiUrl]);

  useEffect(() => {
    void loadConversations({ silent: false });
  }, [loadConversations]);

  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      setActiveConversation(null);
      return;
    }
    setReply("");
    setThreadError("");
    void loadMessages(selectedId, { silent: false });
  }, [selectedId, loadMessages]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const activeId = selectedIdRef.current;
      if (activeId) void loadMessages(activeId, { silent: true });
      void loadConversations({ silent: true });
    }, 5_000);
    return () => window.clearInterval(interval);
  }, [loadMessages, loadConversations]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: "end" });
  }, [messages, selectedId, loadingMessages]);

  const refreshInbox = async () => {
    const activeId = selectedIdRef.current;
    await Promise.all([
      loadConversations({ silent: false }),
      activeId ? loadMessages(activeId, { silent: false }) : Promise.resolve(),
    ]);
  };

  const submitReply = async (event) => {
    event?.preventDefault?.();
    const body = reply.trim();
    const conversationId = selectedIdRef.current;
    if (!body || !conversationId || sending) return;

    setSending(true);
    setThreadError("");
    try {
      const data = await authenticatedJson(
        fbUser,
        `${apiUrl}/api/admin/support/conversations/${encodeURIComponent(conversationId)}/reply`,
        { method: "POST", body: JSON.stringify({ body }), force: true }
      );
      if (data?.message) {
        setMessages((current) =>
          current.some((message) => message.id === data.message.id)
            ? current
            : [...current, data.message]
        );
      }
      setReply("");
      await loadConversations({ silent: true });
    } catch (requestError) {
      logFrontendError("Admin support reply send failed", requestError);
      setThreadError(getFriendlyErrorMessage(requestError, "Your reply could not be sent. Please try again."));
    } finally {
      setSending(false);
    }
  };

  const insertQuickReply = (text) => {
    setReply(text);
    window.requestAnimationFrame(() => replyInputRef.current?.focus());
  };

  const selectedBadge = getSubscriptionBadge(activeConversation);

  return (
    <div className="adm-support-inbox">
      {error && (
        <div className="adm-alert" role="alert">
          <AlertTriangle />
          <span>{error}</span>
          <button type="button" className="adm-alert-dismiss" onClick={() => setError("")}>Dismiss</button>
        </div>
      )}

      <div className="adm-support-grid">
        <aside className="adm-panel adm-support-list-pane" aria-label="Support conversations">
          <div className="adm-support-pane-head">
            <div>
              <p className="adm-kicker"><span />Support inbox</p>
              <h2>Conversations</h2>
            </div>
            <div className="adm-support-head-actions">
              <span className="adm-support-unread-total">{totalUnread} unread</span>
              {pushOptIn.shouldShow && (
                <button
                  type="button"
                  className="adm-icon-btn adm-support-push-btn"
                  onClick={pushOptIn.enable}
                  disabled={pushOptIn.busy}
                  aria-label={pushOptIn.permissionDenied ? "Phone alerts blocked in browser settings" : "Enable phone alerts"}
                  title={pushOptIn.error || (
                    pushOptIn.permissionDenied
                      ? "Phone alerts are blocked in browser settings"
                      : "Enable phone alerts for new support messages"
                  )}
                >
                  {pushOptIn.busy ? <Loader2 className="spin" /> : <BellRing />}
                </button>
              )}
              <button
                type="button"
                className="adm-icon-btn"
                onClick={refreshInbox}
                aria-label="Refresh support inbox"
                title="Refresh support inbox"
              >
                <RefreshCw />
              </button>
            </div>
          </div>

          <label className="adm-support-search">
            <Search aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              maxLength={120}
              placeholder="Search by name or email"
              aria-label="Search support conversations"
            />
          </label>

          {loadingConversations && conversations.length === 0 ? (
            <div className="adm-support-loading" role="status">
              <Loader2 className="spin" /> Loading conversations...
            </div>
          ) : conversations.length === 0 ? (
            <div className="adm-support-empty adm-support-empty-compact">
              <MessageCircle />
              <strong>{appliedSearch ? "No matching conversations" : "No support messages yet"}</strong>
              <p>
                {appliedSearch
                  ? "Try a different name or email address."
                  : "User messages will appear here as soon as they write in."}
              </p>
            </div>
          ) : (
            <div className="adm-support-list">
              {conversations.map((conversation) => {
                const badge = getSubscriptionBadge(conversation);
                const active = conversation.id === selectedId;
                const unread = Number(conversation.unreadForAdmin) || 0;
                return (
                  <button
                    type="button"
                    key={conversation.id}
                    className={`adm-support-row ${active ? "is-active" : ""} ${unread > 0 ? "is-unread" : ""}`}
                    onClick={() => setSelectedId(conversation.id)}
                  >
                    <span className="adm-support-row-top">
                      <span className="adm-support-row-identity">
                        <strong>{conversation.userName || "Trader"}</strong>
                        <small>{conversation.userEmail || "No email on file"}</small>
                      </span>
                      <time dateTime={conversation.lastMessageAt || undefined}>
                        {formatSupportTimestamp(conversation.lastMessageAt)}
                      </time>
                    </span>
                    <span className="adm-support-row-bottom">
                      <span className={`adm-support-plan-badge is-${badge.tone}`}>
                        {badge.label}
                        {badge.tone === "trial" && (
                          <em>{conversation.trialScansRemaining} left</em>
                        )}
                      </span>
                      <span className="adm-support-preview">
                        {conversation.lastMessagePreview || "No messages yet"}
                      </span>
                      {unread > 0 && (
                        <span className="adm-support-row-unread" aria-label={`${unread} unread`}>
                          {unread > 99 ? "99+" : unread}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        <section className="adm-panel adm-support-thread-pane" aria-label="Active support chat">
          {!selectedId || (!activeConversation && !loadingMessages) ? (
            <div className="adm-support-empty">
              <span className="adm-support-empty-icon"><MessageCircle /></span>
              <strong>Select a conversation</strong>
              <p>Choose a user from the inbox to read their messages and reply directly.</p>
            </div>
          ) : (
            <>
              <header className="adm-support-thread-head">
                <div className="adm-support-thread-identity">
                  <span className="adm-support-avatar" aria-hidden="true">
                    {(activeConversation?.userName || activeConversation?.userEmail || "U").trim().charAt(0).toUpperCase()}
                  </span>
                  <div>
                    <strong>{activeConversation?.userName || "Trader"}</strong>
                    <small>{activeConversation?.userEmail || "No email on file"}</small>
                  </div>
                </div>
                <div className="adm-support-thread-meta">
                  <span className={`adm-support-plan-badge is-${selectedBadge.tone}`}>
                    {selectedBadge.label}
                    {selectedBadge.tone === "trial" && (
                      <em>{activeConversation?.trialScansRemaining ?? 0} left</em>
                    )}
                  </span>
                  <small>Auto-refreshes every 5s{lastSyncAt ? ` · ${formatSupportTimestamp(lastSyncAt)}` : ""}</small>
                </div>
              </header>

              {threadError && (
                <div className="adm-alert" role="alert">
                  <AlertTriangle />
                  <span>{threadError}</span>
                </div>
              )}

              <div className="adm-support-thread-messages" aria-live="polite">
                {loadingMessages && messages.length === 0 ? (
                  <div className="adm-support-loading" role="status">
                    <Loader2 className="spin" /> Loading messages...
                  </div>
                ) : messages.length === 0 ? (
                  <div className="adm-support-empty adm-support-empty-compact">
                    <MessageCircle />
                    <strong>No messages in this thread</strong>
                    <p>Send the first reply below.</p>
                  </div>
                ) : (
                  messages.map((message) => {
                    const isAdmin = message.senderRole === "admin";
                    return (
                      <article
                        key={message.id}
                        className={`adm-support-message ${isAdmin ? "is-admin" : "is-user"}`}
                      >
                        <span className="adm-support-message-role">{isAdmin ? "Admin" : "User"}</span>
                        <p>{message.body}</p>
                        <time dateTime={message.createdAt || undefined}>
                          {formatSupportTimestamp(message.createdAt)}
                        </time>
                      </article>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              <div className="adm-support-quick-replies" aria-label="Quick replies">
                <span>Quick insert</span>
                {QUICK_REPLIES.map((quickReply) => (
                  <button
                    type="button"
                    key={quickReply.label}
                    onClick={() => insertQuickReply(quickReply.text)}
                    disabled={sending}
                  >
                    {quickReply.label}
                  </button>
                ))}
              </div>

              <form className="adm-support-reply-form" onSubmit={submitReply}>
                <textarea
                  ref={replyInputRef}
                  value={reply}
                  onChange={(event) => setReply(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void submitReply();
                    }
                  }}
                  maxLength={SUPPORT_MAX_MESSAGE_LENGTH}
                  rows={2}
                  placeholder="Write a reply..."
                  aria-label="Reply to user"
                />
                <button
                  type="submit"
                  className="adm-btn adm-btn-primary adm-support-send-btn"
                  disabled={sending || !reply.trim()}
                >
                  {sending ? <Loader2 className="spin" /> : <Send />}
                  Send reply
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
