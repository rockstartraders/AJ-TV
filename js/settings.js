/* ==========================================================================
   Settings Controller — Theme, Playback Prefs, Cache/Favorites, About Modal
   ========================================================================== */

import { initTheme, setTheme, applyTheme, getEffectiveTheme } from './theme.js';
import { getSettings, saveSettings, clearPlaylistCache, clearFavorites, clearHiddenChannelUrls, getHiddenChannelUrls, addHiddenChannelUrls, getPlaylistCache } from './store.js';
import { loadPlaylist } from './m3u-parser.js';
import { STREAM_PROXY_ENDPOINT, CF_STREAM_PROXY_ENDPOINT } from './m3u-source.js';
import { buildRelayUrl, shouldUseRelayFirst } from './stream-relay.js';
import { crtTvSVG, tvWordHTML } from './icons.js';
import { mountIcons, registerServiceWorkerSafe } from './ui.js';
import { initPwaInstall } from './pwa-install.js';
import { initPullToRefresh } from './pull-to-refresh.js';

initTheme();
mountIcons();
registerServiceWorkerSafe();
initPwaInstall();
initPullToRefresh();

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
const scanProgressWrap = document.getElementById('scanProgressWrap');
const scanProgressBar = document.getElementById('scanProgressBar');
const scanProgressMeta = document.getElementById('scanProgressMeta');
const scanProgressCount = document.getElementById('scanProgressCount');
const scanProgressPct = document.getElementById('scanProgressPct');
const scanResults = document.getElementById('scanResults');
let scanModalOpen = false;
let scanPrevFocus = null;
let scanRunning = false;
let scanCancelled = false;

function openScanConfirmModal() {
  if (!scanConfirmModal) return;
  const hiddenCount = getHiddenChannelUrls().length;
  scanConfirmModal.querySelector('.modal-title').textContent = 'Remove Unresponsive Channels';
  if (scanConfirmMessage) {
    scanConfirmMessage.textContent = hiddenCount > 0
      ? `This process may take a while (several minutes) because each channel will be tested. ${hiddenCount} channel(s) are currently hidden. Unresponsive channels will be hidden on this device. You can restore them later.`
      : 'This process may take a while (several minutes) because each channel will be tested. Unresponsive channels will be hidden on this device. You can restore them later.';
  }
  if (scanProgressWrap) scanProgressWrap.hidden = true;
  if (scanProgressMeta) scanProgressMeta.hidden = true;
  if (scanResults) { scanResults.hidden = true; scanResults.innerHTML = ''; }
  if (scanProgressBar) scanProgressBar.style.width = '0%';
  if (scanProgressCount) scanProgressCount.textContent = '0 / 0';
  if (scanProgressPct) scanProgressPct.textContent = '0%';
  scanOkBtn.textContent = 'OK';
  scanOkBtn.hidden = false;
  scanCancelBtn.textContent = 'Cancel';
  scanCancelBtn.hidden = false;
  scanPrevFocus = document.activeElement;
  scanConfirmModal.hidden = false;
  scanModalOpen = true;
  requestAnimationFrame(() => { if (scanOkBtn) scanOkBtn.focus(); });
}

function closeScanConfirmModal() {
  if (!scanConfirmModal || scanRunning) return;
  scanConfirmModal.hidden = true;
  scanModalOpen = false;
  const restore = scanPrevFocus;
  scanPrevFocus = null;
  if (restore && typeof restore.focus === 'function') restore.focus();
}

function getRelayBase() {
  try {
    const custom = String(getSettings().streamRelayUrl || '').trim();
    if (custom) {
      const u = new URL(custom, location.origin);
      const cleanPath = u.pathname.replace(/\/+$/, '') || '/api/stream';
      return u.origin === location.origin ? cleanPath : `${u.origin}${cleanPath}`;
    }
    const cached = getPlaylistCache();
    const raw = (cached && cached.streamBase) || STREAM_PROXY_ENDPOINT || '/api/stream';
    const u = new URL(raw, location.origin);
    const cleanPath = u.pathname.replace(/\/+$/, '') || '/api/stream';
    return u.origin === location.origin ? cleanPath : `${u.origin}${cleanPath}`;
  } catch {
    return '/api/stream';
  }
}

function buildScanUrl(channel) {
  const direct = String(channel.url || '');
  const isHttp = direct.toLowerCase().startsWith('http://');
  const isProgressive = /\.(mp3|aac|ogg|oga|opus|wav|flac|m4a)(\?|$)/i.test(direct);
  const needsRelay = shouldUseRelayFirst({ url: direct, channel, isProgressiveAudio: isProgressive });
  if (!needsRelay) return direct;
  const useCf = !isHttp && (channel.userAgent || channel.referrer) && /^https?:\/\//i.test(String(CF_STREAM_PROXY_ENDPOINT || ''));
  const basePath = useCf ? CF_STREAM_PROXY_ENDPOINT : getRelayBase();
  const rel = buildRelayUrl(direct, {
    userAgent: channel.userAgent || '',
    referrer: channel.referrer || '',
    basePath,
  });
  return rel.startsWith('/') ? location.origin + rel : rel;
}

async function probeChannel(channel, timeoutMs = 10000) {
  const url = buildScanUrl(channel);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res = await fetch(url, { method: 'GET', cache: 'no-store', signal: controller.signal, redirect: 'follow' });
    // Some relays/servers reject HEAD-ish behavior; GET is safer. We only need status.
    if (!res.ok) {
      // try one alternate (direct <-> relay) when possible
      const direct = String(channel.url || '');
      if (url !== direct && /^https?:\/\//i.test(direct)) {
        res = await fetch(direct, { method: 'GET', cache: 'no-store', signal: controller.signal, redirect: 'follow', mode: 'cors' }).catch(() => null);
        if (res && res.ok) return true;
      }
      return false;
    }
    return true;
  } catch {
    // try direct as last chance for https
    try {
      const direct = String(channel.url || '');
      if (/^https?:\/\//i.test(direct)) {
        const res2 = await fetch(direct, { method: 'GET', cache: 'no-store', signal: controller.signal, redirect: 'follow' });
        return !!(res2 && res2.ok);
      }
    } catch {}
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function runScanInSettings() {
  if (scanRunning) return;
  scanRunning = true;
  scanCancelled = false;
  scanConfirmModal.querySelector('.modal-title').textContent = 'Scanning Channels';
  scanOkBtn.hidden = true;
  scanCancelBtn.textContent = 'Cancel';
  scanCancelBtn.hidden = false;
  scanCancelBtn.onclick = () => { scanCancelled = true; scanConfirmMessage.textContent = 'Cancelling scan...'; };
  if (scanProgressWrap) scanProgressWrap.hidden = false;
  if (scanProgressMeta) scanProgressMeta.hidden = false;
  if (scanResults) { scanResults.hidden = true; scanResults.innerHTML = ''; }

  const result = await loadPlaylist({ forceReload: false, useCache: true });
  const channels = Array.isArray(result.channels) ? result.channels : [];
  const total = channels.length;
  const bad = [];
  let goodCount = 0;

  const update = (done, name) => {
    const pct = total ? Math.round((done / total) * 100) : 0;
    if (scanProgressBar) scanProgressBar.style.width = pct + '%';
    if (scanProgressCount) scanProgressCount.textContent = `${done} / ${total}`;
    if (scanProgressPct) scanProgressPct.textContent = pct + '%';
    if (scanConfirmMessage) scanConfirmMessage.textContent = name ? `Checking ${name}...` : 'Preparing scan...';
  };

  update(0, '');
  for (let i = 0; i < channels.length; i++) {
    if (scanCancelled) break;
    const ch = channels[i];
    update(i, ch.name);
    const ok = await probeChannel(ch, 10000);
    if (ok) goodCount += 1;
    else bad.push({ url: ch.url, name: ch.name, provider: ch.provider || '' });
    update(i + 1, ch.name);
    await new Promise((r) => setTimeout(r, 120));
  }

  if (bad.length && !scanCancelled) {
    addHiddenChannelUrls(bad.map((b) => b.url));
  }

  const summary = scanCancelled
    ? `Scan cancelled. ${bad.length} unresponsive channel(s) hidden so far. ${goodCount} working.`
    : `Scan complete. ${bad.length} unresponsive channel(s) hidden, ${goodCount} working.`;
  scanConfirmMessage.textContent = summary;

  if (scanResults) {
    scanResults.hidden = false;
    scanResults.innerHTML = '';
    if (bad.length) {
      const title = document.createElement('p');
      title.className = 'scan-results-title';
      title.textContent = 'Hidden unresponsive channels:';
      const list = document.createElement('ul');
      list.className = 'scan-results-list';
      bad.forEach((item) => {
        const li = document.createElement('li');
        li.textContent = item.provider ? `${item.name} (${item.provider})` : item.name;
        list.appendChild(li);
      });
      scanResults.append(title, list);
    } else {
      scanResults.innerHTML = '<p class="scan-results-title">No unresponsive channels found.</p>';
    }
  }

  scanCancelBtn.hidden = true;
  scanOkBtn.textContent = 'Close';
  scanOkBtn.hidden = false;
  scanOkBtn.onclick = () => {
    scanRunning = false;
    scanCancelled = false;
    closeScanConfirmModal();
    // reset handler
    scanOkBtn.onclick = startScanHandler;
    showStatus(bad.length ? `${bad.length} unresponsive channel(s) hidden.` : 'No unresponsive channels found.');
  };
  scanRunning = false;
}

function startScanHandler() {
  runScanInSettings().catch(() => {
    scanRunning = false;
    scanConfirmMessage.textContent = 'Scan failed. Please try again.';
    scanCancelBtn.hidden = true;
    scanOkBtn.textContent = 'Close';
    scanOkBtn.hidden = false;
    scanOkBtn.onclick = () => { closeScanConfirmModal(); scanOkBtn.onclick = startScanHandler; };
  });
}

if (scanBadChannelsBtn) {
  scanBadChannelsBtn.addEventListener('click', () => {
    openScanConfirmModal();
  });
}
if (scanCancelBtn) scanCancelBtn.addEventListener('click', () => {
  if (scanRunning) { scanCancelled = true; scanConfirmMessage.textContent = 'Cancelling scan...'; }
  else closeScanConfirmModal();
});
if (scanOkBtn) scanOkBtn.onclick = startScanHandler;
if (scanConfirmModal) {
  scanConfirmModal.addEventListener('click', (e) => {
    if (e.target === scanConfirmModal && !scanRunning) closeScanConfirmModal();
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && scanModalOpen && !scanRunning) closeScanConfirmModal();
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
