import { buildTimeline, type Timeline } from '../audio/timeline';
import type { ProjectState } from './types';

export interface StudioState {
  project: ProjectState;
  /** Selected layer ids (usually one). */
  selection: string[];
  selectedTrack: string | null;
  playhead: number;
  playing: boolean;
  revision: number;
  canUndo: boolean;
  canRedo: boolean;
}

const HISTORY_LIMIT = 80;

/**
 * The project plus its edit history.
 *
 * Only the project is versioned: moving the playhead or changing the selection
 * is not an edit, so undo never rewinds the transport. Every `commit` becomes
 * one undo step, which is why a drag pushes one commit on pointer-up rather
 * than one per mouse move.
 */
export class ProjectStore {
  private state: StudioState;
  private past: ProjectState[] = [];
  private future: ProjectState[] = [];
  private listeners = new Set<() => void>();
  onCommit: ((project: ProjectState) => void) | null = null;

  constructor(project: ProjectState) {
    this.state = {
      project,
      selection: [],
      selectedTrack: null,
      playhead: 0,
      playing: false,
      revision: 0,
      canUndo: false,
      canRedo: false,
    };
  }

  getSnapshot = (): StudioState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get project(): ProjectState {
    return this.state.project;
  }

  get timeline(): Timeline {
    return buildTimeline(this.state.project.tracks);
  }

  private emit(patch: Partial<StudioState>): void {
    this.state = {
      ...this.state,
      ...patch,
      revision: this.state.revision + 1,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
    };
    this.listeners.forEach((listener) => listener());
  }

  commit(mutator: (project: ProjectState) => ProjectState, options: { autosave?: boolean } = {}): void {
    const next = mutator(this.state.project);
    if (next === this.state.project) return;
    this.past.push(this.state.project);
    if (this.past.length > HISTORY_LIMIT) this.past.shift();
    this.future = [];
    this.emit({ project: { ...next, updatedAt: Date.now() } });
    if (options.autosave !== false) this.onCommit?.(this.state.project);
  }

  /** Replace the project without an undo step (open/new/undo internals). */
  setProject(project: ProjectState, options: { history?: boolean; autosave?: boolean } = {}): void {
    if (options.history) {
      this.past.push(this.state.project);
      if (this.past.length > HISTORY_LIMIT) this.past.shift();
      this.future = [];
    }
    const ids = new Set(project.layers.map((layer) => layer.id));
    this.emit({
      project,
      selection: this.state.selection.filter((id) => ids.has(id)),
      selectedTrack: project.tracks.some((track) => track.id === this.state.selectedTrack)
        ? this.state.selectedTrack
        : null,
      playhead: Math.min(this.state.playhead, buildTimeline(project.tracks).total),
    });
    if (options.autosave !== false) this.onCommit?.(project);
  }

  undo(): boolean {
    const previous = this.past.pop();
    if (!previous) return false;
    this.future.push(this.state.project);
    this.restore(previous);
    return true;
  }

  redo(): boolean {
    const next = this.future.pop();
    if (!next) return false;
    this.past.push(this.state.project);
    this.restore(next);
    return true;
  }

  private restore(project: ProjectState): void {
    const ids = new Set(project.layers.map((layer) => layer.id));
    this.emit({
      project,
      selection: this.state.selection.filter((id) => ids.has(id)),
      playhead: Math.min(this.state.playhead, buildTimeline(project.tracks).total),
    });
    this.onCommit?.(project);
  }

  select(ids: string[], track: string | null = null): void {
    const sameTrack = track ?? this.state.selectedTrack;
    if (
      track === null &&
      ids.length === this.state.selection.length &&
      ids.every((id, index) => id === this.state.selection[index])
    ) {
      return;
    }
    this.emit({ selection: ids, selectedTrack: sameTrack });
  }

  selectTrack(track: string | null): void {
    if (track === this.state.selectedTrack) return;
    this.emit({ selectedTrack: track });
  }

  setPlayhead(time: number): void {
    const total = buildTimeline(this.state.project.tracks).total;
    const clamped = Math.max(0, Math.min(total || 0, Number.isFinite(time) ? time : 0));
    if (Math.abs(clamped - this.state.playhead) < 0.0005) return;
    this.emit({ playhead: clamped });
  }

  setPlaying(playing: boolean): void {
    if (playing === this.state.playing) return;
    this.emit({ playing });
  }

  /** New project: history cleared. */
  reset(project: ProjectState): void {
    this.past = [];
    this.future = [];
    this.state = {
      project,
      selection: [],
      selectedTrack: null,
      playhead: 0,
      playing: false,
      revision: this.state.revision + 1,
      canUndo: false,
      canRedo: false,
    };
    this.listeners.forEach((listener) => listener());
    this.onCommit?.(project);
  }

  get historyDepth(): { past: number; future: number } {
    return { past: this.past.length, future: this.future.length };
  }
}
