import type { StudioController } from '../app/controller';
import type { StudioState } from '../core/project/store';
import type { EffectGroupId } from '../core/scene/types';
import { ColorField, Slider, Toggle } from './controls';

interface Props {
  controller: StudioController;
  state: StudioState;
}

function hexToRgba(hex: string, alpha: number): string {
  const value = hex.replace('#', '');
  if (value.length !== 6) return hex;
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export function EffectsPanel({ controller, state }: Props) {
  const effects = state.project.effects;
  const set = (group: EffectGroupId, patch: Record<string, unknown>) => controller.setEffectGroup(group, patch);

  return (
    <div className="section" data-testid="effects-panel">
      <div className="section-head">
        Effects
        <span style={{ marginLeft: 'auto' }} className="pill">
          seed {effects.seed}
        </span>
      </div>
      <div className="section-body">
        <div className="field-row">
          <label className="mini-field" style={{ flex: 1 }}>
            Seed
            <input
              type="number"
              min={1}
              step={1}
              value={effects.seed}
              onChange={(event) => controller.setSeed(Number(event.target.value))}
              data-testid="effect-seed"
            />
          </label>
          <button className="btn tiny ghost" onClick={() => controller.reseed()} title="다른 난수 시드로 같은 효과를 다시 배치합니다">
            새 시드
          </button>
        </div>
        <div className="tiny-note">
          모든 효과는 시드와 시각 t로 계산되는 결정론적 함수입니다. 같은 시드·같은 t면 미리보기와 (Phase C) 렌더 결과가 같습니다.
        </div>

        <Toggle label="Rain · 비" checked={effects.rain.enabled} onChange={(on) => set('rain', { enabled: on })}>
          <Slider label="밀도 (방울/1000px)" value={effects.rain.density} min={20} max={500} step={10} format={(v) => Math.round(v)} onChange={(v) => set('rain', { density: Math.round(v) })} />
          <Slider label="기울기 (°)" value={effects.rain.angle} min={-40} max={40} step={1} onChange={(v) => set('rain', { angle: v })} />
          <Slider label="속도" value={effects.rain.speed} min={120} max={1500} step={20} onChange={(v) => set('rain', { speed: v })} />
          <Slider label="불투명" value={effects.rain.opacity} min={0.05} max={1} step={0.02} onChange={(v) => set('rain', { opacity: v })} />
          <ColorField label="색" value={effects.rain.color} onChange={(v) => set('rain', { color: v })} />
        </Toggle>

        <Toggle label="Snow · 눈" checked={effects.snow.enabled} onChange={(on) => set('snow', { enabled: on })}>
          <Slider label="밀도 (송이/1000px)" value={effects.snow.density} min={10} max={300} step={5} format={(v) => Math.round(v)} onChange={(v) => set('snow', { density: Math.round(v) })} />
          <Slider label="속도" value={effects.snow.speed} min={0.1} max={3} step={0.05} onChange={(v) => set('snow', { speed: v })} />
          <Slider label="크기" value={effects.snow.size} min={0.4} max={8} step={0.1} onChange={(v) => set('snow', { size: v })} />
          <Slider label="흔들림" value={effects.snow.drift} min={0} max={90} step={1} onChange={(v) => set('snow', { drift: v })} />
          <Slider label="불투명" value={effects.snow.opacity} min={0.1} max={1} step={0.02} onChange={(v) => set('snow', { opacity: v })} />
          <ColorField label="색" value={effects.snow.color} onChange={(v) => set('snow', { color: v })} />
        </Toggle>

        <Toggle label="Particle · 파티클" checked={effects.particles.enabled} onChange={(on) => set('particles', { enabled: on })}>
          <Slider label="개수" value={effects.particles.count} min={0} max={400} step={5} onChange={(v) => set('particles', { count: v })} />
          <Slider label="크기" value={effects.particles.size} min={0.5} max={8} step={0.1} onChange={(v) => set('particles', { size: v })} />
          <Slider label="속도" value={effects.particles.speed} min={0.05} max={3} step={0.05} onChange={(v) => set('particles', { speed: v })} />
          <Slider label="음원 반응" value={effects.particles.reactive} min={0} max={1} step={0.05} onChange={(v) => set('particles', { reactive: v })} />
          <ColorField label="색" value={effects.particles.color} onChange={(v) => set('particles', { color: v })} />
        </Toggle>

        <Toggle label="Film Grain · 그레인" checked={effects.grain.enabled} onChange={(on) => set('grain', { enabled: on })}>
          <Slider label="강도" value={effects.grain.amount} min={0} max={0.6} step={0.02} onChange={(v) => set('grain', { amount: v })} />
        </Toggle>

        <Toggle label="Glow · 글로우" checked={effects.glow.enabled} onChange={(on) => set('glow', { enabled: on })}>
          <Slider label="강도" value={effects.glow.amount} min={0} max={1} step={0.02} onChange={(v) => set('glow', { amount: v })} />
          <ColorField label="색" value={effects.glow.color} onChange={(v) => set('glow', { color: v })} />
        </Toggle>

        <Toggle label="Vignette · 비네트" checked={effects.vignette.enabled} onChange={(on) => set('vignette', { enabled: on })}>
          <Slider label="강도" value={effects.vignette.amount} min={0} max={1} step={0.02} onChange={(v) => set('vignette', { amount: v })} />
          <ColorField
            label="색"
            value={effects.vignette.color.startsWith('#') ? effects.vignette.color : '#000000'}
            onChange={(v) => set('vignette', { color: hexToRgba(v, 0.88) })}
          />
        </Toggle>

        <Toggle label="Ken Burns · 카메라" checked={effects.kenBurns.enabled} onChange={(on) => set('kenBurns', { enabled: on })}>
          <Slider label="시작 줌" value={effects.kenBurns.zoomFrom} min={1} max={1.5} step={0.01} onChange={(v) => set('kenBurns', { zoomFrom: v })} />
          <Slider label="끝 줌" value={effects.kenBurns.zoomTo} min={1} max={1.6} step={0.01} onChange={(v) => set('kenBurns', { zoomTo: v })} />
          <Slider label="좌우 팬" value={effects.kenBurns.panX} min={-0.2} max={0.2} step={0.005} onChange={(v) => set('kenBurns', { panX: v })} />
          <Slider label="상하 팬" value={effects.kenBurns.panY} min={-0.2} max={0.2} step={0.005} onChange={(v) => set('kenBurns', { panY: v })} />
        </Toggle>

        <Toggle
          label="Audio Reactive Zoom"
          checked={effects.reactiveZoom.enabled}
          onChange={(on) => set('reactiveZoom', { enabled: on })}
        >
          <Slider label="강도" value={effects.reactiveZoom.amount} min={0} max={2} step={0.05} onChange={(v) => set('reactiveZoom', { amount: v })} />
          <div className="tiny-note">저음 펄스(FFT)에 맞춰 카메라가 미세하게 당겨집니다.</div>
        </Toggle>
      </div>
    </div>
  );
}
