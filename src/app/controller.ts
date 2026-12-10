import { buildTimeline, clipAt, type Timeline, type TimelineClip } from '../core/audio/timeline';
import { clipSpan, clampClipNumbers, type TrackClip } from '../core/audio/types';
import { computePeaks, normalizationFactors } from '../core/audio/peaks';
import { PlaybackEngine, ENGINE_ERROR_TEXT, type EngineClip, type EngineStatus } from '../core/audio/playbackEngine';
import { PREVIEW_END_MODE, afterPlaybackEnd } from '../core/audio/playbackPolicy';
import { Autosaver, autosaveStorage, loadProject } from '../core/project/autosave';
import { ProjectStore, type StudioState } from '../core/project/store';
import { createProject, parseProject, serializeProject, type ProjectState } from '../core/project/types';
import { createLayer, compOf, createBackgroundVideoLayer, createVfxLayer } from '../core/scene/defaults';
import { SCENE_PRESETS } from '../core/scene/presets';
import { activeCompositionId, applyCompositionToProject, compositionPresetById } from '../core/scene/composition';
import {
  SAMPLE_PROJECT,
  fetchSampleAsFile,
  sampleAudioById,
  sampleBackgroundById,
  sampleUrl,
  type SampleAudio,
  type SampleBackground,
  type SampleVideo,
} from '../core/samples';
import type { AspectId, EffectGroupId, EffectsConfig, FrameRate, Layer, LayerAnimation, TransformKey, VisualizerConfig, VfxKind } from '../core/scene/types';
import { evaluateTransform, moveKeyframe, removeKeyframe, updateKeyframe, upsertKeyframe } from '../core/scene/animation';
import {
  applyCustomTemplate as buildFromCustomTemplate,
  applyTemplate as applySceneTemplate,
  customTemplateFromProject,
  templateById,
  type CustomTemplate,
} from '../core/scene/templates';
import { analysisFromFrame, type AudioAnalysis } from '../core/audio/analysis';
import { silentFrame, smoothFrame, buildFrame, type VisualizerFrame } from '../core/visualizer/frame';
import { monoMix } from '../core/visualizer/fft';
import { ensureImage, loadedImage } from '../core/render/images';
import type { LyricsView } from '../core/render/lyrics';
import { analysisAtTimeline, lyricsAt, visualizerWarmup } from '../core/render/sources';
import { tokensAt } from '../core/render/tokens';
import { renderFrame, sceneAt, type SceneSnapshot } from '../core/render/frame';
import { ensureVideo, syncVideo, videoFor, videoReady } from '../core/render/video';
import {
  matchSnapshotToFiles,
  parseLrc,
  parseSnapshot,
  PlaylistController,
  snapshotToTrack,
  SonaAudioSource,
  type LoadedMedia,
  type ParsedLrc,
} from '../upstream/sona';
import type { TrackMeta } from '../upstream/sona';
import {
  applyCoverLyrics,
  applyCoverPreset as applyCoverPresetToProject,
  applyCoverState,
  activeCoverPreset as activeCoverPresetOf,
  modeFromBackdrop,
  readCoverLyrics,
  readCoverState,
  type CoverLyricsState,
} from '../core/cover/apply';
import { resetText } from '../core/cover/presets';
import { LYRICS_PRESENTATIONS, type LyricsPresentationId } from '../core/cover/lyrics';
import {
  backdropModePatch,
  COVER_PRESETS_META,
  type CoverArtState,
  type CoverBackdropState,
  type CoverPresetId,
  type CoverState,
  type CoverTextRole,
  type CoverTextState,
} from '../core/cover/types';
import type { LyricsData } from '../core/scene/types';

export interface StudioMessage {
  id: number;
  tone: 'info' | 'warn' | 'error';
  text: string;
}

interface MediaEntry {
  file: File | null;
  buffer: AudioBuffer;
  mono: Float32Array | null;
  peaks: Float32Array;
  artworkUrl: string | null;
  lrc: ParsedLrc | null;
}

export interface ImportReport {
  added: string[];
  failed: Array<{ name: string; error: string }>;
  lyrics: number;
}

/**
 * Wires the project store, the decoded media pool, the SONA decoder and the
 * playback engine together. React never touches Web Audio or decoding directly;
 * it reads `getState()` and calls these methods.
 */
export class StudioController {
  readonly store: ProjectStore;
  readonly engine: PlaybackEngine;
  /**
   * SONA's queue drives "previous / next track" navigation. It is rebuilt from
   * the project order whenever the project changes, so the project stays the
   * single source of truth and the queue never diverges.
   */
  private queue = new PlaylistController({ shuffle: false, repeat: 'off' });
  private media = new Map<string, MediaEntry>();
  private source: SonaAudioSource | null = null;
  private autosaver: Autosaver;
  private normFactors: Record<string, number> = {};
  private messages: StudioMessage[] = [];
  private messageSeq = 0;
  private messageListeners = new Set<() => void>();
  private playbackListeners = new Set<() => void>();
  /** Guards a late rebuild: only the newest one may restart playback. */
  private rebuildSeq = 0;
  private busy = 0;
  private busyListeners = new Set<() => void>();
  private audioListeners = new Set<() => void>();
  private lastFrame: VisualizerFrame | null = null;
  private lastFrameKey = '';
  private destroyed = false;

  constructor(initial?: ProjectState | null, enableAutosave = true) {
    const project = initial ?? createProject();
    this.store = new ProjectStore(project);
    this.autosaver = new Autosaver(autosaveStorage());
    this.autosaver.onSave = (result) => {
      if (!result.ok) this.message('warn', '자동 저장 실패 — 저장 공간을 확인하세요.');
    };
    if (enableAutosave) this.store.onCommit = (next) => this.autosaver.schedule(next);
    this.engine = new PlaybackEngine();
    // FIX-05 — the preview transport returns to 00:00 and stops. The scene is
    // evaluated at 0 again, so the background and every open-ended layer stay
    // visible instead of showing an empty stage (the old "blackout").
    this.engine.onEnded = () => {
      const outcome = afterPlaybackEnd(PREVIEW_END_MODE, this.engine.duration);
      this.engine.seek(outcome.playhead);
      this.store.setPlaying(false);
      this.store.setPlayhead(outcome.playhead);
      this.audioChanged();
      this.playbackChanged();
    };
    this.engine.onState = (status) => {
      this.store.setPlaying(status.state === 'playing');
      this.playbackChanged();
    };
    if (project.tracks.length) {
      // A restored project knows its clips but not its audio files.
      this.store.setProject({ ...project, tracks: project.tracks.map((track) => ({ ...track, missing: true })) }, { autosave: false });
    }
    this.registerLayerMedia(project.layers);
  }

  // ── subscriptions ────────────────────────────────────────────────────────

  subscribe = (listener: () => void) => this.store.subscribe(listener);
  getSnapshot = () => this.store.getSnapshot();

  onMessages(listener: () => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  getMessages(): StudioMessage[] {
    return this.messages;
  }

  /** FIX-10 — the transport renders the engine's loading/error state. */
  onPlayback(listener: () => void): () => void {
    this.playbackListeners.add(listener);
    return () => this.playbackListeners.delete(listener);
  }

  getPlayback(): EngineStatus {
    return this.engine.status();
  }

  private playbackChanged(): void {
    this.playbackListeners.forEach((listener) => listener());
  }

  onBusy(listener: () => void): () => void {
    this.busyListeners.add(listener);
    return () => this.busyListeners.delete(listener);
  }

  isBusy(): boolean {
    return this.busy > 0;
  }

  /** Fired when decoded media or images change (waveforms, artwork). */
  onAudio(listener: () => void): () => void {
    this.audioListeners.add(listener);
    return () => this.audioListeners.delete(listener);
  }

  private audioChanged(): void {
    this.audioListeners.forEach((listener) => listener());
  }

  message(tone: StudioMessage['tone'], text: string): void {
    // FIX-04 — the same sentence, raised again, must not stack up: the toast
    // queue refreshes it in place. Say nothing when it is already the newest.
    const latest = this.messages[0];
    if (latest && latest.tone === tone && latest.text === text) return;
    this.messageSeq += 1;
    this.messages = [{ id: this.messageSeq, tone, text }, ...this.messages].slice(0, 4);
    this.messageListeners.forEach((listener) => listener());
  }

  private async whenImage(url: string): Promise<void> {
    for (let i = 0; i < 40; i += 1) {
      if (loadedImage(url)) {
        this.audioChanged();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (this.destroyed) return;
    }
  }

  // ── project ──────────────────────────────────────────────────────────────

  get project(): ProjectState {
    return this.store.project;
  }

  timeline(): Timeline {
    return buildTimeline(this.store.project.tracks);
  }

  get duration(): number {
    return this.timeline().total;
  }

  newProject(): void {
    this.engine.pause();
    this.media.clear();
    this.normFactors = {};
    this.store.reset(createProject());
    this.rebuildAudio();
    this.message('info', '새 프로젝트를 열었습니다.');
  }

  /**
   * Starts loading the pictures and clips a layer list refers to.
   *
   * Background layers store a URL, not the decoded media, so every path that
   * replaces the whole project (start-up restore, OPEN) has to warm the loader;
   * otherwise the layers are there but the stage is empty.
   */
  private registerLayerMedia(layers: Layer[]): void {
    for (const layer of layers) {
      if (layer.type === 'background-image') {
        const url = layer.data.imageUrl;
        if (url && !loadedImage(url)) {
          ensureImage(url);
          void this.whenImage(url);
        }
      } else if (layer.type === 'background-video') {
        const url = layer.data.videoUrl;
        if (url) ensureVideo(url);
      }
    }
  }

  openProjectText(raw: string, server = false): boolean {
    const report = parseProject(raw);
    if (!report.project) {
      this.message('error', `프로젝트를 열 수 없습니다: ${report.error ?? '알 수 없는 형식'}`);
      return false;
    }
    this.engine.pause();
    this.media.clear();
    this.normFactors = {};
    this.store.reset(report.project);
    // FIX-06 — the picture a project was saved with is loaded again, so a
    // reopened project shows its own background instead of the empty stage.
    this.registerLayerMedia(report.project.layers);
    this.rebuildAudio();
    const missing = report.project.tracks.length;
    if (missing > 0 && !server) {
      this.message('warn', `오디오 파일 ${missing}곡을 다시 연결해야 합니다. 파일을 놓아 주세요.`);
    }
    return true;
  }

  saveProjectJson(): string {
    return serializeProject(this.store.project);
  }

  setProjectName(name: string): void {
    const clean = name.trim() || 'Untitled Playlist';
    this.store.commit((project) => ({ ...project, name: clean }));
  }

  /**
   * A different frame re-composes the scene: the Centered layout is applied for
   * the new aspect so a square cover stays square instead of stretching. Undo
   * brings the previous arrangement back.
   */
  setAspect(aspect: AspectId): void {
    this.store.commit((project) =>
      project.aspect === aspect
        ? project
        : {
            ...project,
            aspect,
            layers: SCENE_PRESETS[0].apply(project.layers, compOf(aspect), aspect),
          },
    );
  }

  setFps(fps: FrameRate): void {
    this.store.commit((project) => (project.fps === fps ? project : { ...project, fps }));
  }

  setNormalize(on: boolean): void {
    this.store.commit((project) => (project.normalize === on ? project : { ...project, normalize: on }));
    this.rebuildAudio({ keepTime: true });
  }

  // ── media import ─────────────────────────────────────────────────────────

  private getSource(): SonaAudioSource | null {
    const ctx = this.engine.ensure();
    if (!ctx) return null;
    if (!this.source) this.source = new SonaAudioSource(ctx);
    return this.source;
  }

  private async decode(file: File): Promise<LoadedMedia | null> {
    const source = this.getSource();
    if (!source) {
      this.message('error', '이 브라우저에서는 오디오 디코딩을 사용할 수 없습니다.');
      return null;
    }
    this.busy += 1;
    this.busyListeners.forEach((listener) => listener());
    try {
      return await source.load(file);
    } catch (error) {
      this.message('error', `${file.name} 디코딩 실패: ${(error as Error)?.message ?? error}`);
      return null;
    } finally {
      this.busy -= 1;
      this.busyListeners.forEach((listener) => listener());
    }
  }

  /** Adds local audio files (and any .lrc files in the same drop) to the playlist. */
  async importFiles(files: File[]): Promise<ImportReport> {
    const report: ImportReport = { added: [], failed: [], lyrics: 0 };
    const lyrics = new Map<string, string>();
    for (const file of files) {
      if (/\.lrc$/i.test(file.name)) {
        try {
          lyrics.set(baseName(file.name).toLowerCase(), await file.text());
        } catch {
          this.message('warn', `${file.name} 가사를 읽지 못했습니다.`);
        }
      }
    }
    const audioFiles = files.filter((file) => !/\.lrc$/i.test(file.name));
    const existing = new Map(this.store.project.tracks.map((track) => [track.id, track]));
    const added: TrackClip[] = [];

    for (const file of audioFiles) {
      const loaded = await this.decode(file);
      if (!loaded) {
        report.failed.push({ name: file.name, error: 'decode' });
        continue;
      }
      // FIX-10 — two files can carry the same metadata id (a duplicated export,
      // the same sample added twice). The project keys tracks by id, so a
      // collision used to merge two rows into one; keep every import distinct.
      const clip = this.clipFromMedia(file, loaded, existing.get(loaded.meta.id));
      clip.id = this.uniqueClipId(clip.id);
      const lrcText = lyrics.get(baseName(file.name).toLowerCase()) ?? null;
      const entry: MediaEntry = {
        file,
        buffer: loaded.buffer,
        mono: null,
        peaks: computePeaks(loaded.buffer, 900, clip.trimStart, clip.trimEnd),
        artworkUrl: loaded.artworkUrl,
        lrc: lrcText ? parseLrc(lrcText) : null,
      };
      this.media.set(clip.id, entry);
      this.warmArtwork(clip.id);
      added.push(lrcText ? { ...clip, lyrics: lrcText } : clip);
      report.added.push(file.name);
      if (lrcText) report.lyrics += 1;
      if (loaded.fellBack) this.message('info', `${file.name}: 네이티브 디코더 실패 → ffmpeg.wasm으로 재생했습니다.`);
    }

    if (added.length) {
      this.store.commit((project) => {
        const byId = new Map(project.tracks.map((track) => [track.id, track]));
        for (const clip of added) byId.set(clip.id, clip);
        const tracks = project.tracks.map((track) => byId.get(track.id) ?? track);
        for (const clip of added) if (!project.tracks.some((track) => track.id === clip.id)) tracks.push(clip);
        return { ...project, tracks: withCrossfades(tracks) };
      });
      this.rebuildAudio({ keepTime: true });
      this.store.selectTrack(added[0].id);
    }
    if (!added.length && audioFiles.length) this.message('error', '가져온 음원이 없습니다. 지원 형식을 확인하세요.');
    return report;
  }

  private uniqueClipId(base: string): string {
    if (!this.media.has(base) && !this.store.project.tracks.some((track) => track.id === base)) return base;
    let index = 2;
    while (this.media.has(`${base}-${index}`) || this.store.project.tracks.some((track) => track.id === `${base}-${index}`)) {
      index += 1;
    }
    return `${base}-${index}`;
  }

  private clipFromMedia(file: File, loaded: LoadedMedia, previous?: TrackClip): TrackClip {
    const meta: TrackMeta = loaded.meta;
    const duration = meta.duration || loaded.buffer.duration;
    const clip: TrackClip = {
      id: meta.id,
      fileName: file.name,
      title: meta.title,
      artist: meta.artist,
      album: meta.album,
      trackNo: meta.trackNo,
      year: meta.year,
      codec: meta.codec,
      container: meta.container,
      duration,
      sampleRate: meta.sampleRate,
      channels: meta.channels,
      bitrate: meta.bitrate,
      trimStart: previous?.trimStart ?? 0,
      trimEnd: previous?.trimEnd ? Math.min(previous.trimEnd, duration) : duration,
      volume: previous?.volume ?? 1,
      fadeIn: previous?.fadeIn ?? 0.5,
      fadeOut: previous?.fadeOut ?? 1.5,
      crossfade: previous?.crossfade ?? 1.5,
      lyrics: previous?.lyrics ?? null,
      missing: false,
    };
    return clampClipNumbers(clip);
  }

  /** Re-attaches audio to a restored project by file name (WO-12 asset relink, minimal). */
  async relinkFiles(files: File[]): Promise<ImportReport> {
    const missing = new Map(
      this.store.project.tracks.filter((track) => track.missing).map((track) => [track.fileName.toLowerCase(), track]),
    );
    const audioFiles = files.filter((file) => !/\.lrc$/i.test(file.name));
    const matched = audioFiles.filter((file) => missing.has(file.name.toLowerCase()));
    if (!matched.length) {
      this.message('warn', '이름이 맞는 파일이 없습니다. 프로젝트에 저장된 파일명 그대로 놓아 주세요.');
      return { added: [], failed: [], lyrics: 0 };
    }
    const patches = new Map<string, { track: TrackClip; loaded: LoadedMedia }>();
    for (const file of matched) {
      const track = missing.get(file.name.toLowerCase());
      if (!track) continue;
      const loaded = await this.decode(file);
      if (!loaded) continue;
      patches.set(track.id, { track, loaded });
    }
    if (!patches.size) return { added: [], failed: [], lyrics: 0 };
    for (const [id, { track, loaded }] of patches) {
      this.media.set(id, {
        file: matched.find((file) => file.name.toLowerCase() === track.fileName.toLowerCase()) ?? null,
        buffer: loaded.buffer,
        mono: null,
        peaks: computePeaks(loaded.buffer, 900, track.trimStart, track.trimEnd),
        artworkUrl: loaded.artworkUrl,
        lrc: track.lyrics ? parseLrc(track.lyrics) : null,
      });
      // After the entry exists: warming first looked up a media entry that was
      // not there yet, so a reopened project drew "NO ARTWORK" in the Studio
      // while the export drew the cover.
      this.warmArtwork(id);
    }
    this.store.commit((project) => ({
      ...project,
      tracks: project.tracks.map((track) => {
        const hit = patches.get(track.id);
        if (!hit) return track;
        return { ...track, missing: false, duration: hit.loaded.meta.duration || track.duration };
      }),
    }));
    this.rebuildAudio({ keepTime: true });
    this.message('info', `오디오 ${patches.size}곡을 다시 연결했습니다.`);
    return { added: [...patches.values()].map((entry) => entry.track.fileName), failed: [], lyrics: 0 };
  }

  async attachServerClip(projectId: string, clipId: string, file: File, coverUrl: string | null) {
    const loaded = await this.decode(file);
    if (this.project.id !== projectId) return;
    const clip = this.project.tracks.find((track) => track.id === clipId);
    if (!loaded || !clip) throw new Error('SONA 오디오를 연결하지 못했습니다.');
    this.media.set(clip.id, {
      file,
      buffer: loaded.buffer,
      mono: null,
      peaks: computePeaks(loaded.buffer, 900, clip.trimStart, clip.trimEnd),
      artworkUrl: coverUrl ?? loaded.artworkUrl,
      lrc: clip.lyrics ? parseLrc(clip.lyrics) : null,
    });
    this.store.setProject({
      ...this.project,
      tracks: this.project.tracks.map((track) => track.id === clip.id ? { ...track, missing: false } : track),
    }, { autosave: false });
    this.warmArtwork(clip.id);
    this.rebuildAudio({ keepTime: true });
  }

  async importSnapshotJson(text: string): Promise<{ matched: number; unmatched: number } | null> {
    const snapshot = parseSnapshot(text);
    if (!snapshot) {
      this.message('error', 'SONA 라이브러리 스냅샷을 읽지 못했습니다.');
      return null;
    }
    const rows = snapshot.tracks.map(snapshotToTrack);
    const { matched, unmatched } = matchSnapshotToFiles(rows, this.store.project.tracks.map((track) => ({ name: track.fileName })));
    if (!matched.length) {
      this.message('warn', `스냅샷 ${rows.length}행 중 일치하는 파일이 없습니다. 먼저 음원을 가져오세요.`);
      return { matched: 0, unmatched: unmatched.length };
    }
    const byName = new Map(matched.map((hit) => [hit.fileName.toLowerCase(), hit.track]));
    this.store.commit((project) => ({
      ...project,
      tracks: project.tracks.map((track) => {
        const meta = byName.get(track.fileName.toLowerCase());
        if (!meta) return track;
        return {
          ...track,
          title: meta.title || track.title,
          artist: meta.artist || track.artist,
          album: meta.album || track.album,
          trackNo: meta.trackNo ?? track.trackNo,
          year: meta.year ?? track.year,
          lyrics: track.lyrics ?? meta.lyrics,
        };
      }),
    }));
    this.message('info', `SONA 스냅샷에서 ${matched.length}곡 메타데이터를 반영했습니다.`);
    return { matched: matched.length, unmatched: unmatched.length };
  }

  async addBackgroundImage(file: File): Promise<void> {
    const url = await readAsDataUrl(file);
    if (!url) {
      this.message('error', `${file.name} 이미지를 읽지 못했습니다.`);
      return;
    }
    await this.applyBackgroundUrl(url);
  }

  /**
   * WO-08 — applies a bundled picture without reading it into the project.
   *
   * The layer keeps the relative URL (`samples/backgrounds/….jpg`) instead of a
   * data URL, so the project JSON stays small, autosave keeps working and the
   * file is only downloaded when the picture is actually used.
   */
  async applySampleBackground(sample: SampleBackground, options: { quiet?: boolean } = {}): Promise<boolean> {
    const url = sampleUrl(sample.file);
    const ok = await this.applyBackgroundUrl(url);
    if (ok && !options.quiet) this.message('info', `${sample.name} 배경을 적용했습니다.`);
    return ok;
  }

  /** Shared body of the two background entry points (local file / sample). */
  private async applyBackgroundUrl(url: string): Promise<boolean> {
    ensureImage(url);
    await this.whenImage(url);
    this.store.commit((project) => {
      const layers = project.layers.map((layer) =>
        layer.type === 'background-image'
          ? {
              ...layer,
              visible: true,
              // FIX-06 — a freshly chosen picture fills the canvas as it is.
              // The dim/blur of whatever background was there before is not a
              // decision the user made about this picture, so it is not carried
              // over; both sliders start neutral and stay theirs to raise.
              data: {
                ...layer.data,
                kind: 'image' as const,
                imageUrl: url,
                fit: 'cover' as const,
                zoom: 1,
                offsetX: 0,
                offsetY: 0,
                dim: 0,
                blur: 0,
                brightness: 1,
              },
            }
          : layer,
      );
      return { ...project, layers };
    });
    return true;
  }

  /**
   * FIX-06 — applies one of the bundled motion backgrounds.
   *
   * The layer is the project's single background-video layer: fixed to the
   * canvas (locked, z 1), filling it with `cover` and centred, looping, muted.
   * The file keeps its relative `samples/videos/…` URL, so the project JSON
   * stays small and the clip is only downloaded when it is chosen (the picker
   * shows a poster still instead). Re-opening a project re-registers it.
   */
  async applySampleVideo(sample: SampleVideo, options: { quiet?: boolean } = {}): Promise<boolean> {
    const url = sampleUrl(sample.file);
    const video = ensureVideo(url);
    if (!video) {
      this.message('error', `${sample.name} 배경 영상을 열 수 없습니다.`);
      return false;
    }
    const existing = this.store.project.layers.find((layer) => layer.type === 'background-video');
    this.store.commit((project) => {
      if (existing) {
        return {
          ...project,
          layers: project.layers.map((layer) =>
            layer.id === existing.id && layer.type === 'background-video'
              ? {
                  ...layer,
                  visible: true,
                  locked: true,
                  name: `배경 영상 · ${sample.name}`,
                  data: {
                    ...layer.data,
                    videoUrl: url,
                    fileName: `${sample.name}.mp4`,
                    fit: 'cover' as const,
                    offsetX: 0,
                    offsetY: 0,
                    zoom: 1,
                    dim: 0,
                    blur: 0,
                    brightness: 1,
                    loop: true,
                    muted: true,
                    playbackRate: 1,
                    trimStart: 0,
                    trimEnd: 0,
                    syncOffset: 0,
                  },
                }
              : layer,
          ),
        };
      }
      const layer = createBackgroundVideoLayer(compOf(project.aspect));
      return {
        ...project,
        layers: [
          {
            ...layer,
            id: `layer-video-${Date.now().toString(36)}`,
            name: `배경 영상 · ${sample.name}`,
            visible: true,
            locked: true,
            data: {
              ...layer.data,
              videoUrl: url,
              fileName: `${sample.name}.mp4`,
              fit: 'cover',
              loop: true,
              muted: true,
            },
          },
          ...project.layers.filter((item) => item.type !== 'background-video'),
        ],
      };
    });
    if (!options.quiet) this.message('info', `${sample.name} 배경 영상을 적용했습니다. (고정 · 채우기 · 반복 · 음소거)`);
    return true;
  }

  /** WO-07 — downloads a bundled track and runs it through the normal import. */
  async importSampleAudio(sample: SampleAudio): Promise<boolean> {
    this.message('info', `${sample.name} 샘플을 불러오는 중…`);
    try {
      const file = await fetchSampleAsFile(sample);
      const report = await this.importFiles([file]);
      if (!report.added.length) {
        this.message('error', `${sample.name} 샘플을 재생할 수 없습니다.`);
        return false;
      }
      this.message('info', `${sample.name} 샘플을 플레이리스트에 추가했습니다.`);
      return true;
    } catch (error) {
      this.message('error', `${sample.name} 샘플을 내려받지 못했습니다: ${(error as Error)?.message ?? error}`);
      return false;
    }
  }

  /** True when the open project holds anything worth keeping. */
  hasWork(): boolean {
    const project = this.store.project;
    if (project.tracks.length) return true;
    if (project.templateId) return true;
    if (project.name.trim() && project.name.trim() !== 'Untitled Playlist') return true;
    return project.layers.some(
      (layer) =>
        layer.type === 'background-image' && Boolean(layer.data.imageUrl) ||
        (layer.type === 'background-video' && Boolean(layer.data.videoUrl)),
    );
  }

  /**
   * WO-09 — one click to a complete, playable scene: sample audio + sample
   * background + Visualizer V2 + playlist + timeline in 16:9, with lyrics and
   * album art off. The caller decides whether the current project may be
   * replaced (`hasWork()`).
   */
  async createSampleProject(): Promise<boolean> {
    const audio = sampleAudioById(SAMPLE_PROJECT.audioId);
    const background = sampleBackgroundById(SAMPLE_PROJECT.backgroundId);
    if (!audio || !background) return false;
    this.newProject();
    this.store.commit((project) => ({ ...project, name: SAMPLE_PROJECT.name, templateId: null }));
    await this.applySampleBackground(background, { quiet: true });
    this.store.commit((project) => ({
      ...project,
      layers: project.layers.map((layer) => {
        if (layer.type === 'lyrics' || layer.type === 'album-artwork') return { ...layer, visible: false };
        if (layer.type === 'visualizer') {
          return {
            ...layer,
            transform: { x: 0.5, y: 0.52, w: 1, h: 0.34, rotation: 0, opacity: 1 },
            blend: 'normal' as const,
            data: {
              ...layer.data,
              geometry: 'mirror' as const,
              renderStyle: 'rounded-bar' as const,
              motionStyle: 'bouncy' as const,
              palette: 'cosmic' as const,
              shader: 'ae-horizon' as const,
              colorMode: 'gradient' as const,
              gradientStops: ['#c4b5fd', '#a78bfa', '#818cf8'],
              intensity: 1.12,
              barCount: 116,
              glow: 0.72,
            },
          };
        }
        if (layer.type === 'text') {
          return { ...layer, data: { ...layer.data, content: '{{title}}' } };
        }
        const data = layer.type === 'background-image' ? { ...layer.data, dim: 0.15 } : null;
        return data ? ({ ...layer, data } as typeof layer) : layer;
      }),
    }));
    const ok = await this.importSampleAudio(audio);
    const visualizer = this.store.project.layers.find((layer) => layer.type === 'visualizer');
    this.selectLayer(visualizer?.id ?? null);
    if (ok) this.message('info', 'Try Sample Project — 샘플 프로젝트를 열었습니다. 재생을 눌러 스펙트럼을 확인하세요.');
    return ok;
  }

  // ── playlist edits ───────────────────────────────────────────────────────

  removeTrack(id: string): void {
    this.media.delete(id);
    this.store.commit((project) => ({ ...project, tracks: withCrossfades(project.tracks.filter((track) => track.id !== id)) }));
    this.rebuildAudio({ keepTime: true });
    if (this.store.getSnapshot().selectedTrack === id) this.store.selectTrack(null);
  }

  clearTracks(): void {
    this.media.clear();
    this.store.commit((project) => ({ ...project, tracks: [] }));
    this.rebuildAudio();
  }

  moveTrack(id: string, toIndex: number): void {
    this.store.commit((project) => {
      const index = project.tracks.findIndex((track) => track.id === id);
      if (index < 0) return project;
      const target = Math.max(0, Math.min(project.tracks.length - 1, toIndex));
      if (target === index) return project;
      const tracks = [...project.tracks];
      const [moved] = tracks.splice(index, 1);
      tracks.splice(target, 0, moved);
      return { ...project, tracks: withCrossfades(tracks) };
    });
    this.rebuildAudio({ keepTime: true });
  }

  updateTrack(id: string, patch: Partial<TrackClip>, options: { history?: boolean } = {}): void {
    let changed = false;
    this.store.commit(
      (project) => {
        const tracks = project.tracks.map((track) => {
          if (track.id !== id) return track;
          const merged = clampClipNumbers({ ...track, ...patch });
          merged.trimStart = Math.max(0, Math.min(merged.trimStart, merged.duration - 0.2));
          merged.trimEnd = Math.max(merged.trimStart + 0.2, Math.min(merged.trimEnd, merged.duration));
          changed = true;
          return merged;
        });
        return changed ? { ...project, tracks } : project;
      },
      { autosave: options.history !== false },
    );
    if (changed) {
      const entry = this.media.get(id);
      const track = this.store.project.tracks.find((item) => item.id === id);
      if (entry && track) entry.peaks = computePeaks(entry.buffer, 900, track.trimStart, track.trimEnd);
      this.rebuildAudio({ keepTime: true });
    }
  }

  private applyTiming(project: ProjectState, id: string, timing: { trimStart: number; trimEnd: number }): ProjectState {
    return {
      ...project,
      tracks: project.tracks.map((track) => (track.id === id ? clampClipNumbers({ ...track, ...timing }) : track)),
    };
  }

  /** Live trim while dragging: no history, no autosave, no audio rebuild. */
  liveTrackTiming(id: string, timing: { trimStart: number; trimEnd: number }): void {
    this.store.setProject(this.applyTiming(this.store.project, id, timing), { autosave: false });
  }

  /** Ends a trim with exactly one undo step and a fresh waveform. */
  commitTrackTiming(id: string, before: { trimStart: number; trimEnd: number }, after: { trimStart: number; trimEnd: number }): void {
    this.store.setProject(this.applyTiming(this.store.project, id, before), { autosave: false });
    this.store.commit((project) => this.applyTiming(project, id, after));
    const entry = this.media.get(id);
    const track = this.store.project.tracks.find((item) => item.id === id);
    if (entry && track) entry.peaks = computePeaks(entry.buffer, 900, track.trimStart, track.trimEnd);
    this.rebuildAudio({ keepTime: true });
    this.audioChanged();
  }

  /** One undo step for a whole keyframe drag. */
  commitLayerAnimation(layerId: string, before: LayerAnimation, after: LayerAnimation): void {
    const apply = (animation: LayerAnimation) => (project: ProjectState): ProjectState => ({
      ...project,
      layers: project.layers.map((layer) => (layer.id === layerId ? { ...layer, animation } : layer)),
    });
    this.store.setProject(apply(before)(this.store.project), { autosave: false });
    this.store.commit(apply(after));
  }

  // ── scene / layers ───────────────────────────────────────────────────────

  addLayer(type: Layer['type']): void {
    const project = this.store.project;
    const layer = createLayer(type, project.aspect, project.layers);
    this.store.commit((next) => ({ ...next, layers: [...next.layers, layer] }));
    this.store.select([layer.id]);
  }

  /**
   * Adds a VFX layer of a kind (Gate 1 / TRACK 2). The layer lands in the
   * default composite order for its kind — foreground effects above the
   * visualizer, ambient ones beneath it — and is selected so the Inspector
   * opens on its own controls.
   */
  addVfxLayer(kind: VfxKind): void {
    const project = this.store.project;
    const layer = createVfxLayer(kind, compOf(project.aspect), project.layers, {
      id: `layer-vfx-${kind}-${Date.now().toString(36)}`,
    });
    this.store.commit((next) => ({ ...next, layers: [...next.layers, layer] }));
    this.store.select([layer.id]);
  }

  /**
   * Applies a Composition Preset (Gate 2): the visualizer's colour rendering +
   * its VFX stack in one step. One `commit`, so the whole switch is one undo
   * step and Undo puts the previous composition back exactly.
   */
  // ── Cover Layout Module ────────────────────────────────────────────────
  // The module writes the scene's own layers, so every edit here is one undo
  // step and the preview, the export and the saved project all agree.

  /** The cover as the current scene draws it (preset id included). */
  coverState(): CoverState {
    return readCoverState(this.store.project);
  }

  /** Applies one of the four layouts: backdrop + art + typography, one commit. */
  applyCoverPreset(id: CoverPresetId): boolean {
    this.store.commit((project) => applyCoverPresetToProject(project, id));
    const label = COVER_PRESETS_META.find((preset) => preset.id === id)?.label ?? id;
    this.message('info', `Cover Layout — ${label} 적용`);
    return true;
  }

  /** Switches the named backdrop mode (its own numbers come with it). */
  setCoverBackgroundMode(mode: CoverBackdropState['mode']): void {
    this.updateCoverBackdrop(backdropModePatch(mode));
  }

  /** One backdrop control; the named mode is re-read from the numbers. */
  updateCoverBackdrop(patch: Partial<CoverBackdropState>): void {
    this.commitCover((state) => {
      const backdrop = { ...state.backdrop, ...patch };
      return { ...state, backdrop: { ...backdrop, mode: modeFromBackdrop(backdrop) } };
    });
  }

  /** One album-art control (frame, radius, shadow, padding, size, position). */
  updateCoverArt(patch: Partial<CoverArtState>): void {
    this.commitCover((state) => ({ ...state, art: { ...state.art, ...patch } }));
  }

  /** One typography control on one of the three roles. */
  updateCoverText(role: CoverTextRole, patch: Partial<CoverTextState>): void {
    this.commitCover((state) => ({ ...state, text: { ...state.text, [role]: { ...state.text[role], ...patch } } }));
  }

  /** Puts one role back to the module's default type for it. */
  resetCoverText(role: CoverTextRole): void {
    const fallback = resetText(role);
    this.commitCover((state) => ({
      ...state,
      text: { ...state.text, [role]: { ...fallback, x: state.text[role].x, y: state.text[role].y, width: state.text[role].width } },
    }));
  }

  private commitCover(mutate: (state: CoverState) => CoverState, options: { clearAnimation?: boolean } = {}): void {
    this.store.commit((project) => applyCoverState(project, mutate(readCoverState(project)), options));
  }

  /** The preset the scene currently matches, or null when hand-adjusted. */
  activeCoverPreset(): CoverPresetId | null {
    return activeCoverPresetOf(this.store.project);
  }

  // ── Lyrics in the frame (Cover Layout — Lyrics Integration) ────────────

  /** The lyric block as the scene holds it: presentation, slot and style. */
  coverLyricsState(): CoverLyricsState {
    return readCoverLyrics(this.store.project);
  }

  /**
   * Chooses one of the four lyric presentations. The layout re-runs with the
   * lyric block in it (one commit), so the cover group makes room and nothing
   * overlaps; the lyric layer is switched on because that is what picking a
   * lyric layout means.
   */
  applyLyricsPresentation(id: LyricsPresentationId): boolean {
    if (!readCoverLyrics(this.store.project).data) return false;
    this.store.commit((project) =>
      applyCoverLyrics(project, { presentation: id, visible: true, followCover: true, restyle: true }),
    );
    const label = LYRICS_PRESENTATIONS.find((entry) => entry.id === id)?.label ?? id;
    this.message('info', `가사 레이아웃 — ${label} 적용`);
    return true;
  }

  /** One lyric style value (size, spacing, colours, transition, …). */
  updateLyricsStyle(patch: Partial<LyricsData>): void {
    const current = this.coverLyricsState();
    // A field the cover also owns means the user is taking the type into their
    // own hands: the link comes off, or the next cover edit would undo this.
    const follows = ['family', 'weight', 'letterSpacing', 'lineHeight', 'color', 'activeColor'] as const;
    const breaksLink = follows.some((key) => key in patch);
    this.store.commit((project) =>
      applyCoverLyrics(project, {
        style: patch,
        followCover: breaksLink ? false : current.followCover,
        slot: current.slot,
      }),
    );
  }

  /** Keeps the lyric type in step with the cover Title (or frees it). */
  setLyricsFollowCover(on: boolean): void {
    const current = this.coverLyricsState();
    this.store.commit((project) =>
      applyCoverLyrics(project, {
        followCover: on,
        presentation: current.presentation,
        slot: current.slot,
      }),
    );
  }

  /** Moves/resizes the lyric block inside the frame, as a fraction of it. */
  updateLyricsPlacement(patch: Partial<{ x: number; y: number; w: number; h: number }>): void {
    const current = this.coverLyricsState();
    this.store.commit((project) =>
      applyCoverLyrics(project, {
        presentation: current.presentation,
        slot: { ...current.slot, ...patch },
        followCover: current.followCover,
      }),
    );
  }

  /**
   * The lyric layer's eye. Switching it on re-runs the current layout with the
   * lyric block in it, so it comes back where it belongs instead of on top of
   * the cover; switching it off returns the cover's own numbers.
   */
  setLyricsVisible(visible: boolean): void {
    const layer = this.store.project.layers.find((item) => item.type === 'lyrics');
    if (!layer) return;
    const current = this.coverLyricsState();
    this.store.commit((project) =>
      applyCoverLyrics(project, {
        presentation: current.presentation,
        visible,
        followCover: current.followCover,
      }),
    );
  }

  applyCompositionPreset(id: string): boolean {
    const preset = compositionPresetById(id);
    if (!preset) return false;
    this.store.commit((project) => applyCompositionToProject(project, preset));
    const visualizer = this.store.project.layers.find((layer) => layer.type === 'visualizer');
    if (visualizer) this.store.select([visualizer.id]);
    this.message('info', `Composition Preset 적용 — ${preset.name}`);
    return true;
  }

  /** The composition the current project shows, derived from its layers. */
  activeCompositionPreset(): string | null {
    return activeCompositionId(this.store.project);
  }

  deleteLayer(id: string): void {
    this.store.commit((project) => ({ ...project, layers: project.layers.filter((layer) => layer.id !== id) }));
    this.store.select(this.store.getSnapshot().selection.filter((selected) => selected !== id));
  }

  updateLayer(id: string, patch: Partial<Layer> | ((layer: Layer) => Layer)): void {
    this.store.commit((project) => ({
      ...project,
      layers: project.layers.map((layer) => {
        if (layer.id !== id) return layer;
        return typeof patch === 'function' ? patch(layer) : ({ ...layer, ...patch } as Layer);
      }),
    }));
  }

  updateLayerData<T extends Layer>(id: string, patch: Partial<T['data']>): void {
    this.store.commit((project) => ({
      ...project,
      layers: project.layers.map((layer) =>
        layer.id === id ? ({ ...layer, data: { ...(layer.data as object), ...(patch as object) } } as Layer) : layer,
      ),
    }));
  }

  /**
   * Live transform while dragging; committed once on pointer-up.
   * An animated property is written as a keyframe at `time` instead of the
   * static value, so dragging an animated layer edits the curve (auto-key).
   */
  setLayerTransform(id: string, transform: Layer['transform'], commit = false, time = this.currentTime()): void {
    const apply = (project: ProjectState): ProjectState => ({
      ...project,
      layers: project.layers.map((layer) => {
        if (layer.id !== id) return layer;
        let animation = layer.animation;
        for (const key of ['x', 'y', 'w', 'h', 'rotation', 'opacity'] as TransformKey[]) {
          if (!animation?.[key]?.length) continue;
          animation = upsertKeyframe(animation, key, { time, value: transform[key], easing: 'ease-in-out' });
        }
        return { ...layer, transform, ...(animation !== layer.animation ? { animation } : {}) };
      }),
    });
    if (commit) this.store.commit(apply);
    else this.store.setProject(apply(this.store.project), { autosave: false });
  }

  /**
   * Ends a drag: rewind the pre-drag transform (and keyframes, if animated)
   * first, then commit the final one — one undo step.
   */
  commitLayerTransform(
    id: string,
    before: Layer['transform'],
    after: Layer['transform'],
    beforeAnimation?: LayerAnimation,
  ): void {
    const finalLayer = this.store.project.layers.find((layer) => layer.id === id);
    const afterAnimation = finalLayer?.animation;
    const apply = (transform: Layer['transform'], animation?: LayerAnimation) => (project: ProjectState): ProjectState => ({
      ...project,
      layers: project.layers.map((layer) =>
        layer.id === id ? { ...layer, transform, ...(animation ? { animation } : {}) } : layer,
      ),
    });
    this.store.setProject(apply(before, beforeAnimation)(this.store.project), { autosave: false });
    this.store.commit(apply(after, afterAnimation));
  }

  /** Inspector edit: animated properties become a keyframe at the playhead. */
  setTransformValue(id: string, key: TransformKey, value: number, time = this.currentTime()): void {
    this.store.commit((project) => ({
      ...project,
      layers: project.layers.map((layer) => {
        if (layer.id !== id) return layer;
        if (layer.animation?.[key]?.length) {
          return { ...layer, animation: upsertKeyframe(layer.animation, key, { time, value, easing: 'ease-in-out' }) };
        }
        return { ...layer, transform: { ...layer.transform, [key]: value } };
      }),
    }));
  }

  moveLayerZ(id: string, direction: 1 | -1): void {
    this.store.commit((project) => {
      const sorted = [...project.layers].sort((a, b) => a.z - b.z);
      const index = sorted.findIndex((layer) => layer.id === id);
      const swap = index + direction;
      if (index < 0 || swap < 0 || swap >= sorted.length) return project;
      const a = sorted[index];
      const b = sorted[swap];
      return {
        ...project,
        layers: project.layers.map((layer) =>
          layer.id === a.id ? { ...layer, z: b.z } : layer.id === b.id ? { ...layer, z: a.z } : layer,
        ),
      };
    });
  }

  selectLayer(id: string | null): void {
    this.store.select(id ? [id] : []);
  }

  selectTrack(id: string | null): void {
    this.store.selectTrack(id);
  }

  toggleLayerLock(id: string): void {
    this.store.commit((project) => ({
      ...project,
      layers: project.layers.map((layer) => (layer.id === id ? { ...layer, locked: !layer.locked } : layer)),
    }));
  }

  /** Moves a layer to a specific index in the painter order (drag or buttons). */
  moveLayerToIndex(id: string, targetIndex: number): void {
    this.store.commit((project) => {
      const sorted = [...project.layers].sort((a, b) => a.z - b.z);
      const from = sorted.findIndex((layer) => layer.id === id);
      if (from < 0) return project;
      const target = Math.max(0, Math.min(sorted.length - 1, targetIndex));
      if (target === from) return project;
      const [moved] = sorted.splice(from, 1);
      sorted.splice(target, 0, moved);
      const zById = new Map(sorted.map((layer, index) => [layer.id, index * 10]));
      return { ...project, layers: project.layers.map((layer) => ({ ...layer, z: zById.get(layer.id) ?? layer.z })) };
    });
  }

  // ── keyframes (B-01) ─────────────────────────────────────────────────────

  private patchAnimation(layerId: string, apply: (animation: LayerAnimation | undefined) => LayerAnimation, commit = true): void {
    const mutate = (project: ProjectState): ProjectState => ({
      ...project,
      layers: project.layers.map((layer) => (layer.id === layerId ? { ...layer, animation: apply(layer.animation) } : layer)),
    });
    if (commit) this.store.commit(mutate);
    else this.store.setProject(mutate(this.store.project), { autosave: false });
  }

  /** Adds a keyframe at `time` holding the layer's current value of `key`. */
  addKeyframe(layerId: string, key: TransformKey, time = this.currentTime()): void {
    const layer = this.store.project.layers.find((item) => item.id === layerId);
    if (!layer) return;
    const value = evaluateTransform(layer, time)[key];
    this.patchAnimation(layerId, (animation) => upsertKeyframe(animation, key, { time, value, easing: 'ease-in-out' }));
  }

  /** Removes the keyframe near `time`, or adds one when there is none. */
  toggleKeyframe(layerId: string, key: TransformKey, time = this.currentTime()): boolean {
    const layer = this.store.project.layers.find((item) => item.id === layerId);
    if (!layer) return false;
    const near = (layer.animation?.[key] ?? []).find((frame) => Math.abs(frame.time - time) <= 0.04);
    if (near) {
      this.patchAnimation(layerId, (animation) => removeKeyframe(animation, key, near.id));
      return false;
    }
    this.addKeyframe(layerId, key, time);
    return true;
  }

  addKeyframesForAll(layerId: string, time = this.currentTime()): void {
    this.store.commit((project) => ({
      ...project,
      layers: project.layers.map((layer) => {
        if (layer.id !== layerId) return layer;
        let animation = layer.animation;
        for (const key of ['x', 'y', 'w', 'h', 'rotation', 'opacity'] as TransformKey[]) {
          animation = upsertKeyframe(animation, key, { time, value: evaluateTransform(layer, time)[key], easing: 'ease-in-out' });
        }
        return { ...layer, animation };
      }),
    }));
  }

  removeKeyframe(layerId: string, key: TransformKey, id: string): void {
    this.patchAnimation(layerId, (animation) => removeKeyframe(animation, key, id));
  }

  updateKeyframe(layerId: string, key: TransformKey, id: string, patch: { time?: number; value?: number; easing?: 'linear' | 'ease-in-out' }): void {
    this.patchAnimation(layerId, (animation) => updateKeyframe(animation, key, id, patch));
  }

  /** Live keyframe drag: preview without history, commit the final time. */
  setLayerAnimation(layerId: string, animation: LayerAnimation, commit = false): void {
    this.patchAnimation(layerId, () => animation, commit);
  }

  moveKeyframeLive(layerId: string, key: TransformKey, id: string, time: number, commit = false): void {
    this.patchAnimation(layerId, (animation) => moveKeyframe(animation, key, id, time), commit);
  }

  // ── effects (B-05) ───────────────────────────────────────────────────────

  setSeed(seed: number): void {
    const clean = Math.max(0, Math.round(seed)) || 1;
    this.store.commit((project) => ({ ...project, effects: { ...project.effects, seed: clean } }));
  }

  reseed(): void {
    this.setSeed(Math.floor(Math.random() * 999_999) + 1);
  }

  setEffectGroup(key: EffectGroupId, patch: Record<string, unknown>): void {
    this.store.commit((project) => ({
      ...project,
      effects: { ...project.effects, [key]: { ...(project.effects[key] as object), ...patch } } as EffectsConfig,
    }));
  }

  setEffects(patch: Partial<EffectsConfig>): void {
    this.store.commit((project) => ({ ...project, effects: { ...project.effects, ...patch } }));
  }

  // ── templates (B-06) ─────────────────────────────────────────────────────

  applyTemplate(templateId: string): boolean {
    const template = templateById(templateId);
    if (!template) return false;
    this.store.commit((project) => {
      const result = applySceneTemplate(project, template);
      return { ...project, layers: result.layers, effects: result.effects, templateId: result.templateId };
    });
    this.message('info', `${template.name} 템플릿을 적용했습니다.`);
    return true;
  }

  saveCustomTemplate(name: string): CustomTemplate {
    return customTemplateFromProject(name, this.store.project);
  }

  applyCustomTemplate(template: CustomTemplate): void {
    this.store.commit((project) => {
      const result = buildFromCustomTemplate(project, template);
      return { ...project, layers: result.layers, effects: result.effects, templateId: template.id };
    });
    this.message('info', `사용자 템플릿 “${template.name}”을 적용했습니다.`);
  }

  // ── background video (B-08) ──────────────────────────────────────────────

  async addBackgroundVideo(file: File): Promise<void> {
    const url = await readAsDataUrl(file);
    if (!url) {
      this.message('error', `${file.name} 영상을 읽지 못했습니다.`);
      return;
    }
    ensureVideo(url);
    const existing = this.store.project.layers.find((layer) => layer.type === 'background-video');
    this.store.commit((project) => {
      if (existing) {
        return {
          ...project,
          layers: project.layers.map((layer) =>
            layer.id === existing.id && layer.type === 'background-video'
              ? { ...layer, visible: true, data: { ...layer.data, videoUrl: url, fileName: file.name } }
              : layer,
          ),
        };
      }
      const layer = createBackgroundVideoLayer(compOf(project.aspect));
      return {
        ...project,
        layers: [
          {
            ...layer,
            id: `layer-video-${Date.now().toString(36)}`,
            name: `배경 영상 · ${file.name}`,
            data: { ...layer.data, videoUrl: url, fileName: file.name },
          },
          ...project.layers,
        ],
      };
    });
    this.message('info', `${file.name} 배경 영상을 적용했습니다. (음소거·반복·오디오 클럭 동기화)`);
  }

  // ── transport ────────────────────────────────────────────────────────────

  private rebuildAudio(options: { keepTime?: boolean } = {}): void {
    const timeline = this.timeline();
    const factors = this.store.project.normalize ? this.normFactors : {};
    const clips: EngineClip[] = [];
    for (const clip of timeline.clips) {
      const entry = this.media.get(clip.id);
      if (!entry) continue;
      const span = clipSpan(clip);
      clips.push({
        id: clip.id,
        buffer: entry.buffer,
        start: clip.start,
        end: clip.end,
        trimStart: clip.trimStart,
        span,
        gain: {
          gain: clip.volume,
          span,
          fadeIn: clip.fadeIn,
          fadeOut: clip.fadeOut,
          xfadeIn: clip.xfadeIn,
          xfadeOut: clip.xfadeOut,
          normalization: factors[clip.id] ?? 1,
        },
      });
    }
    const wasPlaying = this.engine.isPlaying;
    const time = wasPlaying ? this.engine.time() : this.store.getSnapshot().playhead;
    if (wasPlaying) this.engine.pause();
    this.rebuildSeq += 1;
    const seq = this.rebuildSeq;
    this.engine.load(clips, timeline.total);
    this.syncQueue(time);
    const target = Math.min(time, timeline.total);
    if (wasPlaying && options.keepTime !== false) {
      // FIX-10 — an import finishing while the transport runs used to restart
      // twice (once per decode); only the newest rebuild may resume, and a
      // refused resume is reported instead of leaving a silent Play button.
      void this.engine.play(target).then((ok) => {
        if (!ok && seq === this.rebuildSeq) this.message('warn', this.engine.error ?? ENGINE_ERROR_TEXT.schedule);
      });
    } else {
      this.engine.seek(target);
    }
    this.recomputeNormalization();
    this.audioChanged();
  }

  private recomputeNormalization(): void {
    const entries = [...this.media.entries()].map(([id, entry]) => ({ id, buffer: entry.buffer }));
    this.normFactors = normalizationFactors(entries);
  }

  async togglePlay(): Promise<void> {
    if (this.engine.isPlaying) {
      const time = this.engine.time();
      this.engine.pause();
      this.store.setPlayhead(time);
      return;
    }
    if (this.engine.duration <= 0) {
      this.message('warn', ENGINE_ERROR_TEXT.empty);
      return;
    }
    const playhead = this.store.getSnapshot().playhead;
    const ok = await this.engine.play(playhead);
    if (!ok) {
      // FIX-10 — never a dead button: say why, and leave the transport with a
      // retry affordance (Transport renders engine.error with 다시 시도).
      this.message('error', this.engine.error ?? '재생을 시작할 수 없습니다.');
    }
  }

  pause(): void {
    if (!this.engine.isPlaying) return;
    const time = this.engine.time();
    this.engine.pause();
    this.store.setPlayhead(time);
  }

  seek(time: number): void {
    const total = this.engine.duration;
    const target = Math.max(0, Math.min(total || 0, time));
    this.engine.seek(target);
    this.store.setPlayhead(target);
  }

  step(delta: number): void {
    this.seek(this.currentTime() + delta);
  }

  private syncQueue(time = this.currentTime()): void {
    const tracks = this.store.project.tracks;
    const timeline = this.timeline();
    const active = clipAt(timeline, time);
    const index = active ? Math.max(0, tracks.findIndex((track) => track.id === active.id)) : 0;
    this.queue.setQueue(
      tracks.map((track) => ({ meta: trackMetaOf(track), file: this.media.get(track.id)?.file ?? null })),
      index,
    );
  }

  /** Moves to the start of the next song; stops at the end of a linear video. */
  nextTrack(): void {
    this.syncQueue();
    const item = this.queue.next(true);
    if (!item) return;
    const clip = this.timeline().clips.find((entry) => entry.id === item.meta.id);
    if (clip) this.seek(clip.start);
  }

  previousTrack(): void {
    this.syncQueue();
    if (this.queue.index <= 0) {
      this.seek(0);
      return;
    }
    const item = this.queue.previous();
    if (!item) return;
    const clip = this.timeline().clips.find((entry) => entry.id === item.meta.id);
    if (clip) this.seek(clip.start);
  }

  trackIndexAt(time = this.currentTime()): number {
    const timeline = this.timeline();
    const active = clipAt(timeline, time);
    return active ? active.index : -1;
  }

  setVolume(value: number): void {
    this.engine.setVolume(value);
  }

  currentTime(): number {
    return this.engine.isPlaying ? this.engine.time() : this.store.getSnapshot().playhead;
  }

  // ── analysis for the preview ─────────────────────────────────────────────

  visualizerConfig(): VisualizerConfig | null {
    const layer = this.store.project.layers.find((item) => item.type === 'visualizer');
    if (!layer || layer.type !== 'visualizer') return null;
    return layer.data;
  }

  private monoFor(clip: TrackClip): Float32Array | null {
    const entry = this.media.get(clip.id);
    if (!entry) return null;
    if (!entry.mono) entry.mono = monoMix(entry.buffer);
    return entry.mono;
  }

  /**
   * Real analysis at a moment. While playing, the live AnalyserNode is used;
   * when the graph reports silence (muted output, a suspended device, or a gap
   * between clips) it falls back to the sample-accurate FFT of the same moment,
   * which is also what the offline renderer will use. Never random.
   */
  frameAt(requested: number): VisualizerFrame {
    const config = this.visualizerConfig();
    const timeline = this.timeline();
    // FIX-05 — the last instant of the timeline is a frame, not a gap: clip
    // lookup is half-open, so evaluating exactly at `total` found no audible
    // clip and the visualizer fell to silence (part of the end-of-play
    // blackout). Keep the analysis one microsecond inside the last frame.
    const time = timeline.total > 0 ? Math.min(requested, Math.max(0, timeline.total - 1e-3)) : requested;
    const progress = timeline.total > 0 ? time / timeline.total : 0;
    if (!config) return silentFrame(progress, requested);

    const offline = this.offlineFrameAt(time, config, progress);

    if (this.engine.isPlaying) {
      const live = this.engine.frameSource();
      if (live) {
        const measured = buildFrame(live, config, progress, time);
        // A live graph can report near-silence when the output device is muted
        // or suspended; the sample analysis of the same moment stays correct.
        if (!offline || measured.peak >= offline.peak * 0.6) {
          this.lastFrame = smoothFrame(this.lastFrame, measured, 0.55);
          this.lastFrameKey = '';
          return this.lastFrame;
        }
      }
    }
    return offline ?? silentFrame(progress, time);
  }

  private offlineFrameAt(time: number, config: VisualizerConfig, progress: number): VisualizerFrame | null {
    const timeline = this.timeline();
    const clip = clipAt(timeline, time);
    if (!clip) return null;
    const key = `${clip.id}:${config.fftSize}:${config.frequencyMin}:${config.frequencyMax}:${config.sensitivity}:${config.bass}:${config.mid}:${config.treble}:${Math.round(time * 30)}`;
    if (this.lastFrame && this.lastFrameKey === key) return this.lastFrame;
    if (!this.monoFor(clip)) return null;
    // Same shared window the offline renderer uses (crossfades sum both clips).
    const source = analysisAtTimeline((id) => this.analysisAudio(id), timeline, time, config.fftSize);
    if (!source) return null;
    // A paused preview is a still, and a still has to show what the exported
    // still shows: the smoothing chain warmed from 1.5 s before this moment
    // (Reactive Polish 02). Returning the raw frame here made an audio-reactive
    // layer — the Aurora Mist veil, a pulsing glow — visibly brighter or dimmer
    // on the canvas than in the file, because the render warms the chain and
    // the canvas did not.
    const frame =
      config.smoothing > 0.001
        ? visualizerWarmup((id) => this.analysisAudio(id), timeline, config, time) ?? buildFrame(source, config, progress, time)
        : buildFrame(source, config, progress, time);
    this.lastFrameKey = key;
    this.lastFrame = frame;
    return frame;
  }

  /** Mono samples for one clip, in the shape the shared analysis window wants. */
  private analysisAudio(clipId: string): { sampleRate: number; mono: Float32Array } | null {
    const entry = this.media.get(clipId);
    if (!entry) return null;
    if (!entry.mono) entry.mono = monoMix(entry.buffer);
    return { sampleRate: entry.buffer.sampleRate, mono: entry.mono };
  }

  artworkAt(time: number): CanvasImageSource | null {
    const clip = clipAt(this.timeline(), time);
    if (!clip) return null;
    const entry = this.media.get(clip.id);
    if (!entry?.artworkUrl) return null;
    // The preview used to wait for an image nobody had asked to load, so a
    // track with embedded art showed "NO ARTWORK" while the render showed the
    // cover (D-03). Warm it here and repaint when it arrives.
    this.warmArtwork(clip.id);
    return loadedImage(entry.artworkUrl);
  }

  /** Starts decoding a clip's embedded artwork once, and repaints on arrival. */
  private warmArtwork(clipId: string): void {
    const url = this.media.get(clipId)?.artworkUrl;
    if (!url || loadedImage(url)) return;
    ensureImage(url);
    void this.whenImage(url);
  }

  backgroundImage(): CanvasImageSource | null {
    const layer = this.store.project.layers.find((item) => item.type === 'background-image');
    if (!layer || layer.type !== 'background-image') return null;
    return layer.data.imageUrl ? loadedImage(layer.data.imageUrl) : null;
  }

  peaksFor(clipId: string): Float32Array | null {
    return this.media.get(clipId)?.peaks ?? null;
  }

  artworkUrlFor(clipId: string): string | null {
    return this.media.get(clipId)?.artworkUrl ?? null;
  }

  hasMedia(clipId: string): boolean {
    return this.media.has(clipId);
  }

  tokensAt(time: number): Record<string, string> {
    return tokensAt(this.store.project, this.timeline(), time);
  }

  /** LRC view at a moment: visible lines, active index, progress, line timing. */
  lyricsViewAt(time: number): LyricsView | null {
    return lyricsAt((id) => this.lrcFor(id), this.timeline(), time);
  }

  /** Parsed LRC for a clip: the sidecar file first, then inline lyrics. */
  private lrcFor(clipId: string) {
    const clip = this.timeline().clips.find((item) => item.id === clipId);
    const parsed = this.media.get(clipId)?.lrc ?? (clip?.lyrics ? parseLrc(clip.lyrics) : null);
    return parsed?.lines ?? null;
  }

  /** Legacy shape kept for panels that only need text + active index. */
  lyricsAt(time: number): { lines: string[]; active: number } | null {
    const view = this.lyricsViewAt(time);
    return view ? { lines: view.lines, active: view.active } : null;
  }

  activeClipAt(time: number): TimelineClip | null {
    return clipAt(this.timeline(), time);
  }

  /** Deterministic analysis of the same moment the visualizer frame uses. */
  analysisAt(time: number): AudioAnalysis {
    const progress = this.timeline().total > 0 ? time / this.timeline().total : 0;
    return analysisFromFrame(this.frameAt(time), time, progress);
  }

  /** Scene(t): layers with keyframes evaluated, ready for the renderer. */
  sceneAt(time: number): SceneSnapshot {
    return sceneAt(this.project, time, this.timeline().total);
  }

  /** Aligns the background video element with the master clock. */
  syncBackgroundVideo(time: number): void {
    const layer = this.store.project.layers.find((item) => item.type === 'background-video');
    if (!layer || layer.type !== 'background-video' || !layer.visible) return;
    if (!layer.data.videoUrl) return;
    syncVideo(layer.data.videoUrl, time, this.engine.isPlaying, layer.start, layer.data);
  }

  private videoFrame(): CanvasImageSource | null {
    const layer = this.store.project.layers.find((item) => item.type === 'background-video');
    if (!layer || layer.type !== 'background-video') return null;
    const video = videoFor(layer.data.videoUrl);
    return videoReady(video) ? video : null;
  }

  /** The single shared render path: preview canvas now, OffscreenCanvas later. */
  renderAt(ctx: CanvasRenderingContext2D, time: number): SceneSnapshot {
    this.syncBackgroundVideo(time);
    return renderFrame(ctx, {
      project: this.store.project,
      time,
      duration: this.timeline().total,
      visualizer: this.frameAt(time),
      lyrics: this.lyricsViewAt(time),
      tokens: this.tokensAt(time),
      artwork: this.artworkAt(time),
      background: this.backgroundImage(),
      backgroundVideo: this.videoFrame(),
      analysis: this.analysisAt(time),
    });
  }

  undo(): void {
    if (!this.store.undo()) return;
    // FIX-08 — an undone background swap must show its picture/clip again: the
    // restored layer refers to media the loader may not have seen yet.
    this.registerLayerMedia(this.store.project.layers);
    this.rebuildAudio({ keepTime: true });
  }

  redo(): void {
    if (!this.store.redo()) return;
    this.registerLayerMedia(this.store.project.layers);
    this.rebuildAudio({ keepTime: true });
  }

  flushAutosave(): void {
    this.autosaver.flush();
  }

  /** Starts from the autosaved project when one exists. */
  static boot(): StudioController {
    const stored = loadProject(autosaveStorage());
    return new StudioController(stored ?? createProject());
  }

  destroy(): void {
    this.destroyed = true;
    this.autosaver.flush();
    this.autosaver.cancel();
    this.engine.dispose();
    this.source?.dispose();
    this.source = null;
  }
}

function trackMetaOf(clip: TrackClip): TrackMeta {
  return {
    id: clip.id,
    fileName: clip.fileName,
    title: clip.title,
    artist: clip.artist,
    album: clip.album,
    trackNo: clip.trackNo,
    year: clip.year,
    codec: clip.codec as TrackMeta['codec'],
    container: clip.container,
    duration: clip.duration,
    sampleRate: clip.sampleRate,
    channels: clip.channels,
    bitrate: clip.bitrate,
    artworkUrl: null,
    size: 0,
    addedAt: 0,
    lastPlayedAt: null,
    playCount: 0,
    favorite: false,
    lyrics: clip.lyrics,
    folder: null,
  };
}

function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

function withCrossfades(tracks: TrackClip[]): TrackClip[] {
  return tracks.map((track, index) => (index === 0 ? { ...track, crossfade: 0 } : track));
}

function readAsDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

export type { StudioState };
export { ProjectStore };
export type { VisualizerFrame };
export type { ProjectState };
