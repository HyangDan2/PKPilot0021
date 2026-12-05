# THIRD-PARTY NOTICES — LJÓMA v1.0.0

LJÓMA bundles or depends on the software below. This file records what is used,
under which licence, and what the distribution does **not** include.

## Runtime dependencies (installed, not bundled into the companion .mjs)

| Component | Version | Licence | Used for |
| --- | --- | --- | --- |
| [React](https://react.dev/) | 19.x | MIT | Studio UI |
| [React DOM](https://react.dev/) | 19.x | MIT | Studio UI |
| [skia-canvas](https://github.com/samizdatco/skia-canvas) | 4.0.x | MIT (bundles Skia, BSD-3-Clause) | Headless 2D canvas for the offline renderer |
| [ws](https://github.com/websockets/ws) | 8.23.x | MIT | Companion WebSocket job events |

## Build-time only

| Component | Licence |
| --- | --- |
| Vite, @vitejs/plugin-react | MIT |
| TypeScript | Apache-2.0 |
| Vitest, happy-dom | MIT |
| esbuild | MIT |
| Playwright (playwright-core) | Apache-2.0 |

## Bundled fonts

| Component | Version | Licence | Used for |
| --- | --- | --- | --- |
| [Pretendard](https://github.com/orioncactus/pretendard) | 1.3.9 | SIL Open Font License 1.1 | Studio UI (WOFF2 variable font) and every title/lyric default in the preview and the exported MP4 (static OTF files registered by the render companion) |

The font files live in `public/fonts/` together with `Pretendard-LICENSE.txt`.
The OFL allows bundling and redistribution; the reserved font name is kept
unchanged.

## External programs (NOT distributed with LJÓMA)

**FFmpeg / FFprobe** — installed by the user, invoked as a separate process.
LJÓMA does not link against FFmpeg and ships no FFmpeg binary. FFmpeg's licence
depends on the build you install: LGPL-2.1+ for a default build, GPL-2.0+ when
built with `--enable-gpl` codecs such as libx264. Anyone redistributing a
package that *includes* FFmpeg must comply with the licence of that build.
Upstream: <https://ffmpeg.org/legal.html>

**Node.js** — MIT-style licence, installed by the user.

## Upstream project

**SONA Music / Hlýja Hljóm** — `HyangDan2/PKPilot0016`, pinned at commit
`fe9d58ac277dfba2960fcca109ff8f3fcea19f71`. Nine files (types, codecs, sniff,
metadata parser, LRC parser, playlist controller, codec router, ffmpeg decoder,
library snapshot) are vendored byte-identically under `src/upstream/sona/` and
verified by `npm run upstream:verify`. The upstream repository carries no
licence file; reuse here is internal to HD2Lab.

## Fonts

No font files are bundled. The renderer registers fonts found on the machine
(`~/Library/Fonts`, `/System/Library/Fonts`, `/usr/share/fonts`, `~/.fonts`, …)
and falls back to the system sans-serif. Templates reference family names only
(`Inter`, system UI). Installing a font is the user's own licence decision.

## Bundled sample media (part of the product)

Shipped under `public/samples/` so the Studio can open a working scene without
the user owning any music. All of it was produced for LJÓMA; nothing comes from
a third party, a sample pack or a stock library. See
[docs/SAMPLE_ASSETS.md](./docs/SAMPLE_ASSETS.md) for how each file was made.

| File | What it is | Author | Licence |
| --- | --- | --- | --- |
| `samples/audio/calm.mp3` · `pop.mp3` · `dynamic.mp3` | 52 s / 48 s / 50 s music, MP3 160 kbps 44.1 kHz stereo | HD2Lab, additive synthesis by `tools/make-sample-audio.py` | original work, dedicated CC0-equivalent |
| `samples/backgrounds/*.jpg` (6) | 1920×1080 JPEG artwork | HD2Lab, generated as original artwork for this project | original work, dedicated CC0-equivalent |
| `samples/backgrounds/thumbs/*.jpg` (6) | 480×270 thumbnails of the above | HD2Lab | same as above |

## QA media (test material, not part of the product)

The Phase D QA used real, freely licensed material to prove the workflow. These
files live under the QA output folder (`downloads/ljoma-phase-d-qa/assets/`), not
in the release archive:

| File | Work | Author / source | Licence |
| --- | --- | --- | --- |
| `kimiko-ishizaka-goldberg-aria.mp3` | Goldberg Variations, BWV 988 — Aria | Kimiko Ishizaka, Open Goldberg Project (archive.org `The_Open_Goldberg_Variations-11823`) | CC0 1.0 |
| `lee-rosevere-red-danube.mp3` | Red Danube | Lee Rosevere (archive.org `Red_Danube-7514`) | CC0 1.0 |
| `lee-rosevere-the-devil-is-a-captcha.ogg` | The Devil is a Captcha | Lee Rosevere (archive.org `The_Devil_is_a_Captcha-9744`) | Public domain mark |
| `uniform-motion-citizen-grave.mp3` | Citizen Grave (The Droplift Project) | Uniform Motion (archive.org `The_Droplift_Project-14101`) | Public domain mark |
| `daniel-veesey-pathetique-adagio.ogg` | Beethoven, Sonata No. 8 "Pathétique", II | Daniel Veesey (archive.org `Beethovens_Sonata_No_in_C_Minor_Pathetique-2810`) | Public domain |
| `artwork/klimt-der-kuss.jpg` | Portrait of Adele Bloch-Bauer I (detail) | Gustav Klimt (1917) — Wikimedia Commons | Public domain |
| `artwork/hokusai-great-wave.jpg` | The Great Wave off Kanagawa | Katsushika Hokusai — Wikimedia Commons | Public domain |
| `artwork/vangogh-starry-night.jpg` | The Starry Night | Vincent van Gogh (1889) — Wikimedia Commons | Public domain |
| `video/lujiazui-night-timelapse.webm` | Night timelapse, Lujiazui | Wikimedia Commons | CC0 1.0 |
| `media/kimiko-ishizaka-goldberg-aria.lrc` | Original lyrics written for this QA | HD2Lab | Internal |

Cover images embedded into two QA audio files are the Klimt and Hokusai works
above (public domain), added with FFmpeg for the artwork test.

## Icons

The Studio's icon set is drawn inline in `src/components/Icons.tsx` from simple
paths written for this project; no third-party icon font is used.
