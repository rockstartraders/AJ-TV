/* ==========================================================================
   Stream Relay — Shared Isomorphic Helpers (Browser + Node + Cloudflare Worker)
   - Builds hierarchy-preserving relay URLs: <base>/<proto>/<host>/<path>?<query>
   - Parses Kodi stream_headers / VLC User-Agent / Referer directives
   - Rewrites DASH MPD / HLS m3u8 manifest URLs to explicit relay URLs resolved
     against the FINAL post-redirect upstream URL (handles session redirects)
   - Extracts _ua / _ref params without re-encoding upstream signed query strings
   - Shared SSRF hostname / IP-literal guards
   ========================================================================== */

export const DEFAULT_RELAY_BASE = '/api/stream';

const HEADER_VALUE_MAX = 1024;
const CONTAINER_TAGS = new Set(['MPD', 'Period', 'AdaptationSet', 'Representation']);

/** Strip CR/LF/NUL and cap length so values can never inject HTTP headers. */
export function sanitizeHeaderValue(value, maxLen = HEADER_VALUE_MAX) {
  return String(value || '')
    .replace(/[\r\n\0]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Parse #KODIPROP stream_headers / manifest_headers strings into lowercase keys.
 * Supports:
 *   User-Agent=Mozilla/...
 *   User-Agent=...&Referer=https://...
 *   User-Agent: Mozilla/...\nReferer: https://...
 */
export function parseStreamHeaders(raw) {
  const text = String(raw || '').trim();
  const out = {};
  if (!text) return out;

  const markerRe = /(?:^|[\n\r&;])\s*([A-Za-z][A-Za-z0-9-]*)\s*[:=]\s*/g;
  const markers = [];
  let m;
  while ((m = markerRe.exec(text)) !== null) {
    markers.push({ name: m[1].toLowerCase(), start: m.index, valueStart: markerRe.lastIndex });
  }
  for (let i = 0; i < markers.length; i++) {
    const end = i + 1 < markers.length ? markers[i + 1].start : text.length;
    const val = sanitizeHeaderValue(text.slice(markers[i].valueStart, end).replace(/[&;\s]+$/, ''));
    if (val && out[markers[i].name] === undefined) out[markers[i].name] = val;
  }
  return out;
}

export function normalizeBasePath(basePath) {
  const raw = String(basePath || DEFAULT_RELAY_BASE).trim();
  const clean = raw.replace(/\/+$/, '');
  return clean || DEFAULT_RELAY_BASE;
}

/**
 * Build a relay URL preserving the upstream path/query hierarchy verbatim.
 * Extra _ua/_ref params are appended at the end and stripped server-side before
 * contacting upstream (so signed AuthInfo query strings stay byte-identical).
 */
export function buildRelayUrl(targetUrl, { userAgent = '', referrer = '', basePath = DEFAULT_RELAY_BASE } = {}) {
  const u = new URL(targetUrl);
  const proto = u.protocol === 'https:' ? 'https' : u.protocol === 'http:' ? 'http' : '';
  if (!proto) throw new Error('Only http/https URLs can be relayed');
  const base = normalizeBasePath(basePath);
  const rawQuery = u.search ? u.search.slice(1) : '';
  const parts = [];
  if (rawQuery) parts.push(rawQuery);
  const ua = sanitizeHeaderValue(userAgent);
  const ref = sanitizeHeaderValue(referrer);
  if (ua) parts.push(`_ua=${encodeURIComponent(ua)}`);
  if (ref) parts.push(`_ref=${encodeURIComponent(ref)}`);
  return `${base}/${proto}/${u.host}${u.pathname}${parts.length ? `?${parts.join('&')}` : ''}`;
}

/**
 * True when the browser cannot play this channel reliably without our relay:
 * - DASH/HLS over cleartext http:// (mixed content on HTTPS + upstream UA 403s)
 * - Channels requiring a custom User-Agent / Referer header (browsers forbid UA override)
 * - For progressive radio on plain HTTP pages, direct is fine first (relay used as fallback);
 *   on HTTPS pages http:// radio must go through relay to avoid mixed-content blocking.
 */
export function shouldUseRelayFirst(channel, pageOrigin = '', isProgressiveAudio = false) {
  if (!channel || !channel.url) return false;
  let u;
  try {
    u = new URL(channel.url, pageOrigin || (typeof location !== 'undefined' ? location.origin : undefined));
  } catch {
    return false;
  }
  const origin = pageOrigin || (typeof location !== 'undefined' ? location.origin : '');
  if (origin && u.origin === origin) return false;
  if (isProgressiveAudio) {
    return Boolean(origin.startsWith('https:') && u.protocol === 'http:');
  }
  if (u.protocol === 'http:') return true;
  if (channel.userAgent || channel.referrer) return true;
  return false;
}

/**
 * Pull _ua and _ref out of a raw query string without touching the encoding of
 * any other parameter (AuthInfo tokens contain %2F / %3D that must not change).
 */
export function extractRelayParams(rawSearch) {
  const raw = String(rawSearch || '');
  const body = raw.startsWith('?') ? raw.slice(1) : raw;
  if (!body) return { search: '', userAgent: '', referrer: '' };

  const kept = [];
  let userAgent = '';
  let referrer = '';
  for (const seg of body.split('&')) {
    if (seg.startsWith('_ua=')) {
      try {
        userAgent = sanitizeHeaderValue(decodeURIComponent(seg.slice(4)));
      } catch {
        userAgent = '';
      }
    } else if (seg.startsWith('_ref=')) {
      try {
        referrer = sanitizeHeaderValue(decodeURIComponent(seg.slice(5)));
      } catch {
        referrer = '';
      }
    } else if (seg) {
      kept.push(seg);
    }
  }
  return {
    search: kept.length ? `?${kept.join('&')}` : '',
    userAgent,
    referrer,
  };
}

export function xmlEscape(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function decodeXmlEntities(value) {
  return String(value || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#x2F;/gi, '/')
    .replace(/&amp;/g, '&');
}

function makeProxyResolver(basePath, userAgent, referrer) {
  const cleanBase = normalizeBasePath(basePath);
  const useRootRelative = cleanBase.startsWith('/');
  return (absOrRel, baseUrl) => {
    const u = new URL(absOrRel, baseUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    const full = buildRelayUrl(u.href, {
      userAgent: userAgent || '',
      referrer: referrer || '',
      basePath: cleanBase,
    });
    if (useRootRelative) {
      const idx = full.indexOf(cleanBase);
      return idx >= 0 ? full.slice(idx) : full;
    }
    return full;
  };
}

function rewriteTagUrlAttrs(openTag, resolveProxy, baseUrl) {
  return openTag.replace(/\b(media|initialization|sourceURL)="([^"]+)"/g, (full, attr, val) => {
    const decoded = decodeXmlEntities(val).trim();
    if (!decoded) return full;
    try {
      const proxied = resolveProxy(decoded, baseUrl);
      return proxied ? `${attr}="${xmlEscape(proxied)}"` : full;
    } catch {
      return full;
    }
  });
}

/**
 * Rewrite DASH MPD XML so every BaseURL / media / initialization / sourceURL /
 * Location URL is an explicit relay URL resolved against finalUpstreamUrl.
 * Relative URLs are expanded against the effective upstream scope base so
 * segment requests hit the exact post-redirect host/path/query.
 */
export function rewriteDashManifest(
  xmlText,
  finalUpstreamUrl,
  { basePath = DEFAULT_RELAY_BASE, userAgent = '', referrer = '', sourceUrl = '' } = {}
) {
  const xml = String(xmlText || '');
  if (!xml.includes('<MPD')) return xml;

  const resolveProxy = makeProxyResolver(basePath, userAgent, referrer);
  const scopes = [{ tag: '#root', base: finalUpstreamUrl }];
  const currentBase = () => scopes[scopes.length - 1].base;

  const tagRe = /<[^>]+>/g;
  let out = '';
  let cursor = 0;
  let m;
  let locationWritten = false;

  while ((m = tagRe.exec(xml)) !== null) {
    const rawToken = m[0];
    const idx = m.index;
    out += xml.slice(cursor, idx);
    cursor = idx + rawToken.length;

    // Comments, declarations, processing instructions
    if (/^<!|^<\?/.test(rawToken)) {
      out += rawToken;
      continue;
    }

    if (rawToken.startsWith('</')) {
      const closeName = (rawToken.match(/^<\/\s*([A-Za-z0-9_:]+)/) || [])[1] || '';
      if (scopes.length > 1 && scopes[scopes.length - 1].tag === closeName) {
        scopes.pop();
      }
      out += rawToken;
      continue;
    }

    const openMatch = rawToken.match(/^<\s*([A-Za-z0-9_:]+)/);
    const tagName = openMatch ? openMatch[1] : '';
    const selfClosing = /\/>$/.test(rawToken);

    if (tagName === 'BaseURL' && !selfClosing) {
      const closeTag = '</BaseURL>';
      const endIdx = xml.indexOf(closeTag, cursor);
      if (endIdx !== -1) {
        const inner = decodeXmlEntities(xml.slice(cursor, endIdx)).trim();
        const attrsPart = rawToken.replace(/^<\s*BaseURL/i, '').replace(/\/?>$/, '');
        let replacement = rawToken;
        try {
          const resolvedBase = new URL(inner || '.', currentBase()).href;
          scopes[scopes.length - 1].base = resolvedBase;
          const proxied = resolveProxy(resolvedBase, currentBase());
          replacement = `<BaseURL${attrsPart}>${xmlEscape(proxied || resolvedBase)}</BaseURL>`;
        } catch {
          replacement = `<BaseURL${attrsPart}>${xmlEscape(inner)}</BaseURL>`;
        }
        out += replacement;
        cursor = endIdx + closeTag.length;
        tagRe.lastIndex = cursor;
        continue;
      }
    }

    if (tagName === 'Location' && !selfClosing) {
      const closeTag = '</Location>';
      const endIdx = xml.indexOf(closeTag, cursor);
      if (endIdx !== -1) {
        const attrsPart = rawToken.replace(/^<\s*Location/i, '').replace(/\/?>$/, '');
        let proxied = '';
        try {
          const inner = decodeXmlEntities(xml.slice(cursor, endIdx)).trim();
          const locUpstream = new URL(inner || sourceUrl || finalUpstreamUrl, currentBase()).href;
          proxied = resolveProxy(locUpstream, currentBase());
        } catch {
          // ignore
        }
        locationWritten = true;
        out += proxied ? `<Location${attrsPart}>${xmlEscape(proxied)}</Location>` : rawToken;
        cursor = endIdx + closeTag.length;
        tagRe.lastIndex = cursor;
        continue;
      }
    }

    let processedTag = rawToken;
    if (tagName === 'SegmentTemplate' || tagName === 'SegmentURL' || tagName === 'SegmentList') {
      processedTag = rewriteTagUrlAttrs(rawToken, resolveProxy, currentBase());
    }

    out += processedTag;

    if (tagName === 'MPD') {
      if (!locationWritten) {
        try {
          const locUpstream = sourceUrl || finalUpstreamUrl;
          const locRelay = resolveProxy(locUpstream, finalUpstreamUrl);
          if (locRelay) {
            out += `<Location>${xmlEscape(locRelay)}</Location>`;
            locationWritten = true;
          }
        } catch {
          // ignore Location injection failure
        }
      }
    }

    if (!selfClosing && tagName) {
      scopes.push({
        tag: tagName,
        base: CONTAINER_TAGS.has(tagName) ? currentBase() : currentBase(),
      });
    }
  }

  out += xml.slice(cursor);
  return out;
}

/** Rewrite all media/playlist URLs and URI="..." attributes in HLS playlists to relay URLs. */
export function rewriteHlsManifest(
  text,
  finalUpstreamUrl,
  { basePath = DEFAULT_RELAY_BASE, userAgent = '', referrer = '' } = {}
) {
  const resolveProxy = makeProxyResolver(basePath, userAgent, referrer);
  return String(text || '')
    .split(/\r\n|\n|\r/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return '';
      if (trimmed.startsWith('#')) {
        return line.replace(/\bURI="([^"]+)"/g, (full, uri) => {
          const clean = uri.trim();
          if (/^(data|skd|blob):/i.test(clean)) return full;
          try {
            return `URI="${resolveProxy(clean, finalUpstreamUrl)}"`;
          } catch {
            return full;
          }
        });
      }
      try {
        return resolveProxy(trimmed, finalUpstreamUrl);
      } catch {
        return line;
      }
    })
    .join('\n');
}

/** Synchronous hostname / IP-literal SSRF guard (shared with Worker & Node pre-DNS check). */
export function isBlockedHostnameOrIp(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.endsWith('.lan') ||
    h.endsWith('.home') ||
    h.endsWith('.corp')
  ) {
    return true;
  }

  if (h.includes(':')) return isBlockedIpAddress(h);

  const parts = h.split('.');
  if (parts.every((p) => /^\d+$/.test(p))) {
    if (parts.length !== 4) return true;
    return isBlockedIpv4(h);
  }
  if (/^(0x[0-9a-f]+|\d+)$/i.test(h)) return true;

  if (!h.includes('.')) return true;
  const tld = parts[parts.length - 1];
  if (!/^[a-z]{2,}$/i.test(tld)) return true;
  return false;
}

export function isBlockedIpAddress(ipInput) {
  const h = String(ipInput || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h.includes(':')) {
    if (h === '::' || h === '::1') return true;
    if (h.startsWith('fc') || h.startsWith('fd')) return true; // ULA fc00::/7
    if (/^fe[89ab]/.test(h)) return true; // link-local fe80::/10
    if (h.startsWith('ff')) return true; // multicast
    if (h.startsWith('::ffff:')) {
      const v4 = h.split(':').pop();
      if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) return isBlockedIpv4(v4);
    }
    if (/^(?:0*:)*ffff:(\d+\.\d+\.\d+\.\d+)$/i.test(h)) {
      return isBlockedIpv4(h.slice(h.lastIndexOf(':') + 1));
    }
    return false;
  }
  return isBlockedIpv4(h);
}

function isBlockedIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast + reserved
  return false;
}
