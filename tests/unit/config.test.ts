import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../../companion/src/config';

/**
 * Companion configuration from the environment.
 *
 * The origin list is the one that bit us: `:` is the path separator on this
 * platform, and every origin contains one (`http://host:port`), so splitting on
 * `:` silently cut the list apart and every Studio origin was refused.
 */

describe('companion config — LJOMA_ORIGINS', () => {
  it('splits a comma-separated origin list without cutting the ports off', () => {
    const before = process.env.LJOMA_ORIGINS;
    process.env.LJOMA_ORIGINS = 'http://127.0.0.1:4197,http://localhost:4197';
    try {
      expect(defaultConfig().allowedOrigins).toEqual(['http://127.0.0.1:4197', 'http://localhost:4197']);
    } finally {
      if (before === undefined) delete process.env.LJOMA_ORIGINS;
      else process.env.LJOMA_ORIGINS = before;
    }
  });

  it('accepts whitespace-separated entries and drops a trailing slash', () => {
    const before = process.env.LJOMA_ORIGINS;
    process.env.LJOMA_ORIGINS = 'http://127.0.0.1:4177/  https://hyangdan2.github.io';
    try {
      expect(defaultConfig().allowedOrigins).toEqual(['http://127.0.0.1:4177', 'https://hyangdan2.github.io']);
    } finally {
      if (before === undefined) delete process.env.LJOMA_ORIGINS;
      else process.env.LJOMA_ORIGINS = before;
    }
  });

  it('keeps the built-in origins when the variable is unset', () => {
    const before = process.env.LJOMA_ORIGINS;
    delete process.env.LJOMA_ORIGINS;
    try {
      const origins = defaultConfig().allowedOrigins;
      expect(origins).toContain('http://127.0.0.1:5173');
      expect(origins).toContain('https://hyangdan2.github.io');
    } finally {
      if (before !== undefined) process.env.LJOMA_ORIGINS = before;
    }
  });
});
