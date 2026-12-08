/* Usagi Todo service worker — local notifications for installed PWA */
const SW_VERSION = 'usagi-sw-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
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
