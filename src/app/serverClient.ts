import type { ProjectState } from '../core/project/types';

const base = import.meta.env.BASE_URL;
export const serverStudio = ['/sonalux/', '/admin/sonalux/'].includes(base);
export const serverApi = `${base}api/`;

export type ProjectSummary = { id: string; name: string; revision: number; updated: number };
export type StoredProject = ProjectSummary & {
  document: ProjectState;
  sources: { clipId: string; trackId: string; revision: string; cover: unknown }[];
};
export type SonaCatalog = {
  workspaces: { id: string; path: string; tracks: { id: string; title: string; artist: string; album: string; duration: number; cover?: string | null }[] }[];
};
export type RenderJob = {
  id: string; project_id: string; name: string; revision: number; state: string; error: string | null; created: number; updated: number;
  coverClip: string | null; cancel: number;
  progress: { framesDone: number; framesTotal: number; remainingMs: number | null } | null;
  result: { size: number; elapsedMs: number } | null;
};

export function assetUrl(projectId: string, clipId: string, kind: 'audio' | 'cover', revision: number) {
  return `${serverApi}projects/${projectId}/assets/${clipId}/${kind}?revision=${revision}`;
}

export async function studioRequest<T>(route: string, method = 'GET', data: object = {}) {
  let options: RequestInit = { credentials: 'same-origin', redirect: 'error' };
  if (method !== 'GET') {
    const response = await fetch('/auth/session', options);
    if (!response.ok) throw new Error('HD2Lab 세션을 확인할 수 없습니다.');
    const session = await response.json();
    if (typeof session.csrf !== 'string' || !session.csrf) throw new Error('HD2Lab에 다시 로그인해 주세요.');
    options = { ...options, method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrf },
      body: JSON.stringify(data) };
  }
  const response = await fetch(serverApi + route, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error ?? `서버 요청 실패 (${response.status})`);
  return payload as T;
}
