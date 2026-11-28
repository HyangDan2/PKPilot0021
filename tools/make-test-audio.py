#!/usr/bin/env python3
"""Deterministic test audio for LJÓMA QA.

Three 24-second mono WAV files with real musical content (bass, pads, kicks,
hats, arpeggios) so the waveform, the FFT spectrum and the crossfades all have
something to show. Nothing here is random: the same seed gives the same file.

Usage: python3 tools/make-test-audio.py <out-dir>
"""
import math
import os
import struct
import sys
import wave

RATE = 22050
SECONDS = 24.0


def env(t: float, attack: float, decay: float) -> float:
    if t < 0:
        return 0.0
    if t < attack:
        return t / attack
    return math.exp(-(t - attack) / decay)


def kick(t: float, period: float = 0.5) -> float:
    phase = t % period
    return 0.9 * env(phase, 0.004, 0.09) * math.sin(2 * math.pi * (52 + 70 * math.exp(-phase * 40)) * phase)


def hat(t: float, period: float = 0.25) -> float:
    phase = t % period
    noise = math.sin(2 * math.pi * 7919 * t) * math.sin(2 * math.pi * 4441 * t + 1.3)
    return 0.11 * env(phase, 0.002, 0.03) * noise


def track_one(t: float) -> float:
    chord = [110.0, 164.81, 220.0, 277.18]
    pad = sum(math.sin(2 * math.pi * f * t + i) for i, f in enumerate(chord)) / len(chord)
    pad *= 0.45 + 0.35 * math.sin(2 * math.pi * t / 8)
    bass = 0.32 * math.sin(2 * math.pi * 55 * t) * (0.55 + 0.45 * math.cos(2 * math.pi * t / 2))
    return 0.52 * pad + bass + kick(t) + hat(t)


def track_two(t: float) -> float:
    arp = [440.0, 659.25, 880.0, 587.33]
    step = int(t * 4) % len(arp)
    bell = 0.30 * math.sin(2 * math.pi * arp[step] * t) * env(t % 0.25, 0.005, 0.16)
    shimmer = 0.10 * math.sin(2 * math.pi * 2637.0 * t) * (0.5 + 0.5 * math.sin(2 * math.pi * t / 3))
    low = 0.18 * math.sin(2 * math.pi * 82.41 * t)
    return bell + shimmer + low + 0.5 * hat(t, 0.5)


def track_three(t: float) -> float:
    # Deliberately quiet, to exercise peak normalisation.
    pad = math.sin(2 * math.pi * 130.81 * t) + math.sin(2 * math.pi * 196.0 * t)
    return 0.07 * pad * (0.6 + 0.4 * math.sin(2 * math.pi * t / 6))


def write(path: str, fn, gain: float = 1.0) -> None:
    frames = bytearray()
    total = int(RATE * SECONDS)
    for i in range(total):
        t = i / RATE
        value = max(-1.0, min(1.0, fn(t) * gain))
        # Short fade at both ends so no click leaks into the decoder.
        edge = min(1.0, t / 0.02, (SECONDS - t) / 0.02)
        frames += struct.pack('<h', int(value * edge * 32000))
    with wave.open(path, 'wb') as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(RATE)
        handle.writeframes(bytes(frames))
    print(f'{path}  {os.path.getsize(path) / 1024:.0f} KB')


def main() -> None:
    out = sys.argv[1] if len(sys.argv) > 1 else 'downloads/ljoma-phase-a-qa/fixtures'
    os.makedirs(out, exist_ok=True)
    write(os.path.join(out, '01 Night Drive.wav'), track_one, 0.95)
    write(os.path.join(out, '02 Glass Wave.wav'), track_two, 0.9)
    write(os.path.join(out, '03 Quiet Room.wav'), track_three, 1.0)


if __name__ == '__main__':
    main()
