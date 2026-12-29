/* ==========================================================================
   Home Page Controller — Lineup, Filters, Bookmarks, Player & Now Playing
   ========================================================================== */

import { initTheme } from './theme.js';
import {
  getSettings,
  getPlaylistCache,
  isPlaylistCacheCurrent,
  getLastChannel,
  setLastChannel,
  consumePendingChannel,
  getFavorites,
  isFavorite,
  toggleFavorite,
  onStoreSync,
  addHiddenChannelUrls,
  consumeChannelScanRequest,
  getChannelHealth,
  setChannelHealth,
} from './store.js';
import { loadPlaylist, getFolderTabs } from './m3u-parser.js';
import { getEpg, getChannelSchedule, getCurrentProgramTitle, formatTimeRange } from './epg.js';
import { PlayerController } from './player.js';
import { icon, logoFallbackDataUri, wireLogoImages } from './icons.js';
import { escapeHTML, mountBrandIcons, mountIcons, renderFolderPills, registerServiceWorkerSafe } from './ui.js';
import { initPwaInstall } from './pwa-install.js';
import { initPullToRefresh } from './pull-to-refresh.js';

initTheme();
mountBrandIcons();
mountIcons();
wireLogoImages(document);
registerServiceWorkerSafe();
initPwaInstall();
initPullToRefresh();

const els = {
  search: document.getElementById('channelSearch'),
  folderPills: document.getElementById('folderPills'),
  channelList: document.getElementById('channelList'),
  lineupEmpty: document.getElementById('lineupEmpty'),
  video: document.getElementById('video'),
  videoStage: document.getElementById('videoStage'),
  audioStage: document.getElementById('audioStage'),
  audioLogo: document.getElementById('audioLogo'),
  spinner: document.getElementById('stageSpinner'),
  errorOverlay: document.getElementById('stageError'),
  errorMessage: document.getElementById('stageErrorBody'),
  retryBtn: document.getElementById('retryBtn'),
  bufferHit: document.getElementById('bufferHit'),
  bufferFill: document.getElementById('bufferFill'),
  playBtn: document.getElementById('playBtn'),
  muteBtn: document.getElementById('muteBtn'),
  volumeSlider: document.getElementById('volumeSlider'),
  qualitySelect: document.getElementById('qualitySelect'),
  fullscreenBtn: document.getElementById('fullscreenBtn'),
  npLogo: document.getElementById('npLogo'),
  npName: document.getElementById('npName'),
  npProgram: document.getElementById('npProgram'),
  npSchedule: document.getElementById('npSchedule'),
  npBookmark: document.getElementById('npBookmark'),
  npStatusBadge: document.getElementById('npStatusBadge'),
  npStatusBadge: document.getElementById('npStatusBadge'),
};

const player = new PlayerController({
  video: els.video,
  stage: els.videoStage,
  els: {
    playBtn: els.playBtn,
    muteBtn: els.muteBtn,
    volumeSlider: els.volumeSlider,
    qualitySelect: els.qualitySelect,
    fullscreenBtn: els.fullscreenBtn,
    retryBtn: els.retryBtn,
    bufferHit: els.bufferHit,
    spinner: els.spinner,
    errorOverlay: els.errorOverlay,
    errorMessage: els.errorMessage,
    audioStage: els.audioStage,
    audioLogo: els.audioLogo,
    bufferFill: els.bufferFill,
  },
});

// Sync initial transport icon states.
player._updatePlayPauseIcon();
player._updateVolumeUi();
player._updateFullscreenIcon();

player.onStateChange((p) => {
  const activeChannel = channels.find((c) => c.id === activeChannelId);
  if (!activeChannel) return;
  const hasError = !!(p?.els?.errorOverlay && !p.els.errorOverlay.hidden);
  const isPlaying = !!(p?.video && !p.video.paused && !p.video.ended && p.video.readyState >= 2);
  if (hasError) {
    setChannelHealth(activeChannel.url, 'unresponsive');
    setNowPlayingStatus('unresponsive');
  } else if (isPlaying) {
    setChannelHealth(activeChannel.url, 'working');
    setNowPlayingStatus('working');
  }
});

let channels = [];
let epgData = null;
let playlistMeta = { epgUrl: '', epgUrls: [], source: '' };
let activeChannelId = null;
let activeFolder = 'All';
let searchQuery = '';

function programTitleFor(channel) {
  if (!channel) return 'Live programming';
  return getCurrentProgramTitle(channel, epgData);
}

function programScheduleFor(channel) {
  if (!channel) return '';
  const { shows } = getChannelSchedule(channel, epgData);
  const current = shows && shows[0];
  if (!current) return '';
  return formatTimeRange(current.start, current.end);
}

function logoImgHTML(channel, cls = '') {
  const src = channel.logo || logoFallbackDataUri(channel.name);
  return `<img src="${escapeHTML(src)}" alt="" class="${cls}" data-logo-fallback data-channel-name="${escapeHTML(channel.name)}" loading="lazy" referrerpolicy="no-referrer">`;
}

function renderPills() {
  const tabs = getFolderTabs(channels);
  if (!tabs.includes(activeFolder)) activeFolder = 'All';
  renderFolderPills(els.folderPills, tabs, activeFolder, (folder) => {
    activeFolder = folder;
    renderPills();
    renderChannelList();
    resetLineupScroll();
  });
}

function getFilteredChannels() {
  const q = searchQuery.trim().toLowerCase();
  return channels.filter((ch) => {
    const folderOk = activeFolder === 'All' || ch.provider === activeFolder;
    const searchOk = !q || String(ch.name || '').toLowerCase().includes(q);
    return folderOk && searchOk;
  });
}

function renderChannelList() {
  const filtered = getFilteredChannels();
  els.lineupEmpty.hidden = filtered.length > 0;

  els.channelList.innerHTML = filtered
    .map((ch) => {
      const active = ch.id === activeChannelId;
      const fav = isFavorite(ch.id);
      const nameEsc = escapeHTML(ch.name);
      return `
        <div class="channel-item${active ? ' is-active' : ''}" data-channel-row="${escapeHTML(ch.id)}">
          <button type="button" class="channel-select" data-select="${escapeHTML(ch.id)}" aria-current="${active ? 'true' : 'false'}">
            <span class="logo-tile channel-logo">${logoImgHTML(ch)}</span>
            <span class="channel-meta">
              <span class="channel-name-row">
                <span class="channel-name">${nameEsc}</span>
                <span class="active-dot" aria-hidden="true"></span>
              </span>
              <span class="channel-program" data-program-for="${escapeHTML(ch.id)}">${escapeHTML(programTitleFor(ch))}</span>
            </span>
          </button>
          <button type="button" class="icon-btn bookmark-btn${fav ? ' is-bookmarked' : ''}" data-bookmark="${escapeHTML(ch.id)}" aria-label="${fav ? 'Remove from' : 'Add to'} favorites: ${nameEsc}" aria-pressed="${fav ? 'true' : 'false'}">
            ${icon('bookmark')}
          </button>
        </div>
      `;
    })
    .join('');

  wireLogoImages(els.channelList);
}

function syncActiveRows() {
  els.channelList.querySelectorAll('[data-channel-row]').forEach((row) => {
    const isActive = row.dataset.channelRow === activeChannelId;
    row.classList.toggle('is-active', isActive);
    const btn = row.querySelector('[data-select]');
    if (btn) btn.setAttribute('aria-current', isActive ? 'true' : 'false');
  });
}

function syncBookmarkButtons() {
  const favs = new Set(getFavorites());
  els.channelList.querySelectorAll('[data-bookmark]').forEach((btn) => {
    const fav = favs.has(btn.dataset.bookmark);
    btn.classList.toggle('is-bookmarked', fav);
    btn.setAttribute('aria-pressed', fav ? 'true' : 'false');
  });

  if (activeChannelId) {
    const activeFav = favs.has(activeChannelId);
    els.npBookmark.setAttribute('aria-pressed', activeFav ? 'true' : 'false');
    els.npBookmark.classList.toggle('is-bookmarked', activeFav);
  }
}

function setNowPlayingStatus(status) {
  const badge = els.npStatusBadge;
  if (!badge) return;
  const s = status === 'working' ? 'working' : status === 'unresponsive' ? 'unresponsive' : '';
  badge.classList.toggle('is-working', s === 'working');
  badge.classList.toggle('is-unresponsive', s === 'unresponsive');
  badge.classList.remove('is-unknown');
  badge.textContent = s === 'working' ? 'Working' : s === 'unresponsive' ? 'Unresponsive' : '';
  badge.hidden = !s;
}

function updateNowPlayingCard(channel) {
  if (!channel) return;
  const src = channel.logo || logoFallbackDataUri(channel.name);
  els.npLogo.dataset.fallbackApplied = '0';
  els.npLogo.dataset.channelName = channel.name;
  els.npLogo.src = src;
  els.npName.textContent = channel.name;
  els.npProgram.textContent = programTitleFor(channel);
  syncBookmarkButtons();
}

function refreshProgramSubtitles() {
  els.channelList.querySelectorAll('[data-program-for]').forEach((el) => {
    const ch = channels.find((c) => c.id === el.dataset.programFor);
    if (ch) el.textContent = programTitleFor(ch);
  });
  const active = channels.find((c) => c.id === activeChannelId);
  if (active) {
    els.npProgram.textContent = programTitleFor(active);
    if (els.npSchedule) els.npSchedule.textContent = programScheduleFor(active);
  }
}

function resetLineupScroll() {
  const scroller = document.getElementById('lineupScroll');
  if (scroller) scroller.scrollTop = 0;
}

function revealStageIfNeeded() {
  if (window.innerWidth >= 640) return;
  // Fixed mobile shell already keeps the player & Now Playing card on screen.
  if (getComputedStyle(document.body).overflow === 'hidden') return;
  const headerOffset = 64;
  const rect = els.videoStage.getBoundingClientRect();
  if (rect.bottom < headerOffset + 40) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function selectChannel(id, { play = true, reveal = false } = {}) {
  const channel = channels.find((ch) => ch.id === id);
  if (!channel) return;
  if (isMobileLineupDrawer()) closeLineupDrawer();

  activeChannelId = channel.id;
  setLastChannel(channel.id);
  syncActiveRows();
  updateNowPlayingCard(channel);

  if (play) {
    player.load(channel);
  }
  if (reveal) revealStageIfNeeded();
}

function applyPlaylistResult(result) {
  channels = Array.isArray(result.channels) ? result.channels : [];
  playlistMeta = {
    epgUrl: result.epgUrl || '',
    epgUrls: result.epgUrls || [],
    source: result.source || '',
  };

  renderPills();

  const pending = consumePendingChannel();
  const lastId = getLastChannel();
  const settings = getSettings();

  let nextId = null;
  if (pending && channels.some((c) => c.id === pending)) nextId = pending;
  else if (settings.resumeLast && lastId && channels.some((c) => c.id === lastId)) nextId = lastId;
  else if (activeChannelId && channels.some((c) => c.id === activeChannelId)) nextId = activeChannelId;
  else if (channels.length > 0) nextId = channels[0].id;

  renderChannelList();

  if (nextId) {
    selectChannel(nextId, { play: true });
  } else {
    els.npName.textContent = 'No channels available';
    els.npProgram.textContent = 'Clear cache in Settings to reload the playlist';
  }

  refreshEpg();
}

async function refreshEpg(force = false) {
  if (!channels.length) return;
  try {
    epgData = await getEpg({
      channels,
      epgUrl: playlistMeta.epgUrl,
      epgUrls: playlistMeta.epgUrls,
      source: playlistMeta.source,
      force,
    });
    refreshProgramSubtitles();
  } catch {
    // Keep fallback program labels if EPG fails.
  }
}

/* --------------------------------------------------------------------------
   Events
   -------------------------------------------------------------------------- */

els.search.addEventListener('input', () => {
  searchQuery = els.search.value;
  renderChannelList();
  resetLineupScroll();
});

els.channelList.addEventListener('click', (event) => {
  const bmBtn = event.target.closest('[data-bookmark]');
  if (bmBtn) {
    event.stopPropagation();
    toggleFavorite(bmBtn.dataset.bookmark);
    syncBookmarkButtons();
    return;
  }
  const selectBtn = event.target.closest('[data-select]');
  if (selectBtn) {
    selectChannel(selectBtn.dataset.select, { play: true, reveal: true });
  }
});

els.npBookmark.addEventListener('click', () => {
  if (!activeChannelId) return;
  toggleFavorite(activeChannelId);
  syncBookmarkButtons();
});

els.npLogo.addEventListener('error', () => {
  if (els.npLogo.dataset.fallbackApplied === '1') return;
  els.npLogo.dataset.fallbackApplied = '1';
  els.npLogo.src = logoFallbackDataUri(els.npLogo.dataset.channelName || 'Channel');
});

document.addEventListener('ryans:favorites', syncBookmarkButtons);
onStoreSync((event) => {
  if (event.key === 'ryansnetcafe_favorites' || event.key === null) {
    syncBookmarkButtons();
  }
});

document.addEventListener('ryans:settings', (event) => {
  const s = event.detail || getSettings();
  if (player.shakaPlayer) {
    try {
      player.shakaPlayer.configure({
        streaming: {
          lowLatencyMode: false,
          rebufferingGoal: s.lowLatency ? 10 : 16,
          bufferingGoal: s.lowLatency ? 28 : 42,
        },
      });
    } catch {
      // ignore live config errors
    }
  }
  player.setQuality(s.quality);
});

// Keep lineup & Now Playing subtitles fresh as programmes roll over.
setInterval(refreshProgramSubtitles, 30_000);
setInterval(() => refreshEpg(false), 15 * 60_000);

window.addEventListener('pagehide', () => {
  player.destroy();
});

let scanningChannels = false;

async function runUnresponsiveChannelScan() {
  if (scanningChannels || !channels.length) return;
  scanningChannels = true;
  const banner = document.getElementById('scanBanner') || (() => {
    const el = document.createElement('div');
    el.id = 'scanBanner';
    el.className = 'scan-modal-backdrop';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Scanning channels');
    el.innerHTML = `
      <div class="scan-modal-card">
        <h2 class="modal-title">Scanning Channels</h2>
        <p class="scan-banner-text" aria-live="polite"></p>
        <div class="scan-progress" aria-hidden="true"><div class="scan-progress-bar" id="scanProgressBar"></div></div>
        <p class="scan-progress-meta"><span id="scanProgressCount">0 / 0</span><span id="scanProgressPct">0%</span></p>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="scanCancelBtn">Cancel</button>
          <button type="button" class="btn btn-primary" id="scanCloseBtn" hidden>Close</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    return el;
  })();
  const text = banner.querySelector('.scan-banner-text');
  const cancelBtn = banner.querySelector('#scanCancelBtn');
  const closeBtn = banner.querySelector('#scanCloseBtn');
  const bar = banner.querySelector('#scanProgressBar');
  const countEl = banner.querySelector('#scanProgressCount');
  const pctEl = banner.querySelector('#scanProgressPct');
  let cancelled = false;
  cancelBtn.hidden = false;
  if (closeBtn) closeBtn.hidden = true;
  cancelBtn.onclick = () => { cancelled = true; text.textContent = 'Cancelling scan...'; };
  if (closeBtn) closeBtn.onclick = () => { banner.hidden = true; };

  const previousId = activeChannelId;
  const previousMuted = els.video.muted;
  const previousVolume = els.video.volume;
  els.video.muted = true;
  els.video.volume = 0;

  const bad = [];
  let goodCount = 0;
  const total = channels.length;
  const updateProgress = (done) => {
    const pct = total ? Math.round((done / total) * 100) : 0;
    if (bar) bar.style.width = pct + '%';
    if (countEl) countEl.textContent = `${done} / ${total}`;
    if (pctEl) pctEl.textContent = pct + '%';
  };
  const oldResults = banner.querySelector('.scan-results'); if (oldResults) oldResults.remove();
  banner.hidden = false;
  updateProgress(0);

  const waitForResult = (timeoutMs = 12000) => new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (done) return; done = true; cleanup(); resolve(r); };
    const off = player.onStateChange((state) => {
      if (state.error) finish('bad');
      else if (state.playing && !state.loading) finish('good');
    });
    const timer = setTimeout(() => finish('bad'), timeoutMs);
    const cleanup = () => { clearTimeout(timer); if (off) off(); };
  });

  for (let i = 0; i < channels.length; i++) {
    if (cancelled) break;
    const ch = channels[i];
    text.textContent = `Checking ${ch.name}...`;
    updateProgress(i);
    try {
      player.load(ch);
      const result = await waitForResult(12000);
      if (result === 'good') goodCount += 1;
      else bad.push({ url: ch.url, name: ch.name, provider: ch.provider || '' });
    } catch {
      bad.push({ url: ch.url, name: ch.name, provider: ch.provider || '' });
    }
    updateProgress(i + 1);
    await new Promise((r) => setTimeout(r, 250));
  }

  if (bad.length && !cancelled) {
    addHiddenChannelUrls(bad.map((b) => b.url));
    const badUrls = new Set(bad.map((b) => b.url));
    channels = channels.filter((ch) => !badUrls.has(ch.url));
    renderPills();
    renderChannelList();
    refreshProgramSubtitles();
  }

  const restore = channels.find((c) => c.id === previousId) || channels[0];
  if (restore) {
    selectChannel(restore.id, { play: false, reveal: false });
  }
  els.video.muted = previousMuted;
  els.video.volume = previousVolume;

  const summary = cancelled
    ? `Scan cancelled. ${bad.length} unresponsive channel(s) hidden so far.`
    : `Scan complete. ${bad.length} unresponsive channel(s) hidden, ${goodCount} working.`;
  text.textContent = summary;

  // Show results list
  const oldList = banner.querySelector('.scan-results');
  if (oldList) oldList.remove();
  if (bad.length) {
    const results = document.createElement('div');
    results.className = 'scan-results';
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
    results.append(title, list);
    const actions = banner.querySelector('.modal-actions');
    banner.querySelector('.scan-modal-card').insertBefore(results, actions);
  } else if (!cancelled) {
    const results = document.createElement('div');
    results.className = 'scan-results';
    results.innerHTML = '<p class="scan-results-title">No unresponsive channels found.</p>';
    const actions = banner.querySelector('.modal-actions');
    banner.querySelector('.scan-modal-card').insertBefore(results, actions);
  }

  cancelBtn.hidden = true;
  if (closeBtn) closeBtn.hidden = false;
  scanningChannels = false;
}

/* --------------------------------------------------------------------------
   Mobile Lineup Drawer
   -------------------------------------------------------------------------- */

const drawerToggle = document.getElementById('lineupDrawerToggle');
const drawerClose = document.getElementById('lineupDrawerClose');
const drawerBackdrop = document.getElementById('lineupDrawerBackdrop');
const lineupPanel = document.getElementById('lineupPanel');

function isMobileLineupDrawer() {
  return window.matchMedia('(max-width: 639px)').matches;
}

function openLineupDrawer() {
  if (!lineupPanel || !isMobileLineupDrawer()) return;
  lineupPanel.classList.add('is-open');
  if (drawerBackdrop) drawerBackdrop.hidden = false;
  if (drawerToggle) drawerToggle.setAttribute('aria-expanded', 'true');
}

function closeLineupDrawer() {
  if (!lineupPanel) return;
  lineupPanel.classList.remove('is-open');
  if (drawerBackdrop) drawerBackdrop.hidden = true;
  if (drawerToggle) drawerToggle.setAttribute('aria-expanded', 'false');
}

drawerToggle?.addEventListener('click', openLineupDrawer);
drawerClose?.addEventListener('click', closeLineupDrawer);
drawerBackdrop?.addEventListener('click', closeLineupDrawer);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && lineupPanel?.classList.contains('is-open')) closeLineupDrawer();
});

window.addEventListener('resize', () => {
  if (!isMobileLineupDrawer()) closeLineupDrawer();
});

/* --------------------------------------------------------------------------
   Boot — paint instantly from cache, then load fresh if needed
   -------------------------------------------------------------------------- */

(async function bootHome() {
  const cached = getPlaylistCache();
  const settings = getSettings();
  const cacheCurrent = isPlaylistCacheCurrent(cached);

  if (cacheCurrent) {
    applyPlaylistResult({ ...cached, fromCache: true });
    // Splash already refreshed when autoReload is true; if opened directly with
    // a stale cache while autoReload is on, refresh quietly.
    const cacheAge = Date.now() - (cached.updatedAt || 0);
    if (settings.autoReload && cacheAge > 10 * 60_000) {
      try {
        const fresh = await loadPlaylist({ forceReload: true, useCache: false });
        applyPlaylistResult(fresh);
      } catch {
        // Keep cached lineup.
      }
    }
  } else {
    try {
      const result = await loadPlaylist({ forceReload: true, useCache: false });
      applyPlaylistResult(result);
    } catch {
      els.npName.textContent = 'Playlist unavailable';
    }
  }

  const shouldScan = consumeChannelScanRequest() || new URLSearchParams(location.search).get('scan') === '1';
  if (shouldScan) {
    try { const u = new URL(location.href); u.searchParams.delete('scan'); history.replaceState({}, '', u.pathname + u.search + u.hash); } catch {}
    // Let the UI settle before scanning.
    setTimeout(() => { runUnresponsiveChannelScan().catch(() => { scanningChannels = false; }); }, 600);
  }
})();
