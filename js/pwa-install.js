/* ==========================================================================
   PWA Install — Header "Install App" pill + native prompt / iOS / manual sheet
   Modeled on Medi-Larm's install experience, themed with Graphite Sage tokens.
   App name: AJ's TV
   ========================================================================== */

import { crtTvSVG, icon } from './icons.js';

let initialized = false;

let deferredPrompt = null;
let promptBusy = false;
let showFallbackGuide = false;
let isInstalled = false;
let lastTriggerEl = null;
let bodyPrevOverflow = '';

/* Brand text rendered with the inline CRT icon for "TV" so no raw "TV" letters
   appear in visible DOM text (matches Settings / About brand convention). */
function brandLabelHTML() {
  return `<span class="install-brand" role="img" aria-label="AJ's TV">AJ's ${crtTvSVG({ size: null, className: 'crt-inline' })}</span>`;
}

export function detectInstallPlatform() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  const platform = (typeof navigator !== 'undefined' && navigator.platform) || '';
  const maxTouchPoints = (typeof navigator !== 'undefined' && navigator.maxTouchPoints) || 0;

  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    (/MacIntel/i.test(platform) && maxTouchPoints > 1) ||
    (/Macintosh/i.test(ua) && maxTouchPoints > 1);

  const isAndroid = /Android/i.test(ua);
  const isIosNonSafari = isIos && (!/Safari\//i.test(ua) || /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//i.test(ua));

  let pType = 'other';
  if (isAndroid) pType = 'android';
  else if (isIos) pType = 'ios';
  else if (/Edg\/|OPR\/|Chrome\/|Chromium\/|Brave/i.test(ua)) pType = 'chromium';
  else if (/Firefox\//i.test(ua)) pType = 'firefox';
  else if (/Safari\//i.test(ua)) pType = 'safari';

  return { isIos, isAndroid, isIosNonSafari, platform: pType };
}

function detectStandalone() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
    if (window.navigator && window.navigator.standalone === true) return true;
  } catch {
    // ignore media query errors
  }
  return Boolean(document.referrer && document.referrer.startsWith('android-app://'));
}

function buildHeaderButton() {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pwa-header-install-btn';
  btn.id = 'headerInstallBtn';
  btn.setAttribute('data-open-install', '');
  btn.setAttribute('aria-label', "Install AJ's TV App");
  btn.title = 'Install';
  btn.innerHTML = `
    <span class="pwa-header-install-icon" aria-hidden="true">${icon('download')}</span>
    <span class="pwa-header-install-label">Install</span>
  `;
  return btn;
}

function buildSheet() {
  const root = document.createElement('div');
  root.className = 'install-sheet-root';
  root.id = 'pwaInstallRoot';
  root.hidden = true;
  root.innerHTML = `
    <div class="install-sheet-backdrop" data-close-install aria-hidden="true"></div>
    <div class="install-sheet" id="pwaInstallSheet" role="dialog" aria-modal="true" aria-labelledby="installSheetTitle" aria-describedby="installSheetSub">
      <div class="install-sheet-head">
        <div class="install-sheet-icon-wrap" aria-hidden="true">
          <img class="install-sheet-icon" src="assets/icon-192.png" alt="" width="48" height="48">
        </div>
        <div class="install-sheet-head-text">
          <div class="install-sheet-title-row">
            <h3 class="install-sheet-title" id="installSheetTitle" aria-label="Install AJ's TV">Install ${brandLabelHTML()}</h3>
            <span class="install-app-badge">App</span>
          </div>
          <p class="install-sheet-sub" id="installSheetSub">Open it straight from your home screen or desktop in its own window — no browser tab needed.</p>
        </div>
        <button type="button" class="icon-btn install-sheet-close" id="installSheetClose" aria-label="Close install options" title="Close" data-close-install>
          ${icon('close')}
        </button>
      </div>

      <!-- Native Android / Chrome / Edge / desktop install -->
      <div class="install-sheet-section" id="installNativeSection" hidden>
        <button type="button" class="pwa-primary-install-btn" id="installNowBtn">
          <span class="pwa-primary-install-icon" aria-hidden="true">${icon('download')}</span>
          <span>Install on This Device</span>
        </button>
        <p class="install-sheet-footnote">Uses your browser's built-in installer. Once installed, launch it from your home screen, taskbar, or app drawer.</p>
      </div>

      <!-- iOS / iPadOS Safari step-by-step guide -->
      <div class="install-sheet-section" id="installIosSection" hidden>
        <p class="install-ios-safari-note" id="installIosSafariNote" hidden>
          For full-screen app mode on iPhone &amp; iPad, open this page in <strong>Safari</strong> first (use the <strong>⋯</strong> menu in your current browser and choose <strong>Open in Safari</strong>), then follow these steps.
        </p>
        <ol class="install-steps" id="installIosSteps">
          <li class="install-step">
            <span class="install-step-num" aria-hidden="true">1</span>
            <span class="install-step-body">Tap the <strong>Share</strong> button
              <span class="install-inline-icon" aria-hidden="true">${icon('share')}</span>
              in Safari's toolbar (bottom on iPhone, top on iPad).
            </span>
          </li>
          <li class="install-step">
            <span class="install-step-num" aria-hidden="true">2</span>
            <span class="install-step-body">Scroll down and select <strong>Add to Home Screen</strong>
              <span class="install-inline-icon" aria-hidden="true">${icon('plusSquare')}</span>
            </span>
          </li>
          <li class="install-step">
            <span class="install-step-num" aria-hidden="true">3</span>
            <span class="install-step-body">Tap <strong>Add</strong> in the top-right corner. The app icon appears on your Home Screen.</span>
          </li>
        </ol>
        <div class="install-sheet-actions">
          <button type="button" class="pwa-sheet-secondary-btn" id="installShareBtn" hidden>
            <span class="pwa-secondary-icon" aria-hidden="true">${icon('share')}</span>
            <span>Share Page</span>
          </button>
          <button type="button" class="pwa-sheet-got-it-btn" data-close-install>Got It</button>
        </div>
      </div>

      <!-- Generic manual steps (no native prompt available) -->
      <div class="install-sheet-section" id="installManualSection" hidden>
        <ol class="install-steps" id="installManualSteps"></ol>
        <div class="install-sheet-actions">
          <button type="button" class="pwa-sheet-got-it-btn" data-close-install>Got It</button>
        </div>
      </div>
    </div>
  `;
  return root;
}

function buildManualStepRows() {
  const { platform } = detectInstallPlatform();
  const step = (n, html) => `
    <li class="install-step">
      <span class="install-step-num" aria-hidden="true">${n}</span>
      <span class="install-step-body">${html}</span>
    </li>`;

  switch (platform) {
    case 'android':
      return (
        step(1, `Open your browser's menu button <strong>⋮</strong> (usually top-right of the screen).`) +
        step(2, `Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>, then confirm.`)
      );
    case 'chromium':
      return (
        step(1, `Click the <strong>Install icon</strong> <span class="install-inline-icon" aria-hidden="true">${icon('download')}</span> on the right side of the address bar, and confirm <strong>Install</strong>.`) +
        step(2, `Or open the browser menu <strong>⋮</strong> and choose <strong>Install ${brandLabelHTML()}</strong> (or <strong>Save and share &rarr; Install page as app</strong>).`)
      );
    case 'safari':
      return (
        step(1, `On Mac, open Safari's <strong>File</strong> menu in the menu bar.`) +
        step(2, `Choose <strong>Add to Dock…</strong> (macOS Sonoma or newer), then click <strong>Add</strong>. On iPad, use Safari's Share &rarr; Add to Home Screen.`)
      );
    case 'firefox':
      return (
        step(1, `Firefox on desktop doesn't offer one-click app install. Press <strong>Ctrl/Cmd + D</strong> to bookmark this page for quick access.`) +
        step(2, `For a standalone app window, open this site in Chrome, Edge, or Brave and click <strong>Install App</strong>.`)
      );
    default:
      return (
        step(1, `Open your <strong>browser menu</strong>.`) +
        step(2, `Choose <strong>Install app</strong> or <strong>Add to Home screen</strong> if available, or bookmark this page for quick access.`)
      );
  }
}

export function initPwaInstall() {
  if (initialized) return;
  initialized = true;

  isInstalled = detectStandalone();
  if (window.__pwaDeferredPrompt) deferredPrompt = window.__pwaDeferredPrompt;

  // 1. Header Install App pill (Medi-Larm style) on pages with .header-right,
  //    except Settings where a dedicated full-width row is provided.
  let headerBtn = null;
  const hasSettingsRow = Boolean(document.getElementById('installAppRow'));
  if (!hasSettingsRow) {
    const headerRight = document.querySelector('header.app-header .header-right') || document.querySelector('header .header-right');
    if (headerRight) {
      headerBtn = buildHeaderButton();
      headerRight.prepend(headerBtn);
    }
  }

  // 2. Bottom install sheet.
  const root = buildSheet();
  document.body.appendChild(root);
  const sheet = root.querySelector('#pwaInstallSheet');
  const nativeSec = root.querySelector('#installNativeSection');
  const iosSec = root.querySelector('#installIosSection');
  const manualSec = root.querySelector('#installManualSection');

  function syncVisibility() {
    if (headerBtn) headerBtn.hidden = isInstalled;
    const settingsRow = document.getElementById('installAppRow');
    if (settingsRow) settingsRow.hidden = isInstalled;
  }

  function syncSheetSections() {
    const { isIos, isIosNonSafari } = detectInstallPlatform();
    const showNative = Boolean(deferredPrompt && !promptBusy && !showFallbackGuide && !isIos);

    nativeSec.hidden = !showNative;
    iosSec.hidden = showNative || !isIos;
    manualSec.hidden = showNative || isIos;

    if (!showNative && isIos) {
      const safariNote = root.querySelector('#installIosSafariNote');
      if (safariNote) safariNote.hidden = !isIosNonSafari;
      const shareBtn = root.querySelector('#installShareBtn');
      if (shareBtn) shareBtn.hidden = typeof navigator.share !== 'function';
    } else if (!showNative) {
      root.querySelector('#installManualSteps').innerHTML = buildManualStepRows();
    }
  }

  function openInstallSheet(trigger) {
    if (isInstalled) return;
    showFallbackGuide = false;
    lastTriggerEl = trigger || document.activeElement;
    syncSheetSections();
    bodyPrevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    root.hidden = false;
    requestAnimationFrame(() => {
      root.classList.add('is-open');
      const primaryBtn = nativeSec.hidden ? sheet.querySelector('#installSheetClose') : sheet.querySelector('#installNowBtn');
      if (primaryBtn) primaryBtn.focus({ preventScroll: true });
    });
  }

  function closeInstallSheet() {
    if (root.hidden) return;
    root.classList.remove('is-open');
    root.hidden = true;
    document.body.style.overflow = bodyPrevOverflow;
    if (lastTriggerEl && lastTriggerEl.isConnected && typeof lastTriggerEl.focus === 'function') {
      lastTriggerEl.focus({ preventScroll: true });
    }
  }

  function showInstalledToast() {
    const prev = document.getElementById('pwaInstalledToast');
    if (prev) prev.remove();
    const toast = document.createElement('div');
    toast.id = 'pwaInstalledToast';
    toast.className = 'pwa-installed-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-label', "AJ's TV installed! Open it from your home screen.");
    toast.innerHTML = `${brandLabelHTML()} installed! Open it from your home screen.`;
    document.body.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('is-visible'));
    setTimeout(() => {
      toast.classList.remove('is-visible');
      setTimeout(() => toast.remove(), 250);
    }, 4200);
  }

  function markInstalled({ silent = false } = {}) {
    isInstalled = true;
    deferredPrompt = null;
    promptBusy = false;
    showFallbackGuide = false;
    closeInstallSheet();
    syncVisibility();
    if (!silent) showInstalledToast();
  }

  async function triggerNativeInstall() {
    const ev = deferredPrompt;
    if (!ev || promptBusy || isInstalled) return;
    promptBusy = true;
    deferredPrompt = null;
    window.__pwaDeferredPrompt = null;
    try {
      await ev.prompt();
      const choice = await ev.userChoice;
      if (choice && choice.outcome === 'accepted') {
        closeInstallSheet();
        if (detectStandalone()) markInstalled({ silent: true });
      } else {
        // User cancelled the browser dialog — keep sheet open with fallback steps.
        showFallbackGuide = true;
        syncSheetSections();
      }
    } catch {
      showFallbackGuide = true;
      syncSheetSections();
    } finally {
      promptBusy = false;
      syncSheetSections();
    }
  }

  // Delegated click handling for all current & future install triggers / closers.
  document.addEventListener('click', (event) => {
    const opener = event.target.closest('[data-open-install]');
    if (opener) {
      event.preventDefault();
      openInstallSheet(opener);
      return;
    }
    const closer = event.target.closest('[data-close-install]');
    if (closer) {
      event.preventDefault();
      closeInstallSheet();
    }
  });

  root.querySelector('#installNowBtn').addEventListener('click', triggerNativeInstall);
  root.querySelector('#installShareBtn').addEventListener('click', async () => {
    if (typeof navigator.share !== 'function') return;
    try {
      await navigator.share({
        title: "AJ's TV",
        text: "Install AJ's TV on your home screen",
        url: window.location.origin + '/home.html',
      });
    } catch {
      // User cancelled share sheet — ignore quietly.
    }
  });

  document.addEventListener('keydown', (event) => {
    if (root.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeInstallSheet();
    } else if (event.key === 'Tab') {
      const focusables = [...sheet.querySelectorAll('button:not([hidden]):not(:disabled)')].filter(
        (el) => !el.closest('[hidden]') && el.getBoundingClientRect().width > 0
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  // Native install prompt lifecycle.
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    window.__pwaDeferredPrompt = null;
    promptBusy = false;
    showFallbackGuide = false;
    syncSheetSections();
  });

  window.addEventListener('pwa-prompt-ready', () => {
    if (window.__pwaDeferredPrompt) deferredPrompt = window.__pwaDeferredPrompt;
    showFallbackGuide = false;
    syncSheetSections();
  });

  window.addEventListener('appinstalled', () => {
    markInstalled();
  });

  if (window.matchMedia) {
    try {
      const mq = window.matchMedia('(display-mode: standalone)');
      const onChange = (e) => {
        isInstalled = Boolean(e.matches) || detectStandalone();
        if (isInstalled) closeInstallSheet();
        syncVisibility();
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    } catch {
      // ignore
    }
  }

  syncVisibility();
  syncSheetSections();
}
