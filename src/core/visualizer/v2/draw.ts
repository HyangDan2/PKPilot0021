/**
 * Visualizer engine V2 — compatibility surface.
 *
 * The V2 engine is now `core/visualizer/unified/`: the vocabulary, the Config
 * Resolver, the preset library, the colour plan and the pipeline live there, and
 * the geometry renderer moved to `unified/geometry.ts` unchanged in behaviour.
 *
 * This module is the name the rest of the app, the shipped tests and the QA
 * harnesses already import. It keeps working, and it only re-exports — there is
 * no second implementation behind any of these names.
 *
 *   drawVisualizerV2  → the unified pipeline (AE overlays and shapes alike)
 *   v2Settings        → the Config Resolver's geometry parameters
 *   PixelRect         → the pipeline's rectangle type
 */

export { drawUnifiedVisualizer as drawVisualizerV2, type VisualizerPipelineReport } from '../unified/pipeline';
export {
  PREMIUM_RING_STYLES,
  isTrueCircleRing,
  resolveGeometryParams as v2Settings,
  type GeometryParams,
  type GeometryParams as V2Settings,
  type PixelRect,
} from '../unified/contract';
