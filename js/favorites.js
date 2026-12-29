/* ==========================================================================
   Favorites Controller — Bookmarked Grid, Search & Folder Filters
   ========================================================================== */

import { initTheme } from './theme.js';
import {
  getPlaylistCache,
  isPlaylistCacheCurrent,
  requestChannelOnHome,
  getFavorites,
  removeFavorite,
  toggleFavorite,
  onStoreSync,
} from './store.js';
import { loadPlaylist, getFolderTabs } from './m3u-parser.js';
import { icon, logoFallbackDataUri, wireLogoImages } from './icons.js';
import { escapeHTML, mountIcons, renderFolderPills, registerServiceWorkerSafe } from './ui.js';
import { initPwaInstall } from './pwa-install.js';

initTheme();
mountIcons();
registerServiceWorkerSafe();
initPwaInstall();

const searchEl = document.getElementById('favSearch');
const folderPills = document.getElementById('folderPills');
const grid = document.getElementById('favoritesGrid');
const emptyState = document.getElementById('favoritesEmpty');
const emptyTitle = document.getElementById('emptyTitle');
const emptyBody = document.getElementById('emptyBody');

let channels = [];
let activeFolder = 'All';
let searchQuery = '';

/* Undo snackbar state for deleted favorites */
let undoSnackbar = null;
let undoBtn = null;
let undoText = null;
let pendingUndoIds = [];
let undoTimer = null;
let lastDeleteAt = 0;
const DELETE_DOUBLE_TAP_GUARD_MS = 350;
const UNDO_DURATION_MS = 5000;

function ensureUndoSnackbar() {
  if (undoSnackbar && undoSnackbar.isConnected) return undoSnackbar;
  undoSnackbar = document.createElement('div');
  undoSnackbar.className = 'undo-snackbar';
  undoSnackbar.id = 'favUndoSnackbar';
  undoSnackbar.setAttribute('role', 'status');
  undoSnackbar.setAttribute('aria-live', 'polite');
  undoSnackbar.hidden = true;
  undoSnackbar.innerHTML = `
    <span class="undo-snackbar-text"></span>
    <button type="button" class="undo-snackbar-btn" id="favUndoBtn">Undo</button>
  `;
  document.body.appendChild(undoSnackbar);
  undoText = undoSnackbar.querySelector('.undo-snackbar-text');
  undoBtn = undoSnackbar.querySelector('#favUndoBtn');
  undoBtn.addEventListener('click', performUndo);
  return undoSnackbar;
}

function hideUndoSnackbar() {
  if (undoTimer) {
    clearTimeout(undoTimer);
    undoTimer = null;
  }
  pendingUndoIds = [];
  if (undoSnackbar) {
    undoSnackbar.classList.remove('is-visible');
    undoSnackbar.hidden = true;
  }
}

function showUndoSnackbar() {
  const bar = ensureUndoSnackbar();
  if (undoTimer) clearTimeout(undoTimer);
  const count = pendingUndoIds.length;
  undoText.textContent =
    count === 1
      ? 'Removed from Favorites'
      : `${count} channels removed from Favorites`;
  bar.hidden = false;
  // Force reflow so the entrance transition plays on consecutive deletes too.
  void bar.offsetWidth;
  bar.classList.add('is-visible');
  undoTimer = setTimeout(hideUndoSnackbar, UNDO_DURATION_MS);
}

function performUndo() {
  if (!pendingUndoIds.length) {
    hideUndoSnackbar();
    return;
  }
  const current = new Set(getFavorites());
  pendingUndoIds.forEach((id) => {
    if (!current.has(id)) toggleFavorite(id);
  });
  hideUndoSnackbar();
  renderGrid();
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && undoSnackbar && !undoSnackbar.hidden) {
    hideUndoSnackbar();
  }
});

function renderPills() {
  const tabs = getFolderTabs(channels);
  if (!tabs.includes(activeFolder)) activeFolder = 'All';
  renderFolderPills(folderPills, tabs, activeFolder, (folder) => {
    activeFolder = folder;
    renderPills();
    renderGrid();
  });
}

function renderGrid() {
  const favSet = new Set(getFavorites());
  const q = searchQuery.trim().toLowerCase();

  const items = channels.filter((ch) => {
    if (!favSet.has(ch.id)) return false;
    if (activeFolder !== 'All' && ch.provider !== activeFolder) return false;
    if (q && !String(ch.name || '').toLowerCase().includes(q)) return false;
    return true;
  });

  grid.innerHTML = items
    .map((ch) => {
      const src = ch.logo || logoFallbackDataUri(ch.name);
      const nameEsc = escapeHTML(ch.name);
      return `
        <article class="fav-card" data-fav-card="${escapeHTML(ch.id)}">
          <button type="button" class="fav-card-main" data-play-fav="${escapeHTML(ch.id)}" aria-label="Watch ${nameEsc}">
            <span class="logo-tile fav-logo"><img src="${escapeHTML(src)}" alt="" data-logo-fallback data-channel-name="${nameEsc}" loading="lazy" referrerpolicy="no-referrer"></span>
            <span class="fav-name">${nameEsc}</span>
          </button>
          <button type="button" class="icon-btn fav-delete-btn" data-remove-fav="${escapeHTML(ch.id)}" aria-label="Delete ${nameEsc} from favorites" title="Remove from Favorites">
            ${icon('trash')}
          </button>
        </article>
      `;
    })
    .join('');

  wireLogoImages(grid);

  const totalFavs = favSet.size;
  emptyState.hidden = items.length > 0;
  if (items.length === 0) {
    if (totalFavs === 0) {
      emptyTitle.textContent = 'No favorites yet';
      emptyBody.textContent = 'Bookmark any channel from the lineup to see it here for quick access.';
    } else {
      emptyTitle.textContent = 'No matching favorites';
      emptyBody.textContent = 'Try a different search term or folder tab to find your saved channels.';
    }
  }
}

searchEl.addEventListener('input', () => {
  searchQuery = searchEl.value;
  renderGrid();
});

grid.addEventListener('click', (event) => {
  const removeBtn = event.target.closest('[data-remove-fav]');
  if (removeBtn) {
    event.preventDefault();
    event.stopPropagation();
    const now = Date.now();
    // Prevent a fast double-tap on a shifting card from deleting the next card.
    if (now - lastDeleteAt < DELETE_DOUBLE_TAP_GUARD_MS) return;
    lastDeleteAt = now;

    const id = removeBtn.dataset.removeFav;
    if (removeFavorite(id)) {
      if (!pendingUndoIds.includes(id)) pendingUndoIds.push(id);
      showUndoSnackbar();
    }
    renderGrid();
    return;
  }

  const playBtn = event.target.closest('[data-play-fav]');
  if (playBtn) {
    requestChannelOnHome(playBtn.dataset.playFav);
    window.location.href = 'home.html';
  }
});

document.addEventListener('ryans:favorites', renderGrid);
onStoreSync((event) => {
  if (event.key === 'ryansnetcafe_favorites' || event.key === null) renderGrid();
});
document.addEventListener('ryans:playlist', (event) => {
  if (event.detail && Array.isArray(event.detail.channels)) {
    channels = event.detail.channels;
    renderPills();
    renderGrid();
  }
});

(async function bootFavorites() {
  const cached = getPlaylistCache();
  if (isPlaylistCacheCurrent(cached)) {
    channels = cached.channels;
  } else {
    const result = await loadPlaylist({ useCache: true });
    channels = result.channels || [];
  }
  renderPills();
  renderGrid();
})();
