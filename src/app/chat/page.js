"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { API, apiFetch, clearToken, getToken } from "@/lib/api";

const s = {
  page: { height: "100vh", display: "flex", flexDirection: "column", maxWidth: 800, margin: "0 auto" },
  header: { display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", borderBottom: "1px solid #2a2e37" },
  user: { display: "flex", alignItems: "center", gap: 10 },
  avatar: { width: 32, height: 32, borderRadius: "50%" },
  logout: { background: "#2a2e37", color: "#e8e8e8", border: "none", padding: "8px 14px", borderRadius: 6, cursor: "pointer" },
  messages: { flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 10 },
  userMsg: { alignSelf: "flex-end", background: "#3b6cff", padding: "10px 14px", borderRadius: 12, maxWidth: "75%", whiteSpace: "pre-wrap" },
  botMsg: { alignSelf: "flex-start", background: "#1a1d24", padding: "10px 14px", borderRadius: 12, maxWidth: "75%", whiteSpace: "pre-wrap" },
  form: { display: "flex", gap: 8, padding: 16, borderTop: "1px solid #2a2e37" },
  input: { flex: 1, padding: 12, borderRadius: 8, border: "1px solid #2a2e37", background: "#1a1d24", color: "#e8e8e8", fontSize: 15 },
  send: { padding: "0 20px", borderRadius: 8, border: "none", background: "#3b6cff", color: "#fff", cursor: "pointer", fontSize: 15 },
};

// The agent's response shape isn't known, so handle the common cases
function extractReply(data) {
  if (typeof data === "string") return data;
  const text = data?.response ?? data?.reply ?? data?.message ?? data?.answer ?? data?.content;
  if (typeof text === "string") return text;
  return JSON.stringify(data, null, 2);
}

export default function Chat() {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const bottomRef = useRef(null);
  const historyStart = useRef(0);

  useEffect(() => {
    if (!getToken()) {
      router.replace("/");
      return;
    }
    (async () => {
      try {
        const res = await apiFetch("/user/profile");
        if (!res.ok) throw new Error();
        setUser(await res.json());
      } catch {
        clearToken();
        router.replace("/");
      }
    })();
  }, [router]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  async function send(e) {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt || loading) return;

    const history = messages
      .slice(historyStart.current)
      .map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.text }));

    const n = messages.length; // length before adding this exchange

    setMessages((m) => [...m, { role: "user", text: prompt }]);
    setInput("");
    setLoading(true);

    try {
      const res = await apiFetch("/agent/chat", {
        method: "POST",
        body: JSON.stringify({ prompt, history }),
      });
      if (res.status === 401) {
        clearToken();
        router.replace("/");
        return;
      }
      const data = await res.json();
      if (res.ok && data?.session_ended) historyStart.current = n + 2;
      const text = res.ok ? extractReply(data) : `Error: ${data?.detail ? JSON.stringify(data.detail) : res.status}`;
      setMessages((m) => [...m, { role: "bot", text }]);
    } catch {
      setMessages((m) => [...m, { role: "bot", text: "Network error, try again." }]);
    } finally {
      setLoading(false);
    }
  }

  function logout() {
    clearToken();
    window.location.href = `${API}/api/auth/logout`; // clears backend session cookie, then redirects back
  }

  if (!user) return <p style={{ padding: 40 }}>Loading...</p>;

  return (
    <div style={s.page}>
      <div style={s.header}>
        <div style={s.user}>
          {user.profile_picture && <img src={user.profile_picture} alt="" style={s.avatar} referrerPolicy="no-referrer" />}
          <span>{user.display_name}</span>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {user.admin && <button style={s.logout} onClick={() => router.push("/playground")}>Database playground</button>}
          <button style={s.logout} onClick={logout}>Logout</button>
        </div>
      </div>

      <div style={s.messages}>
        {messages.length === 0 && <p style={{ opacity: 0.5, textAlign: "center" }}>Ask the agent something...</p>}
        {messages.map((m, i) => (
          <div key={i} style={m.role === "user" ? s.userMsg : s.botMsg}>{m.text}</div>
        ))}
        {loading && <div style={s.botMsg}>Thinking...</div>}
        <div ref={bottomRef} />
      </div>

      <form style={s.form} onSubmit={send}>
        <input
          style={s.input}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={2000}
          placeholder="Type your message..."
        />
        <button style={s.send} disabled={loading}>Send</button>
      </form>
    </div>
  );
}