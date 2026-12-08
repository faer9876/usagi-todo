import {
  getMe,
  getToken,
  heartbeat,
  listMessages,
  listInbox,
  listUsers,
  sendMessage,
  markRead,
  listStickers,
  deleteSticker,
  uploadSticker,
  uploadMedia,
  createUser,
  connectSocket,
  logout as apiLogout,
} from './api.js';
import { getChatBaseUrl } from './config.js';

function uid() {
  if (crypto?.randomUUID) return crypto.randomUUID();
  return `c-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function formatSize(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / (1024 * 1024)).toFixed(1)}MB`;
}

/** Proxy serves media under /usagi-chat; rewrite absolute /stickers|/files URLs. */
function resolveMediaUrl(url) {
  if (!url) return url;
  try {
    const base = getChatBaseUrl();
    const u = new URL(url, `${base}/`);
    const m = u.pathname.match(/\/(stickers|files)\/([^/]+)$/);
    if (m) return `${base}/${m[1]}/${m[2]}`;
    return u.href;
  } catch {
    return url;
  }
}

export function initChatUi({
  notify,
  getSession,
  onUsersUpdated,
  externalWindow = false,
  standaloneWindow = false,
} = {}) {
  const bridge = window.usagiTodo;
  const hostOnly = Boolean(externalWindow) && !standaloneWindow;
  const els = {
    openBtn: document.getElementById('chatOpenBtn'),
    shell: document.getElementById('appShell'),
    panel: document.getElementById('chatPanel'),
    panelTitle: document.getElementById('chatPanelTitle'),
    closeBtn: document.getElementById('chatCloseBtn'),
    usersView: document.getElementById('chatUsersView'),
    userList: document.getElementById('chatUserList'),
    usersEmpty: document.getElementById('chatUsersEmpty'),
    adminBar: document.getElementById('chatAdminBar'),
    addUserBtn: document.getElementById('chatAddUserBtn'),
    addUserDialog: document.getElementById('chatAddUserDialog'),
    addUserForm: document.getElementById('chatAddUserForm'),
    addUserCancel: document.getElementById('chatAddUserCancel'),
    addUserError: document.getElementById('chatAddUserError'),
    newLoginId: document.getElementById('chatNewLoginId'),
    newDisplayName: document.getElementById('chatNewDisplayName'),
    newPassword: document.getElementById('chatNewPassword'),
    roomView: document.getElementById('chatRoomView'),
    backBtn: document.getElementById('chatBackBtn'),
    peerName: document.getElementById('chatPeerName'),
    peerStatus: document.getElementById('chatPeerStatus'),
    messages: document.getElementById('chatMessages'),
    composer: document.getElementById('chatComposer'),
    input: document.getElementById('chatInput'),
    stickerBtn: document.getElementById('chatStickerBtn'),
    stickerPanel: document.getElementById('chatStickerPanel'),
    stickerList: document.getElementById('chatStickerList'),
    stickerUpload: document.getElementById('chatStickerUpload'),
    imageInput: document.getElementById('chatImageInput'),
    fileInput: document.getElementById('chatFileInput'),
    unreadBadge: document.getElementById('chatUnreadBadge'),
  };

  let me = null;
  let users = [];
  let peer = null;
  let stickers = [];
  let socket = null;
  let pollTimer = null;
  let panelOpen = false;
  let lastCreated = '';
  let lastInboxAt = '';
  const seenMsgIds = new Set();
  /** peer_id -> unread message count from that person */
  const unreadByPeer = new Map();

  function unreadPeopleCount() {
    let n = 0;
    for (const count of unreadByPeer.values()) {
      if (count > 0) n += 1;
    }
    return n;
  }

  function updateUnreadBadge() {
    const people = unreadPeopleCount();
    if (els.unreadBadge) {
      els.unreadBadge.textContent = String(people > 99 ? '99+' : people);
      els.unreadBadge.classList.toggle('is-on', people > 0);
      els.unreadBadge.setAttribute('aria-hidden', people > 0 ? 'false' : 'true');
    }
    els.openBtn?.setAttribute('aria-label', people > 0 ? `채팅 안읽음 ${people}` : '채팅');
    if (standaloneWindow && bridge?.setChatUnreadCount) {
      bridge.setChatUnreadCount(people).catch?.(() => {});
    }
  }

  function markPeerUnread(peerId, delta = 1) {
    if (!peerId) return;
    const next = Math.max(0, (unreadByPeer.get(peerId) || 0) + delta);
    if (next > 0) unreadByPeer.set(peerId, next);
    else unreadByPeer.delete(peerId);
    updateUnreadBadge();
  }

  function clearPeerUnread(peerId) {
    if (!peerId) return;
    if (!unreadByPeer.has(peerId)) return;
    unreadByPeer.delete(peerId);
    updateUnreadBadge();
  }

  function applyUnreadMap(nextMap) {
    unreadByPeer.clear();
    for (const [peerId, count] of nextMap.entries()) {
      if (count > 0) unreadByPeer.set(peerId, count);
    }
    updateUnreadBadge();
  }

  function sessionMe() {
    return getSession?.()?.user || me;
  }

  function previewBody(msg) {
    if (!msg) return '';
    if (msg.kind === 'text') return msg.body || '';
    if (msg.kind === 'image') return '사진';
    if (msg.kind === 'file') return '파일';
    if (msg.kind === 'sticker') return '스티커';
    if (msg.kind === 'voice') return '음성';
    return msg.kind || '메시지';
  }

  function senderLabel(senderId) {
    const u = users.find((x) => x.id === senderId);
    return u?.display_name || u?.login_id || '채팅';
  }

  function isViewingPeer(peerId) {
    return Boolean(panelOpen && peer && peer.id === peerId && !document.hidden);
  }

  function bumpInboxCursor(createdAt) {
    if (createdAt && (!lastInboxAt || createdAt > lastInboxAt)) {
      lastInboxAt = createdAt;
    }
  }

  function handleIncomingMessage(msg) {
    if (!msg?.id) return;
    bumpInboxCursor(msg.created_at);
    if (seenMsgIds.has(msg.id)) return;
    seenMsgIds.add(msg.id);

    const mine = msg.sender_id === sessionMe()?.id;
    const otherId = mine ? msg.recipient_id : msg.sender_id;
    if (peer && otherId === peer.id) {
      appendMessage(msg, mine);
      if (msg.created_at) lastCreated = msg.created_at;
      if (!mine) {
        clearPeerUnread(peer.id);
        markRead(peer.id).catch(() => {});
      }
    } else if (!mine) {
      markPeerUnread(msg.sender_id, 1);
      renderUsers();
    }
    if (!mine && !isViewingPeer(msg.sender_id)) {
      notify?.(`채팅 · ${senderLabel(msg.sender_id)}`, previewBody(msg), {
        peer_id: msg.sender_id,
      });
    }
  }

  function setPeerOnline(online) {
    if (!els.peerStatus) return;
    els.peerStatus.textContent = online ? '온라인' : '오프라인';
    els.peerStatus.classList.toggle('online', Boolean(online));
  }

  function showUsers() {
    peer = null;
    if (els.usersView) {
      els.usersView.classList.remove('hidden');
      els.usersView.hidden = false;
    }
    if (els.roomView) {
      els.roomView.classList.add('hidden');
      els.roomView.hidden = true;
    }
    if (els.panelTitle) els.panelTitle.textContent = '채팅';
    renderUsers();
  }

  function showRoom() {
    if (els.usersView) {
      els.usersView.classList.add('hidden');
      els.usersView.hidden = true;
    }
    if (els.roomView) {
      els.roomView.classList.remove('hidden');
      els.roomView.hidden = false;
    }
    if (els.panelTitle) els.panelTitle.textContent = '1:1 채팅';
    if (els.peerName) els.peerName.textContent = peer?.display_name || peer?.login_id || '상대';
    setPeerOnline(Boolean(peer?.online));
  }

  function setBubbleUnread(li, unread) {
    if (!li) return;
    const foot = li.querySelector('.chat-bubble-foot');
    let badge = foot?.querySelector('.chat-msg-unread');
    if (unread) {
      li.dataset.unread = '1';
      if (!badge && foot) {
        badge = document.createElement('span');
        badge.className = 'chat-msg-unread';
        badge.textContent = '1';
        badge.title = '읽지 않음';
        foot.insertBefore(badge, foot.firstChild);
      }
    } else {
      delete li.dataset.unread;
      badge?.remove();
    }
  }

  function clearOutgoingUnreadForReader(readerId) {
    if (!peer || peer.id !== readerId || !els.messages) return;
    els.messages.querySelectorAll('.chat-bubble.mine[data-unread="1"]').forEach((li) => {
      setBubbleUnread(li, false);
    });
  }

  async function syncOutgoingReadState() {
    if (!peer || !els.messages) return;
    const pending = els.messages.querySelectorAll('.chat-bubble.mine[data-unread="1"]');
    if (!pending.length) return;
    const data = await listMessages(peer.id);
    const myId = sessionMe()?.id;
    const readMap = new Map();
    for (const msg of data.messages || []) {
      if (!msg?.id || msg.sender_id !== myId) continue;
      readMap.set(msg.id, msg.read_at || null);
    }
    pending.forEach((li) => {
      if (readMap.get(li.dataset.id)) setBubbleUnread(li, false);
    });
  }

  function appendMessage(msg, mine) {
    if (!els.messages || !msg) return;
    if (els.messages.querySelector(`[data-id="${msg.id}"]`)) return;
    const li = document.createElement('li');
    li.className = `chat-bubble${mine ? ' mine' : ''}`;
    li.dataset.id = msg.id;

    if (msg.kind === 'sticker' && msg.sticker?.url) {
      li.classList.add('is-sticker');
      const img = document.createElement('img');
      img.src = resolveMediaUrl(msg.sticker.url);
      img.alt = msg.sticker.label || 'sticker';
      img.className = 'chat-sticker-img';
      li.appendChild(img);
    } else if (msg.kind === 'image' && msg.file?.url) {
      const img = document.createElement('img');
      img.src = resolveMediaUrl(msg.file.url);
      img.alt = msg.file.name || 'image';
      img.className = 'chat-media-img';
      li.appendChild(img);
    } else if ((msg.kind === 'file' || msg.kind === 'voice') && msg.file?.url) {
      if (msg.kind === 'voice') {
        const audio = document.createElement('audio');
        audio.controls = true;
        audio.src = resolveMediaUrl(msg.file.url);
        audio.className = 'chat-audio';
        li.appendChild(audio);
      } else {
        const a = document.createElement('a');
        a.href = resolveMediaUrl(msg.file.url);
        a.target = '_blank';
        a.rel = 'noopener';
        a.className = 'chat-file-link';
        a.textContent = `${msg.file.name || '파일'} (${formatSize(msg.file.size_bytes)})`;
        li.appendChild(a);
      }
    } else {
      li.appendChild(document.createTextNode(msg.body || ''));
    }

    const foot = document.createElement('div');
    foot.className = 'chat-bubble-foot';
    const meta = document.createElement('time');
    meta.textContent = new Date(msg.created_at).toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    foot.appendChild(meta);
    li.appendChild(foot);
    if (mine && !msg.read_at) setBubbleUnread(li, true);
    els.messages.appendChild(li);
    els.messages.scrollTop = els.messages.scrollHeight;
  }

  function renderUsers() {
    if (!els.userList) return;
    els.userList.innerHTML = '';
    const sorted = users.slice().sort((a, b) => {
      const aUnread = unreadByPeer.get(a.id) || 0;
      const bUnread = unreadByPeer.get(b.id) || 0;
      if (Boolean(aUnread) !== Boolean(bUnread)) return aUnread ? -1 : 1;
      if (Boolean(a.online) !== Boolean(b.online)) return a.online ? -1 : 1;
      return String(a.login_id).localeCompare(String(b.login_id));
    });
    if (els.usersEmpty) els.usersEmpty.hidden = sorted.length > 0;
    for (const user of sorted) {
      const li = document.createElement('li');
      li.className = 'chat-user-item';
      const main = document.createElement('div');
      main.className = 'chat-user-main';
      const name = document.createElement('div');
      name.className = 'chat-user-name';
      name.textContent = user.display_name || user.login_id;
      const meta = document.createElement('div');
      meta.className = 'chat-user-meta';
      meta.innerHTML = `<span class="chat-dot${user.online ? ' on' : ''}"></span>${
        user.online ? '로그인 중' : '오프라인'
      } · ${user.login_id}`;
      main.append(name, meta);
      li.appendChild(main);
      const unread = unreadByPeer.get(user.id) || 0;
      if (unread > 0) {
        const badge = document.createElement('span');
        badge.className = 'chat-user-unread';
        badge.textContent = unread > 99 ? '99+' : String(unread);
        li.appendChild(badge);
      }
      li.addEventListener('click', () => openPeer(user));
      els.userList.appendChild(li);
    }
    if (els.adminBar) els.adminBar.hidden = !sessionMe()?.is_admin;
    onUsersUpdated?.(users);
  }

  function stickerCacheKey() {
    const id = sessionMe()?.id || me?.id || '';
    return id ? `usagi-stickers:${id}` : '';
  }

  function readStickerCache() {
    const key = stickerCacheKey();
    if (!key) return [];
    try {
      const raw = localStorage.getItem(key);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function writeStickerCache(list) {
    const key = stickerCacheKey();
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify(list || []));
    } catch {
      /* ignore */
    }
  }

  function renderStickers() {
    if (!els.stickerList) return;
    els.stickerList.innerHTML = '';

    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'chat-sticker-add';
    add.textContent = '만들기';
    add.title = '이모티콘 만들기';
    add.addEventListener('click', () => els.stickerUpload?.click());
    els.stickerList.appendChild(add);

    for (const sticker of stickers) {
      const wrap = document.createElement('div');
      wrap.className = 'chat-sticker-item';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-sticker-send';
      btn.title = sticker.label || '이모티콘 전송';
      const img = document.createElement('img');
      img.src = resolveMediaUrl(sticker.url);
      img.alt = sticker.label || 'sticker';
      btn.appendChild(img);
      btn.addEventListener('click', async () => {
        if (!peer) return;
        try {
          const { message } = await sendMessage({
            peer_id: peer.id,
            kind: 'sticker',
            sticker_id: sticker.id,
            client_msg_id: uid(),
          });
          appendMessage(message, true);
          els.stickerPanel?.classList.remove('open');
          els.stickerBtn?.classList.remove('is-active');
        } catch (err) {
          alert(err.message || '전송 실패');
        }
      });

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'chat-sticker-del';
      del.title = '이모티콘 삭제';
      del.setAttribute('aria-label', '이모티콘 삭제');
      del.textContent = '×';
      del.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        try {
          await deleteSticker(sticker.id);
          stickers = stickers.filter((s) => s.id !== sticker.id);
          writeStickerCache(stickers);
          renderStickers();
        } catch (err) {
          alert(err.message || '삭제 실패');
        }
      });

      wrap.append(btn, del);
      els.stickerList.appendChild(wrap);
    }
  }

  async function refreshStickers() {
    try {
      const data = await listStickers();
      stickers = data.stickers || [];
      writeStickerCache(stickers);
    } catch (err) {
      const cached = readStickerCache();
      if (cached.length) stickers = cached;
      else throw err;
    }
    renderStickers();
    return stickers;
  }

  async function refreshUsers() {
    const data = await listUsers();
    users = data.users || [];
    if (peer) {
      const fresh = users.find((u) => u.id === peer.id);
      if (fresh) peer = fresh;
      setPeerOnline(Boolean(peer.online));
    }
    renderUsers();
  }

  async function loadHistory() {
    if (!peer) return '';
    const data = await listMessages(peer.id);
    if (els.messages) els.messages.innerHTML = '';
    let lastAt = '';
    for (const msg of data.messages || []) {
      if (msg?.id) seenMsgIds.add(msg.id);
      appendMessage(msg, msg.sender_id === sessionMe()?.id);
      if (msg.created_at) lastAt = msg.created_at;
      bumpInboxCursor(msg.created_at);
    }
    await markRead(peer.id);
    clearPeerUnread(peer.id);
    renderUsers();
    return lastAt;
  }

  async function syncUnreadFromInbox({ bumpCursor = true } = {}) {
    const inbox = await listInbox();
    const next = new Map();
    const myId = sessionMe()?.id;
    for (const msg of inbox.messages || []) {
      if (!msg?.id || !msg.sender_id) continue;
      if (bumpCursor) bumpInboxCursor(msg.created_at);
      seenMsgIds.add(msg.id);
      if (myId && msg.sender_id === myId) continue;
      if (isViewingPeer(msg.sender_id)) {
        markRead(msg.sender_id).catch(() => {});
        continue;
      }
      next.set(msg.sender_id, (next.get(msg.sender_id) || 0) + 1);
    }
    applyUnreadMap(next);
    renderUsers();
    return inbox;
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (socket) {
      try {
        socket.close();
      } catch {
        /* ignore */
      }
      socket = null;
    }
  }

  function startPolling() {
    stopPolling();
    if (!lastInboxAt) lastInboxAt = new Date().toISOString();
    socket = connectSocket((event, payload) => {
      if (event === 'presence.updated' || event === 'users.updated') {
        refreshUsers().catch(() => {});
      }
      if (event === 'message.new' && payload?.message) {
        handleIncomingMessage(payload.message);
      }
      if (event === 'read.updated' && payload?.reader_id) {
        clearOutgoingUnreadForReader(payload.reader_id);
      }
    });

    pollTimer = setInterval(async () => {
      try {
        const hb = await heartbeat();
        if (hb?.users) {
          users = hb.users;
          if (peer) {
            const fresh = users.find((u) => u.id === peer.id);
            if (fresh) {
              peer = fresh;
              setPeerOnline(Boolean(peer.online));
            }
          }
        }

        const inbox = await listInbox(lastInboxAt || undefined);
        for (const msg of inbox.messages || []) {
          handleIncomingMessage(msg);
        }

        if (peer && lastCreated) {
          const synced = await listMessages(peer.id, lastCreated);
          for (const msg of synced.messages || []) {
            handleIncomingMessage(msg);
          }
        }

        await syncOutgoingReadState().catch(() => {});
        await syncUnreadFromInbox({ bumpCursor: false });
      } catch {
        /* ignore */
      }
    }, 4000);
  }

  async function openPeer(user) {
    peer = user;
    showRoom();
    lastCreated = await loadHistory();
    await refreshStickers().catch(() => {});
    requestAnimationFrame(() => {
      resizeChatInput();
      els.input?.focus();
    });
  }

  async function bootstrapFromSession() {
    if (!getToken()) return;
    const data = await getMe();
    me = data.user;
    users = data.users || [];
    if (els.adminBar) els.adminBar.hidden = !me?.is_admin;
    lastInboxAt = '';
    unreadByPeer.clear();
    updateUnreadBadge();
    showUsers();
    stickers = readStickerCache();
    if (stickers.length) renderStickers();
    try {
      await refreshStickers();
    } catch (err) {
      console.error('[chat stickers]', err);
    }
    try {
      await syncUnreadFromInbox({ bumpCursor: true });
    } catch (err) {
      console.error('[chat unread]', err);
    }
    if (!lastInboxAt) lastInboxAt = new Date().toISOString();
    startPolling();
  }

  function openPanel() {
    if (hostOnly && bridge?.openChatWindow) {
      bridge.openChatWindow({}).catch?.(() => {});
      return;
    }
    // PWA / browser: main page has no chat panel — open dedicated chat page.
    if (!els.panel) {
      window.location.assign('./chat-window.html');
      return;
    }
    panelOpen = true;
    els.panel.classList.add('open');
    if (!peer) showUsers();
    refreshUsers().catch(() => {});
  }

  function closePanel() {
    if (standaloneWindow && bridge?.closeChatWindow) {
      bridge.closeChatWindow().catch?.(() => {});
      return;
    }
    if (standaloneWindow && !bridge?.closeChatWindow) {
      window.location.assign('./index.html');
      return;
    }
    panelOpen = false;
    els.panel?.classList.remove('open');
    els.stickerPanel?.classList.remove('open');
    els.stickerBtn?.classList.remove('is-active');
  }

  els.openBtn?.addEventListener('click', () => {
    openPanel();
  });
  els.closeBtn?.addEventListener('click', closePanel);
  els.backBtn?.addEventListener('click', () => {
    showUsers();
    refreshUsers().catch(() => {});
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!panelOpen) return;
    // Let open <dialog> elements handle Escape first.
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault();
    if (els.stickerPanel?.classList.contains('open')) {
      els.stickerPanel.classList.remove('open');
      els.stickerBtn?.classList.remove('is-active');
      return;
    }
    if (peer) {
      showUsers();
      refreshUsers().catch(() => {});
      return;
    }
    closePanel();
  });

  function resizeChatInput() {
    if (!els.input) return;
    els.input.style.height = 'auto';
    const measured = els.input.scrollHeight || 72;
    const next = Math.min(160, Math.max(72, measured));
    els.input.style.height = `${next}px`;
  }

  async function sendComposerText() {
    if (!peer) return;
    const text = els.input?.value?.trim();
    if (!text) return;
    els.input.value = '';
    resizeChatInput();
    try {
      const { message } = await sendMessage({
        peer_id: peer.id,
        kind: 'text',
        body: text,
        client_msg_id: uid(),
      });
      appendMessage(message, true);
      if (message.created_at) lastCreated = message.created_at;
    } catch (err) {
      alert(err.message || '전송 실패');
    }
  }

  els.composer?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await sendComposerText();
  });

  els.input?.addEventListener('input', resizeChatInput);
  els.input?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (e.shiftKey) return;
    e.preventDefault();
    sendComposerText();
  });
  resizeChatInput();

  els.stickerBtn?.addEventListener('click', async () => {
    const open = !els.stickerPanel?.classList.contains('open');
    els.stickerPanel?.classList.toggle('open', open);
    els.stickerBtn?.classList.toggle('is-active', open);
    if (open) {
      await refreshStickers().catch(() => renderStickers());
    }
  });

  els.stickerUpload?.addEventListener('change', async () => {
    const file = els.stickerUpload.files?.[0];
    if (!file) return;
    try {
      const data = await uploadSticker(file, file.name.replace(/\.[^.]+$/, ''));
      const uploaded = data?.sticker;
      if (uploaded?.id) {
        stickers = stickers.filter((s) => s.id !== uploaded.id).concat(uploaded);
        writeStickerCache(stickers);
        renderStickers();
      }
      try {
        await refreshStickers();
      } catch {
        /* keep locally appended sticker if list refresh fails */
      }
      els.stickerPanel?.classList.add('open');
      els.stickerBtn?.classList.add('is-active');
    } catch (err) {
      alert(err.message || '업로드 실패');
    } finally {
      els.stickerUpload.value = '';
    }
  });

  async function sendPickedFile(file, mediaKind) {
    if (!peer || !file) return;
    try {
      const data = await uploadMedia(file, { peer_id: peer.id, media_kind: mediaKind });
      if (data?.message) {
        appendMessage(data.message, true);
        if (data.message.created_at) lastCreated = data.message.created_at;
      }
    } catch (err) {
      alert(err.message || '전송 실패');
    }
  }

  els.imageInput?.addEventListener('change', async () => {
    const file = els.imageInput.files?.[0];
    await sendPickedFile(file, 'image');
    els.imageInput.value = '';
  });
  els.fileInput?.addEventListener('change', async () => {
    const file = els.fileInput.files?.[0];
    await sendPickedFile(file, 'file');
    els.fileInput.value = '';
  });

  els.addUserBtn?.addEventListener('click', () => {
    els.addUserError && (els.addUserError.textContent = '');
    els.addUserForm?.reset();
    els.addUserDialog?.showModal();
  });
  els.addUserCancel?.addEventListener('click', () => els.addUserDialog?.close());
  els.addUserForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (els.addUserError) els.addUserError.textContent = '';
    try {
      await createUser({
        login_id: els.newLoginId.value.trim(),
        display_name: els.newDisplayName.value.trim() || els.newLoginId.value.trim(),
        password: els.newPassword.value,
      });
      els.addUserDialog?.close();
      await refreshUsers();
    } catch (err) {
      if (els.addUserError) els.addUserError.textContent = err.message || '추가 실패';
    }
  });

  async function openPeerById(peerId) {
    if (hostOnly && bridge?.openChatWindow) {
      bridge.openChatWindow({ peer_id: peerId || null }).catch?.(() => {});
      return;
    }
    if (!els.panel) {
      const q = peerId ? `?peer=${encodeURIComponent(peerId)}` : '';
      window.location.assign(`./chat-window.html${q}`);
      return;
    }
    if (!peerId) {
      openPanel();
      return;
    }
    openPanel();
    let target = users.find((u) => u.id === peerId);
    if (!target) {
      try {
        await refreshUsers();
      } catch {
        /* ignore */
      }
      target = users.find((u) => u.id === peerId);
    }
    if (target) {
      await openPeer(target);
    } else {
      showUsers();
    }
  }

  return {
    openPanel,
    closePanel,
    openPeerById,
    bootstrapFromSession,
    stop: stopPolling,
    async refresh() {
      await refreshUsers();
    },
  };
}

export async function requireAppLogin({ onLoggedIn } = {}) {
  const gate = document.getElementById('appLoginGate');
  const shell = document.getElementById('appShell');
  const form = document.getElementById('appLoginForm');
  const errEl = document.getElementById('appLoginError');
  const idEl = document.getElementById('appLoginId');
  const pwEl = document.getElementById('appLoginPassword');
  const autoEl = document.getElementById('appLoginAuto');
  const userLabel = document.getElementById('appUserLabel');

  const {
    login,
    getMe,
    getToken,
    logout,
    isAutoLoginEnabled,
    setAutoLoginEnabled,
    getRememberedLoginId,
  } = await import('./api.js');

  const serverHint = document.getElementById('appLoginServerHint');
  if (serverHint) {
    serverHint.hidden = true;
    serverHint.textContent = '';
  }

  function formatLoginError(err) {
    const msg = String(err?.message || '');
    if (err?.status === 401 || /invalid credentials/i.test(msg)) {
      return '아이디 또는 비밀번호가 올바르지 않아요.';
    }
    if (!err?.status || /채팅 서버 연결 실패|fetch failed|Failed to fetch|network|timeout|ENOTFOUND|ECONNREFUSED/i.test(msg)) {
      return '서버에 연결하지 못했어요.';
    }
    return msg || '로그인 실패';
  }

  async function enter(data) {
    if (userLabel) userLabel.textContent = data.user?.login_id || '';
    if (gate) gate.hidden = true;
    if (shell) shell.hidden = false;
    await onLoggedIn?.(data);
  }

  if (autoEl) autoEl.checked = isAutoLoginEnabled();
  if (idEl && !idEl.value) {
    const remembered = getRememberedLoginId();
    if (remembered) idEl.value = remembered;
  }

  if (isAutoLoginEnabled() && getToken()) {
    try {
      const me = await getMe();
      await enter(me);
      return me;
    } catch {
      await logout();
    }
  }

  if (gate) gate.hidden = false;
  if (shell) shell.hidden = true;

  return new Promise((resolve) => {
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (errEl) errEl.textContent = '';
      const btn = form.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      try {
        const persist = autoEl ? Boolean(autoEl.checked) : isAutoLoginEnabled();
        setAutoLoginEnabled(persist);
        const data = await login(idEl.value.trim(), pwEl.value, { persist });
        await enter(data);
        resolve(data);
      } catch (err) {
        if (errEl) errEl.textContent = formatLoginError(err);
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  });
}

export async function appLogout() {
  const { logout } = await import('./api.js');
  await logout();
  location.reload();
}
