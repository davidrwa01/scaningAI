import { useEffect, useRef, useState } from "react";
import { Bot, Loader2, Send, X } from "lucide-react";
import { getFriendlyErrorMessage, logFrontendError } from "./errorHandling.js";
import { useSiteSettings } from "./SiteSettingsProvider.jsx";

const welcomeMessage = {
  role: "assistant",
  text: "Hi, I'm koraAi. Ask me about SMART-KORAFX accounts, subscriptions, payments, scanning, or platform features.",
};

export default function KodaAssistant({ fbUser, apiUrl }) {
  const { brand } = useSiteSettings();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([welcomeMessage]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: "end" });
  }, [messages, sending]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  const sendMessage = async (event) => {
    event.preventDefault();
    const question = input.trim();
    if (!question || sending) return;

    setSending(true);
    setError("");
    try {
      const token = await fbUser.getIdToken();
      const response = await fetch(`${apiUrl}/api/assistant`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          message: question,
          history: messages.slice(-8).map(({ role, text }) => ({ role, content: text })),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `koraAi request failed (${response.status}).`);

      setMessages((current) => [
        ...current,
        { role: "user", text: question },
        {
          role: "assistant",
          text: data.answer,
          supportLinks: Array.isArray(data.supportLinks) ? data.supportLinks : [],
        },
      ]);
      setInput("");
    } catch (requestError) {
      logFrontendError("kodaAi request failed", requestError);
      setError(getFriendlyErrorMessage(requestError, "We couldn't send your message. Please try again."));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={`koda-widget ${open ? "koda-open" : ""}`}>
      {open && (
        <section className="koda-panel" aria-label="kodaAi platform support">
          <header className="koda-header">
            <span className="koda-avatar"><Bot className="icon" /></span>
            <div className="koda-header-copy">
              <strong>koraAi</strong>
              <span>{brand.supportName}</span>
            </div>
            <button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label="Close kodaAi">
              <X className="icon" />
            </button>
          </header>

          <div className="koda-messages" aria-live="polite">
            {messages.map((message, index) => (
              <article className={`koda-message ${message.role}`} key={`${message.role}-${index}`}>
                <p>{message.text}</p>
                {message.supportLinks?.length > 0 && (
                  <nav className="koda-support-links" aria-label="SMART-KORAFX support links">
                    {message.supportLinks.map((link) => (
                      <a key={link.url} href={link.url} target="_blank" rel="noreferrer">
                        {link.label}
                      </a>
                    ))}
                  </nav>
                )}
              </article>
            ))}
            {sending && (
              <div className="koda-thinking" role="status">
                <Loader2 className="icon spin" /> koraAi is thinking…
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {error && <p className="koda-error" role="alert">{error}</p>}
          <form className="koda-form" onSubmit={sendMessage}>
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              maxLength={1000}
              placeholder="Ask about SMART-KORAFX…"
              aria-label="Ask kodaAi a platform question"
              disabled={sending}
            />
            <button type="submit" className="button button-primary koda-send" disabled={sending || !input.trim()} aria-label="Send message">
              {sending ? <Loader2 className="icon spin" /> : <Send className="icon" />}
            </button>
          </form>
          <p className="koda-scope-note">koraAi answers platform questions only.</p>
        </section>
      )}
      <button
        type="button"
        className="koda-launcher"
        onClick={() => setOpen((current) => !current)}
        aria-label={open ? "Close kodaAi assistant" : "Open kodaAi assistant"}
        aria-expanded={open}
      >
        {open ? <X className="icon" /> : <><Bot className="icon" /><span>kodaAi</span></>}
      </button>
    </div>
  );
}
