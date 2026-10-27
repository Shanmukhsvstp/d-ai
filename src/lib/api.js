export const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export const getToken = () =>
  typeof window !== "undefined" ? localStorage.getItem("token") : null;
export const setToken = (t) => localStorage.setItem("token", t);
export const clearToken = () => localStorage.removeItem("token");

export async function apiFetch(path, options = {}) {
  const token = getToken();
  return fetch(`${API}/api${path}`, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
}