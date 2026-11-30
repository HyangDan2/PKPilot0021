import { useCallback, useEffect, useRef, useState } from 'react';
import type { StudioController } from '../app/controller';
import { formatTime, formatTimecode } from '../core/audio/timeline';
import { compOf } from '../core/scene/defaults';
import {
  angleTo,
  handleAt,
  handlePoints,
  layerAt,
  layerCorners,
  moveTransform,
  resizeTransform,
  rotateTransform,
  rotationHandleAt,
  rotationHandlePoint,
  type HandleId,
  type Point,
} from '../core/scene/geometry';
import { evaluateTransform } from '../core/scene/animation';
import { ASPECTS, ASPECT_IDS, FRAME_RATES, type Layer, type LayerTransform } from '../core/scene/types';
import type { StudioState } from '../core/project/store';
import { Icons } from './Icons';
import { useEngineTime } from '../hooks/useStudio';

interface Props {
  controller: StudioController;
  state: StudioState;
}

type DragMode = { kind: 'move' } | { kind: 'resize'; handle: HandleId } | { kind: 'rotate' } | { kind: 'none' };

interface DragState {
  mode: DragMode;
  layerId: string;
  origin: LayerTransform;
  start: Point;
  startAngle: number;
  current: LayerTransform;
}

const ROTATE_GRIP_PX = 34;

export function PreviewStage({ controller, state }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const selectionRef = useRef<string[]>(state.selection);
  selectionRef.current = state.selection;

  const [zoom, setZoom] = useState(1);
  const [safeArea, setSafeArea] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [box, setBox] = useState({ w: 800, h: 450 });
  const [cursor, setCursor] = useState('default');

  const comp = compOf(state.project.aspect);
  const time = useEngineTime(controller, 12);
  const total = controller.timeline().total;
  const active = controller.activeClipAt(time);

  useEffect(() => {
    const element = bodyRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      setBox({ w: element.clientWidth, h: element.clientHeight });
    });
    observer.observe(element);
    setBox({ w: element.clientWidth, h: element.clientHeight });
    return () => observer.disconnect();
  }, []);

  const fit = Math.min((box.w - 32) / comp.width, (box.h - 32) / comp.height);
  const scale = Math.max(0.05, fit * zoom);
  const displayW = Math.floor(comp.width * scale);
  const displayH = Math.floor(comp.height * scale);

  useEffect(() => {
    const onFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => document.removeEventListener('fullscreenchange', onFullscreen);
  }, []);

  // Scene + selection overlay loop (the canvas is the preview renderer).
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (canvas.width !== comp.width || canvas.height !== comp.height) {
        canvas.width = comp.width;
        canvas.height = comp.height;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const at = controller.currentTime();
      controller.renderAt(ctx, at);
      drawOverlay(overlayRef.current, controller, selectionRef.current, safeArea);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [controller, comp.width, comp.height, safeArea]);

  const toComp = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>): Point => {
      const canvas = overlayRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * comp.width,
        y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * comp.height,
      };
    },
    [comp.height, comp.width],
  );

  const selectedLayer: Layer | null =
    state.project.layers.find((layer) => layer.id === state.selection[0]) ?? null;
  const selectedTransform = selectedLayer ? evaluateTransform(selectedLayer, controller.currentTime()) : null;

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    const point = toComp(event);
    const tolerance = 11 / scale;

    if (selectedLayer && !selectedLayer.locked && selectedTransform) {
      if (rotationHandleAt({ transform: selectedTransform }, comp, point, tolerance + 3 / scale, ROTATE_GRIP_PX / scale)) {
        startDrag(
          event,
          { kind: 'rotate' },
          selectedLayer,
          point,
          angleTo(selectedTransform, comp, point),
          selectedTransform,
        );
        return;
      }
      const handle = handleAt({ transform: selectedTransform }, comp, point, tolerance);
      if (handle) {
        startDrag(event, { kind: 'resize', handle }, selectedLayer, point, 0, selectedTransform);
        return;
      }
    }
    const hit = layerAt(state.project.layers, comp, point);
    if (hit) {
      controller.selectLayer(hit.id);
      if (!hit.locked) {
        startDrag(event, { kind: 'move' }, hit, point, 0, evaluateTransform(hit, controller.currentTime()));
      }
    } else {
      controller.selectLayer(null);
    }
  };

  const startDrag = (
    event: React.PointerEvent<HTMLCanvasElement>,
    mode: DragMode,
    layer: Layer,
    point: Point,
    startAngle = 0,
    origin = layer.transform,
  ) => {
    dragRef.current = { mode, layerId: layer.id, origin, start: point, startAngle, current: origin };
    (event.target as HTMLCanvasElement).setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = toComp(event);
    const drag = dragRef.current;
    if (!drag) {
      if (selectedLayer && !selectedLayer.locked && selectedTransform) {
        if (rotationHandleAt({ transform: selectedTransform }, comp, point, 11 / scale + 3 / scale, ROTATE_GRIP_PX / scale)) {
          setCursor('grab');
        } else {
          const handle = handleAt({ transform: selectedTransform }, comp, point, 11 / scale);
          setCursor(handle ? cursorForHandle(handle) : 'default');
        }
      } else if (selectedLayer?.locked) {
        setCursor('not-allowed');
      } else {
        setCursor('default');
      }
      return;
    }
    const dx = point.x - drag.start.x;
    const dy = point.y - drag.start.y;
    let next: LayerTransform;
    if (drag.mode.kind === 'move') {
      next = moveTransform(drag.origin, dx, dy, comp);
    } else if (drag.mode.kind === 'resize') {
      next = resizeTransform(drag.origin, drag.mode.handle, dx, dy, comp, { keepAspect: event.shiftKey });
    } else if (drag.mode.kind === 'rotate') {
      let delta = angleTo(drag.origin, comp, point) - drag.startAngle;
      while (delta > 180) delta -= 360;
      while (delta < -180) delta += 360;
      next = rotateTransform(drag.origin, drag.origin.rotation + delta, event.shiftKey);
    } else {
      return;
    }
    drag.current = next;
    controller.setLayerTransform(drag.layerId, next, false);
  };

  const endDrag = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (drag.mode.kind !== 'none' && sameTransform(drag.origin, drag.current)) return;
    controller.commitLayerTransform(drag.layerId, drag.origin, drag.current);
  };

  const toggleFullscreen = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await wrapRef.current?.parentElement?.requestFullscreen?.();
  };

  useEffect(() => {
    (window as unknown as { __ljomaToggleFullscreen?: () => void }).__ljomaToggleFullscreen = () => void toggleFullscreen();
  });

  return (
    <section className="stage" aria-label="비디오 프리뷰">
      <div className="stage-toolbar">
        <div className="seg" role="group" aria-label="화면 비율">
          {ASPECT_IDS.map((id) => (
            <button
              key={id}
              className={state.project.aspect === id ? 'active' : ''}
              onClick={() => controller.setAspect(id)}
              title={`${ASPECTS[id].label} — 비율을 바꾸면 레이어가 새 화면에 맞게 재배치됩니다`}
              data-testid={`aspect-${id}`}
            >
              {id}
            </button>
          ))}
        </div>
        <div className="seg hide-mobile" role="group" aria-label="프레임 레이트">
          {FRAME_RATES.map((fps) => (
            <button
              key={fps}
              className={state.project.fps === fps ? 'active' : ''}
              onClick={() => controller.setFps(fps)}
              title={`${fps} FPS`}
            >
              {fps}
            </button>
          ))}
        </div>
        <span className="hide-mobile" style={{ fontSize: 10, color: 'var(--muted)', letterSpacing: '0.08em' }}>FPS</span>
        <div className="topbar-spacer" style={{ flex: 1 }} />
        <button className="btn icon" title="축소" onClick={() => setZoom((value) => Math.max(0.4, Number((value - 0.25).toFixed(2))))}>
          <Icons.zoomOut size={14} />
        </button>
        <span className="zoom-readout">{Math.round(zoom * 100)}%</span>
        <button className="btn icon" title="확대" onClick={() => setZoom((value) => Math.min(4, Number((value + 0.25).toFixed(2))))}>
          <Icons.zoomIn size={14} />
        </button>
        <button className="btn tiny" onClick={() => setZoom(1)} title="화면에 맞춤">
          Fit
        </button>
        <button
          className={`btn icon hide-mobile ${safeArea ? 'active' : ''}`}
          title="안전 영역 가이드"
          aria-pressed={safeArea}
          onClick={() => setSafeArea((value) => !value)}
        >
          <Icons.grid size={14} />
        </button>
        <button className={`btn icon ${fullscreen ? 'active' : ''}`} title="전체 화면 (F)" onClick={() => void toggleFullscreen()}>
          <Icons.fullscreen size={14} />
        </button>
      </div>

      <div className="stage-body" ref={bodyRef}>
        <div
          className="canvas-wrap"
          ref={wrapRef}
          style={{ width: displayW, height: displayH }}
          data-testid="preview-wrap"
        >
          <canvas ref={canvasRef} width={comp.width} height={comp.height} aria-label="장면 프리뷰" data-testid="preview-canvas" />
          <canvas
            ref={overlayRef}
            className="overlay"
            style={{ cursor }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
            data-testid="preview-overlay"
          />
          {state.project.tracks.length === 0 && (
            <div className="stage-empty">
              <div>
                <strong>음악이 빛이 되는 순간</strong>
                왼쪽 Media 패널에 음원을 놓으면
                <br />
                실제 피크·스펙트럼으로 장면이 살아납니다.
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="stage-info">
        <span>
          <b>
            {comp.width}×{comp.height}
          </b>{' '}
          · {state.project.fps}fps
        </span>
        <span>
          {formatTimecode(time)} <b>/ {formatTime(total)}</b>
        </span>
        <span className="now">{active ? `${active.index + 1}/${controller.timeline().clips.length} · ${active.title}` : '—'}</span>
        <span className="badge template">{state.project.templateId ?? 'custom'}</span>
        <span style={{ marginLeft: 'auto' }}>
          레이어 <b>{state.project.layers.length}</b> · 마커 <b>{controller.timeline().markers.length}</b> · 키프레임{' '}
          <b>{state.project.layers.reduce((sum, layer) => sum + Object.values(layer.animation ?? {}).reduce((n, frames) => n + (frames?.length ?? 0), 0), 0)}</b>
        </span>
      </div>
    </section>
  );
}

function sameTransform(a: LayerTransform, b: LayerTransform): boolean {
  return (
    Math.abs(a.x - b.x) < 1e-5 &&
    Math.abs(a.y - b.y) < 1e-5 &&
    Math.abs(a.w - b.w) < 1e-5 &&
    Math.abs(a.h - b.h) < 1e-5 &&
    Math.abs(a.rotation - b.rotation) < 1e-4 &&
    Math.abs(a.opacity - b.opacity) < 1e-5
  );
}

function cursorForHandle(handle: HandleId): string {
  switch (handle) {
    case 'n':
    case 's':
      return 'ns-resize';
    case 'e':
    case 'w':
      return 'ew-resize';
    case 'nw':
    case 'se':
      return 'nwse-resize';
    default:
      return 'nesw-resize';
  }
}

function drawOverlay(
  canvas: HTMLCanvasElement | null,
  controller: StudioController,
  selection: string[],
  safeArea: boolean,
): void {
  if (!canvas) return;
  const host = canvas.parentElement;
  if (!host) return;
  const rect = host.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.max(1, Math.round(rect.width * dpr));
  const height = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const comp = compOf(controller.project.aspect);
  const scale = (rect.width * dpr) / comp.width;
  ctx.scale(scale, scale);

  if (safeArea) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1 / scale;
    ctx.setLineDash([6 / scale, 5 / scale]);
    const drawBox = (inset: number) => {
      ctx.strokeRect(comp.width * inset, comp.height * inset, comp.width * (1 - inset * 2), comp.height * (1 - inset * 2));
    };
    drawBox(0.05);
    drawBox(0.1);
    ctx.restore();
  }

  const layer = controller.project.layers.find((item) => item.id === selection[0]);
  if (!layer || !layer.visible) return;
  const transform = evaluateTransform(layer, controller.currentTime());
  const corners = layerCorners({ transform }, comp);

  ctx.save();
  ctx.strokeStyle = layer.locked ? '#ffcf6b' : '#b9adff';
  ctx.lineWidth = 1.6 / scale;
  ctx.beginPath();
  corners.forEach((corner, index) => {
    if (index === 0) ctx.moveTo(corner.x, corner.y);
    else ctx.lineTo(corner.x, corner.y);
  });
  ctx.closePath();
  ctx.stroke();

  if (!layer.locked) {
    const handles = handlePoints(transform, comp);
    const size = 8 / scale;
    ctx.fillStyle = '#f4f2ff';
    ctx.strokeStyle = '#6a57ff';
    ctx.lineWidth = 1 / scale;
    for (const id of Object.keys(handles) as HandleId[]) {
      const point = handles[id];
      ctx.beginPath();
      ctx.rect(point.x - size / 2, point.y - size / 2, size, size);
      ctx.fill();
      ctx.stroke();
    }
    // Rotation grip: a stem from the top edge to a round handle.
    const top = handlePoints(transform, comp).n;
    const grip = rotationHandlePoint(transform, comp, ROTATE_GRIP_PX / scale);
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(grip.x, grip.y);
    ctx.strokeStyle = 'rgba(185,173,255,0.75)';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(grip.x, grip.y, 6 / scale, 0, Math.PI * 2);
    ctx.fillStyle = '#f4f2ff';
    ctx.fill();
    ctx.strokeStyle = '#6a57ff';
    ctx.stroke();
  }

  ctx.font = `${13 / scale}px system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(220,215,255,0.92)';
  const label = `${layer.name}${layer.locked ? ' 🔒' : ''} · ${Math.round(transform.w * comp.width)}×${Math.round(transform.h * comp.height)}`;
  ctx.fillText(label, corners[0].x, corners[0].y - 8 / scale);
  ctx.restore();
}

export type { HandleId };
