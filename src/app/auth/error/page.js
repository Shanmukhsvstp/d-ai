"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";

function ErrorContent() {
  const msg = useSearchParams().get("msg") || "Something went wrong";
  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12 }}>
      <h2 style={{ color: "#ff6b6b" }}>Login failed</h2>
      <p>{msg}</p>
      <Link href="/" style={{ color: "#6ea8ff" }}>Back to login</Link>
    </div>
  );
}

export default function AuthError() {
  return (
    <Suspense fallback={null}>
      <ErrorContent />
    </Suspense>
  );
}