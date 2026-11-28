import { parseProject, serializeProject, PROJECT_STORAGE_KEY, type ProjectState } from './types';

/** localStorage autosave: the project shape, never the audio bytes. */
export interface AutosaveResult {
  ok: boolean;
  bytes: number;
  error?: string;
}

export function saveProject(storage: Storage | null, project: ProjectState): AutosaveResult {
  if (!storage) return { ok: false, bytes: 0, error: 'no storage' };
  try {
    const json = serializeProject(project);
    storage.setItem(PROJECT_STORAGE_KEY, json);
    return { ok: true, bytes: json.length };
  } catch (error) {
    return { ok: false, bytes: 0, error: (error as Error)?.message ?? 'quota' };
  }
}

export function loadProject(storage: Storage | null): ProjectState | null {
  if (!storage) return null;
  try {
    return parseProject(storage.getItem(PROJECT_STORAGE_KEY)).project;
  } catch {
    return null;
  }
}

export function clearProject(storage: Storage | null): void {
  try {
    storage?.removeItem(PROJECT_STORAGE_KEY);
  } catch {
    /* private mode */
  }
}

export function autosaveStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Debounced autosave used by the studio; flushes on demand. */
export class Autosaver {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending: ProjectState | null = null;
  private storage: Storage | null;
  private delay: number;
  last: AutosaveResult | null = null;
  onSave: ((result: AutosaveResult) => void) | null = null;

  constructor(storage: Storage | null = autosaveStorage(), delay = 600) {
    this.storage = storage;
    this.delay = delay;
  }

  schedule(project: ProjectState): void {
    this.pending = project;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.delay);
  }

  flush(): AutosaveResult | null {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.pending) return this.last;
    const result = saveProject(this.storage, this.pending);
    this.pending = null;
    this.last = result;
    this.onSave?.(result);
    return result;
  }

  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending = null;
  }
}
