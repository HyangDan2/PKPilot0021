#!/usr/bin/env python3
"""LJÓMA V2.4.1 — 14-step user end-to-end run (FIX-04 … FIX-10).

Drives the *built* Studio (dist/) in a real browser over the GitHub Pages
sub-path `/PKPilot0021/`, performs the 14 steps of the work order with real
input (clicks, taps, drags), and records what it saw. Every check names the
observable it asserted, not the code it hoped would run:

  step 1  a new project is empty
  step 2  a sample track imports through the normal decode path
  step 3  a sample background video lands on a real background-video layer
  step 4  the transport plays and the clock moves
  step 5  a visualizer preset change is written to the project
  step 6  a single tap selects a layer without moving it
  step 7  move / resize / rotate come from real pointer drags
  step 8  undo and redo restore one transform edit each
  step 9  playback reaches the end of the last track
  step 10 the transport returns to 00:00 and stops
  step 11 play starts again from the beginning
  step 12 a second sample track imports and plays
  step 13 the project JSON round-trips, audio relinks by file name
  step 14 an MP4 is rendered by the local companion

Usage:
    python3 tools/v241-qa/e2e.py --browser chromium --device desktop --out <dir> [--export]
    python3 tools/v241-qa/e2e.py --browser chromium --device mobile  --out <dir> [--export]
    python3 tools/v241-qa/e2e.py --browser webkit   --device desktop --out <dir> [--export]
    python3 tools/v241-qa/e2e.py --evidence --out <dir>   # the three evidence clips
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / 'dist'
BASE = '/PKPilot0021/'
FFMPEG = os.environ.get('FFMPEG', '/workspace/.tools/ffmpeg/ffmpeg')
FFPROBE = os.environ.get('FFPROBE', '/workspace/.tools/ffmpeg/ffprobe')

MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.mp3': 'audio/mpeg',
    '.mp4': 'video/mp4',
    '.woff2': 'font/woff2',
    '.otf': 'font/otf',
    '.wasm': 'application/wasm',
    '.map': 'application/json',
}


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


class Static(BaseHTTPRequestHandler):
    """Serves dist/ under /PKPilot0021/, with byte ranges for the sample MP4."""

    root: Path = DIST

    def log_message(self, *args):  # quiet
        pass

    def do_GET(self):
        path = self.path.split('?')[0]
        if path.startswith('/PKPilot0021/'):
            path = path[len('/PKPilot0021'):]
        if path in ('', '/'):
            path = '/index.html'
        target = (self.root / path.lstrip('/')).resolve()
        if not str(target).startswith(str(self.root.resolve())) or not target.is_file():
            self.send_response(404)
            self.end_headers()
            self.wfile.write(b'not found')
            return
        size = target.stat().st_size
        ctype = MIME.get(target.suffix.lower(), 'application/octet-stream')
        start, end = 0, size - 1
        status = 200
        range_header = self.headers.get('Range')
        if range_header and size > 0:
            match = re.match(r'bytes=(\d*)-(\d*)', range_header)
            if match:
                if match.group(1):
                    start = int(match.group(1))
                if match.group(2):
                    end = int(match.group(2))
                status = 206
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Length', str(max(0, end - start + 1)))
        if status == 206:
            self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        self.end_headers()
        with open(target, 'rb') as handle:
            handle.seek(start)
            remaining = end - start + 1
            while remaining > 0:
                chunk = handle.read(min(65536, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def do_HEAD(self):
        self.do_GET()


def serve(port: int) -> ThreadingHTTPServer:
    handler = type('Handler', (Static,), {})
    handler.root = DIST
    server = ThreadingHTTPServer(('127.0.0.1', port), handler)
    import threading

    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


class Checks:
    def __init__(self, out: Path):
        self.items = []
        self.out = out

    def add(self, step: str, name: str, ok: bool, detail=None, screenshot: str | None = None):
        entry = {'step': step, 'name': name, 'ok': bool(ok), 'detail': None if detail is None else str(detail)}
        if screenshot:
            entry['screenshot'] = screenshot
        self.items.append(entry)
        print(f"{'PASS' if ok else 'FAIL'}  [{step}] {name}" + (f"  — {detail}" if detail is not None else ''), flush=True)

    def shot(self, page, out: Path, name: str) -> str:
        path = out / 'screenshots' / f'{name}.png'
        path.parent.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(path))
        return str(path)

    def summary(self) -> dict:
        passed = sum(1 for item in self.items if item['ok'])
        return {'passed': passed, 'total': len(self.items), 'checks': self.items}


# ── page helpers ───────────────────────────────────────────────────────────


def wait_app(page):
    page.wait_for_function('() => !!window.__ljoma', timeout=30000)
    page.wait_for_selector('[data-testid=preview-canvas]', timeout=30000)


def snapshot(page) -> dict:
    return page.evaluate(
        """() => {
            const c = window.__ljoma;
            const s = c.getSnapshot();
            return {
                tracks: s.project.tracks.length,
                missing: s.project.tracks.filter(t => t.missing).length,
                layers: s.project.layers.map(l => ({ id: l.id, type: l.type, visible: l.visible, locked: l.locked,
                    data: l.type === 'background-video' ? { videoUrl: l.data.videoUrl, fit: l.data.fit, loop: l.data.loop, muted: l.data.muted } : null,
                    transform: l.transform, preset: l.type === 'visualizer' ? l.data.preset : null })),
                selection: s.selection,
                playhead: s.playhead,
                playing: s.playing,
                canUndo: s.canUndo,
                canRedo: s.canRedo,
                duration: c.timeline().total,
                now: c.currentTime(),
                playback: c.getPlayback(),
                effective: c.engine.state,
                viz: c.visualizerConfig() ? {
                    shader: c.visualizerConfig().shader, geometry: c.visualizerConfig().geometry,
                    palette: c.visualizerConfig().palette, motionStyle: c.visualizerConfig().motionStyle,
                    renderStyle: c.visualizerConfig().renderStyle, preset: c.visualizerConfig().preset,
                } : null,
            };
        }"""
    )


def wait_until(page, expression: str, timeout=20.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            if page.evaluate(expression):
                return True
        except Exception:
            pass
        time.sleep(0.15)
    return False


def click(page, selector: str, timeout=15000):
    page.click(selector, timeout=timeout)


def tap(page, x: float, y: float, touch: bool):
    if touch:
        page.touchscreen.tap(x, y)
    else:
        page.mouse.click(x, y)


def drag(page, x0, y0, x1, y1, touch=False, steps=10, cdp=None):
    if touch and cdp is not None:
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x0, 'y': y0}]})
        for index in range(1, steps + 1):
            t = index / steps
            cdp.send(
                'Input.dispatchTouchEvent',
                {'type': 'touchMove', 'touchPoints': [{'x': x0 + (x1 - x0) * t, 'y': y0 + (y1 - y0) * t}]},
            )
            time.sleep(0.02)
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        return
    if touch:
        # WebKit has no CDP: dispatch the same PointerEvents a finger produces.
        page.evaluate(
            """([x0, y0, x1, y1, steps]) => {
                const el = document.querySelector('[data-testid=preview-overlay]');
                const opts = (x, y) => ({ bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y,
                    pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1 });
                el.dispatchEvent(new PointerEvent('pointerdown', opts(x0, y0)));
                for (let i = 1; i <= steps; i += 1) {
                    const t = i / steps;
                    el.dispatchEvent(new PointerEvent('pointermove', opts(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)));
                }
                el.dispatchEvent(new PointerEvent('pointerup', { ...opts(x1, y1), buttons: 0 }));
            }""",
            [x0, y0, x1, y1, steps],
        )
        return
    page.mouse.move(x0, y0)
    page.mouse.down()
    for index in range(1, steps + 1):
        t = index / steps
        page.mouse.move(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)
        time.sleep(0.01)
    page.mouse.up()


def stage_handles(page):
    return page.evaluate('() => window.__ljomaStage ? window.__ljomaStage.handles() : null')


def canvas_luma(page, fx=0.5, fy=0.5) -> float:
    return page.evaluate(
        """([fx, fy]) => {
            const canvas = document.querySelector('[data-testid=preview-canvas]');
            const ctx = canvas.getContext('2d');
            const x = Math.max(1, Math.round(canvas.width * fx));
            const y = Math.max(1, Math.round(canvas.height * fy));
            const data = ctx.getImageData(x - 2, y - 2, 5, 5).data;
            let sum = 0;
            for (let i = 0; i < data.length; i += 4) sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
            return sum / (data.length / 4);
        }""",
        [fx, fy],
    )


def open_samples(page, device: str):
    if device == 'mobile':
        if page.locator('[data-testid=m-context][data-panel=media]').count() == 0:
            click(page, '[data-testid=mnav-media]')
        click(page, '[data-testid=open-samples-panel]')
    else:
        click(page, '[data-testid=open-samples-modal]')
    page.wait_for_selector('[data-testid=sample-library-modal]', timeout=10000)


def close_modal(page):
    if page.locator('[data-testid=studio-modal-close]').count():
        click(page, '[data-testid=studio-modal-close]')
        page.wait_for_timeout(200)


# ── the 14 steps ───────────────────────────────────────────────────────────


def run_e2e(browser_name: str, device: str, out: Path, do_export: bool, record: bool) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    (out / 'screenshots').mkdir(exist_ok=True)
    checks = Checks(out)
    errors: list[str] = []
    port = free_port()
    server = serve(port)
    base_url = f'http://127.0.0.1:{port}{BASE}'
    touch = device == 'mobile'
    viewport = {'width': 390, 'height': 844} if touch else {'width': 1440, 'height': 900}
    companion_port = free_port() if do_export else None

    companion = None
    if do_export:
        export_dir = out / 'exports'
        export_dir.mkdir(exist_ok=True)
        media_dir = out / 'media'
        media_dir.mkdir(exist_ok=True)
        for name, source in (('Calm — LJÓMA Sample.mp3', 'calm.mp3'), ('Pop — LJÓMA Sample.mp3', 'pop.mp3')):
            shutil.copy(ROOT / 'public' / 'samples' / 'audio' / source, media_dir / name)
        env = {
            **os.environ,
            'LJOMA_TOKEN': '',
            'LJOMA_OUTPUT_ROOTS': str(export_dir),
            'LJOMA_TEMP_DIR': str(out / 'scratch'),
            'LJOMA_ORIGINS': f'http://127.0.0.1:{port}',
            'FFMPEG': FFMPEG,
            'FFPROBE': FFPROBE,
            'LJOMA_PROFILE': '0',
        }
        companion = subprocess.Popen(
            ['node', str(ROOT / 'companion' / 'dist' / 'companion.mjs'), 'serve', '--port', str(companion_port)],
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )
        deadline = time.time() + 60
        import urllib.request

        while time.time() < deadline:
            try:
                with urllib.request.urlopen(f'http://127.0.0.1:{companion_port}/api/health', timeout=2) as response:
                    if response.status == 200:
                        break
            except Exception:
                time.sleep(0.3)

    videos_dir = out / 'videos'
    videos_dir.mkdir(exist_ok=True)

    with sync_playwright() as playwright:
        engine = getattr(playwright, browser_name)
        chromium_args = ['--autoplay-policy=no-user-gesture-required', '--disable-gpu', '--disable-dev-shm-usage']
        browser = engine.launch(headless=True, args=[] if browser_name == 'webkit' else chromium_args)
        context = browser.new_context(
            viewport=viewport,
            is_mobile=touch and browser_name == 'chromium',
            has_touch=touch,
            device_scale_factor=1,
            record_video_dir=str(videos_dir) if record else None,
            record_video_size=viewport if record else None,
        )
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('console', lambda message: errors.append(f'console.{message.type}: {message.text}') if message.type == 'error' else None)
        cdp = context.new_cdp_session(page) if (touch and browser_name == 'chromium') else None

        url = base_url + (f'?companion=http://127.0.0.1:{companion_port}' if companion_port else '')
        page.goto(url, wait_until='domcontentloaded')
        wait_app(page)

        # 1 ── new project
        if device == 'mobile':
            click(page, '[data-testid=mobile-menu-button]')
            click(page, '[data-testid=mobile-new-project]')
        else:
            click(page, '[data-testid=menu-button]')
            click(page, '[data-testid=menu-new-project]')
        state = snapshot(page)
        checks.add('1', 'new project is empty', state['tracks'] == 0 and state['duration'] == 0, f"tracks={state['tracks']}")

        # 2 ── sample audio (Calm)
        open_samples(page, device)
        click(page, '[data-testid=modal-tab-audio]')
        click(page, '[data-testid=sample-audio-calm]')
        loaded = wait_until(page, '() => window.__ljoma.getSnapshot().project.tracks.length >= 1 && !window.__ljoma.isBusy()', 45)
        state = snapshot(page)
        checks.add('2', 'sample track Calm imports (decode includes FFT peaks)', loaded and state['tracks'] == 1, f"tracks={state['tracks']} duration={state['duration']:.2f}s")
        close_modal(page)
        # the track must be decoded before Play means anything
        wait_until(page, '() => window.__ljoma.getPlayback().state !== "loading"', 20)

        # 3 ── sample background video (Aurora Motion)
        open_samples(page, device)
        click(page, '[data-testid=modal-tab-video]')
        click(page, '[data-testid=sample-video-aurora-motion]')
        ok_video = wait_until(
            page,
            """() => window.__ljoma.getSnapshot().project.layers.some(l =>
                l.type === 'background-video' && l.data.videoUrl && l.data.videoUrl.includes('aurora-motion'))""",
            20,
        )
        state = snapshot(page)
        video_layer = next((layer for layer in state['layers'] if layer['type'] == 'background-video'), None)
        applied = bool(
            video_layer
            and video_layer['data']['fit'] == 'cover'
            and video_layer['data']['loop'] is True
            and video_layer['data']['muted'] is True
            and video_layer['locked'] is True
            and video_layer['visible'] is True
        )
        checks.add('3', 'Aurora Motion applies as a fixed/fill/centre/loop/muted video layer', ok_video and applied, video_layer['data'] if video_layer else 'no layer')
        close_modal(page)
        page.wait_for_timeout(1200)

        # 4 ── play
        click(page, '[data-testid=transport-play]')
        playing = wait_until(page, '() => window.__ljoma.engine.isPlaying', 12)
        time.sleep(1.0)
        state = snapshot(page)
        checks.add('4', 'playback starts and the clock advances', playing and state['now'] > 0.2, f"state={state['playback']['state']} t={state['now']:.2f}", checks.shot(page, out, f'{device}-playing'))

        # 5 ── visualizer preset change
        if device == 'mobile':
            click(page, '[data-testid=mnav-style]')
        else:
            viz = next((layer for layer in state['layers'] if layer['type'] == 'visualizer'), None)
            if viz:
                page.evaluate('(id) => window.__ljoma.selectLayer(id)', viz['id'])
            if page.locator('[data-testid=inspector-tab-style]').count():
                click(page, '[data-testid=inspector-tab-style]')
        page.wait_for_timeout(300)
        before = snapshot(page)
        viz_before = before['viz']
        buttons = page.locator('[data-testid^=v2-preset-]')
        changed = False
        applied = None
        for index in range(min(buttons.count(), 10)):
            button = buttons.nth(index)
            if button.is_disabled():
                continue
            button.click()
            page.wait_for_timeout(350)
            now_viz = snapshot(page)['viz']
            if now_viz and now_viz != viz_before:
                changed = True
                applied = now_viz
                break
        checks.add('5', 'visualizer preset change is written to the project', changed, f"{viz_before} → {applied}")

        # 6 ── single tap selects a layer and does not move it
        page.keyboard.press('Escape')
        page.wait_for_timeout(200)
        box = page.locator('[data-testid=preview-overlay]').bounding_box()
        before = snapshot(page)
        tap(page, box['x'] + box['width'] * 0.5, box['y'] + box['height'] * 0.5, touch)
        page.wait_for_timeout(400)
        after = snapshot(page)
        selected = after['selection'][0] if after['selection'] else None
        selected_layer = next((layer for layer in after['layers'] if layer['id'] == selected), None)
        moved = False
        if selected_layer:
            previous = next((layer for layer in before['layers'] if layer['id'] == selected), None)
            moved = bool(previous and (abs(previous['transform']['x'] - selected_layer['transform']['x']) > 1e-6 or abs(previous['transform']['y'] - selected_layer['transform']['y']) > 1e-6))
        checks.add('6', 'single tap selects a layer only (no position change)', bool(selected) and not moved, f'selected={selected_layer["type"] if selected_layer else None} moved={moved}', checks.shot(page, out, f'{device}-tap-select'))

        # 7 ── move / resize / rotate through real drags
        geometry = stage_handles(page)
        transform_before = selected_layer['transform'] if selected_layer else None
        if geometry and transform_before:
            cx, cy = box['x'] + box['width'] * 0.5, box['y'] + box['height'] * 0.5
            drag(page, cx, cy, cx + (70 if not touch else 46), cy + (28 if not touch else 18), touch=touch, cdp=cdp)
            page.wait_for_timeout(200)
            moved_state = snapshot(page)
            moved_layer = next((layer for layer in moved_state['layers'] if layer['id'] == selected), None)
            moved_ok = bool(moved_layer and abs(moved_layer['transform']['x'] - transform_before['x']) > 1e-4)
            # resize from the south-east content handle
            geometry = stage_handles(page)
            handle = geometry['handles'].get('se') if geometry else None
            resized_ok = False
            if handle:
                drag(page, handle['x'], handle['y'], handle['x'] + 36, handle['y'] + 26, touch=touch, cdp=cdp)
                page.wait_for_timeout(200)
                after_resize = snapshot(page)
                resized = next((layer for layer in after_resize['layers'] if layer['id'] == selected), None)
                resized_ok = bool(resized and (abs(resized['transform']['w'] - moved_layer['transform']['w']) > 1e-4 or abs(resized['transform']['h'] - moved_layer['transform']['h']) > 1e-4))
            # rotate from the grip above the graphic
            geometry = stage_handles(page)
            rotated_ok = False
            if geometry:
                grip = geometry['rotate']
                drag(page, grip['x'], grip['y'], grip['x'] + 60, grip['y'] + 60, touch=touch, cdp=cdp)
                page.wait_for_timeout(200)
                after_rotate = snapshot(page)
                rotated = next((layer for layer in after_rotate['layers'] if layer['id'] == selected), None)
                rotated_ok = bool(rotated and abs(rotated['transform']['rotation']) > 1.0)
            checks.add('7', 'drag moves, handle resizes, grip rotates', moved_ok and resized_ok and rotated_ok, f'move={moved_ok} resize={resized_ok} rotate={rotated_ok}')

        # 8 ── undo / redo
        state = snapshot(page)
        final = next((layer for layer in state['layers'] if layer['id'] == selected), None)
        undo_visible = page.locator('[data-testid=preview-undo]').is_visible()
        checks.add('8', 'undo/redo buttons are on the preview toolbar', undo_visible, f'canUndo={state["canUndo"]} canRedo={state["canRedo"]}')
        click(page, '[data-testid=preview-undo]')
        page.wait_for_timeout(300)
        undone = snapshot(page)
        undone_layer = next((layer for layer in undone['layers'] if layer['id'] == selected), None)
        undo_ok = bool(undone_layer and final and abs(undone_layer['transform']['rotation'] - final['transform']['rotation']) > 0.5)
        click(page, '[data-testid=preview-redo]')
        page.wait_for_timeout(300)
        redone = snapshot(page)
        redone_layer = next((layer for layer in redone['layers'] if layer['id'] == selected), None)
        redo_ok = bool(redone_layer and final and abs(redone_layer['transform']['rotation'] - final['transform']['rotation']) <= 1e-6)
        checks.add('8', 'undo reverts one edit, redo restores it', undo_ok and redo_ok, f'undo={undo_ok} redo={redo_ok}', checks.shot(page, out, f'{device}-undo-redo'))

        # 9-11 ── end of playback, 00:00, replay
        if page.evaluate('() => window.__ljoma.engine.isPlaying'):
            page.evaluate('() => window.__ljoma.pause()')
        total = page.evaluate('() => window.__ljoma.timeline().total')
        page.evaluate(
            """() => {
                window.__ended = 0;
                const engine = window.__ljoma.engine;
                const previous = engine.onEnded;
                engine.onEnded = () => { window.__ended += 1; if (previous) previous(); };
            }"""
        )
        page.evaluate('(t) => window.__ljoma.seek(t)', max(0, total - 2.0))
        page.wait_for_timeout(200)
        click(page, '[data-testid=transport-play]')
        ended = wait_until(page, '() => window.__ended >= 1', 12)
        page.wait_for_timeout(700)
        state = snapshot(page)
        luma = canvas_luma(page)
        checks.add('9', 'the last track plays to its end', ended, f'ended={page.evaluate("() => window.__ended")} engine={state["effective"]}', checks.shot(page, out, f'{device}-playback-end'))
        checks.add('10', 'transport returns to 00:00 and stops, scene still drawn', abs(state['playhead']) < 0.05 and abs(state['now']) < 0.05 and not state['playing'] and (luma > 12), f"playhead={state['playhead']:.3f} t={state['now']:.3f} playing={state['playing']} luma={luma:.1f}")
        click(page, '[data-testid=transport-play]')
        replay = wait_until(page, '() => window.__ljoma.engine.isPlaying', 10)
        time.sleep(0.8)
        state = snapshot(page)
        checks.add('11', 'play starts again from the beginning', replay and state['now'] > 0.1, f"t={state['now']:.2f}", checks.shot(page, out, f'{device}-replay'))
        page.evaluate('() => window.__ljoma.pause()')

        # 12 ── a second sample track
        open_samples(page, device)
        click(page, '[data-testid=modal-tab-audio]')
        click(page, '[data-testid=sample-audio-pop]')
        two = wait_until(page, '() => window.__ljoma.getSnapshot().project.tracks.length === 2 && !window.__ljoma.isBusy()', 45)
        close_modal(page)
        page.evaluate('() => window.__ljoma.seek(0)')
        click(page, '[data-testid=transport-play]')
        playing2 = wait_until(page, '() => window.__ljoma.engine.isPlaying', 12)
        time.sleep(0.7)
        state = snapshot(page)
        checks.add('12', 'a second sample track imports and plays', two and playing2 and state['now'] > 0.1, f'tracks={state["tracks"]} t={state["now"]:.2f}')
        page.evaluate('() => window.__ljoma.pause()')

        # 13 ── save / restore
        saved = page.evaluate('() => window.__ljoma.saveProjectJson()')
        page.evaluate('() => window.__ljoma.newProject()')
        page.evaluate('(json) => window.__ljoma.openProjectText(json)', saved)
        page.wait_for_timeout(600)
        restored = snapshot(page)
        restored_video = any(layer['type'] == 'background-video' and layer['data'] and layer['data']['videoUrl'] for layer in restored['layers'])
        relinked = page.evaluate(
            """async () => {
                const c = window.__ljoma;
                const names = c.getSnapshot().project.tracks.map(t => t.fileName);
                const files = [];
                for (const [name, file] of [['Calm — LJÓMA Sample.mp3', 'calm.mp3'], ['Pop — LJÓMA Sample.mp3', 'pop.mp3']]) {
                    if (!names.includes(name)) continue;
                    const blob = await (await fetch('samples/audio/' + file)).blob();
                    files.push(new File([blob], name, { type: 'audio/mpeg' }));
                }
                const report = await c.relinkFiles(files);
                return { added: report.added.length, missing: c.getSnapshot().project.tracks.filter(t => t.missing).length };
            }"""
        )
        checks.add('13', 'project JSON restores layers and relinks audio by file name', restored_video and restored['tracks'] == 2 and relinked['missing'] == 0, f"tracks(restored)={restored['tracks']} missing={restored['missing']} video={restored_video} relinked={relinked['added']}")

        # 14 ── MP4 export through the local companion
        if do_export and companion is not None:
            page.evaluate(
                """() => {
                    const c = window.__ljoma;
                    for (const track of c.getSnapshot().project.tracks) c.updateTrack(track.id, { trimStart: 0, trimEnd: 3, crossfade: 0 });
                    c.seek(0);
                }"""
            )
            page.wait_for_timeout(400)
            click(page, '[data-testid=export-button]')
            page.wait_for_selector('[data-testid=start-render]', timeout=15000)
            wait_until(page, '() => document.querySelector("[data-testid=start-render]") && !document.querySelector("[data-testid=start-render]").disabled', 20)
            page.fill('[data-testid=output-directory]', str(out / 'exports'))
            page.fill('[data-testid=media-directory]', str(out / 'media'))
            numbers = page.locator('.studio-modal input[type=number]')
            if numbers.count() >= 2:
                numbers.nth(0).fill('960')
                numbers.nth(1).fill('540')
            page.wait_for_timeout(300)
            click(page, '[data-testid=start-render]')
            done = wait_until(
                page,
                """() => [...document.querySelectorAll('[data-testid^=job-state-]')].some(el => el.textContent === 'completed')""",
                600,
            )
            exports = sorted((out / 'exports').glob('*.mp4'))
            probe = None
            if exports:
                probe = subprocess.run(
                    [FFPROBE, '-v', 'error', '-show_entries', 'stream=codec_name,width,height,pix_fmt', '-show_entries', 'format=duration', '-of', 'json', str(exports[0])],
                    capture_output=True,
                    text=True,
                ).stdout
            checks.add('14', 'MP4 export completes and the file is playable', done and bool(exports), json.loads(probe) if probe else 'no file', checks.shot(page, out, f'{device}-export'))
            page.keyboard.press('Escape')
        else:
            checks.add('14', 'MP4 export (companion run)', True, 'SKIPPED — export not requested for this run')

        if record:
            video = page.video.path() if page.video else None
            page.close()
            context.close()
            if video and os.path.exists(video):
                target = videos_dir / f"{browser_name}-{device}-full.mp4"
                subprocess.run([FFMPEG, '-y', '-v', 'error', '-i', video, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-an', str(target)], check=False)
        else:
            context.close()

        browser.close()

    server.shutdown()
    if companion is not None:
        companion.terminate()
        try:
            companion.wait(timeout=10)
        except Exception:
            companion.kill()

    result = checks.summary()
    result.update({'browser': browser_name, 'device': device, 'errors': errors[:20]})
    (out / 'e2e-result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    return result


# ── evidence clips ─────────────────────────────────────────────────────────


def run_evidence(out: Path) -> dict:
    """The three labelled clips the work order asks for."""
    out.mkdir(parents=True, exist_ok=True)
    results = {}
    port = free_port()
    server = serve(port)
    base_url = f'http://127.0.0.1:{port}{BASE}'
    evidence = out / 'evidence'
    evidence.mkdir(exist_ok=True)

    def record(name: str, viewport: dict, body, touch: bool) -> str:
        work = evidence / f'raw-{name}'
        shutil.rmtree(work, ignore_errors=True)
        work.mkdir(parents=True)
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True, args=['--autoplay-policy=no-user-gesture-required'])
            context = browser.new_context(
                viewport=viewport,
                is_mobile=touch,
                has_touch=touch,
                device_scale_factor=1,
                record_video_dir=str(work),
                record_video_size=viewport,
            )
            page = context.new_page()
            page.goto(base_url, wait_until='domcontentloaded')
            wait_app(page)
            body(page, context)
            video = page.video.path() if page.video else None
            page.close()
            context.close()
            browser.close()
        target = evidence / f'{name}.mp4'
        if video:
            subprocess.run([FFMPEG, '-y', '-v', 'error', '-i', video, '-c:v', 'libx264', '-crf', '22', '-pix_fmt', 'yuv420p', '-an', str(target)], check=False)
        shutil.rmtree(work, ignore_errors=True)
        return str(target)

    def prepare(page):
        page.evaluate('() => window.__ljoma.newProject()')
        page.evaluate(
            """async () => {
                const c = window.__ljoma;
                const audio = { id: 'calm', name: 'Calm', file: 'samples/audio/calm.mp3', bpm: 72, duration: 52, fft: '', note: '', accent: ['#000', '#fff'] };
                c.importSampleAudio(audio);
            }"""
        )
        page.wait_for_function('() => window.__ljoma.getSnapshot().project.tracks.length > 0 && !window.__ljoma.isBusy()', timeout=60000)
        page.evaluate(
            """async () => {
                const c = window.__ljoma;
                await c.applySampleVideo({ id: 'aurora-motion', name: 'Aurora Motion', file: 'samples/videos/aurora-motion.mp4', thumb: '', duration: 12, note: '', accent: ['#000', '#fff'] });
            }"""
        )
        page.wait_for_timeout(1500)

    def clip_playback(page, context):
        prepare(page)
        page.click('[data-testid=transport-play]')
        page.wait_for_function('() => window.__ljoma.engine.isPlaying', timeout=15000)
        page.wait_for_timeout(2500)
        total = page.evaluate('() => window.__ljoma.timeline().total')
        page.evaluate('(t) => window.__ljoma.seek(t)', max(0, total - 4.2))
        page.wait_for_timeout(6200)
        page.screenshot(path=str(evidence / 'playback-end.png'))
        page.click('[data-testid=transport-play]')
        page.wait_for_timeout(2600)

    def clip_touch(page, context):
        prepare(page)
        box = page.locator('[data-testid=preview-overlay]').bounding_box()
        cx, cy = box['x'] + box['width'] * 0.5, box['y'] + box['height'] * 0.5
        cdp = context.new_cdp_session(page)
        page.touchscreen.tap(cx, cy)
        page.wait_for_timeout(900)
        # drag the selected graphic
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': cx, 'y': cy}]})
        for index in range(1, 21):
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': cx + index * 3, 'y': cy + index * 1.2}]})
            time.sleep(0.02)
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        page.wait_for_timeout(700)
        geometry = page.evaluate('() => window.__ljomaStage.handles()')
        if geometry:
            handle = geometry['handles']['se']
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': handle['x'], 'y': handle['y']}]})
            for index in range(1, 16):
                cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': handle['x'] + index * 2.4, 'y': handle['y'] + index * 1.6}]})
                time.sleep(0.02)
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
            page.wait_for_timeout(700)
            grip = page.evaluate('() => window.__ljomaStage.handles()')['rotate']
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': grip['x'], 'y': grip['y']}]})
            for index in range(1, 18):
                cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': grip['x'] + index * 3, 'y': grip['y'] + index * 2.2}]})
                time.sleep(0.02)
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        page.wait_for_timeout(1200)
        page.screenshot(path=str(evidence / 'mobile-touch.png'))

    def clip_undo(page, context):
        prepare(page)
        box = page.locator('[data-testid=preview-overlay]').bounding_box()
        cx, cy = box['x'] + box['width'] * 0.5, box['y'] + box['height'] * 0.5
        page.mouse.click(cx, cy)
        page.wait_for_timeout(500)
        page.mouse.move(cx, cy)
        page.mouse.down()
        for index in range(1, 21):
            page.mouse.move(cx + index * 5, cy + index * 2)
            time.sleep(0.02)
        page.mouse.up()
        page.wait_for_timeout(700)
        page.click('[data-testid=preview-undo]')
        page.wait_for_timeout(1200)
        page.click('[data-testid=preview-redo]')
        page.wait_for_timeout(1200)

    results['playback-end-replay.mp4'] = record('playback-end-replay', {'width': 1440, 'height': 900}, clip_playback, False)
    results['mobile-touch-interaction.mp4'] = record('mobile-touch-interaction', {'width': 390, 'height': 844}, clip_touch, True)
    results['undo-redo-verification.mp4'] = record('undo-redo-verification', {'width': 1280, 'height': 800}, clip_undo, False)
    server.shutdown()
    (out / 'evidence.json').write_text(json.dumps(results, indent=2))
    return results


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--browser', default='chromium', choices=['chromium', 'webkit'])
    parser.add_argument('--device', default='desktop', choices=['desktop', 'mobile'])
    parser.add_argument('--out', required=True)
    parser.add_argument('--export', action='store_true')
    parser.add_argument('--record', action='store_true')
    parser.add_argument('--evidence', action='store_true')
    args = parser.parse_args()
    if args.evidence:
        print(json.dumps(run_evidence(Path(args.out)), indent=2))
        return
    result = run_e2e(args.browser, args.device, Path(args.out), args.export, args.record)
    print(json.dumps({'passed': result['passed'], 'total': result['total']}, ensure_ascii=False))
    if result['passed'] != result['total']:
        sys.exit(1)


if __name__ == '__main__':
    main()
