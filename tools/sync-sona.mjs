#!/usr/bin/env node
/**
 * Keeps the vendored SONA copy honest.
 *
 *   node tools/sync-sona.mjs --verify [--checkout <path>]
 *   node tools/sync-sona.mjs --sync <path-to-PKPilot0016-checkout>
 *
 * --verify hashes every vendored file against UPSTREAM_LOCK.json (and, when a
 * checkout is given, against that checkout at the pinned SHA). --sync refuses to
 * copy unless the checkout is exactly at the locked commit, then rewrites the
 * hashes in the lock file.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const lockPath = path.join(root, 'UPSTREAM_LOCK.json');
const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const value = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

function verify(checkout) {
  let failures = 0;
  for (const file of lock.files) {
    const vendored = path.join(root, file.path);
    let actual = '';
    try {
      actual = sha256(readFileSync(vendored));
    } catch {
      console.error(`MISSING  ${file.path}`);
      failures += 1;
      continue;
    }
    if (actual !== file.sha256) {
      console.error(`MODIFIED ${file.path}\n  lock ${file.sha256}\n  disk ${actual}`);
      failures += 1;
    } else {
      console.log(`ok       ${file.path}`);
    }
    if (checkout) {
      const upstream = path.join(checkout, file.upstreamPath);
      const upstreamHash = sha256(readFileSync(upstream));
      if (upstreamHash !== file.sha256) {
        console.error(`DRIFT    ${file.upstreamPath} at ${checkout} does not match the lock (${upstreamHash})`);
        failures += 1;
      }
    }
  }
  if (checkout) {
    const head = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    if (head !== lock.upstream.ref) {
      console.error(`WRONG REF ${checkout} is at ${head}, lock pins ${lock.upstream.ref}`);
      failures += 1;
    } else {
      console.log(`ok       checkout at ${head}`);
    }
  }
  if (failures) {
    console.error(`\n${failures} problem(s). The vendored copy is not clean.`);
    process.exit(1);
  }
  console.log('\nvendored SONA copy matches UPSTREAM_LOCK.json');
}

function sync(checkout) {
  if (!checkout) {
    console.error('usage: node tools/sync-sona.mjs --sync <path-to-PKPilot0016>');
    process.exit(2);
  }
  const head = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (head !== lock.upstream.ref && !has('--force')) {
    console.error(`refusing to sync: checkout is at ${head}, lock pins ${lock.upstream.ref}`);
    console.error('pin a new SHA in UPSTREAM_LOCK.json first, or pass --force.');
    process.exit(3);
  }
  for (const file of lock.files) {
    const source = path.join(checkout, file.upstreamPath);
    const buffer = readFileSync(source);
    writeFileSync(path.join(root, file.path), buffer);
    file.sha256 = sha256(buffer);
    console.log(`synced   ${file.upstreamPath} -> ${file.path}`);
  }
  lock.upstream.ref = head;
  lock.upstream.shortRef = head.slice(0, 7);
  lock.upstream.lockedAt = new Date().toISOString().slice(0, 10);
  writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
  console.log('\nUPSTREAM_LOCK.json updated — run npm test before committing.');
}

if (has('--sync')) sync(value('--sync'));
else verify(value('--checkout'));
