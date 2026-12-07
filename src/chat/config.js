export const DEFAULT_CHAT_URL = 'https://ybkim.anymate.co.kr/usagi-chat';

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host === '::1' || host.endsWith('.local')) return true;
  if (host === '0.0.0.0' || host === '127.0.0.1') return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  return false;
}

/** Reject LAN/localhost URLs so remote PCs always use the public HTTPS proxy. */
export function normalizeChatBaseUrl(raw) {
  const fallback = DEFAULT_CHAT_URL;
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return fallback;
  try {
    const withProto = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    const u = new URL(withProto);
    if (isPrivateOrLocalHost(u.hostname)) return fallback;
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return fallback;
    let pathname = u.pathname.replace(/\/$/, '') || '';
    // Public host without /usagi-chat would 404 on /stickers, /messages, etc.
    if (u.hostname === 'ybkim.anymate.co.kr' && pathname !== '/usagi-chat') {
      pathname = '/usagi-chat';
    }
    if (!pathname) return fallback;
    return `${u.origin}${pathname}`;
  } catch {
    return fallback;
  }
}

export function getChatBaseUrl() {
  const fromEnv = import.meta.env?.VITE_CHAT_URL;
  if (typeof fromEnv === 'string' && fromEnv.trim()) {
    return normalizeChatBaseUrl(fromEnv);
  }
  try {
    const saved = localStorage.getItem('usagi-chat-url');
    const normalized = normalizeChatBaseUrl(saved);
    if (saved && saved.trim().replace(/\/$/, '') !== normalized) {
      localStorage.setItem('usagi-chat-url', normalized);
    }
    return normalized;
  } catch {
    /* ignore */
  }
  return DEFAULT_CHAT_URL;
}

export function wsUrlFromHttp(base, token) {
  const root = new URL(normalizeChatBaseUrl(base));
  const u = new URL(root.href);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = `${root.pathname.replace(/\/$/, '')}/ws`;
  u.search = `token=${encodeURIComponent(token)}`;
  return u.toString();
}
