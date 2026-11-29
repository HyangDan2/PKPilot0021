#!/usr/bin/env node
/**
 * RC2 — packaging (deliverable 8).
 *
 * Wraps `tools/qa-package.mjs` with the RC2 defaults, then re-checks the two
 * things a release reader will ask: does the staged tree's SHA256SUMS verify,
 * and what is the zip's own hash?
 *
 *   node tools/rc2/package-rc2.mjs [--out /workspace/downloads/ljoma-rc2-qa]
 */

import path from 'node:path';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const ROOT = path.resolve(new URL('../..', import.meta.url).pathname);
const OUT = path.resolve(readArg('out', '/workspace/downloads/ljoma-rc2-qa'));
const version = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8')).version;

const run = (command, commandArgs) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { cwd: ROOT, stdio: 'inherit', env: process.env });
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${command} ${commandArgs.join(' ')} exited ${code}`))));
  });

await run(process.execPath, [path.join(ROOT, 'tools', 'qa-package.mjs'), '--out', OUT]);

const stage = path.join(OUT, 'release', `ljoma-${version}`);
const sums = await readFile(path.join(stage, 'SHA256SUMS'), 'utf8');
const lines = sums.trim().split('\n');
let bad = 0;
for (const line of lines) {
  const [hash, file] = line.split(/\s{2}/);
  const data = await readFile(path.join(stage, file));
  if (createHash('sha256').update(data).digest('hex') !== hash) {
    bad += 1;
    console.error(`MISMATCH ${file}`);
  }
}
const zip = path.join(OUT, 'release', `ljoma-${version}.zip`);
const zipHash = createHash('sha256').update(await readFile(zip)).digest('hex');
const zipInfo = await stat(zip);
console.log('');
console.log(`version      ${version}`);
console.log(`stage        ${stage}`);
console.log(`SHA256SUMS   ${lines.length} files · ${bad === 0 ? 'all verified' : `${bad} MISMATCH`}`);
console.log(`zip          ${zip}`);
console.log(`zip bytes    ${zipInfo.size}`);
console.log(`zip sha256   ${zipHash}`);
process.exitCode = bad === 0 ? 0 : 1;
