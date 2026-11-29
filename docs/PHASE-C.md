# LJÓMA Phase C — Production Engine

> 제품: LJÓMA (Product ID `ljoma`) · 조직: HD2Lab
> 이 문서는 **Phase C 종료 시점에 실제로 동작하는 것**의 기록이다. 구현하지 않은 것은 구현된 것으로 쓰지 않는다.
> 브랜치: `feat/phase-c-production-engine` (base `feat/phase-b-creative-studio`, `521d4d0`)

Phase B까지의 Studio는 브라우저 안에서 장면을 편집하고 미리보기까지 만들었다. Phase C는 그 장면을 **로컬 FFmpeg로 실제 MP4 파일**로 만든다. 핵심은 새 렌더러를 만드는 것이 아니라, 계약(`docs/PHASE-C-CONTRACT.md`)이 정한 **같은 함수**(`sceneAt` / `analysisAtBuffer` / `renderFrame` / `ProjectSchema`)를 브라우저 밖에서 그대로 호출하는 것이다.

---

## 1. 구성

```
┌────────────────────────────┐         HTTP + WebSocket (127.0.0.1)        ┌──────────────────────────────┐
│  Studio (브라우저)          │  ───────────────────────────────────────▶  │  Rendering Companion (Node)   │
│  · 장면 편집 / 미리보기      │   프로젝트 JSON + Export 설정 + 음원 폴더     │  · 잡 상태머신 (C-05)          │
│  · Export 패널 (C-06)       │  ◀─── 진행률 · 로그 · 산출물 경로 ─────────  │  · 오프라인 오디오 믹스 (C-02) │
│  · renderAt = renderFrame   │                                            │  · 프레임 루프 (C-03)          │
└────────────────────────────┘                                            │  · FFmpeg 인코딩/먹싱 (C-04)   │
                                                                          │  · FFprobe 검증 (C-04)         │
                                                                          │  · YouTube 패키지 (C-07)       │
                                                                          └──────────────────────────────┘
```

- **Studio는 파일 시스템에 접근하지 않는다.** 브라우저가 할 수 없는 일(FFmpeg 실행, 파일 쓰기, 폴더 탐색)만 컴패니언이 한다.
- **컴패니언은 명령을 받지 않는다.** 받는 것은 프로젝트 JSON과 열거형(enum) 설정뿐이고, FFmpeg 인자는 `companion/src/ffmpeg.ts`의 화이트리스트 프로파일에서만 만들어진다.
- Raspberry Pi 운영 서버는 렌더링에 쓰지 않는다. 렌더링은 항상 사용자의 기기에서 돈다. (WO C-01)

### 코드 지도

| 경로 | 역할 |
| --- | --- |
| `src/core/render/sources.ts` | 프리뷰와 렌더가 **공유**하는 소스 계산: 분석 윈도, 비주얼라이저 프레임(스무딩 체인), 가사 뷰 |
| `src/core/render/tokens.ts` | `{{title}}` 등 토큰 해석 (컨트롤러에서 코어로 이동) |
| `src/core/audio/mixdown.ts` | 트림·게인·페이드·크로스페이드·정규화·블록 믹스 (C-02) |
| `src/core/render/effects.ts` | 그레인 타일을 DOM 없이 그리는 경로(`setTileCanvasFactory`) — 프리뷰/렌더 동일 |
| `companion/src/server.ts` | 루프백 HTTP+WS 서버, Origin/토큰 검증, 라우트 (C-01) |
| `companion/src/jobs.ts` | 잡 큐·상태·취소·재시도 (C-05) |
| `companion/src/render.ts` | 준비 → 믹스 → 프레임 루프 → 인코딩 → 검증 → 패키지 (C-03/04/08) |
| `companion/src/ffmpeg.ts` | 도구 탐색, 인코더 실동작 검증, 인자 생성, FFprobe 검증 |
| `companion/src/canvas.ts` | headless Skia 표면, 폰트, 이미지, 배경 영상 프레임 리더 |
| `companion/src/audio.ts` | ffmpeg 디코드, 피크 측정, 스트리밍 WAV |
| `companion/src/ytpackage.ts` | playlist/thumbnail/description/chapters/project.json (C-07) |
| `companion/src/cli.ts` | `serve` · `render` · `still` · `mix` · `fixture` · `capabilities` |

---

## 2. C-01 로컬 렌더링 런타임

**실행 방법**

```bash
npm run companion:build      # companion/dist/companion.mjs 생성 (esbuild)
npm run companion            # http://127.0.0.1:8765 에서 대기
```

Studio를 열면 Export 패널이 자동으로 페어링한다. (별도 토큰 입력 없음)

**보안 경계 (전부 코드로 강제)**

| 항목 | 구현 |
| --- | --- |
| 바인딩 | `127.0.0.1` / `::1` / `localhost` 외에는 **기동 자체를 거부**한다 (`startServer`) |
| Origin | `LJOMA_ORIGINS` 화이트리스트(기본: 로컬 5173/5177/4177 + `https://hyangdan2.github.io`)만 허용. Origin이 없는 요청(CLI/curl)은 토큰을 요구 |
| 세션 토큰 | 첫 실행 시 32바이트 난수 생성 → `~/.ljoma/companion.json` (mode 0600). 비교는 SHA-256 + `timingSafeEqual` |
| 페어링 | 허용 Origin의 페이지가 `POST /api/pair`로 한 번 받아간다. 그 외에는 401 |
| 임의 명령 | 요청 본문은 `ExportRequest` 스키마로만 해석. 파일 경로는 `isWritableOutputPath`(허용 루트 + 절대경로 + 시스템 경로 거부), 파일명은 `isSafeFileName` |
| 경로 탈출 | `/api/jobs/:id/file/:name`은 **그 잡이 실제로 만든 파일**만 내려준다 |
| 요청 크기 | JSON 본문 96 MB 상한 |

**도구 탐색** — `FFMPEG`/`FFPROBE` 환경변수 → `PATH` → macOS/Windows/Linux 일반 설치 경로 → 저장소 내 `.tools/ffmpeg`. 어느 것도 없으면 잡을 만들지 않고 명확한 오류를 돌려준다.

**macOS / Windows 지원 설계** — 경로는 `node:path`로만 다루고, 프로세스 종료는 SIGTERM→(3초)→SIGKILL(Windows에서는 `child.kill()`이 TerminateProcess로 동작), 임시 파일은 사용자 홈 아래 `LJOMA_TEMP_DIR`(기본 `./.ljoma-tmp`)에 잡별 폴더로 만들고 `finally`에서 지운다. 인코더 후보는 플랫폼별로 VideoToolbox(darwin)·NVENC(win/linux)·QSV(win/linux)·AMF(win)·libx264(전부)를 시도한다.

---

## 3. C-02 오프라인 오디오

재생(AudioContext)과 완전히 분리된 경로다.

```
원본 파일 ──ffmpeg -f f32le -ar 48000 -ac 2──▶ 채널별 Float32Array (한 곡씩)
   │                                              │
   │  volumedetect → peak                         │  trim/gain/fade/xfade = core gainAt (프리뷰와 동일 함수)
   ▼                                              ▼
정규화 계수 ─────────────────────────▶  renderMix()  ── 48,000프레임 블록 ──▶ WavWriter (스트리밍)
                                          │
                                          └── 동시에 같은 샘플을 FFT 분석에 사용
```

- **메모리**: 한 번에 최대 3곡의 PCM만 들고 있다(`MediaLibrary` LRU). 60분 재생목록도 전체를 RAM에 올리지 않는다. 실측 피크 RSS는 30분 렌더에서 309 MB.
- **정규화**: `volumedetect`의 `max_volume`으로 곡별 피크를 재고 `-1 dBFS` 목표로 계수를 만든다(0.25~4배 제한). 프리뷰의 `normalizationFactors`와 같은 규칙.
- **믹스 곡선**: 트림 시작/끝, `volume`, `fadeIn/Out`, 크로스페이드는 `src/core/audio/gains.ts`의 `gainAt` 하나로 계산한다. 프리뷰의 Web Audio 스케줄과 **같은 함수**이므로 내보낸 크로스페이드는 편집실에서 들은 그 크로스페이드다.
- **FFT 분석 기준**: `sources.ts`의 `analysisAtTimeline`이 그 순간 들리는 모든 클립의 샘플을 합쳐(클립 게인 제외) 윈도를 만든다. 크로스페이드 구간에서는 두 곡이 더해진 실제 믹스 신호를 분석한다. 프리뷰도 같은 함수를 호출한다(컨트롤러 `offlineFrameAt` 수정).
- **SONA 원본 불변**: 원본 파일은 읽기만 하고, 프로젝트 JSON에도 오디오 바이트를 넣지 않는다.

**장시간 파일 한계** — QA 환경은 프로세스당 파일 512 MB 제한이 있어 60분 f32 WAV(1.4 GB)를 만들 수 없다. 그래서 `mix --from/--to`로 구간 믹스를 만들고, 렌더는 `--mix` + `--mix-from`으로 그 구간을 재사용한다. 검증: 재사용 믹스가 요청 구간보다 짧으면 **인코딩을 시작하기 전에** `bad-mix`로 거부한다.

---

## 4. C-03 결정론적 프레임

```ts
const time = frameIndex / fps;                                  // wall clock 없음
const sources = frameSourcesAt(project, timeline, lookup, lrc, time, previousFrame);
composer.draw({ project, time, duration, ...sources, artwork, background, backgroundVideo });
const rgba = composer.rgba();                                    // raw RGBA
await writeChunk(ffmpeg.stdin, rgba);                            // backpressure
```

- `renderFrame`은 Phase B 그대로다. 새 렌더 경로를 만들지 않았다.
- **해상도 독립**: 컴포지션은 1080p 기준(`compOf(aspect)`)이고, 출력이 1440p/4K면 `ctx.setTransform(scale)`로 같은 장면을 벡터로 다시 그린다. 비율이 다르면(fit/fill/crop) 컴포지션 크기로 그린 뒤 합성한다.
- **배경 영상**: RC2에서 `companion/src/video.ts`의 `BackgroundVideoSource`로 대체됐다. 지속 FFmpeg 1개가 `-ss` 후 `-vf fps=<렌더fps>`로 raw RGBA를 stdout에 쓰고, 대기 버퍼는 2프레임으로 제한된다. 트림·재생 속도·루프는 `src/core/render/videoTiming.ts`가 프리뷰와 공유한다(`docs/QA-RC2.md`).
- **그레인**: Phase B의 `document.createElement('canvas')` 의존을 없애고 `OffscreenCanvas` 또는 주입된 타일 공장(컴패니언은 Skia 캔버스)을 쓴다. 이제 워커에서도, headless에서도 같은 그레인이 나온다 (B-P2-08 해소).
- **메모리**: 한 프레임(8.3 MB RGBA)만 들고 있다. FFmpeg stdin이 `false`를 돌려주면 `drain`까지 멈춘다. 전체 프레임을 디스크/메모리에 쌓지 않는다.

---

## 5. C-04 인코딩 / 먹싱

- **프로파일**: 1920×1080 / 2560×1440 / 3840×2160, 16:9 · 9:16 · 1:1, 24/30/60 fps, H.264 + AAC + MP4 `+faststart`, 기본 1080p30.
- **인코더 선택**: `-encoders` 목록은 "존재"일 뿐 증거가 아니다. 후보마다 **320×240 테스트 패턴을 실제로 인코딩하고 FFprobe로 읽어** 검증한다(`verifyEncoder`). 검증된 것만 잡에 쓸 수 있다. `auto`는 검증된 하드웨어 → libx264 순.
- **폴백**: 인코딩이 0프레임에서 실패하면 검증된 소프트웨어 인코더로 **한 번** 재시도하고, 그 사실을 잡 로그·결과에 남긴다.
- **품질**: libx264 `high=CRF18 / standard=CRF21 / small=CRF25`(veryfast, high/standard), 하드웨어는 해상도·fps 기반 비트레이트(1.5~60 Mbps).
- **검증**: 완료 전 반드시 FFprobe로 해상도·fps·코덱·픽셀포맷·길이·오디오 스트림·`moov` 위치를 확인한다. 하나라도 어긋나면 산출물을 **삭제하고 Failed**로 끝낸다. `.partial.mp4`는 실패/취소 시 지운다.

---

## 6. C-05 잡 관리

```
pending → preparing → rendering → encoding → finalizing → completed
                                     └──────── failed / cancelled
```

- 진행률: 프레임 수, 현재 fps, 남은 시간, 출력 바이트, 피크 RSS, FFmpeg의 마지막 상태 줄.
- 취소: SIGTERM → 3초 → SIGKILL, 임시 파일과 partial 삭제, 상태 `cancelled`.
- 재시도: 실패/취소된 잡만. 원본 요청을 그대로 새 잡으로 만든다(`retryOf` 기록).
- 중복 방지: 컴패니언은 한 번에 한 잡(`LJOMA_MAX_JOBS`), Studio는 진행 중인 잡이 있으면 시작 버튼을 잠근다. 같은 파일명으로 동시에 쓰지 않는다.
- Studio UI는 블로킹되지 않는다: 렌더는 별도 프로세스, UI는 WS + 2.5초 폴링으로 갱신.

---

## 7. C-06 Export UI

상단 `Export` → 패널. 항목: 컴패니언 연결/인코더 상태, 음원 원본 폴더(확인 시 `n/m 파일`), 출력 폴더(컴패니언 폴더 탐색), 파일 이름, 6개 프리셋, 해상도/fps/품질/인코더/화면비 정책(Fit/Fill/Crop), 오디오(AAC 비트레이트), 예상 크기, YouTube 패키지 ON/OFF, 썸네일 시점, 설명/저작권, 잡 목록(진행률·취소·재시도·산출물 다운로드).

- 프리셋: YouTube Standard 1080p30 · High Quality 1440p30 · 4K 2160p30 · Shorts 1080×1920 · Social Square 1080×1080 · Custom.
- 브라우저는 디스크를 볼 수 없으므로 폴더는 입력하거나 컴패니언의 폴더 탐색(`/api/dirs`, 허용 루트만)으로 고른다.
- 설정은 localStorage에 남고, 프로젝트 비율에 맞는 프리셋이 기본값이다.

---

## 8. C-07 YouTube 패키지

| 파일 | 내용 |
| --- | --- |
| `playlist.mp4` | 렌더 결과와 같은 바이트(가능하면 하드링크) |
| `thumbnail.jpg` | 1280×720 JPEG. 지정 시점(기본 25%, 최대 5초) 프레임을 같은 렌더 경로로 그림 |
| `description.txt` | 제목, (선택)설명, TRACKS(트림 구간 포함), CHAPTERS, 길이/해상도, CREDITS |
| `chapters.txt` | 타임라인 마커. **정책**: 새 곡이 들리기 시작하는 크로스페이드 시작점이 챕터 시작. 첫 챕터는 강제로 `00:00`, 초 단위 중복은 병합, 내림차순이면 1초 뒤로 밀어 오름차순 보장 |
| `project.json` | 그 렌더에 쓰인 프로젝트 그대로 |

YouTube 계정 연동·자동 업로드는 하지 않는다(WO 범위 밖).

---

## 9. C-08 장시간 성능 (요약)

측정치는 [`docs/QA-PHASE-C.md`](./QA-PHASE-C.md)에 표로 있다. 요약:

- 30초 스모크(그레인 포함 풀 신: 28 fps), 4분 연속 안정성(43.3 fps, RSS 219 MB 유지), 30분 베이스라인(54,000프레임, 평균 41.0 fps, 피크 309 MB), 60분 수용(108,000프레임).
- 병목은 GPU 없는 2 vCPU에서의 Skia 래스터(프레임당 ~16 ms)와 libx264 인코딩이다. 프레임당 비용 프로파일: `sources 0.85 · draw 1.36 · rgba 16.7 · pipe 3.9 ms`.
- **QA 세션 제약**: 이 환경은 한 프로세스가 5분 넘게 살 수 없고 파일 하나가 512 MB를 넘을 수 없다. 그래서 30/60분은 **연속 5분 구간 6개/12개**로 렌더해 합쳤다. 각 구간은 준비→믹스→렌더→인코딩→검증을 모두 수행한 실제 렌더다. 단일 프로세스 60분 연속 실행은 이 환경에서 관측할 수 없으므로 그렇게 주장하지 않는다. 사용자 기기(8코어 이상 + VideoToolbox/NVENC)에서는 훨씬 빠르다.

---

## 10. C-09 프리뷰 / 렌더 일치

같은 순간을 두 번 그려 비교한다: 브라우저의 `controller.renderAt`(프리뷰가 쓰는 그 함수) vs 컴패니언의 `renderFile`. 8개 템플릿 + 8개 비주얼라이저 프리셋 + 대표 타임스탬프.

**허용 오차 (문서화)**

| 비교 | 기준 | 실측 |
| --- | --- | --- |
| 전체 프레임 | 구조 PSNR ≥ 29 dB, 다른 픽셀 ≤ 2 % | 29.6~33.7 dB · 0.57~1.69 % |
| 대조군: 배경만 | 구조 PSNR ≥ 48 dB | 54.8 dB |
| 대조군: 텍스트 숨김 | 구조 PSNR ≥ 38 dB | 40.0 dB |
| 대조군: 비주얼라이저 숨김 | 구조 PSNR ≥ 35 dB | 35.4 dB |
| 인코딩된 MP4 프레임 vs 렌더 스틸 | PSNR ≥ 28 dB | 34.6 dB |

차이는 **글자 가장자리와 소프트 글로우**에 집중된다(두 Skia 빌드의 힌팅/AA 차이). 레이어 위치·회전·z순서·불투명도·키프레임·배경·효과는 대조군이 보여주듯 사실상 동일하다. 자세한 표와 이미지 경로는 QA 문서에 있다.

---

## 11. C-10 통합 QA

`tools/qa-phase-c.mjs`가 실제 브라우저 + 실제 컴패니언 + 실제 FFmpeg으로 돌린다(34개 체크): 프로젝트 열기·음원 재연결, 페어링, 음원 폴더 확인, 챕터, Export 실행, 컨테이너/길이/A/V/프레임 수/썸네일/챕터/설명/프로젝트 검증, 취소(부분 파일 없음), 누락 음원 실패, 재시도, 중복 실행 방지, 콘솔 오류 없음.

---

## 12. 실행

```bash
npm run build                 # tsc --noEmit && vite build
npm test                      # vitest (신규: mixdown / render-sources / export-pipeline)
npm run companion:build       # 컴패니언 번들
npm run companion             # 로컬 렌더 서버
npm run render -- --project p.ljoma.json --media ./songs --out ./out --package
node companion/dist/companion.mjs still   --project p.ljoma.json --media ./songs --time 12 --out f.png
node companion/dist/companion.mjs mix     --project p.ljoma.json --media ./songs --out mix.wav
node companion/dist/companion.mjs fixture --out ./fixtures --tracks 3 --seconds 24
node companion/dist/companion.mjs capabilities
npm run qa:phase-c -- --stage main|edge
npm run qa:phase-c:consistency
npm run qa:phase-c:performance -- --stage setup|smoke|stability|baseline|accept|concat
```
