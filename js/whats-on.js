/* ==========================================================================
   What's On Controller — Current + Next 4 EPG Slots, Filters & Live Clock
   ========================================================================== */

import { initTheme } from './theme.js';
import { getPlaylistCache, isPlaylistCacheCurrent } from './store.js';
import { loadPlaylist, getFolderTabs } from './m3u-parser.js';
import { getEpg, getChannelSchedule, formatClockTime, formatDateDMY, formatTimeRange } from './epg.js';
import { requestChannelOnHome } from './store.js';
import { logoFallbackDataUri, wireLogoImages } from './icons.js';
import { escapeHTML, mountIcons, renderFolderPills, registerServiceWorkerSafe } from './ui.js';
import { initPwaInstall } from './pwa-install.js';
import { initPullToRefresh } from './pull-to-refresh.js';

initTheme();
mountIcons();
registerServiceWorkerSafe();
initPwaInstall();
initPullToRefresh();

// Build the single shared search element and place it according to viewport.
const searchWrapper = document.getElementById('searchTemplate').content.firstElementChild.cloneNode(true);
const headerMount = document.getElementById('headerSearchMount');
const mobileMount = document.getElementById('mobileSearchMount');
const desktopMq = window.matchMedia('(min-width: 1024px)');

function placeSearch() {
  const target = desktopMq.matches ? headerMount : mobileMount;
  if (searchWrapper.parentElement !== target) {
    target.appendChild(searchWrapper);
  }
  mountIcons(target);
}

placeSearch();
if (typeof desktopMq.addEventListener === 'function') {
  desktopMq.addEventListener('change', placeSearch);
} else if (typeof desktopMq.addListener === 'function') {
  desktopMq.addListener(placeSearch);
}

const searchInput = searchWrapper.querySelector('#epgSearch');
const timePill = document.getElementById('timePill');
const epgDate = document.getElementById('epgDate');
const folderTabs = document.getElementById('folderTabs');
const epgList = document.getElementById('epgList');
const epgEmpty = document.getElementById('epgEmpty');

let channels = [];
let epgData = null;
let activeFolder = 'All';
let searchQuery = '';

function updateClock() {
  const now = new Date();
  timePill.textContent = formatClockTime(now);
  if (epgDate) epgDate.textContent = formatDateDMY(now);
}
updateClock();

function openChannelOnHome(id) {
  requestChannelOnHome(id);
  window.location.href = 'home.html';
}

function renderPills() {
  const tabs = getFolderTabs(channels);
  if (!tabs.includes(activeFolder)) activeFolder = 'All';
  renderFolderPills(folderTabs, tabs, activeFolder, (folder) => {
    activeFolder = folder;
    renderPills();
    renderSchedule();
  });
}

function renderSchedule() {
  const now = Date.now();
  const q = searchQuery.trim().toLowerCase();
  const filtered = channels.filter((ch) => {
    const folderOk = activeFolder === 'All' || ch.provider === activeFolder;
    const searchOk = !q || String(ch.name || '').toLowerCase().includes(q);
    return folderOk && searchOk;
  });

  epgEmpty.hidden = filtered.length > 0;

  epgList.innerHTML = filtered
    .map((ch) => {
      const { shows } = getChannelSchedule(ch, epgData, now);
      const src = ch.logo || logoFallbackDataUri(ch.name);
      const nameEsc = escapeHTML(ch.name);

      const channelHead = `
        <button type="button" class="epg-channel-head" data-open-channel="${escapeHTML(ch.id)}" aria-label="Watch ${nameEsc}">
          <span class="logo-tile epg-channel-logo"><img src="${escapeHTML(src)}" alt="" data-logo-fallback data-channel-name="${nameEsc}" loading="lazy" referrerpolicy="no-referrer"></span>
          <span class="epg-channel-name">${nameEsc}</span>
        </button>
      `;

      if (!shows || shows.length === 0) {
        return `
          <article class="epg-card" data-epg-card="${escapeHTML(ch.id)}">
            ${channelHead}
            <div class="epg-no-guide">No program guide available</div>
          </article>
        `;
      }

      const current = shows[0];
      const upcoming = shows.slice(1, 5);
      const progress = Math.min(100, Math.max(0, current.progress || 0));

      return `
        <article class="epg-card" data-epg-card="${escapeHTML(ch.id)}">
          ${channelHead}
          <div class="epg-current-box">
            <div class="epg-slot-title">${escapeHTML(current.title)}</div>
            <div class="epg-slot-time">${escapeHTML(formatTimeRange(current.start, current.end))}</div>
            <div class="epg-progress-track" role="progressbar" aria-label="Current programme progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress)}">
              <div class="epg-progress-fill" style="width: ${progress.toFixed(2)}%"></div>
            </div>
          </div>
          <div class="epg-upcoming-list">
            ${upcoming
              .map(
                (s, idx) => `
                  <div class="epg-upcoming-item${s.tba ? ' is-tba' : ''}">
                    ${idx === 0 ? '<span class="epg-next-tag">NEXT</span>' : ''}
                    <div class="epg-upcoming-time">${escapeHTML(formatTimeRange(s.start, s.end))}</div>
                    <div class="epg-upcoming-title">${escapeHTML(s.title)}</div>
                  </div>
                `
              )
              .join('')}
          </div>
        </article>
      `;
    })
    .join('');

  wireLogoImages(epgList);
}

searchInput.addEventListener('input', () => {
  searchQuery = searchInput.value;
  renderSchedule();
});

epgList.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-open-channel]');
  if (btn) openChannelOnHome(btn.dataset.openChannel);
});

document.addEventListener('ryans:playlist', (event) => {
  const detail = event.detail;
  if (detail && Array.isArray(detail.channels)) {
    channels = detail.channels;
    renderPills();
    renderSchedule();
  }
});

async function bootWhatsOn() {
  const cached = getPlaylistCache();
  let result;
  if (isPlaylistCacheCurrent(cached)) {
    result = cached;
  } else {
    result = await loadPlaylist({ forceReload: false, useCache: true });
  }

  channels = Array.isArray(result.channels) ? result.channels : [];
  renderPills();
  renderSchedule(); // Instant fallback/partial paint.

  try {
    epgData = await getEpg({
      channels,
      epgUrl: result.epgUrl || '',
      epgUrls: result.epgUrls || [],
      source: result.source || '',
    });
    renderSchedule();
  } catch {
    // Leave fallback empty-guide boxes visible.
  }

  // Refresh clock & progress bars every 15s; re-render slots on programme boundary checks.
  setInterval(() => {
    updateClock();
    renderSchedule();
  }, 15_000);

  setInterval(async () => {
    try {
      epgData = await getEpg({
        channels,
        epgUrl: result.epgUrl || '',
        epgUrls: result.epgUrls || [],
        source: result.source || '',
      });
      renderSchedule();
    } catch {
      // ignore
    }
  }, 15 * 60_000);
}

bootWhatsOn();


