import { useEffect, useMemo, useRef, useState } from 'react';
import type { StudioController } from '../app/controller';
import { dropIndexAt, formatTime, snapTargets, snapTime, trimClip, type TimelineClip } from '../core/audio/timeline';
import { LAYER_COLOR } from '../core/scene/defaults';
import { keyframeTimes } from '../core/scene/animation';
import { TRANSFORM_KEYS, TRANSFORM_LABEL, type Layer, type TransformKey } from '../core/scene/types';
import type { StudioState } from '../core/project/store';
import { useAudioTick, useEngineTime, usePersistentNumber } from '../hooks/useStudio';
import { Icons } from './Icons';

interface Props {
  controller: StudioController;
  state: StudioState;
  /** Mobile/tablet: the dock can fold down to its header row. */
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  /** Touch layouts show explicit −/+ zoom buttons beside the zoom slider. */
  showZoomButtons?: boolean;
}

const ROW_H = 32;
const SNAP_KEY = 'ljoma.timeline.snap';

export function Timeline({ controller, state, collapsed, onToggleCollapse, showZoomButtons }: Props) {
  const [pps, setPps] = usePersistentNumber('ljoma.timeline.pps', 22);
  const [snap, setSnap] = useState(() => {
    try {
      return localStorage.getItem(SNAP_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const time = useEngineTime(controller, 24);
  const audioTick = useAudioTick(controller);
  const [ghost, setGhost] = useState<number | null>(null);
  const timeline = controller.timeline();
  const total = timeline.total;
  const span = Math.max(total, 20);
  const width = Math.max(320, Math.ceil(span * pps) + 60);

  const layers = useMemo(() => [...state.project.layers].sort((a, b) => b.z - a.z), [state.project.layers]);
  const selectedLayer = state.project.layers.find((layer) => layer.id === state.selection[0]) ?? null;
  const kfTimes = useMemo(() => (selectedLayer ? keyframeTimes(selectedLayer.animation) : []), [selectedLayer]);
  const rows = layers.length + 1 + (selectedLayer ? 1 : 0);

  const toggleSnap = () => {
    setSnap((value) => {
      try {
        localStorage.setItem(SNAP_KEY, value ? 'off' : 'on');
      } catch {
        /* private mode */
      }
      return !value;
    });
  };

  useEffect(() => {
    const onToggle = () => toggleSnap();
    window.addEventListener('ljoma:toggle-snap', onToggle);
    return () => window.removeEventListener('ljoma:toggle-snap', onToggle);
  });

  const snapThreshold = 8 / pps;
  const targets = useMemo(
    () => snapTargets(timeline, selectedLayer ? keyframeTimes(selectedLayer.animation) : []),
    [timeline, selectedLayer],
  );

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

  const timeAtPointer = (clientX: number): number => {
    const rect = areaRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    return Math.max(0, Math.min(Math.max(total, 0.2), (clientX - rect.left) / pps));
  };

  const beginClipDrag = (event: React.PointerEvent<HTMLDivElement>, clip: TimelineClip) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const startX = event.clientX;
    let moved = false;
    let index = clip.index;
    const move = (moveEvent: PointerEvent) => {
      if (!moved && Math.abs(moveEvent.clientX - startX) < 4) return;
      moved = true;
      const raw = timeAtPointer(moveEvent.clientX);
      const snapped = snap ? snapTime(raw, targets, snapThreshold).value : raw;
      index = dropIndexAt(timeline, clip.id, snapped);
      setGhost(snapped);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setGhost(null);
      if (moved) controller.moveTrack(clip.id, index);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const beginTrim = (event: React.PointerEvent<HTMLDivElement>, clip: TimelineClip, edge: 'start' | 'end') => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const startX = event.clientX;
    const before = { trimStart: clip.trimStart, trimEnd: clip.trimEnd };
    let after = before;
    const move = (moveEvent: PointerEvent) => {
      const rawDelta = (moveEvent.clientX - startX) / pps;
      const edgeTime = edge === 'start' ? clip.start + rawDelta : clip.end + rawDelta;
      const snapped = snap ? snapTime(edgeTime, targets, snapThreshold).value : edgeTime;
      const delta = edge === 'start' ? snapped - clip.start : snapped - clip.end;
      const next = trimClip(clip, edge, delta);
      after = next;
      controller.liveTrackTiming(clip.id, next);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (after.trimStart !== before.trimStart || after.trimEnd !== before.trimEnd) {
        controller.commitTrackTiming(clip.id, before, after);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const beginKeyframeDrag = (event: React.PointerEvent<HTMLDivElement>, layer: Layer, key: TransformKey, id: string, at: number) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const startX = event.clientX;
    const before = JSON.parse(JSON.stringify(layer.animation ?? {})) as Layer['animation'];
    let moved = false;
    const move = (moveEvent: PointerEvent) => {
      if (!moved && Math.abs(moveEvent.clientX - startX) < 3) return;
      moved = true;
      const raw = Math.max(0, (moveEvent.clientX - (areaRef.current?.getBoundingClientRect().left ?? 0)) / pps);
      const next = snap ? snapTime(raw, targets, snapThreshold).value : raw;
      controller.moveKeyframeLive(layer.id, key, id, next, false);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (moved) {
        const layerNow = controller.project.layers.find((item) => item.id === layer.id);
        controller.commitLayerAnimation(layer.id, before ?? {}, layerNow?.animation ?? {});
      } else {
        controller.seek(at);
        controller.selectLayer(layer.id);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className={`timeline-shell ${collapsed ? 'collapsed' : ''}`} aria-label="타임라인" data-testid="timeline-shell">
      <div className="timeline-head">
        {onToggleCollapse && (
          <button
            className="btn icon tiny timeline-collapse"
            onClick={onToggleCollapse}
            aria-expanded={!collapsed}
            aria-label={collapsed ? '타임라인 펼치기' : '타임라인 접기'}
            title={collapsed ? '타임라인 펼치기' : '타임라인 접기'}
            data-testid="timeline-collapse"
          >
            {collapsed ? <Icons.up size={15} /> : <Icons.down size={15} />}
          </button>
        )}
        <span className="panel-title">Timeline</span>
        <span className="pill">{formatTime(total)}</span>
        <span className="pill">{timeline.clips.length} clips</span>
        <button
          className={`btn tiny ${snap ? 'accent' : 'ghost'}`}
          onClick={toggleSnap}
          title="눈금·마커·클립 경계·키프레임에 스냅"
          aria-pressed={snap}
          data-testid="snap-toggle"
        >
          ⌖ Snap {snap ? 'ON' : 'OFF'}
        </button>
        <div style={{ flex: 1 }} />
        {/* display:contents on desktop keeps this cluster exactly where it was;
            the tablet/mobile shells turn it into its own full-width row. */}
        <div className="timeline-head-zoom">
          <span className="zoom-label" style={{ fontSize: 9.5, letterSpacing: '0.1em', color: 'var(--muted)' }}>ZOOM</span>
          {showZoomButtons && (
            <button
              className="btn icon tiny timeline-zoom"
              onClick={() => setPps(Math.max(4, Math.round(pps / 1.5)))}
              aria-label="타임라인 축소"
              data-testid="timeline-zoom-out"
            >
              <Icons.zoomOut size={15} />
            </button>
          )}
          <input
            type="range"
            min={4}
            max={120}
            step={1}
            value={pps}
            onChange={(event) => setPps(Number(event.target.value))}
            aria-label="타임라인 줌"
            data-testid="timeline-zoom"
          />
          {showZoomButtons && (
            <button
              className="btn icon tiny timeline-zoom"
              onClick={() => setPps(Math.min(120, Math.round(pps * 1.5)))}
              aria-label="타임라인 확대"
              data-testid="timeline-zoom-in"
            >
              <Icons.zoomIn size={15} />
            </button>
          )}
          <span className="zoom-readout" style={{ minWidth: 52 }}>{Math.round(pps)}px/s</span>
          <button className="btn tiny" onClick={fit} data-testid="timeline-fit">
            Fit
          </button>
        </div>
      </div>

      <div className="timeline-scroll" ref={scrollRef} data-testid="timeline-scroll">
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
            {selectedLayer && (
              <div className="gutter-row kf-gutter" style={{ height: ROW_H }} title="선택 레이어 키프레임">
                <span className="dot" style={{ background: '#ffcf6b' }} />
                <span className="g-name">Keyframes</span>
              </div>
            )}
          </div>

          <div className="track-area" style={{ width }} ref={areaRef}>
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

            <div className="rows" style={{ ['--tick-w' as string]: `${Math.max(8, tickStep * pps)}px` }}>
              {timeline.markers.map((marker) => (
                <div
                  className="marker-line"
                  key={`${marker.trackId}-${marker.time}`}
                  style={{ left: marker.time * pps, height: rows * ROW_H }}
                />
              ))}

              {ghost !== null && <div className="snap-ghost" style={{ left: ghost * pps, height: rows * ROW_H }} />}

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
                    onDragStart={(event) => beginClipDrag(event, clip)}
                    onTrimStart={(event) => beginTrim(event, clip, 'start')}
                    onTrimEnd={(event) => beginTrim(event, clip, 'end')}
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

              {selectedLayer && (
                <div className="t-row kf-row" style={{ height: ROW_H }} data-testid="keyframe-track">
                  {keyframeTimes(selectedLayer.animation).map((at) => {
                    const marks = TRANSFORM_KEYS.flatMap((key) =>
                      (selectedLayer.animation?.[key] ?? [])
                        .filter((frame) => Math.abs(frame.time - at) < 0.001)
                        .map((frame) => ({ key, frame })),
                    );
                    return (
                      <div
                        key={at}
                        className="kf-diamond"
                        style={{ left: at * pps }}
                        title={`${at.toFixed(2)}s · ${marks.map((mark) => TRANSFORM_LABEL[mark.key]).join(' ')}`}
                        data-testid={`kf-marker-${at.toFixed(2)}`}
                        onPointerDown={(event) => beginKeyframeDrag(event, selectedLayer, marks[0].key, marks[0].frame.id, at)}
                      >
                        ◆
                      </div>
                    );
                  })}
                  {kfTimes.length === 0 && <div className="t-empty kf-empty">선택 레이어에 키프레임이 없습니다 — Inspector의 Animation에서 ◆ 추가.</div>}
                </div>
              )}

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
  onDragStart,
  onTrimStart,
  onTrimEnd,
}: {
  clip: TimelineClip;
  pps: number;
  selected: boolean;
  peaks: Float32Array | null;
  missing: boolean;
  audioTick: number;
  onSelect: () => void;
  onDragStart: (event: React.PointerEvent<HTMLDivElement>) => void;
  onTrimStart: (event: React.PointerEvent<HTMLDivElement>) => void;
  onTrimEnd: (event: React.PointerEvent<HTMLDivElement>) => void;
}) {
  const width = Math.max(8, clip.span * pps);
  return (
    <div
      className={`clip-block ${selected ? 'selected' : ''}`}
      style={{ left: clip.start * pps, width }}
      onPointerDown={onDragStart}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
      title={`${clip.title} · ${formatTime(clip.span)} — 끌어서 순서 변경`}
      data-testid={`audio-block-${clip.index}`}
    >
      <div className="clip-trim start" onPointerDown={onTrimStart} title="트림 시작" data-testid={`trim-start-${clip.index}`} />
      <ClipWave peaks={peaks} width={width} tick={audioTick} />
      {missing && <div className="clip-missing" />}
      <span className="clip-label">
        {String(clip.index + 1).padStart(2, '0')} {clip.title}
      </span>
      <div className="clip-trim end" onPointerDown={onTrimEnd} title="트림 끝" data-testid={`trim-end-${clip.index}`} />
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
          color: layer.visible ? 'var(--text)' : 'var(--muted)',
        }}
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        title={`${layer.name} · ${formatTime(start)} – ${formatTime(end)}`}
      >
        {layer.name}
        {layer.locked ? ' 🔒' : ''}
      </div>
    </div>
  );
}
