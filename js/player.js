/* ==========================================================================
   Video / Audio Playback Engine
   - Shaka Player 4.11 for DASH (.mpd) + ClearKey DRM and HLS (.m3u8)
   - hls.js / native <video> fallbacks (native HLS on iOS Safari, direct audio)
   - Transport controls, quality selector, live buffer bar, retry overlay
   ========================================================================== */

import { getSettings, getPlaylistCache, normalizeQuality } from './store.js';
import { STREAM_PROXY_ENDPOINT, CF_STREAM_PROXY_ENDPOINT } from './m3u-source.js';
import { buildRelayUrl, shouldUseRelayFirst } from './stream-relay.js';
import { icon, logoFallbackDataUri } from './icons.js';

const FULLSCREEN_AUTOHIDE_MS = 3000;

const SHAKA_CDN =
  'https://cdnjs.cloudflare.com/ajax/libs/shaka-player/4.11.0/shaka-player.compiled.js';

export function ensureShakaLoaded(timeoutMs = 6000) {
  if (typeof window !== 'undefined' && window.shaka) {
    return Promise.resolve(window.shaka);
  }
  if (typeof document === 'undefined') return Promise.resolve(null);

  return new Promise((resolve) => {
    const existing = document.querySelector(`script[src*="shaka-player"]`);
    const deadline = Date.now() + timeoutMs;

    const check = () => {
      if (window.shaka) {
        resolve(window.shaka);
        return;
      }
      if (Date.now() >= deadline) {
        resolve(null);
        return;
      }
      setTimeout(check, 120);
    };

    if (!existing) {
      const s = document.createElement('script');
      s.src = SHAKA_CDN;
      s.async = true;
      s.onerror = () => resolve(null);
      document.head.appendChild(s);
    }
    check();
  });
}

function cleanPath(url) {
  try {
    return new URL(url, location.href).pathname.toLowerCase();
  } catch {
    return String(url || '').toLowerCase().split('?')[0];
  }
}

function isDashUrl(url) {
  return cleanPath(url).endsWith('.mpd');
}

function isHlsUrl(url) {
  const p = cleanPath(url);
  return p.endsWith('.m3u8') || p.endsWith('.m3u');
}

function looksLikeAudioUrl(url) {
  const raw = String(url || '').toLowerCase();
  return (
    /\.(mp3|aac|ogg|oga|opus|wav|flac|m4a)(\?|$)/.test(raw) ||
    /-(aac|mp3)(\?|$)/.test(raw)
  );
}

function isIosDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export class PlayerController {
  constructor({ video, stage, els }) {
    this.video = video;
    this.stage = stage;
    this.els = els;

    this.shakaPlayer = null;
    this.hls = null;
    this.currentChannel = null;
    this.loadId = 0;
    this.polyfillsInstalled = false;
    this.preferredQuality = normalizeQuality(getSettings().quality);
    this.userPaused = false;
    this.isBuffering = false;
    this.destroyed = false;
    this.watchdogTimer = null;
    this.bufferTimer = null;
    this.shakaErrorGraceTimer = null;
    this.controlsAutoHideTimer = null;
    this.controlsHidden = false;
    this.nativeFullscreenActive = false;
    this.orientationLocked = false;
    this._orientLockTimers = new Set();
    this.nativeLoadManaged = false;
    this._suppressStageClick = false;
    this._suppressClickTimer = null;
    this.fsCleanup = [];
    this.onStateCallbacks = new Set();

    this._bindDomEvents();
    this._bindVideoEvents();
    this._bindFullscreenAutoHide();
  }

  _getCustomRelayBase() {
    try {
      const v = String(getSettings().streamRelayUrl || '').trim();
      if (!v) return '';
      const u = new URL(v, location.origin);
      const cleanPath = u.pathname.replace(/\/+$/, '') || '/api/stream';
      return u.origin === location.origin ? cleanPath : `${u.origin}${cleanPath}`;
    } catch {
      return '';
    }
  }

  _getRelayBase() {
    try {
      const custom = this._getCustomRelayBase();
      if (custom) return custom;
      const cached = getPlaylistCache();
      const raw = (cached && cached.streamBase) || STREAM_PROXY_ENDPOINT || '/api/stream';
      const u = new URL(raw, location.origin);
      const cleanPath = u.pathname.replace(/\/+$/, '') || '/api/stream';
      return u.origin === location.origin ? cleanPath : `${u.origin}${cleanPath}`;
    } catch {
      return '/api/stream';
    }
  }

  _buildRelayUrl(channel, targetUrl = channel?.url, basePathOverride = '') {
    const target = String(targetUrl || '');
    const isHttp = target.toLowerCase().startsWith('http://');
    const needsHeaderRelay = Boolean(channel?.userAgent || channel?.referrer);
    const custom = this._getCustomRelayBase();
    // For https streams that need UA/Referer relay, prefer Cloudflare Worker
    // (Vercel relay can be geo-blocked by some providers). For http/mixed-content
    // streams, use the default relay (Vercel/local) which can reach non-standard ports.
    // A user-configured relay URL overrides the automatic choice.
    const useCf = !custom && !basePathOverride && !isHttp && needsHeaderRelay && /^https?:\/\//i.test(String(CF_STREAM_PROXY_ENDPOINT || ''));
    const basePath = basePathOverride || (custom || (useCf ? CF_STREAM_PROXY_ENDPOINT : this._getRelayBase()));
    const rel = buildRelayUrl(targetUrl, {
      userAgent: channel?.userAgent || '',
      referrer: channel?.referrer || '',
      basePath,
    });
    return rel.startsWith('/') && typeof location !== 'undefined' ? location.origin + rel : rel;
  }

  _isRelayUrl(url) {
    const base = this._getRelayBase();
    return Boolean(url && (url.startsWith(base) || url.includes('/api/stream/') || url.includes('/stream/http/') || url.includes('/stream/https/')));
  }

  _buildCandidates(channel, isProgressive) {
    const direct = channel.url;
    const origin = typeof location !== 'undefined' ? location.origin : '';
    let relayUrl = '';
    try {
      relayUrl = this._buildRelayUrl(channel, direct);
    } catch {
      return [direct];
    }
    let relayFirst = false;
    try {
      relayFirst = shouldUseRelayFirst(channel, origin, isProgressive);
    } catch {
      relayFirst = false;
    }
    if (relayFirst) {
      // Progressive http:// audio on plain http:// page can also try direct last.
      if (isProgressive && origin.startsWith('http:')) return [relayUrl, direct];
      // https streams: try relay first but fall back to alternates.
      // Hosted relays may be geo-blocked (e.g. Astro blocks some regions).
      try {
        const u = new URL(direct);
        if (u.protocol === 'https:') {
          const out = [relayUrl];
          const needsHeaderRelay = Boolean(channel?.userAgent || channel?.referrer);
          if (needsHeaderRelay) {
            try {
              const vercelRelay = this._buildRelayUrl(channel, direct, this._getRelayBase());
              if (vercelRelay && !out.includes(vercelRelay)) out.push(vercelRelay);
            } catch {}
          }
          if (!out.includes(direct)) out.push(direct);
          return out;
        }
      } catch {}
      return [relayUrl];
    }
    return direct === relayUrl ? [direct] : [direct, relayUrl];
  }

  onStateChange(cb) {
    this.onStateCallbacks.add(cb);
    return () => this.onStateCallbacks.delete(cb);
  }

  _emitState() {
    for (const cb of this.onStateCallbacks) cb(this);
  }

  _bindDomEvents() {
    const { playBtn, muteBtn, volumeSlider, qualitySelect, fullscreenBtn, retryBtn, bufferHit } =
      this.els;

    playBtn?.addEventListener('click', () => this.togglePlay());
    muteBtn?.addEventListener('click', () => this.toggleMute());

    volumeSlider?.addEventListener('input', () => {
      const value = Number(volumeSlider.value);
      this.video.muted = value <= 0;
      this.video.volume = Math.min(1, Math.max(0, value));
    });

    qualitySelect?.addEventListener('change', () => {
      this.setQuality(qualitySelect.value);
    });

    fullscreenBtn?.addEventListener('click', () => this.toggleFullscreen());

    retryBtn?.addEventListener('click', () => {
      if (this.currentChannel) this.load(this.currentChannel);
    });

    bufferHit?.addEventListener('click', (event) => {
      this._seekBufferBar(event);
    });

    this.video.addEventListener('click', (event) => {
      if (event.defaultPrevented) return;
      this.togglePlay();
    });
  }

  _bindVideoEvents() {
    const v = this.video;
    const syncPlaybackUi = () => this._updatePlayPauseIcon();
    const syncVolumeUi = () => this._updateVolumeUi();

    v.addEventListener('play', () => {
      this.userPaused = false;
      this._hideError();
      this._resetControlsAndSchedule();
      syncPlaybackUi();
    });
    v.addEventListener('pause', syncPlaybackUi);
    v.addEventListener('ended', syncPlaybackUi);
    v.addEventListener('volumechange', syncVolumeUi);
    v.addEventListener('loadedmetadata', () => {
      this._checkAudioOnly();
      this._clearWatchdog();
      if (!this.userPaused) this.safePlay();
    });
    v.addEventListener('canplay', () => {
      this._hideSpinner();
      this._clearWatchdog();
      this._checkAudioOnly();
    });
    v.addEventListener('playing', () => {
      this._hideSpinner();
      this._clearWatchdog();
      syncPlaybackUi();
    });
    v.addEventListener('waiting', () => {
      if (!v.paused) this._showSpinner();
    });
    v.addEventListener('error', () => {
      if (this.shakaPlayer || this.hls || this.nativeLoadManaged) return; // Managed by loaders/fallbacks.
      if (v.getAttribute('src') && !v.ended) {
        this._clearWatchdog();
        this._hideSpinner();
        this._showError('This stream is currently unavailable.');
      }
    });

    this.bufferTimer = setInterval(() => this._updateBufferBar(), 350);
  }

  async _getShaka() {
    if (typeof window === 'undefined') return null;
    if (!window.shaka) {
      await ensureShakaLoaded(5000);
    }
    const shaka = window.shaka;
    if (!shaka) return null;
    if (!this.polyfillsInstalled) {
      shaka.polyfill.installAll();
      this.polyfillsInstalled = true;
    }
    if (shaka.Player && !shaka.Player.isBrowserSupported()) {
      return null;
    }
    return shaka;
  }

  async load(channel) {
    if (!channel || this.destroyed) return;
    const loadId = ++this.loadId;
    this.currentChannel = channel;
    this.userPaused = false;

    this._hideError();
    this._showSpinner();
    this._populateQualityOptions(['auto'], 'auto');
    this._resetControlsAndSchedule();

    // Audio hint from URL (also verified via loadedmetadata videoWidth)
    const audioHint = looksLikeAudioUrl(channel.url);
    if (this.els.audioStage) {
      this.els.audioStage.hidden = !audioHint;
      if (this.els.audioLogo) {
        this.els.audioLogo.src = channel.logo || logoFallbackDataUri(channel.name);
        this.els.audioLogo.dataset.fallbackApplied = '0';
        this.els.audioLogo.onerror = () => {
          this.els.audioLogo.onerror = null;
          this.els.audioLogo.src = logoFallbackDataUri(channel.name);
        };
      }
    }

    this._clearWatchdog();
    await this._teardownEngines();
    if (loadId !== this.loadId || this.destroyed) return;

    const settings = getSettings();
    this.preferredQuality = normalizeQuality(settings.quality);
    this._armWatchdog(28000, loadId);

    const url = channel.url;
    const dash = isDashUrl(url);
    const hls = isHlsUrl(url);
    const candidates = this._buildCandidates(channel, !dash && !hls);

    const prepareNextCandidate = async () => {
      this._hideError();
      this._showSpinner();
      await this._teardownEngines();
      if (loadId !== this.loadId || this.destroyed) return false;
      this._armWatchdog(28000, loadId);
      return true;
    };

    if (dash) {
      for (let i = 0; i < candidates.length; i++) {
        if (loadId !== this.loadId || this.destroyed) return;
        if (i > 0 && !(await prepareNextCandidate())) return;
        const ok = await this._loadWithShaka(channel, loadId, candidates[i]);
        if (loadId !== this.loadId || this.destroyed) return;
        if (ok) return;
      }
      this._failPlayback();
      return;
    }

    if (hls) {
      // On iPhones/iPads without MSE, native HLS playback is required for inline playback.
      const nativeHlsPreferred =
        isIosDevice() &&
        typeof window !== 'undefined' &&
        !window.ManagedMediaSource &&
        Boolean(this.video.canPlayType('application/vnd.apple.mpegurl'));

      if (nativeHlsPreferred) {
        for (let i = 0; i < candidates.length; i++) {
          if (loadId !== this.loadId || this.destroyed) return;
          if (i > 0) {
            this._hideError();
            this._showSpinner();
          }
          const okNative = await this._loadNative(channel, loadId, false, candidates[i]);
          if (loadId !== this.loadId || this.destroyed) return;
          if (okNative) return;
        }
        this._failPlayback();
        return;
      }

      for (let i = 0; i < candidates.length; i++) {
        if (loadId !== this.loadId || this.destroyed) return;
        if (i > 0 && !(await prepareNextCandidate())) return;

        const okShaka = await this._loadWithShaka(channel, loadId, candidates[i]);
        if (loadId !== this.loadId || this.destroyed) return;
        if (okShaka) return;

        await this._teardownEngines();
        if (loadId !== this.loadId || this.destroyed) return;
        this._armWatchdog(20000, loadId);

        const okHlsJs = await this._loadWithHlsJs(channel, loadId, candidates[i]);
        if (loadId !== this.loadId || this.destroyed) return;
        if (okHlsJs) return;

        await this._teardownEngines();
        if (loadId !== this.loadId || this.destroyed) return;
        this._armWatchdog(18000, loadId);

        const okNative = await this._loadNative(channel, loadId, false, candidates[i]);
        if (loadId !== this.loadId || this.destroyed) return;
        if (okNative) return;
      }
      this._failPlayback();
      return;
    }

    // Direct audio / progressive media stream
    for (let i = 0; i < candidates.length; i++) {
      if (loadId !== this.loadId || this.destroyed) return;
      if (i > 0) {
        this._hideError();
        this._showSpinner();
        this._armWatchdog(20000, loadId);
      }
      const ok = await this._loadNative(channel, loadId, true, candidates[i]);
      if (loadId !== this.loadId || this.destroyed) return;
      if (ok) return;
    }
    this._failPlayback();
  }

  async _teardownEngines() {
    this._clearWatchdog();
    this.nativeLoadManaged = false;
    if (this.shakaErrorGraceTimer) {
      clearTimeout(this.shakaErrorGraceTimer);
      this.shakaErrorGraceTimer = null;
    }

    if (this.shakaPlayer) {
      const p = this.shakaPlayer;
      this.shakaPlayer = null;
      try {
        await p.destroy();
      } catch {
        // ignore teardown errors
      }
    }

    if (this.hls) {
      try {
        this.hls.destroy();
      } catch {
        // ignore
      }
      this.hls = null;
    }

    try {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    } catch {
      // ignore
    }
  }

  async _loadWithShaka(channel, loadId, sourceUrl = channel.url) {
    const shaka = await this._getShaka();
    if (!shaka || loadId !== this.loadId || this.destroyed) return false;

    try {
      const player = new shaka.Player();
      this.shakaPlayer = player;

      const settings = getSettings();
      const retry = { maxAttempts: 4, baseDelay: 800, backoffFactor: 1.6, fuzzFactor: 0.4 };
      // Note: these IPTV origins publish standard live DASH (Broadpeak / Converge / etc.)
      // with multi-second segments and suggestedPresentationDelay, NOT chunked LL-DASH.
      // Forcing Shaka's lowLatencyMode=true makes it seek onto an unfinished live segment
      // and stall after a few frames. Keep lowLatencyMode off and instead honor the
      // Low Latency preference through slightly leaner (but segment-safe) buffer goals.
      const config = {
        streaming: {
          lowLatencyMode: false,
          // Segments on IPTV DASH are commonly 2–8s; keep rebufferingGoal >= 1 segment.
          rebufferingGoal: settings.lowLatency ? 10 : 16,
          bufferingGoal: settings.lowLatency ? 28 : 42,
          bufferBehind: 30,
          retryParameters: retry,
        },
        manifest: {
          retryParameters: retry,
        },
        abr: {
          enabled: normalizeQuality(settings.quality) === 'auto',
        },
      };

      if (
        channel.clearKey &&
        channel.clearKey.keyId &&
        channel.clearKey.key
      ) {
        config.drm = {
          clearKeys: {
            [channel.clearKey.keyId]: channel.clearKey.key,
          },
        };
      }

      player.configure(config);

      // Forward custom User-Agent / Referer on relay requests (segments, live manifest refreshes).
      const netEngine = player.getNetworkingEngine && player.getNetworkingEngine();
      if (netEngine && (channel.userAgent || channel.referrer)) {
        netEngine.registerRequestFilter((_type, request) => {
          const uri = (request.uris && request.uris[0]) || '';
          if (this._isRelayUrl(uri)) {
            if (channel.userAgent) request.headers['X-Relay-UA'] = channel.userAgent;
            if (channel.referrer) request.headers['X-Relay-Ref'] = channel.referrer;
          }
        });
      }

      player.addEventListener('error', (event) => {
        if (loadId !== this.loadId || this.destroyed) return;
        const detail = event.detail;
        // Only surface critical runtime errors to the retry overlay.
        const isCritical =
          detail &&
          (detail.severity === 2 ||
            (shaka.util &&
              shaka.util.Error &&
              shaka.util.Error.Severity &&
              detail.severity === shaka.util.Error.Severity.CRITICAL));
        if (!isCritical || this.video.ended) return;

        // Let Shaka's retry logic recover transient segment failures while frames are flowing.
        if (this.video.readyState >= 2 && !this.video.paused) {
          if (this.shakaErrorGraceTimer) clearTimeout(this.shakaErrorGraceTimer);
          this.shakaErrorGraceTimer = setTimeout(() => {
            this.shakaErrorGraceTimer = null;
            if (loadId !== this.loadId || this.destroyed) return;
            const stalled =
              this.video.readyState < 2 || (this.video.paused && !this.userPaused && !this.video.ended);
            if (stalled) {
              this._hideSpinner();
              this._showError('Playback was interrupted by a stream error.');
            }
          }, 6000);
          return;
        }

        this._hideSpinner();
        this._showError('Playback was interrupted by a stream error.');
      });

      await player.attach(this.video);
      if (loadId !== this.loadId || this.destroyed) return false;

      await player.load(sourceUrl);
      if (loadId !== this.loadId || this.destroyed) return false;

      this._applyQualityToShaka(this.preferredQuality);
      this._refreshShakaQualityOptions();
      this._hideSpinner();
      if (!this.userPaused) await this.safePlay();
      return true;
    } catch (err) {
      if (loadId !== this.loadId || this.destroyed) return false;
      // Clean up failed Shaka instance before trying fallback.
      if (this.shakaPlayer) {
        try {
          await this.shakaPlayer.destroy();
        } catch {
          // ignore
        }
        this.shakaPlayer = null;
      }
      return false;
    }
  }

  async _loadWithHlsJs(channel, loadId, sourceUrl = channel.url) {
    if (typeof window === 'undefined' || !window.Hls || !window.Hls.isSupported()) {
      return false;
    }

    return new Promise((resolve) => {
      const Hls = window.Hls;
      const settings = getSettings();
      const hlsConfig = {
        lowLatencyMode: Boolean(settings.lowLatency),
        enableWorker: true,
      };
      if (channel.userAgent || channel.referrer) {
        hlsConfig.xhrSetup = (xhr, url) => {
          if (url && this._isRelayUrl(url)) {
            try {
              if (channel.userAgent) xhr.setRequestHeader('X-Relay-UA', channel.userAgent);
              if (channel.referrer) xhr.setRequestHeader('X-Relay-Ref', channel.referrer);
            } catch {
              // ignore header setup errors
            }
          }
        };
      }
      const hls = new Hls(hlsConfig);
      this.hls = hls;
      let settled = false;

      const finish = (value) => {
        if (settled || loadId !== this.loadId) return;
        settled = true;
        resolve(value);
      };

      hls.on(Hls.Events.MANIFEST_PARSED, async (_evt, data) => {
        if (loadId !== this.loadId) return;
        this._refreshHlsQualityOptions(hls, data.levels || []);
        this._applyQualityToHls(this.preferredQuality);
        this._hideSpinner();
        if (!this.userPaused) await this.safePlay();
        finish(true);
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (loadId !== this.loadId || !data) return;
        if (data.fatal) {
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !settled) {
            finish(false);
          } else if (!settled) {
            finish(false);
          } else {
            // Try recovering once on media error, otherwise show retry overlay.
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              try {
                hls.recoverMediaError();
                return;
              } catch {
                // fall through
              }
            }
            this._hideSpinner();
            this._showError('This stream is currently unavailable.');
          }
        }
      });

      try {
        hls.loadSource(sourceUrl);
        hls.attachMedia(this.video);
      } catch {
        finish(false);
      }

      setTimeout(() => finish(false), 14000);
    });
  }

  _loadNative(channel, loadId, allowAudioOnly, sourceUrl = channel.url) {
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const v = this.video;
      this.nativeLoadManaged = true;

      const cleanup = () => {
        if (timer) clearTimeout(timer);
        v.removeEventListener('loadedmetadata', onMeta);
        v.removeEventListener('canplay', onCanPlay);
        v.removeEventListener('error', onErr);
      };

      const finish = (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        // Keep nativeLoadManaged true while src stays active so global video error
        // listener never races with fallback attempts; cleared in _teardownEngines.
        if (value && loadId === this.loadId) {
          this._populateQualityOptions(['auto'], 'auto');
          this._clearWatchdog();
          this._hideSpinner();
          this._hideError();
          this._checkAudioOnly();
          if (!this.userPaused) this.safePlay();
        } else if (loadId !== this.loadId) {
          this.nativeLoadManaged = false;
        }
        resolve(value);
      };

      const onMeta = () => finish(true);
      const onCanPlay = () => finish(true);
      const onErr = () => finish(false);

      v.addEventListener('loadedmetadata', onMeta);
      v.addEventListener('canplay', onCanPlay);
      v.addEventListener('error', onErr);

      try {
        v.src = sourceUrl;
        v.load();
      } catch {
        finish(false);
        return;
      }

      if (allowAudioOnly && looksLikeAudioUrl(channel.url)) {
        this._checkAudioOnly();
      }

      timer = setTimeout(() => {
        if (!settled) finish(v.readyState >= 2);
      }, 12000);
    });
  }

  _failPlayback() {
    this._clearWatchdog();
    this._hideSpinner();
    this._showError('Unable to play this stream right now.');
  }

  _armWatchdog(ms = 22000, loadId = this.loadId) {
    this._clearWatchdog();
    this.watchdogTimer = setTimeout(() => {
      if (loadId !== this.loadId || this.destroyed) return;
      const overlayVisible = this.els.errorOverlay ? !this.els.errorOverlay.hidden : false;
      if (!overlayVisible && this.video.readyState < 2 && !this.userPaused) {
        this._hideSpinner();
        this._showError('This stream is taking too long to respond.');
      }
    }, ms);
  }

  _clearWatchdog() {
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  _applyQualityToShaka(quality) {
    if (!this.shakaPlayer) return;
    const normalized = normalizeQuality(quality);
    this.preferredQuality = normalized;

    try {
      if (normalized === 'auto') {
        this.shakaPlayer.configure({
          abr: { enabled: true },
          restrictions: { minHeight: 0, maxHeight: Number.MAX_SAFE_INTEGER },
        });
        return;
      }

      const targetHeight = Number(normalized);
      const tracks = this.shakaPlayer.getVariantTracks() || [];
      const exact = tracks
        .filter((t) => Number(t.height) === targetHeight)
        .sort((a, b) => (a.bandwidth || 0) - (b.bandwidth || 0));

      if (exact.length > 0) {
        this.shakaPlayer.configure({ abr: { enabled: false }, restrictions: {} });
        this.shakaPlayer.selectVariantTrack(exact[exact.length - 1], true);
      } else {
        // Cap ABR at requested height if exact rendition is unavailable.
        this.shakaPlayer.configure({
          abr: { enabled: true },
          restrictions: { maxHeight: targetHeight },
        });
      }
    } catch {
      // Ignore variant switching race errors.
    }
  }

  _applyQualityToHls(quality) {
    if (!this.hls) return;
    const normalized = normalizeQuality(quality);
    this.preferredQuality = normalized;
    if (normalized === 'auto') {
      this.hls.currentLevel = -1;
      return;
    }
    const target = Number(normalized);
    const levels = this.hls.levels || [];
    const idx = levels.findIndex((l) => Number(l.height) === target);
    this.hls.currentLevel = idx >= 0 ? idx : -1;
  }

  setQuality(value) {
    const normalized = normalizeQuality(value);
    this.preferredQuality = normalized;

    if (this.shakaPlayer) {
      this._applyQualityToShaka(normalized);
    } else if (this.hls) {
      this._applyQualityToHls(normalized);
    }
    if (this.els.qualitySelect) {
      this.els.qualitySelect.value = normalized;
    }
  }

  _populateQualityOptions(values, selected) {
    const select = this.els.qualitySelect;
    if (!select) return;
    select.innerHTML = '';
    for (const val of values) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = val === 'auto' ? 'Auto' : `${val}p`;
      select.appendChild(opt);
    }
    select.value = values.includes(selected) ? selected : 'auto';
  }

  _refreshShakaQualityOptions() {
    if (!this.shakaPlayer) return;
    const tracks = this.shakaPlayer.getVariantTracks() || [];
    const heights = [...new Set(tracks.map((t) => Number(t.height)).filter((h) => h >= 144))]
      .sort((a, b) => b - a)
      .map(String);

    const options = ['auto', ...heights];
    const selected = options.includes(this.preferredQuality) ? this.preferredQuality : 'auto';
    this._populateQualityOptions(options, selected);
  }

  _refreshHlsQualityOptions(hls, levels) {
    const heights = [...new Set(levels.map((l) => Number(l.height)).filter((h) => h >= 144))].sort(
      (a, b) => b - a
    );
    const options = ['auto', ...heights.map(String)];
    const selected = options.includes(this.preferredQuality) ? this.preferredQuality : 'auto';
    this._populateQualityOptions(options, selected);
  }

  async safePlay() {
    if (!this.currentChannel || this.destroyed) return;
    try {
      await this.video.play();
    } catch (err) {
      if (err && err.name === 'NotAllowedError') {
        // Browser autoplay policy blocked sound — retry muted so live preview plays inline.
        try {
          this.video.muted = true;
          await this.video.play();
        } catch {
          this.userPaused = true;
          this._updatePlayPauseIcon();
        }
      }
      this._hideSpinner();
    }
  }

  togglePlay() {
    if (!this.video) return;
    if (this.video.paused || this.video.ended) {
      this.userPaused = false;
      this.safePlay();
    } else {
      this.userPaused = true;
      this.video.pause();
    }
    this._updatePlayPauseIcon();
  }

  toggleMute() {
    this.video.muted = !this.video.muted;
    if (!this.video.muted && this.video.volume === 0) {
      this.video.volume = 0.6;
    }
    this._updateVolumeUi();
  }

  async toggleFullscreen() {
    const target = this.stage || this.video;
    const doc = document;
    const isFull = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);

    try {
      if (isFull) {
        this._unlockOrientation();
        if (doc.exitFullscreen) await doc.exitFullscreen();
        else if (doc.webkitExitFullscreen) doc.webkitExitFullscreen();
      } else {
        try {
          if (target.requestFullscreen) {
            await target.requestFullscreen();
          } else if (target.webkitRequestFullscreen) {
            target.webkitRequestFullscreen();
          } else if (this.video.webkitEnterFullscreen) {
            // Last-resort iOS Safari fallback (only when element fullscreen unsupported).
            this.video.webkitEnterFullscreen();
          }
        } catch (err) {
          // Fallback to prefixed / native video fullscreen when standard API is rejected.
          if (target.webkitRequestFullscreen) {
            target.webkitRequestFullscreen();
          } else if (this.video.webkitEnterFullscreen) {
            this.video.webkitEnterFullscreen();
          }
        }
        this._lockLandscapeOrientation();
      }
    } catch {
      // Fullscreen permission denied or unsupported — fail silently.
    }
    this._updateFullscreenIcon();
  }

  _updatePlayPauseIcon() {
    const btn = this.els.playBtn;
    if (!btn) return;
    const playing = !this.video.paused && !this.video.ended;
    btn.innerHTML = icon(playing ? 'pause' : 'play');
    btn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    btn.title = playing ? 'Pause' : 'Play';
  }

  _updateVolumeUi() {
    const v = this.video;
    const { muteBtn, volumeSlider } = this.els;
    const muted = v.muted || v.volume === 0;
    if (muteBtn) {
      muteBtn.innerHTML = icon(muted ? 'mute' : 'volume');
      muteBtn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
      muteBtn.title = muted ? 'Unmute' : 'Mute';
    }
    if (volumeSlider) {
      volumeSlider.value = muted ? '0' : String(v.volume);
    }
  }

  _updateFullscreenIcon() {
    const btn = this.els.fullscreenBtn;
    if (!btn) return;
    const isFull = this._isFullscreen();
    btn.innerHTML = icon(isFull ? 'fullscreenExit' : 'fullscreen');
    btn.setAttribute('aria-label', isFull ? 'Exit fullscreen' : 'Enter fullscreen');
    btn.title = isFull ? 'Exit fullscreen' : 'Fullscreen';
  }

  /* ------------------------------------------------------------------------
     Fullscreen Auto-Hide Controls (seek/buffer bar + transport row)
     - Hides after ~3s idle while playing fullscreen
     - Reappears on mouse hover/move (desktop) or touch/tap (mobile & tablet)
     - Stays visible when paused or when the retry overlay is shown
     ------------------------------------------------------------------------ */

  _isFullscreen() {
    if (typeof document === 'undefined') return false;
    return Boolean(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      this.nativeFullscreenActive ||
      (this.video && this.video.webkitDisplayingFullscreen)
    );
  }

  _shouldLockLandscape() {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    try {
      if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
    } catch {
      // ignore media query errors
    }
    const ua = navigator.userAgent || '';
    if (/Android|iPhone|iPad|iPod/i.test(ua)) return true;
    if (/Mobile/i.test(ua) && !/Windows NT/i.test(ua)) return true;
    return (navigator.maxTouchPoints || 0) > 0 && Math.min(window.innerWidth, window.innerHeight) < 900;
  }

  _clearOrientLockTimers() {
    for (const t of this._orientLockTimers) clearTimeout(t);
    this._orientLockTimers.clear();
  }

  _lockLandscapeOrientation() {
    if (!this._shouldLockLandscape() || !this._isFullscreen()) return;
    const so = window.screen && window.screen.orientation;
    if (!so || typeof so.lock !== 'function') return;
    if (this.orientationLocked && String(so.type || '').startsWith('landscape')) return;

    this._clearOrientLockTimers();
    // Android Chrome can reject with AbortError while the fullscreen enter transition
    // is still settling, so retry briefly while still fullscreen.
    const delays = [0, 200, 600];
    delays.forEach((delay, i) => {
      let timer = null;
      const run = async () => {
        if (timer !== null) this._orientLockTimers.delete(timer);
        if (!this._isFullscreen() || this.destroyed) return;
        if (this.orientationLocked && String(so.type || '').startsWith('landscape')) return;
        try {
          await so.lock('landscape');
          this.orientationLocked = true;
          if (!this._isFullscreen() || this.destroyed) this._unlockOrientation();
        } catch {
          // Ignore rejection (unsupported on iOS / user gesture required / transition busy).
          if (i === delays.length - 1) this._clearOrientLockTimers();
        }
      };
      if (delay === 0) {
        run();
      } else {
        timer = setTimeout(run, delay);
        this._orientLockTimers.add(timer);
      }
    });
  }

  _unlockOrientation() {
    this._clearOrientLockTimers();
    if (!this.orientationLocked) return;
    this.orientationLocked = false;
    try {
      const so = window.screen && window.screen.orientation;
      if (so && typeof so.unlock === 'function') so.unlock();
    } catch {
      // ignore unsupported unlock
    }
  }

  _clearControlsHideTimer() {
    if (this.controlsAutoHideTimer) {
      clearTimeout(this.controlsAutoHideTimer);
      this.controlsAutoHideTimer = null;
    }
  }

  _showControlsNow() {
    this.controlsHidden = false;
    if (this.stage) this.stage.classList.remove('is-controls-hidden');
  }

  _scheduleControlsHide(delay = FULLSCREEN_AUTOHIDE_MS) {
    this._clearControlsHideTimer();
    if (!this._isFullscreen()) return;
    this.controlsAutoHideTimer = setTimeout(() => {
      this.controlsAutoHideTimer = null;
      this._maybeHideControls();
    }, delay);
  }

  _resetControlsAndSchedule() {
    this._showControlsNow();
    if (this._isFullscreen()) this._scheduleControlsHide();
  }

  _maybeHideControls() {
    if (!this._isFullscreen() || this.destroyed) {
      this._showControlsNow();
      return;
    }
    const overlayVisible = this.els.errorOverlay ? !this.els.errorOverlay.hidden : false;
    if (this.video.paused || this.video.ended || overlayVisible) return;

    this.controlsHidden = true;
    if (this.stage) this.stage.classList.add('is-controls-hidden');

    const active = document.activeElement;
    if (active && this.stage && this.stage.contains(active)) {
      try {
        active.blur();
      } catch {
        // ignore blur errors
      }
    }
  }

  _suppressNextStageClick() {
    this._suppressStageClick = true;
    if (this._suppressClickTimer) clearTimeout(this._suppressClickTimer);
    this._suppressClickTimer = setTimeout(() => {
      this._suppressStageClick = false;
      this._suppressClickTimer = null;
    }, 450);
  }

  _bindFullscreenAutoHide() {
    const stage = this.stage;
    if (!stage || typeof document === 'undefined') return;

    const add = (target, type, fn, opts) => {
      if (!target) return;
      target.addEventListener(type, fn, opts);
      this.fsCleanup.push(() => target.removeEventListener(type, fn, opts));
    };

    const syncFsState = () => {
      const full = this._isFullscreen();
      stage.classList.toggle('is-fullscreen', full);
      this._updateFullscreenIcon();
      this._resetControlsAndSchedule();
      if (full) this._lockLandscapeOrientation();
      else this._unlockOrientation();
    };

    add(document, 'fullscreenchange', syncFsState);
    add(document, 'webkitfullscreenchange', syncFsState);
    add(window, 'pagehide', () => this._unlockOrientation());
    add(this.video, 'webkitbeginfullscreen', () => {
      this.nativeFullscreenActive = true;
      syncFsState();
    });
    add(this.video, 'webkitendfullscreen', () => {
      this.nativeFullscreenActive = false;
      syncFsState();
    });

    // Desktop mouse hover / movement (also pen hover).
    add(stage, 'mousemove', () => {
      if (this._isFullscreen()) this._resetControlsAndSchedule();
    });
    add(stage, 'pointermove', (e) => {
      if (this._isFullscreen() && (e.pointerType === 'mouse' || e.pointerType === 'pen')) {
        this._resetControlsAndSchedule();
      }
    });
    add(stage, 'mouseenter', () => {
      if (this._isFullscreen()) this._resetControlsAndSchedule();
    });
    add(stage, 'mouseleave', () => {
      if (this._isFullscreen() && !this.controlsHidden) this._scheduleControlsHide(900);
    });

    // Mobile / tablet touch: reveal controls (and never hide them while paused).
    add(
      stage,
      'touchstart',
      () => {
        if (!this._isFullscreen()) return;
        const wasHidden = this.controlsHidden;
        this._resetControlsAndSchedule();
        if (wasHidden) this._suppressNextStageClick();
      },
      { passive: true }
    );
    add(
      stage,
      'pointerdown',
      (e) => {
        if (!this._isFullscreen()) return;
        const wasHidden = this.controlsHidden;
        this._resetControlsAndSchedule();
        if (wasHidden && e.pointerType !== 'mouse') this._suppressNextStageClick();
      },
      { passive: true }
    );

    // Capture-phase click gate: a tap that only reveals hidden controls must not
    // also toggle play/pause on the underlying <video>.
    add(
      stage,
      'click',
      (e) => {
        if (!this._suppressStageClick) return;
        this._suppressStageClick = false;
        if (this._suppressClickTimer) {
          clearTimeout(this._suppressClickTimer);
          this._suppressClickTimer = null;
        }
        e.preventDefault();
        e.stopPropagation();
      },
      true
    );

    // Keyboard & focus interactions keep controls reachable.
    add(document, 'keydown', () => {
      if (this._isFullscreen()) this._resetControlsAndSchedule();
    });
    add(stage, 'focusin', () => {
      if (this._isFullscreen()) this._resetControlsAndSchedule();
    });

    const bottomBar = stage.querySelector('.stage-bottom');
    if (bottomBar) {
      add(bottomBar, 'input', () => {
        if (this._isFullscreen()) this._resetControlsAndSchedule();
      });
    }

    // Never auto-hide while paused — user needs Play control accessible.
    add(this.video, 'pause', () => {
      this._clearControlsHideTimer();
      this._showControlsNow();
    });
  }

  _checkAudioOnly() {
    if (!this.els.audioStage) return;
    const isAudio =
      looksLikeAudioUrl(this.currentChannel?.url || '') ||
      (this.video.readyState >= 1 && this.video.videoWidth === 0);
    this.els.audioStage.hidden = !isAudio;
  }

  _updateBufferBar() {
    const fill = this.els.bufferFill;
    if (!fill) return;
    const v = this.video;
    let pct = 0;

    try {
      if (v.seekable && v.seekable.length > 0) {
        const start = v.seekable.start(0);
        const end = v.seekable.end(v.seekable.length - 1);
        if (end > start) {
          pct = ((v.currentTime - start) / (end - start)) * 100;
        }
      } else if (Number.isFinite(v.duration) && v.duration > 0) {
        pct = (v.currentTime / v.duration) * 100;
      } else if (this.shakaPlayer && this.shakaPlayer.seekRange) {
        const range = this.shakaPlayer.seekRange();
        if (range && range.end > range.start) {
          pct = ((v.currentTime - range.start) / (range.end - range.start)) * 100;
        }
      }
    } catch {
      pct = 0;
    }

    fill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
  }

  _seekBufferBar(event) {
    const v = this.video;
    const hit = this.els.bufferHit;
    if (!hit || v.paused) return;

    try {
      let start = 0;
      let end = 0;
      if (v.seekable && v.seekable.length > 0) {
        start = v.seekable.start(0);
        end = v.seekable.end(v.seekable.length - 1);
      } else if (Number.isFinite(v.duration) && v.duration > 0) {
        end = v.duration;
      }
      if (end <= start) return;

      const rect = hit.getBoundingClientRect();
      if (!rect.width) return;
      const fraction = Math.min(0.98, Math.max(0.02, (event.clientX - rect.left) / rect.width));
      v.currentTime = start + fraction * (end - start);
    } catch {
      // Live window not seekable.
    }
  }

  _showSpinner() {
    if (this.els.spinner) this.els.spinner.hidden = false;
    this._emitState();
  }

  _hideSpinner() {
    if (this.els.spinner) this.els.spinner.hidden = true;
    this._emitState();
  }

  _showError(message) {
    if (!this.els.errorOverlay) return;
    this._clearControlsHideTimer();
    this._showControlsNow();
    if (this.els.errorMessage) {
      this.els.errorMessage.textContent =
        message || 'Unable to play this stream right now.';
    }
    this.els.errorOverlay.hidden = false;
    if (this.els.spinner) this.els.spinner.hidden = true;
    this._emitState();
  }

  _hideError() {
    if (this.els.errorOverlay) this.els.errorOverlay.hidden = true;
  }

  async destroy() {
    this.destroyed = true;
    this.loadId++;
    this._clearWatchdog();
    this._clearControlsHideTimer();
    if (this.bufferTimer) clearInterval(this.bufferTimer);
    if (this.shakaErrorGraceTimer) clearTimeout(this.shakaErrorGraceTimer);
    if (this._suppressClickTimer) clearTimeout(this._suppressClickTimer);
    for (const off of this.fsCleanup.splice(0)) {
      try {
        off();
      } catch {
        // ignore cleanup errors
      }
    }
    this._unlockOrientation();
    this._clearOrientLockTimers();
    this._showControlsNow();
    this.stage?.classList.remove('is-fullscreen');
    await this._teardownEngines();
  }
}
