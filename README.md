# AJ's TV — Graphite Sage (Web / PWA / Mobile)

A cross-platform **Light / Dark "Graphite Sage"** live TV & radio OTT application built with pure **HTML5, CSS3, and Vanilla JavaScript (ES Modules)** — **no build step**, with [Shaka Player 4.11](https://shaka-project.github.io/shaka-player/) for DASH + **ClearKey DRM** and `hls.js` / native HLS playback.

## Run Locally

ES modules require HTTP(S) (`file://` blocks module imports). Start the included zero-dependency dev server (Node 18+):

```bash
npm start
# Or choose a port:
PORT=8080 npm start
```

Open `http://localhost:3000/` — `index.html` shows the animated CRT splash, collects the playlist, caches it, and immediately redirects to `home.html`.

Run parser/EPG unit tests:

```bash
npm test
```

## Playlist & EPG Source

The app is preconfigured with `https://raw.githubusercontent.com/ryansnetcafe/ott-playlist/refs/heads/main/ryansnetcafe.m3u` (stored as XOR-encoded bytes in `js/m3u-source.js`, never a plaintext URL literal). `npm start`, Vercel (`/api/playlist`, `/api/epg`), and `proxy/cloudflare-worker.js` all serve this playlist by default — **no environment variables are required**. The built-in proxy also fetches and merges every `url-tvg` XMLTV feed declared in the M3U header (skipping unavailable feeds), solving EPG CORS and gzip compression. If the upstream playlist is unreachable, the app falls back to the last cached playlist and finally a small demo playlist so every screen still works.

To point the app at a different playlist, choose one of two methods:

### Option A — Server-side Proxy (Recommended; URL never exposed to browser)

1. Set `M3U_URL` (and optionally `EPG_URL` and `ALLOWED_ORIGIN`) as environment variables on your host to override the default playlist:
   - **Local**: `M3U_URL="https://..." EPG_URL="https://..." npm start`
   - **Vercel**: import this repo (framework preset: **Other**, no build command, output directory `./`). The files `api/playlist.js` and `api/epg.js` are automatically deployed as serverless functions. Add `M3U_URL` / `EPG_URL` in **Vercel → Settings → Environment Variables**.
   - **Cloudflare Workers**: paste `proxy/cloudflare-worker.js` into a Worker (or deploy with Wrangler). Add `M3U_URL` / `EPG_URL` variables if overriding the built-in playlist. In `js/m3u-source.js`, set `EXTRA_PROXY_ENDPOINTS = ['https://your-worker.workers.dev']` (or `PROXY_ENDPOINT`) so the browser fetches through it.
2. The proxy fetches the M3U server-side, strips raw `group-title` values, renames folders sequentially to `Stream 1`, `Stream 2`, … with **no gaps**, parses ClearKey keys and headers, and returns compact JSON with an `epgUrl` pointing to `/api/epg` (solving EPG CORS and hiding source URLs).

### Option B — XOR-Obfuscated M3U URL (Client-side static hosting)

Stores only XOR-encoded byte arrays in `js/m3u-source.js` (no plaintext URL string literal in code):

```bash
node scripts/encode-url.mjs "https://provider.example/playlist.m3u" --write
```

To clear it: `node scripts/encode-url.mjs --clear --write`.

*Note*: XOR hides the URL from casual source inspection, but a determined user can still see network requests in DevTools. Use **Option A** if source hiding from DevTools is required. Also note direct browser fetches of an M3U require the provider to allow CORS; when using `/api/playlist` the browser only talks to the same-origin proxy.

### Folder Mapping (`FOLDER_NAME_MAP` / `mapM3UFolder`)

- `js/m3u-parser.js` exports `FOLDER_NAME_MAP` (default `{}` → automatic `Stream 1`, `Stream 2`, …) and `mapM3UFolder(rawGroup, state)` / `parseM3U(text)`.
- Numbering is **sequential and gap-free** for every playlist parse: removing or adding folders in your M3U renumbers `Stream 1..N` without gaps.
- Raw provider group names are **never** stored on channel objects or in `localStorage`.

## Settings & Storage

| Key | Purpose |
| --- | --- |
| `ryansnetcafe_theme` | `'light'` or `'dark'` manual override (unset = follow OS `prefers-color-scheme`) |
| `ryansnetcafe_playlist` | Cached `{ channels, updatedAt, epgUrl, epgUrls, source, sourceKey }` (stale/demo caches are refreshed automatically) |
| `ryansnetcafe_favorites` | JSON array of favorite channel IDs |
| `ryansnetcafe_last_channel` | Raw string ID of last active channel |
| `ryansnetcafe_settings` | `{ quality: 'auto', resumeLast: true, lowLatency: true, autoReload: true }` |

- **Auto-Reload Playlist** (ON by default): controls whether the splash reloads the M3U from source on startup or uses the cached playlist.
- **Clear Cache**: removes cached playlist and EPG only (preserves theme, favorites, and playback preferences).
- **Clear Favorites**: empties the bookmark list.

## Stream Notes & DRM

- **ClearKey** (`.mpd` + `#KODIPROP:inputstream.adaptive.license_type=org.w3.clearkey` / `clearkey` and `license_key=keyId:key`) is played by Shaka Player using `drm: { clearKeys: { [keyId]: key } }`. ClearKey JSON objects, single-quoted dicts (`{'kid':'key'}`), and base64-encoded KIDs/keys are also supported.
- **HLS** (`.m3u8`) uses Shaka Player, falling back to `hls.js` and then native `<video>` HLS (iOS Safari).
- Custom HTTP `User-Agent` / `Referer` (`#EXTVLCOPT:http-user-agent` or `|User-Agent=...`) cannot be injected by browsers for direct media playback — providers that strictly enforce them require a media-aware proxy.
- Radio streams render an animated visualizer stage (no `"AUDIO"` label) with full transport controls.
- **Mixed content**: some streams in the live playlist use `http://` URLs. These play on `http://localhost` but are blocked by browsers when the app is hosted over `https://`; HTTPS streams (including the ClearKey DASH and radio channels) work on both.

## PWA & Capacitor Packaging (Android / iOS)

The app includes `manifest.webmanifest`, `sw.js`, `assets/icon-192.png`, `assets/icon-512.png`, and `assets/apple-touch-icon.png` with `viewport-fit=cover`, `env(safe-area-inset-*)` padding, `100dvh` layout, `playsinline` video attributes, and 44px+ touch targets.

To wrap with [Capacitor](https://capacitorjs.com/):

1. `npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios`
2. `npx cap init "Live OTT" "com.example.liveott" --web-dir .` (use a subfolder or move static files if you prefer not to copy `scripts/` and `api/`).
3. `npx cap add android && npx cap add ios`
4. `npx cap sync` and open in Android Studio / Xcode.
   - In native Capacitor (`https://localhost` origin), there is no `/api/playlist` server route — configure a deployed Cloudflare/Vercel proxy in `EXTRA_PROXY_ENDPOINTS` in `js/m3u-source.js` so the app fetches your playlist and EPG over HTTPS.

## File Overview

- `index.html` — Splash screen (animated CRT icon + progress card → `window.location.replace('home.html')`)
- `home.html` — Channel lineup + video stage + Now Playing card
- `whats-on.html` — Current + next 4 EPG schedule (`WHAT’S ON`)
- `favorites.html` — Bookmarked channels grid + floating pill nav
- `settings.html` — About modal, Appearance, Playback Preferences, Saved Data & App Info
- `css/{tokens,base,components}.css` — Graphite Sage design tokens, base styles, components
- `js/*` — Modular ES modules for theme, storage, parser, EPG, player, icons, UI, and each page
- `api/*` — Vercel serverless proxy functions (`/api/playlist`, `/api/epg`)
- `proxy/cloudflare-worker.js` — Standalone Cloudflare Worker proxy
- `scripts/serve.mjs` — Local static + API dev server
- `scripts/encode-url.mjs` — XOR playlist URL encoder CLI
- `scripts/test.mjs` — Unit tests
