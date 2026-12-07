let hostEl = null;
let seq = 0;

function ensureHost() {
  if (hostEl && document.body.contains(hostEl)) return hostEl;
  hostEl = document.getElementById('appNotifyHost');
  if (!hostEl) {
    hostEl = document.createElement('div');
    hostEl.id = 'appNotifyHost';
    hostEl.className = 'app-notify-host';
    hostEl.setAttribute('aria-live', 'polite');
    document.body.appendChild(hostEl);
  }
  return hostEl;
}

/**
 * Sticky in-app toast. Stays until click or X.
 * @param {{ title?: string, body?: string, peer_id?: string|null, onClick?: function }} opts
 */
export function pushAppToast(opts = {}) {
  const host = ensureHost();
  const id = `toast-${Date.now()}-${++seq}`;
  const title = String(opts.title || 'Usagi Todo');
  const body = String(opts.body || '');

  const item = document.createElement('div');
  item.className = 'app-notify-toast';
  item.dataset.id = id;
  item.setAttribute('role', 'status');

  const main = document.createElement('button');
  main.type = 'button';
  main.className = 'app-notify-main';
  const titleEl = document.createElement('strong');
  titleEl.className = 'app-notify-title';
  titleEl.textContent = title;
  const bodyEl = document.createElement('span');
  bodyEl.className = 'app-notify-body';
  bodyEl.textContent = body;
  main.append(titleEl, bodyEl);

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'app-notify-close';
  close.setAttribute('aria-label', '알림 닫기');
  close.textContent = '×';

  function dismiss(ev) {
    ev?.stopPropagation?.();
    item.classList.add('is-leaving');
    window.setTimeout(() => item.remove(), 180);
  }

  close.addEventListener('click', dismiss);
  main.addEventListener('click', (ev) => {
    try {
      opts.onClick?.(opts);
    } catch {
      /* ignore */
    }
    dismiss(ev);
  });

  item.append(main, close);
  host.appendChild(item);
  return id;
}
