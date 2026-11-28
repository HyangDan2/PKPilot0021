import type { QueueItem, TrackMeta } from './types';

export type RepeatMode = 'off' | 'all' | 'one';

export interface PlaylistState {
  items: QueueItem[];
  index: number;
  shuffle: boolean;
  repeat: RepeatMode;
}

export interface PlaylistOptions {
  shuffle?: boolean;
  repeat?: RepeatMode;
  /** Injectable for deterministic tests. */
  random?: () => number;
}

/**
 * The queue: order, shuffle bag, repeat modes and "what plays next" — with no
 * audio in sight, so the rules are testable on their own.
 *
 * Shuffle uses a bag rather than a random pick, so every track plays once
 * before any repeats; toggling shuffle off restores the original order.
 */
export class PlaylistController {
  private items: QueueItem[] = [];
  private cursor = 0;
  private shuffleOn = false;
  private repeatMode: RepeatMode = 'off';
  private bag: number[] = [];
  private listeners = new Set<(state: PlaylistState) => void>();
  private random: () => number;

  constructor(options: PlaylistOptions = {}) {
    this.shuffleOn = options.shuffle ?? false;
    this.repeatMode = options.repeat ?? 'off';
    this.random = options.random ?? Math.random;
  }

  get state(): PlaylistState {
    return { items: [...this.items], index: this.cursor, shuffle: this.shuffleOn, repeat: this.repeatMode };
  }

  get length(): number {
    return this.items.length;
  }

  get index(): number {
    return this.cursor;
  }

  get shuffle(): boolean {
    return this.shuffleOn;
  }

  get repeat(): RepeatMode {
    return this.repeatMode;
  }

  get tracks(): QueueItem[] {
    return [...this.items];
  }

  current(): QueueItem | null {
    return this.items[this.cursor] ?? null;
  }

  at(index: number): QueueItem | null {
    return this.items[index] ?? null;
  }

  on(handler: (state: PlaylistState) => void): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  private emit() {
    const state = this.state;
    this.listeners.forEach((handler) => handler(state));
  }

  /** Replaces the queue. `startAt` is an index into the incoming list. */
  setQueue(items: QueueItem[], startAt = 0) {
    this.items = [...items];
    this.bag = [];
    this.cursor = Math.max(0, Math.min(items.length - 1, startAt));
    if (this.shuffleOn) this.reshuffleAround(this.cursor);
    this.emit();
  }

  /** Appends files without disturbing what is playing. Returns how many were added. */
  append(items: QueueItem[]): number {
    const known = new Set(this.items.map((item) => item.meta.id));
    const fresh = items.filter((item) => !known.has(item.meta.id));
    if (!fresh.length) return 0;
    this.items.push(...fresh);
    this.emit();
    return fresh.length;
  }

  remove(id: string): boolean {
    const index = this.items.findIndex((item) => item.meta.id === id);
    if (index < 0) return false;
    this.items.splice(index, 1);
    if (index < this.cursor) this.cursor -= 1;
    this.cursor = Math.max(0, Math.min(this.items.length - 1, this.cursor));
    this.bag = [];
    this.emit();
    return true;
  }

  jumpTo(index: number): QueueItem | null {
    if (index < 0 || index >= this.items.length) return null;
    this.cursor = index;
    this.bag = this.bag.filter((item) => item !== index);
    this.emit();
    return this.current();
  }

  findById(id: string): number {
    return this.items.findIndex((item) => item.meta.id === id);
  }

  private reshuffleAround(current: number) {
    const pool = this.items.map((_, index) => index).filter((index) => index !== current);
    this.bag = shuffle(pool, this.random);
  }

  setShuffle(on: boolean) {
    if (this.shuffleOn === on) return;
    this.shuffleOn = on;
    if (on) {
      this.reshuffleAround(this.cursor);
    } else {
      this.bag = [];
      const currentId = this.current()?.meta.id;
        if (currentId) this.cursor = Math.max(0, this.items.findIndex((item) => item.meta.id === currentId));
    }
    this.emit();
  }

  cycleRepeat(): RepeatMode {
    this.repeatMode = this.repeatMode === 'off' ? 'all' : this.repeatMode === 'all' ? 'one' : 'off';
    this.emit();
    return this.repeatMode;
  }

  setRepeat(mode: RepeatMode) {
    this.repeatMode = mode;
    this.emit();
  }

  /**
   * The next track.
   * `auto` is the end-of-track call: repeat-one repeats, repeat-all wraps,
   * and repeat-off stops at the end of the queue (returns null).
   */
  next(auto = false): QueueItem | null {
    if (!this.items.length) return null;
    if (auto && this.repeatMode === 'one') {
      this.emit();
      return this.current();
    }
    if (this.shuffleOn) {
      if (!this.bag.length) {
        if (this.repeatMode === 'off' && !auto) {
          // A manual "next" wraps even with repeat off; a natural end does not.
        }
        const pool = this.items.map((_, index) => index).filter((index) => index !== this.cursor);
        if (!pool.length) return this.current();
        this.bag = shuffle(pool, this.random);
      }
      const pick = this.bag.shift();
      if (pick == null) return this.current();
      this.cursor = pick;
      this.emit();
      return this.current();
    }
    const last = this.items.length - 1;
    if (this.cursor >= last) {
      if (auto && this.repeatMode === 'off') return null;
      this.cursor = 0;
    } else {
      this.cursor += 1;
    }
    this.emit();
    return this.current();
  }

  previous(): QueueItem | null {
    if (!this.items.length) return null;
    if (this.cursor <= 0) {
      this.cursor = this.items.length - 1;
    } else {
      this.cursor -= 1;
    }
    this.emit();
    return this.current();
  }

  upcoming(count = 5): QueueItem[] {
    if (!this.items.length) return [];
    const out: QueueItem[] = [];
    if (this.shuffleOn) {
      for (let i = 0; i < Math.min(count, this.bag.length); i += 1) out.push(this.items[this.bag[i]]);
      return out;
    }
    for (let step = 1; step <= count; step += 1) {
      const index = this.cursor + step;
      if (index < this.items.length) out.push(this.items[index]);
      else if (this.repeatMode !== 'off') out.push(this.items[index - this.items.length]);
      else break;
    }
    return out;
  }
}

function shuffle<T>(input: T[], random: () => number): T[] {
  const array = [...input];
  for (let i = array.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

/** The library row → queue item pair used all over the UI. */
export function queueFrom(tracks: TrackMeta[], files: Map<string, File>): QueueItem[] {
  return tracks.map((meta) => ({ meta, file: files.get(meta.id) ?? null }));
}
