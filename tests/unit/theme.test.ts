import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_THEME,
  THEME_KEY,
  applyTheme,
  isThemeMode,
  nextTheme,
  readTheme,
  saveTheme,
} from '../../src/core/theme';

/**
 * WO-02 — the theme is a CSS concern with one source of truth in localStorage.
 * These tests pin the parts the UI depends on: the stored value wins, an unknown
 * value falls back, and applying it only touches `<html data-theme>` and
 * `color-scheme` (never the canvas).
 */

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.colorScheme = '';
});

describe('theme mode', () => {
  it('accepts only dark and light', () => {
    expect(isThemeMode('dark')).toBe(true);
    expect(isThemeMode('light')).toBe(true);
    expect(isThemeMode('midnight')).toBe(false);
    expect(isThemeMode(null)).toBe(false);
  });

  it('reads the saved value first', () => {
    localStorage.setItem(THEME_KEY, 'light');
    expect(readTheme()).toBe('light');
    localStorage.setItem(THEME_KEY, 'dark');
    expect(readTheme()).toBe(DEFAULT_THEME);
  });

  it('ignores a value it does not understand', () => {
    localStorage.setItem(THEME_KEY, 'sepia');
    expect(['dark', 'light']).toContain(readTheme());
  });

  it('applies the mode to the document only', () => {
    applyTheme('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    applyTheme('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('persists through saveTheme and survives a reload read', () => {
    saveTheme('light');
    expect(localStorage.getItem(THEME_KEY)).toBe('light');
    expect(readTheme()).toBe('light');
  });

  it('toggles between the two modes', () => {
    expect(nextTheme('dark')).toBe('light');
    expect(nextTheme('light')).toBe('dark');
  });

  it('survives a storage that throws (private mode)', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(() => readTheme()).not.toThrow();
    getItem.mockRestore();
  });
});
