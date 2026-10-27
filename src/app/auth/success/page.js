"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, setToken } from "@/lib/api";

export default function AuthSuccess() {
  const router = useRouter();

  useEffect(() => {
    (async () => {
      try {
        // Backend stored the JWT in the session cookie; fetch it once and keep it locally
        const res = await apiFetch("/user/current");
        const data = await res.json();
        if (data?.token) {
          setToken(data.token);
          router.replace("/chat");
          return;
        }
      } catch (e) {}
      router.replace("/auth/error?msg=Could not complete login");
    })();
  }, [router]);

  return <p style={{ padding: 40 }}>Signing you in...</p>;
}