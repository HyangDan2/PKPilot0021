/**
 * Visualizer engine V2 — compatibility surface.
 *
 * The vocabulary and the preset library moved to `core/visualizer/unified/` so
 * that one table is shared by the geometry renderer, the AE overlay, the V3
 * colour layer and the Studio. Everything this module exported still exists and
 * still means the same thing; it is a re-export, not a copy, so a change in the
 * unified vocabulary cannot fall out of step with the V2 name.
 */

export * from '../unified/vocabulary';
export {
  CUTTING_EDGE_PRESET_IDS,
  CREATIVE_PRESET_IDS,
  PREMIUM_PRESET_IDS,
  PRESET_LIBRARY,
  PRESET_LOOK_DEFAULTS,
  PRESET_LOOK_KEYS,
  PROJECT_OWNED_KEYS,
  V2_DEFAULTS,
  V2_PRESETS,
  activePresetFor,
  applyVisualizerPreset,
  classicPresets,
  creativePresets,
  presetStateOf,
  cuttingEdgePresets,
  lookSignature,
  presetById,
  presetShapeGroups,
  premiumPresets,
  resolvePresetConfig,
  shapesForStyle,
  v2PresetById,
  type PresetShapeGroup,
  type PresetState,
  type PresetStatus,
  type VisualizerPresetEntry,
  type VisualizerV2Preset,
} from '../unified/presets';
