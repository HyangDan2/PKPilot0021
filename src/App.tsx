import { useCallback, useEffect, useRef, useState } from 'react';
import { StudioController } from './app/controller';
import { ProductionWorkspace } from './components/ProductionWorkspace';
import { ApplicationHeader, type Workspace } from './ui/shell/ApplicationHeader';
import { StudioActions } from './ui/shell/StudioActions';
import { EditorTools } from './ui/shell/EditorTools';
import { useServerProject } from './hooks/useServerProject';
import { serverStudio } from './app/serverClient';
import { LeftPanel } from './components/LeftPanel';
import { PreviewStage } from './components/PreviewStage';
import { Inspector } from './components/Inspector';
import { Timeline } from './components/Timeline';
import { Transport } from './components/Transport';
import { Toasts } from './components/Toasts';
import { ExportDialog } from './components/ExportDialog';
import { AboutDialog } from './components/AboutDialog';
import { TemplateGalleryModal } from './components/modals/TemplateGalleryModal';
import { SampleLibraryModal } from './components/modals/SampleLibraryModal';
import { EffectsModal } from './components/modals/EffectsModal';
import { ClipEditorModal } from './components/modals/ClipEditorModal';
import { MobileStudio } from './components/mobile/MobileStudio';
import { TabletStudio } from './components/mobile/TabletStudio';
import { useBusy, usePersistentNumber, useStudio } from './hooks/useStudio';
import { useLayoutMode } from './hooks/useLayoutMode';
import { buildTimeline } from './core/audio/timeline';
import { moveTransform } from './core/scene/geometry';
import { compOf } from './core/scene/defaults';

export function App() {
  const [controller] = useState(() => serverStudio ? new StudioController(null, false) : StudioController.boot());
  const state = useStudio(controller);
  const busy = useBusy(controller);
  const layout = useLayoutMode();
  const [leftW, setLeftW] = usePersistentNumber('ljoma.layout.left.v2', 240);
  const [rightW, setRightW] = usePersistentNumber('ljoma.layout.right.v2', 284);
  const [timelineH, setTimelineH] = usePersistentNumber('ljoma.layout.timeline.v2', 176);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [timelineOpen, setTimelineOpen] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [workspace, setWorkspace] = useState<Workspace>(() => {
    if (!serverStudio) return 'studio';
    const query = new URLSearchParams(location.search);
    if (query.has('track') || query.has('album')) return 'library';
    const page = location.hash.slice(1);
    return page === 'studio' || page === 'queue' || page === 'exports' || page === 'library' ? page : 'projects';
  });
  const session = useServerProject(controller, state.project);
  const goTo = (next: Workspace) => {
    setWorkspace(next);
    if (serverStudio && next !== 'library') history.replaceState(history.state, '', location.pathname + location.search + '#' + next);
  };
  const openLibrary = serverStudio ? () => goTo('library') : undefined;
  const openExport = () => {
    if (!serverStudio) { setExportOpen(true); return; }
    void session.enqueue().then(() => goTo('queue')).catch((error: Error) => controller.message('error', error.message));
  };
  const newProject = () => {
    if (serverStudio && !session.canReplace()) return;
    controller.newProject();
    session.clearLink();
    goTo('studio');
  };
  const [exportOpen, setExportOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [effectsOpen, setEffectsOpen] = useState(false);
  const [editingClipId, setEditingClipId] = useState<string | null>(null);
  const openInput = useRef<HTMLInputElement | null>(null);
  const dragDepth = useRef(0);

  useEffect(() => {
    // Exposed for the headless QA harness (and for the console when debugging).
    (window as unknown as { __ljoma?: StudioController }).__ljoma = controller;
    // Auto-select the visualizer layer on initial boot so its V2.2 options are immediately visible.
    if (controller.getSnapshot().selection.length === 0) {
      const viz = controller.project.layers.find((layer) => layer.type === 'visualizer');
      if (viz) controller.selectLayer(viz.id);
    }
    // Keep the controller alive across React's development remount: its audio
    // context and decoder are page-lifetime resources, flushed on unload.
    return () => controller.flushAutosave();
  }, [controller]);

  useEffect(() => {
    const flush = (event: BeforeUnloadEvent) => {
      controller.flushAutosave();
      if (serverStudio && session.dirty) event.preventDefault();
    };
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, [controller, session.dirty]);

  const downloadProject = useCallback(() => {
    const json = controller.saveProjectJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${controller.project.name.replace(/[^\w가-힣\-. ]+/g, '_')}.sonalux.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    controller.message('info', '프로젝트 JSON을 저장했습니다. (오디오는 원본 파일을 그대로 사용합니다)');
    controller.flushAutosave();
  }, [controller]);

  const save = () => {
    if (!serverStudio) { downloadProject(); return; }
    void session.save().catch((error: Error) => controller.message('error', error.message));
  };

  const openJson = async (file: File) => {
    const text = await file.text();
    if (/"schemaVersion"\s*:/.test(text)) {
      if ((!serverStudio || session.canReplace()) && controller.openProjectText(text)) {
        session.clearLink();
        goTo('studio');
      }
    } else {
      await controller.importSnapshotJson(text);
      goTo('studio');
    }
  };

  // Global drag & drop: audio, .lrc, image, project JSON.
  useEffect(() => {
    const onDragEnter = (event: DragEvent) => {
      if (workspace !== 'studio' || !event.dataTransfer?.types?.includes('Files')) return;
      dragDepth.current += 1;
      setDragging(true);
    };
    const onDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types?.includes('Files')) event.preventDefault();
    };
    const onDragLeave = () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    };
    const onDrop = async (event: DragEvent) => {
      if (!event.dataTransfer?.files?.length) return;
      dragDepth.current = 0;
      setDragging(false);
      if (event.defaultPrevented) return;
      event.preventDefault();
      const files = Array.from(event.dataTransfer.files);
      const json = files.find((file) => /\.json$/i.test(file.name));
      if (json) {
        await openJson(json);
        return;
      }
      if (workspace !== 'studio') return;
      const images = files.filter((file) => file.type.startsWith('image/'));
      const videos = files.filter((file) => file.type.startsWith('video/'));
      const rest = files.filter((file) => !file.type.startsWith('image/') && !file.type.startsWith('video/'));
      if (videos.length) await controller.addBackgroundVideo(videos[0]);
      if (images.length) await controller.addBackgroundImage(images[0]);
      if (rest.length) {
        const missing = controller.project.tracks.some((track) => track.missing);
        const report = missing ? await controller.relinkFiles(rest) : { added: [] as string[] };
        if (!report.added.length) await controller.importFiles(rest);
      }
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [controller, openJson, workspace]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (workspace !== 'studio' || document.querySelector('[aria-modal=true]')) return;
      const target = event.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      const mod = event.ctrlKey || event.metaKey;

      // FIX-08 — the shortcuts only act on the scene. While a text field has
      // focus, Ctrl/⌘+Z must undo the typing, not the last layer edit.
      if (typing) return;
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) controller.redo();
        else controller.undo();
        return;
      }
      if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        controller.redo();
        return;
      }
      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        save();
        return;
      }
      if (event.code === 'Space' && !target?.closest('button,a')) {
        event.preventDefault();
        void controller.togglePlay();
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        const id = state.selection[0];
        if (id) {
          event.preventDefault();
          controller.deleteLayer(id);
        }
        return;
      }
      if (event.key === 'Home') {
        controller.seek(0);
        return;
      }
      if (event.key === 'End') {
        controller.seek(controller.timeline().total);
        return;
      }
      if (event.key === 'Escape') {
        controller.selectLayer(null);
        return;
      }
      if (event.key.toLowerCase() === 's') {
        window.dispatchEvent(new Event('ljoma:toggle-snap'));
        return;
      }
      if (event.key.toLowerCase() === 'f') {
        (window as unknown as { __ljomaToggleFullscreen?: () => void }).__ljomaToggleFullscreen?.();
        return;
      }
      if (event.key.toLowerCase() === 'l') {
        const id = state.selection[0];
        if (id) controller.toggleLayerLock(id);
        return;
      }
      if (event.key.toLowerCase() === 'k') {
        const id = state.selection[0];
        if (id) controller.addKeyframesForAll(id, controller.currentTime());
        return;
      }
      if (event.key === '[' || event.key === ']') {
        const id = state.selection[0];
        if (id) controller.moveLayerZ(id, event.key === ']' ? 1 : -1);
        return;
      }
      if (event.key.startsWith('Arrow')) {
        const layer = state.project.layers.find((item) => item.id === state.selection[0]);
        if (!layer) return;
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        const comp = compOf(state.project.aspect);
        controller.updateLayer(layer.id, { transform: moveTransform(layer.transform, dx, dy, comp) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [controller, save, state.project.layers, state.selection, workspace]);

  const timeline = buildTimeline(state.project.tracks);
  const layoutProps = {
    controller, state, busy, server: serverStudio, saveState: session.saveState, renderIssue: serverStudio ? session.renderIssue : null, onSave: save, onExport: openExport,
    onLibrary: openLibrary, onOpenSamples: () => setSamplesOpen(true), onOpenTemplates: () => setTemplatesOpen(true),
    onOpenEffects: () => setEffectsOpen(true), onEditClip: (id: string) => setEditingClipId(id),
  };

  const editingTrack = editingClipId ? state.project.tracks.find((t) => t.id === editingClipId) ?? null : null;
  const workspaceCols = `${leftOpen ? `${leftW}px 5px ` : ''}minmax(0, 1fr)${rightOpen ? ` 5px ${rightW}px` : ''}`;

  return (
    <div className="app-shell r2-shell" data-shell-layout={layout} style={{ ['--timeline-h' as string]: `${timelineOpen ? timelineH : 0}px` }}>
      <ApplicationHeader workspace={workspace} layout={layout} server={serverStudio} onNavigate={goTo}
        onImport={() => openInput.current?.click()} onDownloadProject={downloadProject} onNew={newProject}
        onAbout={() => setAboutOpen(true)} />
      <div className="studio-screen" hidden={workspace !== 'studio'}>
      {layout === 'desktop' ? (
        <div
          className="app"
          data-layout="desktop"
          style={{
            ['--left-w' as string]: `${leftW}px`,
            ['--right-w' as string]: `${rightW}px`,
            ['--timeline-h' as string]: `${timelineH}px`,
          }}
        >
          <StudioActions {...layoutProps}>
            <EditorTools mediaOpen={leftOpen} editingOpen={rightOpen} timelineOpen={timelineOpen}
              onToggleMedia={() => setLeftOpen((value) => !value)} onToggleEditing={() => setRightOpen((value) => !value)}
              onToggleTimeline={() => setTimelineOpen((value) => !value)} onTemplates={layoutProps.onOpenTemplates}
              onSamples={layoutProps.onOpenSamples} onEffects={layoutProps.onOpenEffects} />
          </StudioActions>

          <div className="workspace" style={{ gridTemplateColumns: workspaceCols }}>
            {leftOpen && (
              <>
                <LeftPanel
                  controller={controller}
                  state={state}
                  onOpenSamples={() => setSamplesOpen(true)}
                  onOpenTemplates={() => setTemplatesOpen(true)}
                  onEditClip={(trackId) => setEditingClipId(trackId)}
                  onLibrary={openLibrary}
                  includeLayers
                />
                <Splitter
                  value={leftW}
                  min={200}
                  max={420}
                  onChange={setLeftW}
                  onReset={() => setLeftW(240)}
                  label="왼쪽 패널 크기 조절"
                />
              </>
            )}
            <PreviewStage controller={controller} state={state} />
            {rightOpen && (
              <>
                <Splitter
                  value={rightW}
                  min={240}
                  max={440}
                  invert
                  onChange={setRightW}
                  onReset={() => setRightW(284)}
                  label="오른쪽 패널 크기 조절"
                />
                <Inspector controller={controller} state={state} onOpenEffects={() => setEffectsOpen(true)} />
              </>
            )}
          </div>

          <div className="bottom-dock">
            {timelineOpen && (
              <>
                <TimelineSplitter value={timelineH} onChange={setTimelineH} />
                <Timeline controller={controller} state={state} />
              </>
            )}
            <Transport controller={controller} state={state} />
          </div>
        </div>
      ) : layout === 'tablet' ? (
        <TabletStudio {...layoutProps} />
      ) : (
        <MobileStudio {...layoutProps} />
      )}
      </div>
      {serverStudio && <ProductionWorkspace workspace={workspace} onNavigate={goTo} onNew={newProject} session={session} />}

      <Toasts controller={controller} />

      {dragging && (
        <div className="drag-overlay">
          <div>음원 · LRC · 배경 이미지 · 프로젝트 JSON을 놓으세요</div>
        </div>
      )}

      <input
        ref={openInput}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void openJson(file);
          event.target.value = '';
        }}
        aria-label="JSON 프로젝트 가져오기"
      />

      <span className="sr-only" data-testid="timeline-summary">
        {timeline.clips.length} tracks, {Math.round(timeline.total)} seconds
      </span>

      {aboutOpen && <AboutDialog onClose={() => setAboutOpen(false)} />}

      {templatesOpen && <TemplateGalleryModal controller={controller} state={state} onClose={() => setTemplatesOpen(false)} />}

      {samplesOpen && <SampleLibraryModal controller={controller} state={state} onClose={() => setSamplesOpen(false)} />}

      {effectsOpen && <EffectsModal controller={controller} state={state} onClose={() => setEffectsOpen(false)} />}

      {editingTrack && <ClipEditorModal controller={controller} track={editingTrack} onClose={() => setEditingClipId(null)} />}

      {exportOpen && (
        <ExportDialog
          project={state.project}
          duration={timeline.total}
          mobile={layout !== 'desktop'}
          onSaveProject={downloadProject}
          onClose={() => setExportOpen(false)}
          onRendered={(job) => {
            if (job.state === 'completed') controller.message('info', `렌더 완료: ${job.outputPath ?? job.fileName}`);
            if (job.state === 'failed' && job.error) controller.message('error', `렌더 실패: ${job.error}`);
          }}
        />
      )}
    </div>
  );
}

function Splitter({
  value,
  min,
  max,
  invert,
  onChange,
  onReset,
  label,
}: {
  value: number;
  min: number;
  max: number;
  invert?: boolean;
  onChange: (value: number) => void;
  onReset: () => void;
  label: string;
}) {
  const [dragging, setDragging] = useState(false);
  return (
    <div
      className={`splitter ${dragging ? 'dragging' : ''}`}
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      onDoubleClick={onReset}
      onPointerDown={(event) => {
        event.preventDefault();
        setDragging(true);
        const start = event.clientX;
        const base = value;
        const move = (moveEvent: PointerEvent) => {
          const delta = (moveEvent.clientX - start) * (invert ? -1 : 1);
          onChange(Math.max(min, Math.min(max, base + delta)));
        };
        const up = () => {
          setDragging(false);
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }}
    >
      <span />
    </div>
  );
}

function TimelineSplitter({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <div
      className="h-splitter"
      role="separator"
      aria-label="타임라인 높이 조절"
      aria-orientation="horizontal"
      onPointerDown={(event) => {
        event.preventDefault();
        const start = event.clientY;
        const base = value;
        const move = (moveEvent: PointerEvent) => {
          onChange(Math.max(170, Math.min(window.innerHeight * 0.62, base - (moveEvent.clientY - start))));
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }}
    />
  );
}
