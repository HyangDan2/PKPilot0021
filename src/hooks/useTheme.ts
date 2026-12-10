import { useCallback, useEffect, useState } from 'react';
import { applyTheme, nextTheme, readTheme, saveTheme, THEME_KEY, type ThemeMode } from '../core/theme';

/**
 * Reads the saved theme once, keeps `<html data-theme>` in sync and persists
 * every change. The first paint is handled by the inline boot script in
 * index.html so a reload never flashes the other theme.
 */
export function useTheme(): { theme: ThemeMode; setTheme: (theme: ThemeMode) => void; toggleTheme: () => void } {
  const [theme, setThemeState] = useState<ThemeMode>(() => readTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  // Two tabs of the Studio share one preference; follow the other one.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_KEY && event.key !== null) return;
      const next = readTheme();
      setThemeState(next);
    };
    window.addEventListener('storage', onStorage);
    const onTheme = () => setThemeState(readTheme());
    window.addEventListener('hd2lab:themechange', onTheme);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('hd2lab:themechange', onTheme);
    };
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    saveTheme(next);
    applyTheme(next);
    setThemeState(next);
    window.dispatchEvent(new CustomEvent('hd2lab:themechange', { detail: { theme: next } }));
  }, []);

  const toggleTheme = useCallback(() => setTheme(nextTheme(theme)), [setTheme, theme]);

  return { theme, setTheme, toggleTheme };
}
