# Sample assets — LJÓMA

The Studio ships with a small sample library so a first-time visitor can press
**Try Sample Project** and hear + see a finished scene without owning any music.

Everything below is made for this project. Nothing is licensed from a third
party, nothing comes from a sample pack, and nothing is fetched from the network
at build time. Files live under `public/samples/` and are served with the same
relative base as the Studio (`/PKPilot0021/samples/...` on GitHub Pages), so they
work on Pages, on `vite preview` and inside the packaged release.

| Folder | What it holds | Licence |
| --- | --- | --- |
| `public/samples/audio/` | 3 tracks, MP3 160 kbps, 44.1 kHz stereo | original synthesis, project-owned (CC0-equivalent dedication) |
| `public/samples/backgrounds/` | 6 pictures, 1920×1080 JPEG | AI-generated artwork made for LJÓMA, project-owned |
| `public/samples/backgrounds/thumbs/` | 480×270 JPEG thumbnails for the Media grid | same as above |

---

## Audio — `public/samples/audio/`

Produced by `tools/make-sample-audio.py` (Python 3 + NumPy), a small additive
synthesiser and drum machine that writes 44.1 kHz / 16-bit stereo WAV, then
encoded with FFmpeg:

```bash
python3 tools/make-sample-audio.py build/samples-wav
ffmpeg -i build/samples-wav/calm.wav    -codec:a libmp3lame -b:a 160k public/samples/audio/calm.mp3
ffmpeg -i build/samples-wav/pop.wav     -codec:a libmp3lame -b:a 160k public/samples/audio/pop.mp3
ffmpeg -i build/samples-wav/dynamic.wav -codec:a libmp3lame -b:a 160k public/samples/audio/dynamic.mp3
```

The three tracks exist to make the FFT visualizer behave differently, so each
one was built around a different spectral shape (measured on the encoded MP3s,
share of total magnitude per band):

| Track | Length | Tempo | Build | 20–120 Hz | 120–400 Hz | 400–1.5k | 1.5–4k | 4k–11k |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Calm** | 52 s | 72 BPM | triangle pads under a low-pass, soft heartbeat kick, sparse bell | 27 % | 54 % | 17 % | 2 % | 0.1 % |
| **Pop** | 48 s | 110 BPM | four-on-the-floor kick, snare backbeat, 8th-note arps, saw stabs | 44 % | 12 % | 6 % | 10 % | 28 % |
| **Dynamic** | 50 s | 140 BPM | 16th arpeggios, kick + snare, hats, noise risers every 8 bars | 34 % | 20 % | 8 % | 11 % | 27 % |

In the preview that reads as: **Calm** breathes on the low half of the spectrum,
**Pop** punches on every beat with a bright top end, **Dynamic** moves every band
at once.

Behaviour in the Studio:

* listed in `Media → Sample Audio`; nothing is downloaded until a row is pressed
  (`fetch` → `File` → the normal `importFiles()` path, so tags, peaks, playlist,
  timeline, preview and MP4 export all behave exactly like a local file);
* the timeline is built from the decoded audio, so the clip length, crossfades
  and the visualizer all see real data.

## Backgrounds — `public/samples/backgrounds/`

| Name | File | Scene |
| --- | --- | --- |
| Nordic Night | `nordic-night.jpg` | aurora over a still lake and pine silhouettes |
| Aurora Sky | `aurora-sky.jpg` | emerald aurora curtains above a snowy ridge |
| Sunset Coast | `sunset-coast.jpg` | golden sunset over a calm sea |
| Rainy City | `rainy-city.jpg` | neon reflections on a wet night street |
| Sakura Landscape | `sakura-landscape.jpg` | cherry blossoms over pastel hills |
| Cosmic Space | `cosmic-space.jpg` | violet nebula and starfields |

All six are 1920×1080 (16:9 Full HD). They were generated with the image tool as
original artwork for this project, then cropped to exact 16:9 and exported as
progressive JPEG (quality 84). Thumbnails are 480×270 at quality 78.

Behaviour in the Studio:

* `Media → Sample Background` shows the thumbnails (`loading="lazy"`); the full
  1920×1080 file is only requested when a picture is applied;
* applying one writes the **relative** path into the background layer
  (`samples/backgrounds/….jpg`), never a data URL — so the project JSON stays
  small, autosave keeps working, and a project reopened later still finds the
  picture;
* the layer keeps Fit (`cover` / `contain` / `crop` / `stretch`), zoom, pan,
  brightness and dim controls in `Inspector → Background`, and those settings are
  used by both the preview and the MP4 renderer.

## Regenerating / replacing

* Audio: edit `tools/make-sample-audio.py`, re-run it and re-encode.
* Pictures: replace the JPEGs (keep 1920×1080), rebuild the thumbnails, and keep
  the file names in `src/core/samples.ts` in sync.
* The catalogue itself (names, notes, accent colours, paths) is
  `SAMPLE_AUDIO` / `SAMPLE_BACKGROUNDS` in `src/core/samples.ts`; the sample
  project recipe is `SAMPLE_PROJECT` in the same file.
