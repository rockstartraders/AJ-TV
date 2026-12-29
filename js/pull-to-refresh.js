/* ==========================================================================
   Pull-to-refresh (mobile/tablet only)
   - Triggers when user pulls down from the top of the page.
   - Calls location.reload() after threshold.
   ========================================================================== */

export function initPullToRefresh({ enabled = true, threshold = 72 } = {}) {
  if (!enabled) return;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const isSmallScreen = () => window.matchMedia('(max-width: 1024px)').matches;
  const isTouch = () => ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
  if (!isTouch()) return;

  let startY = 0;
  let startX = 0;
  let pulling = false;
  let distance = 0;
  let indicator = null;

  function ensureIndicator() {
    if (indicator) return indicator;
    indicator = document.createElement('div');
    indicator.className = 'ptr-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    indicator.innerHTML = `<span class="ptr-indicator-icon" aria-hidden="true">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="28" height="28">
        <g fill="none" stroke="currentColor" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="50" y1="33" x2="27" y2="10"/><line x1="50" y1="33" x2="73" y2="10"/>
          <line x1="25" y1="85" x2="20" y2="92"/><line x1="75" y1="85" x2="80" y2="92"/>
          <rect x="10" y="33" width="80" height="53" rx="13"/>
          <rect x="18" y="40" width="52" height="38" rx="10" stroke-width="3.4"/>
          <circle cx="79" cy="49" r="4.4" stroke-width="2.8"/>
        </g>
        <circle cx="26" cy="9" r="3.4" fill="currentColor"/>
        <circle cx="74" cy="9" r="3.4" fill="currentColor"/>
      </svg>
    </span>`;
    document.body.appendChild(indicator);
    return indicator;
  }

  function setIndicator(d, ready) {
    const el = ensureIndicator();
    const clamped = Math.max(0, Math.min(d, threshold * 1.4));
    el.style.transform = `translate(-50%, ${clamped - 44}px)`;
    el.style.opacity = String(Math.min(1, clamped / 30));
    el.classList.toggle('is-ready', ready);
    const icon = el.querySelector('.ptr-indicator-icon');
    if (icon && !ready) icon.style.transform = `rotate(${Math.round(clamped * 4)}deg)`;
    if (icon && ready) icon.style.transform = '';
  }

  function hideIndicator() {
    if (!indicator) return;
    indicator.style.transform = 'translate(-50%, -44px)';
    indicator.style.opacity = '0';
    indicator.classList.remove('is-ready');
  }

  function atTop() {
    // allow when the page itself is at top
    const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
    if (scrollY > 0) return false;
    // if an inner scroll container is being scrolled (not at top), don't trigger
    return true;
  }

  function isInsideScrollable(eTarget) {
    let el = eTarget instanceof Element ? eTarget : null;
    while (el && el !== document.body) {
      const style = getComputedStyle(el);
      const overflowY = style.overflowY;
      const canScroll = (overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 2;
      if (canScroll) return true;
      el = el.parentElement;
    }
    return false;
  }

  window.addEventListener('touchstart', (e) => {
    if (!isSmallScreen()) return;
    if (e.touches.length !== 1) return;
    if (!atTop()) return;
    if (isInsideScrollable(e.target)) return;
    startY = e.touches[0].clientY;
    startX = e.touches[0].clientX;
    pulling = true;
    distance = 0;
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (!pulling) return;
    if (!isSmallScreen() || !atTop()) { pulling = false; hideIndicator(); return; }
    const y = e.touches[0].clientY;
    const x = e.touches[0].clientX;
    const dy = y - startY;
    const dx = x - startX;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 10) { pulling = false; hideIndicator(); return; }
    if (dy <= 0) { distance = 0; hideIndicator(); return; }
    // only when at top and pulling down
    distance = dy * 0.45;
    const ready = distance >= threshold;
    setIndicator(distance, ready);
  }, { passive: true });

  window.addEventListener('touchend', () => {
    if (!pulling) return;
    const shouldRefresh = distance >= threshold && isSmallScreen() && atTop();
    pulling = false;
    distance = 0;
    hideIndicator();
    if (shouldRefresh) {
      // small delay so indicator hides cleanly
      setTimeout(() => location.reload(), 80);
    }
  }, { passive: true });
}
