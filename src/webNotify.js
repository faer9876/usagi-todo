/** Web / PWA local notifications (iOS home-screen PWA + Android). */

const SW_URL = './sw.js';
const ICON_URL = './assets/pwa/icon-192.png';

let swRegPromise = null;

export function isNotificationSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export async function registerNotifyServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  if (swRegPromise) return swRegPromise;
  swRegPromise = navigator.serviceWorker
    .register(SW_URL, { scope: './' })
    .then((reg) => reg)
    .catch((err) => {
      console.error('[sw register]', err);
      swRegPromise = null;
      return null;
    });
  return swRegPromise;
}

export async function ensureNotifyPermission() {
  if (!isNotificationSupported()) {
    return { ok: false, reason: 'unsupported' };
  }
  let permission = Notification.permission;
  if (permission === 'default') {
    try {
      permission = await Notification.requestPermission();
    } catch (err) {
      return { ok: false, reason: 'request-failed', error: err };
    }
  }
  if (permission !== 'granted') {
    return { ok: false, reason: permission || 'denied' };
  }
  await registerNotifyServiceWorker();
  return { ok: true, permission };
}

export async function showWebNotification(title, body = '', meta = {}) {
  const perm = await ensureNotifyPermission();
  if (!perm.ok) return perm;

  const payload = {
    type: 'usagi-notify',
    title: title || 'Usagi Todo',
    body: body || '',
    icon: ICON_URL,
    badge: ICON_URL,
    tag: meta.tag || 'usagi-todo',
    renotify: true,
    data: {
      url: meta.url || './',
      peer_id: meta.peer_id || null,
    },
  };

  try {
    const reg =
      (await navigator.serviceWorker?.ready.catch(() => null)) ||
      (await registerNotifyServiceWorker());
    if (reg?.active) {
      reg.active.postMessage(payload);
      return { ok: true, via: 'service-worker' };
    }
    if (reg?.showNotification) {
      await reg.showNotification(payload.title, {
        body: payload.body,
        icon: payload.icon,
        badge: payload.badge,
        tag: payload.tag,
        renotify: true,
        data: payload.data,
      });
      return { ok: true, via: 'registration' };
    }
  } catch (err) {
    console.error('[sw notify]', err);
  }

  try {
    const n = new Notification(payload.title, {
      body: payload.body,
      icon: payload.icon,
      tag: payload.tag,
    });
    n.onclick = () => {
      try {
        window.focus();
        n.close();
      } catch {
        /* ignore */
      }
    };
    return { ok: true, via: 'notification' };
  } catch (err) {
    return { ok: false, reason: 'show-failed', error: err };
  }
}
