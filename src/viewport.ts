export function isPhoneViewport(w = window.innerWidth, h = window.innerHeight) {
  return w <= 640 || (h <= 500 && w <= 960);
}

// Browser chrome and the keyboard can pan the visible area independently
// of a window resize. Leave zoomed pages free to pan over the normal layout.
export function followViewport() {
  const viewport = window.visualViewport;
  const root = document.documentElement.style;
  const sync = () => {
    const visible = viewport && viewport.height > 0 && Math.abs(viewport.scale - 1) < 0.01;
    root.setProperty('--phone-height', (visible ? viewport.height : innerHeight) + 'px');
    root.setProperty('--phone-top', (visible ? Math.max(0, viewport.offsetTop) : 0) + 'px');
  };
  let frame = 0;
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      sync();
    });
  };
  sync();
  viewport?.addEventListener('resize', schedule);
  viewport?.addEventListener('scroll', schedule);
  window.addEventListener('resize', schedule);
  window.addEventListener('pageshow', schedule);
  return () => {
    cancelAnimationFrame(frame);
    viewport?.removeEventListener('resize', schedule);
    viewport?.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    window.removeEventListener('pageshow', schedule);
  };
}
