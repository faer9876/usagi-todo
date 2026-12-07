import { initChatUi, requireAppLogin } from './chatUi.js';
import { pushAppToast } from '../notifyToast.js';

const api = window.usagiTodo;

async function boot() {
  let session = null;
  const params = new URLSearchParams(window.location.search);
  const initialPeerId = params.get('peer') || '';

  const chat = initChatUi({
    getSession: () => session,
    externalWindow: false,
    standaloneWindow: true,
    notify: (title, body, meta = {}) => {
      if (!document.hidden) return;
      pushAppToast({
        title,
        body: body || '',
        peer_id: meta?.peer_id || null,
        onClick: () => {
          if (meta?.peer_id) chat.openPeerById?.(meta.peer_id);
        },
      });
    },
  });

  api?.onInAppNotify?.((payload) => {
    pushAppToast({
      title: payload?.title || 'Usagi Todo',
      body: payload?.body || '',
      peer_id: payload?.peer_id || null,
      onClick: () => {
        if (payload?.peer_id) chat.openPeerById?.(payload.peer_id);
      },
    });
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
