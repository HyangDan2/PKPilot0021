import { useState } from 'react';
import type { StudioController } from '../app/controller';
import { evaluateTransform } from '../core/scene/animation';
import {
  TRANSFORM_KEYS,
  TRANSFORM_LABEL,
  TRANSFORM_UNIT,
  type Layer,
  type Keyframe,
  type TransformKey,
} from '../core/scene/types';

interface Props {
  controller: StudioController;
  layer: Layer;
  time: number;
}

const isPercent = (key: TransformKey) => key === 'x' || key === 'y' || key === 'w' || key === 'h';

function displayValue(key: TransformKey, value: number): number {
  return isPercent(key) ? Number((value * 100).toFixed(1)) : Number(value.toFixed(2));
}

function storedValue(key: TransformKey, value: number): number {
  return isPercent(key) ? value / 100 : value;
}

export function AnimationPanel({ controller, layer, time }: Props) {
  const [key, setKey] = useState<TransformKey>('x');
  const frames: Keyframe[] = layer.animation?.[key] ?? [];
  const atPlayhead = frames.find((frame) => Math.abs(frame.time - time) <= 0.04);
  const currentValue = evaluateTransform(layer, time)[key];

  return (
    <div className="section" data-testid="animation-panel">
      <div className="section-head">
        Animation · Keyframes
        <span style={{ marginLeft: 'auto' }} className="pill">
          {Object.values(layer.animation ?? {}).reduce((sum, list) => sum + (list?.length ?? 0), 0)}
        </span>
      </div>
      <div className="section-body">
        <div className="seg kf-props" role="group" aria-label="애니메이션 속성">
          {TRANSFORM_KEYS.map((item) => {
            const count = layer.animation?.[item]?.length ?? 0;
            return (
              <button
                key={item}
                className={key === item ? 'active' : ''}
                onClick={() => setKey(item)}
                title={`${TRANSFORM_LABEL[item]} 키프레임 ${count}개`}
                data-testid={`kf-prop-${item}`}
              >
                {TRANSFORM_LABEL[item]}
                {count > 0 ? <span className="kf-count">{count}</span> : null}
              </button>
            );
          })}
        </div>

        <div className="field-row" style={{ marginTop: 8 }}>
          <button
            className={`btn tiny ${atPlayhead ? 'accent' : ''}`}
            onClick={() => controller.toggleKeyframe(layer.id, key, time)}
            title="현재 재생 위치에 키프레임을 추가하거나 지웁니다"
            data-testid="kf-toggle"
          >
            ◆ {atPlayhead ? '삭제' : '추가'} · {TRANSFORM_LABEL[key]}
          </button>
          <button
            className="btn tiny ghost"
            onClick={() => controller.addKeyframesForAll(layer.id, time)}
            title="위치·크기·회전·불투명도 전체에 키프레임을 넣습니다"
            data-testid="kf-add-all"
          >
            모두 ◆
          </button>
        </div>

        <div className="tiny-note">
          현재 값 {displayValue(key, currentValue)}
          {TRANSFORM_UNIT[key]} · {time.toFixed(2)}s
        </div>

        <div className="kf-list">
          {frames.length === 0 && <div className="empty-note" style={{ padding: 8 }}>이 속성에는 키프레임이 없습니다.</div>}
          {frames.map((frame, index) => (
            <div className="kf-row" key={frame.id} data-testid={`kf-row-${index}`}>
              <input
                className="kf-time"
                type="number"
                step={0.05}
                min={0}
                value={Number(frame.time.toFixed(2))}
                onChange={(event) => controller.updateKeyframe(layer.id, key, frame.id, { time: Math.max(0, Number(event.target.value)) })}
                aria-label={`${TRANSFORM_LABEL[key]} 키프레임 시간`}
              />
              <input
                type="number"
                step={isPercent(key) ? 0.5 : key === 'opacity' ? 0.05 : 1}
                value={displayValue(key, frame.value)}
                onChange={(event) =>
                  controller.updateKeyframe(layer.id, key, frame.id, { value: storedValue(key, Number(event.target.value)) })
                }
                aria-label={`${TRANSFORM_LABEL[key]} 키프레임 값`}
              />
              <select
                value={frame.easing}
                onChange={(event) => controller.updateKeyframe(layer.id, key, frame.id, { easing: event.target.value as Keyframe['easing'] })}
                aria-label="보간"
              >
                <option value="linear">linear</option>
                <option value="ease-in-out">ease</option>
              </select>
              <button
                className="btn icon tiny"
                title="키프레임 삭제"
                onClick={() => controller.removeKeyframe(layer.id, key, frame.id)}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
