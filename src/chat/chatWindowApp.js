import { initChatUi, requireAppLogin } from './chatUi.js';
import { bindAppViewport } from '../viewport.js';
import { initAppearancePrefs } from '../theme.js';
import { registerNotifyServiceWorker, setupWebPush, showWebNotification } from '../webNotify.js';

const api = window.usagiTodo;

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
      if (!document.hidden && !api) {
        /* still allow OS banner when backgrounded; skip if focused on mobile */
        return;
      }
      try {
        if (api?.showNotify) {
          api.showNotify({
            title,
            body: body || '',
            peer_id: meta?.peer_id || null,
          });
          return;
        }
        await showWebNotification(title, body || '', {
          peer_id: meta?.peer_id || null,
          tag: meta?.peer_id ? `chat-${meta.peer_id}` : 'usagi-chat',
          url: './chat-window.html',
        });
      } catch {
        /* ignore */
      }
    },
  });

  session = await requireAppLogin({
    onLoggedIn: async (data) => {
      session = data;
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

  api?.onChatOpenPeer?.((payload) => {
    const peerId = payload?.peer_id || '';
    if (peerId) chat.openPeerById(peerId);
    else chat.openPanel?.();
  });

  window.addEventListener('beforeunload', () => {
    chat.stop?.();
  });
}

boot().catch((err) => {
  console.error('[chat window]', err);
});
