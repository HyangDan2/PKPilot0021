import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectState } from '../core/project/types';
import {
  CompanionClient,
  COMPANION_STORAGE,
  defaultCompanionUrl,
  type CompanionCapabilities,
  type CompanionJob,
  type ExportSettings,
} from '../app/exportClient';
import { Icons } from './Icons';

interface Props {
  project: ProjectState;
  duration: number;
  onClose: () => void;
  /** Called when a render finishes, so the Studio can offer the file. */
  onRendered?: (job: CompanionJob) => void;
  /** Phone/tablet shell: MP4 needs a local Companion, so say so plainly. */
  mobile?: boolean;
  /** Saves the project JSON from inside the dialog (mobile alternative to MP4). */
  onSaveProject?: () => void;
}

interface PresetSpec {
  id: string;
  label: string;
  width: number;
  height: number;
  fps: number;
  note: string;
}

const FALLBACK_PRESETS: PresetSpec[] = [
  { id: 'youtube-standard', label: 'YouTube Standard', width: 1920, height: 1080, fps: 30, note: '1080p30 · 16:9' },
  { id: 'youtube-hq', label: 'YouTube High Quality', width: 2560, height: 1440, fps: 30, note: '1440p30 · 16:9' },
  { id: 'youtube-4k', label: 'YouTube 4K', width: 3840, height: 2160, fps: 30, note: '2160p30 · 16:9' },
  { id: 'youtube-shorts', label: 'YouTube Shorts', width: 1080, height: 1920, fps: 30, note: '1080×1920 · 9:16' },
  { id: 'social-square', label: 'Social Square', width: 1080, height: 1080, fps: 30, note: '1080×1080 · 1:1' },
  { id: 'custom', label: 'Custom', width: 1920, height: 1080, fps: 30, note: '직접 지정' },
];

const SETTINGS_KEY = 'ljoma.export.settings';

function loadStoredSettings(): Partial<ExportSettings> {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? (JSON.parse(raw) as Partial<ExportSettings>) : {};
  } catch {
    return {};
  }
}

function defaultSettings(project: ProjectState): ExportSettings {
  const stored = loadStoredSettings();
  const aspectDefault = project.aspect === '9:16' ? 'youtube-shorts' : project.aspect === '1:1' ? 'social-square' : 'youtube-standard';
  const preset = FALLBACK_PRESETS.find((entry) => entry.id === (stored.preset ?? aspectDefault)) ?? FALLBACK_PRESETS[0];
  return {
    outputDirectory: stored.outputDirectory ?? '',
    fileName: stored.fileName ?? slug(project.name),
    preset: preset.id,
    width: stored.width ?? preset.width,
    height: stored.height ?? preset.height,
    fps: stored.fps ?? preset.fps,
    quality: stored.quality ?? 'standard',
    encoder: stored.encoder ?? 'auto',
    aspectPolicy: stored.aspectPolicy ?? 'fit',
    youtubePackage: stored.youtubePackage ?? true,
    thumbnailTime: stored.thumbnailTime ?? null,
    description: stored.description ?? '',
    copyright: stored.copyright ?? '',
  };
}

function slug(name: string): string {
  const cleaned = name.replace(/[^\w가-힣\- ]+/g, '').trim().replace(/\s+/g, '-');
  return cleaned || 'ljoma-export';
}

function formatBytes(bytes: number): string {
  if (!bytes) return '—';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Export panel — the Studio's half of C-06.
 *
 * It cannot read the disk, so the folder paths are typed or picked from the
 * companion's own listing; the companion answers with what it can actually see
 * (missing files, allowed roots) before anything renders.
 */
export function ExportDialog({ project, duration, onClose, onRendered, mobile, onSaveProject }: Props) {
  const [client] = useState(() => new CompanionClient(defaultCompanionUrl()));
  const [url, setUrl] = useState(defaultCompanionUrl());
  const [capabilities, setCapabilities] = useState<CompanionCapabilities | null>(null);
  const [connection, setConnection] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [settings, setSettings] = useState<ExportSettings>(() => defaultSettings(project));
  const [mediaDirectory, setMediaDirectory] = useState(() => {
    try {
      return localStorage.getItem('ljoma.export.media') ?? '';
    } catch {
      return '';
    }
  });
  const [mediaCheck, setMediaCheck] = useState<{ matched: number; total: number; missing: string[] } | null>(null);
  const [estimate, setEstimate] = useState<number | null>(null);
  const [jobs, setJobs] = useState<CompanionJob[]>([]);
  const [activeJob, setActiveJob] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showBrowser, setShowBrowser] = useState<null | 'output'>(null);
  const [browse, setBrowse] = useState<{ path: string; entries: Array<{ name: string; path: string }>; roots: string[] }>({ path: '', entries: [], roots: [] });
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const onRenderedRef = useRef(onRendered);
  onRenderedRef.current = onRendered;

  const presets = capabilities?.presets?.length ? (capabilities.presets as PresetSpec[]) : FALLBACK_PRESETS;

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* private mode */
    }
  }, [settings]);
  useEffect(() => {
    try {
      localStorage.setItem('ljoma.export.media', mediaDirectory);
    } catch {
      /* private mode */
    }
  }, [mediaDirectory]);

  const connect = useCallback(
    async (target = url) => {
      setConnection('connecting');
      setConnectionError(null);
      const next = new CompanionClient(target.replace(/\/$/, ''));
      try {
        const stored = localStorage.getItem(COMPANION_STORAGE.token);
        if (stored) next.adoptToken(stored);
        // No stored pairing: pair first, so the console never shows the 401 of a
        // guessed token. With one stored, a rejected token falls back to pairing.
        let caps: CompanionCapabilities;
        if (stored) {
          try {
            caps = await next.capabilities();
          } catch {
            caps = await next.pair();
          }
        } else {
          caps = await next.pair();
        }
        const token = next.tokenValue;
        if (token) localStorage.setItem(COMPANION_STORAGE.token, token);
        client.adoptToken(token ?? '');
        client.setBase(target);
        localStorage.setItem(COMPANION_STORAGE.url, target.replace(/\/$/, ''));
        setCapabilities(caps);
        setConnection('connected');
        const list = await client.listJobs();
        setJobs(list.jobs);
      } catch (cause) {
        setConnection('error');
        setConnectionError(
          cause instanceof Error
            ? `${cause.message} — 이 주소에서 Rendering Companion이 실행 중인지 확인하세요 (npm run companion).`
            : '연결 실패',
        );
      }
    },
    [client, url],
  );

  useEffect(() => {
    void connect(defaultCompanionUrl());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live updates while a job runs. The callback identity is kept in a ref so a
  // parent re-render cannot tear the socket down mid-render; the poll below is
  // the safety net for a dropped websocket frame.
  useEffect(() => {
    if (connection !== 'connected') return;
    const stop = client.openEvents(
      (job) => {
        setJobs((current) => {
          const others = current.filter((entry) => entry.id !== job.id);
          return [job, ...others];
        });
        if (job.state === 'completed' || job.state === 'failed' || job.state === 'cancelled') onRenderedRef.current?.(job);
      },
      () => undefined,
    );
    return stop;
  }, [client, connection]);

  useEffect(() => {
    if (connection !== 'connected') return;
    const timer = setInterval(async () => {
      const unsettled = jobs.some((job) => !['completed', 'failed', 'cancelled'].includes(job.state));
      if (!unsettled) return;
      try {
        const list = await client.listJobs();
        setJobs(list.jobs);
      } catch {
        /* the socket will bring the next update */
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [client, connection, jobs]);

  useEffect(() => {
    if (connection !== 'connected' || !duration) return;
    let cancelled = false;
    client
      .estimate(duration, settings)
      .then((result) => {
        if (!cancelled) setEstimate(result.bytes);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client, connection, duration, settings.width, settings.height, settings.fps, settings.quality]);

  const applyPreset = (preset: PresetSpec) => {
    setSettings((current) => ({
      ...current,
      preset: preset.id,
      width: preset.width,
      height: preset.height,
      fps: preset.fps,
    }));
  };

  const checkMedia = useCallback(async () => {
    if (connection !== 'connected') return;
    setError(null);
    try {
      const result = await client.mediaCheck(project, mediaDirectory);
      setMediaCheck(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '음원 폴더를 확인할 수 없습니다');
    }
  }, [client, connection, mediaDirectory, project]);

  const browseDirectories = async (path?: string) => {
    if (connection !== 'connected') return;
    try {
      const listing = await client.directories(path);
      setBrowse({ path: listing.path, entries: listing.entries, roots: listing.roots });
      setShowBrowser('output');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '폴더를 열 수 없습니다');
    }
  };

  const start = async () => {
    if (connection !== 'connected') return;
    setBusy(true);
    setError(null);
    try {
      const result = await client.createJob(project, mediaDirectory, settings);
      setJobs((current) => [result.job, ...current.filter((entry) => entry.id !== result.job.id)]);
      setActiveJob(result.job.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '렌더를 시작할 수 없습니다');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (id: string) => {
    try {
      const result = await client.cancel(id);
      setJobs((current) => current.map((entry) => (entry.id === id ? result.job : entry)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '취소할 수 없습니다');
    }
  };

  const retry = async (id: string) => {
    try {
      const result = await client.retry(id);
      setJobs((current) => [result.job, ...current]);
      setActiveJob(result.job.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '재시도할 수 없습니다');
    }
  };

  const encoderOptions = useMemo(() => {
    if (!capabilities) return [{ id: 'auto', label: '자동 (검증된 최적 인코더)', disabled: false }];
    return [
      { id: 'auto', label: `자동 — ${capabilities.preferredEncoder ?? 'none'}`, disabled: false },
      ...capabilities.encoders.map((encoder) => ({
        id: encoder.id,
        label: `${encoder.label}${encoder.verified ? '' : encoder.compiled ? ' (테스트 실패)' : ' (미지원)'}`,
        disabled: !encoder.verified,
      })),
    ];
  }, [capabilities]);

  // The companion runs one job at a time; the button stays off while any job is
  // still moving, so a second click cannot queue a duplicate render.
  const running = jobs.some((job) => !['completed', 'failed', 'cancelled'].includes(job.state));
  const aspectMismatch = Math.abs(settings.width / settings.height - (project.aspect === '16:9' ? 16 / 9 : project.aspect === '9:16' ? 9 / 16 : 1)) > 0.005;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="영상 내보내기">
      <div className="export-dialog">
        <header className="export-head">
          <div>
            <h2>영상 내보내기</h2>
            <p>
              {project.name} · {formatClock(duration)} · {project.tracks.length}곡 · {project.aspect}
            </p>
          </div>
          <div className="export-head-actions">
            <span className={`conn ${connection}`} data-testid="companion-status">
              <i />
              {connection === 'connected' ? 'Companion 연결됨' : connection === 'connecting' ? '연결 중…' : connection === 'error' ? '연결 안 됨' : '대기'}
            </span>
            <button ref={closeRef} className="btn icon" onClick={onClose} aria-label="닫기" data-testid="export-close">
              <Icons.close size={15} />
            </button>
          </div>
        </header>

        <div className="export-body">
          <section className="export-pane">
            {mobile && connection !== 'connected' && (
              <div className="mobile-export-notice" role="note" data-testid="mobile-export-notice">
                <b>이 기기에서는 MP4를 바로 만들 수 없습니다</b>
                <p>
                  실제 MP4 렌더링은 이 컴퓨터에서 도는 <strong>Rendering Companion + FFmpeg</strong>가 담당합니다. 모바일 브라우저만으로는
                  MP4를 만들 수 없습니다. 지금 작업은 <strong>프로젝트 저장(JSON)</strong>으로 보관해 두고, Companion이 연결된
                  데스크톱에서 이어서 내보내세요.
                </p>
                <div className="field-row">
                  {onSaveProject && (
                    <button className="btn accent" onClick={onSaveProject} data-testid="mobile-export-save-project">
                      <Icons.save size={14} /> 프로젝트 저장 (JSON)
                    </button>
                  )}
                  <span className="muted">데스크톱에서 <code>npm run companion</code> 실행 → 이 화면에서 연결</span>
                </div>
              </div>
            )}

            <div className="export-section">
              <h3>렌더링 컴패니언</h3>
              <div className="field-row">
                <input className="text-input grow" value={url} onChange={(event) => setUrl(event.target.value)} data-testid="companion-url" aria-label="컴패니언 주소" />
                <button className="btn" onClick={() => void connect()} data-testid="companion-connect">
                  연결
                </button>
              </div>
              {connection === 'error' && <p className="hint danger">{connectionError}</p>}
              {connection === 'connected' && capabilities && (
                <div className="cap-line">
                  <span className="chip ok">FFmpeg {capabilities.tools.version.split(' ')[2] ?? ''}</span>
                  <span className="chip">{capabilities.platform}/{capabilities.arch}</span>
                  {capabilities.encoders
                    .filter((encoder) => encoder.verified)
                    .map((encoder) => (
                      <span className="chip ok" key={encoder.id}>
                        {encoder.label}
                      </span>
                    ))}
                  {capabilities.encoders
                    .filter((encoder) => !encoder.verified)
                    .map((encoder) => (
                      <span className="chip mute" key={encoder.id} title={encoder.error}>
                        {encoder.label} ✕
                      </span>
                    ))}
                </div>
              )}
              {connection !== 'connected' && (
                <p className="hint">
                  로컬에서 <code>npm run companion</code> 을 실행하면 이 브라우저가 자동으로 연결됩니다. 렌더링은 이 컴퓨터의 FFmpeg가 담당합니다.
                </p>
              )}
            </div>

            <div className="export-section">
              <h3>파일</h3>
              <label className="mini-field wide">
                음원 원본 폴더
                <span className="field-row">
                  <input
                    className="text-input grow"
                    placeholder="/Users/me/Music/playlist"
                    value={mediaDirectory}
                    onChange={(event) => {
                      setMediaDirectory(event.target.value);
                      setMediaCheck(null);
                    }}
                    data-testid="media-directory"
                  />
                  <button className="btn" onClick={() => void checkMedia()} disabled={connection !== 'connected'} data-testid="media-check">
                    확인
                  </button>
                </span>
              </label>
              {mediaCheck && (
                <p className={`hint ${mediaCheck.missing.length ? 'warn' : 'ok'}`}>
                  {mediaCheck.matched}/{mediaCheck.total} 파일 확인
                  {mediaCheck.missing.length ? ` · 누락: ${mediaCheck.missing.slice(0, 3).join(', ')}${mediaCheck.missing.length > 3 ? ' 외' : ''}` : ' · 모든 곡을 찾았습니다'}
                </p>
              )}
              <label className="mini-field wide">
                출력 폴더
                <span className="field-row">
                  <input
                    className="text-input grow"
                    placeholder="/Users/me/Movies/LJOMA"
                    value={settings.outputDirectory}
                    onChange={(event) => setSettings((current) => ({ ...current, outputDirectory: event.target.value }))}
                    data-testid="output-directory"
                  />
                  <button className="btn" onClick={() => void browseDirectories(settings.outputDirectory || undefined)} disabled={connection !== 'connected'}>
                    찾아보기
                  </button>
                </span>
              </label>
              <label className="mini-field wide">
                파일 이름
                <span className="field-row">
                  <input
                    className="text-input grow"
                    value={settings.fileName}
                    onChange={(event) => setSettings((current) => ({ ...current, fileName: event.target.value }))}
                    data-testid="file-name"
                  />
                  <span className="muted">.mp4</span>
                </span>
              </label>
            </div>

            <div className="export-section">
              <h3>프리셋</h3>
              <div className="preset-grid">
                {presets.map((preset) => (
                  <button
                    key={preset.id}
                    className={`preset ${settings.preset === preset.id ? 'active' : ''}`}
                    onClick={() => applyPreset(preset)}
                    data-testid={`preset-${preset.id}`}
                  >
                    <b>{preset.label}</b>
                    <span>{preset.note}</span>
                  </button>
                ))}
              </div>
              <div className="grid-2">
                <label className="mini-field">
                  해상도
                  <span className="field-row">
                    <input
                      type="number"
                      className="text-input"
                      value={settings.width}
                      onChange={(event) => setSettings((current) => ({ ...current, width: Number(event.target.value), preset: 'custom' }))}
                      style={{ width: 84 }}
                    />
                    <span className="muted">×</span>
                    <input
                      type="number"
                      className="text-input"
                      value={settings.height}
                      onChange={(event) => setSettings((current) => ({ ...current, height: Number(event.target.value), preset: 'custom' }))}
                      style={{ width: 84 }}
                    />
                  </span>
                </label>
                <label className="mini-field">
                  프레임레이트
                  <select className="select" value={settings.fps} onChange={(event) => setSettings((current) => ({ ...current, fps: Number(event.target.value) }))}>
                    <option value={24}>24 fps</option>
                    <option value={30}>30 fps</option>
                    <option value={60}>60 fps</option>
                  </select>
                </label>
                <label className="mini-field">
                  품질
                  <select
                    className="select"
                    value={settings.quality}
                    onChange={(event) => setSettings((current) => ({ ...current, quality: event.target.value as ExportSettings['quality'] }))}
                    data-testid="quality"
                  >
                    <option value="high">높음 (CRF 18 · 파일 큼)</option>
                    <option value="standard">표준 (CRF 21)</option>
                    <option value="small">작게 (CRF 25)</option>
                  </select>
                </label>
                <label className="mini-field">
                  인코더
                  <select
                    className="select"
                    value={settings.encoder}
                    onChange={(event) => setSettings((current) => ({ ...current, encoder: event.target.value }))}
                    data-testid="encoder"
                  >
                    {encoderOptions.map((option) => (
                      <option key={option.id} value={option.id} disabled={option.disabled}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="mini-field">
                  화면비 처리
                  <select
                    className="select"
                    value={settings.aspectPolicy}
                    onChange={(event) => setSettings((current) => ({ ...current, aspectPolicy: event.target.value as ExportSettings['aspectPolicy'] }))}
                  >
                    <option value="fit">Fit (여백)</option>
                    <option value="fill">Fill (꽉 채움)</option>
                    <option value="crop">Crop (잘라냄)</option>
                  </select>
                </label>
                <label className="mini-field">
                  오디오
                  <span className="static-value">AAC {settings.quality === 'high' ? '320' : settings.quality === 'small' ? '128' : '192'} kbps · 48 kHz</span>
                </label>
              </div>
              {aspectMismatch && <p className="hint warn">프로젝트({project.aspect})와 출력 비율이 다릅니다 — {settings.aspectPolicy.toUpperCase()} 정책이 적용됩니다.</p>}
            </div>

            <div className="export-section">
              <h3>YouTube 패키지</h3>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={settings.youtubePackage}
                  onChange={(event) => setSettings((current) => ({ ...current, youtubePackage: event.target.checked }))}
                  data-testid="package-toggle"
                />
                playlist.mp4 · thumbnail.jpg · description.txt · chapters.txt · project.json 생성
              </label>
              <label className="mini-field wide">
                썸네일 시점 (초)
                <input
                  type="number"
                  className="text-input"
                  min={0}
                  max={Math.max(0, duration)}
                  step={0.5}
                  value={settings.thumbnailTime ?? Math.min(5, Math.round(duration * 0.25))}
                  onChange={(event) => setSettings((current) => ({ ...current, thumbnailTime: Number(event.target.value) }))}
                  style={{ width: 96 }}
                />
              </label>
              <label className="mini-field wide">
                설명 (선택)
                <textarea
                  className="text-input textarea"
                  rows={2}
                  value={settings.description}
                  onChange={(event) => setSettings((current) => ({ ...current, description: event.target.value }))}
                  placeholder="영상 설명에 넣을 문장"
                />
              </label>
              <label className="mini-field wide">
                저작권/출처
                <input
                  className="text-input"
                  value={settings.copyright}
                  onChange={(event) => setSettings((current) => ({ ...current, copyright: event.target.value }))}
                  placeholder="비우면 기본 문구"
                />
              </label>
            </div>
          </section>

          <aside className="export-side">
            <div className="export-summary">
              <div>
                <span>예상 크기</span>
                <b data-testid="estimate">{estimate ? formatBytes(estimate) : '—'}</b>
              </div>
              <div>
                <span>출력</span>
                <b>
                  {settings.width}×{settings.height} · {settings.fps}fps
                </b>
              </div>
              <div>
                <span>프레임</span>
                <b>{Math.round(duration * settings.fps).toLocaleString()}</b>
              </div>
              <div>
                <span>인코더</span>
                <b>{settings.encoder === 'auto' ? capabilities?.preferredEncoder ?? 'auto' : settings.encoder}</b>
              </div>
            </div>

            <button
              className="btn primary big"
              onClick={() => void start()}
              disabled={connection !== 'connected' || busy || !settings.outputDirectory || !mediaDirectory || Boolean(running)}
              data-testid="start-render"
            >
              <Icons.export size={14} /> {running ? '렌더링 중…' : '렌더 시작'}
            </button>

            {error && <p className="hint danger" data-testid="export-error">{error}</p>}

            <div className="job-list">
              {jobs.length === 0 && <p className="hint">아직 렌더 기록이 없습니다.</p>}
              {jobs.map((job) => {
                const percent = job.progress.framesTotal ? (job.progress.framesDone / job.progress.framesTotal) * 100 : 0;
                const active = job.id === activeJob;
                return (
                  <article key={job.id} className={`job ${job.state} ${active ? 'active' : ''}`} onClick={() => setActiveJob(job.id)}>
                    <div className="job-head">
                      <b>{job.fileName}.mp4</b>
                      <span className={`state ${job.state}`} data-testid={`job-state-${job.id}`}>{job.state}</span>
                    </div>
                    <div className="progress">
                      <i style={{ width: `${Math.min(100, percent)}%` }} />
                    </div>
                    <div className="job-meta">
                      <span>
                        {job.progress.framesDone}/{job.progress.framesTotal} · {job.progress.fps} fps
                      </span>
                      <span>{formatBytes(job.progress.outputBytes)}</span>
                      <span>{job.progress.remainingMs ? `남은 ${formatClock(job.progress.remainingMs / 1000)}` : job.state === 'completed' ? `완료 ${formatClock(job.totalMs / 1000)}` : ''}</span>
                    </div>
                    {job.progress.message && <p className="job-message">{job.progress.message}</p>}
                    {job.error && <p className="hint danger">{job.error}</p>}
                    {job.warnings.slice(0, 2).map((warning) => (
                      <p className="hint warn" key={warning}>{warning}</p>
                    ))}
                    <div className="job-actions">
                      {!['completed', 'failed', 'cancelled'].includes(job.state) && (
                        <button className="btn small" onClick={(event) => { event.stopPropagation(); void cancel(job.id); }}>
                          취소
                        </button>
                      )}
                      {(job.state === 'failed' || job.state === 'cancelled') && (
                        <button className="btn small" onClick={(event) => { event.stopPropagation(); void retry(job.id); }}>
                          재시도
                        </button>
                      )}
                      {job.state === 'completed' && job.outputPath && (
                        <a className="btn small" href={client.fileUrl(job.id, `${job.fileName}.mp4`)} download>
                          MP4 내려받기
                        </a>
                      )}
                      {job.state === 'completed' && (
                        <>
                          <a className="btn small" href={client.fileUrl(job.id, 'thumbnail.jpg')} download>
                            썸네일
                          </a>
                          <a className="btn small" href={client.fileUrl(job.id, 'chapters.txt')} download>
                            챕터
                          </a>
                          <a className="btn small" href={client.fileUrl(job.id, 'description.txt')} download>
                            설명
                          </a>
                        </>
                      )}
                    </div>
                    {job.state === 'completed' && job.outputPath && <p className="job-path">{job.outputPath}</p>}
                  </article>
                );
              })}
            </div>
          </aside>
        </div>

        {showBrowser && (
          <div className="folder-browser" role="dialog" aria-label="폴더 선택">
            <header>
              <b>폴더 선택</b>
              <button className="btn icon" onClick={() => setShowBrowser(null)} aria-label="닫기">
                <Icons.close size={13} />
              </button>
            </header>
            <div className="folder-roots">
              {browse.roots.map((root) => (
                <button key={root} className="btn small" onClick={() => void browseDirectories(root)}>
                  {root.split('/').slice(-1)[0] || root}
                </button>
              ))}
            </div>
            <p className="job-path">{browse.path}</p>
            <div className="folder-list">
              {browse.entries.map((entry) => (
                <button key={entry.path} className="folder-entry" onDoubleClick={() => void browseDirectories(entry.path)} onClick={() => void browseDirectories(entry.path)}>
                  {entry.name}
                </button>
              ))}
              {browse.entries.length === 0 && <p className="hint">하위 폴더가 없습니다.</p>}
            </div>
            <footer>
              <button
                className="btn primary"
                onClick={() => {
                  setSettings((current) => ({ ...current, outputDirectory: browse.path }));
                  setShowBrowser(null);
                }}
              >
                이 폴더 선택
              </button>
            </footer>
          </div>
        )}
      </div>
    </div>
  );
}
