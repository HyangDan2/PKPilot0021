import { useEffect, useRef, useState } from 'react';
import { assetUrl, serverApi, studioRequest, type ProjectSummary, type RenderJob, type SonaCatalog, type StoredProject } from '../app/serverClient';
import { formatTime } from '../core/audio/timeline';
import type { useServerProject } from '../hooks/useServerProject';
import type { Workspace } from '../ui/shell/ApplicationHeader';
import { Icons } from './Icons';

const labels = { projects: 'Projects', library: 'SONA Library', queue: 'Render Queue', exports: 'Exports' };
const statuses: Record<string, string> = { QUEUED: '대기', PREPARING: '준비', RENDERING: '렌더링', ENCODING: '인코딩',
  COMPLETED: '완료', FAILED: '실패', CANCELLED: '취소됨' };
const dateLabel = (value: number) => new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }).format(value);

function Artwork({ url }: { url?: string | null }) {
  return <span className="work-art">{url ? <img src={url} alt="" loading="lazy" /> : <Icons.music size={20} />}</span>;
}

interface Props {
  workspace: Workspace;
  onNavigate: (workspace: Workspace) => void;
  onNew: () => void;
  session: ReturnType<typeof useServerProject>;
}

export function ProductionWorkspace({ workspace, onNavigate, onNew, session }: Props) {
  const [projects, setProjects] = useState<ProjectSummary[]>();
  const [covers, setCovers] = useState<Record<string, string | null>>({});
  const coverCache = useRef(new Map<string, string | null>());
  const [visible, setVisible] = useState(12);
  const [catalog, setCatalog] = useState<SonaCatalog>();
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [jobs, setJobs] = useState<RenderJob[]>();
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [revisions, setRevisions] = useState<{ revision: number }[]>();
  const [restore, setRestore] = useState('');
  const [playing, setPlaying] = useState<string>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [handoff, setHandoff] = useState(() => {
    const params = new URLSearchParams(location.search);
    return { track: params.get('track'), album: params.get('album') };
  });

  async function refreshProjects() { setProjects(await studioRequest<ProjectSummary[]>('projects')); }
  async function refreshJobs() { setJobs(await studioRequest<RenderJob[]>('jobs')); }
  async function perform(action: () => Promise<void>) {
    setWorking(true);
    setError('');
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setWorking(false); }
  }
  async function open(project: Promise<StoredProject>) {
    await session.load(project);
    setRevisions(undefined);
    setRestore('');
    onNavigate('studio');
  }
  async function importTracks(selection: { trackIds: string[] } | { workspaceId: string }) {
    if (!session.canReplace()) return;
    await open(studioRequest('projects', 'POST', { ...selection, visibility }));
    if (handoff.track || handoff.album) {
      history.replaceState(history.state, '', location.pathname + location.hash);
      setHandoff({ track: null, album: null });
    }
  }

  useEffect(() => {
    setError('');
    if (workspace === 'studio') return;
    let current = true;
    let loading = false;
    const report = (cause: unknown) => { if (current) setError(cause instanceof Error ? cause.message : String(cause)); };
    async function poll() {
      if (loading) return;
      loading = true;
      try {
        const data = await studioRequest<RenderJob[]>('jobs');
        if (current) setJobs(data);
      } catch (cause) { report(cause); }
      finally { loading = false; }
    }
    let timer: ReturnType<typeof setInterval> | undefined;
    if (workspace === 'projects') {
      studioRequest<ProjectSummary[]>('projects').then((data) => { if (current) setProjects(data); }).catch(report);
    } else if (workspace === 'library') {
      studioRequest<SonaCatalog>(`catalog?visibility=${visibility}`).then((data) => {
        if (!current) return;
        setCatalog(data);
        if (handoff.track && visibility === 'public' && data.workspaces.some((folder) => folder.tracks.some((track) => track.id === handoff.track))) {
          setSelected([handoff.track]);
        }
      }).catch(report);
    } else {
      void poll();
      timer = setInterval(() => void poll(), 2000);
    }
    return () => { current = false; if (timer) clearInterval(timer); };
  }, [workspace, visibility, handoff.track]);

  useEffect(() => {
    if (workspace !== 'projects' || !projects) return;
    let active = true;
    async function loadCovers() {
      for (const item of projects!.slice(0, visible)) {
        const key = `${item.id}:${item.revision}`;
        if (!active) break;
        if (coverCache.current.has(key)) continue;
        try {
          const project = await studioRequest<StoredProject>(`projects/${item.id}`);
          const source = project.sources.find((item) => item.cover);
          const url = source ? assetUrl(project.id, source.clipId, 'cover', project.revision) : null;
          if (active) {
            coverCache.current.set(key, url);
            setCovers((previous) => ({ ...previous, [key]: url }));
          }
        } catch {
          if (active) {
            coverCache.current.set(key, null);
            setCovers((previous) => ({ ...previous, [key]: null }));
          }
        }
      }
    }
    void loadCovers();
    return () => { active = false; };
  }, [workspace, projects, visible]);

  if (workspace === 'studio') return null;
  const query = search.trim().toLowerCase();
  const folders = catalog?.workspaces
    .map((folder) => ({ ...folder, matches: folder.tracks.filter((track) => `${track.title} ${track.artist} ${track.album}`.toLowerCase().includes(query)) }))
    .filter((folder) => folder.matches.length)
    .sort((left, right) => Number(right.id === handoff.album) - Number(left.id === handoff.album));
  const listed = workspace === 'exports' ? jobs?.filter((job) => job.state === 'COMPLETED') : jobs;

  return <main className="work-screen" data-testid={`workspace-${workspace}`} aria-busy={working}>
    <div className="work-inner">
      <header className="work-heading">
        <h1>{labels[workspace]}</h1>
        {workspace === 'projects' && <div className="work-actions">
          <button className="btn" onClick={() => onNavigate('library')}>SONA Library</button>
          <button className="btn primary" disabled={working} onClick={onNew}><Icons.plus size={16} /> 새 프로젝트</button>
        </div>}
        {workspace === 'library' && <button className="btn" onClick={() => onNavigate('projects')}>Projects</button>}
      </header>
      {error && <p className="work-error" role="alert">{error}</p>}
      {working && <p className="work-status" role="status">서버 요청 처리 중</p>}
      {workspace === 'projects' && <>
        {session.current && <div className="work-actions work-history">
          <button className="btn" disabled={working} onClick={() => void perform(async () =>
            setRevisions(await studioRequest(`projects/${session.current!.id}/revisions`)))}>저장 이력</button>
          {revisions && <>
            <select aria-label="복원할 리비전" value={restore} onChange={(event) => setRestore(event.target.value)}>
              <option value="">리비전 선택</option>
              {revisions.map(({ revision }) => <option key={revision} value={revision}>Revision {revision}</option>)}
            </select>
            <button className="btn" disabled={working || !restore} onClick={() => {
              if (session.canReplace()) void perform(() => open(studioRequest(`projects/${session.current!.id}/restore`, 'POST',
                { revision: session.current!.revision, restoreRevision: Number(restore) })));
            }}>복원</button>
          </>}
        </div>}
        {!projects && !error && <p className="work-empty" role="status">프로젝트 불러오는 중</p>}
        {projects?.length === 0 && <p className="work-empty">저장된 프로젝트가 없습니다.</p>}
        <div className="work-list">
          {projects?.slice(0, visible).map((item) => <article className="work-row" key={item.id}>
            <Artwork url={covers[`${item.id}:${item.revision}`]} />
            <div className="work-details"><h2>{item.name}</h2><small>{dateLabel(item.updated)} · Revision {item.revision}</small></div>
            <div className="work-actions">
              <button className="btn" disabled={working} onClick={() => {
                if (item.id === session.current?.id) onNavigate('studio');
                else if (session.canReplace()) void perform(() => open(studioRequest(`projects/${item.id}`)));
              }}>열기</button>
              <button className="btn ghost" disabled={working} onClick={() => void perform(async () => {
                await studioRequest(`projects/${item.id}/duplicate`, 'POST'); await refreshProjects();
              })}>복제</button>
              <button className="btn ghost" disabled={working} onClick={() => {
                if (confirm(`“${item.name}” 프로젝트를 삭제할까요?`)) void perform(async () => {
                  await studioRequest(`projects/${item.id}`, 'DELETE');
                  if (item.id === session.current?.id) session.clearLink();
                  await refreshProjects();
                });
              }}>삭제</button>
            </div>
          </article>)}
        </div>
        {projects && projects.length > visible && <button className="btn work-more" onClick={() => setVisible(visible + 12)}>프로젝트 더 보기</button>}
      </>}
      {workspace === 'library' && <>
        <div className="work-filters">
          <input aria-label="SONA 곡 검색" type="search" placeholder="곡, 아티스트, 앨범 검색" value={search} onChange={(event) => setSearch(event.target.value)} />
          <select aria-label="SONA 음원 접근 범위" value={visibility} onChange={(event) => {
            setCatalog(undefined); setSelected([]); setVisibility(event.target.value as typeof visibility);
          }}><option value="public">공개 음원</option><option value="private">비공개 음원 · SONA Admiral</option></select>
          <button className="btn primary" disabled={working || !selected.length}
            onClick={() => void perform(() => importTracks({ trackIds: selected }))}>선택한 {selected.length}곡으로 만들기</button>
        </div>
        {!catalog && !error && <p className="work-empty" role="status">SONA 카탈로그 불러오는 중</p>}
        {folders?.length === 0 && <p className="work-empty">표시할 음원이 없습니다.</p>}
        {folders?.map((folder) => <section className="work-album" key={folder.id}>
          <div className="album-heading">
            <h2>{folder.matches[0].album || folder.path}</h2>
            <button className={`btn ${handoff.album === folder.id ? 'primary' : ''}`} disabled={working}
              onClick={() => void perform(() => importTracks({ workspaceId: folder.id }))}>앨범으로 만들기</button>
          </div>
          {folder.matches.map((track) => <label className="work-track" key={track.id}>
            <input type="checkbox" checked={selected.includes(track.id)} disabled={working || selected.length >= 12 && !selected.includes(track.id)}
              onChange={(event) => setSelected((ids) => event.target.checked ? [...ids, track.id] : ids.filter((id) => id !== track.id))} />
            <Artwork url={track.cover?.startsWith('/sona/api/') ? track.cover : null} />
            <span className="work-details"><strong>{track.title}</strong><small>{track.artist}</small></span>
            <time>{formatTime(track.duration)}</time>
          </label>)}
        </section>)}
      </>}
      {(workspace === 'queue' || workspace === 'exports') && <>
        {!listed && !error && <p className="work-empty" role="status">작업 불러오는 중</p>}
        {listed?.length === 0 && <p className="work-empty">{workspace === 'queue' ? '대기열에 등록된 작업이 없습니다.' : '완료된 영상이 없습니다.'}</p>}
        <div className="work-list">{listed?.map((job) => {
          const percent = job.state === 'COMPLETED' ? 100 : job.progress?.framesTotal
            ? Math.min(100, Math.round(job.progress.framesDone / job.progress.framesTotal * 100)) : 0;
          const active = ['QUEUED', 'PREPARING', 'RENDERING', 'ENCODING'].includes(job.state);
          const remaining = job.progress?.remainingMs;
          const download = `${serverApi}jobs/${job.id}/download`;
          return <article className="work-row work-job" key={job.id} data-testid="render-row" data-job-state={job.state}>
            <Artwork url={job.coverClip ? assetUrl(job.project_id, job.coverClip, 'cover', job.revision) : null} />
            <div className="work-details">
              <h2>{job.name}</h2>
              <small>{statuses[job.state] ?? job.state} · 1920 × 1080 / 30 fps · H.264 / AAC</small>
              <small>{dateLabel(workspace === 'exports' ? job.updated : job.created)}{remaining != null && active ? ` · 약 ${formatTime(Math.ceil(remaining / 1000))} 남음` : ''}</small>
              {active && <div className="job-progress"><progress max={100} value={percent} aria-label={`${job.name} 진행률`} /><span>{percent}%</span></div>}
              {job.error && <small className="job-error">{job.error}</small>}
            </div>
            <div className="work-actions">
              {job.state === 'COMPLETED' && <>
                {workspace === 'exports' && <button className="btn" onClick={() => setPlaying(playing === job.id ? undefined : job.id)}>{playing === job.id ? '닫기' : '재생'}</button>}
                <a className="btn" href={download} download>MP4 다운로드</a>
              </>}
              {['FAILED', 'CANCELLED'].includes(job.state) && <button className="btn" disabled={working} onClick={() => void perform(async () => {
                await studioRequest(`jobs/${job.id}/retry`, 'POST'); await refreshJobs();
              })}>재시도</button>}
              {active && <button className="btn" disabled={working || Boolean(job.cancel)} onClick={() => void perform(async () => {
                await studioRequest(`jobs/${job.id}/cancel`, 'POST'); await refreshJobs();
              })}>{job.cancel ? '취소 요청됨' : '취소'}</button>}
            </div>
            {workspace === 'exports' && playing === job.id && <video className="work-video" controls autoPlay playsInline src={download} />}
          </article>;
        })}</div>
      </>}
    </div>
  </main>;
}
