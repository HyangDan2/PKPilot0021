# RELEASE NOTES — LJÓMA

## v1.0.0-rc2 — 최종 마감 (Final Closure, 2026-11-30)

RC2 위에서 **배경 합성 12항목을 실제 UI·프리뷰·MP4로 감사**하고, 없던 것만 채운 마감 빌드입니다(`docs/QA-FINAL-CLOSURE.md`). Visualizer V2(`feat/visualizer-engine-v2`)가 함께 들어갑니다.

### 새로 되는 것

- **배경 그림 위치·확대**: 배경 이미지와 배경 영상 모두 레이어 박스 안에서 `zoom`(0.5–4×)·`offsetX`·`offsetY`를 조절합니다. 이전에는 레이어 박스를 움직여야 했고, cover로 넘치는 그림 안에서 구도를 잡을 수 없었습니다.
- **배경 밝기**: `brightness`(0.2–2). Blur와 하나의 canvas filter로 합쳐져 프리뷰와 내보내기가 같은 값을 씁니다.
- **`캔버스 채우기` / `구도 초기화`**: 배경을 화면 전체로 되돌리는 원클릭과, 그림의 확대·위치만 초기화하는 버튼.
- **`LJOMA_ORIGINS` 수정**: 목록을 `:`로 쪼개 `http://host:port`가 반토막 나 모든 Origin이 거부되던 버그를 고쳤습니다(쉼표·공백 구분, 끝 `/` 무시).

### 호환성

새 필드는 모두 optional이고 읽을 때 기본값·범위로 채워집니다. 기존 프로젝트 JSON은 같은 그림으로 열립니다(회귀 테스트 `tests/unit/background.test.ts`).

### 검증 요약 (Linux x64 · 이 QA 호스트)

- 단위 테스트 **211개**(22파일) 통과 · 두 타입 검사 통과 · `vite build` 통과.
- 배경 합성 감사 **14/14** — 12항목 전부 UI·프리뷰·MP4에서 확인, 콘솔 오류 0.
- 대표 시나리오 **4/4** — 각 1920×1080 · 240프레임 · 8.00s · h264+aac · A/V 0s · 프리뷰↔MP4 PSNR 27.9–39.5dB.
- V2 매트릭스 **31/31조합** 렌더 · 빠진 칸 0.
- **BLOCKED**: macOS/Windows 실기 인코더, 단일 60분 연속 렌더, CI(`workflows` 권한) — 변동 없음.

---

## v1.0.0-rc2 — Release Candidate 2 (2026-11-29)

RC1의 **차단 항목이던 배경 영상 MP4 내보내기를 실제로 구현**하고, 스키마·버전·인수인계를 정리한 후보입니다. Phase A~D의 PASS 증거는 그대로 재사용했고, 바뀐 범위만 새로 측정했습니다(`docs/QA-RC2.md`).

### 새로 되는 것

- **배경 영상 내보내기**: MP4(H.264) · WebM(VP9/AV1) 배경 영상이 들어간 프로젝트를 그대로 내보냅니다. RC1에서는 `background video is not supported in MP4 export yet`로 즉시 실패했습니다.
- **영상 타이밍 제어**: 트림(시작/끝), 재생 속도 0.1~8×, 루프(짧은 클립이 타임라인보다 짧을 때), 동기 오프셋. 루프 경계에서 누적 드리프트가 없습니다(프레임 인덱스에서 직접 계산).
- **Fit / Fill / Crop**: `cover` · `contain` · `crop`(레이어 박스로 클립) · `stretch`.
- **Inspector**: 배경 영상 패널에 시작/끝/재생 속도 입력과 crop 옵션.
- **스키마 v3**: `trimStart`, `trimEnd`, `playbackRate`. v2 이하 파일은 열 때 기본값으로 마이그레이션.
- **인수인계 자산**: `docs/CODEX_HANDOFF.md`(요구 10항목), `tools/rc2/`(60분 연속 렌더·측정·인코더 검증·패키징), `downloads/ljoma-rc2-qa/test-project/`(실제 CC0/PD 자산 번들).

### 구조

- 오프라인 프레임 소스: 지속 스트리밍 FFmpeg 1개(`companion/src/video.ts`). `-ss` + `-vf fps=<렌더fps>` → raw RGBA stdout, 대기 버퍼 2프레임. 프레임마다 프로세스를 만들지 않고, 프레임을 디스크에 미리 풀지 않습니다.
- 프리뷰와 렌더가 **같은 타이밍 함수**(`src/core/render/videoTiming.ts`)를 씁니다.
- 영상의 원래 소리는 항상 버립니다(`-an`). 믹스가 유일한 오디오입니다.
- 취소 시 인코더와 디코더를 함께 종료하고 partial 파일을 지웁니다.
- `videoUrl`은 데이터 URL 또는 미디어 폴더 안의 파일만 허용(`blob:`/`http(s):`/경로 탈출 거부).

### RC2에서 고친 결함

| # | 증상 | 원인 / 수정 |
| --- | --- | --- |
| 1 | 배경 영상이 있으면 프레임당 readback 4 ms → 212 ms, RSS 1.6 GB | 같은 캔버스에 `putImageData` 반복 시 skia 손상 누적 → 프레임별 캔버스 + `dispose()` |
| 2 | 스틸 렌더 `Cannot access .width on a disposed Canvas` | 그리기 전에 디코더를 닫던 순서 수정 |
| 3 | 프리뷰가 렌더보다 한 프레임 뒤(0.400 s에서 0.367 s 표시) | `<video>` 시크가 프레임 경계에 걸림 → 프레임 안쪽 8 ms로 시크 |
| 4 | 트랙에 `codec` 필드가 없으면 Studio가 죽음 | `LeftPanel`이 코덱을 가정 → 없으면 `audio` |

### 검증 요약 (Linux x64 · 2 vCPU · GPU 없음)

- 단위 테스트 **162개 통과**, 두 타입 검사 통과, `vite build` 통과, `upstream:verify` 9파일 일치.
- 배경 영상 QA **17/17**: MP4/WebM(VP9)/AV1, 프레임 시각 정확도 36.4~37.4 dB(틀린 프레임 15.7~18.7 dB), 트림 39.3~40.4 dB, 2× · 0.5× 38.8~41.4 dB, 루프 3바퀴 동일 위상, 오디오 미포함(최대차 0).
- 프리뷰 = 렌더 **5/5**: PSNR 34.23 dB · 구조 37.12 dB · 변경 0.20 %.
- 보안·취소 **9/9**: 경로 탈출·원격 URL·blob 거부, 취소 후 FFmpeg 0개, partial 없음.
- 패키징: 122파일 SHA-256 전부 일치, zip 15,661,049 B (`0738ba19…af7b2c`).
- **BLOCKED**: macOS/Windows 실기, 단일 60분 연속 렌더(컨테이너 5분 제한), CI(`workflows` 권한).

## v1.0.0-rc1 — Release Candidate 1 (2026-11-29)

첫 릴리스 후보입니다. Phase A(기반) → Phase B(크리에이티브 스튜디오) → Phase C(프로덕션 엔진) → Phase D(품질·보안·패키징)을 거쳐, **실제 음원으로 영상을 만들어 유튜브 패키지까지 나오는 상태**를 확인했습니다.

### 포함된 것

- **Studio**: 장면 편집(레이어·키프레임), 타임라인(트림·페이드·크로스페이드), SONA 메타데이터/LRC, 재생, 프로젝트 저장·복원, 자동 저장.
- **템플릿 8종**: NÓTT · REGN · DRAUMR · AURORA · NEON · KYRR · MÓÐA · STJARNA.
- **비주얼라이저 9종**: 실제 음원 FFT 기반, 프리뷰와 렌더 동일 경로.
- **로컬 컴패니언**: 루프백 HTTP/WebSocket, 잡 큐(1–4), 오프라인 오디오 믹스, FFmpeg 인코딩, FFprobe 검증, YouTube 패키지.
- **패키징**: Studio 정적 빌드 + 컴패니언 번들 + 실행 스크립트(macOS `.command`/`.sh`, Windows `.bat`/`.ps1`) + `SHA256SUMS` + `manifest.json`.
- **문서 6종**: README · QUICKSTART · USER_GUIDE · RELEASE_NOTES · THIRD_PARTY_NOTICES · KNOWN_LIMITATIONS (+ docs/FFMPEG.md).

### Phase D에서 고친 실제 결함

| # | 증상 | 원인 / 수정 |
| --- | --- | --- |
| 1 | 비주얼라이저 오른쪽 절반이 거의 죽은 선 | 주파수 기울기 보정 없음 → 200 Hz 이상 완만한 리프트(+1 dB/oct 수준) |
| 2 | 내보낸 영상에 `NO ARTWORK`·한국어 안내문이 인쇄됨 | 편집 힌트를 렌더에도 그림 → `showPlaceholders` 경로 신설, 렌더는 끔 |
| 3 | 템플릿을 바꿔도 타이틀이 이전 위치에 남음 | `y` 키프레임이 절대 위치 → 레이아웃 이동량만큼 재기준 |
| 4 | 앨범 표지가 프리뷰에 안 보임(렌더에는 보임) | 표지 이미지 로딩 트리거 없음 → 프리뷰에서 로드·리페인트 |
| 5 | 바이닐(디스크)·오브(링) 레이아웃이 타이틀과 겹침 | 디스크 0.42→0.32, 링 0.56→0.42, 중심 0.43→0.40 |
| 6 | 태그 없는 곡의 제목이 `lee-rosevere-...` 파일명 그대로 | `readableTitle`로 확장자·구분자 제거 |
| 7 | 조용한 구간의 파형이 평평한 직선 | 표시 게인(최대 6×, 무음은 무음) |
| 8 | 1080p 배경 영상이 있는 프로젝트의 내보내기에서 `ImageData is not defined` | skia-canvas에 전역 `ImageData` 없음 → 서피스 `createImageData` 사용 |
| 9 | 비디오 프레임 리더가 프레임을 무한정 버퍼링 | 백프레셔 추가(3프레임 상한) |
| 10 | **보안**: 프로젝트 `fileName`에 `../../x`를 넣으면 미디어 폴더 밖 파일을 읽음 | 파일명을 basename으로 축소(`safeMediaName`) |
| 11 | **보안**: HTTP로 임의 절대경로 믹스(`mixPath`)·`mediaFiles`를 넘겨 임의 파일 읽기 | 컴패니언 스크래치/출력 루트 안으로 제한 |
| 12 | **보안**: `LJOMA_MAX_JOBS`에 숫자가 아닌 값이 오면 동시 실행 제한 무력화 | 1–4로 정수화(`clampMaxJobs`) |
| 13 | 1080p·30fps 스틸·썸네일의 비주얼라이저가 평평 | 스틸은 스무딩 이력이 없음 → 1.5초 워밍업 후 렌더 |

### 검증 요약 (Linux x64 · 2 vCPU · GPU 없음)

- 단위 테스트 **146개 통과**, `tsc --noEmit` 2종 통과, `vite build` 통과, `upstream:verify` 9파일 SHA-256 일치.
- 실사용 UAT **43/43** (실제 CC0/퍼블릭도메인 음원 5곡 · 실제 그림 · LRC · 저장/재열기/재연결 · 1080p MP4 · YouTube 패키지 6종).
- 템플릿 검수 **56/56** (8종 × 1080p 스틸 + 프리뷰 대조, PSNR 29.7–44.1 dB, 변경 픽셀 0.45–2.7%).
- 컴패니언 보안 **36/36** (루프백·Origin·토큰·경로 탈출·명령 주입·출력 경로·임의 읽기·동시 잡·임시파일·악성 웹페이지).
- 샘플 3본: NÓTT 46.0s / NEON 44.0s / DRAUMR 48.0s, 모두 1920×1080·30fps·H.264 yuv420p·AAC 48 kHz, A/V 길이차 0.000s.

### 이번 릴리스에서 하지 않은 것

- `main` 병합, 공식 GitHub Release, 운영 배포 — PO 승인 대상입니다.
- macOS/Windows 실기 검증, CI 등록, 단일 프로세스 60분 연속 렌더 — [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md).

### 업그레이드

기존 Phase C 프로젝트 JSON은 그대로 열립니다(schema v2). 렌더 결과물의 파일명 규칙은 동일합니다.
