import { getChatBaseUrl, wsUrlFromHttp } from './config.js';

const TOKEN_KEY = 'usagi-chat-token';
const bridge = window.usagiTodo;

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request(path, options = {}) {
  const method = options.method || 'GET';
  const token = getToken();

  if (bridge?.chatRequest && !(options.body instanceof FormData)) {
    const result = await bridge.chatRequest({
      path,
      method,
      token,
      jsonBody:
        typeof options.body === 'string'
          ? options.body
          : options.body
            ? JSON.stringify(options.body)
            : method === 'GET' || method === 'HEAD'
              ? null
              : '{}',
    });
    if (!result?.ok) {
      const err = new Error(result?.error || `HTTP ${result?.status || 0}`);
      err.status = result?.status;
      throw err;
    }
    return result.data;
  }

  const base = getChatBaseUrl();
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  }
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

export async function listUsers() {
  return request('/users');
}

export async function createUser({ login_id, password, display_name }) {
  return request('/admin/users', {
    method: 'POST',
    body: JSON.stringify({ login_id, password, display_name }),
  });
}

export async function changePassword({ current_password, new_password }) {
  return request('/auth/password', {
    method: 'POST',
    body: JSON.stringify({ current_password, new_password }),
  });
}

export async function listInbox(after) {
  const params = new URLSearchParams();
  if (after) params.set('after', after);
  const q = params.toString();
  return request(`/messages/inbox${q ? `?${q}` : ''}`);
}

export async function heartbeat() {
  return request('/presence/heartbeat', { method: 'POST', body: '{}' });
}

export async function listMessages(peerId, after) {
  const params = new URLSearchParams({ peer_id: peerId });
  if (after) params.set('after', after);
  return request(`/messages?${params.toString()}`);
}

export async function sendMessage({ peer_id, body, kind, sticker_id, file_id, client_msg_id }) {
  return request('/messages', {
    method: 'POST',
    body: JSON.stringify({ peer_id, body, kind, sticker_id, file_id, client_msg_id }),
  });
}

export async function markRead(peerId) {
  return request('/messages/read', {
    method: 'POST',
    body: JSON.stringify({ peer_id: peerId }),
  });
}

export async function listStickers() {
  return request('/stickers');
}

export async function uploadSticker(file, label) {
  if (bridge?.chatUploadSticker) {
    const buf = await file.arrayBuffer();
    const result = await bridge.chatUploadSticker({
      token: getToken(),
      filename: file.name || 'sticker.png',
      mime: file.type || 'image/png',
      bytes: Array.from(new Uint8Array(buf)),
      label: label || 'emoji',
    });
    if (!result?.ok) throw new Error(result?.error || 'upload failed');
    return result.data;
  }
  const form = new FormData();
  form.append('file', file);
  form.append('label', label || 'emoji');
  return request('/stickers', { method: 'POST', body: form });
}

export async function uploadMedia(file, { peer_id, media_kind } = {}) {
  if (bridge?.chatUploadMedia) {
    const buf = await file.arrayBuffer();
    const result = await bridge.chatUploadMedia({
      token: getToken(),
      filename: file.name || 'file',
      mime: file.type || 'application/octet-stream',
      bytes: Array.from(new Uint8Array(buf)),
      peer_id,
      media_kind,
    });
    if (!result?.ok) throw new Error(result?.error || 'upload failed');
    return result.data;
  }
  const form = new FormData();
  form.append('file', file);
  form.append('peer_id', peer_id);
  if (media_kind) form.append('media_kind', media_kind);
  form.append('name', file.name || 'file');
  form.append('client_msg_id', crypto.randomUUID?.() || `c-${Date.now()}`);

  const base = getChatBaseUrl();
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}/media`, { method: 'POST', headers, body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export function connectSocket(onEvent) {
  const token = getToken();
  if (!token) return { close() {} };

  if (bridge?.chatSocketConnect) {
    let unsub = null;
    bridge.chatSocketConnect(token).catch(() => {});
    if (bridge.onChatEvent) {
      unsub = bridge.onChatEvent((msg) => {
        if (msg?.event) onEvent?.(msg.event, msg.payload);
      });
    }
    return {
      close() {
        unsub?.();
        bridge.chatSocketDisconnect?.();
      },
    };
  }

  try {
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
  } catch {
    return { close() {} };
  }
}
