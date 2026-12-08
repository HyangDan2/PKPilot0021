/**
 * Cover Layout — Lyrics QA renders.
 *
 * Every picture is drawn by the shipping path: `renderFrame` → `renderScene`
 * with the same `LyricsView` the Studio hands the canvas, on the Skia surface
 * the companion renders MP4 frames with. The projects are ordinary
 * `ProjectState` objects with an LRC on the clip, so what is shown here is what
 * the preview and the export draw for the same project and the same second.
 *
 * Outputs (reported as JSON):
 *   <out>/03-lyrics/            four layouts × four presentations
 *   <out>/04-languages/         Korean / English / Japanese at one layout
 *   <out>/05-no-lyrics/         a track with no LRC — nothing drawn
 *   <out>/06-portrait/          the same set in 9:16
 *   <out>/07-comparison.png     4 layouts × [한글 · 영문 · 일본어 · 무가사]
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Canvas } from 'skia-canvas';
import { renderFrame } from '../../src/core/render/frame';
import { registerImage } from '../../src/core/render/scene';
import { createProject, type ProjectState } from '../../src/core/project/types';
import { compOf } from '../../src/core/scene/defaults';
import type { TrackClip } from '../../src/core/audio/types';
import { buildTimeline } from '../../src/core/audio/timeline';
import { tokensAt } from '../../src/core/render/tokens';
import type { VisualizerFrame } from '../../src/core/visualizer/frame';
import type { AudioAnalysis } from '../../src/core/audio/analysis';
import { lyricsView } from '../../src/core/render/lyrics';
import { parseLrc } from '../../src/upstream/sona/LrcParser';
import { applyCoverLyrics, applyCoverPreset, lyricsLayerOf, readCoverState } from '../../src/core/cover/apply';
import { LYRICS_PRESENTATION_IDS, type LyricsPresentationId } from '../../src/core/cover/lyrics';
import type { CoverPresetId } from '../../src/core/cover/types';
import type { AspectId } from '../../src/core/scene/types';
import { installSkiaSurface, label, load, save, sheet, useFonts, type SheetCell } from './common';

const PRESETS: CoverPresetId[] = ['cover-left', 'center-focus', 'bottom-card', 'floating-frame'];
const PRESET_LABEL: Record<CoverPresetId, string> = {
  'cover-left': 'Cover Left',
  'center-focus': 'Center Focus',
  'bottom-card': 'Bottom Card',
  'floating-frame': 'Floating Frame',
};
const PRESENTATION_LABEL: Record<LyricsPresentationId, string> = {
  'minimal-caption': 'Minimal Caption',
  'lyric-focus': 'Lyric Focus',
  scrolling: 'Scrolling Lyrics',
  cinematic: 'Cinematic Lyrics',
};

const LRC_KO = `[ti:새벽 세 시의 드라이브]
[00:00.00]창밖으로 번지는 불빛
[00:03.20]우리는 아직 깨어 있고
[00:06.40]라디오는 낮은 목소리로
[00:09.60]지나간 계절을 불러
[00:12.80]멈춘 신호등 앞에서
[00:16.00]숨을 고르는 너의 옆얼굴
[00:19.20]이 밤이 조금 더 길었으면
[00:22.40]하고 나는 생각했어
[00:25.60]새벽 세 시의 드라이브
[00:28.80]끝나지 않았으면 좋겠어
`;

const LRC_EN = `[ti:Night Drive]
[00:00.00]Headlights on the empty road
[00:03.20]We are still awake, still slow
[00:06.40]The radio is a quiet voice
[00:09.60]Calling back the seasons gone
[00:12.80]At the light that will not change
[00:16.00]You take a breath beside me
[00:19.20]I wish this night were longer
[00:22.40]I wish the road would wait for us
[00:25.60]Night drive, night drive
[00:28.80]Do not take us home
`;

const LRC_JA = `[ti:夜のドライブ]
[00:00.00]窓の外ににじむ光
[00:03.20]まだ眠らない街の音
[00:06.40]ラジオは低い声で
[00:09.60]過ぎた季節を呼んでいる
[00:12.80]変わらない信号の前で
[00:16.00]息を整える君の横顔
[00:19.20]この夜がもう少し長ければと
[00:22.40]僕は思っていた
[00:25.60]夜のドライブ
[00:28.80]終わらなければいいのに
`;

const LYRICS = { ko: LRC_KO, en: LRC_EN, ja: LRC_JA } as const;
type Language = keyof typeof LYRICS;

const TITLES: Record<Language, { title: string; artist: string; album: string }> = {
  ko: { title: '새벽 세 시의 드라이브', artist: '하늘과 바다', album: '야간 주행' },
  en: { title: 'Night Drive', artist: 'HD2Lab', album: 'Golden Hour' },
  ja: { title: '夜のドライブ', artist: '夜空と海', album: '真夜中' },
};

function clip(language: Language | null): TrackClip {
  const meta = TITLES[language ?? 'en'];
  return {
    id: 'clip-1',
    fileName: 'golden-hour.mp3',
    title: meta.title,
    artist: meta.artist,
    album: meta.album,
    trackNo: 3,
    year: '2026',
    codec: 'mp3',
    container: 'MPEG',
    duration: 32,
    sampleRate: 44100,
    channels: 2,
    bitrate: 320000,
    trimStart: 0,
    trimEnd: 32,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    crossfade: 0,
    lyrics: language ? LYRICS[language] : null,
    missing: false,
  };
}

/** A clip whose only at the composition size, with a cover image registered. */
function projectFor(options: {
  preset: CoverPresetId;
  presentation: LyricsPresentationId;
  language: Language | null;
  aspect: AspectId;
}): ProjectState {
  const base = createProject('Lyrics — Playlist Cover', options.aspect);
  let project: ProjectState = {
    ...base,
    tracks: [clip(options.language)],
    layers: base.layers.map((layer) => {
      if (layer.type === 'background-image') {
        return { ...layer, visible: true, data: { ...layer.data, kind: 'image' as const, imageUrl: 'qa://lyrics-background' } };
      }
      return layer;
    }),
  };
  project = applyCoverLyrics(project, {
    presentation: options.presentation,
    visible: true,
    followCover: true,
    restyle: true,
  });
  project = applyCoverPreset(project, options.preset);
  return project;
}

function syntheticFrame(time: number, progress: number): VisualizerFrame {
  const bars = new Float32Array(72);
  for (let index = 0; index < bars.length; index += 1) {
    const falloff = 1 - index / 110;
    const pulse = 0.52 + 0.48 * Math.abs(Math.sin(index * 0.27 + time * 0.9));
    const tilt = 0.72 + 0.28 * Math.sin(index * 0.08 + 1.2);
    bars[index] = Math.min(1, 0.14 + 0.78 * pulse * falloff * tilt);
  }
  const wave = new Float32Array(160);
  for (let index = 0; index < wave.length; index += 1) wave[index] = Math.sin((index / wave.length) * Math.PI * 6 + time * 1.4) * 0.32;
  return { bars, wave, level: 0.58, bass: 0.71, mid: 0.52, treble: 0.4, peak: 0.82, progress, time };
}

function syntheticAnalysis(time: number, progress: number): AudioAnalysis {
  return {
    time,
    rms: 0.34,
    energy: 0.58,
    bass: 0.71,
    mid: 0.52,
    treble: 0.4,
    bassPulse: 0.62,
    beat: 0.2,
    bands: [0.7, 0.63, 0.55, 0.48, 0.42, 0.36, 0.3, 0.24],
    progress,
  };
}

interface RenderOptions {
  cover: Parameters<typeof registerImage>[1] | null;
  time: number;
  width?: number;
  height?: number;
}

function renderStill(project: ProjectState, options: RenderOptions): Canvas {
  const comp = compOf(project.aspect);
  const width = options.width ?? comp.width;
  const height = options.height ?? comp.height;
  const timeline = buildTimeline(project.tracks);
  const progress = timeline.total > 0 ? options.time / timeline.total : 0;
  const clipText = project.tracks[0]?.lyrics ?? null;
  const lyrics = clipText ? lyricsView(parseLrc(clipText).lines, options.time) : null;
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const scale = width / comp.width;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  renderFrame(ctx, {
    project,
    time: options.time,
    duration: timeline.total,
    visualizer: syntheticFrame(options.time, progress),
    lyrics,
    tokens: tokensAt(project, timeline, options.time),
    artwork: options.cover as unknown as CanvasImageSource | null,
    background: null,
    backgroundVideo: null,
    analysis: syntheticAnalysis(options.time, progress),
    // The editor draws placeholders; the export never does. Drawing with the
    // export's flag is the stricter of the two, so the sheets show what ships.
    showPlaceholders: false,
  });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

/** The second every picture is taken at: the third line, mid-transition. */
const TIME = 6.4;

export interface LyricsRunOptions {
  outDir: string;
  fontDir: string;
  background: string;
  cover: string;
  time?: number;
}

export interface LyricsRunReport {
  lyrical: string[];
  presentations: string[];
  languages: string[];
  noLyrics: string[];
  portrait: string[];
  comparison: string;
  pairs: Array<{ preset: CoverPresetId; presentation: LyricsPresentationId; overlap: string[] }>;
}

/** Which boxes of the frame share pixels — the same rule the unit test holds. */
function collidingPairs(project: ProjectState): string[] {
  const boxes: Array<{ name: string; x: number; y: number; w: number; h: number }> = [];
  for (const layer of project.layers) {
    if (!layer.visible) continue;
    const name =
      layer.type === 'album-artwork'
        ? 'art'
        : layer.type === 'visualizer'
          ? 'visualizer'
          : layer.type === 'lyrics'
            ? 'lyrics'
            : layer.type === 'text'
              ? `text:${layer.data.role ?? 'plain'}`
              : null;
    if (!name) continue;
    boxes.push({ name, x: layer.transform.x, y: layer.transform.y, w: layer.transform.w, h: layer.transform.h });
  }
  const pairs: string[] = [];
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2) pairs.push(`${a.name} × ${b.name}`);
    }
  }
  return pairs;
}

export function run(options: LyricsRunOptions): LyricsRunReport {
  useFonts(options.fontDir);
  installSkiaSurface();
  const time = options.time ?? TIME;
  const background = load(options.background);
  const cover = load(options.cover);
  registerImage('qa://lyrics-background', background as unknown as CanvasImageSource);
  registerImage('qa://lyrics-cover', cover as unknown as CanvasImageSource);

  const dirs = {
    lyrics: join(options.outDir, '03-lyrics'),
    languages: join(options.outDir, '04-languages'),
    noLyrics: join(options.outDir, '05-no-lyrics'),
    portrait: join(options.outDir, '06-portrait'),
  };
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });

  const report: LyricsRunReport = {
    lyrical: [],
    presentations: [],
    languages: [],
    noLyrics: [],
    portrait: [],
    comparison: '',
    pairs: [],
  };

  // ── 1. four layouts × four presentations ────────────────────────────────
  const byPresentation: Record<string, SheetCell[]> = {};
  for (const presentation of LYRICS_PRESENTATION_IDS) {
    const cells: SheetCell[] = [];
    for (const preset of PRESETS) {
      const project = projectFor({ preset, presentation, language: 'ko', aspect: '16:9' });
      report.pairs.push({ preset, presentation, overlap: collidingPairs(project) });
      const canvas = renderStill(project, { cover, time });
      const file = join(dirs.lyrics, `${preset}__${presentation}.png`);
      save(canvas, file);
      report.lyrical.push(file);
      cells.push({ canvas, label: `${PRESET_LABEL[preset]} — ${PRESENTATION_LABEL[presentation]}` });
    }
    byPresentation[presentation] = cells;
    const sheetFile = join(dirs.lyrics, `sheet-${presentation}.png`);
    save(sheet(cells, 2, 780, `${PRESENTATION_LABEL[presentation]} — four cover layouts, 한글`), sheetFile);
    report.presentations.push(sheetFile);
  }

  // ── 2. the four lyric layouts side by side, per language ────────────────
  const languageCells: SheetCell[] = [];
  for (const language of ['ko', 'en', 'ja'] as Language[]) {
    for (const presentation of LYRICS_PRESENTATION_IDS) {
      const project = projectFor({ preset: 'center-focus', presentation, language, aspect: '16:9' });
      const canvas = renderStill(project, { cover, time });
      const file = join(dirs.languages, `${language}__${presentation}.png`);
      save(canvas, file);
      report.languages.push(file);
      languageCells.push({ canvas, label: `${language.toUpperCase()} — ${PRESENTATION_LABEL[presentation]}` });
    }
  }
  const languageSheet = join(dirs.languages, 'languages-ko-en-ja.png');
  save(sheet(languageCells, 4, 540, '한글 · 영문 · 일본어 — Center Focus, four lyric layouts'), languageSheet);
  report.languages.push(languageSheet);

  // ── 3. a track with no LRC: nothing drawn, nothing reserved ─────────────
  const silentCells: SheetCell[] = [];
  for (const preset of PRESETS) {
    const project = projectFor({ preset, presentation: 'lyric-focus', language: null, aspect: '16:9' });
    const lyrics = lyricsLayerOf(project.layers);
    const canvas = renderStill(project, { cover, time });
    const file = join(dirs.noLyrics, `${preset}.png`);
    save(canvas, file);
    report.noLyrics.push(file);
    silentCells.push({
      canvas,
      label: `${PRESET_LABEL[preset]} — no LRC · lyric layer ${lyrics?.visible ? 'on' : 'off'}, nothing drawn`,
    });
  }
  const silentSheet = join(dirs.noLyrics, 'no-lyrics-4up.png');
  save(sheet(silentCells, 2, 780, '무가사 음원 — placeholder도 빈 판도 없다'), silentSheet);
  report.noLyrics.push(silentSheet);

  // ── 4. portrait ─────────────────────────────────────────────────────────
  const portraitCells: SheetCell[] = [];
  for (const presentation of LYRICS_PRESENTATION_IDS) {
    for (const preset of ['cover-left', 'center-focus'] as CoverPresetId[]) {
      const project = projectFor({ preset, presentation, language: 'ko', aspect: '9:16' });
      report.pairs.push({ preset, presentation, overlap: collidingPairs(project) });
      const canvas = renderStill(project, { cover, time, width: 608, height: 1080 });
      const file = join(dirs.portrait, `${preset}__${presentation}.png`);
      save(canvas, file);
      report.portrait.push(file);
      portraitCells.push({ canvas, label: `${PRESET_LABEL[preset]} — ${PRESENTATION_LABEL[presentation]}` });
    }
  }
  const portraitSheet = join(dirs.portrait, 'portrait-8up.png');
  save(sheet(portraitCells, 4, 380, '9:16 — same hierarchy, stacked', 1080 / 608), portraitSheet);
  report.portrait.push(portraitSheet);

  // ── 5. one sheet: four layouts × [한글 · 영문 · 일본어 · 무가사] ─────────
  const comparison = new Canvas(4 * 620 + 5 * 18 + 60, 4 * 349 + 5 * 18 + 120);
  const cctx = comparison.getContext('2d') as unknown as CanvasRenderingContext2D;
  cctx.fillStyle = '#080a14';
  cctx.fillRect(0, 0, comparison.width, comparison.height);
  label(cctx, 'Cover Layout × Lyrics — 겹침 없음 · 한글 / 영문 / 일본어 / 무가사', 30, 26, 30, '#eef1ff', 700);
  const columns = ['한글 · Lyric Focus', '영문 · Lyric Focus', '일본어 · Lyric Focus', '무가사 · 아무것도 안 그림'];
  for (let row = 0; row < PRESETS.length; row += 1) {
    const preset = PRESETS[row];
    for (let column = 0; column < 4; column += 1) {
      const language: Language | null = column === 3 ? null : (['ko', 'en', 'ja'] as Language[])[column];
      const project = projectFor({ preset, presentation: 'lyric-focus', language, aspect: '16:9' });
      const canvas = renderStill(project, { cover, time });
      const x = 30 + column * (620 + 18);
      const y = 110 + row * (349 + 18);
      cctx.drawImage(canvas as unknown as CanvasImageSource, x, y, 620, 349);
      if (row === 0) label(cctx, columns[column], x + 2, 74, 19, '#c7cff2', 500);
      if (column === 0) label(cctx, PRESET_LABEL[preset], x + 2, y - 22, 18, '#9aa4c6', 600);
    }
  }
  const comparisonFile = join(options.outDir, '07-comparison.png');
  save(comparison, comparisonFile);
  report.comparison = comparisonFile;

  void readCoverState;
  return report;
}
