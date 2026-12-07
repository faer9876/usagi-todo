import { getChatBaseUrl, wsUrlFromHttp } from './config.js';

const TOKEN_KEY = 'usagi-chat-token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request(path, options = {}) {
  const base = getChatBaseUrl();
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  }
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${base}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function login(loginId, password) {
  const data = await request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ login_id: loginId, password }),
  });
  setToken(data.token);
  return data;
}

export async function logout() {
  try {
    await request('/auth/logout', { method: 'POST', body: '{}' });
  } catch {
    /* ignore */
  }
  setToken('');
}

export async function getMe() {
  return request('/me');
}

export async function heartbeat() {
  return request('/presence/heartbeat', { method: 'POST', body: '{}' });
}

export async function listMessages(after) {
  const q = after ? `?after=${encodeURIComponent(after)}` : '';
  return request(`/messages${q}`);
}

export async function sendMessage({ body, kind, sticker_id, client_msg_id }) {
  return request('/messages', {
    method: 'POST',
    body: JSON.stringify({ body, kind, sticker_id, client_msg_id }),
  });
}

export async function markRead() {
  return request('/messages/read', { method: 'POST', body: '{}' });
}

export async function listStickers() {
  return request('/stickers');
}

export async function uploadSticker(file, label) {
  const form = new FormData();
  form.append('file', file);
  form.append('label', label || 'emoji');
  return request('/stickers', { method: 'POST', body: form });
}

export function connectSocket(onEvent) {
  const token = getToken();
  if (!token) return null;
  const url = wsUrlFromHttp(getChatBaseUrl(), token);
  const ws = new WebSocket(url);
  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      onEvent?.(msg.event, msg.payload);
    } catch {
      /* ignore */
    }
  });
  const ping = setInterval(() => {
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'ping' }));
  }, 20000);
  ws.addEventListener('close', () => clearInterval(ping));
  return ws;
}
