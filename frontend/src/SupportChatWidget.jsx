import { useEffect, useRef, useState } from "react";
import { BellRing, Loader2, MessageCircle, Send, X } from "lucide-react";
import { authenticatedJson } from "./apiClient.js";
import { TELEGRAM_CHANNEL_URL } from "./config.js";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";
import SupportPushBridge, { useSupportPushOptIn } from "./SupportPushBridge.jsx";

const SUPPORT_MAX_MESSAGE_LENGTH = 2000;
const EMPTY_STATE_MESSAGE = "Hi! Have a question about chart scanning, MTN MoMo, or Binance payments? Send us a message.";

function formatMessageTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export default function SupportChatWidget({ fbUser, apiUrl, raised = false }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const messagesEndRef = useRef(null);
  const pushOptIn = useSupportPushOptIn(fbUser, apiUrl);

  const openChat = () => {
    setError("");
    setUnreadCount(0);
    setOpen(true);
  };

  useEffect(() => {
    if (open) return undefined;
    if (!fbUser) return undefined;
    let cancelled = false;

    const pollUnread = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const data = await authenticatedJson(fbUser, `${apiUrl}/api/support/messages`, { force: true });
        if (!cancelled) setUnreadCount(Number(data?.unreadCount) || 0);
      } catch {
        // Unread badge polling is best-effort.
      }
    };

    void pollUnread();
    const interval = window.setInterval(pollUnread, 30_000);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void pollUnread();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [fbUser, apiUrl, open]);

  useEffect(() => {
    if (!open || !fbUser) return undefined;
    let cancelled = false;
    let inFlight = false;

    const loadMessages = async (initial) => {
      if (cancelled || inFlight) return;
      inFlight = true;
      if (initial) setLoading(true);
      try {
        const data = await authenticatedJson(
          fbUser,
          `${apiUrl}/api/support/messages?markRead=true`,
          { force: true }
        );
        if (cancelled) return;
        setMessages(Array.isArray(data?.messages) ? data.messages : []);
        setUnreadCount(0);
        setError("");
      } catch (requestError) {
        if (cancelled) return;
        if (initial) {
          logFrontendError("Support messages load failed", requestError);
          setError(getFriendlyErrorMessage(requestError, "Support messages could not be loaded. Please try again."));
        }
      } finally {
        inFlight = false;
        if (!cancelled && initial) setLoading(false);
      }
    };

    void loadMessages(true);
    const interval = window.setInterval(() => void loadMessages(false), 5_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [fbUser, apiUrl, open]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    messagesEndRef.current?.scrollIntoView({ block: "end" });
  }, [open, messages, loading, sending]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    const body = input.trim();
    if (!body || sending) return;

    setSending(true);
    setError("");
    try {
      const data = await authenticatedJson(fbUser, `${apiUrl}/api/support/messages`, {
        method: "POST",
        body: JSON.stringify({ body }),
        force: true,
      });
      if (data?.message) {
        setMessages((current) =>
          current.some((message) => message.id === data.message.id)
            ? current
            : [...current, data.message]
        );
      }
      setInput("");
    } catch (requestError) {
      logFrontendError("Support message send failed", requestError);
      setError(getFriendlyErrorMessage(requestError, "Your message could not be sent. Please try again."));
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <div className={`support-widget ${raised ? "is-raised" : ""} ${open ? "is-open" : ""}`}>
        {open && (
          <section className="support-panel" role="dialog" aria-label="SMART-KORAFX Assistant">
            <header className="support-header">
              <span className="support-header-icon" aria-hidden="true">
                <MessageCircle className="icon" />
              </span>
              <div className="support-header-copy">
                <strong>SMART-KORAFX Assistant</strong>
                <span>Message the admin team</span>
              </div>
              <button
                type="button"
                className="support-close"
                onClick={() => setOpen(false)}
                aria-label="Close support chat"
              >
                <X className="icon" />
              </button>
            </header>

            <a
              className="support-telegram-link"
              href={TELEGRAM_CHANNEL_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="support-telegram-icon" aria-hidden="true">
                <Send className="icon" />
              </span>
              <span className="support-telegram-copy">
                <strong>Join the SMARTKORA community</strong>
                <span>Announcements &amp; trade recaps on Telegram</span>
              </span>
              <span className="support-telegram-cta">Join →</span>
            </a>

            {pushOptIn.shouldShow && (
              <div className="support-push-bar">
                <button
                  type="button"
                  className="support-push-enable"
                  onClick={pushOptIn.enable}
                  disabled={pushOptIn.busy}
                >
                  {pushOptIn.busy ? <Loader2 className="icon spin" /> : <BellRing className="icon" />}
                  <span>
                    {pushOptIn.busy
                      ? "Enabling phone alerts..."
                      : pushOptIn.permissionDenied
                        ? "Allow alerts in browser settings"
                        : "Enable phone alerts"}
                  </span>
                </button>
                {pushOptIn.error && (
                  <p className="support-push-hint" role="alert">{pushOptIn.error}</p>
                )}
              </div>
            )}

            <div className="support-messages" aria-live="polite">
            {loading && messages.length === 0 ? (
              <div className="support-loading" role="status">
                <Loader2 className="icon spin" /> Loading messages...
              </div>
            ) : messages.length === 0 ? (
              <div className="support-empty">
                <span className="support-empty-icon" aria-hidden="true">
                  <MessageCircle />
                </span>
                <p>{EMPTY_STATE_MESSAGE}</p>
              </div>
            ) : (
              messages.map((message) => (
                <article
                  key={message.id}
                  className={`support-message ${message.senderRole === "admin" ? "is-admin" : "is-user"}`}
                >
                  <p>{message.body}</p>
                  <time dateTime={message.createdAt || undefined}>{formatMessageTime(message.createdAt)}</time>
                </article>
              ))
            )}
            {sending && (
              <div className="support-sending" role="status">
                <Loader2 className="icon spin" /> Sending...
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {error && <p className="support-error" role="alert">{error}</p>}

          <form className="support-form" onSubmit={handleSubmit}>
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              maxLength={SUPPORT_MAX_MESSAGE_LENGTH}
              placeholder="Write a message..."
              aria-label="Message the admin"
            />
            <button
              type="submit"
              className="support-send"
              disabled={sending || !input.trim()}
              aria-label="Send message"
            >
              {sending ? <Loader2 className="icon spin" /> : <Send className="icon" />}
              <span>Send</span>
            </button>
          </form>
        </section>
      )}

        <button
          type="button"
          className="support-launcher"
          onClick={() => (open ? setOpen(false) : openChat())}
          aria-label={open ? "Close support chat" : "Support / Message Admin"}
          aria-expanded={open}
        >
          {open ? <X className="icon" /> : <MessageCircle className="icon" />}
          <span>{open ? "Close support" : "Support / Message Admin"}</span>
          {!open && unreadCount > 0 && (
            <span className="support-unread-badge" aria-label={`${unreadCount} unread support messages`}>
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </button>
      </div>
      <SupportPushBridge fbUser={fbUser} apiUrl={apiUrl} onOpenSupport={openChat} />
    </>
  );
}
