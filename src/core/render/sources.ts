/**
 * Frame sources shared by the preview and the offline renderer.
 *
 * `renderFrame` needs more than the project: the visualizer frame, the analysis
 * of the same moment, the lyric view, the token strings and the artwork. Phase A
 * and B computed those inside `StudioController`, which a headless renderer
 * cannot use. They live here now and both callers share them, so "preview equals
 * render" is a property of one code path rather than two look-alikes.
 *
 * Analysis policy (Phase C, C-02/C-03): the spectrum comes from the *timeline
 * audio at the moment*, summing every clip that is audible there at unity clip
 * gain. That is the sample-accurate material of the final mix (faders and
 * crossfade ramps are not folded in, so the visualizer follows the music rather
 * than the mixer), and it is identical for the preview and the render.
 */

import { clipAt, sourceTimeAt, type Timeline } from '../audio/timeline';
import type { ProjectState } from '../project/types';
import type { VisualizerConfig } from '../scene/types';
import type { LrcLine } from '../../upstream/sona/LrcParser';
import { analysisFromFrame, type AudioAnalysis } from '../audio/analysis';
import {
  analyzeMono,
  fftNearest,
  windowSpectrum,
  windowWave,
  type AnalysisSource,
} from '../visualizer/fft';
import { buildFrame, silentFrame, smoothFrame, type VisualizerFrame } from '../visualizer/frame';
import { lyricsView, type LyricsView } from './lyrics';
import { tokensAt } from './tokens';

/** The decoded audio of one clip: mono samples plus their rate. */
export interface ClipAnalysisAudio {
  sampleRate: number;
  mono: Float32Array;
}

export type ClipAudioLookup = (clipId: string) => ClipAnalysisAudio | null | undefined;
export type ClipLrcLookup = (clipId: string) => LrcLine[] | null | undefined;

/** Every clip audible at `time`, in timeline order (crossfades overlap). */
export function clipsAt(timeline: Timeline, time: number): typeof timeline.clips {
  return timeline.clips.filter((clip) => time >= clip.start - 1e-6 && time < clip.end);
}

/** The visualizer layer's config, or null when the scene has none. */
export function visualizerConfigOf(project: Pick<ProjectState, 'layers'>): VisualizerConfig | null {
  const layer = project.layers.find((item) => item.type === 'visualizer');
  return layer && layer.type === 'visualizer' ? layer.data : null;
}

/**
 * Analysis window at a moment, mixed from every audible clip.
 *
 * With one audible clip this is exactly `analyzeMono(mono, rate, local, size)`,
 * which is what the preview used in Phase B; with a crossfade the two clips are
 * summed sample by sample first, so the window is the FFT of the mixed signal.
 */
export function analysisAtTimeline(
  lookup: ClipAudioLookup,
  timeline: Timeline,
  time: number,
  fftSize: number,
): AnalysisSource | null {
  const size = fftNearest(fftSize);
  const audible = clipsAt(timeline, time)
    .map((clip) => ({ clip, audio: lookup(clip.id), local: sourceTimeAt(clip, time) }))
    .filter((entry): entry is { clip: (typeof entry)['clip']; audio: ClipAnalysisAudio; local: number } => Boolean(entry.audio));
  if (!audible.length) return null;
  if (audible.length === 1) {
    const { audio, local } = audible[0];
    return analyzeMono(audio.mono, audio.sampleRate, local, size);
  }

  const rate = audible[0].audio.sampleRate;
  const wave = new Float32Array(size);
  for (const { audio, local } of audible) {
    for (let i = 0; i < size; i += 1) {
      const localTime = local + (i - size / 2) / rate;
      const index = Math.round(localTime * audio.sampleRate);
      if (index < 0 || index >= audio.mono.length) continue;
      wave[i] += audio.mono[index];
    }
  }
  return {
    spectrum: windowSpectrum(wave, size, 0),
    wave: windowWave(wave, size, 0),
    sampleRate: rate,
    fftSize: size,
  };
}

/** Visualizer frame at a moment, optionally smoothed against the previous one. */
export function visualizerAt(
  lookup: ClipAudioLookup,
  timeline: Timeline,
  config: VisualizerConfig,
  time: number,
  previous: VisualizerFrame | null,
): VisualizerFrame {
  const progress = timeline.total > 0 ? time / timeline.total : 0;
  const source = analysisAtTimeline(lookup, timeline, time, config.fftSize);
  if (!source) {
    // A gap between clips: decay the previous shape, never jump randomly.
    const silent = silentFrame(progress, time);
    return previous ? smoothFrame(previous, silent, config.smoothing) : silent;
  }
  const built = buildFrame(source, config, progress, time);
  if (!previous) return built;
  return smoothFrame(previous, built, config.smoothing);
}

/**
 * The visualizer frame a continuous render would have at `time`.
 *
 * A single still has no history, so the smoothing chain starts from silence and
 * a thumbnail (or a QA still) shows a flat line where the video shows bars. This
 * walks the same steps the render loop would have walked before that moment.
 */
export function visualizerWarmup(
  lookup: ClipAudioLookup,
  timeline: Timeline,
  config: VisualizerConfig,
  time: number,
  seconds = 1.5,
  fps = 30,
): VisualizerFrame | null {
  const steps = Math.max(1, Math.min(240, Math.round(seconds * fps)));
  let frame: VisualizerFrame | null = null;
  for (let index = steps; index >= 1; index -= 1) {
    frame = visualizerAt(lookup, timeline, config, Math.max(0, time - index / fps), frame);
  }
  return frame;
}

/** Lyric view of the clip that owns a moment. */
export function lyricsAt(
  lrc: ClipLrcLookup,
  timeline: Timeline,
  time: number,
): LyricsView | null {
  const clip = clipAt(timeline, time);
  if (!clip) return null;
  const lines = lrc(clip.id);
  if (!lines || !lines.length) return null;
  return lyricsView(lines, sourceTimeAt(clip, time));
}

export interface FrameSources {
  time: number;
  progress: number;
  visualizer: VisualizerFrame;
  analysis: AudioAnalysis;
  lyrics: LyricsView | null;
  tokens: Record<string, string>;
}

/**
 * Everything `renderFrame` needs at one moment, from the project and its media.
 * `previous` is the previous frame for the smoothing chain; pass null when the
 * frame must be independent of history (a still, or a forced `smoothing: 0`).
 */
export function frameSourcesAt(
  project: Pick<ProjectState, 'name' | 'layers'>,
  timeline: Timeline,
  lookup: ClipAudioLookup,
  lrc: ClipLrcLookup,
  time: number,
  previous: VisualizerFrame | null,
): FrameSources {
  const progress = timeline.total > 0 ? time / timeline.total : 0;
  const config = visualizerConfigOf(project as Pick<ProjectState, 'layers'>);
  const visualizer = config
    ? visualizerAt(lookup, timeline, config, time, previous)
    : silentFrame(progress, time);
  const analysis = analysisFromFrame(visualizer, time, progress);
  return {
    time,
    progress,
    visualizer,
    analysis,
    lyrics: lyricsAt(lrc, timeline, time),
    tokens: tokensAt(project, timeline, time),
  };
}
