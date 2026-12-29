/* ==========================================================================
   Shared UI Utilities — HTML escaping, CRT brand mark, folder pills, PWA hook
   ========================================================================== */

import { crtTvSVG, icon } from './icons.js';

const folderNavRegistry = new WeakMap();

export function escapeHTML(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function mountBrandIcons(root = document) {
  root.querySelectorAll('[data-crt-logo]').forEach((el) => {
    const size = el.dataset.crtSize ? Number(el.dataset.crtSize) : null;
    el.innerHTML = crtTvSVG({
      size: size || null,
      className: el.dataset.crtClass || 'crt-icon brand-logo',
      animated: el.dataset.crtAnimated === 'true',
      label: el.dataset.crtLabel || '',
    });
  });
}

/**
 * Wrap a folder pill strip in a horizontal navigation bar with previous/next
 * buttons. Buttons appear automatically whenever the folders overflow the
 * available width and hide again when everything fits.
 */
function ensureFolderNavChrome(container) {
  if (folderNavRegistry.has(container)) return folderNavRegistry.get(container);

  const doc = container.ownerDocument || document;
  const wrapper = doc.createElement('div');
  wrapper.className = 'folder-nav' + (container.classList.contains('epg-folder-tabs') ? ' folder-nav--epg' : '');

  const prev = doc.createElement('button');
  prev.type = 'button';
  prev.className = 'folder-nav-btn folder-nav-prev';
  prev.setAttribute('aria-label', 'Previous folders');
  prev.title = 'Previous folders';
  prev.innerHTML = icon('chevronLeft');
  prev.hidden = true;

  const next = doc.createElement('button');
  next.type = 'button';
  next.className = 'folder-nav-btn folder-nav-next';
  next.setAttribute('aria-label', 'Next folders');
  next.title = 'Next folders';
  next.innerHTML = icon('chevronRight');
  next.hidden = true;

  if (container.parentNode) container.parentNode.insertBefore(wrapper, container);
  wrapper.append(prev, container, next);

  let pendingTarget = null;
  let pendingTimer = null;

  const reducedMotion = () => {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  };

  const maxScrollLeft = () => Math.max(0, container.scrollWidth - container.clientWidth);

  const updateNavState = () => {
    const max = maxScrollLeft();
    const overflows = max > 2;
    prev.hidden = !overflows;
    next.hidden = !overflows;
    wrapper.classList.toggle('is-overflowing', overflows);
    const sl = container.scrollLeft;
    const canLeft = overflows && sl > 2;
    const canRight = overflows && sl < max - 2;
    prev.disabled = !canLeft;
    next.disabled = !canRight;
    wrapper.classList.toggle('can-scroll-left', canLeft);
    wrapper.classList.toggle('can-scroll-right', canRight);
  };

  const clearPendingTarget = () => {
    pendingTarget = null;
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
  };

  const scrollToLeft = (left, smooth = true) => {
    const max = maxScrollLeft();
    const clamped = Math.max(0, Math.min(max, left));
    try {
      container.scrollTo({ left: clamped, behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' });
    } catch {
      container.scrollLeft = clamped;
    }
    updateNavState();
  };

  const pageStep = () => Math.max(120, Math.round(container.clientWidth * 0.78));

  const scrollStrip = (dir) => {
    const base = pendingTarget !== null ? pendingTarget : container.scrollLeft;
    const target = Math.max(0, Math.min(maxScrollLeft(), base + dir * pageStep()));
    pendingTarget = target;
    if (pendingTimer) clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      pendingTarget = null;
      pendingTimer = null;
    }, 500);
    scrollToLeft(target, true);
  };

  const ensurePillVisible = (btn, smooth = true) => {
    if (!btn || !btn.isConnected) return;
    const max = maxScrollLeft();
    if (max <= 2) {
      if (container.scrollLeft !== 0) scrollToLeft(0, false);
      return;
    }
    const cRect = container.getBoundingClientRect();
    const bRect = btn.getBoundingClientRect();
    const relLeft = bRect.left - cRect.left + container.scrollLeft;
    const relRight = relLeft + bRect.width;
    const viewLeft = container.scrollLeft;
    const viewRight = viewLeft + container.clientWidth;
    const pad = 10;
    if (relLeft < viewLeft + pad) {
      scrollToLeft(relLeft - pad, smooth);
    } else if (relRight > viewRight - pad) {
      scrollToLeft(relRight - container.clientWidth + pad, smooth);
    }
  };

  prev.addEventListener('click', () => scrollStrip(-1));
  next.addEventListener('click', () => scrollStrip(1));

  container.addEventListener('scroll', updateNavState, { passive: true });
  container.addEventListener('touchstart', clearPendingTarget, { passive: true });

  // Desktop mouse wheel over the strip scrolls horizontally without trapping
  // vertical page scroll once an end is reached.
  container.addEventListener(
    'wheel',
    (e) => {
      const max = maxScrollLeft();
      if (max <= 2) return;
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (!delta) return;
      const sl = container.scrollLeft;
      const canMove = (delta < 0 && sl > 1) || (delta > 0 && sl < max - 1);
      if (!canMove) return;
      clearPendingTarget();
      e.preventDefault();
      container.scrollLeft = Math.max(0, Math.min(max, sl + delta));
      updateNavState();
    },
    { passive: false }
  );

  // Keyboard arrow navigation across folder tabs.
  container.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const tabs = Array.from(container.querySelectorAll('.pill-tab'));
    if (!tabs.length) return;
    const current = e.target && e.target.closest ? e.target.closest('.pill-tab') : null;
    const idx = tabs.indexOf(current);
    if (idx === -1) return;
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    e.preventDefault();
    tabs[nextIdx].focus();
    ensurePillVisible(tabs[nextIdx], true);
  });

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => updateNavState());
    ro.observe(container);
    ro.observe(wrapper);
  }
  window.addEventListener('resize', updateNavState, { passive: true });
  if (doc.fonts && doc.fonts.ready) {
    doc.fonts.ready.then(() => updateNavState()).catch(() => {});
  }

  const state = { wrapper, prev, next, updateNavState, ensurePillVisible, scrollToLeft };
  folderNavRegistry.set(container, state);
  return state;
}

/**
 * Render folder filter pills ("All", "Stream 1", "Stream 2", ...).
 */
export function renderFolderPills(container, tabs, activeTab, onSelect) {
  if (!container) return;
  const nav = ensureFolderNavChrome(container);
  container.innerHTML = tabs
    .map(
      (label) => `
        <button
          type="button"
          class="pill-tab${label === activeTab ? ' is-active' : ''}"
          role="tab"
          aria-selected="${label === activeTab ? 'true' : 'false'}"
          tabindex="${label === activeTab ? '0' : '-1'}"
          data-folder="${escapeHTML(label)}"
        >${escapeHTML(label)}</button>
      `
    )
    .join('');

  container.querySelectorAll('.pill-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      nav.ensurePillVisible(btn, true);
      onSelect(btn.dataset.folder);
    });
  });

  const refresh = () => {
    nav.updateNavState();
    const activeBtn = container.querySelector('.pill-tab.is-active');
    if (activeBtn) nav.ensurePillVisible(activeBtn, false);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(refresh);
  else setTimeout(refresh, 0);
}

export function mountIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    el.innerHTML = icon(el.dataset.icon, el.dataset.iconClass || '');
  });
}

export function registerServiceWorkerSafe() {
  try {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(() => {
          // Service worker optional (e.g., inside Capacitor WebView).
        });
      });
    }
  } catch {
    // ignore
  }
}
