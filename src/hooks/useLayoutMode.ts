import { useEffect, useState } from 'react';

/**
 * Layout classes the Studio supports.
 *
 * `desktop` keeps the shipping three-panel editor untouched. `tablet` keeps the
 * preview and the bottom dock but moves the side panels into drawers, and
 * `mobile` is the single-column preview-first shell with a bottom tab bar.
 */
export type LayoutMode = 'desktop' | 'tablet' | 'mobile';

export const DESKTOP_QUERY = '(min-width: 1200px)';
export const TABLET_QUERY = '(min-width: 768px)';
/** A phone on its side is wide but short — it keeps the phone shell (WO-03). */
export const LANDSCAPE_PHONE_QUERY = '(max-height: 520px)';

/** The layout class for the current window, read without React. */
export function readLayoutMode(): LayoutMode {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'desktop';
  if (window.innerHeight <= 520 && window.innerWidth < 1000) return 'mobile';
  if (window.matchMedia(DESKTOP_QUERY).matches) return 'desktop';
  if (window.matchMedia(TABLET_QUERY).matches) return 'tablet';
  return 'mobile';
}

/** True when the screen is a phone-sized window (the mobile shell). */
export function isMobileViewport(): boolean {
  return readLayoutMode() === 'mobile';
}

/** Re-renders when the window crosses a layout breakpoint or is rotated. */
export function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(() => readLayoutMode());

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const desktop = window.matchMedia(DESKTOP_QUERY);
    const tablet = window.matchMedia(TABLET_QUERY);
    const shortScreen = window.matchMedia(LANDSCAPE_PHONE_QUERY);
    const update = () => setMode(readLayoutMode());
    update();
    // Safari before 14 only has addListener; both are harmless to prefer.
    desktop.addEventListener?.('change', update);
    tablet.addEventListener?.('change', update);
    shortScreen.addEventListener?.('change', update);
    window.addEventListener('orientationchange', update);
    window.addEventListener('resize', update);
    return () => {
      desktop.removeEventListener?.('change', update);
      tablet.removeEventListener?.('change', update);
      shortScreen.removeEventListener?.('change', update);
      window.removeEventListener('orientationchange', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return mode;
}
