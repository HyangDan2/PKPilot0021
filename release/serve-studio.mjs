#!/usr/bin/env node
/**
 * SONALUX Studio static server (distribution launcher helper).
 *
 * The Studio is a static build; without Electron it needs something to serve
 * `studio/` over http://127.0.0.1 so the browser can load modules and talk to
 * the companion on the same machine. This serves exactly one folder on loopback
 * and nothing else.
 *
 *   node release/serve-studio.mjs [--root studio] [--port 4177]
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};

const root = path.resolve(here, '..', arg('root', 'studio'));
const port = Number(arg('port', '4177'));
const BASE = '/PKPilot0021/';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (url.pathname === '/' || url.pathname === '') {
    response.writeHead(302, { location: BASE }).end();
    return;
  }
  const relative = url.pathname.startsWith(BASE) ? url.pathname.slice(BASE.length) : url.pathname.replace(/^\//, '');
  const file = path.resolve(root, decodeURIComponent(relative || 'index.html'));
  if (!file.startsWith(root)) {
    response.writeHead(403).end('forbidden');
    return;
  }
  try {
    const info = await stat(file).catch(() => null);
    const target = !info || info.isDirectory() ? path.join(root, 'index.html') : file;
    const body = await readFile(target);
    response.writeHead(200, {
      'content-type': MIME[path.extname(target)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    response.end(body);
  } catch {
    response.writeHead(404).end('not found');
  }
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`SONALUX Studio: http://127.0.0.1:${port}${BASE}\n`);
});
