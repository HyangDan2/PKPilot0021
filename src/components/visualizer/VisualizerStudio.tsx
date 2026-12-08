import { useState } from 'react';
import type { Layer, VisualizerConfig, VisualizerPresetId } from '../../core/scene/types';
import { VISUALIZER_LABELS, VISUALIZER_PRESETS } from '../../core/scene/types';
import {
  BAR_DIRECTION_IDS,
  BAR_DIRECTION_LABELS,
  COLOR_MODE_LABELS,
  CORE_COLOR_IDS,
  CORE_COLOR_LABELS,
  GEOMETRY_IDS,
  GEOMETRY_LABELS,
  GEOMETRY_NOTES,
  MOTION_STYLE_IDS,
  MOTION_STYLE_LABELS,
  MOTION_STYLE_NOTES,
  PALETTES,
  RENDER_STYLE_LABELS,
  RENDER_STYLE_NOTES,
  clampGeometry,
  clampRenderStyle,
  stylesFor,
  type VisualizerBarDirection,
  type VisualizerColorMode2,
  type VisualizerCoreColorMode,
  type VisualizerMotionStyleId,
  type VisualizerPaletteId,
  type VisualizerRenderStyleId,
} from '../../core/visualizer/unified/vocabulary';
import {
  PRESET_LIBRARY,
  V2_DEFAULTS,
  applyVisualizerPreset,
  presetStateOf,
  type VisualizerPresetEntry,
} from '../../core/visualizer/unified/presets';
import { resolveVisualizerSpec } from '../../core/visualizer/unified/contract';
import { visualizerCapabilities } from '../../core/visualizer/unified/capabilities';
import {
  SPECTRUM_MAP_IDS,
  SPECTRUM_MAP_LABELS,
  SPECTRUM_MAP_NOTES,
  type VisualizerSpectrumMapId,
} from '../../core/visualizer/v2/mapping';
import {
  COLOR_DIRECTION_IDS,
  COLOR_DIRECTION_LABELS,
  COLOR_RENDER_IDS,
  COLOR_RENDER_LABELS,
  COLOR_RENDER_NOTES,
  colorRenderSettings,
  type ColorRenderDirection,
  type VisualizerColorRenderMode,
} from '../../core/visualizer/v3/colorRender';
import { ColorField, Slider } from '../controls';
import { Icons } from '../Icons';
import { VisualizerThumb } from './VisualizerThumb';

type StudioTab = 'shape' | 'motion' | 'color' | 'advanced';

const TAB_LABELS: Record<StudioTab, string> = {
  shape: 'Shape',
  motion: 'Motion',
  color: 'Color',
  advanced: 'Advanced',
};

/** Every colour source in one list: the three palette modes, then the four V3 modes. */
const COLOR_SOURCE_LABELS: Record<string, string> = {
  ...COLOR_MODE_LABELS,
  ...COLOR_RENDER_LABELS,
};

const FFT_SIZES = [512, 1024, 2048, 4096, 8192];

/**
 * Unified Visualizer Studio — Shape · Motion · Color · Advanced.
 *
 * One component, used by the desktop Inspector and the phone's Style sheet, so
 * the two cannot offer different controls for the same layer. Which control is
 * shown comes from `visualizerCapabilities()`; what a preset writes comes from
 * `applyVisualizerPreset()`; what the layer resolves to comes from the Config
 * Resolver. Nothing here re-derives a clamp or a default.
 */
export function VisualizerStudio({
  layer,
  data,
  controller,
  patch,
  onOpenLibrary,
}: {
  layer: Extract<Layer, { type: 'visualizer' }>;
  data: VisualizerConfig;
  controller: { engine: { setSmoothing: (value: number) => void } };
  patch: (next: Partial<VisualizerConfig>) => void;
  onOpenLibrary: () => void;
}) {
  const [tab, setTab] = useState<StudioTab>('shape');
  const set = (next: Partial<VisualizerConfig>) => patch(next);
  const caps = visualizerCapabilities(data);
  const spec = resolveVisualizerSpec(data);
  const presetState = presetStateOf(data);
  const legacy = caps.renderer === 'legacy';
  const geometry = clampGeometry(data.geometry) ?? 'circular';
  const style = clampRenderStyle(geometry, data.renderStyle);
  const colorRender = colorRenderSettings(data);
  const colorSource: string = data.colorRender ?? (data.colorMode === 'cycle' ? 'cycle' : data.colorMode === 'solid' ? 'solid' : 'gradient');
  const stops = Array.isArray(data.gradientStops) && data.gradientStops.length >= 2 ? data.gradientStops : PALETTES[data.palette ?? 'kinetix'].stops;
  const setStop = (index: number, value: string) => {
    const next = [...stops];
    while (next.length < 3) next.push(next[next.length - 1] ?? '#ffffff');
    next[index] = value;
    set({ gradientStops: next });
  };

  /** Enables the unified engine on a legacy layer with the chosen shape. */
  const enableEngine = (next: Partial<VisualizerConfig>) => {
    set({
      ...V2_DEFAULTS,
      ...next,
      preset: data.preset === 'off' ? 'linear' : data.preset,
    });
  };

  const chooseShape = (shape: (typeof GEOMETRY_IDS)[number]) => {
    if (legacy) {
      enableEngine({ geometry: shape, renderStyle: clampRenderStyle(shape, data.renderStyle) });
      return;
    }
    set({ shader: undefined, geometry: shape, renderStyle: clampRenderStyle(shape, data.renderStyle) });
  };

  const applyPreset = (entry: VisualizerPresetEntry) => set(applyVisualizerPreset(data, entry));

  const shapePreview = (shape: (typeof GEOMETRY_IDS)[number]) => ({
    ...data,
    geometry: shape,
    shader: undefined,
    renderStyle: clampRenderStyle(shape, data.renderStyle),
  });

  // The AE overlays that belong to the chosen shape — the AE look is a sub-type
  // of its shape, not a separate generation of the product.
  const aeVariants = PRESET_LIBRARY.filter(
    (entry) => Boolean(entry.config.shader) && clampGeometry(entry.config.geometry) === geometry,
  );

  return (
    <div className="viz-studio" data-testid="visualizer-studio" data-renderer={caps.renderer}>
      <div className="viz-studio-head">
        <div className="viz-studio-title">
          <span>Visualizer Studio</span>
          <small>
            {legacy ? 'Legacy' : `${GEOMETRY_LABELS[geometry]} · ${RENDER_STYLE_LABELS[style]}`}
            {caps.renderer === 'ae' ? ' · AE Overlay' : ''}
          </small>
        </div>
        <button type="button" className="btn accent viz-library-button" onClick={onOpenLibrary} data-testid="open-visualizer-presets">
          <Icons.wand size={13} /> Preset Library
        </button>
      </div>

      <div className="viz-preset-status" data-testid="viz-preset-status" data-state={presetState.status}>
        <span className="viz-preset-name">{presetState.preset ? presetState.preset.name : legacy ? '레거시 엔진' : 'Custom'}</span>
        {presetState.status === 'custom' && <span className="pill">Custom</span>}
        {presetState.status === 'preset' && <span className="pill">Preset</span>}
      </div>

      <div className="tabs viz-studio-tabs" role="tablist" aria-label="Visualizer Studio 탭">
        {(Object.keys(TAB_LABELS) as StudioTab[]).map((id) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={`tab ${tab === id ? 'active' : ''}`}
            onClick={() => setTab(id)}
            data-testid={`viz-tab-${id}`}
          >
            {TAB_LABELS[id]}
          </button>
        ))}
      </div>

      <div className="viz-studio-body">
        {tab === 'shape' && (
          <>
            <div className="viz-group-head">Shape</div>
            <div className="viz-shape-grid" role="radiogroup" aria-label="Visualizer Shape" data-testid="visualizer-geometry">
              {GEOMETRY_IDS.map((id) => {
                const active = !legacy && geometry === id && caps.renderer !== 'ae';
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`viz-shape-tile${active ? ' active' : ''}`}
                    title={GEOMETRY_NOTES[id]}
                    data-testid={`visualizer-geometry-${id}`}
                    onClick={() => chooseShape(id)}
                  >
                    <VisualizerThumb config={shapePreview(id)} width={150} height={84} label={`${GEOMETRY_LABELS[id]} 미리보기`} />
                    <span>{GEOMETRY_LABELS[id]}</span>
                  </button>
                );
              })}
            </div>

            {!legacy && (
              <>
                <div className="viz-group-head">Render Style</div>
                <div className="viz-style-grid" role="radiogroup" aria-label="Render Style" data-testid="visualizer-render-style">
                  {stylesFor(geometry).map((id) => {
                    const active = style === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`viz-style-tile${active ? ' active' : ''}`}
                        title={RENDER_STYLE_NOTES[id]}
                        data-testid={`visualizer-render-style-${id}`}
                        onClick={() => set({ shader: undefined, renderStyle: id as VisualizerRenderStyleId })}
                      >
                        <VisualizerThumb
                          config={{ ...shapePreview(geometry), renderStyle: id }}
                          width={96}
                          height={54}
                          label={`${RENDER_STYLE_LABELS[id]} 미리보기`}
                        />
                        <span>{RENDER_STYLE_LABELS[id]}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {aeVariants.length > 0 && (
              <>
                <div className="viz-group-head">AE Overlay · {GEOMETRY_LABELS[geometry]}</div>
                <div className="viz-style-grid ae-variant-grid" data-testid="visualizer-ae-variants">
                  {aeVariants.map((entry) => {
                    const active = presetState.status === 'preset' && presetState.preset?.id === entry.id;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        className={`viz-style-tile${active ? ' active' : ''}`}
                        title={entry.note}
                        data-testid={`visualizer-ae-variant-${entry.id}`}
                        onClick={() => applyPreset(entry)}
                      >
                        <VisualizerThumb config={{ ...entry.config, smoothing: 0 }} width={96} height={54} label={`${entry.name} 미리보기`} />
                        <span>{entry.name}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {caps.notes.map((note) => (
              <div className="tiny-note" key={note}>
                {note}
              </div>
            ))}
          </>
        )}

        {tab === 'motion' && (
          <>
            <div className="viz-group-head">Motion Style</div>
            <div className="viz-motion-grid" role="radiogroup" aria-label="Motion Style" data-testid="visualizer-motion-style">
              {MOTION_STYLE_IDS.map((id) => {
                const active = spec.motion === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`viz-motion-tile${active ? ' active' : ''}`}
                    title={MOTION_STYLE_NOTES[id]}
                    data-testid={`visualizer-motion-style-${id}`}
                    onClick={() => set({ motionStyle: id as VisualizerMotionStyleId })}
                  >
                    <strong>{MOTION_STYLE_LABELS[id]}</strong>
                    <small>{MOTION_STYLE_NOTES[id]}</small>
                  </button>
                );
              })}
            </div>

            <div className="viz-group-head">Controls</div>
            <Slider
              label="Intensity"
              value={data.intensity ?? 1}
              min={0}
              max={2}
              step={0.02}
              testId="viz-intensity"
              onChange={(value) => set({ intensity: value })}
            />
            <Slider
              label="Speed"
              value={data.speed ?? 1}
              min={0.25}
              max={2.5}
              step={0.05}
              testId="viz-speed"
              onChange={(value) => set({ speed: value })}
            />
            <Slider
              label="Audio Reactivity"
              value={data.sensitivity}
              min={0.1}
              max={3}
              step={0.05}
              testId="viz-audio-reactivity"
              onChange={(value) => set({ sensitivity: value })}
            />
            <div className="tiny-note">
              Intensity·Speed는 도형이 음악에 반응하는 크기와 속도, Audio Reactivity는 분석기가 음원을 얼마나 세게 읽는지를 정합니다.
            </div>
          </>
        )}

        {tab === 'color' && (
          <>
            <label className="mini-field wide">
              Color Mode
              <select
                value={colorSource}
                data-testid="visualizer-color-source"
                onChange={(event) => {
                  const value = event.target.value;
                  if ((COLOR_RENDER_IDS as string[]).includes(value)) {
                    set({ colorRender: value as VisualizerColorRenderMode });
                    return;
                  }
                  set({ colorRender: undefined, colorMode: value as VisualizerColorMode2 });
                }}
              >
                <optgroup label="Palette">
                  <option value="solid">{COLOR_SOURCE_LABELS.solid}</option>
                  <option value="gradient">{COLOR_SOURCE_LABELS.gradient}</option>
                  <option value="cycle">{COLOR_SOURCE_LABELS.cycle}</option>
                </optgroup>
                <optgroup label="Color Rendering">
                  {COLOR_RENDER_IDS.map((id) => (
                    <option key={id} value={id} title={COLOR_RENDER_NOTES[id]}>
                      {COLOR_RENDER_LABELS[id]}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            {colorRender ? (
              <div className="tiny-note">{COLOR_RENDER_NOTES[colorRender.mode]}</div>
            ) : (
              <div className="tiny-note">팔레트 램프를 도형에 그대로 씁니다. 아래 Palette는 빠른 선택용입니다.</div>
            )}

            <div className="viz-group-head">Palette</div>
            <div className="viz-palette-grid" role="radiogroup" aria-label="Palette" data-testid="visualizer-palette">
              {Object.values(PALETTES).map((palette) => {
                const active = data.palette === palette.id && !data.gradientStops;
                return (
                  <button
                    key={palette.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`viz-palette-chip${active ? ' active' : ''}`}
                    title={palette.label}
                    data-testid={`visualizer-palette-${palette.id}`}
                    onClick={() => set({ palette: palette.id as VisualizerPaletteId, gradientStops: undefined })}
                  >
                    <span className="viz-swatch-dots">
                      {palette.stops.map((hex) => (
                        <span key={hex} style={{ background: hex }} />
                      ))}
                    </span>
                    <span>{palette.label}</span>
                  </button>
                );
              })}
            </div>

            {!colorRender && (
              <>
                <div className="viz-group-head">Custom Colors</div>
                {data.colorMode === 'solid' ? (
                  <ColorField label="색상" value={data.color1} onChange={(value) => set({ color1: value })} />
                ) : (
                  <div className="field-grid">
                    {[0, 1, 2].map((index) => (
                      <label className="mini-field" key={index}>
                        Stop {index + 1}
                        <input
                          type="color"
                          value={stops[index] ?? stops[stops.length - 1]}
                          onChange={(event) => setStop(index, event.target.value)}
                          data-testid={`viz-stop-${index}`}
                        />
                      </label>
                    ))}
                  </div>
                )}
                {data.colorMode === 'cycle' && (
                  <Slider
                    label="Color Cycle Speed"
                    value={data.cycleSpeed ?? 0.2}
                    min={0.02}
                    max={1}
                    step={0.02}
                    testId="viz-cycle-speed"
                    onChange={(value) => set({ cycleSpeed: value })}
                  />
                )}
              </>
            )}

            {colorRender && (
              <>
                <Slider
                  label="Saturation"
                  value={colorRender.saturation}
                  min={0}
                  max={1}
                  step={0.02}
                  testId="color-saturation"
                  onChange={(value) => set({ colorSaturation: value })}
                />
                <Slider
                  label="Color Spread"
                  value={colorRender.spread}
                  min={0}
                  max={2}
                  step={0.02}
                  testId="color-spread"
                  onChange={(value) => set({ colorSpread: value })}
                />
                {caps.color.speed && (
                  <Slider
                    label="Color Speed"
                    value={colorRender.speed}
                    min={0}
                    max={2}
                    step={0.02}
                    testId="color-speed"
                    onChange={(value) => set({ colorSpeed: value })}
                  />
                )}
                {caps.color.direction && (
                  <label className="mini-field wide">
                    Color Direction
                    <select
                      value={colorRender.direction}
                      data-testid="color-direction"
                      onChange={(event) => set({ colorDirection: event.target.value as ColorRenderDirection })}
                    >
                      {COLOR_DIRECTION_IDS.map((id) => (
                        <option key={id} value={id}>
                          {COLOR_DIRECTION_LABELS[id]}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {caps.color.reactivity && (
                  <Slider
                    label="Color Audio Reactivity"
                    value={colorRender.reactivity}
                    min={0}
                    max={1}
                    step={0.02}
                    testId="color-audio-reactivity"
                    onChange={(value) => set({ colorAudioReactivity: value })}
                  />
                )}
              </>
            )}

            {caps.color.coreColorMode && (
              <>
                <div className="viz-group-head">Core</div>
                <label className="mini-field wide">
                  Core Color
                  <select
                    value={data.coreColorMode ?? 'white'}
                    data-testid="visualizer-core-color-mode"
                    onChange={(event) => set({ coreColorMode: event.target.value as VisualizerCoreColorMode })}
                  >
                    {CORE_COLOR_IDS.map((id) => (
                      <option key={id} value={id}>
                        {CORE_COLOR_LABELS[id]}
                      </option>
                    ))}
                  </select>
                </label>
                <ColorField label="사용자 Core 색" value={data.coreColor ?? '#ffffff'} onChange={(value) => set({ coreColor: value })} />
              </>
            )}

            <Slider
              label="Glow"
              value={data.glow}
              min={0}
              max={1}
              step={0.02}
              testId="viz-glow"
              onChange={(value) => set({ glow: value })}
            />
            {caps.color.glowIntensity && (
              <Slider
                label="Glow Intensity (Color)"
                value={data.glowIntensity ?? 1}
                min={0}
                max={2}
                step={0.02}
                testId="color-glow-intensity"
                onChange={(value) => set({ glowIntensity: value })}
              />
            )}
          </>
        )}

        {tab === 'advanced' && (
          <>
            <div className="viz-group-head">Spectrum</div>
            <div className="field-grid">
              <label className="mini-field">
                Spectrum Mapping
                <select
                  value={spec.spectrumMap}
                  data-testid="visualizer-spectrum-map"
                  onChange={(event) => set({ spectrumMap: event.target.value as VisualizerSpectrumMapId })}
                >
                  {SPECTRUM_MAP_IDS.map((id) => (
                    <option key={id} value={id} title={SPECTRUM_MAP_NOTES[id]}>
                      {SPECTRUM_MAP_LABELS[id]}
                    </option>
                  ))}
                </select>
              </label>
              {caps.advanced.direction && (
                <label className="mini-field">
                  Direction
                  <select
                    value={data.direction ?? 'outward'}
                    data-testid="visualizer-direction"
                    onChange={(event) => set({ direction: event.target.value as VisualizerBarDirection })}
                  >
                    {BAR_DIRECTION_IDS.map((id) => (
                      <option key={id} value={id}>
                        {BAR_DIRECTION_LABELS[id]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div className="viz-group-head">Units</div>
            {caps.advanced.barCount && (
              <Slider
                label="Bar Count"
                value={data.barCount}
                min={8}
                max={192}
                step={4}
                format={(value) => Math.round(value)}
                testId="viz-bar-count"
                onChange={(value) => set({ barCount: Math.round(value) })}
              />
            )}
            {caps.advanced.barWidth && (
              <Slider
                label="Bar Width"
                value={data.barWidth}
                min={0.1}
                max={1}
                step={0.02}
                testId="viz-bar-width"
                onChange={(value) => set({ barWidth: value })}
              />
            )}
            {caps.advanced.barSpacing && (
              <Slider
                label="Spacing"
                value={data.barSpacing}
                min={0}
                max={1}
                step={0.02}
                testId="viz-bar-spacing"
                onChange={(value) => set({ barSpacing: value })}
              />
            )}
            {caps.advanced.cornerRadius && (
              <Slider
                label="Corner Radius"
                value={data.cornerRadius ?? 0.5}
                min={0}
                max={1}
                step={0.02}
                testId="viz-corner-radius"
                onChange={(value) => set({ cornerRadius: value })}
              />
            )}
            {caps.advanced.lineThickness && (
              <Slider
                label="Thickness"
                value={data.lineThickness ?? 0.35}
                min={0.02}
                max={1}
                step={0.02}
                testId="viz-line-thickness"
                onChange={(value) => set({ lineThickness: value })}
              />
            )}
            {caps.advanced.radius && (
              <Slider
                label="Radius"
                value={data.radius}
                min={0.05}
                max={0.95}
                step={0.01}
                testId="viz-radius"
                onChange={(value) => set({ radius: value })}
              />
            )}

            {(caps.advanced.reflection || caps.advanced.peakCaps || caps.advanced.asymmetry) && (
              <div className="viz-group-head">Shape Detail</div>
            )}
            {caps.advanced.reflection && (
              <Slider
                label="바닥 반사 (Reflection)"
                value={data.reflection ?? (geometry === 'perspective' ? 0.5 : 0)}
                min={0}
                max={1}
                step={0.02}
                testId="viz-reflection"
                onChange={(value) => set({ reflection: value })}
              />
            )}
            {caps.advanced.peakCaps && (
              <label className="switch">
                <span>피크 홀드 캡 (Peak Caps)</span>
                <input type="checkbox" checked={Boolean(data.peakCaps)} data-testid="viz-peak-caps" onChange={(event) => set({ peakCaps: event.target.checked })} />
              </label>
            )}
            {caps.advanced.asymmetry && (
              <Slider
                label="비대칭 강도 (Asymmetry)"
                value={data.asymmetry ?? (geometry === 'arc' ? 0.8 : 0)}
                min={0}
                max={1}
                step={0.02}
                testId="viz-asymmetry"
                onChange={(value) => set({ asymmetry: value })}
              />
            )}
            <div className="viz-group-head">Motion Tail</div>
            <Slider
              label="Trail"
              value={data.trail ?? 0.2}
              min={0}
              max={1}
              step={0.02}
              testId="viz-trail"
              onChange={(value) => set({ trail: value })}
            />

            <div className="viz-group-head">Engine</div>
            {legacy && (
              <label className="mini-field wide">
                Legacy 타입
                <select
                  value={data.preset}
                  data-testid="visualizer-preset"
                  onChange={(event) => {
                    set({ preset: event.target.value as VisualizerPresetId });
                    controller.engine.setSmoothing(data.smoothing);
                  }}
                >
                  {VISUALIZER_PRESETS.map((id) => (
                    <option key={id} value={id}>
                      {VISUALIZER_LABELS[id]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="switch">
              <span>Visualizer Engine V2.4</span>
              <input
                type="checkbox"
                checked={!legacy}
                data-testid="visualizer-engine"
                onChange={(event) => {
                  if (event.target.checked) {
                    enableEngine({ geometry: geometry ?? 'linear' });
                    return;
                  }
                  patch({ geometry: undefined, renderStyle: undefined, motionStyle: undefined, shader: undefined });
                }}
              />
            </label>
            <div className="tiny-note">
              {legacy
                ? '켜면 9개 Shape · 10개 Render Style의 통합 엔진으로 그립니다. 기존 레거시 프리셋은 그대로 열립니다.'
                : '끄면 이 레이어는 Phase A/B 레거시 렌더러로 돌아갑니다. 프리셋·색·모션 설정은 남고 geometry만 해제됩니다.'}
            </div>

            <div className="viz-group-head">Analysis</div>
            <Slider
              label="Smoothing"
              value={data.smoothing}
              min={0}
              max={0.95}
              step={0.01}
              testId="viz-smoothing"
              onChange={(value) => set({ smoothing: value })}
            />
            {legacy && (
              <>
                <label className="mini-field wide">
                  FFT Size
                  <select value={data.fftSize} onChange={(event) => set({ fftSize: Number(event.target.value) })}>
                    {FFT_SIZES.map((size) => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="field-grid">
                  <label className="mini-field">
                    Color 1
                    <input type="color" value={data.color1} onChange={(event) => set({ color1: event.target.value })} />
                  </label>
                  <label className="mini-field">
                    Color 2
                    <input type="color" value={data.color2} onChange={(event) => set({ color2: event.target.value })} />
                  </label>
                </div>
                <Slider
                  label="Sensitivity (Legacy)"
                  value={data.sensitivity}
                  min={0.1}
                  max={3}
                  step={0.05}
                  onChange={(value) => set({ sensitivity: value })}
                />
              </>
            )}
            <div className="tiny-note">
              {SPECTRUM_MAP_NOTES[spec.spectrumMap]}
              {caps.renderer === 'ae' ? ' · AE 오버레이는 Intensity를 한 번만 적용합니다.' : ''}
            </div>
            <div className="tiny-note">레이어 ID {layer.id}</div>
          </>
        )}
      </div>
    </div>
  );
}
