const THEME_KEY = 'usagi_theme_v1';
const FONT_SIZE_KEY = 'usagi_font_size_v1';

const THEME_META_COLORS = {
  cream: '#f5cf5b',
  peach: '#f497b6',
  dark: '#1b1822',
};

export function getSavedTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === 'cream' || v === 'peach' || v === 'dark') return v;
  } catch {
    /* ignore */
  }
  return 'cream';
}

export function applyTheme(theme = getSavedTheme(), { save = false } = {}) {
  const safe = theme === 'peach' || theme === 'dark' ? theme : 'cream';
  document.documentElement.dataset.theme = safe;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_META_COLORS[safe] || THEME_META_COLORS.cream);
  if (save) {
    try {
      localStorage.setItem(THEME_KEY, safe);
    } catch {
      /* ignore */
    }
  }
  return safe;
}

export function getSavedFontSize() {
  try {
    const v = localStorage.getItem(FONT_SIZE_KEY);
    if (v === 'sm' || v === 'md' || v === 'lg') return v;
  } catch {
    /* ignore */
  }
  return 'md';
}

export function applyFontSize(size = getSavedFontSize(), { save = false } = {}) {
  const safe = size === 'sm' || size === 'lg' ? size : 'md';
  document.documentElement.dataset.fontSize = safe;
  if (save) {
    try {
      localStorage.setItem(FONT_SIZE_KEY, safe);
    } catch {
      /* ignore */
    }
  }
  return safe;
}

export function initAppearancePrefs() {
  applyTheme(getSavedTheme());
  applyFontSize(getSavedFontSize());
  window.addEventListener('storage', (ev) => {
    if (ev.key === THEME_KEY) applyTheme(getSavedTheme());
    if (ev.key === FONT_SIZE_KEY) applyFontSize(getSavedFontSize());
  });
}

let toastEl = null;
let toastTimer = null;

export function showToast(message, { actionLabel = '', onAction = null, duration = 3200 } = {}) {
  if (!toastEl || !toastEl.isConnected) {
    toastEl = document.createElement('div');
    toastEl.className = 'usagi-toast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastEl);
  }
  clearTimeout(toastTimer);
  toastEl.innerHTML = '';

  const text = document.createElement('span');
  text.className = 'usagi-toast-text';
  text.textContent = message;
  toastEl.appendChild(text);

  if (actionLabel && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'usagi-toast-action';
    btn.textContent = actionLabel;
    btn.addEventListener('click', () => {
      clearTimeout(toastTimer);
      toastEl.classList.remove('is-open');
      onAction();
    });
    toastEl.appendChild(btn);
  }

  requestAnimationFrame(() => toastEl.classList.add('is-open'));
  toastTimer = setTimeout(() => {
    toastEl?.classList.remove('is-open');
  }, duration);
}
