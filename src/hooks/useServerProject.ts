import { useMemo, useRef, useState } from 'react';
import type { StudioController } from '../app/controller';
import { assetUrl, studioRequest, type StoredProject } from '../app/serverClient';
import type { ProjectState } from '../core/project/types';
import type { SaveState } from '../ui/shell/StudioActions';

function fingerprint(project: ProjectState) {
  const { id, updatedAt, ...content } = project;
  return JSON.stringify({ ...content, tracks: content.tracks.map(({ missing, ...clip }) => clip) });
}

export function useServerProject(controller: StudioController, project: ProjectState) {
  const [opened, setOpened] = useState<StoredProject>();
  const [baseline, setBaseline] = useState(() => fingerprint(project));
  const [status, setStatus] = useState<'idle' | 'Saving' | 'Save Failed'>('idle');
  const inFlight = useRef(false);
  const current = project.id === opened?.id ? opened : undefined;
  const snapshotFingerprint = useMemo(() => fingerprint(project), [project]);
  const dirty = snapshotFingerprint !== baseline;
  const saveState: SaveState = status === 'idle' ? current && !dirty ? 'Saved' : 'Unsaved' : status;

  function canReplace() {
    if (inFlight.current) return false;
    return fingerprint(controller.project) === baseline || confirm('저장하지 않은 변경사항이 있습니다. 다른 프로젝트로 전환할까요?');
  }

  function clearLink() {
    setOpened(undefined);
    setStatus('idle');
    setBaseline(fingerprint(controller.project));
  }

  async function save() {
    if (inFlight.current) throw new Error('프로젝트를 저장 중입니다.');
    inFlight.current = true;
    setStatus('Saving');
    const snapshot = controller.project;
    const document = JSON.parse(controller.saveProjectJson()) as ProjectState;
    try {
      const existing = opened?.id === snapshot.id ? opened : undefined;
      const saved = existing
        ? await studioRequest<StoredProject>(`projects/${existing.id}`, 'PUT', { revision: existing.revision, document })
        : await studioRequest<StoredProject>('projects', 'POST', { document });
      if (controller.project.id === snapshot.id) {
        if (!existing) controller.store.setProject({ ...controller.project, id: saved.id }, { autosave: false });
        setOpened(saved);
        setBaseline(fingerprint(snapshot));
      }
      setStatus('idle');
      return saved;
    } catch (error) {
      setStatus('Save Failed');
      throw error;
    } finally {
      inFlight.current = false;
    }
  }

  async function load(request: Promise<StoredProject>) {
    const initial = controller.project;
    const next = await request;
    // Fetch every required snapshot before replacing the current editor document.
    const files = [];
    const clips = new Map(next.document.tracks.map((clip) => [clip.id, clip]));
    for (const source of next.sources) {
      const clip = clips.get(source.clipId);
      if (!clip) continue;
      const response = await fetch(assetUrl(next.id, clip.id, 'audio', next.revision), { redirect: 'error' });
      if (!response.ok) throw new Error(`SONA 오디오를 읽을 수 없습니다. ${clip.title}`);
      const data = await response.blob();
      files.push({ id: clip.id, file: new File([data], clip.fileName, { type: data.type }),
        cover: source.cover ? assetUrl(next.id, clip.id, 'cover', next.revision) : null });
    }
    if (controller.project.id !== initial.id || fingerprint(controller.project) !== fingerprint(initial)) {
      throw new Error('불러오는 동안 편집 내용이 변경됐습니다. 현재 프로젝트를 저장한 뒤 다시 열어 주세요.');
    }
    if (!controller.openProjectText(JSON.stringify(next.document), true)) throw new Error('프로젝트를 열 수 없습니다.');
    controller.selectLayer(controller.project.layers.find((layer) => layer.type === 'visualizer')?.id ?? null);
    setOpened(next);
    setBaseline(fingerprint(controller.project));
    setStatus('idle');
    for (const asset of files) {
      try { await controller.attachServerClip(next.id, asset.id, asset.file, asset.cover); }
      catch (error) { controller.message('error', error instanceof Error ? error.message : String(error)); }
    }
  }

  function renderIssue(snapshot: ProjectState) {
    const sources = new Set(current?.sources.map((source) => source.clipId));
    if (!snapshot.tracks.length) return 'SONA Library에서 음원을 선택해 주세요.';
    if (snapshot.tracks.some((clip) => !sources.has(clip.id))) {
      return '서버 렌더는 SONA에 연결된 음원만 지원합니다. 로컬 음원은 독립 실행판에서 내보낼 수 있습니다.';
    }
    if (snapshot.layers.some((layer) => layer.type === 'background-video' && layer.data.videoUrl &&
      !/^\/?(?:PKPilot0021\/|sonalux\/|admin\/sonalux\/)?samples\/videos\/[a-zA-Z0-9_-]+\.(?:mp4|webm)$/i.test(layer.data.videoUrl))) {
      return '서버 렌더에서 사용할 배경 영상은 샘플 라이브러리에서 선택해 주세요.';
    }
    if (controller.timeline().total > 1800) return '서버 렌더는 최대 30분까지 지원합니다.';
    return null;
  }

  async function enqueue() {
    const issue = renderIssue(controller.project);
    if (issue) throw new Error(issue);
    const saved = await save();
    return studioRequest<{ id: string }>(`projects/${saved.id}/render`, 'POST', { revision: saved.revision });
  }

  return { current, saveState, dirty, canReplace, clearLink, save, load, enqueue, renderIssue: project.tracks.length ? renderIssue(project) : null };
}
