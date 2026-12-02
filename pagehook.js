// Reel Apply: runs inside Instagram's own page (MAIN world).
// In chats, shared reels are plain clickable cards with no link. Their reel code
// only exists in Instagram's page data, which the extension's normal script can't see,
// so this labels each card with data-ra-code="<reel code>" for it to read.
(() => {
  if (window.__reelApplyHook) return;
  window.__reelApplyHook = true;

  function codeFor(el) {
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
    let f = key ? el[key] : null;
    for (let d = 0; f && d < 20; d++) {
      const p = f.memoizedProps;
      if (p && typeof p === 'object') {
        if (typeof p.shortCode === 'string' && /^[A-Za-z0-9_-]{5,}$/.test(p.shortCode)) return p.shortCode;
        if (typeof p.targetUrl === 'string') {
          const m = p.targetUrl.match(/\/(?:reel|reels|p)\/([A-Za-z0-9_-]{5,})/);
          if (m) return m[1];
        }
      }
      f = f.return;
    }
    return '';
  }

  function stamp() {
    if (!location.pathname.startsWith('/direct/')) return;
    for (const el of document.querySelectorAll('main div[role="button"]')) {
      const code = codeFor(el);
      if (code) { if (el.getAttribute('data-ra-code') !== code) el.setAttribute('data-ra-code', code); }
      else if (el.hasAttribute('data-ra-code')) el.removeAttribute('data-ra-code');
    }
  }

  setInterval(stamp, 1000);
})();
