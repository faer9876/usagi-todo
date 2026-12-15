/* Usagi Todo service worker — always show a notification on push (iOS silent-push safe) */
const SW_VERSION = 'usagi-sw-v15-sharp-avatar';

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
        },
      });
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || self.registration.scope;
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of all) {
        if ('focus' in client) {
          await client.focus();
          if (event.notification?.data?.peer_id && 'postMessage' in client) {
            client.postMessage({
              type: 'usagi-notify-click',
              peer_id: event.notification.data.peer_id,
            });
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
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
