/* ==========================================================================
   Built-in Demo Playlist & Deterministic Demo EPG
   Used only when no serverless proxy or obfuscated M3U URL is reachable, so the
   full UI (ClearKey DRM, HLS, live low-latency DASH, radio, EPG & fallback)
   can be tested immediately out of the box.
   ========================================================================== */

export function getDemoM3UText() {
  return `#EXTM3U
#EXTINF:-1 tvg-id="aurora.cinema" tvg-logo="assets/logos/aurora-cinema.svg" group-title="Cinema & Classics",Aurora Cinema
#KODIPROP:inputstream.adaptive.license_type=org.w3.clearkey
#KODIPROP:inputstream.adaptive.license_key=302f80dd411e4886bca5bb1f8018a024:15b2aaf906ebec6309d40f91289127b8
https://media.axprod.net/TestVectors/Cmaf/protected_1080p_h264_cbcs/manifest.mpd

#EXTINF:-1 tvg-id="lumen.pictures" tvg-logo="assets/logos/lumen-pictures.svg" group-title="Cinema & Classics",Lumen Pictures
#KODIPROP:inputstream.adaptive.license_type=org.w3.clearkey
#KODIPROP:inputstream.adaptive.license_key=9eb4050de44b4802932e27d75083e266:166634c675823c235a4a9446fad52e4d
https://media.axprod.net/TestVectors/v7-MultiDRM-SingleKey/Manifest_1080p_ClearKey.mpd

#EXTINF:-1 tvg-id="cine.meridian" tvg-logo="assets/logos/cine-meridian.svg" group-title="Cinema & Classics",Cine Meridian
#KODIPROP:inputstream.adaptive.license_type=org.w3.clearkey
#KODIPROP:inputstream.adaptive.license_key=feedf00deedeadbeeff0baadf00dd00d:00112233445566778899aabbccddeeff
https://storage.googleapis.com/shaka-demo-assets/angel-one-clearkey/dash.mpd

#EXTINF:-1 tvg-id="velvet.screen" tvg-logo="assets/logos/velvet-screen.svg" group-title="Cinema & Classics",Velvet Screen
https://storage.googleapis.com/shaka-demo-assets/sintel/dash.mpd

#EXTINF:-1 tvg-id="redbull.live" tvg-logo="assets/logos/redbull-live.svg" group-title="Live & Events",Red Bull Live
https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8

#EXTINF:-1 tvg-id="orbit.live" tvg-logo="assets/logos/orbit-live.svg" group-title="Live & Events",Orbit Live
https://cph-p2p-msl.akamaized.net/hls/live/2000341/test/master.m3u8

#EXTINF:-1 tvg-id="summit.live" tvg-logo="assets/logos/summit-live.svg" group-title="Live & Events",Summit Live
https://livesim2.dashif.org/livesim2/chunkdur_1/ato_7/testpic4_8s/Manifest300.mpd

#EXTINF:-1 tvg-id="prism.cinema" tvg-logo="assets/logos/prism-cinema.svg" group-title="Live & Events",Prism Cinema
https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8

#EXTINF:-1 tvg-id="horizon.plus" tvg-logo="assets/logos/horizon-plus.svg" group-title="Live & Events",Horizon Plus
https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8

#EXTINF:-1 tvg-id="groove.lounge" tvg-logo="assets/logos/groove-lounge.svg" group-title="Radio Lounge",Groove Lounge
#EXTVLCOPT:http-user-agent=Mozilla/5.0
https://ice1.somafm.com/groovesalad-128-mp3

#EXTINF:-1 tvg-id="drift.fm" tvg-logo="assets/logos/drift-fm.svg" group-title="Radio Lounge",Drift FM
https://ice1.somafm.com/dronezone-128-mp3

#EXTINF:-1 tvg-id="lush.beats" tvg-logo="assets/logos/lush-beats.svg" group-title="Radio Lounge",Lush Beats
https://ice1.somafm.com/lush-128-mp3
`;
}

// Demo channels intentionally without EPG so What's On fallback is visible.
const DEMO_NO_EPG_IDS = new Set(['horizon-plus', 'lush-beats']);

const DEMO_PROFILES = {
  'aurora-cinema': {
    durations: [90, 120, 60],
    titles: [
      'Midnight in Lisbon',
      'The Glass Horizon',
      'Cinema Masterclass',
      'Northern Lights Tale',
      'Echoes of Autumn',
      'Behind the Lens',
      'The Silent Voyager',
      'Sage & Gold Shorts',
    ],
  },
  'lumen-pictures': {
    durations: [120, 90, 150],
    titles: [
      'Art of Motion',
      'Beyond the Reef',
      'Studio Spotlight',
      'City of Lanterns',
      'Festival Selection',
      'The Long Crossing',
      'Modern Classics',
      'Directors Cut Sessions',
    ],
  },
  'cine-meridian': {
    durations: [60, 90, 120],
    titles: [
      'Angel One Feature',
      'Animated Shorts Hour',
      'Evening Matinee',
      'Storyboard Diaries',
      'Starlit Anthology',
      'Design & Film',
      'Weekend Premiere',
      'Critics Roundtable',
    ],
  },
  'velvet-screen': {
    durations: [60, 90],
    titles: [
      'Sintel Feature',
      'Animation Showcase',
      'Open Film Festival',
      'Frame by Frame',
      'Short Film Collection',
      'Evening Feature',
      'Director Interviews',
      'Classic Cartoons',
    ],
  },
  'redbull-live': {
    durations: [60, 120, 30],
    titles: [
      'Live Mountain Bike Session',
      'Cliff Diving World Series',
      'Freeride Highlights',
      'Street Skate Open',
      'Motorsports Live',
      'Ultra Trail Run',
      'Climbing Masters',
      'Backstage Studio',
    ],
  },
  'orbit-live': {
    durations: [30, 60],
    titles: [
      'Morning Briefing',
      'World Desk Live',
      'Midday Update',
      'Tech & Science Today',
      'Global Markets Report',
      'Evening Bulletin',
      'Weather Watch',
      'Night Desk',
    ],
  },
  'summit-live': {
    durations: [30, 30, 60],
    titles: [
      'Alpine Report',
      'Summit Weather Live',
      'Trail Cam Highlights',
      'Expedition Journal',
      'Peak Conditions',
      'Basecamp Interviews',
      'Sunset Overlook',
      'Night Sky Watch',
    ],
  },
  'prism-cinema': {
    durations: [60, 90, 120],
    titles: [
      'Big Buck Bunny',
      'Animation Marathon',
      'Studio Reels',
      'Creative Coding Live',
      'Open Source Stories',
      'Design Systems Live',
      'Cinema Workshop',
      'Late Night Showcase',
    ],
  },
  'groove-lounge': {
    durations: [60, 120],
    titles: [
      'Groove Salad Morning',
      'Ambient Beats Session',
      'Chillout Café',
      'Afternoon Drift',
      'Sunset Rhythms',
      'Late Lounge Mix',
      'Downtempo Hour',
      'Midnight Groove',
    ],
  },
  'drift-fm': {
    durations: [90, 120],
    titles: [
      'Drone Zone Dawn',
      'Deep Space Ambient',
      'Zero Gravity Mix',
      'Slow Soundscapes',
      'Solar Winds',
      'Lunar Drift',
      'Quiet Nebula',
      'Sleep Transmission',
    ],
  },
};

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generate deterministic full-day programme schedules (tuples [startMs, endMs, title])
 * compatible with the XMLTV EPG cache format. Channels in DEMO_NO_EPG_IDS intentionally
 * receive no entries so the EPG fallback renders for them.
 */
export function buildDemoEpgMap(channels, now = Date.now()) {
  const byChannel = {};
  const dayStartDate = new Date(now);
  dayStartDate.setHours(0, 0, 0, 0);
  const dayStart = dayStartDate.getTime();
  const dayEnd = dayStart + 24 * 60 * 60 * 1000;
  const dayKey = dayStartDate.toDateString();

  for (const ch of channels || []) {
    if (!ch || !ch.id || DEMO_NO_EPG_IDS.has(ch.id)) continue;
    const profile = DEMO_PROFILES[ch.id] || {
      durations: [60, 90],
      titles: [
        'Morning Live',
        'Daily Spotlight',
        'Afternoon Session',
        'Evening Edition',
        'Feature Presentation',
        'Late Show',
      ],
    };

    const rand = mulberry32(hashString(`${ch.id}|${dayKey}`));
    const programmes = [];
    let cursor = dayStart;
    let titleIndex = Math.floor(rand() * profile.titles.length);

    while (cursor < dayEnd) {
      const durMinutes =
        profile.durations[Math.floor(rand() * profile.durations.length)] || 60;
      const end = Math.min(cursor + durMinutes * 60_000, dayEnd + 3 * 60 * 60_000);
      const title = profile.titles[titleIndex % profile.titles.length];
      titleIndex += 1 + Math.floor(rand() * 2);
      programmes.push([cursor, end, title]);
      cursor = end;
    }

    byChannel[ch.id] = programmes;
  }

  return { updatedAt: now, isDemo: true, byChannel };
}

export function isDemoChannelSet(channels) {
  if (!Array.isArray(channels) || channels.length === 0) return false;
  return channels.some((ch) => ch && DEMO_PROFILES[ch.id]);
}
