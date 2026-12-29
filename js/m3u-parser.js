/* ==========================================================================
   M3U Playlist Parser & Playlist Loader
   - Line-by-line #EXTINF / #KODIPROP ClearKey / #EXTVLCOPT parsing
   - Sequential gap-free folder mapping ("Stream 1", "Stream 2", ...) so raw
     provider group names are never stored or exposed
   - Fetch chain: Serverless Proxy -> XOR-obfuscated URL -> Demo playlist
   ========================================================================== */

import { getPlaylistCache, isPlaylistCacheCurrent, savePlaylist, getHiddenChannelUrls } from './store.js';
import { PROXY_ENDPOINT, EXTRA_PROXY_ENDPOINTS, decodeM3UUrl } from './m3u-source.js';
import { getDemoM3UText } from './demo-data.js';
import { parseStreamHeaders, sanitizeHeaderValue } from './stream-relay.js';

/**
 * Configurable folder name overrides.
 * - Leave empty for automatic sequential mapping: Stream 1, Stream 2, ...
 * - Or map specific raw names / numeric positions, e.g. { 1: 'Stream 1' }.
 */
export const FOLDER_NAME_MAP = {};

/** Fallback subtitle shown under a channel name when EPG is unavailable. */
export const DEFAULT_PROGRAM_LABEL = 'Live programming';

// Confirmed-bad Stream 3 channels (hosted playback test). Hidden from Home/What's On.
// Kept as a URL blocklist so new playlist entries are not hidden accidentally.
const BLOCKED_STREAM3_URLS = new Set([
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5171/default_primary.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/2406/default_ott.mpd",
  "http://linearjitp-playback.astro.com.my/dash-wv/linear/1001/default_ott.mpd",
  "http://linearjitp-playback.astro.com.my/dash-wv/linear/9983/default_ott.mpd",
  "http://linearjitp-playback.astro.com.my/dash-wv/linear/2306/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/606/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/2303/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/2305/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/506/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/2510/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/501/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/604/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/2111/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5051/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5096/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/2502/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/2709/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5052/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/500/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5110/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/2511/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/1008/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/605/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/2503/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/900/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5020/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5019/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/2110/default_ott.mpd",
  "https://a116aivottlinear-a.akamaihd.net/OTTB/pdx-nitro/live/clients/dash/enc/rwcf8uax9l/out/v1/13ccaaacbe1143e69b7732fced73f0ab/cenc.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/509/default_primary.mpd",
  "https://a196aivottlinear-a.akamaihd.net/OTTB/pdx-nitro/live/clients/dash/enc/o7aqpbb6vv/out/v1/f8f6ef738ef24c4f8176d561ffb8a157/cenc.mpd",
  "https://a77aivottepl-a.akamaihd.net/pdx-nitro/live/clients/dash/enc/zuf794yutz/out/v1/ca3534bfe4f148298b36719204d108e0/cenc.mpd",
  "https://abslive.akamaized.net/dash/live/2027618/anc-ph3/manifest.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5060/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/2705/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5075/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/403/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/9985/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/100/default_ott.mpd",
  "https://abslive.akamaized.net/dash/live/2099522/gmapt3/manifest.mpd",
  "https://abslive.akamaized.net/dash/live/2099522/glife3/manifest.mpd",
  "https://abslive.akamaized.net/dash/live/2099522/gnews3/manifest.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/1003/default_ott.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5106/default_ott.mpd",
  "https://abslive.akamaized.net/dash/live/2027618/jeepneytv/manifest.mpd",
  "https://cache07.zapitv.com/live/eds_c2/nat_geo_wild_hd/dash_live_ez/nat_geo_wild_hd.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5211/default_primary.mpd",
  "https://cdn-ue1-prod.tsv2.amagi.tv/linear/amg01006-abs-cbn-kapcha-dash-abscbnono/manifest.mpd",
  "https://cco-streamer1.cdn.3bbtv.com:8443/3bb/live/302/302.mpd",
  "https://cco-streamer1.cdn.3bbtv.com:8443/3bb/live/205/205.mpd",
  "https://d1g8wgjurz8via.cloudfront.net/bpk-tv/Discoveryscience2/default/index.mpd",
  "https://d1g8wgjurz8via.cloudfront.net/bpk-tv/Discoveryturbo2/default/index.mpd",
  "https://d1g8wgjurz8via.cloudfront.net/bpk-tv/Koreandramas2/default/index.mpd",
  "https://d1g8wgjurz8via.cloudfront.net/bpk-tv/Tlc2/default/index.mpd",
  "https://d1g8wgjurz8via.cloudfront.net/bpk-tv/Animalplanethd2/default/index.mpd",
  "https://livebytsctbu.vtvprime.vn/mean/BOXHIT/manifest.mpd",
  "https://livebytsctbu.vtvprime.vn/mean/BM1/manifest.mpd",
  "https://livebytsctbu.vtvprime.vn/mean/HC/manifest.mpd",
  "https://abslive.akamaized.net/dash/live/2027618/euronews/manifest.mpd",
  "https://cri-streamer3.cdn.3bbtv.com:8443/3bb/live/403/403.mpd",
  "https://d1g8wgjurz8via.cloudfront.net/bpk-tv/Shortstv2/default/manifest.mpd",
  "https://d1g8wgjurz8via.cloudfront.net/bpk-tv/Zeecinemahd/default/manifest.mpd",
  "https://livebytsctbu.vtvprime.vn/mean/WO/manifest.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5145/default_primary.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5186/default_primary.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5054/default_primary.mpd",
  "https://abslive.akamaized.net/dash/live/2027618/c1ph/manifest.mpd",
  "https://tvcdn.tv.telia.lt/live/eds/JimJam/DASH_5_CPIX_NPVR/JimJam.mpd",
  "http://linearjitp-playback.astro.com.my/dash-wv/linear/5119/default_primary.mpd",
  "https://livebytsctbu.vtvprime.vn/mean/MUSICBOX/manifest.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/5600/default_primary.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/2407/default_primary.mpd",
  "https://linearjitp-playback.astro.com.my/dash-wv/linear/1006/default_primary.mpd",
]);

function isBlockedStream3Channel(provider, url) {
  return String(provider || '').trim() === 'Stream 3' && BLOCKED_STREAM3_URLS.has(String(url || '').trim());
}

function filterBlockedChannels(channels) {
  if (!Array.isArray(channels)) return [];
  const hidden = new Set(getHiddenChannelUrls());
  return channels.filter((ch) => {
    if (!ch) return false;
    if (isBlockedStream3Channel(ch.provider, ch.url)) return false;
    const url = String(ch.url || '').trim();
    if (url && hidden.has(url)) return false;
    return true;
  });
}

export function slugify(input) {
  return String(input || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function createFolderMapperState() {
  return { seen: new Map(), count: 0 };
}

/**
 * Map a raw M3U group-title to a friendly sequential folder name.
 * Adding or removing folders in the M3U never leaves numbering gaps.
 */
export function mapM3UFolder(rawGroupTitle, state) {
  const mapperState = state || createFolderMapperState();
  const key = String(rawGroupTitle || '').trim() || 'General';

  if (mapperState.seen.has(key)) {
    return mapperState.seen.get(key);
  }

  mapperState.count += 1;
  const index = mapperState.count;
  let label =
    FOLDER_NAME_MAP[key] ||
    FOLDER_NAME_MAP[String(index)] ||
    FOLDER_NAME_MAP[index] ||
    `Stream ${index}`;

  label = String(label);
  mapperState.seen.set(key, label);
  return label;
}

export function createFolderMapper() {
  const state = createFolderMapperState();
  return (rawGroupTitle) => mapM3UFolder(rawGroupTitle, state);
}

/* --------------------------------------------------------------------------
   Attribute & ClearKey Helpers
   -------------------------------------------------------------------------- */

function parseExtinfAttributes(line) {
  const attrs = {};
  const attrRegex = /([a-zA-Z0-9_-]+)\s*=\s*"([^"]*)"/g;
  let match;
  while ((match = attrRegex.exec(line)) !== null) {
    attrs[match[1].toLowerCase()] = match[2].trim();
  }

  // M3U display name follows the FIRST comma outside double quotes (name itself may contain commas).
  let inQuotes = false;
  let commaIndex = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ',' && !inQuotes) {
      commaIndex = i;
      break;
    }
  }

  const name = commaIndex >= 0 ? line.slice(commaIndex + 1).trim() : '';
  return { attrs, name };
}

function base64ToHex(b64) {
  const normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  let hex = '';
  for (let i = 0; i < binary.length; i++) {
    hex += binary.charCodeAt(i).toString(16).padStart(2, '0');
  }
  return hex;
}

function toHexString(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const cleanedHex = raw.replace(/^0x/i, '').replace(/[\s:-]/g, '').toLowerCase();
  if (/^[0-9a-f]+$/.test(cleanedHex) && cleanedHex.length % 2 === 0) {
    return cleanedHex;
  }
  // Support base64 / base64url encoded 16-byte keys
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) {
    try {
      return base64ToHex(raw);
    } catch {
      return '';
    }
  }
  return '';
}

export function parseClearKey(rawValue) {
  const value = String(rawValue || '').trim();
  if (!value) return null;

  // JSON ClearKey formats: {"keys":[{kty:'oct',kid:'...',k:'...'}]} or {"kid":"key"}
  // Also accept Python-style single-quoted dicts: {'kid':'key'}
  if (value.startsWith('{')) {
    let parsed = null;
    try {
      parsed = JSON.parse(value);
    } catch {
      try {
        parsed = JSON.parse(value.replace(/'/g, '"'));
      } catch {
        const pair = value.match(
          /['"]([A-Za-z0-9+/=_-]{16,})['"]\s*:\s*['"]([A-Za-z0-9+/=_-]{16,})['"]/
        );
        if (pair) {
          const keyId = toHexString(pair[1]);
          const key = toHexString(pair[2]);
          return keyId && key ? { keyId, key } : null;
        }
        return null;
      }
    }
    if (Array.isArray(parsed.keys) && parsed.keys.length > 0) {
      const entry = parsed.keys[0];
      const keyId = toHexString(entry.kid);
      const key = toHexString(entry.k);
      return keyId && key ? { keyId, key } : null;
    }
    const entries = Object.entries(parsed);
    if (entries.length > 0) {
      const [k, v] = entries[0];
      const keyId = toHexString(k);
      const keyHex = toHexString(v);
      return keyId && keyHex ? { keyId, key: keyHex } : null;
    }
    return null;
  }

  // Standard Kodi <keyId>:<key> hex pair
  const colon = value.indexOf(':');
  if (colon > 0) {
    const keyId = toHexString(value.slice(0, colon));
    const key = toHexString(value.slice(colon + 1));
    return keyId && key ? { keyId, key } : null;
  }
  return null;
}

/** Return every EPG feed URL declared in any #EXTM3U header (comma/space separated). */
export function extractEpgUrls(content) {
  const headers = String(content || '').match(/^[ \t]*#EXTM3U[^\r\n]*/gim) || [];
  const urls = [];
  for (const line of headers) {
    const attrs = parseExtinfAttributes(line).attrs;
    const raw = attrs['url-tvg'] || attrs['x-tvg-url'] || '';
    for (const part of raw.split(/[\s,]+/)) {
      const u = part.trim();
      if (/^https?:\/\//i.test(u) && !urls.includes(u)) urls.push(u);
    }
  }
  return urls;
}

/** First EPG feed URL declared in the M3U header, or ''. */
export function extractEpgUrl(content) {
  return extractEpgUrls(content)[0] || '';
}

/* --------------------------------------------------------------------------
   Core M3U Parser
   -------------------------------------------------------------------------- */

export function parseM3U(content) {
  const text = String(content || '').replace(/^\uFEFF/, '');
  const lines = text.split(/\r\n|\n|\r/);
  const epgUrls = extractEpgUrls(text);
  const epgUrl = epgUrls[0] || '';

  const folderState = createFolderMapperState();
  const usedIds = new Set();
  const channels = [];
  let pending = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      const { attrs, name } = parseExtinfAttributes(line.slice(8));
      pending = {
        attrs,
        name,
        group: attrs['group-title'] || '',
        clearKey: null,
        licenseType: '',
        userAgent: '',
        referrer: '',
        streamUa: '',
        streamRef: '',
      };
      continue;
    }

    if (!pending) continue;

    if (line.startsWith('#EXTGRP:')) {
      pending.group = line.slice(8).trim() || pending.group;
      continue;
    }

    if (line.startsWith('#EXTVLCOPT:')) {
      const opt = line.slice(11);
      const eq = opt.indexOf('=');
      if (eq > 0) {
        const key = opt.slice(0, eq).trim().toLowerCase();
        const val = opt.slice(eq + 1).trim();
        if (key === 'http-user-agent') pending.userAgent = val;
        if (key === 'http-referrer' || key === 'http-referer') pending.referrer = val;
      }
      continue;
    }

    if (line.startsWith('#KODIPROP:')) {
      const prop = line.slice(10);
      const eq = prop.indexOf('=');
      if (eq > 0) {
        const key = prop.slice(0, eq).trim().toLowerCase();
        const val = prop.slice(eq + 1).trim();
        if (key === 'inputstream.adaptive.license_type') {
          pending.licenseType = val.toLowerCase();
        } else if (key === 'inputstream.adaptive.license_key') {
          const ck = parseClearKey(val);
          if (ck) pending.clearKey = ck;
        } else if (
          key === 'inputstream.adaptive.stream_headers' ||
          key === 'inputstream.adaptive.manifest_headers' ||
          key === 'inputstream.adaptive.http_headers'
        ) {
          const h = parseStreamHeaders(val);
          const ua = h['user-agent'] || '';
          const ref = h['referer'] || h['referrer'] || '';
          if (key === 'inputstream.adaptive.stream_headers') {
            if (ua) pending.streamUa = ua;
            if (ref) pending.streamRef = ref;
          } else {
            if (ua && !pending.streamUa) pending.streamUa = ua;
            if (ref && !pending.streamRef) pending.streamRef = ref;
          }
        }
      }
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    // Stream URL line (.mpd, .m3u8, or direct audio/other HTTP stream)
    const pipeIdx = line.indexOf('|');
    let url = pipeIdx >= 0 ? line.slice(0, pipeIdx).trim() : line;
    let urlUserAgent = '';
    let urlReferrer = '';

    if (pipeIdx >= 0) {
      try {
        const params = new URLSearchParams(line.slice(pipeIdx + 1));
        urlUserAgent =
          params.get('User-Agent') || params.get('user-agent') || params.get('http-user-agent') || '';
        urlReferrer =
          params.get('Referer') ||
          params.get('Referrer') ||
          params.get('referer') ||
          params.get('http-referrer') ||
          '';
      } catch {
        // ignore malformed pipe options
      }
    }

    if (!/^https?:\/\//i.test(url)) {
      pending = null;
      continue;
    }

    // Sequential folder mapping — raw group title is NEVER stored on the channel.
    const provider = mapM3UFolder(pending.group || 'General', folderState);

    const tvgId = pending.attrs['tvg-id'] || '';
    const name = (pending.name || pending.attrs['tvg-name'] || 'Channel').trim();
    const baseId = slugify(tvgId || name) || `channel-${channels.length + 1}`;
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix++}`;
    }
    usedIds.add(id);

    const channel = {
      id,
      name,
      logo: pending.attrs['tvg-logo'] || '',
      provider,
      currentProgram: DEFAULT_PROGRAM_LABEL,
      url,
      clearKey: pending.clearKey || null,
      tvgId,
    };

    const ua = sanitizeHeaderValue(pending.streamUa || pending.userAgent || urlUserAgent);
    const ref = sanitizeHeaderValue(pending.streamRef || pending.referrer || urlReferrer);
    if (ua) channel.userAgent = ua;
    if (ref) channel.referrer = ref;

    if (!isBlockedStream3Channel(channel.provider, channel.url)) {
      channels.push(channel);
    }
    pending = null;
  }

  Object.defineProperty(channels, 'epgUrl', {
    value: epgUrl,
    enumerable: false,
    configurable: true,
  });
  Object.defineProperty(channels, 'epgUrls', {
    value: epgUrls,
    enumerable: false,
    configurable: true,
  });

  return channels;
}

/* --------------------------------------------------------------------------
   Sanitize Proxy Responses (allowlist fields; never carry raw group names)
   -------------------------------------------------------------------------- */

export function sanitizeProxyChannels(rawChannels) {
  if (!Array.isArray(rawChannels)) return [];
  const folderState = createFolderMapperState();
  const usedIds = new Set();
  const out = [];

  for (const item of rawChannels) {
    if (!item || typeof item !== 'object') continue;
    const url = String(item.url || '').trim();
    if (!/^https?:\/\//i.test(url)) continue;
    const name = String(item.name || 'Channel').trim() || 'Channel';

    // Always map through folder state so duplicate labels merge and non-sequential
    // labels (e.g. Stream 2, Stream 4) renumber sequentially without gaps.
    const incomingProvider = String(item.provider || '').trim();
    const provider = mapM3UFolder(incomingProvider || 'General', folderState);

    const baseId = slugify(item.id || item.tvgId || name) || `channel-${out.length + 1}`;
    let id = baseId;
    let n = 2;
    while (usedIds.has(id)) id = `${baseId}-${n++}`;
    usedIds.add(id);

    let clearKey = null;
    if (item.clearKey && item.clearKey.keyId && item.clearKey.key) {
      const keyId = toHexString(item.clearKey.keyId);
      const key = toHexString(item.clearKey.key);
      if (keyId && key) clearKey = { keyId, key };
    }

    const ch = {
      id,
      name,
      logo: String(item.logo || ''),
      provider,
      currentProgram: String(item.currentProgram || DEFAULT_PROGRAM_LABEL),
      url,
      clearKey,
      tvgId: String(item.tvgId || ''),
    };
    const cleanUa = sanitizeHeaderValue(item.userAgent);
    const cleanRef = sanitizeHeaderValue(item.referrer);
    if (cleanUa) ch.userAgent = cleanUa;
    if (cleanRef) ch.referrer = cleanRef;
    if (isBlockedStream3Channel(ch.provider, ch.url)) continue;
    out.push(ch);
  }
  return out;
}

/* --------------------------------------------------------------------------
   Network Helpers & Playlist Fetch Chain
   -------------------------------------------------------------------------- */

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Decode an ArrayBuffer that may be gzip-compressed (magic bytes 1f 8b). */
export async function decodeTextBuffer(buffer) {
  const bytes = new Uint8Array(buffer);
  if (
    bytes.length > 2 &&
    bytes[0] === 0x1f &&
    bytes[1] === 0x8b &&
    typeof DecompressionStream !== 'undefined'
  ) {
    const ds = new DecompressionStream('gzip');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return await new Response(stream).text();
  }
  return new TextDecoder('utf-8').decode(bytes);
}

async function tryProxyEndpoint(endpoint) {
  const response = await fetchWithTimeout(
    endpoint,
    { headers: { Accept: 'application/json' }, cache: 'no-store' },
    7000
  );
  if (!response.ok) return null;

  const rawText = await response.text();
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;

  const data = JSON.parse(trimmed);
  const rawList = Array.isArray(data) ? data : data.channels;
  const channels = sanitizeProxyChannels(rawList);
  if (channels.length === 0) return null;

  const rawEpgUrls = Array.isArray(data.epgUrls)
    ? data.epgUrls
    : typeof data.epgUrl === 'string' && data.epgUrl
      ? [data.epgUrl]
      : [];
  // Resolve relative proxy EPG URLs (e.g. "/api/epg" or "/epg") against page origin.
  const epgUrls = rawEpgUrls
    .map((u) => {
      const str = String(u || '').trim();
      if (str.startsWith('/') && typeof location !== 'undefined') {
        return new URL(str, location.origin).href;
      }
      return str;
    })
    .filter((u) => /^https?:\/\//i.test(u));

  const rawStreamBase = typeof data.streamBase === 'string' ? data.streamBase.trim() : '';
  let streamBase = '';
  if (rawStreamBase) {
    try {
      const baseOrigin =
        typeof location !== 'undefined' ? new URL(endpoint, location.origin).origin : '';
      const resolved = new URL(rawStreamBase, baseOrigin || undefined);
      const pageProtocol = typeof location !== 'undefined' ? location.protocol : 'https:';
      const mixedHttp =
        resolved.protocol === 'http:' &&
        (pageProtocol === 'https:' || resolved.origin !== baseOrigin);
      if (!mixedHttp && (resolved.protocol === 'https:' || resolved.protocol === 'http:')) {
        streamBase = resolved.href.replace(/\/+$/, '');
      }
    } catch {
      streamBase = '';
    }
  }

  return {
    channels,
    epgUrl: epgUrls[0] || '',
    epgUrls,
    streamBase,
    source: 'proxy',
    updatedAt: data.updatedAt || Date.now(),
  };
}

/**
 * Fetch and normalize playlist following priority:
 *   1. Server-side proxy endpoint(s)
 *   2. XOR-obfuscated M3U URL decoded at runtime
 *   3. Built-in demo playlist (so UI always works out of the box)
 */
export async function loadPlaylist({ forceReload = false, useCache = true } = {}) {
  if (useCache && !forceReload) {
    const cached = getPlaylistCache();
    if (isPlaylistCacheCurrent(cached)) {
      return { ...cached, channels: filterBlockedChannels(cached.channels), fromCache: true };
    }
  }

  const candidates = [];
  if (Array.isArray(EXTRA_PROXY_ENDPOINTS)) {
    for (const ep of EXTRA_PROXY_ENDPOINTS) {
      if (ep && typeof ep === 'string') candidates.push(ep);
    }
  }
  if (
    PROXY_ENDPOINT &&
    typeof location !== 'undefined' &&
    location.protocol !== 'file:'
  ) {
    candidates.push(PROXY_ENDPOINT);
  }

  const seenEndpoints = new Set();
  for (const endpoint of candidates) {
    if (seenEndpoints.has(endpoint)) continue;
    seenEndpoints.add(endpoint);
    try {
      const result = await tryProxyEndpoint(endpoint);
      if (result && result.channels.length > 0) {
        savePlaylist(result.channels, {
          epgUrl: result.epgUrl,
          epgUrls: result.epgUrls,
          streamBase: result.streamBase,
          source: result.source,
        });
        return { ...result, fromCache: false };
      }
    } catch {
      // Proxy unavailable (static hosting / offline / timeout) — try next source.
    }
  }

  const obfuscatedUrl = decodeM3UUrl();
  if (obfuscatedUrl && /^https?:\/\//i.test(obfuscatedUrl)) {
    try {
      const response = await fetchWithTimeout(
        obfuscatedUrl,
        { headers: { Accept: '*/*' }, cache: 'no-store' },
        12000
      );
      if (response.ok) {
        const buffer = await response.arrayBuffer();
        const text = await decodeTextBuffer(buffer);
        const channels = parseM3U(text);
        if (channels.length > 0) {
          const epgUrls = channels.epgUrls || extractEpgUrls(text);
          const epgUrl = epgUrls[0] || '';
          savePlaylist(channels, { epgUrl, epgUrls, source: 'm3u' });
          return {
            channels,
            epgUrl,
            epgUrls,
            source: 'm3u',
            updatedAt: Date.now(),
            fromCache: false,
          };
        }
      }
    } catch {
      // CORS or network failure — fall back to demo channels.
    }
  }

  // If a refresh failed but we already have a non-demo cached playlist, keep it.
  const existingCache = getPlaylistCache();
  if (
    existingCache &&
    Array.isArray(existingCache.channels) &&
    existingCache.channels.length > 0 &&
    existingCache.source !== 'demo'
  ) {
    return { ...existingCache, channels: filterBlockedChannels(existingCache.channels), fromCache: true };
  }

  const demoChannels = parseM3U(getDemoM3UText());
  savePlaylist(demoChannels, { epgUrl: '', source: 'demo' });
  return {
    channels: demoChannels,
    epgUrl: '',
    source: 'demo',
    updatedAt: Date.now(),
    fromCache: false,
  };
}

/**
 * Derive the ordered folder pill labels ("All", "Stream 1", ...) present in playlist.
 */
export function getFolderTabs(channels) {
  const providers = new Set();
  for (const ch of channels || []) {
    if (ch && ch.provider) providers.add(String(ch.provider));
  }
  const sorted = [...providers].sort((a, b) => {
    const na = parseInt(String(a).match(/\d+/)?.[0] || '0', 10);
    const nb = parseInt(String(b).match(/\d+/)?.[0] || '0', 10);
    if (na !== nb) return na - nb;
    return String(a).localeCompare(String(b));
  });
  return ['All', ...sorted];
}
