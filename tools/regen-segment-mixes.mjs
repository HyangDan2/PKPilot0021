#!/usr/bin/env node
/**
 * Regenerates the per-segment mixes for already-recorded segments and stores
 * their paths on the segment records, so the join step can concatenate PCM.
 *
 *   node tools/regen-segment-mixes.mjs --name baseline-30min [--limit 6]
 */

import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { ensureDir, run } from './qa-lib.mjs';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-phase-c-qa'));
const name = readArg('name', 'baseline-30min');
const ceiling = Number(readArg('seconds', '300'));
const perfDir = path.join(out, 'performance');
const statePath = path.join(perfDir, 'performance.json');
const state = JSON.parse(await readFile(statePath, 'utf8'));
const parts = state.segments?.[name]?.parts ?? [];
if (!parts.length) throw new Error(`no segments for ${name}`);
const project = path.join(out, 'fixtures-long', name.startsWith('accept') ? 'project-60-long.ljoma.json' : 'project-30-long.ljoma.json');
const media = path.join(out, 'fixtures-long', 'media');
const mixDir = await ensureDir(path.join(perfDir, 'mix'));

const limitIndex = readArg('only');
for (const part of parts) {
  if (limitIndex !== undefined && String(part.index) !== String(limitIndex)) continue;
  const target = path.join(mixDir, `${name}-part${String(part.index + 1).padStart(2, '0')}.wav`);
  if (!existsSync(target)) {
    const result = await run(process.execPath, ['companion/dist/companion.mjs', 'mix', '--project', project, '--media', media, '--out', target, '--from', String(part.from), '--to', String(part.to)], { cwd: process.cwd() });
    if (result.code !== 0) throw new Error(result.stderr.slice(-300));
  }
  part.mixPath = target;
  console.log(`part ${part.index} → ${path.basename(target)}`);
  await writeFile(statePath, JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2));
}
console.log(JSON.stringify({ parts: parts.length, withMix: parts.filter((part) => part.mixPath).length, ceiling }));
