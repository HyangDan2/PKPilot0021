# Phase C 연계 계약 — Scene(t) · AudioAnalysis(t) · RenderFrame(t) · ProjectSchema

> 이 문서는 **Phase B 시점에 실제로 구현된 함수**를 Phase C(FFmpeg 오프라인 렌더러)가 그대로 호출하기 위한 계약이다.
> 여기에 없는 함수는 계약이 아니며, Phase C는 새 렌더 경로를 만들지 않는다.

## 0. 불변식 (invariants)

1. **순수성** — `src/core/**`의 렌더·분석 경로는 React, DOM 이벤트, `AudioContext` 상태를 읽지 않는다. 입력은 `ProjectState`, `t`, 디코딩된 샘플, `CanvasRenderingContext2D`(또는 `OffscreenCanvasRenderingContext2D`)뿐이다.
2. **결정론** — 같은 프로젝트 · 같은 `t` · 같은 `seed`는 항상 같은 픽셀과 같은 분석값을 만든다. 난수는 `mulberry32`/`unit(seed, index, salt)`만 사용하며 `Math.random()`은 효과 경로에 없다.
3. **해상도 독립** — 레이어 기하와 효과는 컴포지션 비율(0…1) 또는 컴포지션 픽셀 기준으로 계산된다. 1920×1080으로 만든 장면을 3840×2160 캔버스에 그려도 같은 구도가 나온다(폰트 크기·효과 두께는 컴포지션 픽셀 기준).
4. **미리보기 = 렌더** — Preview 캔버스도 `renderFrame`을 호출한다. Phase C가 다른 경로를 쓰면 계약 위반이다.
5. **직렬화 안전** — `ProjectState`에는 `File`, `AudioBuffer`, Blob URL이 들어가지 않는다. 배경 이미지·영상은 데이터 URL로 저장된다.

## 1. Scene(t)

```ts
// src/core/render/frame.ts
export function sceneAt(
  project: Pick<ProjectState, 'aspect' | 'layers'>,
  time: number,
  duration: number,
): SceneSnapshot;

export interface SceneSnapshot {
  time: number;
  comp: CompSize;          // { width, height } — aspect에서 유도
  duration: number;
  layers: Layer[];         // 모든 레이어, transform에 키프레임이 접힌 상태
  activeLayers: Layer[];   // visible && 시간 구간 안, painter order(z 오름차순)
}
```

- 키프레임 평가: `src/core/scene/animation.ts`의 `evaluateTransform(layer, time)`.
  - 프레임 이전 구간은 첫 프레임 값, 마지막 이후는 마지막 값으로 유지된다.
  - 구간 보간은 **출발 키프레임의 `easing`** 을 쓴다(`linear` / `ease-in-out` = smoothstep).
  - `rotation`은 `(-180, 180]`로 정규화된다.
- 레이어 수명: `layer.end > layer.start`면 `[start, end)`, 아니면 영상 전체.
- `activeLayers`는 렌더 순서(아래→위)이며, `type`별 그리기는 `src/core/render/scene.ts`가 담당한다.
- 텍스트 토큰(`{{title}}` 등)은 `resolveTokens`로 Scene 단계에서 해석된다(토큰 표는 `StudioController.tokensAt`).

## 2. AudioAnalysis(t)

```ts
// src/core/audio/analysis.ts
export interface AudioAnalysis {
  time: number;
  rms: number;       // 0…1, 분석 윈도 RMS
  energy: number;    // 0…1, 시각화 레벨(rms × 2.4, clamp)
  bass: number;      // 0…1, 250 Hz 미만
  mid: number;       // 0…1, 250 Hz – 4 kHz
  treble: number;    // 0…1, 4 kHz 이상
  bassPulse: number; // 0…1, 저음 펄스(리액티브 줌 입력)
  beat: number;      // 0…1, 피크 기반 트랜지언트
  bands: number[];   // 8개 로그 밴드, 0…1
  progress: number;  // 0…1, 영상 내 위치
}

export function analysisFromFrame(frame: VisualizerFrame, time: number, progress: number): AudioAnalysis;
export function analysisAt(source: AnalysisSource, config: VisualizerConfig, time: number, progress: number): AudioAnalysis;
export function analysisAtBuffer(buffer: AudioBuffer, config: VisualizerConfig, time: number, progress: number, fftSize?): AudioAnalysis;
```

- 스펙트럼 원천: `windowSpectrum` (`src/core/visualizer/fft.ts`) — Hann 윈도 + radix-2 FFT, −90…0 dB → 0…1.
- **Phase C는 `analysisAtBuffer`(또는 동일 샘플 배열 경로)만 쓴다.** 라이브 `AnalyserNode`(`analyzeAnalyser`)는 미리보기 전용이며, 무음/서스펜드 시 폴백으로 샘플 FFT가 쓰인다.
- 밴드 경계는 `barRanges`가 로그 스케일로 계산하며 `barCount`(8…256)를 따른다.
- 비트/펄스는 프레임 값에서 유도되므로 같은 샘플·같은 `t`면 항상 같다.
- 시각화의 `smoothing`은 **시간 축 상태**다. 미리보기는 rAF마다 `smoothFrame`을 이어 붙인다. 오프라인 렌더는 프레임을 순서대로(0부터 `1/fps` 간격) `buildFrame → smoothFrame` 체인으로 평가해야 미리보기와 같아진다(순서가 고정되므로 결정론은 유지). 프레임 독립 렌더가 필요하면 `smoothing: 0`으로 렌더한다(그 경우 미리보기와 다를 수 있음을 결과물에 명시).

## 3. RenderFrame(t)

```ts
// src/core/render/frame.ts
export interface RenderFrameRequest {
  project: ProjectState;
  time: number;
  duration?: number;
  visualizer: VisualizerFrame | null;
  lyrics: LyricsView | null;
  tokens: Record<string, string>;
  artwork: CanvasImageSource | null;
  background: CanvasImageSource | null;
  backgroundVideo: CanvasImageSource | null;
  analysis: AudioAnalysis;
}
export function renderFrame(ctx: CanvasRenderingContext2D, request: RenderFrameRequest): SceneSnapshot;
```

- `ctx`는 `CanvasRenderingContext2D` 또는 `OffscreenCanvasRenderingContext2D`(구조적으로 동일)를 받는다. `document`가 없는 워커에서도 그레인 패턴만 건너뛰고 나머지는 동작한다.
- 그리기 순서(`src/core/render/scene.ts`):
  1. 단색 베이스(`#05060d`)
  2. 카메라 변환 — `cameraAt(effects, comp, duration, t, analysis.bassPulse)`: Ken Burns(줌·팬) + 리액티브 줌
  3. 레이어 z 순서: background-image / background-video → artwork → visualizer → text → lyrics
  4. 효과 오버레이(`drawEffects`): rain → snow → particles → film grain → vignette → glow
- 결정론 요소:
  - 입자 위치는 `fract(y0 + t·speed/H)` 형태의 해석적 함수다. 프레임을 건너뛰어 렌더해도 같은 `t`에서 같은 위치가 나온다.
  - 그레인은 `grainTile(seed, 96)`로 만든 타일을 `floor(t·30)` 오프셋으로 반복한다.
  - 시드 변경은 `ProjectState.effects.seed` 하나뿐이다.
- 오디오 반응 효과는 `analysis.bassPulse`만 쓴다(랜덤 없음).
- LRC: `LyricsView`(`src/core/render/lyrics.ts`)가 현재 줄, 줄 내 진행률, 다음 줄까지 남은 시간을 제공한다. `fade`/`scroll` 전환과 전후 줄 페이드가 모두 `t`의 함수다.
- 배경 영상: 미리보기는 `ensureVideo/syncVideo`(`src/core/render/video.ts`)로 오디오 마스터 클럭에 맞춘 `<video>`를 그린다. **Phase C는 해당 시점의 프레임을 FFmpeg로 추출해 `backgroundVideo`로 넘긴다.** 같은 프레임 인덱스면 같은 그림이므로 계약이 유지된다.

### Phase C 렌더 루프 (권장 형태)

```ts
const scene = sceneAt(project, t, duration);          // 계약 1
const analysis = analysisAtBuffer(buffer, config, t, t / duration); // 계약 2
const frame = await extractVideoFrame(videoUrl, t);   // 배경 영상이 있을 때
renderFrame(offscreenCtx, {
  project, time: t, duration,
  visualizer, lyrics, tokens,
  artwork: artworkBitmap,
  background: backgroundBitmap,
  backgroundVideo: frame,
  analysis,
});                                                    // 계약 3
// offscreenCtx.getImageData → FFmpeg rawvideo 파이프
```

- `visualizer`/`lyrics`/`tokens`는 `StudioController`의 `frameAt`·`lyricsViewAt`·`tokensAt`과 동일한 규칙으로 계산한다. 컨트롤러를 워커에서 쓸 수 없다면 `buildFrame` + `lyricsView` + `tokensAt`의 순수 부분을 복제하지 말고 `core`로 옮겨 공유한다(OPS Backlog).
- 프레임레이트는 `project.fps`(24/30/60), 컴포지션은 `project.aspect`(16:9/9:16/1:1, 1080p 기준)이다.

## 4. ProjectSchema

```ts
// src/core/project/types.ts
export const PROJECT_SCHEMA_VERSION = 2;
export interface ProjectState {
  schemaVersion: 2;
  id: string;
  name: string;
  aspect: AspectId;
  fps: 24 | 30 | 60;
  normalize: boolean;
  tracks: TrackClip[];
  layers: Layer[];
  effects: EffectsConfig;
  templateId: string | null;
  createdAt: number;
  updatedAt: number;
  upstream?: { repo: string; sha: string };
}
export function serializeProject(project: ProjectState): string;
export function parseProject(raw: string): ParseReport;
```

- 파일 확장자: `.ljoma.json` (JSON, UTF-8).
- 버전 규칙: `src/core/project/migrations.ts`
  - `v1` (Phase A): 트랙 + 5개 레이어, 효과/키프레임 없음.
  - `v2` (Phase B): `effects`, 레이어 `animation`, 배경 영상 레이어, 확장 타이포/가사 스타일, `templateId`.
  - 현재 빌드보다 **높은** 버전은 반드시 거부한다(`unsupported schema version`). 반쯤 읽지 않는다.
  - 새 필드는 항상 `repairLayer`/`repairEffects`에서 기본값으로 보정된다.
- 자산 참조: 오디오는 파일명(`TrackClip.fileName`)으로 재연결(`relinkFiles`), 배경 이미지·영상은 데이터 URL. Phase C는 `videoUrl`이 데이터 URL이면 디코딩해 임시 파일로 쓰고, 프로젝트 JSON에는 원본 참조를 유지한다.
- 프로젝트 JSON에는 **오디오 바이트가 없다**. 렌더 CLI는 `--media` 디렉터리에서 파일명으로 원본을 찾는다.

## 5. Phase C 시작 체크리스트

- [ ] `sceneAt`/`renderFrame`이 워커(OffscreenCanvas)에서 동작하는지 확인 (그레인 패턴만 DOM 의존).
- [ ] `analysisAtBuffer`를 프레임별로 호출할 때의 성능 측정(FFT 캐시는 호출자가 관리).
- [ ] `smoothing` 처리 방침 확정(순차 체인 vs 0).
- [ ] 배경 영상 프레임 추출 경로(FFmpeg `-ss` 정확도, VP9/H.264) 검증.
- [ ] 렌더 결과의 1프레임을 미리보기 캔버스와 픽셀 비교(허용 오차 문서화).
- [ ] `schemaVersion` 마이그레이션 v3가 필요해지면 `SCHEMA_CHANGELOG`에 추가.
