/* ==========================================================================
   Theme Manager — OS prefers-color-scheme + localStorage override
   Key: ryansnetcafe_theme ('light' | 'dark'; unset follows system)
   ========================================================================== */

const THEME_KEY = 'ryansnetcafe_theme';
const THEME_COLORS = { light: '#FBF8FC', dark: '#131316' };

function getMediaQuery() {
  return window.matchMedia('(prefers-color-scheme: dark)');
}

function readSavedTheme() {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

function updateMetaThemeColor(effective) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', THEME_COLORS[effective] || THEME_COLORS.light);
  }
}

export function applyTheme(preference) {
  const saved = preference !== undefined ? preference : readSavedTheme();
  const prefersDark = getMediaQuery().matches;
  const isDark = saved === 'dark' || (!saved && prefersDark);

  document.documentElement.classList.toggle('dark', isDark);
  const effective = isDark ? 'dark' : 'light';
  updateMetaThemeColor(effective);

  document.dispatchEvent(
    new CustomEvent('themechange', { detail: { theme: effective, preference: saved } })
  );
  return effective;
}

export function setTheme(preference) {
  try {
    if (preference === 'light' || preference === 'dark') {
      localStorage.setItem(THEME_KEY, preference);
    } else {
      localStorage.removeItem(THEME_KEY);
    }
  } catch {
    // Ignore storage quota / privacy-mode errors; still apply for this session.
  }
  return applyTheme(preference === 'light' || preference === 'dark' ? preference : null);
}

export function getEffectiveTheme() {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

export function getSavedTheme() {
  return readSavedTheme();
}

export function initTheme() {
  applyTheme();

  const mq = getMediaQuery();
  const onSystemChange = () => {
    if (!readSavedTheme()) {
      applyTheme(null);
    }
  };

  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onSystemChange);
  } else if (typeof mq.addListener === 'function') {
    mq.addListener(onSystemChange);
  }

  window.addEventListener('storage', (event) => {
    if (event.key === THEME_KEY || event.key === null) {
      applyTheme();
    }
  });
}
