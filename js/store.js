/* ==========================================================================
   Store — localStorage persistence
   Keys (per Plan.MD §5.3):
     ryansnetcafe_theme       : 'light' | 'dark'
     ryansnetcafe_playlist    : { channels: [...], updatedAt, epgUrl, source }
     ryansnetcafe_favorites   : JSON array of channel IDs
     ryansnetcafe_last_channel: string channel ID
     ryansnetcafe_settings    : { quality, resumeLast, lowLatency, autoReload }
   ========================================================================== */

export const STORAGE_KEYS = {
  THEME: 'ryansnetcafe_theme',
  PLAYLIST: 'ryansnetcafe_playlist',
  FAVORITES: 'ryansnetcafe_favorites',
  LAST_CHANNEL: 'ryansnetcafe_last_channel',
  SETTINGS: 'ryansnetcafe_settings',
  EPG: 'ryansnetcafe_epg',
  HIDDEN_CHANNELS: 'ryansnetcafe_hidden_channels',
};

import { getPlaylistSourceKey } from './m3u-source.js';

export const DEFAULT_SETTINGS = Object.freeze({
  quality: 'auto',
  resumeLast: true,
  lowLatency: true,
  autoReload: true,
  streamRelayUrl: '',
});

const PENDING_CHANNEL_KEY = 'ryansnetcafe_pending_channel';
const EPG_URL_KEY = 'ryansnetcafe_epg_url';

function safeGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

function emit(name, detail) {
  document.dispatchEvent(new CustomEvent(name, { detail }));
}

/* --------------------------------------------------------------------------
   Settings
   -------------------------------------------------------------------------- */

export function normalizeQuality(value) {
  if (value === null || value === undefined) return 'auto';
  const cleaned = String(value).toLowerCase().replace(/p$/, '').trim();
  return ['1080', '720', '480'].includes(cleaned) ? cleaned : 'auto';
}

export function getSettings() {
  const raw = safeGet(STORAGE_KEYS.SETTINGS);
  let parsed = {};
  if (raw) {
    try {
      const candidate = JSON.parse(raw);
      if (candidate && typeof candidate === 'object') parsed = candidate;
    } catch {
      parsed = {};
    }
  }

  const autoReloadValue =
    parsed.autoReload !== undefined
      ? parsed.autoReload
      : parsed.autoReloadPlaylist !== undefined
        ? parsed.autoReloadPlaylist
        : DEFAULT_SETTINGS.autoReload;

  return {
    quality: normalizeQuality(parsed.quality ?? DEFAULT_SETTINGS.quality),
    resumeLast:
      parsed.resumeLast !== undefined ? Boolean(parsed.resumeLast) : DEFAULT_SETTINGS.resumeLast,
    lowLatency:
      parsed.lowLatency !== undefined ? Boolean(parsed.lowLatency) : DEFAULT_SETTINGS.lowLatency,
    autoReload: Boolean(autoReloadValue),
    streamRelayUrl:
      typeof parsed.streamRelayUrl === 'string'
        ? parsed.streamRelayUrl.trim()
        : DEFAULT_SETTINGS.streamRelayUrl,
  };
}

export function saveSettings(patch) {
  const next = { ...getSettings(), ...(patch || {}) };
  next.quality = normalizeQuality(next.quality);
  next.resumeLast = Boolean(next.resumeLast);
  next.lowLatency = Boolean(next.lowLatency);
  next.autoReload = Boolean(next.autoReload);
  next.streamRelayUrl = typeof next.streamRelayUrl === 'string' ? next.streamRelayUrl.trim() : '';
  safeSet(STORAGE_KEYS.SETTINGS, JSON.stringify(next));
  emit('ryans:settings', next);
  return next;
}

/* --------------------------------------------------------------------------
   Playlist Cache
   -------------------------------------------------------------------------- */

function epgUrlsFromMeta(meta = {}) {
  const list = Array.isArray(meta.epgUrls)
    ? meta.epgUrls
    : meta.epgUrl
      ? [meta.epgUrl]
      : [];
  return [...new Set(list.map((u) => String(u || '').trim()).filter((u) => /^https?:\/\//i.test(u)))];
}

export function getPlaylistCache() {
  const raw = safeGet(STORAGE_KEYS.PLAYLIST);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const epgUrl = safeGet(EPG_URL_KEY) || '';
      return {
        channels: parsed,
        updatedAt: 0,
        epgUrl,
        epgUrls: epgUrl ? [epgUrl] : [],
        source: 'cache',
        sourceKey: '',
      };
    }
    if (parsed && Array.isArray(parsed.channels)) {
      const epgUrl = parsed.epgUrl || safeGet(EPG_URL_KEY) || '';
      return {
        channels: parsed.channels,
        updatedAt: parsed.updatedAt || 0,
        epgUrl,
        epgUrls: Array.isArray(parsed.epgUrls) && parsed.epgUrls.length
          ? parsed.epgUrls
          : epgUrl
            ? [epgUrl]
            : [],
        source: parsed.source || 'cache',
        sourceKey: parsed.sourceKey || (parsed.source === 'demo' ? 'demo' : ''),
        streamBase: typeof parsed.streamBase === 'string' ? parsed.streamBase : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** True only when cached channels belong to the currently configured playlist source. */
export function isPlaylistCacheCurrent(cached) {
  if (!cached || !Array.isArray(cached.channels) || cached.channels.length === 0) return false;
  const currentKey = getPlaylistSourceKey();
  const cachedKey = cached.source === 'demo' ? 'demo' : cached.sourceKey || '';
  return cachedKey === currentKey;
}

export function savePlaylist(channels, meta = {}) {
  const epgUrls = epgUrlsFromMeta(meta);
  const source = meta.source || 'unknown';
  const payload = {
    channels: Array.isArray(channels) ? channels : [],
    updatedAt: Date.now(),
    epgUrl: meta.epgUrl || epgUrls[0] || '',
    source,
    sourceKey: source === 'demo' ? 'demo' : getPlaylistSourceKey(),
  };
  if (epgUrls.length > 0) payload.epgUrls = epgUrls;
  if (typeof meta.streamBase === 'string' && meta.streamBase) {
    payload.streamBase = meta.streamBase.replace(/\/+$/, '');
  }
  // Keep cache bounded so localStorage quotas are never exceeded by huge playlists.
  let serialized = JSON.stringify(payload);
  if (serialized.length > 4_200_000) {
    payload.channels = payload.channels.slice(0, Math.floor(payload.channels.length / 2));
    serialized = JSON.stringify(payload);
  }
  const ok = safeSet(STORAGE_KEYS.PLAYLIST, serialized);
  if (payload.epgUrl) safeSet(EPG_URL_KEY, payload.epgUrl);
  emit('ryans:playlist', { ...payload, cached: ok });
  return payload;
}

export function clearPlaylistCache() {
  safeRemove(STORAGE_KEYS.PLAYLIST);
  safeRemove(STORAGE_KEYS.EPG);
  safeRemove(EPG_URL_KEY);
  emit('ryans:playlist-cleared', {});
}

/* --------------------------------------------------------------------------
   Favorites
   -------------------------------------------------------------------------- */

export function getFavorites() {
  const raw = safeGet(STORAGE_KEYS.FAVORITES);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.map((id) => String(id)).filter(Boolean))];
  } catch {
    return [];
  }
}

export function isFavorite(id) {
  if (!id) return false;
  const target = String(id);
  return getFavorites().includes(target);
}

export function toggleFavorite(id) {
  if (!id) return false;
  const target = String(id);
  const list = getFavorites();
  const exists = list.includes(target);
  const next = exists ? list.filter((item) => item !== target) : [...list, target];
  safeSet(STORAGE_KEYS.FAVORITES, JSON.stringify(next));
  emit('ryans:favorites', { id: target, isFavorite: !exists, favorites: next });
  return !exists;
}

export function removeFavorite(id) {
  if (!id) return false;
  const target = String(id);
  const list = getFavorites();
  if (!list.includes(target)) return false;
  const next = list.filter((item) => item !== target);
  safeSet(STORAGE_KEYS.FAVORITES, JSON.stringify(next));
  emit('ryans:favorites', { id: target, isFavorite: false, favorites: next });
  return true;
}

export function clearFavorites() {
  safeSet(STORAGE_KEYS.FAVORITES, '[]');
  emit('ryans:favorites', { id: null, isFavorite: false, favorites: [] });
}

/* --------------------------------------------------------------------------
   Last Played Channel & Explicit Handoff
   -------------------------------------------------------------------------- */

export function getLastChannel() {
  const raw = safeGet(STORAGE_KEYS.LAST_CHANNEL);
  if (!raw) return null;
  // Tolerate JSON-encoded strings as well as raw strings.
  if (raw.startsWith('"') && raw.endsWith('"')) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

export function setLastChannel(id) {
  if (!id) return;
  safeSet(STORAGE_KEYS.LAST_CHANNEL, String(id));
  emit('ryans:last-channel', { id: String(id) });
}

/**
 * Explicit channel selection from another screen (e.g., Favorites or What's On).
 * Overrides a single Home visit even when "Resume Last Played Channel" is off.
 */
export function requestChannelOnHome(id) {
  if (!id) return;
  const value = String(id);
  setLastChannel(value);
  try {
    sessionStorage.setItem(PENDING_CHANNEL_KEY, value);
  } catch {
    // ignore sessionStorage restrictions
  }
}

export function consumePendingChannel() {
  try {
    const id = sessionStorage.getItem(PENDING_CHANNEL_KEY);
    if (id) sessionStorage.removeItem(PENDING_CHANNEL_KEY);
    return id || null;
  } catch {
    return null;
  }
}

/* Cross-tab synchronization helper */
export function onStoreSync(callback) {
  window.addEventListener('storage', (event) => {
    if (
      event.key === STORAGE_KEYS.FAVORITES ||
      event.key === STORAGE_KEYS.SETTINGS ||
      event.key === STORAGE_KEYS.LAST_CHANNEL ||
      event.key === null
    ) {
      callback(event);
    }
  });
}


/* --------------------------------------------------------------------------
   Hidden / Unresponsive Channels (local only)
   -------------------------------------------------------------------------- */

const SCAN_REQUEST_KEY = 'ryansnetcafe_scan_bad_channels';

function normalizeUrlKey(url) {
  return String(url || '').trim();
}

export function getHiddenChannelUrls() {
  const raw = safeGet(STORAGE_KEYS.HIDDEN_CHANNELS);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.map(normalizeUrlKey).filter(Boolean))];
  } catch {
    return [];
  }
}

export function setHiddenChannelUrls(urls) {
  const list = [...new Set((Array.isArray(urls) ? urls : []).map(normalizeUrlKey).filter(Boolean))];
  safeSet(STORAGE_KEYS.HIDDEN_CHANNELS, JSON.stringify(list));
  emit('ryans:hidden-channels', { urls: list });
  return list;
}

export function addHiddenChannelUrls(urls) {
  const current = new Set(getHiddenChannelUrls());
  for (const url of (Array.isArray(urls) ? urls : [])) {
    const key = normalizeUrlKey(url);
    if (key) current.add(key);
  }
  return setHiddenChannelUrls([...current]);
}

export function clearHiddenChannelUrls() {
  safeRemove(STORAGE_KEYS.HIDDEN_CHANNELS);
  emit('ryans:hidden-channels', { urls: [] });
}

export function isHiddenChannelUrl(url) {
  const key = normalizeUrlKey(url);
  if (!key) return false;
  return getHiddenChannelUrls().includes(key);
}

export function requestChannelScan() {
  safeSet(SCAN_REQUEST_KEY, '1');
}

export function consumeChannelScanRequest() {
  const raw = safeGet(SCAN_REQUEST_KEY);
  if (raw) safeRemove(SCAN_REQUEST_KEY);
  return raw === '1';
}


/* --------------------------------------------------------------------------
   Passive Channel Health (local only)
   -------------------------------------------------------------------------- */

export function getChannelHealthMap() {
  const raw = safeGet('ryansnetcafe_channel_health');
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getChannelHealth(url) {
  const key = String(url || '').trim();
  if (!key) return { status: 'unknown', at: 0 };
  const map = getChannelHealthMap();
  const entry = map[key];
  if (!entry || typeof entry !== 'object') return { status: 'unknown', at: 0 };
  const status = entry.status === 'working' || entry.status === 'unresponsive' ? entry.status : 'unknown';
  return { status, at: Number(entry.at) || 0 };
}

export function setChannelHealth(url, status) {
  const key = String(url || '').trim();
  if (!key) return;
  const nextStatus = status === 'working' || status === 'unresponsive' ? status : 'unknown';
  const map = getChannelHealthMap();
  map[key] = { status: nextStatus, at: Date.now() };
  // keep map bounded
  const keys = Object.keys(map);
  if (keys.length > 500) {
    keys.sort((a,b) => (Number(map[a]?.at)||0) - (Number(map[b]?.at)||0));
    for (const k of keys.slice(0, keys.length - 500)) delete map[k];
  }
  safeSet('ryansnetcafe_channel_health', JSON.stringify(map));
  emit('ryans:channel-health', { url: key, status: nextStatus });
}
