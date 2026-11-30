import { useCallback, useEffect, useRef, useState } from 'react';
import type { StudioController } from '../app/controller';
import { compOf } from '../core/scene/defaults';
import { angleTo, layerAt, layerCorners, moveTransform, rotateTransform, type HandleId, type Point } from '../core/scene/geometry';
import {
  contentCorners,
  contentHandleAt,
  contentHandlePoints,
  contentPadding,
  contentRotationHandleAt,
  contentRotationHandlePoint,
  layerContentBox,
  resizeTransformFromContent,
} from '../core/scene/bounds';
import { evaluateTransform } from '../core/scene/animation';
import { ASPECTS, ASPECT_IDS, FRAME_RATES, type Layer, type LayerTransform } from '../core/scene/types';
import type { StudioState } from '../core/project/store';
import { Icons } from './Icons';
import { SampleProjectButton } from './QuickStart';
import { useEngineTime } from '../hooks/useStudio';
import { previewRenderScale } from '../core/render/displayScale';

interface Props {
  controller: StudioController;
  state: StudioState;
  /**
   * WO-04 — the phone shell fits the preview to the width of its viewport so the
   * 16:9 frame uses (almost) the whole screen; the desktop keeps the roomy
   * letterbox it always had.
   */
  mode?: 'desktop' | 'mobile';
}

type DragMode = { kind: 'move' } | { kind: 'resize'; handle: HandleId } | { kind: 'rotate' } | { kind: 'none' };

interface DragState {
  mode: DragMode;
  layerId: string;
  origin: LayerTransform;
  /** The layer being dragged (its config decides how the graphic scales). */
  layer: Layer;
  start: Point;
  startAngle: number;
  current: LayerTransform;
  /** A drag only starts moving the layer once the pointer has really moved. */
  moved: boolean;
}

/** Rotation grip distance above the graphic, in screen px. */
const ROTATE_GRIP_PX = 34;
const TOUCH_GRIP_PX = 48;
/** How close a pointer must be to a handle, in screen px. */
const GRAB_PX = 12;
const TOUCH_GRAB_PX = 26;
/** Screen px a pointer must travel before a press becomes a move. */
const DRAG_SLOP_PX = 3;

const isTouchLike = (pointerType?: string) => pointerType === 'touch' || pointerType === 'pen';

export function PreviewStage({ controller, state, mode = 'desktop' }: Props) {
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
  const keyframeCount = state.project.layers.reduce(
    (sum, layer) => sum + Object.values(layer.animation ?? {}).reduce((n, frames) => n + (frames?.length ?? 0), 0),
    0,
  );
  const time = useEngineTime(controller, 12);
  const active = controller.activeClipAt(time);

  useEffect(() => {
    const element = bodyRef.current;
    const measure = () => {
      if (!element) return;
      setBox({ w: element.clientWidth, h: element.clientHeight });
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (element && observer) observer.observe(element);
    // Rotation and the iOS URL bar both change the usable height without
    // resizing the element in every browser, so listen to the window too.
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, []);

  const pad = mode === 'mobile' ? 2 : 16;
  const fit = Math.min((box.w - pad * 2) / comp.width, (box.h - pad * 2) / comp.height);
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
      // WO-01 — the backing store follows the display's device pixels (never
      // below composition resolution), so a HiDPI screen shows the frame at 1:1
      // instead of magnifying a smaller bitmap.
      const renderScale = previewRenderScale(displayW, window.devicePixelRatio || 1, comp.width, comp.height);
      const targetW = Math.round(comp.width * renderScale);
      const targetH = Math.round(comp.height * renderScale);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
      const at = controller.currentTime();
      controller.renderAt(ctx, at);
      drawOverlay(overlayRef.current, controller, selectionRef.current, safeArea);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [controller, comp.width, comp.height, safeArea, displayW, displayH]);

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

  /** Handle grab radius in composition px for this pointer. */
  const grabRadius = (pointerType?: string) => (isTouchLike(pointerType) ? TOUCH_GRAB_PX : GRAB_PX) / scale;
  const gripOffset = (pointerType?: string) => (isTouchLike(pointerType) ? TOUCH_GRIP_PX : ROTATE_GRIP_PX) / scale;

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    const point = toComp(event);
    const tolerance = grabRadius(event.pointerType);

    if (selectedLayer && !selectedLayer.locked && selectedTransform) {
      // WO-07 — the handles sit on the graphic, not on the layer box, so what
      // you grab is what you see. Touch gets a much wider grab radius.
      if (
        contentRotationHandleAt(
          selectedLayer,
          comp,
          point,
          tolerance + 4 / scale,
          selectedTransform,
          gripOffset(event.pointerType),
        )
      ) {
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
      const handle = contentHandleAt(selectedLayer, comp, point, tolerance, selectedTransform);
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
    dragRef.current = {
      mode,
      layerId: layer.id,
      origin,
      layer,
      start: point,
      startAngle,
      current: origin,
      moved: false,
    };
    const target = event.target as HTMLCanvasElement;
    target.setPointerCapture(event.pointerId);
    // A finger that lands on the canvas must move the layer, not the page.
    event.preventDefault();
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = toComp(event);
    const drag = dragRef.current;
    if (!drag) {
      if (selectedLayer && !selectedLayer.locked && selectedTransform) {
        if (
          contentRotationHandleAt(
            selectedLayer,
            comp,
            point,
            grabRadius(event.pointerType) + 4 / scale,
            selectedTransform,
            gripOffset(event.pointerType),
          )
        ) {
          setCursor('grab');
        } else {
          const handle = contentHandleAt(selectedLayer, comp, point, grabRadius(event.pointerType), selectedTransform);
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
    if (!drag.moved) {
      // Ignore the first pixel or two so a tap (or a shaky finger) selects and
      // does not nudge the layer.
      if (Math.hypot(dx, dy) < DRAG_SLOP_PX / scale) return;
      drag.moved = true;
    }
    let next: LayerTransform;
    if (drag.mode.kind === 'move') {
      next = moveTransform(drag.origin, dx, dy, comp);
    } else if (drag.mode.kind === 'resize') {
      // WO-07 — resize the graphic, keeping the opposite edge of the graphic in
      // place, so the edge under the pointer follows the pointer.
      next = resizeTransformFromContent(drag.layer, drag.origin, drag.mode.handle, dx, dy, comp, {
        keepAspect: event.shiftKey,
      });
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
    const stage = wrapRef.current?.closest('.stage') as HTMLElement | null;
    await (stage ?? wrapRef.current)?.requestFullscreen?.();
  };

  useEffect(() => {
    (window as unknown as { __ljomaToggleFullscreen?: () => void }).__ljomaToggleFullscreen = () => void toggleFullscreen();
  });

  return (
    <section
      className="stage"
      aria-label="비디오 프리뷰"
      data-mode={mode}
      style={{ ['--comp-aspect' as string]: `${comp.width} / ${comp.height}` }}
    >
      <div className={`stage-toolbar ${mode === 'mobile' ? 'mobile' : ''}`}>
        {mode === 'mobile' ? (
          <label className="aspect-select">
            <span className="sr-only">화면 비율</span>
            <select
              value={state.project.aspect}
              onChange={(event) => controller.setAspect(event.target.value as typeof state.project.aspect)}
              aria-label="화면 비율"
              data-testid="aspect-select"
            >
              {ASPECT_IDS.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </label>
        ) : (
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
        )}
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
        <button
          className="btn icon"
          title="축소"
          aria-label="축소"
          onClick={() => setZoom((value) => Math.max(0.4, Number((value - 0.25).toFixed(2))))}
          data-testid="zoom-out"
        >
          <Icons.zoomOut size={mode === 'mobile' ? 18 : 14} />
        </button>
        <span className="zoom-readout" data-testid="zoom-readout">{Math.round(zoom * 100)}%</span>
        <button
          className="btn icon"
          title="확대"
          aria-label="확대"
          onClick={() => setZoom((value) => Math.min(4, Number((value + 0.25).toFixed(2))))}
          data-testid="zoom-in"
        >
          <Icons.zoomIn size={mode === 'mobile' ? 18 : 14} />
        </button>
        <button className="btn tiny" onClick={() => setZoom(1)} title="화면에 맞춤" data-testid="zoom-fit">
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
        <button
          className={`btn icon ${fullscreen ? 'active' : ''}`}
          title="전체 화면 (F)"
          aria-label="전체 화면"
          onClick={() => void toggleFullscreen()}
          data-testid="preview-fullscreen"
        >
          <Icons.fullscreen size={mode === 'mobile' ? 18 : 14} />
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
            // WO-07 — the canvas is the drag surface on every device: touch
            // gestures must move a layer, never scroll or zoom the page.
            style={{ cursor, touchAction: 'none' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
            onContextMenu={(event) => event.preventDefault()}
            data-testid="preview-overlay"
          />
          {state.project.tracks.length === 0 && (
            <div className="stage-empty">
              <div>
                <strong>음악이 빛이 되는 순간</strong>
                {mode === 'mobile' ? 'Media에서 음원을 넣거나 샘플로 바로 시작하세요.' : '왼쪽 Media 패널에 음원을 놓거나 샘플 프로젝트로 시작하세요.'}
                <SampleProjectButton controller={controller} state={state} variant="cta" className="stage-cta" />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* One status line. Resolution/fps, the current clip and the scene counts
          each appear here once — the transport owns the timecode and the
          inspector owns the layer list, so nothing is repeated (WO-01). */}
      <div className="stage-info">
        <span>
          <b>
            {comp.width}×{comp.height}
          </b>
          <span className="dim"> · {state.project.fps}fps</span>
        </span>
        <span className="now">{active ? `${active.index + 1}/${controller.timeline().clips.length} · ${active.title}` : '음원 없음'}</span>
        <span className="badge template">{state.project.templateId ?? 'custom'}</span>
        <span className="stage-info-counts">
          레이어 <b>{state.project.layers.length}</b>
          <span className="dim"> · </span>마커 <b>{controller.timeline().markers.length}</b>
          <span className="dim"> · </span>키프레임 <b>{keyframeCount}</b>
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
  // WO-07 — the selection is the graphic, not the authoring box: the ring of a
  // circular visualizer, the band a row actually fills, the text plate. The box
  // itself is drawn faintly only when the graphic leaves a visible margin in it.
  const content = layerContentBox(layer, comp, transform);
  const corners = contentCorners(layer, comp, transform);
  const padded = contentPadding(layer, comp, transform) > 0.75;

  const strokePath = (points: Point[]) => {
    ctx.beginPath();
    points.forEach((corner, index) => {
      if (index === 0) ctx.moveTo(corner.x, corner.y);
      else ctx.lineTo(corner.x, corner.y);
    });
    ctx.closePath();
    ctx.stroke();
  };

  if (padded) {
    ctx.save();
    ctx.strokeStyle = 'rgba(170,162,226,0.26)';
    ctx.lineWidth = 1 / scale;
    ctx.setLineDash([5 / scale, 5 / scale]);
    strokePath(layerCorners({ transform }, comp));
    ctx.restore();
  }

  ctx.save();
  ctx.strokeStyle = layer.locked ? '#ffcf6b' : '#b9adff';
  ctx.lineWidth = 1.6 / scale;
  strokePath(corners);

  if (!layer.locked) {
    // Handles and the rotation grip sit on the graphic's own edges.
    const handles = contentHandlePoints(layer, comp, transform);
    const size = 9 / scale;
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
    // Rotation grip: a stem from the top edge of the graphic to a round handle.
    const top = handles.n;
    const grip = contentRotationHandlePoint(layer, comp, transform, ROTATE_GRIP_PX / scale);
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(grip.x, grip.y);
    ctx.strokeStyle = 'rgba(185,173,255,0.75)';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(grip.x, grip.y, 7 / scale, 0, Math.PI * 2);
    ctx.fillStyle = '#f4f2ff';
    ctx.fill();
    ctx.strokeStyle = '#6a57ff';
    ctx.stroke();
  }

  ctx.font = `${13 / scale}px system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(220,215,255,0.92)';
  const label = `${layer.name}${layer.locked ? ' 🔒' : ''} · ${Math.round(content.w)}×${Math.round(content.h)}`;
  ctx.fillText(label, corners[0].x, corners[0].y - 8 / scale);
  ctx.restore();
}

export type { HandleId };
