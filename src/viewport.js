/** Keep mobile/PWA shell height aligned to the visible viewport (avoids Safari bottom gap). */

export function bindAppViewport() {
  const root = document.documentElement;

  const apply = () => {
    const vv = window.visualViewport;
    const height = Math.round(vv?.height || window.innerHeight || root.clientHeight || 0);
    const top = Math.round(vv?.offsetTop || 0);
    if (height > 0) {
      root.style.setProperty('--app-height', `${height}px`);
    }
    root.style.setProperty('--app-top', `${top}px`);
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

  return apply;
}
