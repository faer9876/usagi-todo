import { getChatBaseUrl, wsUrlFromHttp } from './config.js';

const TOKEN_KEY = 'usagi-chat-token';
const TOKEN_SESSION_KEY = 'usagi-chat-token-session';
const AUTO_LOGIN_KEY = 'usagi-auto-login';
const REMEMBER_ID_KEY = 'usagi-remember-login-id';
const bridge = window.usagiTodo;

export function isAutoLoginEnabled() {
  try {
    const v = localStorage.getItem(AUTO_LOGIN_KEY);
    return v !== '0';
  } catch {
    return true;
  }
}

export function setAutoLoginEnabled(enabled) {
  try {
    localStorage.setItem(AUTO_LOGIN_KEY, enabled ? '1' : '0');
  } catch {
    /* ignore */
  }
  if (!enabled) {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* ignore */
    }
  } else {
    // promote session token to persistent when enabling
    try {
      const sessionTok = sessionStorage.getItem(TOKEN_SESSION_KEY);
      if (sessionTok && !localStorage.getItem(TOKEN_KEY)) {
        localStorage.setItem(TOKEN_KEY, sessionTok);
        sessionStorage.removeItem(TOKEN_SESSION_KEY);
      }
    } catch {
      /* ignore */
    }
  }
  return isAutoLoginEnabled();
}

export function getRememberedLoginId() {
  try {
    return localStorage.getItem(REMEMBER_ID_KEY) || '';
  } catch {
    return '';
  }
}

export function setRememberedLoginId(loginId) {
  try {
    const id = String(loginId || '').trim();
    if (id) localStorage.setItem(REMEMBER_ID_KEY, id);
    else localStorage.removeItem(REMEMBER_ID_KEY);
  } catch {
    /* ignore */
  }
}

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_SESSION_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token, { persist } = {}) {
  const keep = typeof persist === 'boolean' ? persist : isAutoLoginEnabled();
  try {
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_SESSION_KEY);
    if (!token) return;
    if (keep) localStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.setItem(TOKEN_SESSION_KEY, token);
  } catch {
    /* ignore */
  }
}

async function requestDirect(path, options = {}) {
  const method = options.method || 'GET';
  const token = getToken();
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

async function request(path, options = {}) {
  const method = options.method || 'GET';
  const token = getToken();

  if (bridge?.chatRequest && !(options.body instanceof FormData)) {
    try {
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
        // status 0 = main-process network failure; retry via Chromium renderer fetch
        if (!result?.status) {
          return await requestDirect(path, options);
        }
        const err = new Error(result?.error || `HTTP ${result?.status || 0}`);
        err.status = result?.status;
        throw err;
      }
      return result.data;
    } catch (err) {
      if (err?.status) throw err;
      return await requestDirect(path, options);
    }
  }

  return requestDirect(path, options);
}

export async function login(loginId, password, { persist } = {}) {
  const data = await request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ login_id: loginId, password }),
  });
  const keep = typeof persist === 'boolean' ? persist : isAutoLoginEnabled();
  setToken(data.token, { persist: keep });
  if (keep) setRememberedLoginId(loginId);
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

export async function reportChatFocus({ open, endpoint } = {}) {
  return request('/presence/chat-focus', {
    method: 'POST',
    body: JSON.stringify({
      open: Boolean(open),
      endpoint: endpoint || '',
    }),
  });
}

export async function syncChat({ inbox_after, peer_id, messages_after } = {}) {
  return request('/sync', {
    method: 'POST',
    body: JSON.stringify({
      inbox_after: inbox_after || '',
      peer_id: peer_id || '',
      messages_after: messages_after || '',
    }),
  });
}

export async function listMessages(peerId, after) {
  const params = new URLSearchParams({ peer_id: peerId });
  if (after) params.set('after', after);
  return request(`/messages?${params.toString()}`);
}

export async function sendMessage({
  peer_id,
  body,
  kind,
  sticker_id,
  file_id,
  client_msg_id,
  reply_to_id,
}) {
  return request('/messages', {
    method: 'POST',
    body: JSON.stringify({
      peer_id,
      body,
      kind,
      sticker_id,
      file_id,
      client_msg_id,
      reply_to_id: reply_to_id || null,
    }),
  });
}

export async function reactMessage(messageId, emoji) {
  return request(`/messages/${encodeURIComponent(messageId)}/react`, {
    method: 'POST',
    body: JSON.stringify({ emoji }),
  });
}

export async function unsendMessage(messageId) {
  return request(`/messages/${encodeURIComponent(messageId)}/unsend`, {
    method: 'POST',
    body: '{}',
  });
}

export async function listFriendRequests() {
  return request('/friends/requests');
}

export async function sendFriendRequest(loginId) {
  return request('/friends/request', {
    method: 'POST',
    body: JSON.stringify({ login_id: loginId }),
  });
}

export async function acceptFriendRequest(requestId) {
  return request(`/friends/requests/${encodeURIComponent(requestId)}/accept`, {
    method: 'POST',
    body: '{}',
  });
}

export async function rejectFriendRequest(requestId) {
  return request(`/friends/requests/${encodeURIComponent(requestId)}/reject`, {
    method: 'POST',
    body: '{}',
  });
}

export async function markRead(peerId) {
  return request('/messages/read', {
    method: 'POST',
    body: JSON.stringify({ peer_id: peerId }),
  });
}

export async function votePoll(messageId, optionIndex) {
  return request(`/messages/${encodeURIComponent(messageId)}/vote`, {
    method: 'POST',
    body: JSON.stringify({ option_index: optionIndex }),
  });
}

export async function fetchTodosRemote() {
  return request('/todos');
}

export async function saveTodosRemote(todos) {
  return request('/todos', {
    method: 'PUT',
    body: JSON.stringify({ todos: Array.isArray(todos) ? todos : [] }),
  });
}

export async function fetchAppearanceRemote() {
  return request('/appearance');
}

export async function saveAppearanceMetaRemote(patch = {}) {
  const body = {};
  if (typeof patch.bg_name === 'string') body.bg_name = patch.bg_name;
  if (typeof patch.footer_text === 'string') body.footer_text = patch.footer_text;
  if (typeof patch.footer_marquee === 'boolean') body.footer_marquee = patch.footer_marquee;
  if (typeof patch.filter === 'string') body.filter = patch.filter;
  return request('/appearance', {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

export async function uploadAppearanceBackgroundRemote(file, bgName) {
  const form = new FormData();
  form.append('file', file, file.name || bgName || 'background.png');
  if (bgName) form.append('bg_name', bgName);
  return request('/appearance/background', { method: 'POST', body: form });
}

export async function uploadAppearanceLogoRemote(file) {
  const form = new FormData();
  form.append('file', file, file.name || 'logo.png');
  return request('/appearance/logo', { method: 'POST', body: form });
}

export async function deleteAppearanceLogoRemote() {
  return request('/appearance/logo', { method: 'DELETE' });
}

export async function listStickers() {
  return request('/stickers');
}

export async function deleteSticker(stickerId) {
  return request(`/stickers/${encodeURIComponent(stickerId)}`, { method: 'DELETE' });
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

export async function uploadMedia(file, { peer_id, media_kind, reply_to_id } = {}) {
  if (bridge?.chatUploadMedia) {
    const buf = await file.arrayBuffer();
    const result = await bridge.chatUploadMedia({
      token: getToken(),
      filename: file.name || 'file',
      mime: file.type || 'application/octet-stream',
      bytes: Array.from(new Uint8Array(buf)),
      peer_id,
      media_kind,
      reply_to_id: reply_to_id || null,
    });
    if (!result?.ok) throw new Error(result?.error || 'upload failed');
    return result.data;
  }
  const form = new FormData();
  form.append('file', file);
  form.append('peer_id', peer_id);
  if (media_kind) form.append('media_kind', media_kind);
  if (reply_to_id) form.append('reply_to_id', reply_to_id);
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

export function connectSocket(onEvent, { onStatus } = {}) {
  const token = getToken();
  if (!token) return { close() {} };

  let closed = false;
  let live = false;
  let ws = null;
  let es = null;
  let ping = null;

  const setLive = (next) => {
    if (closed || live === next) return;
    live = next;
    onStatus?.(next ? 'open' : 'close');
  };

  const handlePayload = (raw) => {
    try {
      const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (msg?.event) onEvent?.(msg.event, msg.payload);
    } catch {
      /* ignore */
    }
  };

  // Prefer WS when the edge supports upgrades; keep SSE as the reliable path
  // through the PHP reverse proxy (WS upgrade usually fails there).
  try {
    const url = wsUrlFromHttp(getChatBaseUrl(), token);
    ws = new WebSocket(url);
    ws.addEventListener('open', () => setLive(true));
    ws.addEventListener('message', (ev) => handlePayload(ev.data));
    ping = setInterval(() => {
      if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'ping' }));
    }, 20000);
    ws.addEventListener('close', () => {
      if (ping) clearInterval(ping);
      ping = null;
      if (!es || es.readyState === 2) setLive(false);
    });
    ws.addEventListener('error', () => {
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
    });
  } catch {
    ws = null;
  }

  try {
    const base = getChatBaseUrl().replace(/\/$/, '');
    const esUrl = `${base}/events?token=${encodeURIComponent(token)}`;
    es = new EventSource(esUrl);
    es.onopen = () => setLive(true);
    es.onmessage = (ev) => handlePayload(ev.data);
    es.onerror = () => {
      if (!ws || ws.readyState !== 1) setLive(false);
    };
  } catch {
    es = null;
  }

  return {
    close() {
      closed = true;
      if (ping) clearInterval(ping);
      ping = null;
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
      try {
        es?.close();
      } catch {
        /* ignore */
      }
      setLive(false);
    },
  };
}
