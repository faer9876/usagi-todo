/* Usagi Todo service worker — local + Web Push notifications */
const SW_VERSION = 'usagi-sw-v3-push';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  const show = async () => {
    let data = {};
    try {
      data = event.data ? event.data.json() : {};
    } catch {
      try {
        data = { body: event.data?.text?.() || '' };
      } catch {
        data = {};
      }
    }
    const title = data.title || 'Usagi Todo';
    const options = {
      body: data.body || '알림',
      icon: data.icon || '/usagi-todo/assets/pwa/icon-192.png',
      badge: data.badge || '/usagi-todo/assets/pwa/icon-192.png',
      tag: data.tag || `usagi-${Date.now()}`,
      renotify: true,
      requireInteraction: false,
      data: {
        url: data.url || '/usagi-todo/',
        peer_id: data.peer_id || null,
        todo_id: data.todo_id || null,
        type: data.type || 'push',
      },
    };
    await self.registration.showNotification(title, options);
  };
  event.waitUntil(show());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || '/usagi-todo/';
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
  const title = data.title || 'Usagi Todo';
  const options = {
    body: data.body || '',
    icon: data.icon || '/usagi-todo/assets/pwa/icon-192.png',
    badge: data.badge || '/usagi-todo/assets/pwa/icon-192.png',
    tag: data.tag || 'usagi-todo',
    renotify: Boolean(data.renotify),
    data: data.data || { url: '/usagi-todo/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});
