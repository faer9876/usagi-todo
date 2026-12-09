/* Usagi Todo service worker — local + Web Push notifications */
const SW_VERSION = 'usagi-sw-v4-push';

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
  // Must show a visible notification immediately (iOS revokes permission otherwise).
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
      const title = data.title || 'Usagi Todo';
      const icon = data.icon || assetUrl('assets/pwa/icon-192.png');
      const badge = data.badge || icon;
      await self.registration.showNotification(title, {
        body: data.body || '알림',
        icon,
        badge,
        tag: data.tag || `usagi-${Date.now()}`,
        renotify: true,
        data: {
          url: data.url || self.registration.scope,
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
