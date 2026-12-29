/* ==========================================================================
   EPG Engine — XMLTV fetching/parsing, localStorage cache, & schedule helpers
   Produces current + next 4 shows (5 slots total) for What's On and Home subtitles.
   ========================================================================== */

import { STORAGE_KEYS } from './store.js';
import { DEFAULT_PROGRAM_LABEL, decodeTextBuffer, slugify } from './m3u-parser.js';
import { getPlaylistSourceKey } from './m3u-source.js';
import { buildDemoEpgMap, isDemoChannelSet } from './demo-data.js';

const EPG_TTL_MS = 30 * 60 * 1000; // 30 minutes

function normalizeKey(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function loadCachedEpg() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.EPG);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.byChannel && typeof parsed.byChannel === 'object') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveCachedEpg(epgData) {
  const payload = { ...epgData, sourceKey: getPlaylistSourceKey() };
  try {
    localStorage.setItem(STORAGE_KEYS.EPG, JSON.stringify(payload));
  } catch {
    // Storage full — prune to a narrower window and try once more.
    try {
      const now = Date.now();
      const minStart = now - 12 * 3600_000;
      const maxEnd = now + 24 * 3600_000;
      const trimmed = {};
      for (const [id, list] of Object.entries(epgData.byChannel || {})) {
        trimmed[id] = list.filter(([s, e]) => e >= minStart && s <= maxEnd).slice(0, 80);
      }
      localStorage.setItem(
        STORAGE_KEYS.EPG,
        JSON.stringify({ updatedAt: epgData.updatedAt, sourceKey: payload.sourceKey, byChannel: trimmed })
      );
    } catch {
      // Keep in memory only.
    }
  }
}

/** Parse XMLTV timestamps like "20261228080000 +0000" -> epoch milliseconds. */
export function parseXmltvDate(value) {
  const match = String(value || '')
    .trim()
    .match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(?:(\d{2}))?\s*(?:([+-])(\d{2})(\d{2}))?/);
  if (!match) return NaN;

  const [, y, mo, d, h, mi, secRaw, sign, ohRaw, omRaw] = match;
  const year = Number(y);
  const month = Number(mo) - 1;
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = secRaw ? Number(secRaw) : 0;

  if (sign) {
    const offsetMinutes = (Number(ohRaw) * 60 + Number(omRaw)) * (sign === '-' ? -1 : 1);
    return Date.UTC(year, month, day, hour, minute, second) - offsetMinutes * 60_000;
  }
  return new Date(year, month, day, hour, minute, second).getTime();
}

function stripRegionSuffix(value) {
  return String(value || '').replace(/\.[a-z]{2}$/i, '');
}

function stripTvgPrefix(value) {
  return String(value || '').replace(/^(cg|dr|bpk)_/i, '');
}

function stripQualityTokens(value) {
  return String(value || '')
    .replace(/[_\-.\s]+(hd|fhd|uhd|4k|8k|sd|hevc)\b/gi, '')
    .replace(/\b(hd|fhd|uhd|4k|8k|sd|hevc)\b/gi, '')
    .replace(/[_\-]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function parseXmltv(xmlText, channels) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Invalid XMLTV document');
  }

  const byTvgId = new Map();
  const byNormId = new Map();
  const byName = new Map();
  const byQualName = new Map();
  const index = (map, key, id) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    if (!map.get(key).includes(id)) map.get(key).push(id);
  };

  for (const ch of channels || []) {
    if (ch.tvgId) {
      index(byTvgId, ch.tvgId, ch.id);
      index(byTvgId, ch.tvgId.toLowerCase(), ch.id);
    }
    const strippedTvg = stripRegionSuffix(ch.tvgId);
    index(byNormId, normalizeKey(ch.id), ch.id);
    index(byNormId, normalizeKey(ch.tvgId), ch.id);
    index(byNormId, normalizeKey(strippedTvg), ch.id);
    index(byNormId, normalizeKey(stripTvgPrefix(strippedTvg)), ch.id);
    index(byName, normalizeKey(ch.name), ch.id);
    index(byQualName, normalizeKey(stripQualityTokens(ch.name)), ch.id);
  }

  function collect(map, keys) {
    const out = [];
    for (const key of keys) {
      for (const id of map.get(key) || []) {
        if (!out.includes(id)) out.push(id);
      }
    }
    return out;
  }

  function resolveXmlChannel(xmlId, displayNames = []) {
    const idKeys = [
      xmlId,
      xmlId.toLowerCase(),
      normalizeKey(xmlId),
      normalizeKey(stripRegionSuffix(xmlId)),
      normalizeKey(stripTvgPrefix(stripRegionSuffix(xmlId))),
    ];
    const direct = collect(byTvgId, idKeys).concat(collect(byNormId, idKeys));
    if (direct.length > 0) return [...new Set(direct)];

    const nameKeys = [];
    for (const dn of displayNames) {
      const text = String(dn || '').trim();
      if (!text) continue;
      nameKeys.push(normalizeKey(text), normalizeKey(stripRegionSuffix(text)));
      nameKeys.push(normalizeKey(stripQualityTokens(text)), normalizeKey(stripQualityTokens(stripRegionSuffix(text))));
    }
    const byExactName = collect(byName, nameKeys);
    if (byExactName.length > 0) return byExactName;
    return collect(byQualName, nameKeys);
  }

  // Map XMLTV <channel id="..."> to our channel IDs via id or display-name.
  // Keep the first mapping per XMLTV ID so duplicate feeds do not overwrite it.
  const xmlChannelAliases = new Map();
  doc.querySelectorAll('channel').forEach((el) => {
    const xmlId = el.getAttribute('id') || '';
    if (!xmlId || xmlChannelAliases.has(xmlId)) return;
    const names = [...el.querySelectorAll('display-name')].map((dn) => dn.textContent);
    const targets = resolveXmlChannel(xmlId, names);
    if (targets.length > 0) xmlChannelAliases.set(xmlId, targets);
  });

  const now = Date.now();
  const minTime = now - 24 * 3600_000;
  const maxTime = now + 48 * 3600_000;
  const byChannel = {};

  doc.querySelectorAll('programme').forEach((node) => {
    const xmlCh = node.getAttribute('channel') || '';
    const targets = xmlChannelAliases.get(xmlCh) || resolveXmlChannel(xmlCh);
    if (targets.length === 0) return;

    const start = parseXmltvDate(node.getAttribute('start'));
    const stop = parseXmltvDate(node.getAttribute('stop'));
    if (!Number.isFinite(start) || !Number.isFinite(stop) || stop <= start) return;
    if (stop < minTime || start > maxTime) return;

    const titleEl = node.querySelector('title');
    const title = (titleEl ? titleEl.textContent : '').trim() || 'Untitled programme';

    for (const targetId of targets) {
      if (!byChannel[targetId]) byChannel[targetId] = [];
      byChannel[targetId].push([start, stop, title]);
    }
  });

  for (const key of Object.keys(byChannel)) {
    byChannel[key].sort((a, b) => a[0] - b[0]);
    if (byChannel[key].length > 320) {
      byChannel[key] = byChannel[key].slice(0, 320);
    }
  }

  return byChannel;
}

async function fetchEpgXml(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/xml, text/xml, */*' },
    });
    if (!res.ok) throw new Error(`EPG HTTP ${res.status}`);
    const buffer = await res.arrayBuffer();
    const text = await decodeTextBuffer(buffer);
    if (!text.includes('<tv') && !text.includes('<programme')) {
      throw new Error('Response is not XMLTV');
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolve EPG for the given channel list. Uses instant deterministic schedules
 * for the demo playlist, and cached / XMLTV feeds for real M3U playlists.
 */
export async function getEpg({ channels, epgUrl = '', epgUrls = [], source = '', force = false } = {}) {
  const isDemoSource =
    source === 'demo' || (source !== 'proxy' && source !== 'm3u' && !epgUrl && !epgUrls.length && isDemoChannelSet(channels));
  if (isDemoSource) {
    const demoEpg = buildDemoEpgMap(channels);
    saveCachedEpg(demoEpg);
    return demoEpg;
  }

  const sourceKey = getPlaylistSourceKey();
  const cached = loadCachedEpg();
  const cacheMatchesSource =
    cached &&
    !cached.isDemo &&
    Object.keys(cached.byChannel || {}).length > 0 &&
    (cached.sourceKey === sourceKey || (cached.sourceKey === 'demo' && sourceKey === 'demo'));
  const isFresh = cacheMatchesSource && Date.now() - (cached.updatedAt || 0) < EPG_TTL_MS;

  if (cacheMatchesSource && !force && (isFresh || (!epgUrl && !epgUrls.length))) {
    return cached;
  }

  const candidates = [];
  // Try the same-origin proxy first: upstream EPG feeds lack CORS headers and
  // may be gzip-compressed, both of which the server proxy handles cleanly.
  if (typeof location !== 'undefined' && location.protocol !== 'file:') {
    candidates.push('/api/epg');
  }
  for (const url of [...epgUrls, epgUrl]) {
    if (url && !candidates.includes(url)) candidates.push(url);
  }

  const accepted = [];
  for (const url of candidates) {
    try {
      const xml = await fetchEpgXml(url);
      const byChannel = parseXmltv(xml, channels);
      if (Object.keys(byChannel).length > 0) {
        accepted.push(byChannel);
        // The merged proxy response already covers every upstream feed.
        if (url === '/api/epg') break;
      }
    } catch {
      // Try next candidate.
    }
  }

  if (accepted.length > 0) {
    let byChannel = accepted[0];
    for (let i = 1; i < accepted.length; i++) {
      byChannel = { ...byChannel, ...accepted[i] };
    }
    const result = { updatedAt: Date.now(), byChannel };
    saveCachedEpg(result);
    return result;
  }

  if (cacheMatchesSource) return cached;
  return { updatedAt: 0, byChannel: {} };
}

/* --------------------------------------------------------------------------
   Schedule & Formatting Helpers
   -------------------------------------------------------------------------- */

export function formatClockTime(value = new Date()) {
  const d = value instanceof Date ? value : new Date(value);
  return d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatDateDMY(value = new Date()) {
  const d = value instanceof Date ? value : new Date(value);
  const day = String(d.getDate()).padStart(2, '0');
  const month = d.toLocaleString('en-US', { month: 'long' });
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

export function formatTimeRange(start, end) {
  const opts = { hour: 'numeric', minute: '2-digit', hour12: true };
  const a = new Date(start).toLocaleTimeString('en-US', opts);
  const b = new Date(end).toLocaleTimeString('en-US', opts);
  return `${a} – ${b}`;
}

/**
 * Build 5-slot schedule (current show + next 4 upcoming) for a channel.
 * If no current programme is available, `shows` is empty so the UI renders the
 * "No program guide available" fallback spanning the show area.
 */
export function getChannelSchedule(channel, epgData, now = Date.now()) {
  const raw = epgData && epgData.byChannel ? epgData.byChannel[channel.id] : null;
  const list = Array.isArray(raw)
    ? raw.filter((item) => Array.isArray(item) && item[0] < item[1]).slice().sort((a, b) => a[0] - b[0])
    : [];

  if (list.length === 0) {
    return { shows: [], hasGuide: false };
  }

  let currentIdx = -1;
  for (let i = 0; i < list.length; i++) {
    if (list[i][0] <= now && list[i][1] > now) currentIdx = i;
  }

  if (currentIdx === -1) {
    return { shows: [], hasGuide: false };
  }

  const currentRaw = list[currentIdx];
  const shows = [
    {
      title: currentRaw[2] || 'Untitled programme',
      start: currentRaw[0],
      end: currentRaw[1],
      isCurrent: true,
      tba: false,
      progress: Math.min(100, Math.max(0, ((now - currentRaw[0]) / (currentRaw[1] - currentRaw[0])) * 100)),
    },
  ];

  for (let i = currentIdx + 1; i < list.length && shows.length < 5; i++) {
    const item = list[i];
    if (item[1] <= currentRaw[1] || item[0] < currentRaw[0] + 60_000) continue;
    shows.push({
      title: item[2] || 'Untitled programme',
      start: item[0],
      end: item[1],
      isCurrent: false,
      tba: false,
      progress: 0,
    });
  }

  // Pad partial feeds up to 5 slots so layout stays current + next 4.
  let lastEnd = shows[shows.length - 1].end;
  while (shows.length < 5) {
    shows.push({
      title: 'To be announced',
      start: lastEnd,
      end: lastEnd + 30 * 60_000,
      isCurrent: false,
      tba: true,
      progress: 0,
    });
    lastEnd += 30 * 60_000;
  }

  return { shows, hasGuide: true };
}

export function getCurrentProgramTitle(channel, epgData, now = Date.now()) {
  const { shows } = getChannelSchedule(channel, epgData, now);
  if (shows.length > 0 && shows[0].title) {
    return shows[0].title;
  }
  return channel.currentProgram || DEFAULT_PROGRAM_LABEL;
}
