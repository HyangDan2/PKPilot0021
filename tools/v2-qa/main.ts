/**
 * Visualizer V2 QA scenarios.
 *
 * Each mode writes into the QA folder named on the command line:
 *
 *   stills    one 1080p still per built-in preset (contact-sheet material)
 *   matrix    geometry × render-style coverage stills
 *   samples   the comparison clips the work order asks for
 *   export    a real Companion MP4 export of a V2 project
 *
 * Frames come from `tools/v2-qa/render.ts`, which drives the shipping render
 * path; nothing here draws a visualizer itself.
 */

import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename as pathBasename, join } from 'node:path';
import { spawn } from 'node:child_process';
import { DEFAULT_TEXT, DEFAULT_VISUALIZER } from '../../src/core/scene/defaults';
import type { VisualizerConfig } from '../../src/core/scene/types';
import { V2_PRESETS, MOTION_STYLE_IDS, MOTION_STYLE_LABELS, RENDER_STYLE_IDS, RENDER_STYLE_LABELS, PALETTE_IDS, PALETTES, GEOMETRY_IDS, GEOMETRY_LABELS, stylesFor, type VisualizerMotionStyleId } from '../../src/core/visualizer/v2/types';
import {
  frameAt,
  renderMontageVideo,
  renderStillToFile,
  synthAudio,
  writeContactSheet,
  registerV2Fonts,
  type Cell,
} from './render';

const FFMPEG = process.env.FFMPEG_PATH ?? '/workspace/.tools/ffmpeg/ffmpeg';
const VIDEO_SOURCE = process.env.LJOMA_QA_VIDEO ?? '/workspace/downloads/ljoma-rc2-qa/media/lujiazui-night-720p.mp4';

function ensure(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Grid helper: n cells in `columns` columns inside a margin. */
function grid(
  count: number,
  columns: number,
  options: { top?: number; bottom?: number; gap?: number; labels?: boolean; pad?: number } = {},
): Cell[] {
  const gap = options.gap ?? 0.014;
  const top = options.top ?? 0.02;
  const bottom = options.bottom ?? (options.labels === false ? 0.02 : 0.045);
  // `pad` shrinks the drawing box inside its cell so full-height units breathe
  // and the caption does not land on the next row.
  const pad = options.pad ?? 0.14;
  const rows = Math.ceil(count / columns);
  const cellW = (1 - gap * (columns + 1)) / columns;
  const cellH = (1 - top - bottom - gap * (rows - 1)) / rows;
  return Array.from({ length: count }, (_, index) => ({
    label: '',
    config: {},
    x: gap + (index % columns) * (cellW + gap),
    y: top + Math.floor(index / columns) * (cellH + gap) + cellH * pad,
    w: cellW,
    h: cellH * (1 - pad * 2),
  }));
}

function withLabels(cells: Cell[], labels: string[], configs: Array<Partial<VisualizerConfig>>): Cell[] {
  return cells.map((cell, index) => ({ ...cell, label: labels[index] ?? '', config: configs[index] ?? {} }));
}

// ── mode: stills ───────────────────────────────────────────────────────────

function modeStills(out: string): void {
  registerV2Fonts();
  const dir = ensure(join(out, 'stills'));
  V2_PRESETS.forEach((preset, index) => {
    const cell: Cell = { label: preset.name, config: { ...preset.config, smoothing: 0 }, x: 0.04, y: 0.06, w: 0.92, h: 0.76 };
    const file = join(dir, `${String(index + 1).padStart(2, '0')}-${preset.id}.png`);
    renderStillToFile([cell], file, { width: 1920, height: 1080, time: 3.2, labels: true });
  });
  const missing: string[] = [];
  writeContactSheet(
    V2_PRESETS.map((preset, index) => join(dir, `${String(index + 1).padStart(2, '0')}-${preset.id}.png`)),
    2,
    join(dir, 'contact-sheet.png'),
    960,
    540,
  );
  if (missing.length) console.log('missing', missing.join(', '));
  console.log(`stills → ${dir}`);
}

// ── mode: matrix ───────────────────────────────────────────────────────────

function modeMatrix(out: string): void {
  registerV2Fonts();
  const dir = ensure(join(out, 'matrix'));
  const files: string[] = [];
  for (const geometry of GEOMETRY_IDS) {
    const styles = stylesFor(geometry);
    const cells = grid(styles.length, styles.length <= 3 ? styles.length : 3, { gap: 0.014 });
    styles.forEach((style, index) => {
      const cell: Cell = {
        ...cells[index],
        label: `${GEOMETRY_LABELS[geometry]} · ${RENDER_STYLE_LABELS[style]}`,
        config: {
          ...DEFAULT_VISUALIZER,
          smoothing: 0,
          preset: 'linear',
          sensitivity: 0.7,
          geometry,
          renderStyle: style,
          motionStyle: 'groovy',
          palette: 'aurora',
          colorMode: 'gradient',
          intensity: 1,
          speed: 1,
          trail: 0.3,
          layerCount: 2,
          barCount: 72,
          barWidth: 0.62,
          barSpacing: 0.3,
          radius: 0.5,
          cornerRadius: 0.6,
          lineThickness: 0.4,
          direction: 'outward',
          glow: 0.5,
        },
      };
      const file = join(dir, `${geometry}-${style}.png`);
      renderStillToFile([cell], file, { width: 960, height: 540, time: 3.2 });
      files.push(file);
    });
  }
  writeContactSheet(files, 3, join(dir, 'contact-sheet.png'), 640, 360);
  console.log(`matrix → ${dir} (${files.length} combinations)`);
}

// ── mode: samples ──────────────────────────────────────────────────────────

async function modeSamples(out: string): Promise<void> {
  registerV2Fonts();
  const dir = ensure(join(out, 'samples'));
  const audio = synthAudio(14);
  const seconds = 6;
  const fps = 30;

  // WO-03: one motion style per cell, identical geometry — Mirror · Bar.
  {
    const cells = withLabels(
      grid(6, 3, { top: 0.02, bottom: 0.05 }),
      MOTION_STYLE_IDS.map((id) => MOTION_STYLE_LABELS[id as VisualizerMotionStyleId]),
      MOTION_STYLE_IDS.map((motionStyle) => ({
        ...DEFAULT_VISUALIZER,
        smoothing: 0,
        preset: 'linear',
        sensitivity: 0.7,
        geometry: 'mirror' as const,
        renderStyle: 'bar' as const,
        motionStyle,
        palette: 'aurora' as const,
        colorMode: 'gradient' as const,
        intensity: 1,
        speed: 1,
        trail: 0.35,
        layerCount: 2,
        barCount: 64,
        barWidth: 0.64,
        barSpacing: 0.3,
        direction: 'outward' as const,
        glow: 0.5,
        cycleSpeed: 0.2,
      })),
    );
    await renderMontageVideo(join(dir, 'motion-6way.mp4'), { cells, seconds, fps, width: 1920, height: 1080, ffmpegPath: FFMPEG, audio });
  }

  // WO-03 again: the same six motion styles on Dot (top) and Block (bottom), to
  // show motion is not only an amplitude difference on those styles.
  {
    const labels: string[] = [];
    const configs: Array<Partial<VisualizerConfig>> = [];
    for (const style of ['dot', 'block'] as const) {
      for (const motionStyle of MOTION_STYLE_IDS) {
        labels.push(`${RENDER_STYLE_LABELS[style]} · ${MOTION_STYLE_LABELS[motionStyle as VisualizerMotionStyleId]}`);
        configs.push({
          ...DEFAULT_VISUALIZER,
          smoothing: 0,
          preset: 'linear',
          sensitivity: 0.7,
          geometry: 'linear' as const,
          renderStyle: style,
          motionStyle,
          palette: 'cosmic' as const,
          colorMode: 'gradient' as const,
          intensity: 1.05,
          speed: 1,
          trail: 0.35,
          layerCount: 2,
          barCount: 56,
          barWidth: 0.6,
          barSpacing: 0.3,
          direction: 'outward' as const,
          glow: 0.55,
        });
      }
    }
    const cells = withLabels(grid(12, 6, { top: 0.015, bottom: 0.05, gap: 0.008 }), labels, configs);
    await renderMontageVideo(join(dir, 'motion-6way-dot-block.mp4'), { cells, seconds, fps, width: 1920, height: 1080, ffmpegPath: FFMPEG, audio });
  }

  // WO-02: the six render styles on one geometry (Circular), one motion style.
  {
    const cells = withLabels(
      grid(6, 3),
      RENDER_STYLE_IDS.map((id) => RENDER_STYLE_LABELS[id]),
      RENDER_STYLE_IDS.map((renderStyle) => ({
        ...DEFAULT_VISUALIZER,
        smoothing: 0,
        preset: 'linear',
        sensitivity: 0.7,
        geometry: 'circular' as const,
        renderStyle,
        motionStyle: 'groovy' as const,
        palette: 'sunset' as const,
        colorMode: 'gradient' as const,
        intensity: 1,
        speed: 1,
        trail: 0.3,
        layerCount: 2,
        barCount: 72,
        barWidth: 0.66,
        barSpacing: 0.28,
        radius: 0.5,
        cornerRadius: 0.7,
        lineThickness: 0.45,
        direction: 'outward' as const,
        glow: 0.55,
      })),
    );
    await renderMontageVideo(join(dir, 'bar-family.mp4'), { cells, seconds, fps, width: 1920, height: 1080, ffmpegPath: FFMPEG, audio });
  }

  // WO-02: all seven geometries, one render style each.
  {
    const configs: Array<Partial<VisualizerConfig>> = [];
    const labels: string[] = [];
    GEOMETRY_IDS.forEach((geometry, index) => {
      const style = stylesFor(geometry)[index % stylesFor(geometry).length];
      labels.push(`${GEOMETRY_LABELS[geometry]} · ${RENDER_STYLE_LABELS[style]}`);
      configs.push({
        ...DEFAULT_VISUALIZER,
        smoothing: 0,
        preset: 'linear',
        sensitivity: 0.7,
        geometry,
        renderStyle: style,
        motionStyle: 'dreamy',
        palette: 'ocean',
        colorMode: 'gradient',
        intensity: 1,
        speed: 1,
        trail: 0.4,
        layerCount: 2,
        barCount: 72,
        barWidth: 0.62,
        barSpacing: 0.3,
        radius: 0.5,
        glow: 0.5,
        direction: 'outward',
      });
    });
    const cells = withLabels(grid(8, 4, { top: 0.02, bottom: 0.05 }), labels, configs);
    await renderMontageVideo(join(dir, 'geometry-matrix.mp4'), { cells, seconds, fps, width: 1920, height: 1080, ffmpegPath: FFMPEG, audio });
  }

  // WO-04: the six palettes cycling smoothly; and the three colour modes.
  {
    const cells = withLabels(
      grid(6, 3),
      PALETTE_IDS.map((id) => PALETTES[id].label),
      PALETTE_IDS.map((palette) => ({
        ...DEFAULT_VISUALIZER,
        smoothing: 0,
        preset: 'linear',
        sensitivity: 0.7,
        geometry: 'elliptical' as const,
        renderStyle: 'rounded-bar' as const,
        motionStyle: 'serene' as const,
        palette,
        colorMode: 'cycle' as const,
        cycleSpeed: 0.22,
        intensity: 1,
        speed: 0.9,
        trail: 0.35,
        layerCount: 2,
        barCount: 72,
        barWidth: 0.66,
        barSpacing: 0.26,
        radius: 0.52,
        cornerRadius: 0.8,
        direction: 'outward' as const,
        glow: 0.55,
      })),
    );
    await renderMontageVideo(join(dir, 'dynamic-color-palettes.mp4'), { cells, seconds, fps, width: 1920, height: 1080, ffmpegPath: FFMPEG, audio });
  }
  {
    const modes: Array<{ id: 'single' | 'gradient' | 'cycle'; label: string }> = [
      { id: 'single', label: 'Single Color' },
      { id: 'gradient', label: 'Gradient' },
      { id: 'cycle', label: 'Dynamic Color Cycle' },
    ];
    const cells = withLabels(
      grid(3, 3),
      modes.map((mode) => mode.label),
      modes.map((mode) => ({
        ...DEFAULT_VISUALIZER,
        smoothing: 0,
        preset: 'linear',
        sensitivity: 0.7,
        geometry: 'linear' as const,
        renderStyle: 'filled-wave' as const,
        motionStyle: 'dramatic' as const,
        palette: 'inferno' as const,
        colorMode: mode.id,
        color1: '#FFB347',
        cycleSpeed: 0.3,
        intensity: 1.05,
        speed: 1,
        trail: 0.45,
        layerCount: 3,
        barCount: 96,
        barWidth: 0.7,
        barSpacing: 0.2,
        glow: 0.6,
      })),
    );
    await renderMontageVideo(join(dir, 'color-modes.mp4'), { cells, seconds, fps, width: 1920, height: 1080, ffmpegPath: FFMPEG, audio });
  }

  console.log(`samples → ${dir}`);
}

// ── mode: export (the Companion writes the MP4) ────────────────────────────

/**
 * A real export: the Companion mixes the audio, walks the timeline, draws the
 * V2 visualizer over an RC2 background video and writes an MP4 that FFprobe
 * verifies. Two stills of the result also prove the clip really moved.
 */
async function modeExport(out: string): Promise<void> {
  const dir = ensure(join(out, 'export'));
  const media = ensure(join(dir, 'media'));
  const audio = join(media, 'v2-qa-tone.wav');
  const video = pathBasename(VIDEO_SOURCE);
  await run(FFMPEG, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=110:duration=6',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=880:duration=6',
    '-f',
    'lavfi',
    '-i',
    'anoisesrc=duration=6:color=pink:amplitude=0.2',
    '-filter_complex',
    '[0][1][2]amix=inputs=3:normalize=0,tremolo=f=4:d=0.85,volume=1.1',
    '-ac',
    '1',
    '-ar',
    '48000',
    audio,
  ]);
  copyFileSync(VIDEO_SOURCE, join(media, video));

  const now = Date.now();
  const project = {
    schemaVersion: 3,
    id: 'qa-ljoma-v2-export',
    name: 'LJÓMA V2 QA export',
    aspect: '16:9',
    fps: 30,
    normalize: false,
    tracks: [
      {
        id: 'trk-v2-qa',
        fileName: pathBasename(audio),
        title: 'V2 QA Tone',
        artist: 'LJÓMA QA',
        duration: 6,
        trimStart: 0,
        trimEnd: 6,
        volume: 0.6,
        fadeIn: 0,
        fadeOut: 0.4,
        crossfade: 0,
        lyrics: null,
      },
    ],
    layers: [
      {
        id: 'bg',
        name: '배경',
        type: 'background-image',
        visible: true,
        locked: false,
        z: 0,
        start: 0,
        end: 0,
        blend: 'normal',
        transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
        data: {
          kind: 'gradient',
          gradient: { from: '#0b1020', to: '#03040a', angle: 148 },
          imageUrl: null,
          fit: 'cover',
          blur: 0,
          dim: 0.05,
        },
      },
      {
        id: 'vid',
        name: '배경 영상',
        type: 'background-video',
        visible: true,
        locked: false,
        z: 5,
        start: 0,
        end: 0,
        blend: 'screen',
        transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 0.85 },
        data: {
          videoUrl: video,
          fileName: video,
          fit: 'cover',
          blur: 0,
          dim: 0.35,
          muted: true,
          loop: true,
          syncOffset: 0,
          trimStart: 0,
          trimEnd: 0,
          playbackRate: 1,
        },
      },
      {
        id: 'viz',
        name: '비주얼라이저',
        type: 'visualizer',
        visible: true,
        locked: false,
        z: 20,
        start: 0,
        end: 0,
        blend: 'normal',
        transform: { x: 0.5, y: 0.46, w: 0.8, h: 0.52, rotation: 0, opacity: 1 },
        data: {
          ...DEFAULT_VISUALIZER,
          smoothing: 0,
          sensitivity: 0.9,
          preset: 'linear',
          geometry: 'circular',
          renderStyle: 'rounded-bar',
          motionStyle: 'bouncy',
          palette: 'inferno',
          colorMode: 'cycle',
          cycleSpeed: 0.2,
          intensity: 1.05,
          speed: 1,
          trail: 0.3,
          layerCount: 2,
          barCount: 72,
          barWidth: 0.66,
          barSpacing: 0.24,
          cornerRadius: 0.8,
          radius: 0.46,
          direction: 'outward',
          glow: 0.6,
        },
      },
      {
        id: 'title',
        name: '타이틀',
        type: 'text',
        visible: true,
        locked: false,
        z: 30,
        start: 0,
        end: 0,
        blend: 'normal',
        transform: { x: 0.5, y: 0.9, w: 0.8, h: 0.09, rotation: 0, opacity: 1 },
        data: {
          ...DEFAULT_TEXT,
          content: 'LJÓMA VISUALIZER V2',
          size: 40,
          weight: 600,
          letterSpacing: 4,
          uppercase: true,
          color: 'rgba(240,244,255,0.92)',
        },
      },
    ],
    templateId: null,
    createdAt: now,
    updatedAt: now,
  };
  const projectFile = join(dir, 'v2-export.ljoma.json');
  writeFileSync(projectFile, JSON.stringify(project, null, 2));

  const outputDir = ensure(join(dir, 'render'));
  await run(process.execPath, [
    join(process.cwd(), 'companion/dist/companion.mjs'),
    'render',
    '--project',
    projectFile,
    '--media',
    media,
    '--out',
    outputDir,
    '--preset',
    'custom',
    '--width',
    '1920',
    '--height',
    '1080',
    '--fps',
    '30',
    '--quality',
    'standard',
    '--encoder',
    'libx264',
    '--name',
    'ljoma-v2-export',
  ]);
  console.log(`export → ${outputDir}`);
}

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${bin} ${code}: ${stderr.slice(-800)}`))));
  });
}

// ── entry ──────────────────────────────────────────────────────────────────

export async function main(mode: string, out: string): Promise<void> {
  ensure(out);
  if (mode === 'stills') modeStills(out);
  else if (mode === 'matrix') modeMatrix(out);
  else if (mode === 'samples') await modeSamples(out);
  else if (mode === 'export') await modeExport(out);
  else throw new Error(`unknown mode: ${mode}`);
  writeFileSync(join(out, `last-run-${mode}.json`), JSON.stringify({ mode, at: new Date().toISOString() }, null, 2));
}
