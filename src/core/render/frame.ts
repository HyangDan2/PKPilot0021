/**
 * Scene(t) and RenderFrame(t) — the first and third Phase C contracts.
 *
 * `sceneAt` evaluates keyframes and layer lifetime into a plain snapshot;
 * `renderFrame` draws that snapshot plus the effects stack into any Canvas 2D
 * context (preview canvas today, OffscreenCanvas in the offline renderer).
 * Neither function reads React, the DOM or the audio graph, so a headless
 * renderer can call them frame by frame and get the same picture.
 */

import type { AudioAnalysis } from '../audio/analysis';
import type { ProjectState } from '../project/types';
import { evaluateLayer } from '../scene/animation';
import { compOf, sortLayers, type CompSize } from '../scene/defaults';
import type { Layer } from '../scene/types';
import type { VisualizerFrame } from '../visualizer/frame';
import type { LyricsView } from './lyrics';
import { layerActive, renderScene } from './scene';

export interface SceneSnapshot {
  time: number;
  comp: CompSize;
  duration: number;
  /** Every layer with its animated transform folded in. */
  layers: Layer[];
  /** Visible layers on screen at `time`, in painter order. */
  activeLayers: Layer[];
}

export function sceneAt(
  project: Pick<ProjectState, 'aspect' | 'layers'>,
  time: number,
  duration: number,
): SceneSnapshot {
  const comp = compOf(project.aspect);
  const layers = project.layers.map((layer) => evaluateLayer(layer, time));
  const activeLayers = sortLayers(layers).filter((layer) => layer.visible && layerActive(layer, time, duration));
  return { time, comp, duration, layers, activeLayers };
}

export interface RenderFrameRequest {
  project: ProjectState;
  time: number;
  /** Timeline length; defaults to the project's own track timeline. */
  duration?: number;
  visualizer: VisualizerFrame | null;
  lyrics: LyricsView | null;
  tokens: Record<string, string>;
  artwork: CanvasImageSource | null;
  background: CanvasImageSource | null;
  backgroundVideo: CanvasImageSource | null;
  analysis: AudioAnalysis;
  /** Editor hints such as "NO ARTWORK"; the preview sets true, a render false. */
  showPlaceholders?: boolean;
}

/** Draws the frame at `request.time`; returns the snapshot it drew. */
export function renderFrame(ctx: CanvasRenderingContext2D, request: RenderFrameRequest): SceneSnapshot {
  const duration = request.duration ?? 0;
  const snapshot = sceneAt(request.project, request.time, duration);
  renderScene(ctx, {
    layers: snapshot.layers,
    comp: snapshot.comp,
    time: request.time,
    visualizer: request.visualizer,
    lyrics: request.lyrics,
    tokens: request.tokens,
    artwork: request.artwork,
    background: request.background,
    backgroundVideo: request.backgroundVideo,
    duration,
    effects: request.project.effects,
    analysis: request.analysis,
    showPlaceholders: request.showPlaceholders,
  });
  return snapshot;
}
