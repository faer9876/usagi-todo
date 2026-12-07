import {
  login,
  logout,
  getMe,
  getToken,
  heartbeat,
  listMessages,
  sendMessage,
  markRead,
  listStickers,
  uploadSticker,
  connectSocket,
} from './api.js';

function uid() {
  if (crypto?.randomUUID) return crypto.randomUUID();
  return `c-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function initChatUi({ notify } = {}) {
  const els = {
    openBtn: document.getElementById('chatOpenBtn'),
    panel: document.getElementById('chatPanel'),
    closeBtn: document.getElementById('chatCloseBtn'),
    loginView: document.getElementById('chatLoginView'),
    roomView: document.getElementById('chatRoomView'),
    loginForm: document.getElementById('chatLoginForm'),
    loginId: document.getElementById('chatLoginId'),
    loginPassword: document.getElementById('chatLoginPassword'),
    loginError: document.getElementById('chatLoginError'),
    peerName: document.getElementById('chatPeerName'),
    peerStatus: document.getElementById('chatPeerStatus'),
    messages: document.getElementById('chatMessages'),
    composer: document.getElementById('chatComposer'),
    input: document.getElementById('chatInput'),
    stickerBtn: document.getElementById('chatStickerBtn'),
    stickerPanel: document.getElementById('chatStickerPanel'),
    stickerList: document.getElementById('chatStickerList'),
    stickerUpload: document.getElementById('chatStickerUpload'),
    logoutBtn: document.getElementById('chatLogoutBtn'),
    settingsLogout: document.getElementById('chatSettingsLogoutBtn'),
  };

  let me = null;
  let peer = null;
  let stickers = [];
  let socket = null;
  let heartbeatTimer = null;
  let panelOpen = false;

  function setPeerOnline(online) {
    if (!els.peerStatus) return;
    els.peerStatus.textContent = online ? '온라인' : '오프라인';
    els.peerStatus.classList.toggle('online', Boolean(online));
  }

  function appendMessage(msg, mine) {
    if (!els.messages || !msg) return;
    if (els.messages.querySelector(`[data-id="${msg.id}"]`)) return;
    const li = document.createElement('li');
    li.className = `chat-bubble${mine ? ' mine' : ''}`;
    li.dataset.id = msg.id;
    if (msg.kind === 'sticker' && msg.sticker?.url) {
      const img = document.createElement('img');
      img.src = msg.sticker.url;
      img.alt = msg.sticker.label || 'sticker';
      img.className = 'chat-sticker-img';
      li.appendChild(img);
    } else {
      li.textContent = msg.body || '';
    }
    const meta = document.createElement('time');
    meta.textContent = new Date(msg.created_at).toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    li.appendChild(meta);
    els.messages.appendChild(li);
    els.messages.scrollTop = els.messages.scrollHeight;
  }

  function renderStickers() {
    if (!els.stickerList) return;
    els.stickerList.innerHTML = '';
    for (const sticker of stickers) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-sticker-item';
      btn.title = sticker.label || '';
      const img = document.createElement('img');
      img.src = sticker.url;
      img.alt = sticker.label || 'sticker';
      btn.appendChild(img);
      btn.addEventListener('click', async () => {
        try {
          const { message } = await sendMessage({
            kind: 'sticker',
            sticker_id: sticker.id,
            client_msg_id: uid(),
          });
          appendMessage(message, true);
          els.stickerPanel?.classList.remove('open');
        } catch (err) {
          alert(err.message || '전송 실패');
        }
      });
      els.stickerList.appendChild(btn);
    }
  }

  async function refreshStickers() {
    const data = await listStickers();
    stickers = data.stickers || [];
    renderStickers();
  }

  async function loadHistory() {
    const data = await listMessages();
    if (els.messages) els.messages.innerHTML = '';
    let lastAt = '';
    for (const msg of data.messages || []) {
      appendMessage(msg, msg.sender_id === me?.id);
      if (msg.created_at) lastAt = msg.created_at;
    }
    await markRead();
    return lastAt;
  }

  function stopRealtime() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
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

  function startRealtime(initialLastCreated = '') {
    stopRealtime();
    let lastCreated = initialLastCreated || '';
    socket = connectSocket((event, payload) => {
      if (event === 'message.new' && payload?.message) {
        const msg = payload.message;
        const mine = msg.sender_id === me?.id;
        appendMessage(msg, mine);
        if (msg.created_at) lastCreated = msg.created_at;
        if (!mine) {
          markRead().catch(() => {});
          if (!panelOpen || document.hidden) {
            notify?.(
              `채팅 · ${peer?.display_name || '상대'}`,
              msg.kind === 'sticker' ? '이모티콘' : msg.body
            );
          }
        }
      }
      if (event === 'presence.updated') {
        if (!payload?.user_id || payload.user_id === peer?.id) {
          setPeerOnline(payload.online);
        }
      }
      if (event === 'sticker.new' && payload?.sticker) {
        if (!stickers.some((s) => s.id === payload.sticker.id)) {
          stickers.push(payload.sticker);
          renderStickers();
        }
      }
    });

    heartbeatTimer = setInterval(async () => {
      try {
        const data = await heartbeat();
        if (data?.peer_presence) setPeerOnline(data.peer_presence.online);
        const synced = await listMessages(lastCreated || undefined);
        for (const msg of synced.messages || []) {
          const mine = msg.sender_id === me?.id;
          const existed = els.messages?.querySelector(`[data-id="${msg.id}"]`);
          appendMessage(msg, mine);
          if (msg.created_at) lastCreated = msg.created_at;
          if (!existed && !mine) {
            markRead().catch(() => {});
            if (!panelOpen || document.hidden) {
              notify?.(
                `채팅 · ${peer?.display_name || '상대'}`,
                msg.kind === 'sticker' ? '이모티콘' : msg.body
              );
            }
          }
        }
      } catch {
        /* ignore */
      }
    }, 4000);
  }

  function showLogin() {
    els.loginView?.classList.remove('hidden');
    els.roomView?.classList.add('hidden');
  }

  function showRoom() {
    els.loginView?.classList.add('hidden');
    els.roomView?.classList.remove('hidden');
    if (els.peerName) els.peerName.textContent = peer?.display_name || '상대';
    setPeerOnline(peer?.presence?.online);
  }

  async function enterSession() {
    const data = await getMe();
    me = data.user;
    peer = data.peer;
    showRoom();
    const lastAt = await loadHistory();
    await refreshStickers();
    startRealtime(lastAt);
  }

  async function tryRestore() {
    if (!getToken()) {
      showLogin();
      return;
    }
    try {
      await enterSession();
    } catch {
      await logout();
      showLogin();
    }
  }

  function openPanel() {
    panelOpen = true;
    els.panel?.classList.add('open');
    if (me) markRead().catch(() => {});
  }

  function closePanel() {
    panelOpen = false;
    els.panel?.classList.remove('open');
    els.stickerPanel?.classList.remove('open');
  }

  els.openBtn?.addEventListener('click', () => {
    if (els.panel?.classList.contains('open')) closePanel();
    else openPanel();
  });
  els.closeBtn?.addEventListener('click', closePanel);

  els.loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (els.loginError) els.loginError.textContent = '';
    const submitBtn = els.loginForm.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      const data = await login(els.loginId.value.trim(), els.loginPassword.value);
      me = data.user;
      peer = data.peer || null;
      showRoom();
      const lastAt = await loadHistory();
      await refreshStickers();
      startRealtime(lastAt);
    } catch (err) {
      console.error('[chat login]', err);
      if (els.loginError) {
        els.loginError.textContent =
          err?.message || '로그인 실패 (서버 연결을 확인해 주세요)';
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  els.composer?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = els.input?.value?.trim();
    if (!text) return;
    els.input.value = '';
    try {
      const { message } = await sendMessage({
        kind: 'text',
        body: text,
        client_msg_id: uid(),
      });
      appendMessage(message, true);
    } catch (err) {
      alert(err.message || '전송 실패');
    }
  });

  els.stickerBtn?.addEventListener('click', () => {
    els.stickerPanel?.classList.toggle('open');
  });

  els.stickerUpload?.addEventListener('change', async () => {
    const file = els.stickerUpload.files?.[0];
    if (!file) return;
    try {
      const { sticker } = await uploadSticker(file, file.name.replace(/\.[^.]+$/, ''));
      stickers.push(sticker);
      renderStickers();
      els.stickerPanel?.classList.add('open');
    } catch (err) {
      alert(err.message || '업로드 실패');
    } finally {
      els.stickerUpload.value = '';
    }
  });

  async function doLogout() {
    stopRealtime();
    await logout();
    me = null;
    peer = null;
    if (els.messages) els.messages.innerHTML = '';
    showLogin();
  }

  els.logoutBtn?.addEventListener('click', doLogout);
  els.settingsLogout?.addEventListener('click', async () => {
    await doLogout();
    alert('우사기챗에서 로그아웃했어요.');
  });

  tryRestore();

  return {
    openPanel,
    closePanel,
    logout: doLogout,
  };
}
