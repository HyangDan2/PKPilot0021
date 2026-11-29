import { describe, expect, it } from 'vitest';
import { clampMaxJobs, defaultConfig, isAllowedReadPath, isSafeFileName, isWritableOutputPath, safeMediaName } from '../../companion/src/config';

const config = defaultConfig({
  outputRoots: ['/tmp/ljoma-out'],
  tempDir: '/tmp/ljoma-tmp',
});

describe('companion path policy (D-04)', () => {
  it('accepts a plain file name and refuses separators', () => {
    expect(isSafeFileName('song.mp3')).toBe(true);
    expect(isSafeFileName('내 노래 01.flac')).toBe(true);
    expect(isSafeFileName('../song.mp3')).toBe(false);
    expect(isSafeFileName('folder/song.mp3')).toBe(false);
    expect(isSafeFileName('c:\\songs\\a.mp3')).toBe(false);
    expect(isSafeFileName('')).toBe(false);
  });

  it('reduces a traversal name to a bare name that cannot leave the media folder', () => {
    expect(safeMediaName('../../etc/passwd')).toBe('passwd');
    expect(safeMediaName('folder/song.mp3')).toBe('song.mp3');
    expect(safeMediaName('..')).toBeNull();
    expect(safeMediaName('/')).toBeNull();
    expect(safeMediaName('a\u0000b.mp3')).toBeNull();
  });

  it('writes only inside configured roots and never into system folders', () => {
    expect(isWritableOutputPath('/tmp/ljoma-out/render', config).ok).toBe(true);
    expect(isWritableOutputPath('/etc', config).ok).toBe(false);
    expect(isWritableOutputPath('/tmp/elsewhere', config).ok).toBe(false);
    expect(isWritableOutputPath('relative', config).ok).toBe(false);
  });

  it('reads a reused mix only from scratch space or an export root', () => {
    expect(isAllowedReadPath('/tmp/ljoma-tmp/job_1/mix.wav', config).ok).toBe(true);
    expect(isAllowedReadPath('/tmp/ljoma-out/segments/mix.wav', config).ok).toBe(true);
    expect(isAllowedReadPath('/etc/shadow', config).ok).toBe(false);
    expect(isAllowedReadPath('/home/someone/private.wav', config).ok).toBe(false);
    expect(isAllowedReadPath('mix.wav', config).ok).toBe(false);
    expect(isAllowedReadPath('/tmp/ljoma-tmp/../../etc/passwd', config).ok).toBe(false);
  });

  it('keeps the concurrent job count a whole number between 1 and 4', () => {
    expect(clampMaxJobs('2')).toBe(2);
    expect(clampMaxJobs('0')).toBe(1);
    expect(clampMaxJobs('-3')).toBe(1);
    expect(clampMaxJobs('99')).toBe(4);
    expect(clampMaxJobs('abc')).toBe(1);
    expect(clampMaxJobs(undefined)).toBe(1);
  });
});
