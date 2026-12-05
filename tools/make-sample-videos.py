#!/usr/bin/env python3
"""Builds the three bundled background loops (FIX-06).

    Aurora Motion · Ocean Sunset · Cosmic Drift

Every pixel is generated here from periodic functions, so the clips are the
project's own work (no stock footage, no attribution beyond this file) and each
one loops seamlessly: all motion is expressed as a function of the normalised
loop phase `p = t / duration`, using only phase-periodic terms and wrap-around
indices, so frame `t = duration` *is* frame `t = 0`.

Output: public/samples/videos/<id>.mp4 — 1920×1080, 30 fps, 12 s, H.264
(yuv420p, +faststart) and public/samples/videos/thumbs/<id>.jpg for the picker.

Licence: CC0 1.0 (own work). See docs/SAMPLE_ASSETS.md.

    python3 tools/make-sample-videos.py            # all three
    python3 tools/make-sample-videos.py cosmic     # one
"""

from __future__ import annotations

import math
import os
import subprocess
import sys

import imageio_ffmpeg
import numpy as np
from PIL import Image

# The fields below are smooth gradients, so they are computed at half the output
# resolution and upscaled once by FFmpeg (Lanczos): four times faster, and the
# picture is identical after the scaling a full-HD player does anyway.
SCALE = int(os.environ.get('LJOMA_VIDEO_SCALE', '2'))
W, H = 1920 // SCALE, 1080 // SCALE
OUT_W, OUT_H = 1920, 1080
FPS = 30
SECONDS = 12
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public', 'samples', 'videos')

YY, XX = np.mgrid[0:H, 0:W]
Y = (YY / (H - 1)).astype(np.float32)
X = (XX / (W - 1)).astype(np.float32)


# ── periodic value noise ───────────────────────────────────────────────────


def _noise_slice(table: np.ndarray, p: float) -> np.ndarray:
    """Trilinear slice of a (time, y, x) lattice wrapped on the time axis."""
    ct, cy, cx = table.shape
    t = (p % 1.0) * ct
    t0 = int(math.floor(t)) % ct
    t1 = (t0 + 1) % ct
    ft = t - math.floor(t)
    ft = ft * ft * (3 - 2 * ft)
    low = (1 - ft) * table[t0] + ft * table[t1]
    image = Image.fromarray(low.astype(np.float32), mode='F').resize((W, H), Image.BICUBIC)
    return np.asarray(image, dtype=np.float32)


def torus_noise(p: float, cells: int, octaves: int, seed: int, stretch_y: float = 1.0) -> np.ndarray:
    """Smooth 0..1 noise that is continuous across the loop seam."""
    total = np.zeros((H, W), dtype=np.float32)
    weight = 0.0
    amplitude = 1.0
    for octave in range(octaves):
        cx = int(cells * (2**octave))
        cy = max(2, int(cx / stretch_y))
        ct = max(2, cx)
        rng = np.random.default_rng(seed + octave * 101)
        table = rng.random((ct, cy, cx), dtype=np.float32)
        total += amplitude * _noise_slice(table, p)
        weight += amplitude
        amplitude *= 0.5
    return total / weight


def smoothstep(edge0: float, edge1: float, value: np.ndarray | float) -> np.ndarray:
    t = np.clip((value - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def mix(a: np.ndarray, b: np.ndarray, t: np.ndarray | float) -> np.ndarray:
    t = np.asarray(t, dtype=np.float32)
    if t.ndim == 2:
        t = t[..., None]
    return a * (1 - t) + b * t


def color(hex_value: str) -> np.ndarray:
    h = hex_value.lstrip('#')
    return np.array([int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)], dtype=np.float32)


def screen(base: np.ndarray, light: np.ndarray, amount: np.ndarray | float) -> np.ndarray:
    a = np.asarray(amount, dtype=np.float32)
    if a.ndim == 2:
        a = a[..., None]
    return 1 - (1 - base) * (1 - np.clip(light, 0, 1) * a)


def vignette(strength: float = 0.35) -> np.ndarray:
    dx = (X - 0.5) * 1.6
    dy = (Y - 0.5) * 1.6
    r = np.sqrt(dx * dx + dy * dy) / 1.2
    return (1 - strength * np.clip(r, 0, 1) ** 2)[..., None].astype(np.float32)


# ── star field helper ──────────────────────────────────────────────────────


class Stars:
    def __init__(self, count: int, seed: int, drift_x: float = 0.0, drift_y: float = 0.0) -> None:
        rng = np.random.default_rng(seed)
        self.x = rng.random(count)
        self.y = rng.random(count)
        self.size = rng.random(count) ** 3
        self.phase = rng.random(count)
        self.tint = rng.random(count)
        self.drift_x = drift_x
        self.drift_y = drift_y

    def draw(self, frame: np.ndarray, p: float, brightness: float = 1.0) -> None:
        xs = ((self.x + self.drift_x * p) % 1.0 * (W - 1)).astype(np.int32)
        ys = ((self.y + self.drift_y * p) % 1.0 * (H - 1)).astype(np.int32)
        twinkle = 0.55 + 0.45 * np.sin(2 * math.pi * (p * 2 + self.phase))
        value = np.clip(brightness * twinkle * (0.35 + 0.65 * self.size), 0, 1)
        warm = np.array([1.0, 0.94, 0.86], dtype=np.float32)
        cool = np.array([0.78, 0.86, 1.0], dtype=np.float32)
        colors = warm[None, :] * (1 - self.tint[:, None]) + cool[None, :] * self.tint[:, None]
        for x, y, v, c in zip(xs, ys, value, colors):
            frame[y, x] = np.maximum(frame[y, x], c * v)
            if v > 0.45:
                # A halo so the brightest stars read as points, not specks.
                glow = c * v * 0.22
                for dx, dy in ((-2, 0), (2, 0), (0, -2), (0, 2), (-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = (x + dx) % W, (y + dy) % H
                    frame[ny, nx] = np.maximum(frame[ny, nx], glow)


# ── scenes ─────────────────────────────────────────────────────────────────


def aurora(p: float) -> np.ndarray:
    base_top = color('#040713')
    base_bottom = color('#0a1a2b')
    frame = mix(base_top, base_bottom, smoothstep(0.0, 1.0, Y))

    push = torus_noise(p, cells=4, octaves=4, seed=11, stretch_y=1.2)
    shimmer = torus_noise(p, cells=12, octaves=3, seed=29, stretch_y=1.0)

    # Three ribbons of light drifting across the sky, each a smooth wave whose
    # crest travels along x as the loop advances, so the seam is invisible.
    for index, (amplitude, speed, phase, thickness, hue_a, hue_b, strength) in enumerate(
        (
            (0.10, 1.0, 0.00, 0.075, '#57ffbe', '#0a5f4a', 1.10),
            (0.13, -1.0, 0.35, 0.060, '#8ff3ff', '#1a4fb0', 0.85),
            (0.08, 2.0, 0.70, 0.045, '#cfa6ff', '#43198a', 0.75),
        )
    ):
        crest = 0.34 + index * 0.13
        wave = np.sin(2 * math.pi * (X * 0.85 + p * speed + phase)) * amplitude
        wave += np.sin(2 * math.pi * (X * 2.1 - p * (speed * 2) + phase * 1.7)) * amplitude * 0.35
        wave += (push - 0.5) * 0.10
        ribbon = np.exp(-(((Y - crest - wave) / thickness) ** 2))
        trail = np.exp(-(((Y - crest - wave - 0.055) / (thickness * 2.6)) ** 2)) * 0.35
        texture = 0.55 + 0.65 * shimmer
        envelope = smoothstep(0.95, 0.30, Y) * smoothstep(-0.10, 0.06, Y)
        light = np.clip((ribbon + trail) * texture * envelope, 0, 1)
        band = mix(color(hue_b), color(hue_a), np.clip((0.62 - Y) / 0.62, 0, 1))
        frame = screen(frame, band, light * strength)

    # A cool haze near the horizon, where the light dissolves into the night.
    horizon = 0.66
    haze = np.exp(-(((Y - horizon) / 0.16) ** 2)) * (0.5 + 0.5 * push)
    frame = screen(frame, color('#2fb8a0'), haze * 0.20)

    stars = Stars(700, seed=7, drift_x=0.0, drift_y=0.008)
    stars.draw(frame, p, brightness=0.95)
    return np.clip(frame, 0, 1)


def ocean(p: float) -> np.ndarray:
    horizon = 0.54
    sky_top = color('#141a3d')
    sky_mid = color('#6c3f7a')
    sky_low = color('#ff8a4c')
    sky = mix(sky_top, sky_mid, smoothstep(0.0, 0.62, Y))
    sky = mix(sky, sky_low, smoothstep(0.42, horizon, Y))

    sun_x = 0.52 + 0.012 * math.sin(2 * math.pi * p)
    sun_y = horizon - 0.045
    sun = np.exp(-(((X - sun_x) / 0.055) ** 2) - (((Y - sun_y) / 0.055) ** 2))
    halo = np.exp(-(((X - sun_x) / 0.30) ** 2) - (((Y - sun_y) / 0.16) ** 2))
    sky = screen(sky, color('#ffd9a8'), sun * 1.0)
    sky = screen(sky, color('#ff9d5c'), halo * 0.45)

    clouds = torus_noise(p, cells=5, octaves=4, seed=23, stretch_y=6.0)
    band = smoothstep(0.12, 0.3, Y) * (1 - smoothstep(0.34, horizon, Y))
    lit = np.clip((clouds - 0.45) / 0.55, 0, 1) * band
    cloud_color = mix(color('#3a2b52'), color('#ffb27a'), smoothstep(0.05, horizon, Y))
    sky = mix(sky, cloud_color, lit * 0.55)

    sea_top = color('#8f3a30')
    sea_deep = color('#050a14')
    sea = mix(sea_top, sea_deep, smoothstep(horizon, 1.02, Y) ** 0.75)

    depth = np.clip((Y - horizon) / (1 - horizon), 0, 1)
    # Perspective ripples: the phase is a function of 1/(distance to the
    # horizon), so lines crowd together far away and open up near the viewer,
    # and their crest wanders along x instead of drawing straight stripes.
    distance = np.clip(Y - horizon, 1e-4, None)
    warp = 0.9 / (distance + 0.012)
    wander = 0.85 * np.sin(X * 6.5 + 2 * math.pi * p) + 1.6 * (torus_noise(p, cells=9, octaves=3, seed=61, stretch_y=8.0) - 0.5)
    swell = np.sin(warp * 0.9 + wander * 0.8 - 2 * math.pi * p * 2)
    ripple = np.sin(warp * 4.0 - 2 * math.pi * p * 7 + wander * 1.6 + swell * 0.6)
    ripple2 = np.sin(warp * 1.6 + X * 2.0 - 2 * math.pi * p * 3 + swell)

    fine = np.sin(warp * 9.0 - 2 * math.pi * p * 11 + wander * 2.4 + swell)
    crest = smoothstep(0.35, 1.0, ripple) ** 1.6
    trough = smoothstep(-0.3, -1.0, ripple)
    sea = mix(sea, color('#1a0b10'), trough * (0.10 + 0.16 * depth))
    sea = screen(sea, color('#ffb37a'), crest * (0.14 + 0.30 * depth))
    sea = screen(sea, color('#ffd9a8'), np.clip(fine, 0, 1) ** 8 * 0.10 * (0.2 + depth))

    # Haze where water meets sky: the horizon is never a razor edge outdoors.
    haze = np.exp(-(((Y - horizon) / 0.018) ** 2))
    sea = screen(sea, color('#ffb98a'), haze * 0.35)

    column = np.exp(-(((X - sun_x) / (0.030 + depth * 0.16)) ** 2))
    glint = column * (0.25 + 0.75 * depth) * (0.35 + 0.65 * np.clip(ripple2, 0, 1))
    sea = screen(sea, color('#ffcf9a'), glint * 0.55)
    sparkle = column * np.clip(ripple, 0, 1) ** 10 * (0.3 + 0.7 * depth)
    sea = screen(sea, color('#fff1d8'), sparkle * 1.6)

    foam = smoothstep(0.96, 1.0, ripple2 * (0.4 + depth)) * depth
    sea = screen(sea, color('#f6e6d6'), foam * 0.20)

    frame = np.where((Y < horizon)[..., None], sky, sea)
    frame = frame * vignette(0.30)
    return np.clip(frame, 0, 1)


def cosmic(p: float) -> np.ndarray:
    frame = mix(color('#03030c'), color('#0a0f26'), smoothstep(0.0, 1.0, Y))
    haze = torus_noise(p, cells=3, octaves=4, seed=31, stretch_y=1.4)
    sparkle = torus_noise(p, cells=16, octaves=2, seed=47, stretch_y=1.0)

    # Wide bands of interstellar light drifting across the frame, plus the soft
    # core of a distant galaxy — the same ribbon construction as the aurora,
    # with a cold palette and a slower, diagonal motion so the two clips never
    # look like the same generator.
    for index, (speed, phase, thickness, hue, strength) in enumerate(
        (
            (1.0, 0.00, 0.16, '#5b8cff', 0.55),
            (-1.0, 0.30, 0.12, '#a05cff', 0.50),
            (2.0, 0.62, 0.09, '#2ee6c8', 0.32),
            (1.0, 0.80, 0.07, '#ff6ad5', 0.22),
        )
    ):
        tilt = 0.10 + index * 0.05
        path = 0.40 + index * 0.14 + tilt * np.sin(2 * math.pi * (X * 0.7 + p * speed + phase))
        path += (haze - 0.5) * 0.16
        band = np.exp(-(((Y - path) / thickness) ** 2))
        texture = 0.65 + 0.35 * sparkle + 0.25 * (haze - 0.5)
        frame = screen(frame, color(hue), np.clip(band * texture, 0, 1) * strength)

    core_x = 0.62 + 0.05 * math.cos(2 * math.pi * p)
    core_y = 0.38 + 0.03 * math.sin(2 * math.pi * p)
    core = np.exp(-(((X - core_x) / 0.22) ** 2) - (((Y - core_y) / 0.16) ** 2))
    frame = screen(frame, color('#efe6ff'), core * 0.18)

    # Near stars are large enough to see; far stars are a fine dust.
    far = Stars(1200, seed=13, drift_x=0.010, drift_y=0.003)
    far.draw(frame, p, brightness=0.65)
    near = Stars(220, seed=53, drift_x=0.026, drift_y=0.007)
    near.draw(frame, p, brightness=1.0)
    frame = frame * vignette(0.30)
    return np.clip(frame, 0, 1)


SCENES = {
    'aurora-motion': ('Aurora Motion', aurora, 0.22),
    'ocean-sunset': ('Ocean Sunset', ocean, 0.18),
    'cosmic-drift': ('Cosmic Drift', cosmic, 0.26),
}


def render(scene_id: str) -> None:
    name, fn, thumb_phase = SCENES[scene_id]
    os.makedirs(os.path.join(OUT, 'thumbs'), exist_ok=True)
    target = os.path.join(OUT, f'{scene_id}.mp4')
    thumb = os.path.join(OUT, 'thumbs', f'{scene_id}.jpg')
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    command = [
        ffmpeg, '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', 'pipe:0',
        '-an', '-vf', f'scale={OUT_W}:{OUT_H}:flags=lanczos',
        '-c:v', 'libx264', '-preset', 'medium', '-profile:v', 'high', '-level', '4.0',
        '-crf', '21', '-pix_fmt', 'yuv420p', '-g', str(FPS * 2), '-movflags', '+faststart',
        target,
    ]
    process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL)
    assert process.stdin is not None
    total = FPS * SECONDS
    for index in range(total):
        p = index / total
        frame = fn(p)
        process.stdin.write((np.clip(frame, 0, 1) * 255 + 0.5).astype(np.uint8).tobytes())
        if index % 60 == 0:
            print(f'  {scene_id}: {index}/{total} frames', flush=True)
    process.stdin.close()
    code = process.wait()
    if code != 0:
        raise SystemExit(f'ffmpeg failed for {scene_id}: exit {code}')

    still = np.clip(fn(thumb_phase), 0, 1)
    Image.fromarray((still * 255 + 0.5).astype(np.uint8)).resize((640, 360), Image.LANCZOS).save(thumb, quality=86)
    size = os.path.getsize(target)
    print(f'{name}: {target} ({size / 1e6:.1f} MB), thumb {thumb}')


def main() -> None:
    wanted = sys.argv[1:] or list(SCENES)
    for scene_id in wanted:
        if scene_id not in SCENES:
            raise SystemExit(f'unknown scene {scene_id}; choose from {", ".join(SCENES)}')
        print(f'rendering {scene_id} …')
        render(scene_id)


if __name__ == '__main__':
    main()
