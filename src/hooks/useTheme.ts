import { useCallback, useEffect, useState } from 'react';
import { applyTheme, nextTheme, readTheme, saveTheme, type ThemeMode } from '../core/theme';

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
      if (event.key !== 'ljoma.theme') return;
      const next = readTheme();
      setThemeState(next);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    saveTheme(next);
    applyTheme(next);
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((current) => {
      const next = nextTheme(current);
      saveTheme(next);
      applyTheme(next);
      return next;
    });
  }, []);

  return { theme, setTheme, toggleTheme };
}
