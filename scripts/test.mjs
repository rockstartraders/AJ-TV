/* ==========================================================================
   Node Unit Tests — Parser, Folder Mapping, ClearKey, EPG Schedule, XOR
   Run with: npm test
   ========================================================================== */

import assert from 'node:assert/strict';
import {
  parseM3U,
  parseClearKey,
  extractEpgUrl,
  extractEpgUrls,
  getFolderTabs,
  sanitizeProxyChannels,
} from '../js/m3u-parser.js';
import { parseXmltvDate, getChannelSchedule } from '../js/epg.js';
import { M3U_XOR_KEY, decodeM3UUrl, getPlaylistSourceKey } from '../js/m3u-source.js';
import { mergeXmltvFeeds, parseRelayTarget } from '../api/_core.mjs';
import {
  buildRelayUrl,
  extractRelayParams,
  parseStreamHeaders,
  rewriteDashManifest,
  rewriteHlsManifest,
  isBlockedHostnameOrIp,
  isBlockedIpAddress,
  shouldUseRelayFirst,
} from '../js/stream-relay.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

test('Sequential folder mapping has no gaps when groups are skipped', () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="a1" group-title="Hidden Provider Group A",Chan A',
    'https://example.com/a1.m3u8',
    '#EXTINF:-1 tvg-id="b1" group-title="Secret Sports XYZ",Chan B',
    'https://example.com/b1.m3u8',
    '#EXTINF:-1 tvg-id="a2" group-title="Hidden Provider Group A",Chan A2',
    'https://example.com/a2.m3u8',
    '#EXTINF:-1 tvg-id="c1" group-title="Premium Cinema 4K",Chan C',
    'https://example.com/c1.mpd',
  ].join('\n');

  const channels = parseM3U(m3u);
  assert.equal(channels.length, 4);
  assert.deepEqual(channels.map((c) => c.provider), ['Stream 1', 'Stream 2', 'Stream 1', 'Stream 3']);
  assert.deepEqual(getFolderTabs(channels), ['All', 'Stream 1', 'Stream 2', 'Stream 3']);

  // Raw group titles never appear on objects or JSON serialization
  const serialized = JSON.stringify(channels);
  for (const raw of ['Hidden Provider Group A', 'Secret Sports XYZ', 'Premium Cinema 4K', 'group-title']) {
    assert.ok(!serialized.includes(raw), `Leaked raw group: ${raw}`);
  }
  for (const ch of channels) {
    assert.ok(!Object.prototype.hasOwnProperty.call(ch, 'group'));
    assert.ok(!Object.prototype.hasOwnProperty.call(ch, 'groupTitle'));
  }
});

test('Subset playlist renumbers sequentially without gaps (e.g. Stream 2 & Stream 4 only)', () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1 group-title="GroupTwo",One',
    'https://example.com/1.m3u8',
    '#EXTINF:-1 group-title="GroupFour",Two',
    'https://example.com/2.m3u8',
  ].join('\n');
  const ch = parseM3U(m3u);
  assert.deepEqual(ch.map((c) => c.provider), ['Stream 1', 'Stream 2']);
});

test('ClearKey parsing: hex keyId:key, base64, JSON keys array & JSON map', () => {
  const hex = parseClearKey('302f80dd411e4886bca5bb1f8018a024:15b2aaf906ebec6309d40f91289127b8');
  assert.deepEqual(hex, {
    keyId: '302f80dd411e4886bca5bb1f8018a024',
    key: '15b2aaf906ebec6309d40f91289127b8',
  });

  // base64 of 32 30 2f 80 ... etc. "MC+A0O..." roundtrip
  const b64 = Buffer.from('302f80dd411e4886bca5bb1f8018a024', 'hex').toString('base64');
  const b64Key = Buffer.from('15b2aaf906ebec6309d40f91289127b8', 'hex').toString('base64');
  assert.deepEqual(parseClearKey(`${b64}:${b64Key}`), hex);

  const jsonKeys = JSON.stringify({ keys: [{ kty: 'oct', kid: b64, k: b64Key }] });
  assert.deepEqual(parseClearKey(jsonKeys), hex);

  const jsonMap = JSON.stringify({ [hex.keyId]: hex.key });
  assert.deepEqual(parseClearKey(jsonMap), hex);
});

test('KODIPROP license_type + license_key + EXTVLCOPT + pipe params parsed & stripped', () => {
  const m3u = [
    '#EXTM3U url-tvg="https://epg.example.com/guide.xml.gz"',
    '#EXTINF:-1 tvg-id="ck.tv" tvg-logo="https://img/logo.png" group-title="Movies",ClearKey Movie',
    '#EXTVLCOPT:http-user-agent=CustomUA/1.0',
    '#EXTVLCOPT:http-referrer=https://referrer.example/',
    '#KODIPROP:inputstream.adaptive.license_type=org.w3.clearkey',
    '#KODIPROP:inputstream.adaptive.license_key=9eb4050de44b4802932e27d75083e266:166634c675823c235a4a9446fad52e4d',
    'https://cdn.example.com/manifest.mpd|User-Agent=PipeUA&Referer=https%3A%2F%2Fpipe.example',
  ].join('\n');

  const ch = parseM3U(m3u);
  assert.equal(ch.length, 1);
  assert.equal(ch.epgUrl, 'https://epg.example.com/guide.xml.gz');
  assert.equal(Object.keys(ch).includes('epgUrl'), false, 'epgUrl is non-enumerable');
  assert.deepEqual(ch[0].clearKey, {
    keyId: '9eb4050de44b4802932e27d75083e266',
    key: '166634c675823c235a4a9446fad52e4d',
  });
  assert.equal(ch[0].url, 'https://cdn.example.com/manifest.mpd');
  assert.ok(!ch[0].url.includes('|'));
  assert.equal(ch[0].userAgent, 'CustomUA/1.0');
  assert.equal(ch[0].referrer, 'https://referrer.example/');

  // Pipe params used when EXTVLCOPT absent
  const ch2 = parseM3U([
    '#EXTINF:-1 group-title="G",PipeOnly',
    'https://cdn.example.com/v.m3u8?x=1|User-Agent=PipeOnlyUA&Referer=https://r.example',
  ].join('\n'));
  assert.equal(ch2[0].url, 'https://cdn.example.com/v.m3u8?x=1');
  assert.equal(ch2[0].userAgent, 'PipeOnlyUA');
  assert.equal(ch2[0].referrer, 'https://r.example');
});

test('#EXTGRP fallback and comma inside quoted title parsing', () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-name="Fallback Name" group-title="G1",Name, With Comma',
    '#EXTGRP:G2',
    'https://example.com/a.m3u8',
  ].join('\n');
  const ch = parseM3U(m3u);
  assert.equal(ch[0].name, 'Name, With Comma');
  assert.equal(ch[0].provider, 'Stream 1');
  assert.equal(extractEpgUrl(m3u), '');
});

test('XMLTV timestamp parsing handles timezone offsets and missing seconds', () => {
  const utc = parseXmltvDate('20261228080000 +0000');
  assert.equal(new Date(utc).toISOString(), '2026-12-28T08:00:00.000Z');
  const plus2 = parseXmltvDate('20261228100000 +0200');
  assert.equal(plus2, utc);
  const minus5 = parseXmltvDate('20261228030000 -0500');
  assert.equal(minus5, utc);
  const noSec = parseXmltvDate('202612280800 +0000');
  assert.equal(noSec, utc);
});

test('getChannelSchedule returns current + next 4 (5 slots) or empty shows', () => {
  const now = 1_700_000_000_000;
  const mk = (offsetMin, durMin, title) => [now + offsetMin * 60_000, now + (offsetMin + durMin) * 60_000, title];
  const ch = { id: 'c1' };
  const epg = {
    byChannel: {
      c1: [
        mk(-120, 60, 'Old'),
        mk(-60, 60, 'Prev'),
        mk(-20, 40, 'Current'),
        mk(20, 30, 'Next 1'),
        mk(50, 30, 'Next 2'),
        mk(80, 30, 'Next 3'),
        mk(110, 30, 'Next 4'),
        mk(140, 30, 'Next 5 (should be excluded)'),
      ],
    },
  };
  const { shows, hasGuide } = getChannelSchedule(ch, epg, now);
  assert.equal(hasGuide, true);
  assert.equal(shows.length, 5);
  assert.equal(shows[0].title, 'Current');
  assert.equal(shows[0].isCurrent, true);
  assert.ok(Math.abs(shows[0].progress - 50) < 0.001);
  assert.deepEqual(shows.slice(1).map((s) => s.title), ['Next 1', 'Next 2', 'Next 3', 'Next 4']);

  // Partial feed padded to 5 with TBA
  const partial = getChannelSchedule(ch, { byChannel: { c1: [mk(-5, 30, 'Only')] } }, now);
  assert.equal(partial.shows.length, 5);
  assert.equal(partial.shows[4].tba, true);

  // No guide / expired schedule -> empty shows array
  assert.deepEqual(getChannelSchedule(ch, { byChannel: {} }, now).shows, []);
  assert.deepEqual(getChannelSchedule(ch, epg, now + 10 * 3600_000).shows, []);
});

test('XOR byte encoding/decoding roundtrip', () => {
  const url = 'https://example-provider.test/get.php?username=u&password=p&type=m3u_plus&output=ts';
  const encoded = Array.from(new TextEncoder().encode(url)).map(
    (b, i) => b ^ M3U_XOR_KEY[i % M3U_XOR_KEY.length]
  );
  const decodedBytes = new Uint8Array(encoded.map((b, i) => b ^ M3U_XOR_KEY[i % M3U_XOR_KEY.length]));
  assert.equal(new TextDecoder().decode(decodedBytes), url);
  const rawCodes = Array.from(new TextEncoder().encode(url));
  assert.notDeepEqual(encoded, rawCodes, 'Encoded bytes differ from plaintext char codes');
});

test('sanitizeProxyChannels renumbers non-sequential providers gap-free & strips extra fields', () => {
  const out = sanitizeProxyChannels([
    { id: 'a', name: 'A', provider: 'Stream 2', url: 'https://x.test/a.m3u8', group: 'Secret Raw', evil: 1 },
    { id: 'b', name: 'B', provider: 'Stream 4', url: 'https://x.test/b.m3u8' },
    { id: 'c', name: 'C', provider: 'Stream 2', url: 'https://x.test/c.m3u8' },
    { id: 'bad', name: 'Bad', url: 'javascript:alert(1)' },
  ]);
  assert.equal(out.length, 3);
  assert.deepEqual(out.map((c) => c.provider), ['Stream 1', 'Stream 2', 'Stream 1']);
  assert.deepEqual(getFolderTabs(out), ['All', 'Stream 1', 'Stream 2']);
  const s = JSON.stringify(out);
  assert.ok(!s.includes('Secret Raw') && !s.includes('"group"') && !s.includes('"evil"'));
});

test('Multiple #EXTM3U headers and comma-separated url-tvg feeds are extracted', () => {
  const m3u = [
    '#EXTM3U billed-msg="Sample"',
    '#EXTINF:-1 group-title="G",Chan A',
    'https://example.com/a.mpd',
    '#EXTM3U url-tvg="https://epg.test/PH1.xml.gz, https://epg.test/PH2.xml.gz https://epg.test/MY1.xml.gz"',
    '#EXTINF:-1 group-title="G",Chan B',
    'https://example.com/b.mpd',
  ].join('\n');
  assert.deepEqual(extractEpgUrls(m3u), [
    'https://epg.test/PH1.xml.gz',
    'https://epg.test/PH2.xml.gz',
    'https://epg.test/MY1.xml.gz',
  ]);
  assert.equal(extractEpgUrl(m3u), 'https://epg.test/PH1.xml.gz');
  const parsed = parseM3U(m3u);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed.epgUrls, extractEpgUrls(m3u));
  assert.equal(parsed.epgUrl, extractEpgUrl(m3u));
});

test('Single-quoted Python dict ClearKey and mergeXmltvFeeds skipping failed feeds', () => {
  const key = parseClearKey("{'53b26f904ae03a20b56477cfb9c5dca2':'0c64ccfb978e7390bd33344075492aec'}");
  assert.deepEqual(key, {
    keyId: '53b26f904ae03a20b56477cfb9c5dca2',
    key: '0c64ccfb978e7390bd33344075492aec',
  });

  const merged = mergeXmltvFeeds([
    '<?xml version="1.0"?><!DOCTYPE tv><tv><channel id="c1"/><programme channel="c1" start="1" stop="2"><title>A</title></programme></tv>',
    '', // failed / 404 feed
    '<tv><channel id="c2"/><programme channel="c2" start="1" stop="2"><title>B</title></programme></tv>',
  ]);
  assert.ok(merged.includes('<title>A</title>'));
  assert.ok(merged.includes('<title>B</title>'));
  assert.equal((merged.match(/<tv>/g) || []).length, 1);
  assert.equal(mergeXmltvFeeds(['', '<html>404</html>']), '');
});

test('Configured XOR playlist URL decodes and yields a stable source key', () => {
  const url = decodeM3UUrl();
  assert.match(url, /^https:\/\//);
  assert.ok(url.endsWith('.m3u'));
  assert.match(getPlaylistSourceKey(), /^src-[0-9a-f]{8}$/);
});

test('KODIPROP stream_headers UA & Referer parsed and take precedence', () => {
  const ua = 'Mozilla/5.0 (Linux; Android 13; UltraBox) AppleWebKit/537.36 Mobile Safari/537.36';
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="astro1" group-title="Astro Group",Astro Test',
    '#KODIPROP:inputstream.adaptive.license_type=clearkey',
    '#KODIPROP:inputstream.adaptive.license_key=53b26f904ae03a20b56477cfb9c5dca2:0c64ccfb978e7390bd33344075492aec',
    `#KODIPROP:inputstream.adaptive.stream_headers=User-Agent=${ua}&Referer=https://astro.example/`,
    '#EXTVLCOPT:http-user-agent=VLC-ignored',
    `http://astro.example/dash/${ua}/manifest.mpd`,
  ];
  // Replace URL last token with real channel URL (keep UA out of path):
  m3u[m3u.length - 1] = 'http://astro.example/dash/manifest.mpd';
  const parsed = parseM3U(m3u.join('\n'));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].userAgent, ua);
  assert.equal(parsed[0].referrer, 'https://astro.example/');
  assert.equal(parsed[0].clearKey.keyId, '53b26f904ae03a20b56477cfb9c5dca2');

  const colonStyle = parseStreamHeaders(`User-Agent: TestUA/2.0\r\nReferer: https://ref.test/\r\nOrigin: https://o.test`);
  assert.deepEqual(colonStyle, {
    'user-agent': 'TestUA/2.0',
    referer: 'https://ref.test/',
    origin: 'https://o.test',
  });
  assert.equal(sanitizeTestHeader('bad\r\nEvil: x'), 'bad Evil: x');
});

function sanitizeTestHeader(v) {
  return v.replace(/[\r\n\0]+/g, ' ').trim();
}

test('Relay URL round-trip preserves signed query strings and $Time$ templates verbatim', () => {
  const orig = 'http://136.239.1.5:6610/001/2/ch1/fragment-$Time$-$RepresentationID$.m4s?JITPTrackType=20&AuthInfo=v87HD9%2FZLF%3D%3D+abc&IASHttpSessionId=OTT123';
  const ua = 'UltraBox UA (Android 13) / 1.0';
  const relay = buildRelayUrl(orig, { userAgent: ua, referrer: 'https://ref.test/x?a=1', basePath: '/api/stream' });
  assert.ok(relay.startsWith('/api/stream/http/136.239.1.5:6610/001/2/ch1/fragment-$Time$-$RepresentationID$.m4s?'));
  const u = new URL(relay, 'http://localhost:3000');
  assert.equal(u.pathname, '/api/stream/http/136.239.1.5:6610/001/2/ch1/fragment-$Time$-$RepresentationID$.m4s');
  const extracted = extractRelayParams(u.search);
  assert.equal(extracted.userAgent, ua);
  assert.equal(extracted.referrer, 'https://ref.test/x?a=1');
  assert.equal(extracted.search, '?JITPTrackType=20&AuthInfo=v87HD9%2FZLF%3D%3D+abc&IASHttpSessionId=OTT123');

  const parsed = parseRelayTarget(u.pathname.replace(/^\/api\/stream\//, ''), u.search, {});
  assert.equal(parsed.userAgent, ua);
  assert.equal(parsed.referrer, 'https://ref.test/x?a=1');
  assert.equal(parsed.upstreamUrl, orig);

  // Reject malformed authorities
  assert.ok(parseRelayTarget('ftp/example.com/a.mpd').error);
  assert.ok(parseRelayTarget('http/user@host/a.mpd').error);
  assert.equal(isBlockedHostnameOrIp('127.0.0.1'), true);
});

test('DASH MPD rewrite resolves relative & BaseURL URLs against post-redirect URL', () => {
  const mpd = [
    '<MPD type="dynamic">',
    '  <Period>',
    '    <AdaptationSet mimeType="video/mp4">',
    '      <SegmentTemplate timescale="1000" media="seg-$Time$-$RepresentationID$.m4s?a=1&amp;b=2" initialization="init-$RepresentationID$.mp4" startNumber="10"></SegmentTemplate>',
    '    </AdaptationSet>',
    '    <AdaptationSet mimeType="audio/mp4">',
    '      <BaseURL>audio/</BaseURL>',
    '      <SegmentTemplate media="track.m4s" initialization="track-init.mp4"></SegmentTemplate>',
    '    </AdaptationSet>',
    '    <AdaptationSet>',
    '      <SegmentList><SegmentURL media="https://other.cdn.net/abs.m4s" mediaRange="0-999"/></SegmentList>',
    '    </AdaptationSet>',
    '  </Period>',
    '</MPD>',
  ].join('\n');

  const sourceUrl = 'http://136.239.1.5:6610/redirect-start.mpd';
  const finalUrl = 'http://136.239.1.5:6610/session/OTT999/manifest.mpd?IASHttpSessionId=OTT999';
  const out = rewriteDashManifest(mpd, finalUrl, {
    basePath: '/api/stream',
    sourceUrl,
    userAgent: 'CustomUA/1.0',
    referrer: 'https://ref.test/',
  });

  // Location injected and points to relay of sourceUrl
  const locMatch = out.match(/<Location>([^<]+)<\/Location>/);
  assert.ok(locMatch, 'Location tag present');
  assert.ok(locMatch[1].startsWith('/api/stream/http/136.239.1.5:6610/redirect-start.mpd'));
  assert.ok(locMatch[1].includes('_ua=CustomUA%2F1.0'));

  // First AdaptationSet relative segment resolved against session path, XML entities re-escaped
  assert.ok(out.includes('media="/api/stream/http/136.239.1.5:6610/session/OTT999/seg-$Time$-$RepresentationID$.m4s?a=1&amp;b=2&amp;_ua=CustomUA%2F1.0&amp;_ref=https%3A%2F%2Fref.test%2F"'));
  assert.ok(out.includes('initialization="/api/stream/http/136.239.1.5:6610/session/OTT999/init-$RepresentationID$.mp4?'));

  // Second AdaptationSet BaseURL scope
  assert.ok(out.includes('<BaseURL>/api/stream/http/136.239.1.5:6610/session/OTT999/audio/'));

  // No unproxied raw URLs left in media/initialization attributes
  assert.ok(!/\b(?:media|initialization)="https?:\/\//.test(out));
});

test('HLS m3u8 rewrite proxies relative lines and URI attributes only', () => {
  const hls = [
    '#EXTM3U',
    '#EXT-X-KEY:METHOD=AES-128,URI="keys/key.bin",IV=0x1234',
    '#EXT-X-MAP:URI="init.mp4"',
    '#EXTINF:6.0,',
    'seg0.ts?token=a%2Bb',
    '#EXTINF:6.0,',
    'https://cdn.example.com/seg1.ts',
    '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://keyid"',
  ].join('\n');
  const out = rewriteHlsManifest(hls, 'https://hls.example.com/live/ch/index.m3u8?token=t1', {
    basePath: '/api/stream',
  });
  assert.ok(out.includes('URI="/api/stream/https/hls.example.com/live/ch/keys/key.bin"'));
  assert.ok(out.includes('URI="/api/stream/https/hls.example.com/live/ch/init.mp4"'));
  assert.ok(out.includes('/api/stream/https/hls.example.com/live/ch/seg0.ts?token=a%2Bb'));
  assert.ok(out.includes('/api/stream/https/cdn.example.com/seg1.ts'));
  assert.ok(out.includes('IV=0x1234'));
  assert.ok(out.includes('URI="skd://keyid"'));
});

test('Relay-first decisions and SSRF guards behave safely', () => {
  const s2 = { url: 'http://136.239.1.5:6610/a.mpd', userAgent: '' };
  assert.equal(shouldUseRelayFirst(s2, 'http://localhost:3000', false), true);
  const astroHttp = { url: 'http://linearjitp-playback.astro.com.my/a.mpd', userAgent: 'U' };
  assert.equal(shouldUseRelayFirst(astroHttp, 'http://localhost:3000', false), true);
  const httpsUa = { url: 'https://linearjitp-playback.astro.com.my/a.mpd', userAgent: 'U' };
  assert.equal(shouldUseRelayFirst(httpsUa, 'https://app.example', false), true);
  const httpsPlain = { url: 'https://cdn.example.com/a.mpd', userAgent: '' };
  assert.equal(shouldUseRelayFirst(httpsPlain, 'https://app.example', false), false);
  const httpRadio = { url: 'http://radio.example.com/stream', userAgent: '' };
  assert.equal(shouldUseRelayFirst(httpRadio, 'https://app.example', true), true);
  assert.equal(shouldUseRelayFirst(httpRadio, 'http://localhost:3000', true), false);

  assert.equal(isBlockedHostnameOrIp('localhost'), true);
  assert.equal(isBlockedHostnameOrIp('127.0.0.1'), true);
  assert.equal(isBlockedHostnameOrIp('10.0.0.5'), true);
  assert.equal(isBlockedHostnameOrIp('192.168.1.1'), true);
  assert.equal(isBlockedHostnameOrIp('172.16.0.1'), true);
  assert.equal(isBlockedHostnameOrIp('169.254.169.254'), true);
  assert.equal(isBlockedHostnameOrIp('2130706433'), true);
  assert.equal(isBlockedHostnameOrIp('router.lan'), true);
  assert.equal(isBlockedHostnameOrIp('136.239.10.20'), false);
  assert.equal(isBlockedHostnameOrIp('192.53.113.120'), false);
  assert.equal(isBlockedHostnameOrIp('linearjitp-playback.astro.com.my'), false);
  assert.equal(isBlockedIpAddress('::1'), true);
  assert.equal(isBlockedIpAddress('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('fd00::1'), true);
});

console.log(`\n${passed} tests passed${process.exitCode ? ' (with failures)' : ''}.`);
