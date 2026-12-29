/* ==========================================================================
   Shared Serverless Proxy Core (Vercel / Node)
   - Defaults to the XOR-configured M3U URL; M3U_URL / EPG_URL env override it
   - Playlist & EPG endpoints accept NO ?url= parameters
   - Stream relay (/api/stream/<proto>/<host>/<path>) enforces SSRF host/IP/DNS
     checks on the target AND every redirect hop, streams bodies without full
     buffering, forwards Range/User-Agent/Referer, and rewrites MPD/HLS URLs
   - Hides raw provider group names by emitting sequential "Stream N" folders
   - Handles gzip-compressed M3U / XMLTV responses and multi-feed url-tvg lists
   ========================================================================== */

import dns from 'node:dns/promises';
import net from 'node:net';
import { parseM3U, extractEpgUrls, decodeTextBuffer } from '../js/m3u-parser.js';
import { decodeM3UUrl } from '../js/m3u-source.js';
import {
  DEFAULT_RELAY_BASE,
  extractRelayParams,
  isBlockedHostnameOrIp,
  isBlockedIpAddress,
  rewriteDashManifest,
  rewriteHlsManifest,
  sanitizeHeaderValue,
} from '../js/stream-relay.js';

const ALLOWED_ORIGINS_DEFAULT = '*';
const M3U_TTL_MS = 5 * 60_000;
const EPG_TTL_MS = 15 * 60_000;
const DEFAULT_UPSTREAM_UA = 'VLC/3.0.20 LibVLC/3.0.20';
const CONNECT_TIMEOUT_MS = 14_000;
const MAX_REDIRECTS = 6;
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;
const DNS_CACHE_TTL_MS = 60_000;

let m3uCache = null;
const epgCache = new Map();
const dnsVerdictCache = new Map();

function corsHeaders(env = {}) {
  const origin = env.ALLOWED_ORIGIN || process.env.ALLOWED_ORIGIN || ALLOWED_ORIGINS_DEFAULT;
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Accept, Range, If-Range, If-None-Match, X-Relay-UA, X-Relay-Ref',
    'Access-Control-Expose-Headers':
      'Content-Length, Content-Range, Accept-Ranges, Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}

async function fetchTextMaybeGzip(url, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: '*/*' },
      redirect: 'follow',
    });
    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }
    const buffer = await res.arrayBuffer();
    return await decodeTextBuffer(buffer);
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch + short-TTL cache + in-flight dedupe for the upstream M3U text. */
function getCachedM3uText(url) {
  if (m3uCache && m3uCache.url === url && m3uCache.text && Date.now() < m3uCache.expires) {
    return Promise.resolve(m3uCache.text);
  }
  if (m3uCache && m3uCache.url === url && m3uCache.promise) {
    return m3uCache.promise;
  }

  const promise = fetchTextMaybeGzip(url, 15000)
    .then((text) => {
      m3uCache = { url, text, expires: Date.now() + M3U_TTL_MS, promise: null };
      return text;
    })
    .catch((err) => {
      if (m3uCache && m3uCache.url === url) m3uCache = null;
      throw err;
    });

  m3uCache = { url, text: '', expires: 0, promise };
  return promise;
}

function parseEpgSources(raw) {
  return [
    ...new Set(
      String(raw || '')
        .split(/[\s,]+/)
        .map((u) => u.trim())
        .filter((u) => /^https?:\/\//i.test(u))
    ),
  ];
}

/** Merge the <channel> / <programme> bodies of multiple XMLTV documents into one <tv>. */
export function mergeXmltvFeeds(xmlTexts) {
  const parts = [];
  for (const xml of xmlTexts) {
    const match = String(xml || '').match(/<tv\b[^>]*>([\s\S]*)<\/tv>/i);
    const inner = match ? match[1].trim() : String(xml || '').trim();
    if (inner.includes('<programme') || inner.includes('<channel')) parts.push(inner);
  }
  if (parts.length === 0) return '';
  const merged = `<?xml version="1.0" encoding="UTF-8"?>\n<tv>\n${parts.join('\n')}\n</tv>`;
  return merged.includes('<programme') ? merged : '';
}

function toSafeChannelObjects(channels) {
  return channels.map((ch) => {
    const item = {
      id: ch.id,
      name: ch.name,
      logo: ch.logo || '',
      provider: ch.provider,
      currentProgram: ch.currentProgram || 'Live programming',
      url: ch.url,
      clearKey: ch.clearKey || null,
      tvgId: ch.tvgId || '',
    };
    if (ch.userAgent) item.userAgent = ch.userAgent;
    if (ch.referrer) item.referrer = ch.referrer;
    return item;
  });
}

async function resolveUpstreamUrls(env = {}) {
  const m3uUrl = env.M3U_URL || process.env.M3U_URL || decodeM3UUrl() || '';
  const epgUrl = env.EPG_URL || process.env.EPG_URL || '';
  return { m3uUrl, epgUrl };
}

export async function getPlaylistPayload(env = {}, { epgProxyPath = '/api/epg' } = {}) {
  const { m3uUrl, epgUrl: configuredEpg } = await resolveUpstreamUrls(env);
  if (!m3uUrl) {
    return {
      status: 200,
      body: {
        channels: [],
        epgUrl: '',
        configured: false,
        updatedAt: Date.now(),
      },
    };
  }

  try {
    const text = await getCachedM3uText(m3uUrl);
    const channels = parseM3U(text);
    const upstreamEpg = parseEpgSources(configuredEpg || extractEpgUrls(text).join(','));

    // Point clients at our own EPG proxy route to avoid EPG CORS failures and
    // keep upstream URLs hidden. When no EPG source exists, omit epgUrl.
    const publicEpgUrl = upstreamEpg.length > 0 ? epgProxyPath : '';

    return {
      status: 200,
      body: {
        channels: toSafeChannelObjects(channels),
        epgUrl: publicEpgUrl,
        streamBase: DEFAULT_RELAY_BASE,
        updatedAt: Date.now(),
      },
    };
  } catch {
    return {
      status: 502,
      body: {
        channels: [],
        epgUrl: '',
        error: 'Unable to retrieve upstream playlist.',
      },
    };
  }
}

export async function getEpgPayload(env = {}) {
  const { m3uUrl, epgUrl: configuredEpg } = await resolveUpstreamUrls(env);
  let sources = parseEpgSources(configuredEpg);

  if (sources.length === 0 && m3uUrl) {
    try {
      const text = await getCachedM3uText(m3uUrl);
      sources = parseEpgSources(extractEpgUrls(text).join(','));
    } catch {
      // ignore playlist error here; return 404 below
    }
  }

  if (sources.length === 0) {
    return { status: 404, body: { error: 'No EPG source configured.' } };
  }

  const cacheKey = sources.join('|');
  const hit = epgCache.get(cacheKey);
  if (hit && hit.xml && Date.now() < hit.expires) {
    return { status: 200, xml: hit.xml };
  }
  if (hit && hit.promise) {
    const xml = await hit.promise;
    return xml ? { status: 200, xml } : { status: 502, body: { error: 'Unable to retrieve programme guide.' } };
  }

  const promise = Promise.allSettled(sources.map((u) => fetchTextMaybeGzip(u, 30000))).then(
    (results) => {
      const xmlTexts = results
        .filter((r) => r.status === 'fulfilled' && (r.value.includes('<tv') || r.value.includes('<programme')))
        .map((r) => r.value);
      return mergeXmltvFeeds(xmlTexts);
    }
  );

  epgCache.set(cacheKey, { xml: '', expires: 0, promise });
  try {
    const xml = await promise;
    if (xml) {
      epgCache.set(cacheKey, { xml, expires: Date.now() + EPG_TTL_MS, promise: null });
      return { status: 200, xml };
    }
    epgCache.delete(cacheKey);
    return { status: 502, body: { error: 'Unable to retrieve programme guide.' } };
  } catch {
    epgCache.delete(cacheKey);
    return { status: 502, body: { error: 'Unable to retrieve programme guide.' } };
  }
}

export { corsHeaders };

/* --------------------------------------------------------------------------
   Stream Relay
   -------------------------------------------------------------------------- */

function getHeader(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return Array.isArray(v) ? v[0] || '' : String(v || '');
  }
  return '';
}

async function isSafeUpstreamHost(hostname) {
  if (isBlockedHostnameOrIp(hostname)) return false;
  if (net.isIP(hostname)) return !isBlockedIpAddress(hostname);

  const key = hostname.toLowerCase();
  const hit = dnsVerdictCache.get(key);
  if (hit && Date.now() < hit.expires) return hit.ok;

  try {
    const records = await dns.lookup(key, { all: true, verbatim: true });
    if (!records.length) return false;
    const ok = records.every((r) => !isBlockedIpAddress(r.address));
    dnsVerdictCache.set(key, { ok, expires: Date.now() + DNS_CACHE_TTL_MS });
    return ok;
  } catch {
    return false;
  }
}

/**
 * Parse raw path remainder after "/api/stream/":
 *   "<proto>/<host[:port]>/<raw-upstream-path>"
 * Returns { proto, authority, hostname, rawPath, search, userAgent, referrer, explicitUa, explicitRef, upstreamUrl }
 * or { error, status }.
 */
export function parseRelayTarget(rawTarget, rawSearch = '', headers = {}) {
  const target = String(rawTarget || '').replace(/^\/+/, '');
  const firstSlash = target.indexOf('/');
  if (firstSlash <= 0) return { status: 400, error: 'Invalid relay path.' };
  const proto = target.slice(0, firstSlash).toLowerCase();
  if (proto !== 'http' && proto !== 'https') return { status: 400, error: 'Unsupported protocol.' };

  const afterProto = target.slice(firstSlash + 1);
  const nextSlash = afterProto.indexOf('/');
  const authority = nextSlash === -1 ? afterProto : afterProto.slice(0, nextSlash);
  const rawPath = nextSlash === -1 ? '/' : afterProto.slice(nextSlash);

  if (!authority || /[%@\\\s?#]/.test(authority)) return { status: 400, error: 'Invalid authority.' };

  let hostname = '';
  if (authority.startsWith('[')) {
    const m = authority.match(/^\[([0-9A-Fa-f:]+)\](?::(\d{1,5}))?$/);
    if (!m) return { status: 400, error: 'Invalid IPv6 authority.' };
    hostname = m[1];
    if (m[2] && (Number(m[2]) < 1 || Number(m[2]) > 65535)) return { status: 400, error: 'Invalid port.' };
  } else {
    const m = authority.match(/^([A-Za-z0-9.-]+)(?::(\d{1,5}))?$/);
    if (!m) return { status: 400, error: 'Invalid host.' };
    hostname = m[1];
    if (m[2] && (Number(m[2]) < 1 || Number(m[2]) > 65535)) return { status: 400, error: 'Invalid port.' };
  }

  const { search, userAgent: queryUa, referrer: queryRef } = extractRelayParams(rawSearch);
  const explicitUa = sanitizeHeaderValue(queryUa || getHeader(headers, 'x-relay-ua'));
  const explicitRef = sanitizeHeaderValue(queryRef || getHeader(headers, 'x-relay-ref'));
  const userAgent = explicitUa || DEFAULT_UPSTREAM_UA;
  const referrer = explicitRef;

  const upstreamUrl = `${proto}://${authority}${rawPath.startsWith('/') ? rawPath : `/${rawPath}`}${search}`;
  return {
    proto,
    authority,
    hostname,
    rawPath,
    search,
    userAgent,
    referrer,
    explicitUa,
    explicitRef,
    upstreamUrl,
  };
}

function looksLikeDashManifest(upstreamUrl, contentType) {
  const ct = String(contentType || '').toLowerCase();
  if (/dash\+xml|3gpp\.mpd/.test(ct)) return true;
  try {
    return new URL(upstreamUrl).pathname.toLowerCase().endsWith('.mpd');
  } catch {
    return false;
  }
}

function looksLikeHlsManifest(upstreamUrl, contentType) {
  const ct = String(contentType || '').toLowerCase();
  if (/mpegurl/.test(ct)) return true;
  try {
    return /\.m3u8?$/.test(new URL(upstreamUrl).pathname.toLowerCase());
  } catch {
    return false;
  }
}

function guessSegmentContentType(upstreamUrl) {
  try {
    const p = new URL(upstreamUrl).pathname.toLowerCase();
    if (/\.(m4s|m4f|cmfv|cmfa)$/.test(p)) return 'video/iso.segment';
    if (p.endsWith('.mp4')) return 'video/mp4';
    if (p.endsWith('.ts')) return 'video/mp2t';
    if (p.endsWith('.aac')) return 'audio/aac';
    if (p.endsWith('.mp3')) return 'audio/mpeg';
  } catch {
    // ignore
  }
  return 'application/octet-stream';
}

function jsonRelayError(message, status, baseHeaders) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      ...baseHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * Fetch an upstream stream/manifest/segment and return a standard Web Response.
 * Works in Node 18+ (pipe via Readable.fromWeb) and edge runtimes.
 */
export async function getStreamRelayResponse({
  rawTarget,
  rawSearch = '',
  headers = {},
  basePath = DEFAULT_RELAY_BASE,
  env = {},
  signal,
} = {}) {
  const baseHeaders = corsHeaders(env);
  const parsed = parseRelayTarget(rawTarget, rawSearch, headers);
  if (parsed.error) {
    return jsonRelayError(parsed.error, parsed.status || 400, baseHeaders);
  }

  if (!(await isSafeUpstreamHost(parsed.hostname))) {
    return jsonRelayError('Target host is not allowed.', 403, baseHeaders);
  }

  const upstreamHeaders = {
    Accept: '*/*',
    'Accept-Encoding': 'identity',
    'User-Agent': parsed.userAgent,
  };
  if (parsed.referrer) upstreamHeaders.Referer = parsed.referrer;
  const range = getHeader(headers, 'range');
  if (range && /^bytes=\d*-\d*(,\d*-\d*)*$/.test(String(range).trim())) {
    upstreamHeaders.Range = String(range).trim();
  }
  const ifRange = getHeader(headers, 'if-range');
  if (ifRange) upstreamHeaders['If-Range'] = sanitizeHeaderValue(ifRange, 256);

  const abortController = new AbortController();
  let onCallerAbort = null;
  if (signal) {
    if (signal.aborted) abortController.abort();
    else {
      onCallerAbort = () => abortController.abort();
      signal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  let upRes = null;
  let currentUrl = parsed.upstreamUrl;

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const u = new URL(currentUrl);
      if (!(await isSafeUpstreamHost(u.hostname))) {
        return jsonRelayError('Redirect target host is not allowed.', 403, baseHeaders);
      }

      const connectTimer = setTimeout(() => abortController.abort(), CONNECT_TIMEOUT_MS);
      try {
        upRes = await fetch(currentUrl, {
          method: 'GET',
          headers: upstreamHeaders,
          redirect: 'manual',
          signal: abortController.signal,
        });
      } finally {
        clearTimeout(connectTimer);
      }

      if ([301, 302, 303, 307, 308].includes(upRes.status)) {
        const location = upRes.headers.get('location');
        if (location && hop < MAX_REDIRECTS) {
          try {
            await upRes.body?.cancel();
          } catch {
            // ignore body cancel errors on redirects
          }
          currentUrl = new URL(location, currentUrl).href;
          if (!/^https?:\/\//i.test(currentUrl)) {
            return jsonRelayError('Unsupported redirect protocol.', 502, baseHeaders);
          }
          continue;
        }
      }
      break;
    }
  } catch (err) {
    if (onCallerAbort && signal) signal.removeEventListener('abort', onCallerAbort);
    const abortedByClient = Boolean(signal && signal.aborted);
    return jsonRelayError(
      abortedByClient ? 'Client closed request.' : 'Upstream stream connection failed.',
      abortedByClient ? 499 : 502,
      baseHeaders
    );
  }

  if (!upRes) {
    if (onCallerAbort && signal) signal.removeEventListener('abort', onCallerAbort);
    return jsonRelayError('Upstream stream unavailable.', 502, baseHeaders);
  }

  const upstreamCt = upRes.headers.get('content-type') || '';
  const isDash = looksLikeDashManifest(currentUrl, upstreamCt);
  const isHls = !isDash && looksLikeHlsManifest(currentUrl, upstreamCt);

  try {
    if (upRes.ok && (isDash || isHls)) {
      const buf = await upRes.arrayBuffer();
      if (buf.byteLength <= MAX_MANIFEST_BYTES) {
        const text = await decodeTextBuffer(buf);
        const trimmed = text.trimStart();
        if (isDash && trimmed.includes('<MPD')) {
          const rewritten = rewriteDashManifest(text, currentUrl, {
            basePath,
            userAgent: parsed.explicitUa,
            referrer: parsed.explicitRef,
            sourceUrl: parsed.upstreamUrl,
          });
          const bytes = new TextEncoder().encode(rewritten);
          return new Response(bytes, {
            status: 200,
            headers: {
              ...baseHeaders,
              'Content-Type': 'application/dash+xml; charset=utf-8',
              'Content-Length': String(bytes.byteLength),
              'Cache-Control': 'no-cache',
            },
          });
        }
        if (isHls || trimmed.startsWith('#EXTM3U')) {
          const rewritten = rewriteHlsManifest(text, currentUrl, {
            basePath,
            userAgent: parsed.explicitUa,
            referrer: parsed.explicitRef,
          });
          const bytes = new TextEncoder().encode(rewritten);
          return new Response(bytes, {
            status: 200,
            headers: {
              ...baseHeaders,
              'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
              'Content-Length': String(bytes.byteLength),
              'Cache-Control': 'no-cache',
            },
          });
        }
        // Manifest-looking URL returned non-manifest text — pass through what we read.
        return new Response(buf, {
          status: upRes.status,
          headers: {
            ...baseHeaders,
            'Content-Type': upstreamCt || 'application/octet-stream',
            'Content-Length': String(buf.byteLength),
            'Cache-Control': 'no-store',
          },
        });
      }
      // Oversized manifest — pass through buffered content unmodified.
      return new Response(buf, {
        status: upRes.status,
        headers: {
          ...baseHeaders,
          'Content-Type': upstreamCt || 'application/octet-stream',
          'Content-Length': String(buf.byteLength),
          'Cache-Control': 'no-store',
        },
      });
    }

    const outHeaders = {
      ...baseHeaders,
      'Content-Type': upstreamCt || guessSegmentContentType(currentUrl),
      'Cache-Control': /no-cache|no-store/i.test(upRes.headers.get('cache-control') || '')
        ? 'no-cache'
        : 'public, max-age=20',
    };

    // Only forward Content-Length when body is not transparently decompressed by fetch.
    const upLen = upRes.headers.get('content-length');
    if (upLen && !upRes.headers.get('content-encoding')) {
      outHeaders['Content-Length'] = upLen;
    }
    const contentRange = upRes.headers.get('content-range');
    if (contentRange) outHeaders['Content-Range'] = contentRange;
    const acceptRanges = upRes.headers.get('accept-ranges');
    if (acceptRanges) outHeaders['Accept-Ranges'] = acceptRanges;
    else if (upRes.status === 206) outHeaders['Accept-Ranges'] = 'bytes';

    if (!upRes.body || upRes.status === 204) {
      if (onCallerAbort && signal) signal.removeEventListener('abort', onCallerAbort);
      return new Response(null, { status: upRes.status, headers: outHeaders });
    }

    // Cancel upstream download when downstream consumer cancels its stream.
    const reader = upRes.body.getReader();
    const cleanupListener = () => {
      if (onCallerAbort && signal) signal.removeEventListener('abort', onCallerAbort);
    };
    const wrapped = new ReadableStream({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            cleanupListener();
            controller.close();
            return;
          }
          controller.enqueue(value);
        } catch (e) {
          cleanupListener();
          try {
            controller.error(e);
          } catch {
            // already closed
          }
        }
      },
      async cancel(reason) {
        cleanupListener();
        abortController.abort();
        try {
          await reader.cancel(reason);
        } catch {
          // ignore
        }
      },
    });

    return new Response(wrapped, { status: upRes.status, headers: outHeaders });
  } catch (err) {
    if (onCallerAbort && signal) signal.removeEventListener('abort', onCallerAbort);
    try {
      await upRes.body?.cancel();
    } catch {
      // ignore
    }
    return jsonRelayError('Failed to relay upstream stream.', 502, baseHeaders);
  }
}
