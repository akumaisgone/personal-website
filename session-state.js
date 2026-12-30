/**
 * Shared same-session state persistence for akumaisgone.com pages.
 *
 * Rule:
 *   Returning to a page within the same browser session restores it INSTANTLY
 *   where the visitor left off (scene/step, scroll position, completed typing/ASCII/menus),
 *   while content not yet reached still animates on its first reveal.
 *   Only Donate's intro/country question intentionally re-runs every visit.
 */
(function () {
  const PREFIX = 'akuma_page_state:';

  function get(pageId) {
    try {
      const raw = sessionStorage.getItem(PREFIX + pageId);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function save(pageId, patch) {
    try {
      const prev = get(pageId) || {};
      const next = Object.assign({}, prev, patch);
      sessionStorage.setItem(PREFIX + pageId, JSON.stringify(next));
      return next;
    } catch (_) {
      return null;
    }
  }

  function clear(pageId) {
    try {
      sessionStorage.removeItem(PREFIX + pageId);
    } catch (_) {}
  }

  /**
   * Persist scrollTop of a container element (throttled via requestAnimationFrame)
   * and restore it cleanly once content is visible.
   */
  function bindScroll(pageId, el, key = 'scrollTop') {
    if (!el) return;
    let raf = null;
    el.addEventListener(
      'scroll',
      () => {
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = null;
          save(pageId, { [key]: el.scrollTop });
        });
      },
      { passive: true }
    );
  }

  window.akumaSession = {
    get,
    save,
    clear,
    bindScroll,
  };
})();
