/**
 * WO-02 — theme mode.
 *
 * The Studio ships two themes: the original midnight studio (`dark`) and a
 * daylight studio (`light`). The mode is a pure CSS concern — it flips
 * `data-theme` on `<html>` and every surface colour comes from a custom
 * property — so the preview canvas, the frame renderer and the exported video
 * never see it.
 */

export type ThemeMode = 'dark' | 'light';

export const THEME_KEY = 'ljoma.theme';
export const DEFAULT_THEME: ThemeMode = 'dark';

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'dark' || value === 'light';
}

/** Stored preference, else the OS preference, else midnight. */
export function readTheme(): ThemeMode {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (isThemeMode(stored)) return stored;
  } catch {
    /* private mode */
  }
  try {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) return 'light';
  } catch {
    /* no matchMedia */
  }
  return DEFAULT_THEME;
}

/** Applies the mode to the document; `color-scheme` keeps native controls in step. */
export function applyTheme(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#f3f4fb' : '#080b14');
}

export function saveTheme(theme: ThemeMode): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* private mode */
  }
}

export function nextTheme(theme: ThemeMode): ThemeMode {
  return theme === 'dark' ? 'light' : 'dark';
}
