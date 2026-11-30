#!/usr/bin/env python3
"""
WO-07 — LJÓMA sample audio generator.

Builds the three bundled demo tracks (Calm / Pop / Dynamic) from scratch with
additive synthesis and a tiny drum machine, so the Studio ships with music that
needs no third-party licence and no network access.

Each track is written as 44.1 kHz stereo WAV and then encoded to MP3 by the
caller (see docs/SAMPLE_ASSETS.md). The three tracks are deliberately built with
different spectral shapes, so the FFT visualizer visibly behaves differently on
each one:

  calm     — 72 BPM, soft triangle pads under a low-pass, almost no treble:
             the bars breathe on the low half of the spectrum.
  pop      — 110 BPM, four-on-the-floor kick, snare backbeat, bright hats and
             saw chords: strong low punch plus a busy high end.
  dynamic  — 140 BPM, kick + rolling arps + noise risers and a wide open top:
             fast transients across every band.

    python3 tools/make-sample-audio.py build/samples-wav
"""

import math
import os
import sys
import wave

import numpy as np

SR = 44100


def adsr(n, attack, decay, sustain, release, tail=0):
    """Simple ADSR in samples; total length is n + tail."""
    total = n + tail
    env = np.zeros(total, dtype=np.float64)
    a = max(1, int(attack * SR))
    d = max(1, int(decay * SR))
    r = max(1, int(release * SR))
    s = max(0, min(total - a - d, total - a - d))
    env[:a] = np.linspace(0, 1, a, endpoint=False)
    env[a:a + d] = np.linspace(1, sustain, d, endpoint=False)
    body_end = min(total, a + d + s)
    env[a + d:body_end] = sustain
    rel_start = max(body_end, total - r)
    env[rel_start:] = np.linspace(env[rel_start - 1] if rel_start else sustain, 0, total - rel_start)
    return env


def note_hz(midi):
    return 440.0 * 2 ** ((midi - 69) / 12.0)


def saw(phase):
    return 2 * (phase - np.floor(phase + 0.5))


def tri(phase):
    return 2 * np.abs(2 * (phase - np.floor(phase + 0.5))) - 1


def lowpass(x, cutoff_hz, resonance=0.0):
    """One-pole cascaded low-pass (two passes ≈ 12 dB/oct) — cheap and stable."""
    alpha = 1 - math.exp(-2 * math.pi * cutoff_hz / SR)
    y = x
    for _ in range(2):
        out = np.empty_like(y)
        acc = 0.0
        for i in range(y.size):
            acc += alpha * (y[i] - acc)
            out[i] = acc
        y = out
    if resonance > 0:
        # A touch of resonant emphasis around the cutoff for pads.
        y = y + resonance * (x - y)
    return y


def lowpass_fast(x, cutoff_hz):
    """Vectorised one-pole low-pass (single pass, 6 dB/oct)."""
    alpha = 1 - math.exp(-2 * math.pi * cutoff_hz / SR)
    y = np.empty_like(x)
    acc = 0.0
    for i in range(x.size):
        acc += alpha * (x[i] - acc)
        y[i] = acc
    return y


def fade(x, seconds=0.01):
    n = min(x.size // 2, int(seconds * SR))
    if n <= 0:
        return x
    ramp = np.linspace(0, 1, n)
    x[:n] *= ramp
    x[-n:] *= ramp[::-1]
    return x


def pad_chord(midis, dur, detune=0.004, gain=0.16, cutoff=1400, attack=0.9, release=1.2, vibrato=0.0):
    n = int(dur * SR)
    tail = int(release * SR)
    t = np.arange(n + tail) / SR
    out = np.zeros(n + tail)
    for m in midis:
        for d in (-detune, 0.0, detune):
            f = note_hz(m) * (1 + d)
            if vibrato:
                f = f * (1 + vibrato * np.sin(2 * math.pi * 4.6 * t))
            phase = f * t
            out += tri(phase) * 0.6 + saw(phase) * 0.25
    out /= max(1, len(midis) * 3)
    out = lowpass_fast(lowpass_fast(out, cutoff), cutoff * 1.4)
    env = adsr(n, attack, 0.35, 0.85, release, tail)
    return fade(out * env * gain, 0.02)


def pluck(midi, dur, gain=0.16, bright=0.55, cutoff=2600):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = note_hz(midi)
    phase = f * t
    wav = tri(phase) * (1 - bright) + saw(phase) * bright
    env = np.exp(-t * 6.5)
    out = lowpass_fast(wav, cutoff) * env * gain
    return fade(out, 0.005)


def kick(dur=0.42, gain=1.0, punch=120):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = 46 + punch * np.exp(-t * 26)
    phase = np.cumsum(f) / SR
    body = np.sin(2 * math.pi * phase) * np.exp(-t * 7.5)
    click = np.random.default_rng(3).normal(0, 1, n) * np.exp(-t * 260) * 0.35
    return fade((body + click) * gain, 0.004)


def snare(dur=0.26, gain=0.5):
    n = int(dur * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(7)
    noise = rng.normal(0, 1, n)
    noise = noise - lowpass_fast(noise, 900)  # high-passed noise
    tone = np.sin(2 * math.pi * 190 * t) * np.exp(-t * 22)
    return fade((noise * np.exp(-t * 18) * 0.8 + tone * 0.6) * gain, 0.004)


def hat(dur=0.09, gain=0.22, open_=False):
    n = int(dur * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(11)
    noise = rng.normal(0, 1, n)
    noise = noise - lowpass_fast(noise, 6500)
    decay = 12 if open_ else 55
    return fade(noise * np.exp(-t * decay) * gain, 0.002)


def riser(dur=2.0, gain=0.18):
    n = int(dur * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(23)
    noise = rng.normal(0, 1, n)
    sweep = 400 + 6000 * (t / dur) ** 2
    out = np.zeros(n)
    acc = 0.0
    alpha_series = 1 - np.exp(-2 * math.pi * sweep / SR)
    for i in range(n):
        acc += alpha_series[i] * (noise[i] - acc)
        out[i] = acc
    env = (t / dur) ** 2
    return fade(out * env * gain, 0.05)


def place(bus, sound, at):
    start = int(at * SR)
    end = min(bus.size, start + sound.size)
    if end <= start:
        return
    bus[start:end] += sound[: end - start]


def stereo(left, right):
    return np.stack([left, right], axis=1)


def master(mix, drive=1.0, target=0.89):
    mix = np.tanh(mix * drive)
    peak = np.max(np.abs(mix)) or 1.0
    return mix / peak * target


def write_wav(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    data16 = np.clip(data * 32767.0, -32768, 32767).astype('<i2')
    with wave.open(path, 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(data16.tobytes())
    print(f'{path}  {data.shape[0] / SR:.1f}s  {os.path.getsize(path) / 1e6:.1f} MB')


# ── calm ────────────────────────────────────────────────────────────────────

def build_calm(length=52.0):
    bpm = 72
    beat = 60 / bpm
    n = int(length * SR)
    left = np.zeros(n)
    right = np.zeros(n)

    # Dmaj9 → Bm9 → Gmaj9 → A sus, two bars each.
    chords = [
        [50, 57, 62, 64, 66],   # Dmaj9
        [47, 54, 59, 62, 64],   # Bm9
        [43, 50, 55, 59, 61],   # Gmaj9
        [45, 52, 57, 59, 64],   # Asus
    ]
    barspan = beat * 4
    t = 0.0
    i = 0
    while t < length:
        chord = chords[i % len(chords)]
        pad = pad_chord(chord, barspan * 1.05, gain=0.2, cutoff=900, attack=1.6, release=2.4, vibrato=0.0015)
        place(left, pad * 0.95, t)
        place(right, pad * 1.0, t)
        # A sparse high bell every second bar, panned.
        if i % 2 == 0:
            bell = pluck(chord[-1] + 24, 1.6, gain=0.05, bright=0.15, cutoff=3200)
            place(left, bell * 0.4, t + beat * 2)
            place(right, bell, t + beat * 2)
        # Soft heartbeat kick on 1 and 3, very quiet.
        place(left, kick(gain=0.16, punch=70), t)
        place(right, kick(gain=0.16, punch=70), t)
        place(left, kick(gain=0.09, punch=70), t + beat * 2)
        place(right, kick(gain=0.09, punch=70), t + beat * 2)
        t += barspan
        i += 1

    mix = stereo(lowpass_fast(lowpass_fast(left, 2400), 2400), lowpass_fast(lowpass_fast(right, 2400), 2400))
    return master(mix, drive=0.9, target=0.72)


# ── pop ─────────────────────────────────────────────────────────────────────

def build_pop(length=48.0, bpm=110):
    beat = 60 / bpm
    n = int(length * SR)
    left = np.zeros(n)
    right = np.zeros(n)
    bars = int(length / (beat * 4)) + 1

    # F – C – G – Am, bright saw chords, 8th-note arp on top.
    chords = [
        [53, 57, 60, 65],
        [48, 55, 60, 64],
        [55, 59, 62, 67],
        [57, 60, 64, 69],
    ]
    for bar in range(bars):
        t0 = bar * beat * 4
        chord = chords[bar % len(chords)]
        stab = pad_chord(chord, beat * 0.85, gain=0.13, cutoff=3200, attack=0.02, release=0.35)
        place(left, stab, t0)
        place(right, stab, t0 + beat * 2)
        for step in range(8):
            at = t0 + step * beat / 2
            note = chord[step % len(chord)] + 12
            sound = pluck(note, beat * 0.45, gain=0.07, bright=0.5, cutoff=5200)
            place(left if step % 2 == 0 else right, sound, at)
        for b in range(4):
            at = t0 + b * beat
            place(left, kick(gain=0.85), at)
            place(right, kick(gain=0.85), at)
            if b in (1, 3):
                place(left, snare(gain=0.34), at)
                place(right, snare(gain=0.34), at)
            place(left, hat(open_=(b == 3), gain=0.085), at + beat / 2)
            place(right, hat(open_=(b == 3), gain=0.07), at + beat / 2)
            place(left, hat(gain=0.05), at)
            place(right, hat(gain=0.04), at + beat / 4)

    mix = stereo(left, right)
    return master(mix, drive=1.15, target=0.9)


# ── dynamic ─────────────────────────────────────────────────────────────────

def build_dynamic(length=50.0, bpm=140):
    beat = 60 / bpm
    n = int(length * SR)
    left = np.zeros(n)
    right = np.zeros(n)

    # Em – C – G – D, 16th arps, big kick, risers every 8 bars.
    chords = [
        [52, 55, 59, 64],
        [48, 52, 55, 60],
        [55, 59, 62, 67],
        [50, 54, 57, 62],
    ]
    bars = int(length / (beat * 4)) + 1
    for bar in range(bars):
        t0 = bar * beat * 4
        chord = chords[bar % len(chords)]
        pad = pad_chord(chord, beat * 4, gain=0.12, cutoff=4200, attack=0.05, release=0.5)
        place(left, pad, t0)
        place(right, pad, t0)
        for step in range(16):
            at = t0 + step * beat / 4
            note = chord[step % len(chord)] + (12 if step % 8 < 4 else 24)
            sound = pluck(note, beat * 0.3, gain=0.055, bright=0.75, cutoff=8000)
            place(left if step % 3 else right, sound, at)
        for b in range(4):
            at = t0 + b * beat
            place(left, kick(gain=1.0, punch=160), at)
            place(right, kick(gain=1.0, punch=160), at)
            if b in (1, 3):
                place(left, snare(gain=0.42), at)
                place(right, snare(gain=0.42), at)
            for sub in range(2):
                place(left, hat(gain=0.07), at + sub * beat / 2)
                place(right, hat(gain=0.06), at + sub * beat / 2 + beat / 4)
        if bar % 8 == 7:
            swell = riser(dur=beat * 4, gain=0.22)
            place(left, swell, t0)
            place(right, swell, t0)

    mix = stereo(left, right)
    return master(mix, drive=1.35, target=0.95)


def main():
    out_dir = sys.argv[1] if len(sys.argv) > 1 else 'build/samples-wav'
    write_wav(os.path.join(out_dir, 'calm.wav'), build_calm())
    write_wav(os.path.join(out_dir, 'pop.wav'), build_pop())
    write_wav(os.path.join(out_dir, 'dynamic.wav'), build_dynamic())


if __name__ == '__main__':
    main()
