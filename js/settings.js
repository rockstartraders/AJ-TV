/* ==========================================================================
   Settings Controller — Theme, Playback Prefs, Cache/Favorites, About Modal
   ========================================================================== */

import { initTheme, setTheme, applyTheme, getEffectiveTheme } from './theme.js';
import { getSettings, saveSettings, clearPlaylistCache, clearFavorites, requestChannelScan, clearHiddenChannelUrls, getHiddenChannelUrls } from './store.js';
import { crtTvSVG, tvWordHTML } from './icons.js';
import { mountIcons, registerServiceWorkerSafe } from './ui.js';
import { initPwaInstall } from './pwa-install.js';

initTheme();
mountIcons();
registerServiceWorkerSafe();
initPwaInstall();

const ABOUT_SENTENCE_PLAIN =
  'This free online TV application was custom-made and designed exclusively for AJ for personal use. It is strictly not for sale or commercial distribution.';

const aboutRow = document.getElementById('aboutRow');
const aboutModal = document.getElementById('aboutModal');
const aboutModalLogo = document.getElementById('aboutModalLogo');
const aboutModalMessage = document.getElementById('aboutModalMessage');
const aboutOkBtn = document.getElementById('aboutOkBtn');
const statusEl = document.getElementById('settingsStatus');

/* --------------------------------------------------------------------------
   Settings Rendering & Persistence
   -------------------------------------------------------------------------- */

function syncThemeButtons() {
  const current = getEffectiveTheme();
  document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
    const active = btn.dataset.themeChoice === current;
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function syncPlaybackControls() {
  const settings = getSettings();

  document.querySelectorAll('[data-quality-choice]').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.qualityChoice === settings.quality ? 'true' : 'false');
  });

  document.querySelectorAll('[data-setting-switch]').forEach((btn) => {
    const key = btn.dataset.settingSwitch;
    btn.setAttribute('aria-checked', settings[key] ? 'true' : 'false');
  });
}

const relayUrlInput = document.getElementById('streamRelayUrlInput');
const saveRelayUrlBtn = document.getElementById('saveRelayUrlBtn');

function syncRelayUrlControl() {
  if (!relayUrlInput) return;
  const next = getSettings().streamRelayUrl || '';
  if (relayUrlInput.value !== next && document.activeElement !== relayUrlInput) {
    relayUrlInput.value = next;
  }
}

document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
  btn.addEventListener('click', () => {
    setTheme(btn.dataset.themeChoice);
    syncThemeButtons();
  });
});

document.addEventListener('themechange', syncThemeButtons);

document.querySelectorAll('[data-quality-choice]').forEach((btn) => {
  btn.addEventListener('click', () => {
    saveSettings({ quality: btn.dataset.qualityChoice });
    syncPlaybackControls();
  });
});

document.querySelectorAll('[data-setting-switch]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.settingSwitch;
    const current = getSettings()[key];
    saveSettings({ [key]: !current });
    syncPlaybackControls();
  });
});

if (saveRelayUrlBtn && relayUrlInput) {
  const saveRelayUrl = () => {
    const value = relayUrlInput.value.trim();
    saveSettings({ streamRelayUrl: value });
    showStatus(value ? 'Stream relay URL saved. Reload a channel to apply.' : 'Stream relay URL cleared. Default relay will be used.');
  };
  saveRelayUrlBtn.addEventListener('click', saveRelayUrl);
  relayUrlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveRelayUrl();
    }
  });
}

document.addEventListener('ryans:settings', () => {
  syncPlaybackControls();
  syncRelayUrlControl();
});

window.addEventListener('storage', (event) => {
  if (event.key === 'ryansnetcafe_settings' || event.key === null) {
    syncPlaybackControls();
    syncRelayUrlControl();
  }
  if (event.key === 'ryansnetcafe_theme' || event.key === null) {
    applyTheme();
    syncThemeButtons();
  }
});

/* --------------------------------------------------------------------------
   Clear Cache & Clear Favorites (with live status feedback)
   -------------------------------------------------------------------------- */

let statusTimer = null;
function showStatus(message) {
  statusEl.textContent = message;
  if (statusTimer) clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    statusEl.textContent = '';
  }, 5000);
}

document.getElementById('clearCacheBtn').addEventListener('click', () => {
  clearPlaylistCache();
  showStatus('Cache cleared. Playlist and guide data will reload next time you open Home.');
});

document.getElementById('clearFavoritesBtn').addEventListener('click', () => {
  clearFavorites();
  showStatus('All favorites have been cleared.');
});

const scanBadChannelsBtn = document.getElementById('scanBadChannelsBtn');
const scanConfirmModal = document.getElementById('scanConfirmModal');
const scanConfirmMessage = document.getElementById('scanConfirmMessage');
const scanOkBtn = document.getElementById('scanOkBtn');
const scanCancelBtn = document.getElementById('scanCancelBtn');
let scanModalOpen = false;
let scanPrevFocus = null;

function openScanConfirmModal() {
  if (!scanConfirmModal) return;
  const hiddenCount = getHiddenChannelUrls().length;
  if (scanConfirmMessage) {
    scanConfirmMessage.textContent = hiddenCount > 0
      ? `This process may take a while (several minutes) because each channel will be tested. ${hiddenCount} channel(s) are currently hidden. Unresponsive channels will be hidden on this device. You can restore them later.`
      : 'This process may take a while (several minutes) because each channel will be tested. Unresponsive channels will be hidden on this device. You can restore them later.';
  }
  scanPrevFocus = document.activeElement;
  scanConfirmModal.hidden = false;
  scanModalOpen = true;
  requestAnimationFrame(() => { if (scanOkBtn) scanOkBtn.focus(); });
}

function closeScanConfirmModal() {
  if (!scanConfirmModal) return;
  scanConfirmModal.hidden = true;
  scanModalOpen = false;
  const restore = scanPrevFocus;
  scanPrevFocus = null;
  if (restore && typeof restore.focus === 'function') restore.focus();
}

if (scanBadChannelsBtn) {
  scanBadChannelsBtn.addEventListener('click', () => {
    openScanConfirmModal();
  });
}
if (scanCancelBtn) scanCancelBtn.addEventListener('click', closeScanConfirmModal);
if (scanOkBtn) {
  scanOkBtn.addEventListener('click', () => {
    closeScanConfirmModal();
    requestChannelScan();
    showStatus('Starting channel scan...');
    window.location.href = 'home.html?scan=1';
  });
}
if (scanConfirmModal) {
  scanConfirmModal.addEventListener('click', (e) => {
    if (e.target === scanConfirmModal) closeScanConfirmModal();
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && scanModalOpen) closeScanConfirmModal();
});

const restoreHiddenChannelsBtn = document.getElementById('restoreHiddenChannelsBtn');
if (restoreHiddenChannelsBtn) {
  restoreHiddenChannelsBtn.addEventListener('click', () => {
    clearHiddenChannelUrls();
    showStatus('Hidden channels restored. Reload Home/What’s On to see them.');
  });
}

/* --------------------------------------------------------------------------
   App Info & About Modal (CRT SVG replaces visible word "TV")
   -------------------------------------------------------------------------- */

// document.getElementById('appInfoTitle').innerHTML = `${tvWordHTML()} <span>Player</span>`;

aboutModalLogo.innerHTML = crtTvSVG({ size: 76, className: 'crt-icon' });
aboutModalMessage.innerHTML = `This free online ${tvWordHTML()} application was custom-made and designed exclusively for <strong>AJ</strong> for personal use. It is strictly not for sale or commercial distribution.`;
aboutModalMessage.setAttribute('aria-label', ABOUT_SENTENCE_PLAIN);

let modalOpen = false;
let previouslyFocused = null;

function openAboutModal() {
  if (modalOpen) return;
  modalOpen = true;
  previouslyFocused = document.activeElement;
  aboutModal.hidden = false;
  document.body.style.overflow = 'hidden';
  aboutOkBtn.focus();
}

function closeAboutModal() {
  if (!modalOpen) return;
  modalOpen = false;
  aboutModal.hidden = true;
  document.body.style.overflow = '';
  const usable =
    previouslyFocused &&
    previouslyFocused !== document.body &&
    previouslyFocused !== document.documentElement &&
    typeof previouslyFocused.focus === 'function';
  const target = usable ? previouslyFocused : aboutRow;
  if (target && typeof target.focus === 'function') target.focus();
}

aboutRow.addEventListener('click', openAboutModal);
aboutOkBtn.addEventListener('click', closeAboutModal);

aboutModal.addEventListener('click', (event) => {
  if (event.target === aboutModal) {
    closeAboutModal();
  }
});

document.addEventListener('keydown', (event) => {
  if (!modalOpen) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeAboutModal();
  } else if (event.key === 'Tab') {
    // Keep focus inside dialog on its sole action button.
    event.preventDefault();
    aboutOkBtn.focus();
  }
});

syncThemeButtons();
syncPlaybackControls();
syncRelayUrlControl();
