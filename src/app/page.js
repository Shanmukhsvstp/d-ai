"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { API, getToken } from "@/lib/api";

const s = {
  wrap: { minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" },
  card: { background: "#1a1d24", padding: 40, borderRadius: 12, textAlign: "center", width: 320 },
  btn: { marginTop: 20, padding: "12px 20px", fontSize: 16, borderRadius: 8, border: "none", background: "#fff", color: "#222", cursor: "pointer", width: "100%" },
};

export default function Home() {
  const router = useRouter();

  useEffect(() => {
    if (getToken()) router.replace("/chat");
  }, [router]);

  return (
    <div style={s.wrap}>
      <div style={s.card}>
        <h1 style={{ margin: 0 }}>D-AI</h1>
        <p style={{ opacity: 0.7 }}>Sign in with your college Google account</p>
        <button style={s.btn} onClick={() => (window.location.href = `${API}/api/auth/`)}>
          Continue with Google
        </button>
      </div>
    </div>
  );
}