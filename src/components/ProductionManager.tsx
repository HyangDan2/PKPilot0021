import { useEffect, useState } from 'react';
import { assetUrl, serverApi, studioRequest, type ProjectSummary, type RenderJob, type SonaCatalog, type StoredProject } from '../app/serverClient';
import type { StudioController } from '../app/controller';
import { StudioModal } from './StudioModal';

const tabs = [
  { id: 'projects', label: 'Projects' },
  { id: 'library', label: 'SONA Library' },
  { id: 'queue', label: 'Render Queue' },
  { id: 'exports', label: 'Exports' },
] as const;

export type ProductionTab = typeof tabs[number]['id'];
type Props = {
  controller: StudioController;
  tab: ProductionTab | null;
  onTab: (tab: ProductionTab | null) => void;
};

export function ProductionManager({ controller, tab, onTab }: Props) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [library, setLibrary] = useState<SonaCatalog>();
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [jobs, setJobs] = useState<RenderJob[]>([]);
  const [opened, setOpened] = useState<ProjectSummary>();
  const [selected, setSelected] = useState<string[]>([]);
  const [revisions, setRevisions] = useState<{ revision: number }[]>([]);
  const [restoreRevision, setRestoreRevision] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [handoff, setHandoff] = useState(() => {
    const query = new URLSearchParams(location.search);
    return { track: query.get('track'), album: query.get('album') };
  });
  const [search, setSearch] = useState('');

  async function perform(action: () => Promise<void>) {
    setWorking(true);
    setError('');
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setWorking(false); }
  }

  async function load(project: StoredProject) {
    if (!controller.openProjectText(JSON.stringify(project.document), true)) throw new Error('프로젝트를 열 수 없습니다.');
    setOpened(project);
    setRevisions([]);
    setRestoreRevision('');
    const clips = new Map(project.document.tracks.map((track) => [track.id, track]));
    for (const source of project.sources) {
      const track = clips.get(source.clipId);
      if (!track) continue;
      const response = await fetch(assetUrl(project.id, source.clipId, 'audio', project.revision), { redirect: 'error' });
      if (!response.ok) throw new Error(`SONA 오디오를 읽을 수 없습니다. ${track.title}`);
      const data = await response.blob();
      await controller.attachServerClip(project.id, source.clipId, new File([data], track.fileName, { type: data.type }),
        source.cover ? assetUrl(project.id, source.clipId, 'cover', project.revision) : null);
    }
    onTab(null);
  }

  const current = opened && controller.project.id === opened.id ? opened : null;
  async function save() {
    const document = JSON.parse(controller.saveProjectJson());
    const project = current
      ? await studioRequest<StoredProject>(`projects/${current.id}`, 'PUT', { revision: current.revision, document })
      : await studioRequest<StoredProject>('projects', 'POST', { document });
    if (!current) {
      controller.store.setProject({ ...controller.project, id: project.id }, { autosave: false });
    }
    setOpened(project);
    setRevisions([]);
    setRestoreRevision('');
    return project;
  }

  async function createFromSona(input: { trackIds: string[] } | { workspaceId: string }) {
    const project = await studioRequest<StoredProject>('projects', 'POST', { ...input, visibility });
    if (handoff.track || handoff.album) {
      history.replaceState(null, '', location.pathname);
      setHandoff({ track: null, album: null });
    }
    await load(project);
  }

  useEffect(() => {
    if (!tab) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        if (tab === 'projects') {
          const data = await studioRequest<ProjectSummary[]>('projects');
          if (!cancelled) setProjects(data);
        }
        if (tab === 'library') {
          const data = await studioRequest<SonaCatalog>(`catalog?visibility=${visibility}`);
          if (!cancelled) {
            setLibrary(data);
            if (handoff.track && visibility === 'public') setSelected([handoff.track]);
          }
        }
        if (tab === 'queue' || tab === 'exports') {
          const data = await studioRequest<RenderJob[]>('jobs');
          if (!cancelled) setJobs(data);
        }
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      }
    };
    setError('');
    void refresh();
    const interval = tab === 'queue' || tab === 'exports' ? setInterval(() => void refresh(), 1500) : null;
    return () => { cancelled = true; if (interval) clearInterval(interval); };
  }, [tab, handoff.track, visibility]);

  if (!tab) return null;
  const listed = tab === 'exports' ? jobs.filter((job) => job.state === 'COMPLETED') : jobs;

  return (
    <StudioModal title="Production Manager" tabs={[...tabs]} activeTab={tab}
      onTabChange={(value) => { if (!working) onTab(value as ProductionTab); }}
      onClose={() => { if (!working) onTab(null); }} testId="production-manager">
      <div className="production-manager" aria-busy={working}>
        {error && <p role="alert">{error}</p>}
        {working && <p role="status">서버 요청을 처리하고 있습니다.</p>}
        {tab === 'projects' && <>
          <div className="production-actions">
            <button className="btn primary" disabled={working} onClick={() => void perform(async () => {
              await save();
              setProjects(await studioRequest<ProjectSummary[]>('projects'));
            })}>현재 프로젝트 저장</button>
            {current && <button className="btn" disabled={working} onClick={() => void perform(async () => {
              setRevisions(await studioRequest(`projects/${current.id}/revisions`));
            })}>저장 이력</button>}
            {current && revisions.length > 0 && <>
              <select aria-label="복원할 리비전" value={restoreRevision} onChange={(event) => setRestoreRevision(event.target.value)}>
                <option value="">리비전 선택</option>
                {revisions.map(({ revision }) => <option key={revision} value={revision}>Revision {revision}</option>)}
              </select>
              <button className="btn" disabled={working || !restoreRevision} onClick={() => void perform(async () => {
                await load(await studioRequest(`projects/${current.id}/restore`, 'POST', {
                  revision: current.revision, restoreRevision: Number(restoreRevision),
                }));
              })}>복원</button>
            </>}
          </div>
          {projects.length === 0 && <p>저장된 프로젝트가 없습니다.</p>}
          {projects.map((project) => <div className="production-row" key={project.id}>
            <div><strong>{project.name}</strong><small>Revision {project.revision} · {new Date(project.updated).toLocaleString()}</small></div>
            <div className="production-actions">
              <button className="btn" disabled={working} onClick={() => void perform(async () => {
                await load(await studioRequest(`projects/${project.id}`));
              })}>열기</button>
              <button className="btn" disabled={working} onClick={() => void perform(async () => {
                await studioRequest(`projects/${project.id}/duplicate`, 'POST');
                setProjects(await studioRequest('projects'));
              })}>복제</button>
              <button className="btn" disabled={working} onClick={() => {
                if (confirm(`“${project.name}” 프로젝트를 삭제할까요?`)) void perform(async () => {
                  await studioRequest(`projects/${project.id}`, 'DELETE');
                  if (opened?.id === project.id) setOpened(undefined);
                  setProjects(await studioRequest('projects'));
                });
              }}>삭제</button>
            </div>
          </div>)}
        </>}
        {tab === 'library' && <>
          <div className="production-actions">
            <select aria-label="SONA 음원 접근 범위" value={visibility} onChange={(event) => {
              setLibrary(undefined);
              setSelected([]);
              setVisibility(event.target.value as typeof visibility);
            }}>
              <option value="public">공개 음원</option>
              <option value="private">비공개 음원 · SONA Admiral</option>
            </select>
            <input aria-label="SONA 곡 검색" placeholder="곡 · 아티스트 · 앨범 검색" value={search} onChange={(event) => setSearch(event.target.value)} />
            <button className="btn primary" disabled={working || !selected.length}
              onClick={() => void perform(() => createFromSona({ trackIds: selected }))}>선택한 {selected.length}곡으로 만들기</button>
          </div>
          {library?.workspaces.map((workspace) => {
            const tracks = workspace.tracks.filter((track) => `${track.title} ${track.artist} ${track.album}`.toLowerCase()
              .includes(search.trim().toLowerCase()));
            if (!tracks.length) return null;
            return <section key={workspace.id} className="production-library">
              <div className="production-row">
                <strong>{tracks[0].album || workspace.path}</strong>
                <button className={`btn ${handoff.album === workspace.id ? 'primary' : ''}`} disabled={working}
                  onClick={() => void perform(() => createFromSona({ workspaceId: workspace.id }))}>앨범으로 만들기</button>
              </div>
              {tracks.map((track) => <label className="production-track" key={track.id}>
                <input type="checkbox" checked={selected.includes(track.id)} disabled={working || (selected.length >= 12 && !selected.includes(track.id))}
                  onChange={(event) => setSelected((ids) => event.target.checked ? [...ids, track.id] : ids.filter((id) => id !== track.id))} />
                {track.title} <small>{track.artist}</small>
              </label>)}
            </section>;
          })}
        </>}
        {tab === 'queue' && <div className="production-actions">
          <button className="btn primary" disabled={working || !controller.project.tracks.length} onClick={() => void perform(async () => {
            const project = await save();
            await studioRequest(`projects/${project.id}/render`, 'POST', { revision: project.revision });
            setJobs(await studioRequest('jobs'));
          })}>현재 프로젝트 렌더링 · 1080p30</button>
        </div>}
        {(tab === 'queue' || tab === 'exports') && <>
          {!listed.length && <p>{tab === 'queue' ? '렌더 작업이 없습니다.' : '완료된 영상이 없습니다.'}</p>}
          {listed.map((job) => {
            const progress = job.progress?.framesTotal ? job.progress.framesDone / job.progress.framesTotal : 0;
            const remaining = job.progress?.remainingMs;
            return <div className="production-row" key={job.id}>
              {job.coverClip && <img className="production-art" alt="" src={assetUrl(job.project_id, job.coverClip, 'cover', job.revision)} />}
              <div className="production-job">
                <strong>{job.name}</strong>
                <small>{job.state} · {job.state === 'COMPLETED' ? 100 : Math.round(progress * 100)}% · 1920 × 1080 / 30 fps · H.264 / AAC</small>
                {remaining != null && ['RENDERING', 'ENCODING'].includes(job.state) && <small>약 {Math.ceil(remaining / 1000)}초 남음</small>}
                {job.error && <small>{job.error}</small>}
              </div>
              {job.state === 'COMPLETED' && <a className="btn" href={`${serverApi}jobs/${job.id}/download`}>MP4 다운로드</a>}
              {['FAILED', 'CANCELLED'].includes(job.state) && <button className="btn" disabled={working}
                onClick={() => void perform(async () => { await studioRequest(`jobs/${job.id}/retry`, 'POST'); })}>재시도</button>}
              {['QUEUED', 'PREPARING', 'RENDERING', 'ENCODING'].includes(job.state) && <button className="btn" disabled={working || Boolean(job.cancel)}
                onClick={() => void perform(async () => { await studioRequest(`jobs/${job.id}/cancel`, 'POST'); })}>{job.cancel ? '취소 요청됨' : '취소'}</button>}
            </div>;
          })}
        </>}
      </div>
    </StudioModal>
  );
}
