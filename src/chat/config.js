const DEFAULT_CHAT_URL = 'http://192.168.0.55:8787';

export function getChatBaseUrl() {
  const fromEnv = import.meta.env?.VITE_CHAT_URL;
  if (typeof fromEnv === 'string' && fromEnv.trim()) {
    return fromEnv.trim().replace(/\/$/, '');
  }
  try {
    const saved = localStorage.getItem('usagi-chat-url');
    if (saved && saved.trim()) return saved.trim().replace(/\/$/, '');
  } catch {
    /* ignore */
  }
  return DEFAULT_CHAT_URL;
}

export function wsUrlFromHttp(base, token) {
  const u = new URL(base);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = '/ws';
  u.search = `token=${encodeURIComponent(token)}`;
  return u.toString();
}
