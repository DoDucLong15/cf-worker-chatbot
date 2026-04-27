import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "firebase/auth";
import type { FirebaseWebConfig } from "../lib/firebase";
import { useSession } from "../SessionContext";
import { apiDelete, apiGet, streamChat, type StreamEvt } from "../lib/api";

type Chat = {
  id: string;
  title: string;
  model: string;
  updatedAt: string;
};

type Msg = { id: string; role: "user" | "model"; text: string; createdAt: string };

type Model = { id: string; apiModelId: string; label: string; enabled: boolean };

export default function ChatPage({ cfg, user }: { cfg: FirebaseWebConfig; user: User }) {
  const { session, refresh } = useSession();
  const [models, setModels] = useState<Model[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [chatId, setChatId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [model, setModel] = useState<string>("gemini-2-flash");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const latestChatRef = useRef<string | undefined>(undefined);

  const token = useCallback(() => user.getIdToken(), [user]);

  const reloadMeta = useCallback(async () => {
    await refresh(true);
  }, [refresh]);

  useEffect(() => {
    if (!session) return;
    setModels(session.models as Model[]);
    setChats(session.chats as Chat[]);
  }, [session]);

  const loadMessages = useCallback(
    async (id: string) => {
      const t = await token();
      const r = (await apiGet(`/api/chats/${id}/messages`, t)) as { messages: Msg[] };
      setMessages(r.messages);
    },
    [token]
  );

  useEffect(() => {
    if (!chatId) {
      setMessages([]);
      return;
    }
    void loadMessages(chatId);
  }, [chatId, loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);

  const modelLabel = useMemo(() => {
    const m = models.find((x) => x.id === model);
    return m?.label ?? model;
  }, [models, model]);

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    setErr(null);
    setBusy(true);
    setInput("");
    const optimistic: Msg = {
      id: `tmp-${Date.now()}`,
      role: "user",
      text,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);
    let acc = "";
    try {
      const t = await token();
      await streamChat(
        t,
        { chatId, model, message: text },
        (e: StreamEvt) => {
          if (e.type === "meta") {
            latestChatRef.current = e.chatId;
            setChatId(e.chatId);
          }
          if (e.type === "delta") {
            acc += e.text;
            setMessages((prev) => {
              const base = prev.filter((m) => m.id !== "streaming");
              const tail: Msg = {
                id: "streaming",
                role: "model",
                text: acc,
                createdAt: new Date().toISOString(),
              };
              return [...base, tail];
            });
          }
          if (e.type === "done") {
            latestChatRef.current = e.chatId;
            setChatId(e.chatId);
          }
          if (e.type === "error") {
            setErr(e.message);
          }
        }
      );
      const cid = latestChatRef.current;
      if (cid) {
        setChatId(cid);
        await loadMessages(cid);
      }
      await reloadMeta();
    } catch (e) {
      setErr(String(e));
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id && m.id !== "streaming"));
    } finally {
      setBusy(false);
    }
  }

  async function newChat() {
    setChatId(undefined);
    setMessages([]);
    setErr(null);
  }

  async function removeChat(id: string) {
    const t = await token();
    await apiDelete(`/api/chats/${id}`, t);
    if (chatId === id) await newChat();
    await reloadMeta();
  }

  return (
    <div className="chat-page">
      <div className="chat-layout">
      <aside className="sidebar">
        <div className="sidebar-head">
          <button className="btn btn-primary" type="button" onClick={() => void newChat()}>
            + New chat
          </button>
        </div>
        <div className="chat-list">
          {chats.map((c) => (
            <div
              key={c.id}
              className={`chat-item ${c.id === chatId ? "active" : ""}`}
              role="button"
              tabIndex={0}
              onClick={() => setChatId(c.id)}
              onKeyDown={(ev) => ev.key === "Enter" && setChatId(c.id)}
            >
              <div style={{ fontWeight: 600 }}>{c.title || "Untitled"}</div>
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                {c.model} ·{" "}
                <button
                  type="button"
                  className="btn"
                  style={{ padding: "2px 8px", fontSize: 12 }}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    void removeChat(c.id);
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
          {chats.length === 0 ? <div className="muted" style={{ padding: 10 }}>No chats yet.</div> : null}
        </div>
      </aside>

      <section className="pane">
        <div className="pane-head">
          <span className="pill">{chatId ? `Chat: ${chatId.slice(0, 8)}…` : "New chat"}</span>
          <span className="pill">{modelLabel}</span>
          <select className="input" style={{ maxWidth: 320 }} value={model} onChange={(e) => setModel(e.target.value)}>
            {models.map((m) => (
              <option key={m.id} value={m.id} disabled={!m.enabled}>
                {m.label} {!m.enabled ? "(off)" : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="messages">
          {messages.map((m) => (
            <div key={m.id} className={`bubble ${m.role === "user" ? "user" : "model"}`}>
              {m.text}
            </div>
          ))}
          <div ref={bottomRef} />
        </div>

        <div className="composer">
          {err ? (
            <div style={{ color: "var(--danger)", fontSize: 13 }}>{err}</div>
          ) : (
            <div className="muted">Message · {modelLabel}</div>
          )}
          <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder="Type a message…" />
          <div className="row">
            <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void send()}>
              {busy ? "Generating…" : "Send"}
            </button>
            <span className="muted">{cfg.projectId}</span>
          </div>
        </div>
      </section>
      </div>
    </div>
  );
}
