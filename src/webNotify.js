/** Web / PWA local + Web Push notifications (works when app is closed). */

import { getToken } from './chat/api.js';
import { getChatBaseUrl } from './chat/config.js';

const SW_URL = './sw.js';
const ICON_URL = './assets/pwa/icon-192.png';

let swRegPromise = null;
let pushSetupPromise = null;

export function isNotificationSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function isWebPushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function hasActivePushSubscription() {
  if (!isWebPushSupported()) return false;
  try {
    const reg =
      (await navigator.serviceWorker?.getRegistration?.('./')) ||
      (await navigator.serviceWorker?.ready);
    const sub = await reg?.pushManager?.getSubscription?.();
    return Boolean(sub?.endpoint);
  } catch {
    return false;
  }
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

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function collectDeviceInfo() {
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    window.navigator.standalone === true;
  const ua = navigator.userAgent || '';
  let platform = navigator.platform || '';
  if (/iPhone|iPad|iPod/i.test(ua)) platform = 'iOS';
  else if (/Android/i.test(ua)) platform = 'Android';
  else if (/Windows/i.test(ua)) platform = 'Windows';
  else if (/Mac/i.test(ua)) platform = 'macOS';
  return {
    user_agent: ua.slice(0, 400),
    platform: String(platform).slice(0, 80),
    language: String(navigator.language || '').slice(0, 40),
    standalone: Boolean(standalone),
    label: standalone ? 'PWA' : 'Browser',
  };
}

async function fetchVapidPublicKey() {
  const base = getChatBaseUrl();
  const res = await fetch(`${base}/push/vapid-public-key`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.publicKey) {
    throw new Error(data.error || 'vapid key unavailable');
  }
  return data.publicKey;
}

async function postPushSubscription(subscription, device) {
  const token = getToken();
  if (!token) throw new Error('login required');
  const base = getChatBaseUrl();
  const res = await fetch(`${base}/push/subscribe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      subscription: subscription.toJSON ? subscription.toJSON() : subscription,
      device,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

/**
 * Register this device for server Web Push.
 * Pass { forceResign: true } from a user gesture (알림 테스트) to refresh the APNs token.
 */
export async function setupWebPush({ forceResign = false } = {}) {
  if (!isWebPushSupported()) {
    return { ok: false, reason: 'unsupported' };
  }
  if (!getToken()) {
    return { ok: false, reason: 'no-token' };
  }
  if (pushSetupPromise && !forceResign) return pushSetupPromise;

  const run = async () => {
    const perm = await ensureNotifyPermission();
    if (!perm.ok) return perm;

    const reg = await registerNotifyServiceWorker();
    if (!reg?.pushManager) {
      return { ok: false, reason: 'no-push-manager' };
    }
    try {
      await reg.update();
    } catch {
      /* ignore */
    }
    await navigator.serviceWorker.ready;

    const publicKey = await fetchVapidPublicKey();
    const appServerKey = urlBase64ToUint8Array(publicKey);
    // Bind subscription to the service worker PushManager (not window.pushManager).
    // window.pushManager can create a token the SW never handles → 201 with no UI.
    const pushManager = reg.pushManager;
    const managers = [reg.pushManager];
    if (typeof window !== 'undefined' && window.pushManager) {
      managers.push(window.pushManager);
    }

    if (forceResign) {
      for (const pm of managers) {
        try {
          const existing = await pm.getSubscription();
          if (existing) await existing.unsubscribe();
        } catch {
          /* ignore */
        }
      }
    }

    let subscription = await pushManager.getSubscription();
    if (!subscription) {
      subscription = await pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey,
      });
    }
    if (!subscription?.endpoint) {
      return { ok: false, reason: 'empty-endpoint' };
    }

    const device = collectDeviceInfo();
    await postPushSubscription(subscription, device);
    return {
      ok: true,
      endpoint: subscription.endpoint,
      standalone: device.standalone,
      platform: device.platform,
      permission: Notification.permission,
    };
  };

  if (forceResign) {
    try {
      return await run();
    } catch (err) {
      console.error('[web push setup]', err);
      return { ok: false, reason: 'setup-failed', error: err };
    }
  }

  pushSetupPromise = run()
    .catch((err) => {
      console.error('[web push setup]', err);
      return { ok: false, reason: 'setup-failed', error: err };
    })
    .finally(() => {
      pushSetupPromise = null;
    });

  return pushSetupPromise;
}

/** Ask the server to send a real Web Push (verifies closed-app delivery). */
export async function requestServerPushTest(body) {
  const token = getToken();
  if (!token) return { ok: false, reason: 'no-token' };
  const base = getChatBaseUrl();
  const res = await fetch(`${base}/push/test`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ body: body || '' }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, reason: data.error || `HTTP ${res.status}`, ...data };
  }
  return { ok: true, ...data };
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
      type: meta.type || (meta.peer_id ? 'chat' : 'todo'),
      tag: meta.tag || 'usagi-todo',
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
