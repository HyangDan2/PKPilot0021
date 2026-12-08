# LJÓMA — Unified Visualizer Architecture

Status: `refactor/unified-visualizer` · baseline `fix/aurora-mist-polish` `3aaad05` · 2026-12-08

The visualizer had grown into four generations that shared a config object but not
a meaning: the geometric V2 engine, the After Effects overlays, the V3 colour
layer, and the Phase A/B legacy renderer. Each generation resolved
`VisualizerConfig` in its own place, the Studio computed control visibility a
second time for the phone sheet, and the 22 shipped looks were split into
Classic / Premium / AE / V3 groups with four accessors and a partial-merge apply.
This refactor makes one contract, one resolver, one pipeline and one preset
library — without moving a single pixel.

## 1. The pipeline

```
Visualizer Studio (Shape · Motion · Color · Advanced)
        │  writes a whole VisualizerConfig (one write = one undo)
        ▼
Preset Library ── applyVisualizerPreset()  Default + Preset → Resolved
        │                                   Transform/Timeline/안전 필드 보존
        ▼
Config Resolver ─ resolveVisualizerSpec(config)
        │           renderer · geometry params · AE params · analysis settings
        ├── Capabilities ─ visualizerCapabilities(spec)   ← what the Studio may show
        ▼
Unified Visualizer Pipeline — drawUnifiedVisualizer()
        Audio Input → Spectrum Mapping → Motion → Geometry + Render Style
                    → Colour Plan → Glow & Trail → Preview | Export
        ├── AE overlay renderer   (shader.ts, reads the same params + plan)
        └── Geometry renderer     (geometry.ts, 9 shapes × 10 render styles)
```

Both renderers receive the prepared field, the resolved parameters and the colour
plan. Neither reads a `VisualizerConfig` for a number any more, so the same layer
cannot mean one thing to the ring and another to the overlay.

## 2. Modules

| Module | Owns |
| --- | --- |
| `unified/vocabulary.ts` | Shape / style / motion / palette / colour-mode ids, labels, notes, the render matrix and every clamp. |
| `unified/contract.ts` | The Config Resolver: `resolveVisualizerSpec`, `resolveGeometryParams`, `resolveAeParams`, the numeric ranges. |
| `unified/capabilities.ts` | Which control reaches the picture, per layer, for desktop and mobile alike. |
| `unified/colorPlan.ts` | One colour decision per frame: palette ramp, V3 mode, per-unit colour, halo, core, bloom multiplier. |
| `unified/presets.ts` | The 22 looks in one shape-grouped library, the apply contract, the active/Custom state. |
| `unified/pipeline.ts` | The stage order, echo passes, bloom, renderer dispatch, the stage report. |
| `unified/geometry.ts` | The shape drawing code, moved unchanged. |
| `v2/types.ts`, `v2/draw.ts` | Compatibility names only (`V2_PRESETS`, `v2Settings`, `drawVisualizerV2`, …) — re-exports, no second implementation. |

## 3. Duplicate implementations removed

| Before | After |
| --- | --- |
| `v2Settings()` inside the geometry renderer and a dozen inline `clamp(config.x ?? …)` reads inside the AE renderer | `resolveVisualizerSpec()` — one resolution, both renderers |
| Inspector booleans (`ae`, `aeRing`, `aeWave`, `radial`, `showsUnits`, `showsCorners`, `supportsReflection`, `supportsAsymmetry`) recomputed for the phone sheet | `visualizerCapabilities()` |
| `aeUnitColorAt` / `unitColorizer` / `glowColorAt` / `coreColorFor` called from three drawing paths | one `ColorPlan` handed to both renderers |
| `V2_PRESETS` + `classicPresets` + `premiumPresets` + `cuttingEdgePresets` + `creativePresets` as four libraries | one `PRESET_LIBRARY` with shape grouping; the old accessors are views |
| Quick preset grids (AE ×6, V3 ×4) + a modal + a per-card `onApply` merge | one library button and one `applyVisualizerPreset()` |
| Preset apply merged into the current data (`set({...preset.config})`) | the preset's resolved configuration replaces the look fields; project-owned fields are carried over |
| Version badges (`V2.4`, `AE SPECTRUM`, generation tabs) | the shape and renderer the layer actually resolves to |

## 4. Preset apply contract

```
Default Configuration            PRESET_LOOK_DEFAULTS (every look key neutral)
        +
Preset Configuration             entry.config
        =
Resolved Configuration           resolvePresetConfig()

        + Project-owned fields   FFT size, smoothing, frequency band, legacy id
        =
Applied Configuration            applyVisualizerPreset()
```

- A preset switch cannot leave a `shader`, `colorRender`, `gradientStops`,
  `coreColor`, `reflection`, `peakCaps` or `asymmetry` behind.
- Transform, timeline, layer identity and the analysis engine settings survive.
- One apply is one `updateLayer` write, so one Undo restores the previous look.
- `presetStateOf()` reports `Preset` while the layer is untouched and `Custom`
  as soon as one look control moves, keeping the closest look as the family.
- A layer with the visualizer switched off (`preset: 'off'`) stays off.

## 5. Studio (Shape · Motion · Color · Advanced)

- **Shape** — nine visual thumbnails drawn by the shipping renderer, then the
  render styles the chosen shape actually supports (matrix), then the AE overlays
  of that shape as a sub-type of it.
- **Motion** — six motion styles plus Intensity, Speed and Audio Reactivity.
  Audio Reactivity *is* the analysis `sensitivity`: showing a second
  "Sensitivity" slider in Advanced would be the same control twice.
- **Color** — one Colour Mode list of the seven sources (Single Color, Gradient,
  Color Cycle, Chromatic Spectrum, Gradient Sweep, Energy Chromatic,
  Iridescent), the palette as a quick pick, custom stops, and only the settings
  the chosen source reads.
- **Advanced** — Spectrum Mapping, Direction, Bar Count, Bar Width, Spacing,
  Corner Radius, Thickness, Radius, Reflection, Peak Caps, Asymmetry, Trail,
  Smoothing and the engine switch. Control visibility comes from capabilities, so
  a hidden control is one that does not reach the renderer (AE WAVE's Bar Count,
  the arc's Direction, a row's Radius).
- VFX and Composition settings stay where they were — outside the Studio.

## 6. QA-01 … QA-10

| Check | Result |
| --- | --- |
| QA-01 22 looks load and draw | 22/22 through the unified pipeline; apply → active round-trip for all 22 |
| QA-02 shape × render style | matrix offered = matrix drawn for all 9 shapes (42 pairs); impossible styles clamp |
| QA-03 motion / colour shared | 6 distinct pictures per motion style; both renderers resolve one colour plan |
| QA-04 no preset residue | 22/22 presets clear every look field they do not define |
| QA-05 existing projects | legacy layer untouched; V2.4.1 AE project resolves to the same look; renderer defaults unchanged |
| QA-06 capability ↔ renderer | Direction hidden for arc/perspective, Bar Count hidden for AE WAVE, Radius only for rings, unit controls only for unit styles |
| QA-07 preview ↔ export | same pipeline, deterministic frames; browser preview vs companion export PSNR 28.7–31.0 dB, structural 32.6–33.4 dB, changed 0.33–1.15 % |
| QA-08 performance | 640×360, 40 frames/preset, median: PURE 1.84 ms (baseline 1.91), NOVA 3.07 (3.24), CHROMA 2.34 (2.28), AE RING 1.12 (1.12), Cinematic Rise 1.06 (1.03) — within run-to-run noise |
| QA-09 library coherence | 22 looks across 6 shape groups; every look offered only under a shape it can draw; apply is idempotent |
| QA-10 vocabulary / compat | V2 names still exported; every preset resolves inside the ranges |

Automated evidence:

- `npm test` — 440 tests / 32 files (baseline 406 + 34 new)
- `npm run build` — `tsc --noEmit` + `vite build`
- `node tools/unified-qa/run.mjs --set before|after` — 22 stills per side on Skia
- `node tools/unified-qa/run.mjs --compare` — **22/22 pixel-identical**, SSIM 1.0000, PSNR 99 dB (cap), changed 0.00 %
- `node tools/unified-qa/screens.mjs` — 16/16 UI checks, console errors 0, desktop 1440×900 + mobile 390×844
- `node tools/unified-qa/parity.mjs` — preview ↔ export, console errors 0

## 7. Compatibility

- Saved project files: unchanged schema. `repairVisualizer()` still sanitises on
  load, and the resolver reproduces the renderer defaults operators already saw
  (bar width 0.62, spacing 0.38, radius 0.45, AE glow 0.55, …).
- Legacy layers (no `geometry`) still go to the Phase A/B renderer; the Studio
  offers the nine shapes as the way to opt in.
- The V2 export names (`V2_PRESETS`, `v2Settings`, `drawVisualizerV2`,
  `drawShaderVisualizer`, `aeLayout`, …) are kept, so shipped tests and the
  per-version QA harnesses written against them still compile and run.
- The beta preview keeps its own autosave channel: a build served from `/beta/`
  uses `ljoma.beta.project.v1`, so a preview build cannot overwrite the project
  in production. `beta/build-info.json` records the same prefix and the source
  commit.

## 8. Known limits

- iOS Safari 실기 검증은 이번 작업에서도 `UNVERIFIED` (에뮬레이션·Chromium 기준).
- The per-version browser harnesses (`tools/v24-qa`, `tools/v241-qa`, …) drive
  the previous `<select>` controls; the Studio now exposes thumbnail buttons
  (`visualizer-geometry-<id>`, `visualizer-render-style-<id>`,
  `visualizer-motion-style-<id>`). Those harnesses remain archived evidence for
  their own baseline; the current UI is covered by `tools/unified-qa/screens.mjs`.
- The companion still resolves media by file name, so a still rendered outside
  the Studio cannot load a sample background that the Studio fetched by URL;
  Preview ↔ Export parity is measured on the same composition with a gradient
  background.
