import { useEffect, useMemo, useRef } from 'react';
import type { StudioController } from '../app/controller';
import { formatTime, type TimelineClip } from '../core/audio/timeline';
import { LAYER_COLOR } from '../core/scene/defaults';
import type { Layer } from '../core/scene/types';
import type { StudioState } from '../core/project/store';
import { useAudioTick, useEngineTime, usePersistentNumber } from '../hooks/useStudio';

interface Props {
  controller: StudioController;
  state: StudioState;
}

const ROW_H = 32;

export function Timeline({ controller, state }: Props) {
  const [pps, setPps] = usePersistentNumber('ljoma.timeline.pps', 22);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const time = useEngineTime(controller, 24);
  const audioTick = useAudioTick(controller);
  const timeline = controller.timeline();
  const total = timeline.total;
  const span = Math.max(total, 20);
  const width = Math.max(320, Math.ceil(span * pps) + 60);

  const layers = useMemo(() => [...state.project.layers].sort((a, b) => b.z - a.z), [state.project.layers]);

  const tickStep = pps < 8 ? 60 : pps < 14 ? 30 : pps < 26 ? 10 : pps < 48 ? 5 : pps < 90 ? 2 : 1;
  const ticks: number[] = [];
  for (let at = 0; at <= span; at += tickStep) ticks.push(at);

  const seekFromEvent = (event: React.PointerEvent<HTMLDivElement>, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    const x = event.clientX - rect.left;
    controller.seek(Math.max(0, Math.min(total, x / pps)));
  };

  const onRulerPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const ruler = event.currentTarget;
    seekFromEvent(event, ruler);
    (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
    const move = (moveEvent: PointerEvent) => {
      const rect = ruler.getBoundingClientRect();
      controller.seek(Math.max(0, Math.min(total, (moveEvent.clientX - rect.left) / pps)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const fit = () => {
    const area = scrollRef.current;
    if (!area) return;
    const available = area.clientWidth - 108 - 24;
    if (total > 0 && available > 0) setPps(Math.max(2, Math.min(120, Number((available / total).toFixed(2)))));
  };

  useEffect(() => {
    if (!scrollRef.current) return;
    const playhead = scrollRef.current.querySelector('[data-playhead="true"]') as HTMLElement | null;
    if (!playhead) return;
    const area = scrollRef.current;
    const x = parseFloat(playhead.style.left || '0');
    const viewLeft = area.scrollLeft;
    const viewRight = viewLeft + area.clientWidth - 108;
    if (x < viewLeft || x > viewRight) area.scrollLeft = Math.max(0, x - (area.clientWidth - 108) * 0.4);
  }, [time, pps]);

  return (
    <div className="timeline-shell" aria-label="타임라인">
      <div className="timeline-head">
        <span className="panel-title">Timeline</span>
        <span className="pill">{formatTime(total)}</span>
        <span className="pill">{timeline.clips.length} clips</span>
        <div style={{ flex: 1 }} />
        <span style={{ fontSize: 9.5, letterSpacing: '0.1em', color: 'var(--muted)' }}>ZOOM</span>
        <input
          type="range"
          min={4}
          max={120}
          step={1}
          value={pps}
          onChange={(event) => setPps(Number(event.target.value))}
          style={{ width: 128 }}
          aria-label="타임라인 줌"
        />
        <span className="zoom-readout" style={{ minWidth: 52 }}>{Math.round(pps)}px/s</span>
        <button className="btn tiny" onClick={fit}>
          Fit
        </button>
      </div>

      <div className="timeline-scroll" ref={scrollRef}>
        <div className="tl-inner" style={{ width: 108 + width }}>
          <div className="tl-gutter">
            <div className="gutter-ruler">TIME</div>
            <div className="gutter-row" style={{ height: ROW_H }}>
              <span className="dot" style={{ background: '#8f7bff' }} />
              <span className="g-name">Audio</span>
            </div>
            {layers.map((layer) => (
              <div className="gutter-row" key={layer.id} style={{ height: ROW_H }} title={layer.name}>
                <span className="dot" style={{ background: LAYER_COLOR[layer.type] }} />
                <span className="g-name" style={{ opacity: layer.visible ? 1 : 0.45 }}>
                  {layer.name}
                </span>
              </div>
            ))}
          </div>

          <div className="track-area" style={{ width }}>
            <div className="ruler" onPointerDown={onRulerPointer} data-testid="timeline-ruler">
              {ticks.map((tick) => (
                <div
                  key={tick}
                  className={`ruler-tick ${tick % (tickStep * 5) === 0 ? 'major' : ''}`}
                  style={{ left: tick * pps }}
                >
                  {formatTime(tick)}
                </div>
              ))}
              {timeline.markers.map((marker, index) => (
                <div
                  className="marker-tick"
                  key={`${marker.trackId}-${marker.time}`}
                  style={{ left: marker.time * pps }}
                  title={`챕터 ${index + 1} · ${formatTime(marker.time)} · ${marker.label}`}
                >
                  {index + 1}
                </div>
              ))}
            </div>

            <div className="rows">
              {timeline.markers.map((marker) => (
                <div
                  className="marker-line"
                  key={`${marker.trackId}-${marker.time}`}
                  style={{ left: marker.time * pps, height: (1 + layers.length) * ROW_H }}
                />
              ))}

              <div className="t-row" style={{ height: ROW_H }}>
                {timeline.clips.map((clip) => (
                  <AudioBlock
                    key={clip.id}
                    clip={clip}
                    pps={pps}
                    selected={state.selectedTrack === clip.id}
                    peaks={controller.peaksFor(clip.id)}
                    missing={clip.missing}
                    audioTick={audioTick}
                    onSelect={() => {
                      controller.selectTrack(clip.id);
                      controller.seek(clip.start);
                    }}
                  />
                ))}
                {timeline.clips.length === 0 && <div className="t-empty">음원을 가져오면 곡 전환 마커와 파형이 여기에 그려집니다.</div>}
              </div>

              {total > 0 &&
                layers.map((layer) => (
                  <LayerBlock
                    key={layer.id}
                    layer={layer}
                    pps={pps}
                    total={total}
                    selected={state.selection.includes(layer.id)}
                    onSelect={() => controller.selectLayer(layer.id)}
                  />
                ))}

              <div className="playhead" style={{ left: time * pps }} data-playhead="true" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function AudioBlock({
  clip,
  pps,
  selected,
  peaks,
  missing,
  audioTick,
  onSelect,
}: {
  clip: TimelineClip;
  pps: number;
  selected: boolean;
  peaks: Float32Array | null;
  missing: boolean;
  audioTick: number;
  onSelect: () => void;
}) {
  const width = Math.max(8, clip.span * pps);
  return (
    <div
      className={`clip-block ${selected ? 'selected' : ''}`}
      style={{ left: clip.start * pps, width }}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
      title={`${clip.title} · ${formatTime(clip.span)}`}
      data-testid={`audio-block-${clip.index}`}
    >
      <ClipWave peaks={peaks} width={width} tick={audioTick} />
      {missing && <div className="clip-missing" />}
      <span className="clip-label">
        {String(clip.index + 1).padStart(2, '0')} {clip.title}
      </span>
    </div>
  );
}

function ClipWave({ peaks, width, tick }: { peaks: Float32Array | null; width: number; tick: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const height = 24;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.floor(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!peaks || peaks.length === 0) return;
    ctx.fillStyle = 'rgba(226,220,255,0.5)';
    const step = peaks.length / canvas.width;
    const mid = canvas.height / 2;
    for (let x = 0; x < canvas.width; x += 1) {
      let peak = 0;
      const from = Math.floor(x * step);
      const to = Math.max(from + 1, Math.floor((x + 1) * step));
      for (let i = from; i < to && i < peaks.length; i += 1) peak = Math.max(peak, peaks[i]);
      const bar = Math.max(0.6, peak * mid * 0.92);
      ctx.fillRect(x, mid - bar, 1, bar * 2);
    }
  }, [peaks, width, tick]);

  return <canvas ref={ref} />;
}

function LayerBlock({
  layer,
  pps,
  total,
  selected,
  onSelect,
}: {
  layer: Layer;
  pps: number;
  total: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const end = layer.end > layer.start ? Math.min(layer.end, Math.max(total, layer.end)) : total;
  const start = Math.min(layer.start, end);
  const width = Math.max(10, (end - start) * pps);
  const color = LAYER_COLOR[layer.type];
  return (
    <div className="t-row" style={{ height: ROW_H }}>
      <div
        className={`layer-block ${selected ? 'selected' : ''}`}
        style={{
          left: start * pps,
          width,
          borderColor: `${color}88`,
          background: `${color}22`,
          color: layer.visible ? '#e6e9ff' : '#6b7496',
        }}
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        title={`${layer.name} · ${formatTime(start)} – ${formatTime(end)}`}
      >
        {layer.name}
      </div>
    </div>
  );
}
