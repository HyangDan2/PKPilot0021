import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { StudioController, StudioMessage } from '../app/controller';
import type { StudioState } from '../core/project/store';
import type { EngineStatus } from '../core/audio/playbackEngine';

export function useStudio(controller: StudioController): StudioState {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
}

export function useMessages(controller: StudioController): StudioMessage[] {
  const [, force] = useState(0);
  useEffect(() => controller.onMessages(() => force((value) => value + 1)), [controller]);
  return controller.getMessages();
}

export function useBusy(controller: StudioController): boolean {
  const [, force] = useState(0);
  useEffect(() => controller.onBusy(() => force((value) => value + 1)), [controller]);
  return controller.isBusy();
}

/** Re-renders when decoded audio/images change. */
export function useAudioTick(controller: StudioController): number {
  const [tick, setTick] = useState(0);
  useEffect(() => controller.onAudio(() => setTick((value) => value + 1)), [controller]);
  return tick;
}

/** Smooth transport time, read outside React state on the store. */
export function useEngineTime(controller: StudioController, fps = 20): number {
  const [time, setTime] = useState(() => controller.currentTime());
  const last = useRef(0);
  useEffect(() => {
    let raf = 0;
    const loop = (now: number) => {
      if (now - last.current >= 1000 / fps) {
        last.current = now;
        const next = controller.currentTime();
        setTime((previous) => (Math.abs(previous - next) > 0.001 ? next : previous));
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [controller, fps]);
  return time;
}

/** FIX-10 — the transport's view of the engine (loading / playing / error). */
export function usePlayback(controller: StudioController): EngineStatus {
  const [status, setStatus] = useState(() => controller.getPlayback());
  useEffect(() => {
    const off = controller.onPlayback(() => setStatus(controller.getPlayback()));
    setStatus(controller.getPlayback());
    return off;
  }, [controller]);
  return status;
}

export function usePersistentNumber(key: string, initial: number): [number, (value: number) => void] {
  const [value, setValue] = useState(() => {
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw ? Number(raw) : NaN;
      return Number.isFinite(parsed) ? parsed : initial;
    } catch {
      return initial;
    }
  });
  const update = (next: number) => {
    setValue(next);
    try {
      localStorage.setItem(key, String(next));
    } catch {
      /* private mode */
    }
  };
  return [value, update];
}
