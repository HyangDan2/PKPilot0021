#!/usr/bin/env node
/**
 * Phase D — D-07 packaging.
 *
 * Assembles the distribution tree from what was actually built, writes the
 * version file, a dependency notice, a manifest with sizes and SHA-256 hashes,
 * `SHA256SUMS`, and a zip of the whole thing. Nothing here is a stand-in for a
 * build: `studio/` is `vite build` output and `companion/dist/companion.mjs` is
 * the esbuild bundle the QA ran against.
 *
 * Output: <out>/release/sonalux-<version>/ and <out>/release/sonalux-<version>.zip,
 * where the version comes from package.json (one source of truth).
 */

import path from 'node:path';
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const readArg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  const inline = process.argv.find((entry) => entry.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : fallback;
};
const OUT = readArg('out', '/workspace/downloads/ljoma-phase-d-qa');
const VERSION = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
const NAME = `sonalux-${VERSION}`;
const stage = path.join(OUT, 'release', NAME);
const releaseRoot = path.join(OUT, 'release');

const run = (command, args, cwd = root) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk.toString()));
    child.stderr.on('data', (chunk) => (out += chunk.toString()));
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${command} ${args.join(' ')} failed (${code}):\n${out.slice(-1500)}`))));
  });

const sha256 = async (file) => {
  const hash = createHash('sha256');
  hash.update(await readFile(file));
  return hash.digest('hex');
};

const walk = async (dir, base = dir) => {
  const entries = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) entries.push(...(await walk(full, base)));
    else entries.push(path.relative(base, full));
  }
  return entries.sort();
};

// ── 1. build what ships ────────────────────────────────────────────────────
console.log('building Studio and companion…');
await run('npx', ['vite', 'build']);
await run('npm', ['run', 'companion:build']);

// ── 2. staging tree ────────────────────────────────────────────────────────
await rm(stage, { recursive: true, force: true });
await mkdir(stage, { recursive: true });
await cp(path.join(root, 'dist'), path.join(stage, 'studio'), { recursive: true });
await cp(path.join(root, 'companion', 'dist'), path.join(stage, 'companion', 'dist'), { recursive: true });
await cp(path.join(root, 'release', 'serve-studio.mjs'), path.join(stage, 'release', 'serve-studio.mjs'));
await cp(path.join(root, 'release', 'launchers'), path.join(stage, 'release', 'launchers'), { recursive: true });
await chmodLaunchers(path.join(stage, 'release', 'launchers'));
// Root documents: the ones a reader opens first. They carry relative links
// (`./release/…`, `./docs/…`), so they have to sit at the package root.
const rootDocs = ['README.md', 'QUICKSTART.md', 'USER_GUIDE.md', 'RELEASE_NOTES.md', 'THIRD_PARTY_NOTICES.md', 'KNOWN_LIMITATIONS.md'];
for (const doc of rootDocs) {
  const from = path.join(root, doc);
  if (existsSync(from)) await cp(from, path.join(stage, path.basename(doc)));
}
await mkdir(path.join(stage, 'docs'), { recursive: true });
const docs = ['docs/FFMPEG.md', 'docs/ARCHITECTURE.md', 'docs/UPSTREAM.md', 'docs/QA-PHASE-D.md', 'docs/QA-RC2.md', 'docs/QA-FINAL-CLOSURE.md', 'docs/QA-UIUX-FINAL.md', 'docs/QA-V1.0.0-FINAL.md', 'docs/SAMPLE_ASSETS.md', 'docs/VISUALIZER-V2.md', 'docs/CODEX_HANDOFF.md', 'docs/BACKLOG.md'];
for (const doc of docs) {
  const from = path.join(root, doc);
  if (existsSync(from)) await cp(from, path.join(stage, 'docs', path.basename(doc)));
}

await writeFile(path.join(stage, 'VERSION'), `${VERSION}\n`);
await writeFile(
  path.join(stage, 'companion', 'package.json'),
  JSON.stringify(
    {
      name: 'sonalux-companion',
      private: true,
      version: VERSION,
      type: 'module',
      description: 'SONALUX local rendering companion (HD2Lab)',
      engines: { node: '>=20.10' },
      dependencies: { 'skia-canvas': '^4.0.1', ws: '^8.23.1' },
    },
    null,
    2,
  ) + '\n',
);

// ── 3. runtime dependencies (native packages are external to the bundle) ────
console.log('installing companion runtime dependencies…');
await run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'], path.join(stage, 'companion'));

// ── 4. manifest + checksums ────────────────────────────────────────────────
const files = await walk(stage);
const entries = [];
for (const file of files) {
  if (file.includes(`${path.sep}node_modules${path.sep}`) || file.startsWith('node_modules/')) continue;
  const full = path.join(stage, file);
  const info = await stat(full);
  entries.push({ path: file, bytes: info.size, sha256: await sha256(full) });
}
const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const manifest = {
  product: 'SONALUX',
  productId: 'sonalux',
  version: VERSION,
  subtitle: 'Music Visualization Studio',
  slogan: 'Let the music become light.',
  organization: 'HD2Lab',
  builtAt: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  upstream: { repo: 'HyangDan2/PKPilot0016', sha: 'fe9d58ac277dfba2960fcca109ff8f3fcea19f71' },
  dependencies: packageJson.dependencies,
  files: entries,
  fileCount: entries.length,
  totalBytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
  includesRuntimeModules: true,
  entrypoints: {
    studio: 'studio/index.html',
    companion: 'companion/dist/companion.mjs',
    launchers: ['release/launchers/macos/start-ljoma.command', 'release/launchers/macos/start-ljoma.sh', 'release/launchers/windows/start-ljoma.bat', 'release/launchers/windows/start-ljoma.ps1'],
  },
};
await writeFile(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const checksumLines = [];
for (const file of files) {
  if (file === 'SHA256SUMS') continue;
  checksumLines.push(`${await sha256(path.join(stage, file))}  ${file}`);
}
await writeFile(path.join(stage, 'SHA256SUMS'), checksumLines.join('\n') + '\n');

// ── 5. zip ─────────────────────────────────────────────────────────────────
const zipPath = path.join(releaseRoot, `${NAME}.zip`);
await rm(zipPath, { force: true });
const zip = await new Promise((resolve, reject) => {
  const child = spawn('python3', ['-c', `
import os, sys, zipfile
stage = sys.argv[1]; out = sys.argv[2]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for base, dirs, files in os.walk(stage):
        for name in sorted(files):
            full = os.path.join(base, name)
            archive.write(full, os.path.join(os.path.basename(stage), os.path.relpath(full, stage)))
print('zipped')
`, stage, zipPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (chunk) => (out += chunk.toString()));
  child.stderr.on('data', (chunk) => (out += chunk.toString()));
  child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(out.slice(-1000)))));
});
const zipInfo = await stat(zipPath);
const zipHash = await sha256(zipPath);
await writeFile(`${zipPath}.sha256`, `${zipHash}  ${path.basename(zipPath)}\n`);

console.log(JSON.stringify({
  stage,
  files: entries.length,
  bytes: manifest.totalBytes,
  zip: zipPath,
  zipBytes: zipInfo.size,
  zipSha256: zipHash,
  manifest: path.join(stage, 'manifest.json'),
  checksums: path.join(stage, 'SHA256SUMS'),
  studio: (await readdir(path.join(stage, 'studio', 'assets'))).length,
}, null, 2));

async function chmodLaunchers(dir) {
  const { chmod } = await import('node:fs/promises');
  for (const file of await walk(dir)) {
    if (/\.(command|sh)$/.test(file)) await chmod(path.join(dir, file), 0o755);
  }
}
