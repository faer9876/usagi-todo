/* Usagi Todo service worker — classic fallback (declarative is shown by iOS/OS) */
const SW_VERSION = 'usagi-sw-v7-declarative-clean';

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

      // Immutable Declarative Web Push is displayed by the OS; event.data may be null.
      // If we still got JSON without web_push (classic), show it here.
      if (data && data.web_push === 8030) {
        return;
      }

      const title = data.title || data.notification?.title || 'Usagi Todo';
      const body = data.body || data.notification?.body || '알림';
      const icon =
        data.icon || data.notification?.icon || assetUrl('assets/pwa/icon-192.png');
      const tag = data.tag || data.notification?.tag || `usagi-${Date.now()}`;
      const navigate =
        data.url || data.notification?.navigate || self.registration.scope;

      await self.registration.showNotification(title, {
        body,
        icon,
        badge: icon,
        tag,
        renotify: true,
        data: {
          url: navigate,
          peer_id: data.peer_id || null,
          todo_id: data.todo_id || null,
          type: data.type || 'push',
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
      badge: data.badge || assetUrl('assets/pwa/icon-192.png'),
      tag: data.tag || 'usagi-todo',
      renotify: Boolean(data.renotify),
      data: data.data || { url: self.registration.scope },
    })
  );
});
