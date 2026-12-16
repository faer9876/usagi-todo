/* Usagi Todo service worker — always show a notification on push (iOS silent-push safe) */
const SW_VERSION = 'usagi-sw-v16-chat-open';

function assetUrl(rel) {
  try {
    return new URL(rel, self.registration.scope).href;
  } catch {
    return rel;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  // Never return without showNotification — WebKit revokes after ~3 silent pushes.
  event.waitUntil(
    (async () => {
      let data = {};
      try {
        if (event.data) data = event.data.json();
      } catch {
        try {
          data = { body: event.data.text() };
        } catch {
          data = {};
        }
      }

      const n = data.notification || {};
      const title = data.title || n.title || 'Usagi Todo';
      const body = data.body || n.body || '알림';
      const icon = data.icon || n.icon || assetUrl('assets/pwa/icon-192.png');
      const tag = data.tag || n.tag || `usagi-${Date.now()}`;
      const navigate = data.url || n.navigate || self.registration.scope;

      await self.registration.showNotification(title, {
        body,
        icon,
        badge: icon,
        tag,
        renotify: true,
        silent: false,
        data: {
          url: navigate,
          peer_id: data.peer_id || n.data?.peer_id || null,
          todo_id: data.todo_id || n.data?.todo_id || null,
          type: data.type || n.data?.type || 'push',
          tag: data.tag || n.tag || '',
        },
      });
    })()
  );
});

function notificationTarget(data) {
  const peerId = data?.peer_id ? String(data.peer_id) : '';
  const type = String(data?.type || '');
  const tag = String(data?.tag || '');
  const isChat = type === 'chat' || Boolean(peerId) || tag.startsWith('chat-');
  if (isChat) {
    const url = new URL('chat-window.html', self.registration.scope);
    if (peerId) url.searchParams.set('peer', peerId);
    return { chat: true, peerId, url: url.href };
  }
  try {
    return {
      chat: false,
      peerId: '',
      url: new URL(data?.url || './', self.registration.scope).href,
    };
  } catch {
    return { chat: false, peerId: '', url: self.registration.scope };
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = notificationTarget(event.notification?.data || {});
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = target.chat
        ? all.find((client) => String(client.url || '').includes('chat-window.html')) || all[0]
        : all[0];
      if (existing) {
        if (target.chat && 'navigate' in existing) {
          try {
            await existing.navigate(target.url);
          } catch {
            /* focus and tell the page instead */
          }
        }
        if ('focus' in existing) await existing.focus();
        if (target.chat && target.peerId && 'postMessage' in existing) {
          existing.postMessage({
            type: 'usagi-notify-click',
            peer_id: target.peerId,
          });
        }
        return;
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(target.url);
      }
    })()
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type !== 'usagi-notify') return;
  event.waitUntil(
    self.registration.showNotification(data.title || 'Usagi Todo', {
      body: data.body || '',
      icon: data.icon || assetUrl('assets/pwa/icon-192.png'),
      badge: data.icon || assetUrl('assets/pwa/icon-192.png'),
      tag: data.tag || `usagi-${Date.now()}`,
      renotify: true,
      data: data.data || { url: self.registration.scope },
    })
  );
});
