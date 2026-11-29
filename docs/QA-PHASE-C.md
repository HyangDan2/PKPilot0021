# LJÓMA Phase C — QA 기록

> 이 문서의 모든 숫자는 **이 저장소의 코드를 이 QA 환경에서 실제로 실행해 얻은 값**이다. 실행하지 않은 것은 적지 않았다.
> QA 환경: Linux x64 · **2 vCPU** · GPU 없음(/dev/dri 없음) · Node 22.11 · Chromium 1254(Playwright) · FFmpeg 7.0.2-static(libx264, soxr)
> 산출물 루트: `/workspace/downloads/ljoma-phase-c-qa/`

## 0. 요약

| 항목 | 결과 |
| --- | --- |
| 필수 테스트 | `tsc --noEmit` 통과 · `vitest` **145 통과** · `vite build` 통과 · `upstream:verify` 통과 |
| 통합 QA (C-10) | **34/34** 통과 |
| 프리뷰/렌더 일치 (C-09) | **26/26** 통과 (8 템플릿 · 8 비주얼라이저 · 5 타임스탬프 · 3 대조군 · 인코딩 프레임) |
| 30분 베이스라인 | 54,000프레임 · 1800.00s · 평균 **41.0 fps** · 피크 **309 MB** |
| 60분 수용 | 108,000프레임 · 3600.00s · 평균 **39.1 fps** · 피크 **321 MB** · A/V 차이 **0 ms** |
| 하드웨어 인코더 | 이 환경에서 **libx264만 실검증**. VideoToolbox/AMF는 플랫폼 불가, NVENC/QSV는 이 FFmpeg 빌드에 미포함 |
| CI | **미실행** (GitHub App `workflows` 권한 없음 — `docs/BACKLOG.md` OPS-01) |

## 1. 환경 제약 (측정에 영향을 준 사실)

1. **FFmpeg 미설치** — 저장소에는 바이너리가 없고, 이 환경에도 없었다. FFmpeg 7.0.2 static 빌드를 `/workspace/.tools/ffmpeg`에 두고 측정했다. 코드는 `FFMPEG` 환경변수 → PATH → 일반 설치 경로 순으로 찾으므로, 사용자 기기에는 시스템 FFmpeg를 쓰면 된다.
2. **2 vCPU / GPU 없음** — 렌더 처리량의 상한이 여기서 결정된다. 프레임당 비용(프로파일, 1080p30 NÓTT 장면):
   `sources 0.85 ms · draw 1.36 ms · rgba(Skia 래스터+읽기) 16.7 ms · FFmpeg 파이프 3.9 ms` ≈ 23 ms/frame.
3. **프로세스 수명 5분 / 파일 512 MB** — QA 세션이 백그라운드 프로세스를 유지하지 못하고, 한 프로세스는 5분, 파일 하나는 512 MB를 넘을 수 없다(`ulimit -f 1048576`).
   - 그래서 30분/60분 렌더는 **연속 5분 구간**으로 나눠 실행하고 합쳤다(각 구간은 준비→믹스→렌더→인코딩→검증을 전부 수행).
   - 그래서 60분 f32 믹스(1.4 GB) 대신 **구간별 믹스**를 만들고, 조인은 PCM을 한 번에 AAC로 인코딩한다.
   - 단일 프로세스로 60분을 연속 실행한 측정은 **하지 않았다**(할 수 없다). 그렇게 주장하지 않는다.

## 2. 하드웨어 인코더 검증 (C-04)

`ljoma-companion capabilities`가 후보마다 320×240 테스트 패턴을 **실제로 인코딩하고 FFprobe로 되읽어** 판정한 결과:

| 인코더 | 이 빌드에 포함 | 실검증 | 판정 |
| --- | --- | --- | --- |
| `h264_videotoolbox` (Apple) | ✕ | ✕ | Linux — 해당 없음 |
| `h264_nvenc` (NVIDIA) | ✕ | ✕ | 이 FFmpeg 빌드에 미포함 |
| `h264_qsv` (Intel) | ✕ | ✕ | 이 FFmpeg 빌드에 미포함 |
| `h264_amf` (AMD) | ✕ | ✕ | Linux — 해당 없음 |
| `libx264` | ✓ | **✓** (`h264 320x240 30/1`) | 사용 |

`auto`는 검증된 하드웨어가 없으므로 libx264를 쓴다. macOS/Windows 실기 결과는 Backlog `C-P1-01`(코드 변경 없이 재측정만 하면 된다).

## 3. 렌더 성능 (C-08)

프로파일: **1920×1080 · 30 fps · H.264(libx264, CRF 21, veryfast) + AAC 192 kbps · MP4 +faststart**
콘텐츠: 22곡 재생목록(총 62분)에서 만든 프로젝트, NÓTT 템플릿. 장시간 실행은 그레인을 끈 동일 프로젝트(아래 표에 표시).

| 테스트 | 구성 | 프레임 | 길이 | 총 시간 | 평균 fps | 피크 RSS | 출력 | A/V 길이차 | CPU |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30초 스모크 | 1곡 · 그레인 포함(풀 신) | 900 | 30.00s | 32.1s | 28.1 | 281 MB | 2.5 MB | 0.000s | 34% |
| 파이프라인 안정성 | 1곡 · 4분 연속(그레인 포함) | 7,200 | 240.00s | 166.2s | 43.3 | 219 MB | 10.4 MB | 0.000s | 40% |
| **30분 베이스라인** | 11곡 · 5분×6구간(그레인 off) | 54,000 | 1800.00s | 1,316.5s | **41.0** | **309 MB** | 86.2 MB | 0.000s | 78%* |
| **60분 수용** | 22곡 · 5분×12구간(그레인 off) | 108,000 | 3600.00s | 2,759.7s | **39.1** | **321 MB** | 173.4 MB | 0.000s | 75%* |

\* CPU는 프로세스 CPU 시간 / 전체 시간 × vCPU 2 기준. 인코딩은 별도 FFmpeg 프로세스라 프로세스 지표에는 렌더 쪽만 잡힌다.

- **메모리**: 프레임 수가 20배 늘어도 피크 RSS는 219 → 321 MB로 완만하다(프레임을 쌓지 않고 1프레임만 들고 파이프에 쓰기 때문).
- **임시 디스크**: 렌더 중 최대 204 MB(구간 믹스 115 MB + partial MP4). 60분 전체를 임시로 쌓지 않는다.
- **구간별 편차**: 34.6 ~ 42.4 fps. 같은 장비에서 다른 작업(브라우저 QA)과 겹칠 때 낮아졌다.
- **60분 처리량 해석**: 2 vCPU에서 60분 영상을 46분에 만든다(약 1.3배 실시간). 8코어 이상 + 하드웨어 인코더가 있는 사용자 기기에서는 크게 빨라진다(코드는 `auto`로 그 인코더를 자동 선택).

산출물:
- 30분: `/workspace/downloads/ljoma-phase-c-qa/performance/baseline-30min-joined.mp4` (86.2 MB)
- 60분: `/workspace/downloads/ljoma-phase-c-qa/performance/accept-60min-joined.mp4` (173.4 MB)
- 30초: `/workspace/downloads/ljoma-phase-c-qa/perf-smoke-30s/smoke-30s.mp4`
- 구간 원본: `performance/../perf-baseline-30min/part01..06.mp4`, `perf-accept-60min/part01..12.mp4`

**FFprobe (60분 수용 파일)**

```
format: duration 3600.000000, size 173387002
video : h264 1920x1080 30/1 yuv420p, 108000 frames, start_time 0
audio : aac 48000 Hz 2ch, duration 3600.000000
A/V duration difference: 0.000 s
```

## 4. A/V 싱크 (C-10 — 길이 차이와 별개 측정)

기존 음악 픽스처는 주기적 트레몰로라 상호상관이 모호하다. 그래서 **250 ms 간격 클릭 트랙**을 만들어 측정했다(`tools/qa-sync-click.mjs`).

| 측정 대상 | 결과 |
| --- | --- |
| 단일 구간 렌더(8s × 3구간, 각각 시작 오프셋 0/8/16s) | **0.00 ms**, 편차 0.00 ms (구간마다 8회 클릭 비교) |
| 3구간 조인(구간 믹스 PCM → AAC 1회 인코딩) | 머리 **0 ms**, 꼬리 **0 ms**, 드리프트 **0 ms** |
| 30분 조인 파일 (머리 / 1690s 지점) | **0 ms / 0 ms** |
| 60분 조인 파일 (머리 / 3590s 지점) | **0 ms / 0 ms** |

**발견과 수정**: `-f concat -c copy`로 조인하면 경계마다 AAC 프라이밍 1프레임(21.3 ms)이 누적되어 3구간에서 64 ms 드리프트가 났다. 조인 방식을 **비디오 패킷 복사 + 구간 믹스 PCM을 한 번에 AAC 인코딩**으로 바꿔 0 ms가 됐다(`tools/concat-segments.mjs`, 근거는 코드 주석에도 남겼다).

## 5. 프리뷰 / 렌더 일치 (C-09)

같은 순간을 ① 브라우저의 `StudioController.renderAt`(미리보기가 쓰는 그 함수)과 ② 컴패니언의 `renderFrame`(headless Skia)으로 각각 1920×1080 PNG로 그려 비교했다.

**허용 오차와 실측**

| 비교군 | 기준 | 실측 범위 | 결과 |
| --- | --- | --- | --- |
| 대표 타임스탬프 5개 (1.0 / 9.5 / 21.4 / 33.2 / 41.8s) | 구조 PSNR ≥ 29 dB, 변경 픽셀 ≤ 2 % | 29.03 ~ 34.60 dB · 0.59 ~ 0.98 % | 통과 |
| Phase B 템플릿 8종 (9.5s) | 동일 | 29.62 ~ 37.14 dB · 0.57 ~ 1.69 % | 통과 |
| 비주얼라이저 프리셋 8종 (9.5s) | 동일 | 33.13 ~ 35.36 dB · 0.62 ~ 1.09 % | 통과 |
| 대조군: 배경만(나머지 숨김) | ≥ 48 dB | **54.77 dB · 0.00 %** | 통과 |
| 대조군: 텍스트/가사 숨김 | ≥ 38 dB | **40.04 dB · 0.26 %** | 통과 |
| 대조군: 비주얼라이저 숨김 | ≥ 35 dB | **35.36 dB · 0.62 %** | 통과 |
| 인코딩된 MP4 프레임(12s) vs 렌더 스틸 | ≥ 28 dB | **34.64 dB** | 통과 |

**해석**: 프레임 전체의 차이는 **글자 가장자리와 소프트 글로우**에 집중된다(Chromium의 Skia와 skia-canvas의 폰트 힌팅/AA 차이). 대조군이 보여주듯 레이어 위치·회전·z순서·불투명도·키프레임·배경 그라디언트·효과는 사실상 동일하다. 구조 PSNR은 1픽셀 상자 블러 후 값으로, 배치가 어긋나면 급격히 떨어진다.

비교 이미지: `consistency/` (`t9_5.png` vs `t9_5-render.png`, `template-nott.png` vs `template-nott-render.png`, `viz-orbit*.png`, `control-*`).

**이 과정에서 고친 실제 결함**: 템플릿 `moda`가 프리뷰와 16 %나 달랐던 원인은 Phase B의 그레인이 `document.createElement('canvas')`에 의존해 headless에서 **아예 생략**되던 것이었다. `src/core/render/effects.ts`에 타일 캔버스 공장을 넣어 해소했다(B-P2-08). 수정 후 `moda`는 0.65 %로 떨어졌다.

## 6. 통합 QA (C-10)

`tools/qa-phase-c.mjs` — 실제 브라우저(Chromium) + 실제 컴패니언 프로세스 + 실제 FFmpeg.

| # | 확인 | 결과 |
| --- | --- | --- |
| 1 | 프로젝트 JSON 열기 + 파일명으로 음원 재연결(3곡, 누락 0) | 통과 |
| 2 | 허용 Origin에서 토큰 입력 없이 페어링 | 통과 |
| 3 | FFmpeg 버전·검증된 인코더 표시 | 통과 |
| 4 | 음원 폴더 확인(3/3) | 통과 |
| 5 | 예상 크기 표시 | 통과 |
| 6 | 챕터 목록 00:00 시작·오름차순 | 통과 |
| 7 | Export 패널에서 잡 생성 | 통과 |
| 8 | 진행 중 상태(preparing/rendering/…) 표시 | 통과 |
| 9 | 렌더 완료 | 통과 |
| 10 | MP4 파일 생성 | 통과 |
| 11 | 패키지 5종 생성(playlist/thumbnail/chapters/description/project.json) | 통과 |
| 12 | H.264 1920×1080 30fps yuv420p | 통과 |
| 13 | AAC 48 kHz 스테레오 | 통과 |
| 14 | 길이 = 타임라인(65.50s) | 통과 |
| 15 | 비디오/오디오 스트림 길이차 < 0.1s | 통과 |
| 16 | 프레임 수 = 길이×fps (1,965) | 통과 |
| 17 | 썸네일 1280×720 JPEG | 통과 |
| 18 | 챕터 3개·00:00 시작 | 통과 |
| 19 | 설명에 제목/트랙/크레딧 | 통과 |
| 20 | 패키지 project.json 동일 | 통과 |
| 21 | 잡 기록에 렌더 시간·인코더 | 통과 |
| 22 | 취소 → Cancelled, 최종 MP4/partial 없음 | 통과 |
| 23 | 음원 누락 → Failed | 통과 |
| 24 | 실패 메시지에 파일명 | 통과 |
| 25 | 재시도 엔드포인트 202 | 통과 |
| 26 | 재시도도 같은 이유로 실패 | 통과 |
| 27 | 폴더 고친 뒤 완료 | 통과 |
| 28 | 수정된 결과 MP4 존재 | 통과 |
| 29 | 진행 중 시작 버튼 비활성 | 통과 |
| 30 | Studio 콘솔 오류 없음 | 통과 |

(단계 분할 실행: `--stage main` / `--stage edge`, 결과 병합 34/34)

스크린샷: `screenshots/01-studio-project.png` … `06-render-completed.png`, `07-rendered-frame-12s.png`, `08-edge-completed.png`
Export UI: `screenshots/03-export-panel.png`, `04-export-configured.png`, `06-render-completed.png`
실제 출력: `ui-renders/ui-run/ui-export.mp4` (+ playlist.mp4, thumbnail.jpg, chapters.txt, description.txt, project.json)

**FFprobe (Export UI로 만든 파일)**

```
video: h264 1920x1080 30/1 yuv420p 1965 frames, start_time 0
audio: aac 48000 Hz 2ch, duration 65.500000
duration 65.500000, faststart: moov 앞부분 확인
```

## 7. 프로젝트 저장/복원·SONA 회귀

- 프로젝트 JSON 저장/열기: 통합 QA에서 `project.json`을 그대로 열어 3곡·5레이어·템플릿 `nott`을 복원했다. 오디오는 파일명으로 재연결됐다(누락 0). Phase B의 `tests/unit/project.test.ts`·`migrations.test.ts`가 그대로 통과한다.
- SONA 업스트림: `npm run upstream:verify` 통과(9개 파일 SHA-256 일치, 원본 미변경).

## 8. 남은 것

`docs/BACKLOG.md` 참고. 이번 WO의 P0/P1은 코드로 닫았고, 실기 재측정이 필요한 항목(하드웨어 인코더, 단일 프로세스 60분)과 후속 개선(예상 크기 정확도, 취소 지연, 썸네일 레이아웃)을 P1/P2로 남겼다.
