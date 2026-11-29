# LJÓMA RC2 — 배경 영상 렌더링·릴리스 인수인계 검증 기록 (v1.0.0-rc2)

기준선 `7d8ba06` (`feat/phase-d-release-qualification`)에서 `fix/rc2-release-closure`로 이어지는 RC2 작업의 검증 기록입니다. Phase A~D의 PASS 증거는 그대로 재사용하고, RC2에서 바뀐 범위(배경 영상 내보내기, 스키마 v3, 버전·패키징)만 새로 측정했습니다.

## 0. 판정 요약

| 항목 | 결과 | 증거 |
| --- | --- | --- |
| 배경 영상 MP4/WebM 내보내기 | **PASS** (17/17) | `downloads/ljoma-rc2-qa/qa-rc2-video-render.json` |
| 프리뷰 = 렌더 (배경 영상) | **PASS** (5/5) | `downloads/ljoma-rc2-qa/qa-rc2-video-preview.json` |
| 보안·취소·재시도·프로세스 정리 | **PASS** (10/10) | `downloads/ljoma-rc2-qa/qa-rc2-video-security.json` |
| 테스트 프로젝트 번들 | **PASS** (13파일 · 49.7 MB) | `downloads/ljoma-rc2-qa/test-project/` |
| 단위 테스트 | **162/162 통과** | `npm test` |
| 타입 검사 | 통과 (`tsc --noEmit`, `tsc -p tsconfig.companion.json`) | — |
| Studio 빌드 | 통과 (`vite build`) | `dist/` |
| 패키징 | **PASS** — `SHA256SUMS` 124항목 전부 일치, zip 15,675,833 B | `downloads/ljoma-rc2-qa/release/` |
| 패키지 실행 | **PASS** — 배포 트리에서 24초 배경 영상 프로젝트 렌더 완료(720프레임) | `downloads/ljoma-rc2-qa/release-smoke/` |
| macOS / Windows 실기 | **BLOCKED** (하드웨어 없음) | `KNOWN_LIMITATIONS.md` |
| 단일 60분 연속 렌더 | **BLOCKED** (이 컨테이너의 프로세스 5분 제한) | 스크립트: `tools/rc2/render-60min.mjs` |
| CI 워크플로 등록 | **BLOCKED** (GitHub App `workflows` 권한 없음) | `docs/ci.yml.example` |

## 1. RC2에서 바뀐 것

### 1.1 배경 영상 렌더링 (WO-RC2-01)

RC1은 배경 영상이 있는 프로젝트의 내보내기를 **명확한 오류로 차단**했습니다(`background video is not supported in MP4 export yet`). 원인은 프레임 파이프가 채워지지 않아 프레임당 8초를 기다리던 리더였습니다. RC2는 그 자리를 새로 만들었습니다.

| 결정 | 내용 |
| --- | --- |
| 프레임 소스 | `companion/src/video.ts`의 `BackgroundVideoSource` — **지속 스트리밍 FFmpeg 1개**가 `-ss`로 시작점을 잡고 `-vf fps=<렌더fps>`로 순서대로 raw RGBA를 stdout에 씁니다. |
| 프로세스 수 | 연속 구간당 1개. `-ss` 재시작은 **불연속**(루프 경계, 뒤로 점프, 0.75초 초과 점프)에서만. 프레임마다 프로세스를 만들지 않습니다. |
| 메모리 | 대기 버퍼 상한 2프레임. 파이프가 차면 `stdout.pause()`. 프레임을 디스크에 미리 풀지 않습니다. |
| 프레임 동기 | `src/core/render/videoTiming.ts`의 `videoSampleAt` 하나를 프리뷰(`<video>`)와 렌더러가 함께 씁니다. 마스터 시간 → 파일 시간 변환은 `trimStart + (t − layerStart) × playbackRate`에 루프 모듈로. **프레임 인덱스에서 직접 계산**하므로 누적 드리프트가 없습니다. |
| 루프/트림/속도 | `trimStart`, `trimEnd`(0 = 파일 끝), `playbackRate`(0.1~8). 스키마 v3로 추가, 구버전 파일은 `repairLayer`가 기본값을 채웁니다. |
| Fit/Fill/Crop | `cover`(채움·넘침 허용), `contain`(레터박스), `crop`(채우고 레이어 박스로 클립), `stretch`. |
| 영상 오디오 | 항상 `-an`. 영상 트랙 소리는 어떤 경로로도 믹스에 들어가지 않습니다. |
| 취소/정리 | `RenderRunner.abort()`가 인코더와 **디코더를 함께** 종료(SIGTERM→2초(인코더)/1초(디코더)→SIGKILL). partial 파일 삭제. |
| 보안 | `videoUrl`은 `data:` / 미디어 폴더 안의 파일 이름(또는 그 안의 절대경로)만 허용. `blob:`, `http(s):`, 경로 탈출, 폴더 밖 절대경로는 프레임을 그리기 전에 거부. FFmpeg 인자는 전부 배열로 조립(셸 문자열 없음), 픽셀 포맷·필터 그래프는 코드가 고정. |

부수적으로 잡은 결함:

| # | 증상 | 원인 / 수정 |
| --- | --- | --- |
| 1 | 배경 영상이 있으면 프레임당 readback이 4 ms → **212 ms**, RSS 1.6 GB | skia-canvas에서 같은 캔버스에 `putImageData`를 반복하면 손상이 누적됨 → 프레임마다 새 캔버스 + 이전 캔버스 `dispose()` (readback 4 ms, RSS 444 MB) |
| 2 | 스틸 렌더에서 `Cannot access .width on a disposed Canvas` | 렌더 전에 디코더를 닫던 순서 → 그린 뒤 닫도록 |
| 3 | 프리뷰가 렌더보다 **한 프레임 뒤** (0.4 s에서 0.367 s 표시) | `<video>` 시크가 프레임 경계에 정확히 걸림 → 프레임 안쪽 8 ms로 시크 |
| 4 | 트랙에 `codec`이 없으면 Studio가 하얗게 죽음 (`toUpperCase`) | `LeftPanel`이 코덱 필드를 가정 → 없으면 `audio` 표기 |

### 1.2 릴리스 인수인계 (WO-RC2-02)

- 버전 `1.0.0-rc2` 일괄 반영: `package.json`, `src/core/appInfo.ts`(About), `release/launchers/*` 4종, 패키저가 `package.json`에서 버전을 읽도록 변경.
- 인수인계 문서: `docs/CODEX_HANDOFF.md` (요구 10항목).
- 실행 스크립트: `tools/rc2/render-60min.mjs`, `tools/rc2/measure.mjs`, `tools/rc2/verify-encoders.mjs`, `tools/rc2/package-rc2.mjs`, 공용 `tools/rc2/sampler.mjs`.
- 테스트 자산 번들: `downloads/ljoma-rc2-qa/test-project/` (실제 CC0/PD 음원 4곡 + LRC + 그림 + 배경 영상 3종 + 합성 클립 4종, 13파일 49.7 MB, `SHA256SUMS`).

## 2. 배경 영상 검증 상세 (17/17)

스크립트: `tools/qa-rc2-video.mjs --stage render` · 결과: `qa-rc2-video-render.json`

측정 방법: 결과 MP4에서 프레임을 뽑아, **원본 영상에서 같은 순간의 프레임**과 PSNR을 비교합니다. 테스트 클립(`motion-720p30.mp4`, testsrc2)은 프레임 간 변화가 커서 ±1프레임만 틀려도 PSNR이 급락하므로, "그 순간의 프레임인가"를 실제로 측정합니다.

| # | 검사 | 결과 |
| --- | --- | --- |
| 1 | 이미지 배경 6초 내보내기 회귀 (Phase C 경로) | PASS — 180프레임, h264+aac, 6.000 s |
| 2 | MP4 배경 영상 12초 | PASS — 1회 디코더 시작, 360프레임 |
| 3 | 프레임 시각 정확도 (t = 1.0/3.0/5.0/7.0 s) | PASS — 36.4~37.4 dB (틀린 프레임 15.7~18.7 dB), 최소 여유 18.8 dB |
| 4 | WebM VP9 (1.5초 클립, 6초 타임라인) | PASS — 4회 시작(초기 1 + 루프 3), 180프레임 |
| 5 | WebM AV1 (8.07초) | PASS — 1회 시작 |
| 6 | 트림 3–9 s | PASS — 39.3~40.4 dB (기대 프레임과 오차 4프레임 대조 15.3~16.1 dB) |
| 7 | 재생 속도 2× | PASS — 38.8~40.4 dB |
| 8 | 재생 속도 0.5× | PASS — 40.3~41.4 dB |
| 9 | fit contain (세로 클립을 16:9에) | PASS — 좌우에 배경 노출 |
| 10 | fit cover / crop | PASS — 배경 노출 없음 |
| 11 | fit crop vs cover 경계 | PASS — crop은 레이어 박스 밖이 배경, cover는 넘침 |
| 12 | 비주얼라이저+이펙트 합성 | PASS — 이펙트 on/off 프레임 차이 PSNR 16.5 dB, 변경 76.8% |
| 13 | 루프 드리프트 (8초 클립 × 3바퀴, 24초) | PASS — 같은 위상 3프레임 모두 **32.0 dB**, 서로 동일 |
| 14 | 디코더 프로세스 수 | PASS — 24초/8초 루프에서 **3회 시작**, 프레임 720개 읽음, 0개 건너뜀 |
| 15 | 영상 오디오 미포함 | PASS — 영상 유/무 렌더의 오디오 PCM 최대차 0.00e+0 |
| 16 | 컨테이너 검증 | PASS — h264/aac, faststart, A/V 길이차 0 |

## 3. 프리뷰 = 렌더 (5/5)

스크립트: `tools/qa-rc2-video.mjs --stage preview` · 결과: `qa-rc2-video-preview.json`

Studio를 Chromium에 띄워 `window.__ljoma.renderAt`로 캔버스를 그리고, 같은 순간을 컴패니언 `still`로 뽑아 비교했습니다. 클립은 컴포지션과 같은 1920×1080 VP9이라 양쪽 모두 리샘플링이 없습니다(비교 대상이 프레임 자체가 되도록).

| 시각 | PSNR | 구조 PSNR | 변경 픽셀 |
| --- | --- | --- | --- |
| 1.2 s | 34.23 dB | 37.12 dB | 0.20 % |
| 3.4 s | 34.24 dB | 37.12 dB | 0.20 % |
| 5.1 s | 34.23 dB | 37.12 dB | 0.20 % |

대조: 비디오 레이어를 숨기면 PSNR 5.2 dB / 변경 99.7 % — 프리뷰 프레임에 실제로 영상이 들어 있습니다. Studio 콘솔 오류 0건.
스크린샷: `downloads/ljoma-rc2-qa/screenshots/preview-video-*.png`, `render-video-*.png`.

## 4. 보안·취소·재시도 (10/10)

스크립트: `tools/qa-rc2-video.mjs --stage security` · 결과: `qa-rc2-video-security.json`

| 입력 | 결과 |
| --- | --- |
| `/etc/passwd` | 거부 — `the background video "passwd" was not found in the media folder` |
| `../../../../etc/passwd` | 거부 — 동일(basename 축소 후 미디어 폴더에서 찾음) |
| `https://example.com/evil.mp4` | 거부 — `the background video URL cannot be read by the companion` |
| `blob:http://127.0.0.1/1234` | 거부 — 동일 |
| 없는 파일 | 거부 — `not-here.mp4` |

모두 **프레임을 그리기 전에** 실패하고 출력 파일을 만들지 않았습니다.

취소: API로 90초 프로젝트(배경 영상 + 비주얼라이저)를 시작하고 6초 뒤 취소 → 상태 `cancelled`, 취소 직전 FFmpeg 2개(인코더+디코더) → 취소 후 **0개**, partial 파일 없음(SIGTERM→2초/1초→SIGKILL 유예를 넘겨 확인).

재시도: 8초 프로젝트를 시작 → 2.5초 뒤 취소 → 같은 잡을 재시도(`retryOf` 기록) → 디코더를 새로 열어 **completed**, `retry-run.mp4` 생성.

## 5. 성능 (이 QA 호스트: Linux x64 · 2 vCPU · GPU 없음)

| 조건 | 결과 |
| --- | --- |
| 이미지 배경 6초 (1280×720, visualizer+text+lyrics) | 180프레임 / 5.6초 · 피크 RSS 425 MB |
| 배경 영상 8초 + 비주얼라이저 + 이펙트 스택 | 15.6초 (이펙트 끈 같은 프로젝트 10.9초) |
| 배경 영상 24초 루프 (960×540) | 720프레임, 프레임 누락 0 |
| 연속 실행 스모크 (30초, 540p, 배경 영상) | 450프레임 / 14.2초 · **1.05× 실시간** · 프로세스 트리 피크 RSS 570 MB · 평균 CPU 77 % · FFmpeg 동시 2개 |
| 24초 1080p 테스트 프로젝트 (quality small) | 720프레임, h264 1920×1080·30fps·yuv420p, aac 48 kHz 2ch, A/V 0.000 s, YouTube 패키지 5종 |

프레임당 비용(720p, 프로파일): `sources 1.08 · draw 4.41 · rgba 21.18 · pipe 6.05 ms`. `rgba`(캔버스 readback)가 배경 영상 경로에서 21 ms인 것은 큰 비트맵을 그린 프레임을 읽어내는 값이며, 캔버스 손상 누적 문제를 고친 뒤의 수치입니다(수정 전 212 ms, RSS 1.6 GB).

## 6. 재현 방법

```bash
npm run companion:build
node tools/qa-rc2-video.mjs --stage assets
node tools/qa-rc2-video.mjs --stage render
node tools/qa-rc2-video.mjs --stage security
node tools/qa-rc2-video.mjs --stage preview     # dist/ 필요: npx vite build
node tools/qa-rc2-video.mjs --stage bundle
node tools/rc2/verify-encoders.mjs
node tools/rc2/package-rc2.mjs --out /workspace/downloads/ljoma-rc2-qa
```

각 단계는 5분 이내에 끝나도록 나눠져 있고, 합쳐진 결과는 `downloads/ljoma-rc2-qa/qa-rc2-video.json`에 남습니다.

## 7. 남은 것 (BLOCKED, 코드 문제 아님)

1. **macOS / Windows 실기** — VideoToolbox / NVENC / QSV / AMF 검증과 런처 실행. `tools/rc2/verify-encoders.mjs`를 실기에서 돌려 결과 JSON을 첨부하면 됩니다.
2. **단일 60분 연속 렌더** — 이 컨테이너는 프로세스를 5분까지만 유지합니다. `tools/rc2/render-60min.mjs --minutes 60`을 제약 없는 기기에서 한 번 돌리면 됩니다.
3. **CI 워크플로** — GitHub App에 `workflows` 권한이 없어 `.github/workflows/ci.yml`을 만들 수 없습니다. `docs/ci.yml.example` → `.github/workflows/ci.yml` 절차는 `docs/CODEX_HANDOFF.md` 7절.
