/* ==========================================================================
   Splash Boot Sequence — Collect M3U Playlist & Immediately Redirect to Home
   ========================================================================== */

import { initTheme } from './theme.js';
import { getSettings, getPlaylistCache, isPlaylistCacheCurrent } from './store.js';
import { loadPlaylist } from './m3u-parser.js';
import { getEpg } from './epg.js';
import { mountBrandIcons, registerServiceWorkerSafe } from './ui.js';

const STATUS_COLLECTING = 'Collecting M3U playlist information...';
const STATUS_READY = 'Playlist collected and ready';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

initTheme();
mountBrandIcons();
registerServiceWorkerSafe();

const progressFill = document.getElementById('progressFill');
const progressTrack = document.getElementById('progressTrack');
const statusEl = document.getElementById('splashStatus');

let progress = 0;
let timer = null;

function setProgress(value) {
  progress = Math.max(progress, Math.min(100, value));
  if (progressFill) progressFill.style.width = `${progress}%`;
  if (progressTrack) progressTrack.setAttribute('aria-valuenow', String(Math.round(progress)));
}

// Smoothly advance toward 90% while collection is in flight.
timer = setInterval(() => {
  if (progress < 90) {
    const step = Math.max(1.2, (90 - progress) * 0.12);
    setProgress(progress + step);
  }
}, 90);

async function boot() {
  const settings = getSettings();
  const cached = getPlaylistCache();
  const hasUsableCache = isPlaylistCacheCurrent(cached);

  try {
    let result;
    if (!settings.autoReload && hasUsableCache) {
      // Auto-Reload disabled and cache present: use cached channels.
      result = { ...cached, fromCache: true };
    } else {
      result = await loadPlaylist({
        forceReload: settings.autoReload,
        useCache: !settings.autoReload,
      });
    }

    // Warm EPG cache opportunistically without holding up navigation on slow feeds.
    if (result && result.channels && result.channels.length > 0) {
      const epgTask = getEpg({
        channels: result.channels,
        epgUrl: result.epgUrl || '',
        epgUrls: result.epgUrls || [],
        source: result.source || '',
      }).catch(() => null);
      await Promise.race([epgTask, sleep(1200)]);
    }
  } catch {
    // loadPlaylist already falls back internally; never block redirect on errors.
  }

  if (timer) {
    clearInterval(timer);
    timer = null;
  }

  setProgress(100);
  if (statusEl) {
    statusEl.textContent = STATUS_READY;
    statusEl.classList.add('is-ready');
  }

  // Give one paint frame so the 100% bar + ready status are visible, then replace.
  await sleep(280);
  window.location.replace('home.html');
}

// Safety valve: never trap the user on splash for more than ~20 seconds.
const safetyTimer = setTimeout(() => {
  if (timer) clearInterval(timer);
  window.location.replace('home.html');
}, 20000);

boot().finally(() => clearTimeout(safetyTimer));
