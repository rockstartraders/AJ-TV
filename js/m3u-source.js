/* ==========================================================================
   Playlist Source Configuration (Obfuscated URL + Serverless Proxy)
   ==========================================================================
   Source protection notes:
   - Raw M3U URLs are NEVER stored here as plaintext string literals.
   - M3U_XOR_BYTES holds the XOR-encoded UTF-8 bytes of your M3U URL.
   - Generate M3U_XOR_BYTES / M3U_XOR_KEY with:
       node scripts/encode-url.mjs "https://provider.example/list.m3u" --write
   - For true protection against DevTools Network inspection, deploy the included
     Cloudflare Worker (proxy/cloudflare-worker.js) or Vercel function
     (api/playlist.js) and set M3U_URL as a server-side environment variable.
   ========================================================================== */

/** Same-origin serverless proxy endpoint (Vercel / local dev server). */
export const PROXY_ENDPOINT = '/api/playlist';

/**
 * Same-origin stream relay base path (Vercel/local dev server).
 * Used automatically for http:// streams and as default relay.
 */
export const STREAM_PROXY_ENDPOINT = '/api/stream';

/**
 * Optional Cloudflare Worker relay base URL for https streams that need custom
 * User-Agent/Referer headers (can avoid Vercel geo-blocking).
 */
export const CF_STREAM_PROXY_ENDPOINT = 'https://aj-tv-proxy.jamespaulespea.workers.dev/stream';

/**
 * Optional additional proxy base URLs, e.g. a deployed Cloudflare Worker:
 * export const EXTRA_PROXY_ENDPOINTS = ['https://your-worker.workers.dev'];
 */
export const EXTRA_PROXY_ENDPOINTS = [];

/** XOR key byte array (cycled across encoded bytes). */
export const M3U_XOR_KEY = [0x5a, 0x91, 0x2f, 0xc3, 0x47, 0x8d, 0x1e, 0xb6, 0x73, 0x0c, 0xd9, 0x54, 0xa2, 0x3b, 0x68, 0xef];

/** XOR-encoded M3U URL bytes. Empty = no direct URL configured (proxy/demo fallback used). */
export const M3U_XOR_BYTES = [50, 229, 91, 179, 52, 183, 49, 153, 1, 109, 174, 122, 197, 82, 28, 135, 47, 243, 90, 176, 34, 255, 125, 217, 29, 120, 188, 58, 214, 21, 11, 128, 55, 190, 93, 186, 38, 227, 109, 216, 22, 120, 186, 53, 196, 94, 71, 128, 46, 229, 2, 179, 43, 236, 103, 218, 26, 127, 173, 123, 208, 94, 14, 156, 117, 249, 74, 162, 35, 254, 49, 219, 18, 101, 183, 123, 208, 66, 9, 129, 41, 255, 74, 183, 36, 236, 120, 211, 93, 97, 234, 33];

/** Decode the XOR-obfuscated M3U URL into a runtime-only string. */
export function decodeM3UUrl() {
  if (!Array.isArray(M3U_XOR_BYTES) || M3U_XOR_BYTES.length === 0) return '';
  const key = M3U_XOR_KEY;
  const out = new Uint8Array(M3U_XOR_BYTES.length);
  for (let i = 0; i < M3U_XOR_BYTES.length; i++) {
    out[i] = (Number(M3U_XOR_BYTES[i]) & 0xff) ^ key[i % key.length];
  }
  try {
    return new TextDecoder('utf-8').decode(out);
  } catch {
    return '';
  }
}

/**
 * Stable, non-reversible cache fingerprint for the configured playlist URL.
 * Lets cached playlists be invalidated when the source changes without storing
 * the raw URL in localStorage.
 */
export function getPlaylistSourceKey() {
  const url = decodeM3UUrl();
  if (!url) return 'demo';
  // Version prefix invalidates caches parsed before stream_headers support.
  const input = `parser-v2:${url}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `src-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
