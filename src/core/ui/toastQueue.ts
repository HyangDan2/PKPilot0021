/**
 * Toast lifetime rules (FIX-04).
 *
 * A notification is a message, not a log: it says one thing for as long as that
 * thing still matters and then leaves. The old banner kept every message in an
 * array and let a React timer hide it after a fixed 7 s, which meant an error
 * disappeared as fast as "새 프로젝트를 열었습니다", a repeated warning stacked
 * up three times, and nothing could be dismissed by hand.
 *
 *   general (info / warn)  2.5 s
 *   error                  5.0 s
 *   same tone + same text   refreshes the toast that is already on screen
 *   at most                3 on screen, newest first
 *
 * The queue is a plain object with an injectable clock so the timings are
 * unit-testable without fake DOM timers; the component only ticks it.
 */

export type ToastTone = 'info' | 'warn' | 'error';

export interface ToastItem {
  id: number;
  tone: ToastTone;
  text: string;
  /** The moment the toast was (re)raised; expiry is measured from here. */
  createdAt: number;
  /** How long this tone stays on screen, ms. */
  duration: number;
}

export const TOAST_MAX = 3;

export const TOAST_DURATION: Record<ToastTone, number> = {
  info: 2500,
  warn: 2500,
  error: 5000,
};

export function durationFor(tone: ToastTone): number {
  return TOAST_DURATION[tone] ?? TOAST_DURATION.info;
}

export class ToastQueue {
  private items: ToastItem[] = [];
  private seq = 0;
  private snapshot: ToastItem[] = [];
  private listeners = new Set<() => void>();

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly max: number = TOAST_MAX,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ToastItem[] => this.snapshot;

  /** Adds a toast, or refreshes the identical one already visible. */
  push(tone: ToastTone, text: string): ToastItem {
    const at = this.now();
    const existing = this.items.find((item) => item.tone === tone && item.text === text);
    if (existing) {
      existing.createdAt = at;
      existing.duration = durationFor(tone);
      this.emit();
      return existing;
    }
    this.seq += 1;
    const item: ToastItem = { id: this.seq, tone, text, createdAt: at, duration: durationFor(tone) };
    this.items = [item, ...this.items].slice(0, Math.max(this.max * 3, this.max));
    this.emit();
    return item;
  }

  dismiss(id: number): void {
    if (!this.items.some((item) => item.id === id)) return;
    this.items = this.items.filter((item) => item.id !== id);
    this.emit();
  }

  /** Drops everything whose lifetime has run out. Called by a ticking timer. */
  tick(): void {
    const at = this.now();
    const alive = this.items.filter((item) => at - item.createdAt < item.duration);
    if (alive.length === this.items.length) return;
    this.items = alive;
    this.emit();
  }

  /** Milliseconds until the next toast expires, or null when there is none. */
  nextExpiryIn(): number | null {
    if (!this.items.length) return null;
    const at = this.now();
    return Math.max(0, Math.min(...this.items.map((item) => item.createdAt + item.duration - at)));
  }

  get size(): number {
    return this.items.length;
  }

  private emit(): void {
    const next = this.items.slice(0, this.max);
    const same =
      next.length === this.snapshot.length && next.every((item, index) => item === this.snapshot[index]);
    if (!same) this.snapshot = next;
    this.listeners.forEach((listener) => listener());
  }
}
