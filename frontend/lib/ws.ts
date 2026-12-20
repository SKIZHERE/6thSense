export function getWsUrl(): string {
  const env = process.env.NEXT_PUBLIC_WS_URL;
  if (env && env.trim()) return env.trim();
  if (typeof window !== "undefined") {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const host = window.location.host;
    // In local dev (frontend on 3000) talk to local backend directly.
    if (host.includes("localhost:3000") || host.includes("127.0.0.1:3000")) {
      return `${proto}//${window.location.hostname}:8000/ws/transcribe`;
    }
    // On Vercel, route through the same domain to the backend service rewrite.
    return `${proto}//${host}/api/ws/transcribe`;
  }
  return "ws://127.0.0.1:8000/ws/transcribe";
}
