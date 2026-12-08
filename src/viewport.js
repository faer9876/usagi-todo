/** Keep mobile/PWA shell height aligned to the visible viewport (avoids Safari bottom gap). */

function isScrollableTarget(target) {
  let node = target;
  while (node && node !== document.documentElement) {
    if (node instanceof HTMLElement) {
      const style = window.getComputedStyle(node);
      const oy = style.overflowY;
      const ox = style.overflowX;
      const canY =
        (oy === 'auto' || oy === 'scroll' || oy === 'overlay') &&
        node.scrollHeight > node.clientHeight + 1;
      const canX =
        (ox === 'auto' || ox === 'scroll' || ox === 'overlay') &&
        node.scrollWidth > node.clientWidth + 1;
      if (canY || canX) return true;
      if (node.tagName === 'TEXTAREA' || node.tagName === 'INPUT') return true;
      if (node.tagName === 'DIALOG' || node.getAttribute('role') === 'dialog') {
        /* dialog content may scroll via dialog-body */
      }
    }
    node = node.parentElement;
  }
  return false;
}

export function bindAppViewport() {
  const root = document.documentElement;

  const apply = () => {
    const vv = window.visualViewport;
    const height = Math.round(vv?.height || window.innerHeight || root.clientHeight || 0);
    const top = Math.round(vv?.offsetTop || 0);
    if (height > 0) {
      root.style.setProperty('--app-height', `${height}px`);
    }
    // Keep shell pinned to the visible top; avoid rubber-band offset jitter
    root.style.setProperty('--app-top', `${Math.max(0, top)}px`);
  };

  apply();
  window.visualViewport?.addEventListener('resize', apply);
  window.visualViewport?.addEventListener('scroll', apply);
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', () => {
    setTimeout(apply, 50);
    setTimeout(apply, 250);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) apply();
  });

  // Stop whole-page drag / rubber-band; allow only inner scroll areas
  document.addEventListener(
    'touchmove',
    (event) => {
      if (event.touches.length > 1) {
        event.preventDefault();
        return;
      }
      if (!isScrollableTarget(event.target)) {
        event.preventDefault();
      }
    },
    { passive: false }
  );

  document.addEventListener(
    'gesturestart',
    (event) => {
      event.preventDefault();
    },
    { passive: false }
  );

  return apply;
}
