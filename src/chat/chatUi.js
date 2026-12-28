import {
  getMe,
  getToken,
  heartbeat,
  syncChat,
  listMessages,
  listInbox,
  listUsers,
  sendMessage,
  reactMessage,
  unsendMessage,
  markRead,
  votePoll,
  listStickers,
  deleteSticker,
  uploadSticker,
  uploadMedia,
  createUser,
  listFriendRequests,
  sendFriendRequest,
  acceptFriendRequest,
  rejectFriendRequest,
  connectSocket,
  logout as apiLogout,
  fetchTodosRemote,
  saveTodosRemote,
} from './api.js';
import { getChatBaseUrl } from './config.js';
import { showToast } from '../theme.js';
import usagiHappyUrl from '../assets/stickers/usagi-happy.png';
import usagiDroopyUrl from '../assets/stickers/usagi-droopy.png';
import usagiRunUrl from '../assets/stickers/usagi-run.png';

const BUILTIN_USAGI_STICKERS = [
  { key: 'happy', label: '[우사기] 야하!', url: usagiHappyUrl, filename: 'usagi-happy.png' },
  { key: 'droopy', label: '[우사기] 우나~', url: usagiDroopyUrl, filename: 'usagi-droopy.png' },
  { key: 'run', label: '[우사기] 호다닥', url: usagiRunUrl, filename: 'usagi-run.png' },
];

const LEGACY_BUILTIN_STICKER_LABELS = new Set([
  '[우사기] OK!',
  '[우사기] 화이팅!',
  '[우사기] 감사해요',
  '[우사기] Zzz',
]);

function appendLinkifiedText(container, text) {
  const str = String(text || '');
  const urlRe = /(https?:\/\/[^\s<>"']+)/g;
  let lastIdx = 0;
  let m;
  while ((m = urlRe.exec(str)) !== null) {
    if (m.index > lastIdx) {
      container.appendChild(document.createTextNode(str.slice(lastIdx, m.index)));
    }
    const rawUrl = m[0];
    const cleanUrl = rawUrl.replace(/[),.!?;:]+$/, '');
    const trailing = rawUrl.slice(cleanUrl.length);
    const a = document.createElement('a');
    a.href = cleanUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'chat-auto-link';
    a.textContent = cleanUrl;
    container.appendChild(a);
    if (trailing) container.appendChild(document.createTextNode(trailing));
    lastIdx = m.index + rawUrl.length;
  }
  if (lastIdx < str.length) {
    container.appendChild(document.createTextNode(str.slice(lastIdx)));
  }
}

function getDateKey(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDateDivider(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${weekdays[d.getDay()]})`;
}
import {
  buildRouletteResult,
  buildLadderResult,
  buildPollPayload,
  parseGamePayload,
  wheelSegments,
  wheelColors,
  spinDegreesForWinner,
  ladderPathPoints,
} from './games.js';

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
    const m = u.pathname.match(/\/(stickers|files|appearance)\/([^/]+)$/);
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
    tabFriends: document.getElementById('chatTabFriends'),
    tabRequests: document.getElementById('chatTabRequests'),
    requestBadge: document.getElementById('chatRequestBadge'),
    friendsPane: document.getElementById('chatFriendsPane'),
    requestsPane: document.getElementById('chatRequestsPane'),
    friendRequestForm: document.getElementById('chatFriendRequestForm'),
    friendRequestId: document.getElementById('chatFriendRequestId'),
    friendRequestError: document.getElementById('chatFriendRequestError'),
    incomingRequests: document.getElementById('chatIncomingRequests'),
    outgoingRequests: document.getElementById('chatOutgoingRequests'),
    incomingEmpty: document.getElementById('chatIncomingEmpty'),
    outgoingEmpty: document.getElementById('chatOutgoingEmpty'),
    roomView: document.getElementById('chatRoomView'),
    backBtn: document.getElementById('chatBackBtn'),
    peerName: document.getElementById('chatPeerName'),
    peerStatus: document.getElementById('chatPeerStatus'),
    messages: document.getElementById('chatMessages'),
    newMsgBtn: document.getElementById('chatNewMsgBtn'),
    composer: document.getElementById('chatComposer'),
    replyBar: document.getElementById('chatReplyBar'),
    replyName: document.getElementById('chatReplyName'),
    replyPreview: document.getElementById('chatReplyPreview'),
    replyCancel: document.getElementById('chatReplyCancel'),
    input: document.getElementById('chatInput'),
    stickerBtn: document.getElementById('chatStickerBtn'),
    stickerPanel: document.getElementById('chatStickerPanel'),
    stickerList: document.getElementById('chatStickerList'),
    stickerUpload: document.getElementById('chatStickerUpload'),
    imageInput: document.getElementById('chatImageInput'),
    fileInput: document.getElementById('chatFileInput'),
    unreadBadge: document.getElementById('chatUnreadBadge'),
    gameBtn: document.getElementById('chatGameBtn'),
    voteBtn: document.getElementById('chatVoteBtn'),
    gameDialog: document.getElementById('chatGameDialog'),
    gameError: document.getElementById('chatGameError'),
    gameCancel: document.getElementById('chatGameCancel'),
    gameRun: document.getElementById('chatGameRun'),
    roulettePanel: document.getElementById('chatRoulettePanel'),
    ladderPanel: document.getElementById('chatLadderPanel'),
    rouletteRows: document.getElementById('chatRouletteRows'),
    rouletteAdd: document.getElementById('chatRouletteAdd'),
    ladderExits: document.getElementById('chatLadderExits'),
    ladderAdd: document.getElementById('chatLadderAdd'),
    ladderHint: document.getElementById('chatLadderHint'),
    voteDialog: document.getElementById('chatVoteDialog'),
    voteForm: document.getElementById('chatVoteForm'),
    voteQuestion: document.getElementById('chatVoteQuestion'),
    voteOptions: document.getElementById('chatVoteOptions'),
    voteAdd: document.getElementById('chatVoteAdd'),
    voteCancel: document.getElementById('chatVoteCancel'),
    voteError: document.getElementById('chatVoteError'),
  };

  let gameTab = 'roulette';
  let usersTab = 'friends';
  let friendRequests = { incoming: [], outgoing: [] };

  let me = null;
  let users = [];
  let peer = null;

  function isCoarsePointer() {
    try {
      return Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
    } catch {
      return false;
    }
  }

  function isTouchLikePointer(ev) {
    return ev?.pointerType === 'touch' || (ev?.pointerType !== 'mouse' && isCoarsePointer());
  }
  let stickers = [];
  let socket = null;
  let pollTimer = null;
  let panelOpen = false;
  let lastCreated = '';
  let lastInboxAt = '';
  const seenMsgIds = new Set();
  /** peer_id -> unread message count from that person */
  const unreadByPeer = new Map();
  /** First incoming message id while scrolled away from bottom */
  let firstHiddenNewId = null;
  let pendingNewCount = 0;

  function isNearBottom(thresholdPx = 72) {
    const el = els.messages;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= thresholdPx;
  }

  function isComposing() {
    return Boolean(els.input && document.activeElement === els.input);
  }

  function setNewMsgBtn(visible) {
    if (!els.newMsgBtn) return;
    els.newMsgBtn.hidden = !visible;
    els.newMsgBtn.textContent = pendingNewCount > 1 ? `new ${pendingNewCount}` : 'new';
  }

  function clearNewMsgState() {
    firstHiddenNewId = null;
    pendingNewCount = 0;
    setNewMsgBtn(false);
    if (!els.messages) return;
    els.messages.querySelectorAll('[data-new="1"]').forEach((node) => {
      delete node.dataset.new;
    });
  }

  function jumpToNewMessages() {
    if (!els.messages) return;
    let target = null;
    if (firstHiddenNewId) {
      target = els.messages.querySelector(`[data-id="${firstHiddenNewId}"]`);
    }
    if (!target) {
      target = els.messages.querySelector('[data-new="1"]');
    }
    if (target) {
      target.scrollIntoView({ block: 'start', behavior: 'smooth' });
    } else {
      els.messages.scrollTop = els.messages.scrollHeight;
    }
    clearNewMsgState();
  }

  function unreadMessageCount() {
    let n = 0;
    for (const count of unreadByPeer.values()) {
      n += Number(count) || 0;
    }
    return n;
  }

  function updateUnreadBadge() {
    const total = unreadMessageCount();
    if (els.unreadBadge) {
      els.unreadBadge.textContent = String(total > 99 ? '99+' : total);
      els.unreadBadge.classList.toggle('is-on', total > 0);
      els.unreadBadge.setAttribute('aria-hidden', total > 0 ? 'false' : 'true');
    }
    els.openBtn?.setAttribute('aria-label', total > 0 ? `채팅 안읽음 ${total}` : '채팅');
    if (standaloneWindow && bridge?.setChatUnreadCount) {
      bridge.setChatUnreadCount(total).catch?.(() => {});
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
    if (msg.kind === 'roulette') return '룰렛';
    if (msg.kind === 'ladder') return '사다리타기';
    if (msg.kind === 'poll') return '투표';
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

  function replaceOptimisticMessage(msg) {
    if (!msg?.client_msg_id || !els.messages) return false;
    const want = String(msg.client_msg_id);
    // Only remove local pending bubbles. Matching any bubble by client_msg_id
    // deleted the already-rendered peer message on the next poll/SSE duplicate.
    const pending = Array.from(
      els.messages.querySelectorAll(
        '.chat-bubble.is-pending[data-client-msg-id], .chat-bubble[data-id^="local-"]'
      )
    ).find((el) => el.dataset.clientMsgId === want);
    if (!pending) return false;
    const oldId = pending.dataset.id;
    if (oldId) seenMsgIds.delete(oldId);
    pending.remove();
    return true;
  }

  function handleIncomingMessage(msg) {
    if (!msg?.id) return;
    bumpInboxCursor(msg.created_at);
    replaceOptimisticMessage(msg);

    const mine = msg.sender_id === sessionMe()?.id;
    const otherId = mine ? msg.recipient_id : msg.sender_id;
    const inThisRoom = Boolean(peer && otherId === peer.id);

    if (seenMsgIds.has(msg.id)) {
      if (inThisRoom && els.messages && !els.messages.querySelector(`[data-id="${msg.id}"]`)) {
        appendMessage(msg, mine);
        if (msg.created_at) lastCreated = msg.created_at;
      }
      return;
    }
    seenMsgIds.add(msg.id);

    if (inThisRoom) {
      appendMessage(msg, mine);
      if (msg.created_at) lastCreated = msg.created_at;
      if (!mine) {
        // Only mark as read when the user can actually see the room.
        if (isViewingPeer(peer.id)) {
          clearPeerUnread(peer.id);
          markRead(peer.id).catch(() => {});
        } else {
          markPeerUnread(peer.id, 1);
          renderUsers();
        }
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
    clearNewMsgState();
    clearReplyTarget();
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

  function userInitial(user) {
    const label = String(user?.display_name || user?.login_id || '?').trim();
    return label ? Array.from(label)[0].toUpperCase() : '?';
  }

  function avatarToneIndex(user) {
    const seed = String(user?.id || user?.login_id || 'u');
    let h = 0;
    for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
    return h % 5;
  }

  function renderUserAvatar(el, user) {
    if (!el) return;
    el.dataset.tone = String(avatarToneIndex(user));
    el.classList.remove('has-avatar-img');
    el.textContent = '';
    const avatarUrl = user?.avatar_url ? resolveMediaUrl(user.avatar_url) : '';
    if (avatarUrl) {
      const img = document.createElement('img');
      img.className = 'chat-avatar-img';
      img.alt = '';
      img.decoding = 'async';
      img.onerror = () => {
        img.remove();
        el.classList.remove('has-avatar-img');
        el.insertBefore(document.createTextNode(userInitial(user)), el.firstChild);
      };
      img.src = avatarUrl;
      el.classList.add('has-avatar-img');
      el.appendChild(img);
    } else {
      el.textContent = userInitial(user);
    }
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
    renderUserAvatar(document.getElementById('chatPeerAvatar'), peer);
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

  function renderRouletteCard(payload) {
    const wrap = document.createElement('div');
    wrap.className = 'chat-rich chat-roulette';
    const title = document.createElement('strong');
    title.textContent = '룰렛';
    wrap.appendChild(title);

    const stage = document.createElement('div');
    stage.className = 'chat-wheel-stage';
    const pointer = document.createElement('div');
    pointer.className = 'chat-wheel-pointer';
    pointer.setAttribute('aria-hidden', 'true');
    const wheel = document.createElement('div');
    wheel.className = 'chat-wheel';
    const items = payload.items || [];
    const segs = wheelSegments(items);
    const colors = wheelColors(items.length);
    // 0deg = top (pointer), clockwise — must match spinDegreesForWinner
    const stops = segs.map((seg, i) => `${colors[i]} ${seg.start}deg ${seg.end}deg`);
    wheel.style.background = `conic-gradient(from 0deg, ${stops.join(', ')})`;

    // Canvas labels stay inside the circle (DOM % + overflow was clipping them)
    const labelCanvas = document.createElement('canvas');
    labelCanvas.className = 'chat-wheel-label-canvas';
    const paintLabels = () => {
      const size = Math.max(1, Math.round(wheel.clientWidth || 220));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      labelCanvas.width = size * dpr;
      labelCanvas.height = size * dpr;
      labelCanvas.style.width = `${size}px`;
      labelCanvas.style.height = `${size}px`;
      const c = labelCanvas.getContext('2d');
      if (!c) return;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, size, size);
      const cx = size / 2;
      const cy = size / 2;
      const radius = size * 0.32;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = `700 ${Math.max(11, Math.round(size * 0.055))}px Pretendard, sans-serif`;
      segs.forEach((seg) => {
        const rad = ((seg.mid - 90) * Math.PI) / 180;
        const x = cx + Math.cos(rad) * radius;
        const y = cy + Math.sin(rad) * radius;
        const text = String(seg.label || '').slice(0, 8);
        c.save();
        c.translate(x, y);
        c.rotate((seg.mid * Math.PI) / 180);
        c.lineWidth = 3;
        c.strokeStyle = 'rgba(255,248,228,0.95)';
        c.strokeText(text, 0, 0);
        c.fillStyle = '#3a2f28';
        c.fillText(text, 0, 0);
        c.restore();
      });
    };
    wheel.appendChild(labelCanvas);
    requestAnimationFrame(paintLabels);

    const hub = document.createElement('div');
    hub.className = 'chat-wheel-hub';
    hub.textContent = '★';
    wheel.appendChild(hub);

    const hint = document.createElement('p');
    hint.className = 'hint chat-game-tap';
    hint.textContent = '탭해서 돌리기';
    const result = document.createElement('p');
    result.className = 'chat-rich-result';
    result.hidden = true;

    let spinning = false;
    const reveal = () => {
      const win = items[payload.winnerIndex];
      result.hidden = false;
      result.textContent = win ? `결과: ${win.label}` : '결과 없음';
      hint.textContent = '다시 보기';
    };

    stage.addEventListener('click', () => {
      if (spinning || !items.length) return;
      spinning = true;
      hint.textContent = '돌아가는 중…';
      result.hidden = true;
      wheel.classList.remove('is-spun');
      wheel.style.transition = 'none';
      wheel.style.transform = 'rotate(0deg)';
      void wheel.offsetWidth;
      const deg = spinDegreesForWinner(items, payload.winnerIndex, 5);
      wheel.style.transition = 'transform 4s cubic-bezier(0.12, 0.75, 0.12, 1)';
      wheel.style.transform = `rotate(${deg}deg)`;
      const done = () => {
        spinning = false;
        wheel.classList.add('is-spun');
        reveal();
        wheel.removeEventListener('transitionend', done);
      };
      wheel.addEventListener('transitionend', done);
      setTimeout(done, 4200);
    });

    stage.append(pointer, wheel);
    wrap.append(stage, hint, result);
    return wrap;
  }

  function drawLadderBase(ctx, payload, width, height, { activeCol = -1 } = {}) {
    const n = Math.max(payload.exits?.length || 0, payload.entries?.length || 0);
    const rows = payload.rows || 8;
    if (!ctx || n < 2) return null;
    const padX = 28;
    const padY = 32;
    const gapX = (width - padX * 2) / Math.max(1, n - 1);
    const gapY = (height - padY * 2) / Math.max(1, rows);
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = '#8a7355';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.font = 'bold 13px Pretendard, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < n; i += 1) {
      const x = padX + i * gapX;
      ctx.beginPath();
      ctx.moveTo(x, padY);
      ctx.lineTo(x, height - padY);
      ctx.stroke();
      ctx.fillStyle = i === activeCol ? '#e09100' : '#3a2f28';
      ctx.fillText(String(i + 1), x, 14);
      ctx.fillStyle = '#3a2f28';
      ctx.font = '12px Pretendard, sans-serif';
      ctx.fillText(payload.exits?.[i] || '', x, height - 12);
      ctx.font = 'bold 13px Pretendard, sans-serif';
    }
    for (let r = 0; r < rows; r += 1) {
      const y = padY + (r + 0.5) * gapY;
      for (let g = 0; g < n - 1; g += 1) {
        if (!payload.bridges?.[r]?.[g]) continue;
        ctx.beginPath();
        ctx.moveTo(padX + g * gapX, y);
        ctx.lineTo(padX + (g + 1) * gapX, y);
        ctx.stroke();
      }
    }
    return { padX, padY, gapX, gapY, rows, n, height, width };
  }

  function hitLadderTop(geom, canvas, clientX, clientY) {
    if (!geom || !canvas) return -1;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    const x = (clientX - rect.left) * scaleX;
    const y = (clientY - rect.top) * scaleY;
    if (y > geom.padY + 20) return -1;
    let best = -1;
    let bestDist = Infinity;
    for (let i = 0; i < geom.n; i += 1) {
      const cx = geom.padX + i * geom.gapX;
      const d = Math.abs(x - cx);
      if (d < bestDist && d <= Math.max(18, geom.gapX * 0.45)) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  function renderLadderCard(payload) {
    const wrap = document.createElement('div');
    wrap.className = 'chat-rich chat-ladder';
    const title = document.createElement('strong');
    title.textContent = '사다리타기';
    wrap.appendChild(title);

    const canvas = document.createElement('canvas');
    canvas.className = 'chat-ladder-canvas';
    const n = Math.max(payload.exits?.length || 0, payload.entries?.length || 0);
    const rows = payload.rows || 8;
    const width = Math.max(220, n * 64);
    const height = Math.max(220, rows * 22 + 64);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    let geom = drawLadderBase(ctx, payload, width, height);

    const hint = document.createElement('p');
    hint.className = 'hint chat-game-tap';
    hint.textContent = '상단 번호를 눌러 따라가기';
    const result = document.createElement('p');
    result.className = 'chat-rich-result';
    result.hidden = true;

    const colors = ['#e09100', '#e45757', '#4d96ff', '#1f8f4e', '#9b59b6'];
    let animating = false;

    const animateOne = async (startCol) => {
      if (!ctx || !geom || animating || startCol < 0) return;
      animating = true;
      hint.textContent = '따라가는 중…';
      result.hidden = true;
      geom = drawLadderBase(ctx, payload, width, height, { activeCol: startCol });
      const { points, endCol } = ladderPathPoints(startCol, payload, geom);
      ctx.strokeStyle = colors[startCol % colors.length];
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 1; i < points.length; i += 1) {
        const a = points[i - 1];
        const b = points[i];
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        await new Promise((r) => setTimeout(r, 36));
      }
      const item = payload.exits?.[endCol] ?? payload.exits?.[payload.mapping?.[startCol]] ?? '?';
      result.hidden = false;
      result.textContent = `${startCol + 1} → ${item}`;
      hint.textContent = '다른 번호를 눌러 보세요';
      animating = false;
    };

    canvas.addEventListener('click', (ev) => {
      if (animating) return;
      const col = hitLadderTop(geom, canvas, ev.clientX, ev.clientY);
      if (col < 0) {
        hint.textContent = '상단 번호를 눌러 주세요';
        return;
      }
      animateOne(col).catch(() => {
        animating = false;
      });
    });

    wrap.append(canvas, hint, result);
    return wrap;
  }

  function renderPollCard(msg, payload) {
    const wrap = document.createElement('div');
    wrap.className = 'chat-rich chat-poll';
    wrap.dataset.pollId = msg.id;
    const title = document.createElement('strong');
    title.textContent = payload.question || '투표';
    wrap.appendChild(title);
    const poll = msg.poll || { counts: {}, total: 0, my_option: null };
    const total = Number(poll.total) || 0;
    (payload.options || []).forEach((opt, idx) => {
      const count = Number(poll.counts?.[String(idx)] || 0);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-poll-option';
      if (poll.my_option === idx) btn.classList.add('is-mine');
      const pct = total > 0 ? Math.round((count / total) * 100) : 0;
      btn.innerHTML = `<span>${opt}</span><span>${count}표 · ${pct}%</span>`;
      btn.addEventListener('click', async () => {
        try {
          const data = await votePoll(msg.id, idx);
          if (data?.message) replaceRichMessage(data.message);
        } catch (err) {
          alert(err?.message || '투표 실패');
        }
      });
      wrap.appendChild(btn);
    });
    const foot = document.createElement('p');
    foot.className = 'hint';
    foot.textContent = `총 ${total}표`;
    wrap.appendChild(foot);
    return wrap;
  }

  function renderRichMessage(msg) {
    const payload = parseGamePayload(msg.body) || {};
    if (msg.kind === 'roulette' || payload.type === 'roulette') {
      return renderRouletteCard(payload);
    }
    if (msg.kind === 'ladder' || payload.type === 'ladder') {
      return renderLadderCard(payload);
    }
    return renderPollCard(msg, payload);
  }

  function replaceRichMessage(msg) {
    if (!els.messages || !msg?.id) return;
    const li = els.messages.querySelector(`[data-id="${msg.id}"]`);
    if (!li) {
      appendMessage(msg, msg.sender_id === sessionMe()?.id);
      return;
    }
    const rich = li.querySelector('.chat-rich');
    const next = renderRichMessage(msg);
    if (rich) rich.replaceWith(next);
    else li.insertBefore(next, li.firstChild);
    refreshMessageChrome(li, msg);
  }

  const REACTION_EMOJIS = ['❤️', '👍', '😂', '😢', '😮', '🔥', '👏', '🎉'];
  let replyTarget = null;

  function clearReplyTarget() {
    replyTarget = null;
    if (els.replyBar) els.replyBar.hidden = true;
    if (els.replyName) els.replyName.textContent = '답장';
    if (els.replyPreview) els.replyPreview.textContent = '';
  }

  function setReplyTarget(msg) {
    if (!msg?.id) return;
    replyTarget = {
      id: msg.id,
      sender_name:
        msg.reply_label ||
        senderLabel(msg.sender_id) ||
        msg.reply_to?.sender_name ||
        '상대',
      preview: previewBody(msg),
    };
    if (els.replyBar) els.replyBar.hidden = false;
    if (els.replyName) els.replyName.textContent = replyTarget.sender_name;
    if (els.replyPreview) els.replyPreview.textContent = replyTarget.preview;
    els.input?.focus();
  }

  function takeReplyToId() {
    const id = replyTarget?.id || null;
    clearReplyTarget();
    return id;
  }

  function scrollToMessageId(messageId) {
    if (!els.messages || !messageId) return;
    const target = els.messages.querySelector(`[data-id="${messageId}"]`);
    if (!target) return;
    target.classList.add('chat-bubble-flash');
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    window.setTimeout(() => target.classList.remove('chat-bubble-flash'), 1200);
  }

  function renderReplyQuote(msg) {
    if (!msg?.reply_to?.id) return null;
    const quote = document.createElement('button');
    quote.type = 'button';
    quote.className = 'chat-reply-quote';
    quote.innerHTML = `<strong>${escapeHtml(
      msg.reply_to.sender_name || '상대'
    )}</strong><span>${escapeHtml(msg.reply_to.body || '')}</span>`;
    quote.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      scrollToMessageId(msg.reply_to.id);
    });
    return quote;
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderReactionRow(msg) {
    const wrap = document.createElement('div');
    wrap.className = 'chat-reaction-row';
    const list = Array.isArray(msg.reactions) ? msg.reactions : [];
    for (const item of list) {
      if (!item?.emoji || !item.count) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `chat-reaction-chip${item.mine ? ' is-mine' : ''}`;
      btn.textContent = `${item.emoji} ${item.count}`;
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        toggleReaction(msg.id, item.emoji);
      });
      wrap.appendChild(btn);
    }
    if (!wrap.childElementCount) wrap.hidden = true;
    return wrap;
  }

  let reactionPicker = null;
  let pickerMsg = null;

  function hideReactionPicker() {
    if (!reactionPicker) return;
    reactionPicker.hidden = true;
    reactionPicker.dataset.messageId = '';
    pickerMsg = null;
  }

  function ensureReactionPicker() {
    if (reactionPicker?.isConnected) return reactionPicker;
    const root = document.createElement('div');
    root.id = 'chatReactionPicker';
    root.className = 'chat-reaction-picker';
    root.hidden = true;
    root.innerHTML = `
      <div class="chat-reaction-picker-row chat-reaction-picker-actions">
        <button type="button" class="chat-reaction-reply" data-action="reply">답장</button>
        <button type="button" class="chat-reaction-act" data-action="copy">복사</button>
        <button type="button" class="chat-reaction-act" data-action="todo">할 일 추가</button>
      </div>
      <div class="chat-reaction-picker-row chat-reaction-picker-emojis">
        ${REACTION_EMOJIS.map(
          (emoji) =>
            `<button type="button" class="chat-reaction-pick" data-emoji="${emoji}">${emoji}</button>`
        ).join('')}
      </div>
      <div class="chat-reaction-picker-row chat-reaction-picker-unsend" hidden>
        <button type="button" class="chat-reaction-unsend" data-action="unsend">취소</button>
      </div>
    `;
    root.addEventListener('click', (ev) => {
      const replyBtn = ev.target?.closest?.('[data-action="reply"]');
      if (replyBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        const target = pickerMsg;
        hideReactionPicker();
        if (target) setReplyTarget(target);
        return;
      }
      const copyBtn = ev.target?.closest?.('[data-action="copy"]');
      if (copyBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        const target = pickerMsg;
        hideReactionPicker();
        if (target) copyMessageText(target);
        return;
      }
      const todoBtn = ev.target?.closest?.('[data-action="todo"]');
      if (todoBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        const target = pickerMsg;
        hideReactionPicker();
        if (target) addMessageToTodo(target);
        return;
      }
      const unsendBtn = ev.target?.closest?.('[data-action="unsend"]');
      if (unsendBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        const target = pickerMsg;
        hideReactionPicker();
        if (target?.id) unsendOwnMessage(target.id);
        return;
      }
      const btn = ev.target?.closest?.('[data-emoji]');
      if (!btn) return;
      ev.preventDefault();
      ev.stopPropagation();
      const messageId = root.dataset.messageId;
      const emoji = btn.getAttribute('data-emoji');
      // Keep picker open so multiple reactions can be toggled.
      if (messageId && emoji) toggleReaction(messageId, emoji);
    });
    document.addEventListener('pointerdown', (ev) => {
      if (!root.hidden && !root.contains(ev.target)) hideReactionPicker();
    });
    document.body.appendChild(root);
    reactionPicker = root;
    return root;
  }

  function placePickerNear(li, clientX, clientY) {
    const picker = ensureReactionPicker();
    picker.hidden = false;
    const pad = 8;
    const width = picker.offsetWidth || 320;
    const height = picker.offsetHeight || 48;
    let left;
    let top;
    if (Number.isFinite(clientX) && Number.isFinite(clientY)) {
      left = clientX - width / 2;
      top = clientY - height - 12;
    } else {
      const rect = li.getBoundingClientRect();
      left = rect.left + rect.width / 2 - width / 2;
      top = rect.top - height - 10;
      if (top < pad) top = Math.min(window.innerHeight - height - pad, rect.bottom + 10);
    }
    left = Math.max(pad, Math.min(left, window.innerWidth - width - pad));
    top = Math.max(pad, Math.min(top, window.innerHeight - height - pad));
    picker.style.left = `${Math.round(left)}px`;
    picker.style.top = `${Math.round(top)}px`;
  }

  function extractMessageText(msg) {
    if (!msg) return '';
    if (msg.body && String(msg.body).trim()) return String(msg.body).trim();
    if (msg.kind === 'file' && msg.file?.name) return msg.file.name;
    if (msg.kind === 'image' && msg.file?.name) return `[이미지] ${msg.file.name}`;
    if (msg.kind === 'sticker' && msg.sticker?.label) return msg.sticker.label;
    return '';
  }

  async function copyMessageText(msg) {
    const text = extractMessageText(msg);
    if (!text) {
      showToast('복사할 텍스트가 없어요', { duration: 2000 });
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast('메시지를 복사했어요', { duration: 2000 });
    } catch {
      showToast('복사에 실패했어요', { duration: 2000 });
    }
  }

  async function addMessageToTodo(msg) {
    const text = extractMessageText(msg);
    if (!text) {
      showToast('할 일로 등록할 내용이 없어요', { duration: 2200 });
      return;
    }
    const title = text.replace(/\s+/g, ' ').slice(0, 120);
    if (typeof window.__usagiAddTodoFromChat === 'function') {
      await window.__usagiAddTodoFromChat(title);
      return;
    }
    try {
      const remote = await fetchTodosRemote();
      const list = Array.isArray(remote?.todos) ? remote.todos.slice() : [];
      const minOrder = list.reduce((m, t) => (Number.isFinite(t.order) ? Math.min(m, t.order) : m), 0);
      list.unshift({
        id: uid(),
        title,
        done: false,
        important: false,
        color: '#f0c94a',
        startDate: null,
        endDate: null,
        remindAt: null,
        repeat: { type: 'none' },
        notified: false,
        order: minOrder - 1,
        createdAt: Date.now(),
      });
      await saveTodosRemote(list);
      try {
        localStorage.setItem('usagi_todo_sync_ping_v1', String(Date.now()));
      } catch {
        /* ignore */
      }
      showToast('할 일에 추가했어요! ✨', { duration: 2500 });
    } catch (err) {
      showToast(err?.message || '할 일 추가에 실패했어요', { duration: 2500 });
    }
  }

  function showReactionPicker(li, msg, point) {
    if (!li || !msg?.id) return;
    const picker = ensureReactionPicker();
    picker.dataset.messageId = msg.id;
    pickerMsg = msg;
    const mine = msg.sender_id === sessionMe()?.id;
    const unsendRow = picker.querySelector('.chat-reaction-picker-unsend');
    if (unsendRow) unsendRow.hidden = !mine;
    placePickerNear(li, point?.x, point?.y);
  }

  async function unsendOwnMessage(messageId) {
    if (!messageId) return;
    if (!window.confirm('이 메시지를 취소할까요?')) return;
    try {
      await unsendMessage(messageId);
      removeMessageById(messageId);
    } catch (err) {
      alert(err.message || '취소 실패');
    }
  }

  function removeMessageById(messageId) {
    if (!els.messages || !messageId) return;
    els.messages.querySelector(`[data-id="${messageId}"]`)?.remove();
    seenMsgIds.delete(messageId);
  }

  function bindBubbleGestures(li, msg) {
    if (!li || li.dataset.gesturesBound === '1') return;
    li.dataset.gesturesBound = '1';

    const hint = document.createElement('div');
    hint.className = 'chat-swipe-reply-hint';
    hint.textContent = '답장';
    hint.setAttribute('aria-hidden', 'true');
    li.appendChild(hint);

    let longTimer = 0;
    let startX = 0;
    let startY = 0;
    let tracking = false;
    let moved = false;
    let swiping = false;
    let touchPointer = false;
    const LONG_MS = 420;
    const REPLY_DX = -64;

    const clearLong = () => {
      if (longTimer) {
        window.clearTimeout(longTimer);
        longTimer = 0;
      }
    };

    const resetSwipe = () => {
      li.classList.remove('is-swiping');
      li.style.removeProperty('--swipe-x');
      hint.classList.remove('is-on');
    };

    li.addEventListener(
      'pointerdown',
      (ev) => {
        if (ev.button != null && ev.button !== 0) return;
        if (ev.target?.closest?.('a,button,audio,input,textarea,label,.chat-reply-quote,.chat-reaction-chip')) {
          return;
        }
        touchPointer = isTouchLikePointer(ev);
        tracking = true;
        moved = false;
        swiping = false;
        startX = ev.clientX;
        startY = ev.clientY;
        clearLong();
        // Long-press reactions: mobile/touch only (PC uses right-click).
        if (!touchPointer) return;
        longTimer = window.setTimeout(() => {
          longTimer = 0;
          if (!tracking || moved) return;
          try {
            li.setPointerCapture?.(ev.pointerId);
          } catch {
            /* ignore */
          }
          showReactionPicker(li, msg);
          if (navigator.vibrate) {
            try {
              navigator.vibrate(12);
            } catch {
              /* ignore */
            }
          }
        }, LONG_MS);
      },
      { passive: true }
    );

    li.addEventListener(
      'pointermove',
      (ev) => {
        if (!tracking) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!moved && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
          moved = true;
          clearLong();
        }
        // Left swipe → reply (touch / mobile only)
        if (!touchPointer) return;
        if (dx < -12 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          swiping = true;
          const x = Math.max(-96, dx);
          li.classList.add('is-swiping');
          li.style.setProperty('--swipe-x', `${x}px`);
          hint.classList.toggle('is-on', x <= REPLY_DX);
          ev.preventDefault();
        } else if (!swiping && Math.abs(dy) > Math.abs(dx)) {
          clearLong();
        }
      },
      { passive: false }
    );

    const endPointer = (ev) => {
      if (!tracking) return;
      tracking = false;
      clearLong();
      const dx = (ev?.clientX ?? startX) - startX;
      const shouldReply = touchPointer && swiping && dx <= REPLY_DX;
      resetSwipe();
      if (shouldReply) setReplyTarget(msg);
      swiping = false;
      touchPointer = false;
    };

    li.addEventListener('pointerup', endPointer);
    li.addEventListener('pointercancel', endPointer);
    li.addEventListener('lostpointercapture', () => {
      tracking = false;
      clearLong();
      resetSwipe();
      swiping = false;
      touchPointer = false;
    });

    // PC: right-click → reply (own line) + reactions (+ unsend for mine)
    li.addEventListener('contextmenu', (ev) => {
      if (ev.target?.closest?.('a,button,audio,input,textarea,label')) return;
      ev.preventDefault();
      showReactionPicker(li, msg, { x: ev.clientX, y: ev.clientY });
    });
  }

  async function toggleReaction(messageId, emoji) {
    try {
      const data = await reactMessage(messageId, emoji);
      if (data?.message) applyMessageUpdate(data.message);
    } catch (err) {
      alert(err.message || '리액션 실패');
    }
  }

  function refreshMessageChrome(li, msg) {
    if (!li || !msg) return;
    let quote = li.querySelector('.chat-reply-quote');
    const nextQuote = renderReplyQuote(msg);
    if (quote && nextQuote) quote.replaceWith(nextQuote);
    else if (quote && !nextQuote) quote.remove();
    else if (!quote && nextQuote) li.insertBefore(nextQuote, li.firstChild);

    let reactions = li.querySelector('.chat-reaction-row');
    const nextReactions = renderReactionRow(msg);
    if (reactions) reactions.replaceWith(nextReactions);
    else li.appendChild(nextReactions);

    li.querySelector('.chat-msg-actions')?.remove();
    bindBubbleGestures(li, msg);
  }

  function applyMessageUpdate(msg) {
    if (!msg?.id || !els.messages) return;
    const li = els.messages.querySelector(`[data-id="${msg.id}"]`);
    if (!li) return;
    refreshMessageChrome(li, msg);
    if (msg.kind === 'poll') replaceRichMessage(msg);
  }

  let imageLightbox = null;

  function ensureImageLightbox() {
    if (imageLightbox?.isConnected) return imageLightbox;
    const root = document.createElement('div');
    root.id = 'chatImageLightbox';
    root.className = 'chat-image-lightbox';
    root.hidden = true;
    root.innerHTML = `
      <div class="chat-image-lightbox-bar">
        <a class="chat-image-lightbox-dl" download target="_blank" rel="noopener">저장</a>
        <button type="button" class="chat-image-lightbox-close" aria-label="닫기">×</button>
      </div>
      <img class="chat-image-lightbox-img" alt="" />
    `;
    const img = root.querySelector('.chat-image-lightbox-img');
    const dlLink = root.querySelector('.chat-image-lightbox-dl');
    const closeBtn = root.querySelector('.chat-image-lightbox-close');
    const close = () => {
      root.hidden = true;
      if (img) img.removeAttribute('src');
      document.body.classList.remove('chat-lightbox-open');
    };
    closeBtn?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    });
    root.addEventListener('click', (ev) => {
      if (ev.target === root) close();
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && !root.hidden) close();
    });
    // Basic pinch/drag friendly: allow pan-zoom via browser on the image itself
    let lastTap = 0;
    img?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const now = Date.now();
      if (now - lastTap < 320) close();
      lastTap = now;
    });
    document.body.appendChild(root);
    imageLightbox = { root, img, dlLink, close, isConnected: true };
    return imageLightbox;
  }

  function openImageLightbox(src, alt = '') {
    if (!src) return;
    const box = ensureImageLightbox();
    if (box.img) {
      box.img.src = src;
      box.img.alt = alt || 'image';
    }
    if (box.dlLink) {
      box.dlLink.href = src;
      box.dlLink.download = alt || 'usagi-image.png';
    }
    box.root.hidden = false;
    document.body.classList.add('chat-lightbox-open');
  }

  let lastRenderedDateKey = '';

  function appendMessage(msg, mine, { forceScroll = false } = {}) {
    if (!els.messages || !msg) return;
    const existing = els.messages.querySelector(`[data-id="${msg.id}"]`);
    if (existing) {
      refreshMessageChrome(existing, msg);
      return;
    }
    const nearBottom = isNearBottom();
    const composing = isComposing();

    const dateKey = getDateKey(msg.created_at);
    if (dateKey && dateKey !== lastRenderedDateKey) {
      const divider = document.createElement('li');
      divider.className = 'chat-date-divider';
      divider.dataset.dateKey = dateKey;
      const pill = document.createElement('span');
      pill.textContent = formatDateDivider(msg.created_at);
      divider.appendChild(pill);
      els.messages.appendChild(divider);
      lastRenderedDateKey = dateKey;
    }

    const li = document.createElement('li');
    li.className = `chat-bubble${mine ? ' mine' : ''}`;
    li.dataset.id = msg.id;
    if (msg.client_msg_id) li.dataset.clientMsgId = msg.client_msg_id;
    if (String(msg.id).startsWith('local-')) li.classList.add('is-pending');

    const quote = renderReplyQuote(msg);
    if (quote) li.appendChild(quote);

    if (msg.kind === 'sticker' && msg.sticker?.url) {
      li.classList.add('is-sticker');
      const img = document.createElement('img');
      img.src = resolveMediaUrl(msg.sticker.url);
      img.alt = msg.sticker.label || 'sticker';
      img.className = 'chat-sticker-img';
      li.appendChild(img);
    } else if (msg.kind === 'image' && msg.file?.url) {
      const img = document.createElement('img');
      const src = resolveMediaUrl(msg.file.url);
      img.src = src;
      img.alt = msg.file.name || 'image';
      img.className = 'chat-media-img';
      img.loading = 'lazy';
      img.setAttribute('role', 'button');
      img.tabIndex = 0;
      img.title = '탭해서 확대';
      const open = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        openImageLightbox(src, img.alt);
      };
      img.addEventListener('click', open);
      img.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          open(ev);
        }
      });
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
    } else if (msg.kind === 'roulette' || msg.kind === 'ladder' || msg.kind === 'poll') {
      li.classList.add('is-rich');
      li.appendChild(renderRichMessage(msg));
    } else {
      appendLinkifiedText(li, msg.body || '');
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
    li.appendChild(renderReactionRow(msg));
    bindBubbleGestures(li, msg);
    els.messages.appendChild(li);

    const gap = 8;
    const msgHeight = Math.max(li.offsetHeight, 1) + gap;

    if (forceScroll || mine || nearBottom) {
      els.messages.scrollTop = els.messages.scrollHeight;
      if (isNearBottom()) clearNewMsgState();
    } else if (composing) {
      // Keep following while typing: move down by the new bubble height.
      els.messages.scrollTop += msgHeight;
      if (isNearBottom()) clearNewMsgState();
    } else if (!mine) {
      li.dataset.new = '1';
      if (!firstHiddenNewId) firstHiddenNewId = String(msg.id);
      pendingNewCount += 1;
      setNewMsgBtn(true);
    }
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

      const avatar = document.createElement('div');
      avatar.className = 'chat-user-avatar';
      renderUserAvatar(avatar, user);
      const statusDot = document.createElement('span');
      statusDot.className = `chat-avatar-dot${user.online ? ' on' : ''}`;
      avatar.appendChild(statusDot);

      const main = document.createElement('div');
      main.className = 'chat-user-main';
      const name = document.createElement('div');
      name.className = 'chat-user-name';
      name.textContent = user.display_name || user.login_id;
      const meta = document.createElement('div');
      meta.className = 'chat-user-meta';
      meta.innerHTML = `<span class="chat-user-status-label${user.online ? ' on' : ''}">${
        user.online ? '온라인' : '오프라인'
      }</span><span class="chat-user-id">@${escapeHtml(user.login_id)}</span>`;
      main.append(name, meta);
      li.append(avatar, main);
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
    if (els.adminBar) els.adminBar.hidden = !sessionMe()?.is_admin || usersTab !== 'friends';
    onUsersUpdated?.(users);
  }

  function setUsersTab(tab) {
    usersTab = tab === 'requests' ? 'requests' : 'friends';
    els.tabFriends?.classList.toggle('is-active', usersTab === 'friends');
    els.tabRequests?.classList.toggle('is-active', usersTab === 'requests');
    if (els.friendsPane) els.friendsPane.hidden = usersTab !== 'friends';
    if (els.requestsPane) els.requestsPane.hidden = usersTab !== 'requests';
    if (els.adminBar) els.adminBar.hidden = !sessionMe()?.is_admin || usersTab !== 'friends';
    if (usersTab === 'requests') refreshFriendRequests().catch(() => {});
  }

  function setRequestBadge(count) {
    if (!els.requestBadge) return;
    const n = Number(count) || 0;
    els.requestBadge.hidden = n <= 0;
    els.requestBadge.textContent = n > 99 ? '99+' : String(n);
  }

  function renderFriendRequests() {
    const incoming = friendRequests.incoming || [];
    const outgoing = friendRequests.outgoing || [];
    setRequestBadge(incoming.length);

    if (els.incomingRequests) {
      els.incomingRequests.innerHTML = '';
      for (const req of incoming) {
        const li = document.createElement('li');
        li.className = 'chat-request-item';
        const from = req.from_user || {};
        li.innerHTML = `
          <div class="chat-request-main">
            <div class="chat-user-name">${escapeHtml(from.display_name || from.login_id || '상대')}</div>
            <div class="chat-user-meta">${escapeHtml(from.login_id || '')}</div>
          </div>
        `;
        const actions = document.createElement('div');
        actions.className = 'chat-request-actions';
        const accept = document.createElement('button');
        accept.type = 'button';
        accept.className = 'primary-btn';
        accept.textContent = '수락';
        accept.addEventListener('click', async () => {
          try {
            const data = await acceptFriendRequest(req.id);
            if (Array.isArray(data?.users)) users = data.users;
            await refreshFriendRequests();
            renderUsers();
          } catch (err) {
            alert(err.message || '수락 실패');
          }
        });
        const reject = document.createElement('button');
        reject.type = 'button';
        reject.className = 'ghost-btn';
        reject.textContent = '거절';
        reject.addEventListener('click', async () => {
          try {
            await rejectFriendRequest(req.id);
            await refreshFriendRequests();
          } catch (err) {
            alert(err.message || '거절 실패');
          }
        });
        actions.append(accept, reject);
        li.appendChild(actions);
        els.incomingRequests.appendChild(li);
      }
    }
    if (els.incomingEmpty) els.incomingEmpty.hidden = incoming.length > 0;

    if (els.outgoingRequests) {
      els.outgoingRequests.innerHTML = '';
      for (const req of outgoing) {
        const li = document.createElement('li');
        li.className = 'chat-request-item';
        const to = req.to_user || {};
        li.innerHTML = `
          <div class="chat-request-main">
            <div class="chat-user-name">${escapeHtml(to.display_name || to.login_id || '상대')}</div>
            <div class="chat-user-meta">대기 중 · ${escapeHtml(to.login_id || '')}</div>
          </div>
        `;
        els.outgoingRequests.appendChild(li);
      }
    }
    if (els.outgoingEmpty) els.outgoingEmpty.hidden = outgoing.length > 0;
  }

  async function refreshFriendRequests() {
    const data = await listFriendRequests();
    friendRequests = {
      incoming: data.incoming || [],
      outgoing: data.outgoing || [],
    };
    renderFriendRequests();
    return friendRequests;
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

  async function sendBuiltinUsagiSticker(preset) {
    if (!peer || !preset) return;
    try {
      let existing = stickers.find((s) => s.label === preset.label);
      if (!existing) {
        const res = await fetch(preset.url);
        const blob = await res.blob();
        const file = new File([blob], preset.filename, { type: 'image/png' });
        const uploaded = await uploadSticker(file, preset.label);
        existing = uploaded?.sticker;
        if (existing) {
          stickers = [existing, ...stickers.filter((s) => s.id !== existing.id)];
          writeStickerCache(stickers);
        }
      }
      if (!existing?.id) throw new Error('스티커 준비 실패');
      const { message } = await sendMessage({
        peer_id: peer.id,
        kind: 'sticker',
        sticker_id: existing.id,
        client_msg_id: uid(),
        reply_to_id: takeReplyToId(),
      });
      appendMessage(message, true);
      els.stickerPanel?.classList.remove('open');
      els.stickerBtn?.classList.remove('is-active');
    } catch (err) {
      alert(err.message || '전송 실패');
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

    const builtinLabels = new Set(BUILTIN_USAGI_STICKERS.map((p) => p.label));
    for (const preset of BUILTIN_USAGI_STICKERS) {
      const wrap = document.createElement('div');
      wrap.className = 'chat-sticker-item is-builtin';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-sticker-send';
      btn.title = preset.label;
      const img = document.createElement('img');
      img.src = preset.url;
      img.alt = preset.label;
      btn.appendChild(img);
      btn.addEventListener('click', () => sendBuiltinUsagiSticker(preset));
      wrap.appendChild(btn);
      els.stickerList.appendChild(wrap);
    }

    for (const sticker of stickers) {
      if (builtinLabels.has(sticker.label) || LEGACY_BUILTIN_STICKER_LABELS.has(sticker.label)) {
        continue;
      }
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
            reply_to_id: takeReplyToId(),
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
      renderUserAvatar(document.getElementById('chatPeerAvatar'), peer);
      setPeerOnline(Boolean(peer.online));
    }
    renderUsers();
  }

  let chatSearchMatches = [];
  let chatSearchIdx = -1;

  function clearChatSearch() {
    chatSearchMatches.forEach((el) => el.classList.remove('chat-search-hit', 'chat-search-current'));
    chatSearchMatches = [];
    chatSearchIdx = -1;
    const countEl = document.getElementById('chatSearchCount');
    if (countEl) countEl.textContent = '';
  }

  function runChatSearch(query) {
    clearChatSearch();
    const q = String(query || '').trim().toLowerCase();
    const countEl = document.getElementById('chatSearchCount');
    if (!q || !els.messages) return;
    const bubbles = Array.from(els.messages.querySelectorAll('.chat-bubble:not(.is-sticker)'));
    chatSearchMatches = bubbles.filter((b) => String(b.textContent || '').toLowerCase().includes(q));
    chatSearchMatches.forEach((b) => b.classList.add('chat-search-hit'));
    if (!chatSearchMatches.length) {
      if (countEl) countEl.textContent = '0/0';
      return;
    }
    chatSearchIdx = chatSearchMatches.length - 1;
    focusChatSearchMatch();
  }

  function focusChatSearchMatch() {
    const countEl = document.getElementById('chatSearchCount');
    chatSearchMatches.forEach((b) => b.classList.remove('chat-search-current'));
    if (chatSearchIdx < 0 || chatSearchIdx >= chatSearchMatches.length) {
      if (countEl) countEl.textContent = '';
      return;
    }
    const target = chatSearchMatches[chatSearchIdx];
    target.classList.add('chat-search-current');
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (countEl) countEl.textContent = `${chatSearchIdx + 1}/${chatSearchMatches.length}`;
  }

  (function bindChatSearch() {
    const toggle = document.getElementById('chatSearchToggle');
    const bar = document.getElementById('chatSearchBar');
    const input = document.getElementById('chatSearchInput');
    const prev = document.getElementById('chatSearchPrev');
    const next = document.getElementById('chatSearchNext');
    const close = document.getElementById('chatSearchClose');
    if (!toggle || !bar || !input) return;

    const closeBar = () => {
      bar.hidden = true;
      input.value = '';
      clearChatSearch();
    };

    toggle.addEventListener('click', () => {
      bar.hidden = !bar.hidden;
      if (!bar.hidden) input.focus();
      else closeBar();
    });
    close?.addEventListener('click', closeBar);
    input.addEventListener('input', () => runChatSearch(input.value));
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        closeBar();
      } else if (ev.key === 'Enter' && chatSearchMatches.length) {
        ev.preventDefault();
        chatSearchIdx = ev.shiftKey
          ? (chatSearchIdx - 1 + chatSearchMatches.length) % chatSearchMatches.length
          : (chatSearchIdx + 1) % chatSearchMatches.length;
        focusChatSearchMatch();
      }
    });
    prev?.addEventListener('click', () => {
      if (!chatSearchMatches.length) return;
      chatSearchIdx = (chatSearchIdx - 1 + chatSearchMatches.length) % chatSearchMatches.length;
      focusChatSearchMatch();
    });
    next?.addEventListener('click', () => {
      if (!chatSearchMatches.length) return;
      chatSearchIdx = (chatSearchIdx + 1) % chatSearchMatches.length;
      focusChatSearchMatch();
    });
  })();

  async function loadHistory() {
    if (!peer) return '';
    const data = await listMessages(peer.id);
    if (els.messages) els.messages.innerHTML = '';
    lastRenderedDateKey = '';
    clearChatSearch();
    clearNewMsgState();
    let lastAt = '';
    for (const msg of data.messages || []) {
      if (msg?.id) seenMsgIds.add(msg.id);
      appendMessage(msg, msg.sender_id === sessionMe()?.id, { forceScroll: true });
      if (msg.created_at) lastAt = msg.created_at;
      bumpInboxCursor(msg.created_at);
    }
    if (els.messages) els.messages.scrollTop = els.messages.scrollHeight;
    if (isViewingPeer(peer.id)) {
      await markRead(peer.id);
      clearPeerUnread(peer.id);
    }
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
      if (myId && msg.sender_id === myId) continue;
      if (isViewingPeer(msg.sender_id)) {
        // Ensure the open room shows the bubble; do not only mark seen.
        handleIncomingMessage(msg);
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
    let realtimeLive = false;
    const POLL_FAST_MS = 2000;
    const POLL_SLOW_MS = 45000;

    const onRealtime = (event, payload) => {
      if (event === 'hello') return;
      if (event === 'presence.updated' || event === 'users.updated') {
        refreshUsers().catch(() => {});
      }
      if (event === 'message.new' && payload?.message) {
        handleIncomingMessage(payload.message);
      }
      if (event === 'message.updated' && payload?.message) {
        applyMessageUpdate(payload.message);
      }
      if (event === 'message.deleted' && payload?.id) {
        removeMessageById(payload.id);
      }
      if (event === 'friends.updated') {
        refreshUsers().catch(() => {});
        refreshFriendRequests().catch(() => {});
      }
      if (event === 'poll.updated' && payload?.message) {
        replaceRichMessage(payload.message);
      }
      if (event === 'read.updated' && payload?.reader_id) {
        clearOutgoingUnreadForReader(payload.reader_id);
      }
    };

    async function runPollTick() {
      try {
        const data = await syncChat({
          inbox_after: lastInboxAt || '',
          peer_id: peer?.id || '',
          messages_after: peer && lastCreated ? lastCreated : '',
        });
        if (data?.users) {
          users = data.users;
          if (peer) {
            const fresh = users.find((u) => u.id === peer.id);
            if (fresh) {
              peer = fresh;
              setPeerOnline(Boolean(peer.online));
            }
          }
        }
        for (const msg of data?.inbox || []) {
          handleIncomingMessage(msg);
        }
        for (const msg of data?.messages || []) {
          handleIncomingMessage(msg);
        }
        await syncOutgoingReadState().catch(() => {});
        await syncUnreadFromInbox({ bumpCursor: false });
      } catch {
        /* ignore */
      }
    }

    function schedulePoll(ms) {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      pollTimer = setInterval(() => {
        runPollTick();
      }, ms);
    }

    socket = connectSocket(onRealtime, {
      onStatus(status) {
        realtimeLive = status === 'open';
        schedulePoll(realtimeLive ? POLL_SLOW_MS : POLL_FAST_MS);
      },
    });

    // Backup poll until realtime connects (or if it never does).
    schedulePoll(POLL_FAST_MS);
    runPollTick();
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
    try {
      await refreshFriendRequests();
    } catch (err) {
      console.error('[chat friends]', err);
    }
    setUsersTab('friends');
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
    const input = els.input;
    if (!input) return;
    const mobile = document.documentElement.classList.contains('is-mobile-web');
    const max = mobile ? 96 : 140;
    const min = mobile ? 36 : 44;
    const focused = document.activeElement === input;
    let measured = min;
    if (focused) {
      // height:'auto' on a focused field makes iOS drop the keyboard.
      const clone = input.cloneNode(true);
      clone.value = input.value;
      clone.style.position = 'absolute';
      clone.style.left = '-9999px';
      clone.style.height = 'auto';
      clone.style.minHeight = '0';
      clone.style.maxHeight = 'none';
      clone.style.width = `${Math.max(1, input.getBoundingClientRect().width)}px`;
      clone.style.visibility = 'hidden';
      clone.style.pointerEvents = 'none';
      (input.parentElement || document.body).appendChild(clone);
      measured = clone.scrollHeight || min;
      clone.remove();
    } else {
      input.style.height = 'auto';
      measured = input.scrollHeight || min;
    }
    input.style.height = `${Math.min(max, Math.max(min, measured))}px`;
    // Show the scrollbar only when content exceeds the max height.
    input.style.overflowY = measured > max + 1 ? 'auto' : 'hidden';
  }

  /** Keep latest messages visible above the on-screen keyboard. */
  function pinChatToKeyboard() {
    if (!panelOpen && !standaloneWindow) return;
    if (!els.roomView || els.roomView.classList.contains('hidden')) return;
    // Scrolling the window while the field is focused dismisses the iOS keyboard.
    if (!isComposing()) {
      try {
        window.scrollTo(0, 0);
        document.documentElement.scrollTop = 0;
        if (document.body) document.body.scrollTop = 0;
      } catch {
        /* ignore */
      }
    }
    if (els.messages) {
      els.messages.scrollTop = els.messages.scrollHeight;
    }
    clearNewMsgState();
  }

  let keyboardPinTimer = 0;
  function schedulePinChatToKeyboard() {
    if (keyboardPinTimer) window.clearTimeout(keyboardPinTimer);
    // iOS keyboard animates; pin a few times while the viewport settles.
    pinChatToKeyboard();
    keyboardPinTimer = window.setTimeout(() => {
      pinChatToKeyboard();
      keyboardPinTimer = window.setTimeout(pinChatToKeyboard, 180);
    }, 60);
  }

  function keepChatInputFocus() {
    const input = els.input;
    if (!input) return;
    try {
      input.focus({ preventScroll: true });
    } catch {
      input.focus();
    }
  }

  let holdKeyboardUntil = 0;
  function holdChatKeyboard() {
    holdKeyboardUntil = Date.now() + 900;
    keepChatInputFocus();
  }

  async function sendComposerText() {
    if (!peer) return;
    const text = els.input?.value?.trim();
    if (!text) return;
    els.input.value = '';
    holdChatKeyboard();
    resizeChatInput();
    const replyToId = takeReplyToId();
    const clientMsgId = uid();
    const me = sessionMe();
    const optimistic = {
      id: `local-${clientMsgId}`,
      client_msg_id: clientMsgId,
      sender_id: me?.id,
      recipient_id: peer.id,
      body: text,
      kind: 'text',
      created_at: new Date().toISOString(),
      read_at: null,
      reply_to_id: replyToId || null,
    };
    appendMessage(optimistic, true);
    seenMsgIds.add(optimistic.id);
    keepChatInputFocus();
    try {
      const { message } = await sendMessage({
        peer_id: peer.id,
        kind: 'text',
        body: text,
        client_msg_id: clientMsgId,
        reply_to_id: replyToId,
      });
      replaceOptimisticMessage(message);
      appendMessage(message, true);
      seenMsgIds.add(message.id);
      if (message.created_at) lastCreated = message.created_at;
    } catch (err) {
      removeMessageById(optimistic.id);
      alert(err.message || '전송 실패');
    } finally {
      holdChatKeyboard();
    }
  }

  const sendBtn = els.composer?.querySelector('.chat-send-btn');
  let sendLock = false;
  const sendComposerTextLocked = () => {
    if (sendLock) return;
    const text = els.input?.value?.trim();
    if (!text) {
      keepChatInputFocus();
      return;
    }
    sendLock = true;
    sendComposerText().finally(() => {
      sendLock = false;
    });
  };
  // preventDefault on pointerdown keeps the textarea focused (keyboard stays up).
  // Click often does not fire after that, so send on pointerup.
  sendBtn?.addEventListener(
    'touchstart',
    (e) => {
      e.preventDefault();
    },
    { passive: false }
  );
  sendBtn?.addEventListener('touchend', (e) => {
    e.preventDefault();
    holdChatKeyboard();
    sendComposerTextLocked();
  });
  sendBtn?.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'touch') return;
      e.preventDefault();
    },
    { passive: false }
  );
  sendBtn?.addEventListener('pointerup', (e) => {
    e.preventDefault();
    sendComposerTextLocked();
  });
  sendBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    sendComposerTextLocked();
  });

  els.composer?.addEventListener('submit', (e) => {
    e.preventDefault();
    sendComposerTextLocked();
  });

  els.replyCancel?.addEventListener('click', (e) => {
    e.preventDefault();
    clearReplyTarget();
  });

  els.newMsgBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    jumpToNewMessages();
  });

  els.messages?.addEventListener('scroll', () => {
    if (isNearBottom()) clearNewMsgState();
  });

  function markViewedPeerRead() {
    if (!peer || !isViewingPeer(peer.id)) return;
    clearPeerUnread(peer.id);
    renderUsers();
    markRead(peer.id).catch(() => {});
  }
  document.addEventListener('visibilitychange', markViewedPeerRead);
  window.addEventListener('focus', markViewedPeerRead);

  els.input?.addEventListener('input', () => {
    resizeChatInput();
  });
  els.input?.addEventListener('focus', () => {
    schedulePinChatToKeyboard();
  });
  els.input?.addEventListener('blur', () => {
    if (Date.now() > holdKeyboardUntil) return;
    setTimeout(() => {
      if (Date.now() > holdKeyboardUntil) return;
      keepChatInputFocus();
    }, 0);
  });
  els.input?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (e.shiftKey) return;
    e.preventDefault();
    sendComposerTextLocked();
  });
  document.documentElement.addEventListener('usagi:viewport', (event) => {
    if (!isComposing() && !event?.detail?.keyboardOpen) return;
    if (isComposing() || event?.detail?.keyboardOpen) {
      schedulePinChatToKeyboard();
    }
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
    const replyToId = takeReplyToId();
    try {
      const data = await uploadMedia(file, {
        peer_id: peer.id,
        media_kind: mediaKind,
        reply_to_id: replyToId,
      });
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

  function setGameTab(tab) {
    gameTab = tab === 'ladder' ? 'ladder' : 'roulette';
    document.querySelectorAll('[data-game-tab]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-game-tab') === gameTab);
    });
    if (els.roulettePanel) {
      els.roulettePanel.hidden = gameTab !== 'roulette';
      els.roulettePanel.classList.toggle('is-shown', gameTab === 'roulette');
    }
    if (els.ladderPanel) {
      els.ladderPanel.hidden = gameTab !== 'ladder';
      els.ladderPanel.classList.toggle('is-shown', gameTab === 'ladder');
    }
  }

  function weightFieldHtml() {
    return '<input type="number" class="input chat-weight" min="1" max="100" value="1" title="가중치" aria-label="가중치" />';
  }

  function makeTextRow(placeholder, { withWeight = false, deletable = true } = {}) {
    const row = document.createElement('div');
    row.className = withWeight ? 'chat-game-row is-weighted' : 'chat-game-row';
    const weight = withWeight ? weightFieldHtml() : '';
    const del = deletable
      ? '<button type="button" class="ghost-btn chat-game-del">삭제</button>'
      : '';
    row.innerHTML = `<input type="text" class="input" maxlength="40" placeholder="${placeholder}" />${weight}${del}`;
    row.querySelector('.chat-game-del')?.addEventListener('click', () => {
      row.remove();
    });
    return row;
  }

  function resetItemRows(container, count, { withWeight = false } = {}) {
    if (!container) return;
    container.innerHTML = '';
    for (let i = 0; i < count; i += 1) {
      container.appendChild(makeTextRow(`항목 ${i + 1}`, { withWeight }));
    }
  }

  function readItemLabels(container) {
    return [...(container?.querySelectorAll('input[type="text"]') || [])].map((el) => el.value);
  }

  function readRouletteItems() {
    return [...(els.rouletteRows?.children || [])].map((row) => ({
      label: row.querySelector('input[type="text"]')?.value || '',
      weight: row.querySelector('input.chat-weight')?.value || '1',
    }));
  }

  function ensureVoteOptions(min = 2) {
    if (!els.voteOptions) return;
    while (els.voteOptions.children.length < min) {
      els.voteOptions.appendChild(makeTextRow('선택지', { withWeight: false }));
    }
  }

  document.querySelectorAll('[data-game-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setGameTab(btn.getAttribute('data-game-tab')));
  });

  els.gameBtn?.addEventListener('click', () => {
    if (!peer) {
      alert('상대를 먼저 선택해 주세요.');
      return;
    }
    if (els.gameError) els.gameError.textContent = '';
    resetItemRows(els.rouletteRows, 2, { withWeight: true });
    resetItemRows(els.ladderExits, 2, { withWeight: false });
    setGameTab('roulette');
    els.gameDialog?.showModal();
  });

  els.rouletteAdd?.addEventListener('click', () => {
    if ((els.rouletteRows?.children.length || 0) >= 10) return;
    els.rouletteRows.appendChild(
      makeTextRow(`항목 ${(els.rouletteRows.children.length || 0) + 1}`, { withWeight: true })
    );
  });

  els.ladderAdd?.addEventListener('click', () => {
    if ((els.ladderExits?.children.length || 0) >= 10) return;
    els.ladderExits.appendChild(
      makeTextRow(`항목 ${(els.ladderExits.children.length || 0) + 1}`, { withWeight: false })
    );
  });

  els.gameCancel?.addEventListener('click', () => els.gameDialog?.close());

  els.gameRun?.addEventListener('click', async () => {
    if (!peer) return;
    if (els.gameError) els.gameError.textContent = '';
    try {
      let payload;
      let kind;
      if (gameTab === 'ladder') {
        payload = buildLadderResult(readItemLabels(els.ladderExits));
        kind = 'ladder';
      } else {
        payload = buildRouletteResult(readRouletteItems());
        kind = 'roulette';
      }
      const { message } = await sendMessage({
        peer_id: peer.id,
        kind,
        body: JSON.stringify(payload),
        client_msg_id: uid(),
        reply_to_id: takeReplyToId(),
      });
      appendMessage(message, true);
      if (message.created_at) lastCreated = message.created_at;
      els.gameDialog?.close();
    } catch (err) {
      if (els.gameError) els.gameError.textContent = err?.message || '실행 실패';
      else alert(err?.message || '실행 실패');
    }
  });

  els.voteBtn?.addEventListener('click', () => {
    if (!peer) {
      alert('상대를 먼저 선택해 주세요.');
      return;
    }
    if (els.voteError) els.voteError.textContent = '';
    if (els.voteQuestion) els.voteQuestion.value = '';
    if (els.voteOptions) els.voteOptions.innerHTML = '';
    ensureVoteOptions(2);
    els.voteDialog?.showModal();
  });

  els.voteAdd?.addEventListener('click', () => {
    if ((els.voteOptions?.children.length || 0) >= 5) return;
    els.voteOptions.appendChild(makeTextRow('선택지', { withWeight: false }));
  });

  els.voteCancel?.addEventListener('click', () => els.voteDialog?.close());

  els.voteForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!peer) return;
    if (els.voteError) els.voteError.textContent = '';
    try {
      const options = [...(els.voteOptions?.querySelectorAll('input[type="text"]') || [])].map(
        (el) => el.value
      );
      const payload = buildPollPayload(els.voteQuestion?.value || '', options);
      const { message } = await sendMessage({
        peer_id: peer.id,
        kind: 'poll',
        body: JSON.stringify(payload),
        client_msg_id: uid(),
        reply_to_id: takeReplyToId(),
      });
      appendMessage(message, true);
      if (message.created_at) lastCreated = message.created_at;
      els.voteDialog?.close();
    } catch (err) {
      if (els.voteError) els.voteError.textContent = err?.message || '투표 생성 실패';
      else alert(err?.message || '투표 생성 실패');
    }
  });

  els.tabFriends?.addEventListener('click', () => setUsersTab('friends'));
  els.tabRequests?.addEventListener('click', () => setUsersTab('requests'));
  els.friendRequestForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (els.friendRequestError) els.friendRequestError.textContent = '';
    const loginId = els.friendRequestId?.value?.trim();
    if (!loginId) return;
    try {
      const data = await sendFriendRequest(loginId);
      if (els.friendRequestId) els.friendRequestId.value = '';
      if (data?.accepted && Array.isArray(data.users)) {
        users = data.users;
        renderUsers();
      }
      await refreshFriendRequests();
      if (data?.accepted) setUsersTab('friends');
    } catch (err) {
      if (els.friendRequestError) els.friendRequestError.textContent = err.message || '요청 실패';
    }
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
