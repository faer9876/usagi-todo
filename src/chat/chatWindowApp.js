import { initChatUi, requireAppLogin } from './chatUi.js';
import { fetchAppearanceRemote, getToken, reportChatFocus } from './api.js';
import { bindAppViewport } from '../viewport.js';
import { initAppearancePrefs } from '../theme.js';
import {
  registerNotifyServiceWorker,
  setupWebPush,
  showWebNotification,
  hasActivePushSubscription,
} from '../webNotify.js';

const api = window.usagiTodo;
const LOGO_CACHE_KEY = 'usagi-todo-logo-data';
const chatHeaderAvatar = document.getElementById('chatHeaderAvatar');
const defaultChatAvatarSrc = chatHeaderAvatar?.getAttribute('src') || '';
let activeLoginId = '';

function getScopedLogoKey(loginId) {
  const scope = String(loginId || '').trim().toLowerCase();
  return scope ? `${LOGO_CACHE_KEY}::${scope}` : LOGO_CACHE_KEY;
}

function readCachedLogo(loginId) {
  try {
    return (
      localStorage.getItem(getScopedLogoKey(loginId)) ||
      localStorage.getItem(LOGO_CACHE_KEY) ||
      ''
    );
  } catch {
    return '';
  }
}

function writeCachedLogo(loginId, value) {
  try {
    localStorage.setItem(getScopedLogoKey(loginId), value || '');
  } catch {
    /* ignore */
  }
}

function applyChatHeaderLogo(src) {
  if (!chatHeaderAvatar) return;
  if (src) {
    chatHeaderAvatar.onerror = () => {
      chatHeaderAvatar.onerror = null;
      if (defaultChatAvatarSrc) chatHeaderAvatar.src = defaultChatAvatarSrc;
      chatHeaderAvatar.classList.remove('is-custom-logo');
    };
    chatHeaderAvatar.src = src;
    chatHeaderAvatar.classList.add('is-custom-logo');
    return;
  }
  chatHeaderAvatar.onerror = null;
  if (defaultChatAvatarSrc) chatHeaderAvatar.src = defaultChatAvatarSrc;
  chatHeaderAvatar.classList.remove('is-custom-logo');
}

async function syncChatHeaderLogo(loginId) {
  let localLogo = null;
  if (api?.getLogo) {
    try {
      localLogo = await api.getLogo();
    } catch {
      localLogo = null;
    }
  }
  if (!localLogo) {
    localLogo = readCachedLogo(loginId) || null;
  }
  if (localLogo) {
    applyChatHeaderLogo(localLogo);
  }
  if (!getToken()) {
    if (!localLogo) applyChatHeaderLogo(null);
    return;
  }
  try {
    const remote = await fetchAppearanceRemote();
    if (remote?.logo_url) {
      applyChatHeaderLogo(remote.logo_url);
      writeCachedLogo(loginId, remote.logo_url);
    } else if (!localLogo) {
      applyChatHeaderLogo(null);
    }
  } catch {
    if (!localLogo) applyChatHeaderLogo(null);
  }
}

function applyStandaloneClass() {
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  document.documentElement.classList.add('app-standalone', 'is-mobile-web');
  document.body?.classList.add('app-standalone', 'is-mobile-web');
  if (standalone) {
    document.documentElement.classList.add('is-pwa');
    document.body?.classList.add('is-pwa');
  }
}

async function boot() {
  initAppearancePrefs();
  applyStandaloneClass();
  bindAppViewport();
  if (!api) {
    registerNotifyServiceWorker()
      .then(() => setupWebPush())
      .catch(() => {});
  }
  let session = null;
  const params = new URLSearchParams(window.location.search);
  const initialPeerId = params.get('peer') || '';

  const chat = initChatUi({
    getSession: () => session,
    externalWindow: false,
    standaloneWindow: true,
    notify: async (title, body, meta = {}) => {
      try {
        if (api?.showNotify) {
          // PC: skip OS notification when user is actively viewing the chat window.
          if (!document.hidden && document.hasFocus()) return;
          api.showNotify({
            title,
            body: body || '',
            peer_id: meta?.peer_id || null,
          });
          return;
        }
        // Mobile / Web: skip while chat window is visible on screen.
        if (document.visibilityState === 'visible') return;
        // Skip local notification when server Web Push is active (prevents duplicate alerts).
        if (getToken() && (await hasActivePushSubscription())) return;
        const peerId = meta?.peer_id || '';
        await showWebNotification(title, body || '', {
          peer_id: peerId || null,
          tag: peerId ? `chat-${peerId}` : 'usagi-chat',
          type: 'chat',
          url: peerId
            ? `./chat-window.html?peer=${encodeURIComponent(peerId)}`
            : './chat-window.html',
        });
      } catch {
        /* ignore */
      }
    },
  });

  session = await requireAppLogin({
    onLoggedIn: async (data) => {
      session = data;
      activeLoginId = data?.user?.login_id || '';
      syncChatHeaderLogo(activeLoginId).catch(() => {});
      try {
        await chat.bootstrapFromSession();
      } catch (err) {
        console.error('[chat bootstrap]', err);
      }
      if (initialPeerId) {
        await chat.openPeerById(initialPeerId);
      } else {
        chat.openPanel?.();
      }
    },
  });

  window.addEventListener('storage', (e) => {
    if (!e.key) return;
    if (e.key === getScopedLogoKey(activeLoginId) || e.key === LOGO_CACHE_KEY) {
      applyChatHeaderLogo(e.newValue || null);
    }
  });

  window.addEventListener('focus', () => {
    if (activeLoginId) {
      syncChatHeaderLogo(activeLoginId).catch(() => {});
    }
  });

  api?.onChatOpenPeer?.((payload) => {
    const peerId = payload?.peer_id || '';
    if (peerId) chat.openPeerById(peerId);
    else chat.openPanel?.();
  });

  navigator.serviceWorker?.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.type !== 'usagi-notify-click') return;
    let peerId = data.peer_id || '';
    if (!peerId && data.url) {
      try {
        peerId = new URL(data.url, window.location.href).searchParams.get('peer') || '';
      } catch {
        peerId = '';
      }
    }
    if (peerId) chat.openPeerById(peerId);
    else chat.openPanel?.();
  });

  if (!api) startChatFocusBeacon();

  window.addEventListener('beforeunload', () => {
    chat.stop?.();
  });
}

function startChatFocusBeacon() {
  let endpoint = '';
  let timer = 0;
  const chatOnScreen = () => document.visibilityState === 'visible';
  const ensureEndpoint = async () => {
    if (endpoint) return endpoint;
    try {
      const reg = await navigator.serviceWorker?.ready;
      const sub = await reg?.pushManager?.getSubscription?.();
      endpoint = sub?.endpoint || '';
    } catch {
      /* ignore */
    }
    return endpoint;
  };
  const send = async (open) => {
    const visible = Boolean(open) && chatOnScreen();
    const ep = await ensureEndpoint();
    if (visible && !ep) return;
    reportChatFocus({ open: visible, endpoint: ep }).catch(() => {});
  };
  const loop = () => {
    send(chatOnScreen());
    timer = window.setTimeout(loop, chatOnScreen() ? 3000 : 8000);
  };
  ensureEndpoint().finally(() => loop());
  document.addEventListener('visibilitychange', () => send(chatOnScreen()));
  window.addEventListener('focus', () => send(true));
  window.addEventListener('pagehide', () => {
    if (timer) window.clearTimeout(timer);
    timer = 0;
    send(false);
  });
  window.addEventListener('pageshow', () => {
    send(true);
    if (!timer) loop();
  });
}

boot().catch((err) => {
  console.error('[chat window]', err);
});
