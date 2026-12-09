/* Usagi Todo service worker — classic + Declarative Web Push */
const SW_VERSION = 'usagi-sw-v6-chat-push';

function assetUrl(rel) {
  try {
    return new URL(rel, self.registration.scope).href;
  } catch {
    return rel;
  }
}

async function hasVisibleClient() {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return all.some((c) => c.visibilityState === 'visible');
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

      const pushType =
        data?.notification?.data?.type || data?.type || data?.notification?.tag || '';
      const isChat =
        pushType === 'chat' ||
        String(data?.notification?.tag || data?.tag || '').startsWith('chat-');

      // App already visible: local/Electron notify handles chat; skip duplicate push UI.
      if (isChat && (await hasVisibleClient())) {
        return;
      }

      // Declarative payload (also works as classic when OS doesn't parse it)
      if (data && data.web_push === 8030 && data.notification) {
        const n = data.notification;
        await self.registration.showNotification(n.title || 'Usagi Todo', {
          body: n.body || '알림',
          icon: n.icon || assetUrl('assets/pwa/icon-192.png'),
          badge: n.badge || n.icon || assetUrl('assets/pwa/icon-192.png'),
          tag: n.tag || `usagi-${Date.now()}`,
          renotify: n.renotify !== false,
          silent: Boolean(n.silent),
          data: {
            url: n.navigate || data.url || self.registration.scope,
            ...(n.data || {}),
          },
        });
        return;
      }

      const title = data.title || 'Usagi Todo';
      await self.registration.showNotification(title, {
        body: data.body || '알림',
        icon: data.icon || assetUrl('assets/pwa/icon-192.png'),
        badge: data.badge || data.icon || assetUrl('assets/pwa/icon-192.png'),
        tag: data.tag || `usagi-${Date.now()}`,
        renotify: true,
        data: {
          url: data.url || self.registration.scope,
          peer_id: data.peer_id || data.notification?.data?.peer_id || null,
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
