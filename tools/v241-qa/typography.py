#!/usr/bin/env python3
"""Before/after stills for FIX-09 (typography), from two built bundles.

The baseline is the V2.4.1 hotfix build (`fix/v241-final-hotfix @ 4c3a388`),
copied to /workspace/baseline-dist before this branch was built. Both are served
under /PKPilot0021/ and driven to the same state, so the only difference in the
pictures is the type.

    python3 tools/v241-qa/typography.py --baseline /workspace/baseline-dist --after dist --out <dir>
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

import e2e


def capture(dist: Path, viewport: dict, out: Path, name: str) -> Path:
    port = e2e.free_port()
    handler = type('Handler', (e2e.Static,), {})
    handler.root = dist
    from http.server import ThreadingHTTPServer
    import threading

    server = ThreadingHTTPServer(('127.0.0.1', port), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, args=['--disable-gpu'])
        context = browser.new_context(viewport=viewport, device_scale_factor=1)
        page = context.new_page()
        page.goto(f'http://127.0.0.1:{port}/PKPilot0021/', wait_until='domcontentloaded')
        e2e.wait_app(page)
        page.evaluate('() => window.__ljoma.newProject()')
        page.evaluate("() => window.__ljoma.setProjectName('LJÓMA Typography Check')")
        page.wait_for_timeout(3400)  # let the "새 프로젝트" toast expire: compare type, not toasts
        target = out / f'{name}.png'
        page.screenshot(path=str(target))
        context.close()
        browser.close()
    server.shutdown()
    return target


def compose(pairs: list[tuple[str, Path, Path]], out: Path) -> Path:
    margin, header = 16, 34
    tiles = []
    for title, before, after in pairs:
        left = Image.open(before)
        right = Image.open(after)
        tiles.append((title, left, right))
    width = max(left.width + right.width + margin * 3 for _, left, right in tiles)
    height = sum(max(left.height, right.height) + header + margin for _, left, right in tiles) + margin
    sheet = Image.new('RGB', (width, height), (12, 14, 22))
    draw = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype('/workspace/work/PKPilot0021/public/fonts/Pretendard-SemiBold.otf', 16)
        small = ImageFont.truetype('/workspace/work/PKPilot0021/public/fonts/Pretendard-Regular.otf', 13)
    except Exception:
        font = ImageFont.load_default()
        small = font
    y = margin
    for title, left, right in tiles:
        draw.text((margin, y), title, fill=(233, 237, 255), font=font)
        draw.text((margin, y + 19), 'before — fix/v241-final-hotfix (system font stack)', fill=(140, 148, 178), font=small)
        draw.text((margin + left.width + margin, y + 19), 'after — V2.4.1 stability/UX (bundled Pretendard)', fill=(140, 148, 178), font=small)
        top = y + header
        sheet.paste(left, (margin, top))
        sheet.paste(right, (margin + left.width + margin, top))
        y = top + max(left.height, right.height) + margin
    target = out / 'typography-before-after.png'
    sheet.save(target)
    return target


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--baseline', required=True)
    parser.add_argument('--after', required=True)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    baseline = Path(args.baseline)
    after = Path(args.after)
    desktop_before = capture(baseline, {'width': 1440, 'height': 900}, out, 'desktop-before')
    desktop_after = capture(after, {'width': 1440, 'height': 900}, out, 'desktop-after')
    mobile_before = capture(baseline, {'width': 390, 'height': 844}, out, 'mobile-before')
    mobile_after = capture(after, {'width': 390, 'height': 844}, out, 'mobile-after')
    sheet = compose(
        [
            ('Desktop 1440×900', desktop_before, desktop_after),
            ('Mobile 390×844', mobile_before, mobile_after),
        ],
        out,
    )
    print(sheet)


if __name__ == '__main__':
    main()
