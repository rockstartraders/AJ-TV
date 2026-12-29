/* ==========================================================================
   Shared Inline SVG Icons, CRT TV Brand Mark & Logo Fallbacks
   ========================================================================== */

let crtInstanceCounter = 0;

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Classic rabbit-ear CRT television icon (viewBox 0 0 100 100).
 * Adapts to Light/Dark themes via currentColor and CSS custom properties.
 */
export function crtTvSVG({ size = 36, className = 'crt-icon', animated = false, label = '' } = {}) {
  crtInstanceCounter += 1;
  const clipId = `crt-screen-clip-${crtInstanceCounter}`;
  const sizeAttr = size ? ` width="${size}" height="${size}"` : '';
  const aria = label
    ? `role="img" aria-label="${escapeXml(label)}"`
    : 'aria-hidden="true" focusable="false"';

  const scan = animated
    ? `<g clip-path="url(#${clipId})"><rect x="16" y="46" width="56" height="4" rx="2" fill="var(--primary)" opacity="0.38" class="crt-anim-scan"/></g>`
    : '';

  const markup = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"${sizeAttr} class="${className}" ${aria}>
  ${animated ? `<defs><clipPath id="${clipId}"><rect x="18" y="40" width="52" height="38" rx="10"/></clipPath></defs>` : ''}
  <g class="${animated ? 'crt-anim-body' : ''}">
    <!-- Antennas -->
    <g class="${animated ? 'crt-anim-antenna-l' : ''}">
      <line x1="50" y1="33" x2="27" y2="10" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
      <circle cx="26" cy="9" r="3.4" fill="var(--primary)"/>
    </g>
    <g class="${animated ? 'crt-anim-antenna-r' : ''}">
      <line x1="50" y1="33" x2="73" y2="10" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
      <circle cx="74" cy="9" r="3.4" fill="var(--primary)"/>
    </g>
    <!-- Feet -->
    <line x1="25" y1="85" x2="20" y2="92" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>
    <line x1="75" y1="85" x2="80" y2="92" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>
    <!-- Antenna base -->
    <rect x="40" y="28" width="20" height="7" rx="3.5" fill="currentColor"/>
    <!-- Cabinet -->
    <rect x="10" y="33" width="80" height="53" rx="13" fill="var(--bg)" stroke="currentColor" stroke-width="4.2"/>
    <!-- Screen bezel -->
    <rect x="18" y="40" width="52" height="38" rx="10" class="crt-screen-fill ${animated ? 'crt-anim-screen' : ''}"/>
    <rect x="18" y="40" width="52" height="38" rx="10" fill="none" stroke="currentColor" stroke-width="3.4"/>
    ${scan}
    <!-- Subtle screen highlight curve -->
    <path d="M28 52 Q44 47 60 52" fill="none" stroke="var(--primary)" stroke-width="2.6" stroke-linecap="round" opacity="0.7"/>
    <!-- Dials & speaker detail -->
    <circle cx="79" cy="49" r="4.4" fill="var(--bg)" stroke="currentColor" stroke-width="2.8"/>
    <line x1="79" y1="49" x2="81.4" y2="46.6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    <circle cx="79" cy="63" r="3.6" fill="none" stroke="var(--primary)" stroke-width="2.6"/>
    <line x1="75" y1="72" x2="83" y2="72" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" opacity="0.65"/>
  </g>
</svg>`;

  return markup
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Inline replacement for the visible word "TV" inside Settings copy.
 * - Visually renders ONLY the inline CRT TV SVG.
 * - Screen readers announce "TV" via role="img" aria-label.
 * - textContent includes "TV" while innerText excludes it (hidden span).
 */
export function tvWordHTML() {
  return `<span class="tv-word" role="img" aria-label="TV">${crtTvSVG({ size: null, className: 'crt-inline' })}<span hidden>TV</span></span>`;
}

const PATHS = {
  back: '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
  search:
    '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  bookmark: '<path d="M6 4.8A1.8 1.8 0 0 1 7.8 3h8.4A1.8 1.8 0 0 1 18 4.8V21l-6-3.8L6 21Z"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  calendar:
    '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="M8 14h3M13 14h3"/>',
  settings:
    '<path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  home:
    '<path d="m3 10.5 9-7.5 9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/><path d="M9.5 21v-6h5v6"/>',
  play: '<path d="M7 4.8v14.4a.8.8 0 0 0 1.22.68l11.3-7.2a.8.8 0 0 0 0-1.36l-11.3-7.2A.8.8 0 0 0 7 4.8Z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6.5" y="4.5" width="4" height="15" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.5" y="4.5" width="4" height="15" rx="1.2" fill="currentColor" stroke="none"/>',
  volume: '<path d="M11 5 6 9H3.5A1.5 1.5 0 0 0 2 10.5v3A1.5 1.5 0 0 0 3.5 15H6l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9.2 9.2 0 0 1 0 13"/>',
  mute: '<path d="M11 5 6 9H3.5A1.5 1.5 0 0 0 2 10.5v3A1.5 1.5 0 0 0 3.5 15H6l5 4V5Z"/><path d="m16 9 5 6M21 9l-5 6"/>',
  fullscreen: '<path d="M8 3.5H4.5A1 1 0 0 0 3.5 4.5V8"/><path d="M16 3.5h3.5a1 1 0 0 1 1 1V8"/><path d="M8 20.5H4.5a1 1 0 0 1-1-1V16"/><path d="M16 20.5h3.5a1 1 0 0 0 1-1V16"/>',
  fullscreenExit: '<path d="M3.5 8H8V3.5"/><path d="M20.5 8H16V3.5"/><path d="M3.5 16H8v4.5"/><path d="M20.5 16H16v4.5"/>',
  chevronRight: '<path d="m9 6 6 6-6 6"/>',
  chevronLeft: '<path d="m15 6-6 6 6 6"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  menu: '<line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/>',
  close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  share: '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/>',
  plusSquare: '<rect x="3" y="3" width="18" height="18" rx="4"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/>',
  moon: '<path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>',
  radio: '<rect x="3" y="7" width="18" height="13" rx="3"/><path d="m7 7 9-4"/><circle cx="8" cy="13.5" r="2"/><path d="M13 12h5M13 15h3"/>',
};

export function icon(name, className = '') {
  const body = PATHS[name] || PATHS.calendar;
  const cls = className ? ` class="${className}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"${cls} aria-hidden="true" focusable="false">${body}</svg>`;
}

/* --------------------------------------------------------------------------
   Clean Channel Logo Fallback (monogram initials — never channel numbers)
   -------------------------------------------------------------------------- */

const FALLBACK_PALETTES = [
  ['#E2F4EB', '#006C49'],
  ['#E6F3F1', '#006B5C'],
  ['#E8EEF2', '#2C4A52'],
  ['#EDF0E8', '#3D5A3A'],
  ['#E9E8F5', '#464279'],
  ['#F2ECE4', '#6B4E2A'],
];

export function logoFallbackDataUri(name = 'Channel') {
  const lettersOnly = String(name)
    .normalize('NFKD')
    .replace(/[^a-zA-Z\s]/g, ' ')
    .trim();
  const words = lettersOnly.split(/\s+/).filter(Boolean);
  let initials = 'TV';
  if (words.length >= 2) {
    initials = (words[0][0] + words[1][0]).toUpperCase();
  } else if (words.length === 1) {
    initials = words[0].slice(0, 2).toUpperCase();
  }

  let hash = 0;
  for (let i = 0; i < String(name).length; i++) {
    hash = (hash * 31 + String(name).charCodeAt(i)) >>> 0;
  }
  const [bg, fg] = FALLBACK_PALETTES[hash % FALLBACK_PALETTES.length];

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="20" fill="${bg}"/><text x="48" y="55" text-anchor="middle" dominant-baseline="central" font-family="Plus Jakarta Sans, Inter, Arial, sans-serif" font-size="34" font-weight="700" fill="${fg}">${escapeXml(initials)}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function handleLogoError(event) {
  const img = event.currentTarget || event.target;
  if (!img || img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  img.src = logoFallbackDataUri(img.dataset.channelName || img.alt || 'Channel');
}

export function wireLogoImages(root = document) {
  root.querySelectorAll('img[data-logo-fallback]:not([data-logo-bound])').forEach((img) => {
    img.dataset.logoBound = '1';
    img.addEventListener('error', handleLogoError);
    // If the image already failed before JS bound the handler (cached failure).
    if (img.complete && img.naturalWidth === 0 && img.src) {
      handleLogoError({ currentTarget: img });
    }
  });
}
