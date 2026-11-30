/**
 * WO-07 / WO-08 — the bundled sample library.
 *
 * Everything here ships inside `public/samples/`, so it resolves the same way on
 * GitHub Pages (`/PKPilot0021/samples/...`) and on a local preview server. The
 * catalogue is data only: nothing is fetched until the user asks for it, which
 * keeps the first paint small and makes the "지연 로드" requirement explicit.
 *
 * Licence: all six pictures and all three tracks are made for this project
 * (AI-generated artwork, procedurally synthesised music). See
 * `docs/SAMPLE_ASSETS.md`.
 */

export interface SampleAudio {
  id: 'calm' | 'pop' | 'dynamic';
  name: string;
  /** Path inside `public/`, resolved against the Vite base. */
  file: string;
  bpm: number;
  duration: number;
  /** What the spectrum does on this track — the reason it is in the library. */
  fft: string;
  note: string;
  accent: [string, string];
}

export interface SampleBackground {
  id: string;
  name: string;
  file: string;
  thumb: string;
  /** Scene defaults that make this picture look like itself. */
  note: string;
  accent: [string, string];
}

export const SAMPLE_AUDIO: SampleAudio[] = [
  {
    id: 'calm',
    name: 'Calm',
    file: 'samples/audio/calm.mp3',
    bpm: 72,
    duration: 52,
    fft: 'low · 120–400Hz 중심',
    note: '부드러운 패드와 낮은 심장박동 — 스펙트럼이 낮은 쪽에서 천천히 숨 쉰다.',
    accent: ['#3b6ea8', '#8f7bff'],
  },
  {
    id: 'pop',
    name: 'Pop',
    file: 'samples/audio/pop.mp3',
    bpm: 110,
    duration: 48,
    fft: 'four-on-the-floor · 저역 펀치 + 밝은 고역',
    note: '킥·스네어·하이햇이 또렷한 8비트 팝 — 박마다 막대가 크게 튄다.',
    accent: ['#ff7bd5', '#8f7bff'],
  },
  {
    id: 'dynamic',
    name: 'Dynamic',
    file: 'samples/audio/dynamic.mp3',
    bpm: 140,
    duration: 50,
    fft: '전 대역 · 빠른 트랜지언트',
    note: '16분 아르페지오와 라이저 — 전 대역이 동시에 움직이는 가장 시원한 트랙.',
    accent: ['#3fe6d0', '#2f8bff'],
  },
];

export const SAMPLE_BACKGROUNDS: SampleBackground[] = [
  {
    id: 'nordic-night',
    name: 'Nordic Night',
    file: 'samples/backgrounds/nordic-night.jpg',
    thumb: 'samples/backgrounds/thumbs/nordic-night.jpg',
    note: '오로라가 번지는 북유럽의 밤 — 차분한 다크 배경',
    accent: ['#0b1a3a', '#2f6f8f'],
  },
  {
    id: 'aurora-sky',
    name: 'Aurora Sky',
    file: 'samples/backgrounds/aurora-sky.jpg',
    thumb: 'samples/backgrounds/thumbs/aurora-sky.jpg',
    note: '초록빛 오로라 커튼 — 비주얼라이저 색과 잘 어울린다',
    accent: ['#0f3d3a', '#3fe6d0'],
  },
  {
    id: 'sunset-coast',
    name: 'Sunset Coast',
    file: 'samples/backgrounds/sunset-coast.jpg',
    thumb: 'samples/backgrounds/thumbs/sunset-coast.jpg',
    note: '노을 지는 바다 — 따뜻한 팝·어쿠스틱에',
    accent: ['#ff9a3c', '#ff5f7e'],
  },
  {
    id: 'rainy-city',
    name: 'Rainy City',
    file: 'samples/backgrounds/rainy-city.jpg',
    thumb: 'samples/backgrounds/thumbs/rainy-city.jpg',
    note: '비 내리는 도시의 네온 — 로파이·시티팝에',
    accent: ['#1a2340', '#ff4fa3'],
  },
  {
    id: 'sakura-landscape',
    name: 'Sakura Landscape',
    file: 'samples/backgrounds/sakura-landscape.jpg',
    thumb: 'samples/backgrounds/thumbs/sakura-landscape.jpg',
    note: '벚꽃이 흩날리는 봄 언덕 — 밝고 부드러운 트랙에',
    accent: ['#ffd7e4', '#ff8fb3'],
  },
  {
    id: 'cosmic-space',
    name: 'Cosmic Space',
    file: 'samples/backgrounds/cosmic-space.jpg',
    thumb: 'samples/backgrounds/thumbs/cosmic-space.jpg',
    note: '보랏빛 성운 — 일렉트로닉·앰비언트에',
    accent: ['#2a1050', '#8f7bff'],
  },
];

export const SAMPLE_PROJECT = {
  name: 'LJÓMA Sample — Aurora',
  audioId: 'calm' as SampleAudio['id'],
  backgroundId: 'aurora-sky',
};

/** Absolute URL of a bundled sample, correct under any Vite base. */
export function sampleUrl(path: string): string {
  const base = import.meta.env.BASE_URL ?? '/';
  return `${base}${path.replace(/^\/+/, '')}`;
}

export function sampleAudioById(id: string): SampleAudio | null {
  return SAMPLE_AUDIO.find((track) => track.id === id) ?? null;
}

export function sampleBackgroundById(id: string): SampleBackground | null {
  return SAMPLE_BACKGROUNDS.find((picture) => picture.id === id) ?? null;
}

/** Downloads one sample as a `File`, so it goes through the normal import path. */
export async function fetchSampleAsFile(audio: SampleAudio): Promise<File> {
  const response = await fetch(sampleUrl(audio.file), { cache: 'force-cache' });
  if (!response.ok) throw new Error(`sample ${audio.id}: HTTP ${response.status}`);
  const blob = await response.blob();
  const fileName = `${audio.name} — LJÓMA Sample.mp3`;
  return new File([blob], fileName, { type: blob.type || 'audio/mpeg' });
}
