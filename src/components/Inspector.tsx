import { useState, type ReactNode } from 'react';
import type { StudioController } from '../app/controller';
import { formatTime } from '../core/audio/timeline';
import { evaluateTransform } from '../core/scene/animation';
import { LAYER_COLOR, compOf } from '../core/scene/defaults';
import {
  BLEND_MODES,
  LAYER_TYPE_LABEL,
  type VisualizerConfig,
  type Layer,
  type BackgroundData,
  type BackgroundVideoData,
  type VfxData,
  type VfxKind,
} from '../core/scene/types';
import type { StudioState } from '../core/project/store';
import { AnimationPanel } from './AnimationPanel';
import { ColorField, Slider } from './controls';
import { Icons } from './Icons';
import { AURORA_MIST_PALETTE, VFX_KIND_IDS, VFX_KIND_LABELS, VFX_KIND_NOTES, makeVfxData, vfxSupports, type VfxControlId } from '../core/vfx/types';
import { VFX_PHASE1_KINDS, VFX_PHASE2_KINDS } from '../core/vfx/types';
import { VisualizerPresetModal } from './modals/VisualizerPresetModal';
import { VisualizerStudio } from './visualizer/VisualizerStudio';
import { applyVisualizerPreset } from '../core/visualizer/unified/presets';
import { visualizerCapabilities } from '../core/visualizer/unified/capabilities';
import { CompositionPresetSection } from './CompositionPresetSection';
import { CoverLayoutPanel } from './CoverLayoutPanel';
import { ContextToolbar, type PanelControls } from './ContextToolbar';
import { CoverLyricsPanel, LyricsPresentationChips } from './CoverLyricsPanel';
import { DEFAULT_LYRICS_PRESENTATION, isLyricsPresentationId } from '../core/cover/lyrics';

interface Props {
  panelControls?: PanelControls;
  controller: StudioController;
  state: StudioState;
  mode?: 'editor' | 'style' | 'selected';
  onOpenEffects?: () => void;
}

function Accordion({
  title,
  badge,
  defaultOpen = false,
  children,
}: {
  title: string;
  badge?: string | number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`section accordion ${open ? 'open' : ''}`}>
      <button type="button" className="section-head accordion-trigger" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="accordion-caret">{open ? '▾' : '▸'}</span>
        <span>{title}</span>
        {badge !== undefined && badge !== '' && (
          <span className="pill" style={{ marginLeft: 'auto' }}>
            {badge}
          </span>
        )}
      </button>
      {open && <div className="section-body">{children}</div>}
    </div>
  );
}

export function Inspector({ controller, state, mode = 'editor', onOpenEffects, panelControls }: Props) {
  if (mode === 'style') return <StyleInspector controller={controller} state={state} panelControls={panelControls} />;
  return <LayerEditor controller={controller} state={state} focused={mode === 'selected'} onOpenEffects={onOpenEffects} />;
}

function StyleInspector({ controller, state, panelControls }: { controller: StudioController; state: StudioState; panelControls?: PanelControls }) {
  const visualizers = [...state.project.layers].sort((a, b) => b.z - a.z).filter((layer) => layer.type === 'visualizer');
  const selected = visualizers.find((layer) => layer.id === state.selection[0]) ?? visualizers[0] ?? null;
  const patch = (layer: Layer, next: Record<string, unknown>) => {
    controller.updateLayer(layer.id, { data: { ...(layer.data as object), ...next } } as unknown as Partial<Layer>);
  };

  const renderer = !selected ? '없음'
    : visualizerCapabilities(selected.data as VisualizerConfig).renderer === 'ae' ? 'AE'
      : (selected.data as VisualizerConfig).geometry ? 'Unified' : 'Legacy';
  return (
    <aside className="panel style-panel" aria-label="Visualizer 스타일">
      <ContextToolbar panel={panelControls}>Visualizer <span className="pill">{renderer}</span></ContextToolbar>
      <div className="inspector-body">
        <div className="section">
          <div className="section-body">
            {visualizers.length === 0 && (
              <>
                <div className="empty-note">비주얼라이저 레이어가 없습니다. 추가하면 음원 분석에 반응하는 스타일을 여기서 바꿀 수 있습니다.</div>
                <button className="btn accent" onClick={() => controller.addLayer('visualizer')} data-testid="style-add-visualizer">
                  <Icons.wand size={14} /> 비주얼라이저 레이어 추가
                </button>
              </>
            )}
            {visualizers.length > 0 && (
              <label className="mini-field wide">
                레이어
                <select
                  value={selected?.id ?? ''}
                  data-testid="style-layer-select"
                  onChange={(event) => controller.selectLayer(event.target.value)}
                >
                  {visualizers.map((layer) => (
                    <option key={layer.id} value={layer.id}>
                      {layer.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
        {selected ? (
          <VisualizerProps layer={selected as Extract<Layer, { type: 'visualizer' }>} controller={controller} patch={patch} />
        ) : null}
        <CompositionPresetSection controller={controller} state={state} compact />
      </div>
    </aside>
  );
}

export function LayerList({ controller, state }: { controller: StudioController; state: StudioState }) {
  const [vfxMenu, setVfxMenu] = useState(false);
  return (
      <div className="section layers-section">
        <div className="section-head">
          <Icons.layers size={12} /> Layers
          <span className="layer-add-bar">
            <button className="btn icon tiny" title="텍스트 레이어 추가" onClick={() => controller.addLayer('text')}>
              <Icons.text size={12} />
            </button>
            <button className="btn icon tiny" title="비주얼라이저 레이어 추가" onClick={() => controller.addLayer('visualizer')}>
              <Icons.wand size={12} />
            </button>
            <button className="btn icon tiny" title="가사 레이어 추가" onClick={() => controller.addLayer('lyrics')}>
              <span style={{ fontSize: 11, fontWeight: 700 }}>가</span>
            </button>
            <button className="btn icon tiny" title="앨범 아트워크 레이어 추가" onClick={() => controller.addLayer('album-artwork')}>
              <Icons.image size={12} />
            </button>
            <button
              className="btn icon tiny"
              title="VFX 레이어 추가 (Stardust / Lens Flare / Aurora Mist)"
              data-testid="vfx-add-toggle"
              onClick={() => setVfxMenu((open) => !open)}
            >
              <Icons.spark size={12} />
            </button>
          </span>
        </div>
        {vfxMenu && (
          <div className="field-row" style={{ padding: '4px 12px 6px' }} data-testid="vfx-add-menu">
            {VFX_KIND_IDS.map((kind) => (
              <button
                key={kind}
                className="btn tiny"
                title={VFX_KIND_NOTES[kind]}
                data-testid={`vfx-add-${kind}`}
                onClick={() => {
                  controller.addVfxLayer(kind);
                  setVfxMenu(false);
                }}
              >
                {VFX_KIND_LABELS[kind]}
              </button>
            ))}
          </div>
        )}
        <div className="layer-list">
          {[...state.project.layers]
            .sort((a, b) => b.z - a.z)
            .map((layer) => (
              <div
                key={layer.id}
                className={`layer-row ${state.selection.includes(layer.id) ? 'selected' : ''}`}
                onClick={() => controller.selectLayer(layer.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') controller.selectLayer(layer.id);
                }}
              >
                <span className="layer-dot" style={{ background: LAYER_COLOR[layer.type] }} />
                <span className="name">{layer.name}</span>
                <span className="layer-actions">
                  {Object.values(layer.animation ?? {}).reduce((sum, list) => sum + (list?.length ?? 0), 0) > 0 && (
                    <span className="kf-badge" title="키프레임 애니메이션 있음">
                      ◆
                    </span>
                  )}
                  <button
                    className={`eye ${layer.visible ? '' : 'off'}`}
                    title={layer.visible ? '숨기기' : '보이기'}
                    data-testid={`layer-eye-${layer.id}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      // The lyric layer's eye runs the layout: switched on, the
                      // cover makes room for the block instead of being covered.
                      if (layer.type === 'lyrics') controller.setLyricsVisible(!layer.visible);
                      else controller.updateLayer(layer.id, { visible: !layer.visible });
                    }}
                  >
                    {layer.visible ? <Icons.eye size={12} /> : <Icons.eyeOff size={12} />}
                  </button>
                  <button
                    className={`eye ${layer.locked ? 'locked' : ''}`}
                    title={layer.locked ? '잠금 해제' : '잠금'}
                    data-testid={`layer-lock-${layer.id}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      controller.toggleLayerLock(layer.id);
                    }}
                  >
                    <Icons.lock size={12} />
                  </button>
                  <button
                    className="eye"
                    title="위로"
                    onClick={(event) => {
                      event.stopPropagation();
                      controller.moveLayerZ(layer.id, 1);
                    }}
                  >
                    <Icons.up size={12} />
                  </button>
                  <button
                    className="eye"
                    title="아래로"
                    onClick={(event) => {
                      event.stopPropagation();
                      controller.moveLayerZ(layer.id, -1);
                    }}
                  >
                    <Icons.down size={12} />
                  </button>
                </span>
              </div>
            ))}
        </div>
      </div>
  );
}

type InspectorTab = 'cover' | 'lyrics' | 'style' | 'transform' | 'motion';

function LayerEditor({
  controller,
  state,
  onOpenEffects,
  focused,
}: {
  controller: StudioController;
  state: StudioState;
  onOpenEffects?: () => void;
  focused: boolean;
}) {
  const [tab, setTab] = useState<InspectorTab>('style');
  const selected = state.project.layers.find((layer) => layer.id === state.selection[0]) ?? null;
  const timeline = controller.timeline();
  const comp = compOf(state.project.aspect);
  const selectedTime = controller.currentTime();
  const selectedTransform = selected ? evaluateTransform(selected, selectedTime) : null;

  const patchTransform = (layer: Layer, patch: Partial<Layer['transform']>) => {
    const time = controller.currentTime();
    for (const [key, value] of Object.entries(patch)) {
      controller.setTransformValue(layer.id, key as import('../core/scene/types').TransformKey, Number(value), time);
    }
  };
  const patchData = (layer: Layer, patch: Record<string, unknown>) => {
    controller.updateLayer(layer.id, { data: { ...(layer.data as object), ...patch } } as unknown as Partial<Layer>);
  };

  const keyframeCount = selected
    ? Object.values(selected.animation ?? {}).reduce((sum, list) => sum + (list?.length ?? 0), 0)
    : 0;

  return (
    <aside className="panel inspector-panel" aria-label="인스펙터">
      <div className="panel-head">
        <span className="panel-title">편집 속성</span>
        <span className="pill">{selected ? LAYER_TYPE_LABEL[selected.type] : 'Scene'}</span>
      </div>

      {/* Cover is always reachable; the layer tabs appear with a selection. */}
      <div className="tabs inspector-tabs" role="tablist" aria-label="인스펙터 탭">
        {!focused && <>
          <button role="tab" aria-selected={tab === 'cover'} className={`tab ${tab === 'cover' ? 'active' : ''}`}
            onClick={() => setTab('cover')} data-testid="inspector-tab-cover">Cover</button>
          <button role="tab" aria-selected={tab === 'lyrics'} className={`tab ${tab === 'lyrics' ? 'active' : ''}`}
            onClick={() => setTab('lyrics')} data-testid="inspector-tab-lyrics">Lyrics</button>
        </>}
        {selected && (
          <>
          <button
            role="tab"
            aria-selected={tab === 'style'}
            className={`tab ${tab === 'style' ? 'active' : ''}`}
            onClick={() => setTab('style')}
            data-testid="inspector-tab-style"
          >
            스타일
          </button>
          <button
            role="tab"
            aria-selected={tab === 'transform'}
            className={`tab ${tab === 'transform' ? 'active' : ''}`}
            onClick={() => setTab('transform')}
            data-testid="inspector-tab-transform"
          >
            배치
          </button>
          <button
            role="tab"
            aria-selected={tab === 'motion'}
            className={`tab ${tab === 'motion' ? 'active' : ''}`}
            onClick={() => setTab('motion')}
            data-testid="inspector-tab-motion"
          >
            모션{keyframeCount > 0 ? ` (${keyframeCount})` : ''}
          </button>
          </>
        )}
      </div>

      <div className="inspector-body">
        {tab === 'cover' && (
          <CoverLayoutPanel controller={controller} state={state} includeLyrics={false} />
        )}

        {tab === 'lyrics' && <CoverLyricsPanel controller={controller} state={state} />}

        {!selected && tab !== 'cover' && tab !== 'lyrics' && (
          <div className="section">
            <div className="section-head">Scene</div>
            <div className="section-body">
              <div className="field-grid">
                <label className="mini-field">
                  해상도
                  <input value={`${comp.width}×${comp.height}`} readOnly />
                </label>
                <label className="mini-field">
                  길이
                  <input value={formatTime(timeline.total)} readOnly />
                </label>
                <label className="mini-field">
                  프레임
                  <input value={`${state.project.fps} fps`} readOnly />
                </label>
                <label className="mini-field">
                  곡 수
                  <input value={`${state.project.tracks.length}`} readOnly />
                </label>
              </div>
              <label className="switch">
                <span>볼륨 정규화 (피크 -1 dB)</span>
                <input
                  type="checkbox"
                  checked={state.project.normalize}
                  onChange={(event) => controller.setNormalize(event.target.checked)}
                />
              </label>
              {onOpenEffects && (
                <button className="btn ghost" onClick={onOpenEffects} style={{ justifyContent: 'center', marginTop: 4 }}>
                  <Icons.sparkle size={13} /> 전역 이펙트 설정 열기…
                </button>
              )}
              <CompositionPresetSection controller={controller} state={state} />
              <div className="section-head" style={{ marginTop: 6 }}>
                VFX Layer
              </div>
              <div className="field-row" style={{ flexWrap: 'wrap' }} data-testid="scene-vfx-add">
                {VFX_PHASE1_KINDS.map((kind) => (
                  <button
                    key={kind}
                    className="btn tiny"
                    title={VFX_KIND_NOTES[kind]}
                    data-testid={`scene-vfx-add-${kind}`}
                    onClick={() => controller.addVfxLayer(kind)}
                  >
                    {VFX_KIND_LABELS[kind]}
                  </button>
                ))}
              </div>
              <div className="tiny-note" style={{ marginTop: 2 }}>
                Phase 2 — 음악과 빛:
              </div>
              <div className="field-row" style={{ flexWrap: 'wrap' }} data-testid="scene-vfx-add-phase2">
                {VFX_PHASE2_KINDS.map((kind) => (
                  <button
                    key={kind}
                    className="btn tiny"
                    title={VFX_KIND_NOTES[kind]}
                    data-testid={`scene-vfx-add-${kind}`}
                    onClick={() => controller.addVfxLayer(kind)}
                  >
                    {VFX_KIND_LABELS[kind]}
                  </button>
                ))}
              </div>
              <div className="tiny-note">
                VFX는 독립 레이어입니다 — 합성 순서는 z로 정해지고 기본값은 제목·가사 → 전경 VFX → 비주얼라이저 → 앰비언트 VFX → 고정 배경입니다.
              </div>
              <div className="tiny-note">
                위 Layers에서 레이어를 클릭하면 스타일·배치·모션을 바로 편집할 수 있습니다.
              </div>
            </div>
          </div>
        )}

        {selected && tab === 'style' && (
          <>
            {selected.type === 'visualizer' && (
              <VisualizerProps layer={selected} controller={controller} patch={patchData} />
            )}
            {selected.type === 'text' && <TextProps layer={selected} controller={controller} patch={patchData} />}
            {selected.type === 'lyrics' && <LyricsProps layer={selected} controller={controller} patch={patchData} />}
            {selected.type === 'album-artwork' && <ArtworkProps layer={selected} controller={controller} patch={patchData} />}
            {selected.type === 'background-image' && <BackgroundProps layer={selected} controller={controller} patch={patchData} />}
            {selected.type === 'background-video' && <BackgroundVideoProps layer={selected} controller={controller} patch={patchData} />}
            {selected.type === 'vfx' && <VfxProps layer={selected} controller={controller} patch={patchData} />}
          </>
        )}

        {selected && tab === 'transform' && (
          <>
            <div className="section">
              <div className="section-head">Transform</div>
              <div className="section-body">
                <div className="field-grid">
                  {(
                    [
                      ['X (%)', 'x'],
                      ['Y (%)', 'y'],
                      ['W (%)', 'w'],
                      ['H (%)', 'h'],
                    ] as const
                  ).map(([label, key]) => (
                    <label className="mini-field" key={key}>
                      {label}
                      <input
                        type="number"
                        step={0.5}
                        disabled={selected.locked}
                        title={selected.locked ? '잠금 해제하면 이동·크기를 바꿀 수 있습니다' : undefined}
                        value={Number(((selectedTransform ?? selected.transform)[key] * 100).toFixed(1))}
                        onChange={(event) => patchTransform(selected, { [key]: Number(event.target.value) / 100 })}
                      />
                    </label>
                  ))}
                  <label className="mini-field">
                    회전 (°)
                    <input
                      type="number"
                      step={1}
                      disabled={selected.locked}
                      title={selected.locked ? '잠금 해제하면 회전할 수 있습니다' : undefined}
                      value={Number((selectedTransform ?? selected.transform).rotation.toFixed(1))}
                      onChange={(event) => patchTransform(selected, { rotation: Number(event.target.value) })}
                    />
                  </label>
                  <label className="mini-field">
                    불투명도
                    <input
                      type="number"
                      step={0.05}
                      min={0}
                      max={1}
                      value={Number((selectedTransform ?? selected.transform).opacity.toFixed(2))}
                      onChange={(event) => patchTransform(selected, { opacity: Number(event.target.value) })}
                    />
                  </label>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={(selectedTransform ?? selected.transform).opacity}
                  onChange={(event) => patchTransform(selected, { opacity: Number(event.target.value) })}
                  aria-label="불투명도"
                />
              </div>
            </div>

            <Accordion title="Layer 기본 설정" defaultOpen>
              <label className="mini-field wide">
                이름
                <input
                  value={selected.name}
                  onChange={(event) => controller.updateLayer(selected.id, { name: event.target.value })}
                />
              </label>
              <div className="field-grid">
                <label className="mini-field">
                  Blend
                  <select
                    value={selected.blend}
                    onChange={(event) => controller.updateLayer(selected.id, { blend: event.target.value as Layer['blend'] })}
                  >
                    {BLEND_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {mode}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="mini-field">
                  Z-Order
                  <input
                    type="number"
                    value={selected.z}
                    onChange={(event) => controller.updateLayer(selected.id, { z: Number(event.target.value) })}
                  />
                </label>
                <label className="mini-field">
                  시작 (s)
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    value={Number(selected.start.toFixed(1))}
                    onChange={(event) => controller.updateLayer(selected.id, { start: Math.max(0, Number(event.target.value)) })}
                  />
                </label>
                <label className="mini-field">
                  종료 (s)
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    value={Number(selected.end.toFixed(1))}
                    onChange={(event) => controller.updateLayer(selected.id, { end: Math.max(0, Number(event.target.value)) })}
                  />
                </label>
              </div>
              <div className="field-row">
                <label className="switch" style={{ flex: 1 }}>
                  <span>표시</span>
                  <input
                    type="checkbox"
                    checked={selected.visible}
                    onChange={(event) => controller.updateLayer(selected.id, { visible: event.target.checked })}
                  />
                </label>
                <label className="switch" style={{ flex: 1 }}>
                  <span>잠금</span>
                  <input
                    type="checkbox"
                    checked={selected.locked}
                    onChange={(event) => controller.updateLayer(selected.id, { locked: event.target.checked })}
                  />
                </label>
              </div>
              <button className="btn ghost" onClick={() => controller.deleteLayer(selected.id)} style={{ marginTop: 4 }}>
                <Icons.trash size={13} /> 레이어 삭제
              </button>
            </Accordion>
          </>
        )}

        {selected && tab === 'motion' && (
          <AnimationPanel controller={controller} layer={selected} time={controller.currentTime()} />
        )}
      </div>
    </aside>
  );
}

type Patch = (layer: Layer, patch: Record<string, unknown>) => void;

function VisualizerProps({
  layer,
  controller,
  patch,
}: {
  layer: Extract<Layer, { type: 'visualizer' }>;
  controller: StudioController;
  patch: Patch;
}) {
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const data = layer.data as VisualizerConfig;
  const set = (next: Partial<VisualizerConfig>) => patch(layer, next);
  return (
    <>
      <div className="section viz-studio-section">
        <div className="section-body">
          <VisualizerStudio
            layer={layer}
            data={data}
            controller={controller}
            patch={set}
            onOpenLibrary={() => setPresetModalOpen(true)}
          />
        </div>
      </div>
      {presetModalOpen && (
        <VisualizerPresetModal
          current={data}
          onApply={(entry) => set(applyVisualizerPreset(data, entry))}
          onClose={() => setPresetModalOpen(false)}
        />
      )}
    </>
  );
}

function VfxProps({
  layer,
  controller,
  patch,
}: {
  layer: Extract<Layer, { type: 'vfx' }>;
  controller: StudioController;
  patch: Patch;
}) {
  const data = layer.data as VfxData;
  const kind = data.kind;
  const supports = (control: VfxControlId) => vfxSupports(kind, control);
  const set = (next: Partial<VfxData>) => patch(layer, next as Record<string, unknown>);
  const setLayer = (next: Partial<Layer>) => controller.updateLayer(layer.id, next);
  return (
    <>
      <div className="section">
        <div className="section-head">
          VFX
          <span className="pill" style={{ marginLeft: 'auto' }}>
            {VFX_KIND_LABELS[kind]}
          </span>
        </div>
        <div className="section-body">
          <label className="mini-field wide">
            Effect
            <select
              value={kind}
              data-testid="vfx-kind"
              onChange={(event) => patch(layer, makeVfxData(event.target.value as VfxKind, data) as unknown as Record<string, unknown>)}
            >
              {VFX_KIND_IDS.map((id) => (
                <option key={id} value={id} title={VFX_KIND_NOTES[id]}>
                  {VFX_KIND_LABELS[id]}
                </option>
              ))}
            </select>
          </label>
          <div className="tiny-note">{VFX_KIND_NOTES[kind]}</div>
          {supports('intensity') && (
            <Slider label="Intensity" value={data.intensity} min={0} max={2} step={0.02} testId="vfx-intensity" onChange={(value) => set({ intensity: value })} />
          )}
          {supports('density') && (
            <Slider label="Density" value={data.density} min={0} max={1} step={0.02} testId="vfx-density" onChange={(value) => set({ density: value })} />
          )}
          {supports('speed') && (
            <Slider label="Speed" value={data.speed} min={0} max={3} step={0.02} testId="vfx-speed" onChange={(value) => set({ speed: value })} />
          )}
          {supports('scale') && (
            <Slider label="Scale" value={data.scale} min={0.2} max={3} step={0.02} testId="vfx-scale" onChange={(value) => set({ scale: value })} />
          )}
          {supports('direction') && (
            <Slider
              label="Direction (°)"
              value={data.direction}
              min={0}
              max={360}
              step={1}
              format={(value) => Math.round(value)}
              testId="vfx-direction"
              onChange={(value) => set({ direction: value })}
            />
          )}
          {supports('color') && <ColorField label="Color" value={data.color} onChange={(value) => set({ color: value })} />}
          {kind === 'aurora-mist' && (
            // The preferred directions from the work order, one press away: the
            // veil has no Accent Color field, so it turns each of these a few
            // degrees on either side on its own.
            <div className="aurora-palette" data-testid="vfx-aurora-palette" role="group" aria-label="Aurora Mist color">
              {AURORA_MIST_PALETTE.map((swatch) => (
                <button
                  key={swatch.id}
                  type="button"
                  title={swatch.label}
                  aria-label={swatch.label}
                  aria-pressed={data.color.toLowerCase() === swatch.hex.toLowerCase()}
                  data-testid={`vfx-aurora-color-${swatch.id}`}
                  className={data.color.toLowerCase() === swatch.hex.toLowerCase() ? 'active' : ''}
                  style={{ background: swatch.hex }}
                  onClick={() => set({ color: swatch.hex })}
                />
              ))}
            </div>
          )}
          {supports('color2') && <ColorField label="Accent Color" value={data.color2} onChange={(value) => set({ color2: value })} />}
          {supports('opacity') && (
            <Slider
              label="Opacity"
              value={layer.transform.opacity}
              min={0}
              max={1}
              step={0.02}
              testId="vfx-opacity"
              onChange={(value) => setLayer({ transform: { ...layer.transform, opacity: value } })}
            />
          )}
          {supports('blend') && (
            <label className="mini-field wide">
              Blend Mode
              <select value={layer.blend} data-testid="vfx-blend" onChange={(event) => setLayer({ blend: event.target.value as Layer['blend'] })}>
                {BLEND_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
            </label>
          )}
          {supports('audioReactive') && (
            <label className="switch">
              <span>Audio Reactive</span>
              <input
                type="checkbox"
                checked={data.audioReactive}
                data-testid="vfx-audio-reactive"
                onChange={(event) => set({ audioReactive: event.target.checked })}
              />
            </label>
          )}
          {supports('sensitivity') && data.audioReactive && (
            <Slider
              label="Sensitivity"
              value={data.sensitivity}
              min={0}
              max={2}
              step={0.02}
              testId="vfx-sensitivity"
              onChange={(value) => set({ sensitivity: value })}
            />
          )}
        </div>
      </div>
    </>
  );
}

function TextProps({
  layer,
  controller,
  patch,
}: {
  layer: Extract<Layer, { type: 'text' }>;
  controller: StudioController;
  patch: Patch;
}) {
  const data = layer.data;
  return (
    <div className="section">
      <div className="section-head">Text</div>
      <div className="section-body">
        <label className="mini-field wide">
          내용
          <textarea value={data.content} onChange={(event) => patch(layer, { content: event.target.value })} data-testid="text-content" />
        </label>
        <div className="hint-tokens">
          토큰: {'{{title}} {{artist}} {{album}} {{index}} {{total}} {{time}} {{playlist}}'}
        </div>
        <div className="field-grid">
          <label className="mini-field">
            크기 (px)
            <input type="number" min={8} max={400} value={data.size} onChange={(event) => patch(layer, { size: Number(event.target.value) })} />
          </label>
          <label className="mini-field">
            굵기
            <input type="number" min={100} max={900} step={100} value={data.weight} onChange={(event) => patch(layer, { weight: Number(event.target.value) })} />
          </label>
          <label className="mini-field">
            정렬
            <select value={data.align} onChange={(event) => patch(layer, { align: event.target.value })}>
              <option value="left">left</option>
              <option value="center">center</option>
              <option value="right">right</option>
            </select>
          </label>
          <label className="mini-field">
            색상
            <input type="color" value={data.color} onChange={(event) => patch(layer, { color: event.target.value })} />
          </label>
          <label className="mini-field">
            자간 (px)
            <input type="number" step={0.1} value={data.letterSpacing} onChange={(event) => patch(layer, { letterSpacing: Number(event.target.value) })} />
          </label>
          <label className="mini-field">
            행간
            <input type="number" step={0.05} value={data.lineHeight} onChange={(event) => patch(layer, { lineHeight: Number(event.target.value) })} />
          </label>
        </div>
        <label className="mini-field wide">
          폰트
          <input value={data.family} onChange={(event) => patch(layer, { family: event.target.value })} />
        </label>
        <div className="field-row">
          <label className="switch" style={{ flex: 1 }}>
            <span>그림자</span>
            <input type="checkbox" checked={data.shadow} onChange={(event) => patch(layer, { shadow: event.target.checked })} />
          </label>
          <label className="switch" style={{ flex: 1 }}>
            <span>외곽선</span>
            <input type="checkbox" checked={data.outline} onChange={(event) => patch(layer, { outline: event.target.checked })} />
          </label>
          <label className="switch" style={{ flex: 1 }}>
            <span>대문자</span>
            <input type="checkbox" checked={data.uppercase} onChange={(event) => patch(layer, { uppercase: event.target.checked })} />
          </label>
        </div>
        {data.outline && <ColorField label="외곽선 색" value={data.outlineColor} onChange={(value) => patch(layer, { outlineColor: value })} />}
        <div className="field-row">
          <label className="switch" style={{ flex: 1 }}>
            <span>배경 박스</span>
            <input type="checkbox" checked={data.box} onChange={(event) => patch(layer, { box: event.target.checked })} />
          </label>
        </div>
        {data.box && (
          <>
            <div className="field-grid">
              <ColorField label="박스 색" value={data.boxColor} onChange={(value) => patch(layer, { boxColor: value })} />
              <label className="mini-field">
                박스 투명
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  value={data.boxOpacity}
                  onChange={(event) => patch(layer, { boxOpacity: Number(event.target.value) })}
                />
              </label>
              <label className="mini-field">
                패딩 (px)
                <input type="number" min={0} max={80} value={data.boxPadding} onChange={(event) => patch(layer, { boxPadding: Number(event.target.value) })} />
              </label>
              <label className="mini-field">
                모서리 (px)
                <input type="number" min={0} max={80} value={data.boxRadius} onChange={(event) => patch(layer, { boxRadius: Number(event.target.value) })} />
              </label>
            </div>
          </>
        )}
        <div className="tiny-note">
          현재 곡 <b style={{ color: 'var(--accent-2)' }}>{controller.activeClipAt(controller.currentTime())?.title ?? '—'}</b>
        </div>
      </div>
    </div>
  );
}

function LyricsProps({
  layer,
  controller,
  patch,
}: {
  layer: Extract<Layer, { type: 'lyrics' }>;
  controller: StudioController;
  patch: Patch;
}) {
  const data = layer.data;
  const presentation = isLyricsPresentationId(data.presentation) ? data.presentation : DEFAULT_LYRICS_PRESENTATION;
  return (
    <div className="section">
      <div className="section-head">Lyrics · LRC</div>
      <div className="section-body">
        <div className="tiny-note" style={{ marginTop: 0 }}>가사 레이아웃</div>
        <LyricsPresentationChips value={presentation} onPick={(id) => controller.applyLyricsPresentation(id)} />
        <label className="switch">
          <span>제목 타이포그래피 따르기</span>
          <input
            type="checkbox"
            checked={data.followCover === true}
            data-testid="lyrics-follow-cover"
            onChange={(event) => controller.setLyricsFollowCover(event.target.checked)}
          />
        </label>
        <div className="field-grid">
          <label className="mini-field">
            크기 (px)
            <input type="number" min={10} max={200} value={data.size} onChange={(event) => patch(layer, { size: Number(event.target.value) })} />
          </label>
          <label className="mini-field">
            앞뒤 줄
            <input type="number" min={0} max={4} value={data.contextLines} onChange={(event) => patch(layer, { contextLines: Number(event.target.value) })} />
          </label>
          <label className="mini-field">
            기본색
            <input type="color" value={data.color} onChange={(event) => patch(layer, { color: event.target.value })} />
          </label>
          <label className="mini-field">
            활성색
            <input type="color" value={data.activeColor} onChange={(event) => patch(layer, { activeColor: event.target.value })} />
          </label>
          <label className="mini-field">
            정렬
            <select value={data.align} onChange={(event) => patch(layer, { align: event.target.value })}>
              <option value="left">left</option>
              <option value="center">center</option>
              <option value="right">right</option>
            </select>
          </label>
          <label className="mini-field">
            전환
            <select value={data.transition} onChange={(event) => patch(layer, { transition: event.target.value })}>
              <option value="fade">fade · 크로스페이드</option>
              <option value="scroll">scroll · 스크롤</option>
            </select>
          </label>
        </div>
        <div className="field-grid">
          <label className="mini-field">
            굵기
            <input type="number" min={100} max={900} step={100} value={data.weight} onChange={(event) => patch(layer, { weight: Number(event.target.value) })} />
          </label>
          <label className="mini-field">
            행간
            <input type="number" min={0.9} max={2.4} step={0.05} value={data.lineHeight} onChange={(event) => patch(layer, { lineHeight: Number(event.target.value) })} />
          </label>
          <label className="mini-field">
            페이드 (s)
            <input type="number" min={0} max={2} step={0.05} value={data.crossfade} onChange={(event) => patch(layer, { crossfade: Number(event.target.value) })} />
          </label>
          <label className="mini-field">
            폰트
            <input value={data.family} onChange={(event) => patch(layer, { family: event.target.value })} />
          </label>
        </div>
        <div className="field-row">
          <label className="switch" style={{ flex: 1 }}>
            <span>그림자</span>
            <input type="checkbox" checked={data.shadow} onChange={(event) => patch(layer, { shadow: event.target.checked })} />
          </label>
          <label className="switch" style={{ flex: 1 }}>
            <span>외곽선</span>
            <input type="checkbox" checked={data.outline} onChange={(event) => patch(layer, { outline: event.target.checked })} />
          </label>
          <label className="switch" style={{ flex: 1 }}>
            <span>대문자</span>
            <input type="checkbox" checked={data.uppercase} onChange={(event) => patch(layer, { uppercase: event.target.checked })} />
          </label>
        </div>
        {data.outline && <ColorField label="외곽선 색" value={data.outlineColor} onChange={(value) => patch(layer, { outlineColor: value })} />}
        <div className="field-row">
          <label className="switch" style={{ flex: 1 }}>
            <span>배경 박스</span>
            <input type="checkbox" checked={data.box} onChange={(event) => patch(layer, { box: event.target.checked })} />
          </label>
        </div>
        {data.box && (
          <div className="field-grid">
            <ColorField label="박스 색" value={data.boxColor} onChange={(value) => patch(layer, { boxColor: value })} />
            <label className="mini-field">
              박스 투명
              <input type="number" min={0} max={1} step={0.05} value={data.boxOpacity} onChange={(event) => patch(layer, { boxOpacity: Number(event.target.value) })} />
            </label>
            <label className="mini-field">
              패딩 (px)
              <input type="number" min={0} max={80} value={data.boxPadding} onChange={(event) => patch(layer, { boxPadding: Number(event.target.value) })} />
            </label>
            <label className="mini-field">
              모서리 (px)
              <input type="number" min={0} max={80} value={data.boxRadius} onChange={(event) => patch(layer, { boxRadius: Number(event.target.value) })} />
            </label>
          </div>
        )}
        <label className="mini-field wide">
          가사 없을 때 표시
          <input value={data.fallback} onChange={(event) => patch(layer, { fallback: event.target.value })} />
        </label>
        <div className="tiny-note">LRC 타임스탬프는 곡 안의 위치를 기준으로 재생됩니다. 트림해도 어긋나지 않습니다.</div>
      </div>
    </div>
  );
}

function ArtworkProps({
  layer,
  controller,
  patch,
}: {
  layer: Extract<Layer, { type: 'album-artwork' }>;
  controller: StudioController;
  patch: Patch;
}) {
  const data = layer.data;
  return (
    <div className="section">
      <div className="section-head">Artwork</div>
      <div className="section-body">
        <div className="field-grid">
          <label className="mini-field">
            맞춤
            <select data-testid="bg-fit" value={data.fit} onChange={(event) => patch(layer, { fit: event.target.value })}>
              <option value="cover">cover</option>
              <option value="contain">contain</option>
            </select>
          </label>
          <label className="mini-field">
            프레임
            <select value={data.frame} onChange={(event) => patch(layer, { frame: event.target.value })}>
              <option value="card">card</option>
              <option value="vinyl">vinyl</option>
              <option value="none">none</option>
            </select>
          </label>
          <label className="mini-field">
            모서리 (px)
            <input type="number" min={0} max={200} value={data.radius} onChange={(event) => patch(layer, { radius: Number(event.target.value) })} />
          </label>
          <label className="switch">
            <span>그림자</span>
            <input type="checkbox" checked={data.shadow} onChange={(event) => patch(layer, { shadow: event.target.checked })} />
          </label>
        </div>
        <div className="tiny-note">
          현재 곡 아트워크: {controller.artworkAt(controller.currentTime()) ? '표시 중' : '없음 (SONA 태그에서 읽은 커버만 사용)'}
        </div>
      </div>
    </div>
  );
}

function BackgroundProps({
  layer,
  controller,
  patch,
}: {
  layer: Extract<Layer, { type: 'background-image' }>;
  controller: StudioController;
  patch: Patch;
}) {
  const data = layer.data;
  return (
    <div className="section">
      <div className="section-head">Background</div>
      <div className="section-body">
        {/* WO-08 — the background is fixed to the canvas by default: no selection,
            no transform handles, Fill + Center. Unlock to move or scale it. */}
        <label className="switch">
          <span>캔버스 고정 (Fixed)</span>
          <input
            type="checkbox"
            checked={layer.locked}
            data-testid="bg-fixed"
            onChange={(event) => controller.updateLayer(layer.id, { locked: event.target.checked })}
          />
        </label>
        <div className="tiny-note">
          {layer.locked
            ? '캔버스 전체에 고정되어 선택·이동·크기 조절 핸들이 꺼져 있습니다. 잠금을 풀면 직접 옮기고 늘릴 수 있습니다.'
            : '잠금이 풀렸습니다 — 캔버스에서 직접 옮기고 크기를 바꿀 수 있습니다.'}
        </div>
        <div className="seg" style={{ alignSelf: 'flex-start' }}>
          <button className={data.kind === 'gradient' ? 'active' : ''} onClick={() => patch(layer, { kind: 'gradient' })}>
            Gradient
          </button>
          <button className={data.kind === 'image' ? 'active' : ''} onClick={() => patch(layer, { kind: 'image' })} disabled={!data.imageUrl}>
            Image
          </button>
        </div>
        <div className="field-grid">
          <label className="mini-field">
            From
            <input type="color" value={data.gradient.from} onChange={(event) => patch(layer, { gradient: { ...data.gradient, from: event.target.value } })} />
          </label>
          <label className="mini-field">
            To
            <input type="color" value={data.gradient.to} onChange={(event) => patch(layer, { gradient: { ...data.gradient, to: event.target.value } })} />
          </label>
          <label className="mini-field">
            각도 (°)
            <input type="number" value={data.gradient.angle} onChange={(event) => patch(layer, { gradient: { ...data.gradient, angle: Number(event.target.value) } })} />
          </label>
          <label className="mini-field">
            맞춤
            <select data-testid="bg-fit" value={data.fit} onChange={(event) => patch(layer, { fit: event.target.value })}>
              <option value="cover">cover (채우기 · fill)</option>
              <option value="contain">contain (맞추기 · fit)</option>
              <option value="crop">crop (자르기 · crop)</option>
              <option value="stretch">stretch (늘이지기)</option>
            </select>
          </label>
        </div>
        <Slider label="Dim" testId="bg-dim" value={data.dim} min={0} max={1} step={0.02} onChange={(value) => patch(layer, { dim: value })} />
        <Slider label="Blur (px)" testId="bg-blur" value={data.blur} min={0} max={40} step={1} onChange={(value) => patch(layer, { blur: value })} />
        <div className="field-row" style={{ gap: 6, marginTop: 8 }}>
          <button
            className="btn ghost tiny"
            data-testid="bg-fill"
            title="캔버스 전체 채우기 · 위치를 가운데로 · 고정"
            onClick={() =>
              controller.updateLayer(layer.id, {
                transform: { ...layer.transform, x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0 },
                locked: true,
                data: { ...data, fit: 'cover', zoom: 1, offsetX: 0, offsetY: 0 } as BackgroundData,
              })
            }
          >
            <Icons.fullscreen size={12} /> 캔버스 고정
          </button>
          <button
            className="btn ghost tiny"
            data-testid="bg-reset-view"
            title="사진의 확대·위치만 초기화"
            onClick={() => patch(layer, { zoom: 1, offsetX: 0, offsetY: 0 })}
          >
            구도 초기화
          </button>
        </div>
        <Slider
          label="확대 (zoom)"
          testId="bg-zoom"
          value={data.zoom ?? 1}
          min={0.5}
          max={4}
          step={0.02}
          onChange={(value) => patch(layer, { zoom: value })}
        />
        <Slider
          label="사진 위치 X"
          testId="bg-offset-x"
          value={data.offsetX ?? 0}
          min={-1}
          max={1}
          step={0.01}
          onChange={(value) => patch(layer, { offsetX: value })}
        />
        <Slider
          label="사진 위치 Y"
          testId="bg-offset-y"
          value={data.offsetY ?? 0}
          min={-1}
          max={1}
          step={0.01}
          onChange={(value) => patch(layer, { offsetY: value })}
        />
        <Slider
          label="밝기 (brightness)"
          testId="bg-brightness"
          value={data.brightness ?? 1}
          min={0.2}
          max={2}
          step={0.02}
          onChange={(value) => patch(layer, { brightness: value })}
        />
        <div className="tiny-note">이미지는 Media 패널의 ‘배경’ 버튼이나 캔버스로 끌어다 놓으면 교체됩니다.</div>
        {data.imageUrl && (
          <button className="btn ghost tiny" onClick={() => controller.updateLayer(layer.id, { data: { ...data, imageUrl: null, kind: 'gradient' } } as Partial<Layer>)}>
            <Icons.close size={12} /> 이미지 제거
          </button>
        )}
      </div>
    </div>
  );
}

function BackgroundVideoProps({
  layer,
  controller,
  patch,
}: {
  layer: Extract<Layer, { type: 'background-video' }>;
  controller: StudioController;
  patch: Patch;
}) {
  const data = layer.data;
  return (
    <div className="section">
      <div className="section-head">Background Video</div>
      <div className="section-body">
        <label className="switch">
          <span>캔버스 고정 (Fixed)</span>
          <input
            type="checkbox"
            checked={layer.locked}
            data-testid="bgv-fixed"
            onChange={(event) => controller.updateLayer(layer.id, { locked: event.target.checked })}
          />
        </label>
        <div className="tiny-note">
          {layer.locked
            ? '캔버스 전체에 고정되어 있습니다. 잠금을 풀면 직접 옮기고 늘릴 수 있습니다.'
            : '잠금이 풀렸습니다 — 캔버스에서 직접 옮기고 크기를 바꿀 수 있습니다.'}
        </div>
        {data.videoUrl ? (
          <div className="tiny-note">
            파일: <b>{data.fileName ?? '연결됨'}</b>
          </div>
        ) : (
          <div className="tiny-note">Media 패널의 ‘영상’ 버튼으로 배경 영상을 선택하세요.</div>
        )}
        <div className="field-grid">
          <label className="mini-field">
            맞춤
            <select data-testid="bgv-fit" value={data.fit} onChange={(event) => patch(layer, { fit: event.target.value })}>
              <option value="cover">cover (채우기)</option>
              <option value="contain">contain (맞추기)</option>
              <option value="crop">crop (채우고 자르기)</option>
              <option value="stretch">stretch (늘이지기)</option>
            </select>
          </label>
          <label className="mini-field">
            동기 오프셋 (s)
            <input
              type="number"
              step={0.1}
              value={data.syncOffset}
              onChange={(event) => patch(layer, { syncOffset: Number(event.target.value) })}
            />
          </label>
          <label className="mini-field">
            시작 (s)
            <input
              type="number"
              min={0}
              step={0.1}
              value={data.trimStart}
              onChange={(event) => patch(layer, { trimStart: Math.max(0, Number(event.target.value)) })}
            />
          </label>
          <label className="mini-field">
            끝 (s · 0=파일 끝)
            <input
              type="number"
              min={0}
              step={0.1}
              value={data.trimEnd}
              onChange={(event) => patch(layer, { trimEnd: Math.max(0, Number(event.target.value)) })}
            />
          </label>
          <label className="mini-field">
            재생 속도 (x)
            <input
              type="number"
              min={0.1}
              max={8}
              step={0.05}
              value={data.playbackRate}
              onChange={(event) => patch(layer, { playbackRate: Math.min(8, Math.max(0.1, Number(event.target.value) || 1)) })}
            />
          </label>
        </div>
        <label className="switch">
          <span>반복 (loop)</span>
          <input type="checkbox" checked={data.loop} onChange={(event) => patch(layer, { loop: event.target.checked })} />
        </label>
        <label className="switch">
          <span>음소거 (영상 트랙 무시)</span>
          <input type="checkbox" checked={data.muted} onChange={(event) => patch(layer, { muted: event.target.checked })} />
        </label>
        <div className="tiny-note">
          영상의 소리는 내보낸 파일에 들어가지 않습니다(믹스가 유일한 오디오입니다).
        </div>
        <Slider label="Dim" testId="bgv-dim" value={data.dim} min={0} max={1} step={0.02} onChange={(value) => patch(layer, { dim: value })} />
        <Slider label="Blur (px)" testId="bgv-blur" value={data.blur} min={0} max={40} step={1} onChange={(value) => patch(layer, { blur: value })} />
        <div className="field-row" style={{ gap: 6, marginTop: 8 }}>
          <button
            className="btn ghost tiny"
            data-testid="bgv-fill"
            title="캔버스 전체 채우기 · 위치를 가운데로 · 고정"
            onClick={() =>
              controller.updateLayer(layer.id, {
                transform: { ...layer.transform, x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0 },
                locked: true,
                data: { ...data, fit: 'cover', zoom: 1, offsetX: 0, offsetY: 0 } as BackgroundVideoData,
              })
            }
          >
            <Icons.fullscreen size={12} /> 캔버스 고정
          </button>
          <button
            className="btn ghost tiny"
            data-testid="bgv-reset-view"
            title="영상의 확대·위치만 초기화"
            onClick={() => patch(layer, { zoom: 1, offsetX: 0, offsetY: 0 })}
          >
            구도 초기화
          </button>
        </div>
        <Slider
          label="확대 (zoom)"
          testId="bgv-zoom"
          value={data.zoom ?? 1}
          min={0.5}
          max={4}
          step={0.02}
          onChange={(value) => patch(layer, { zoom: value })}
        />
        <Slider
          label="영상 위치 X"
          testId="bgv-offset-x"
          value={data.offsetX ?? 0}
          min={-1}
          max={1}
          step={0.01}
          onChange={(value) => patch(layer, { offsetX: value })}
        />
        <Slider
          label="영상 위치 Y"
          testId="bgv-offset-y"
          value={data.offsetY ?? 0}
          min={-1}
          max={1}
          step={0.01}
          onChange={(value) => patch(layer, { offsetY: value })}
        />
        <Slider
          label="밝기 (brightness)"
          testId="bgv-brightness"
          value={data.brightness ?? 1}
          min={0.2}
          max={2}
          step={0.02}
          onChange={(value) => patch(layer, { brightness: value })}
        />
        <div className="tiny-note">
          영상은 오디오 마스터 클럭에 맞춰 재생·시크됩니다. 현재 프레임:{' '}
          {controller.activeClipAt(controller.currentTime()) ? '동기화 중' : '음원 없음'}.
        </div>
        <button
          className="btn ghost tiny"
          onClick={() => controller.updateLayer(layer.id, { data: { ...data, videoUrl: null, fileName: null } } as Partial<Layer>)}
        >
          <Icons.close size={12} /> 영상 제거
        </button>
      </div>
    </div>
  );
}
