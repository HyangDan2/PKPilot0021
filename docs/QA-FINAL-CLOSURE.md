# QA — FINAL CLOSURE: 배경 합성 & V2 마감

> 브랜치: `feat/visualizer-engine-v2` · 기준: `4720f816e4e0fc939152015a5fad486f34bcdbc6`
> 범위: WO-01(배경 합성 12항목 감사·수정) · WO-02(대표 시나리오 4종) · WO-03(V2 매트릭스·릴리스 게이트)
> 산출물: `/workspace/downloads/ljoma-final-closure-qa/` (`final-closure-*.json`, `screenshots/`, `scenarios/`, `frames/`, `matrix/`, `release/`)
> 재현: `node tools/qa-final-closure.mjs --mode all` (개별: `--mode audit|scenarios|matrix`)

---

## 1. WO-01 — 배경 합성 감사 (12항목)

모든 항목은 **실제 Studio UI**로 조작했습니다 — 파일은 Media 패널의 `<input type="file">`, 슬라이더는 React 입력 이벤트, 레이어 토글은 Layers 목록의 눈 버튼, 이동은 프리뷰 캔버스 드래그. 판정용 화면은 앱의 `renderAt`(내보내기와 같은 렌더 경로)과 **컴패니언 렌더**에서 각각 받았습니다.

| # | 항목 | 상태 | 근거 (자동 QA 값) |
| --- | --- | --- | --- |
| 01 | 커스텀 배경 이미지 가져오기 | **이미 동작** | `imageUrl data:image/jpeg` · 프레임 변화 77.0% |
| 02 | 커스텀 배경 영상 가져오기 | **이미 동작** | `data:video/mp4` · 영상이 그린 변화 76.3% · Layers 눈 버튼으로 off/on |
| 03 | 배경 전체 화면 설정 | **수정 (원클릭 버튼 추가)** | 축소 W 0.55·H 0.55 → `캔버스 채우기` → W 1·H 1·X 0.5·fit cover · 모서리 (5,6,13) → (76,119,106) |
| 04 | Fit / Fill / Crop | **이미 동작** (라벨 명확화) | contain 좌측 레터박스 (4,5,11) · cover 박스 밖 넘침 (61,93,169) · crop 잘림 (5,6,13) · stretch↔crop 차이 23.3% |
| 05 | 배경 위치·확대 (이미지 **와** 영상) | **수정 (없던 기능 구현)** | 이미지 zoom 1.6·x 0.18·y −0.12 · 프리뷰↔컴패니언 PSNR 31.12dB · 영상 zoom 1.4·x −0.15 · 변화 50.5% · UI 최대값 4로 클램프 |
| 06 | 배경 영상 반복 (loop) | **이미 동작** | 12s 클립 · 16s 지점 loop ON/OFF 화면 변화 78.6% · 미리보기 요소 시각 4.01s |
| 07 | 배경 밝기 · Blur · 불투명도 | **수정 (밝기 추가)** | 밝기 프리뷰 96.0→136.1 / 컴패니언 96.5→136.7 (PSNR 33.38dB) · blur 디테일 34.5→7.3 · 불투명도 0.45 프리뷰 76.3 / 컴패니언 77.3 (PSNR 31.18dB) |
| 08 | 비주얼라이저 자유 배치 | **이미 동작** | 캔버스 드래그 X 0.500→0.660 · Y 0.760→0.618 |
| 09 | 비주얼라이저 크기·회전 | **이미 동작** | W 0.62 · H 0.32 · 회전 12° · 프레임 변화 10.4% |
| 10 | 가사·앨범 아트·타이틀·진행 바 개별 ON/OFF | **이미 동작** (경로 확인) | Layers 눈 버튼으로 4개 모두 false, 비주얼라이저는 유지 · 화면 변화 20.3% |
| 11 | 배경 + 비주얼라이저만으로 영상 | **이미 동작** | 보이는 레이어 2개만으로 MP4 completed · 1920×1080 · 120프레임 |
| 12 | 프리뷰 ↔ MP4 일치 | **이미 동작** | 내보낸 파일 프레임 ↔ 프리뷰 프레임 PSNR 28.32dB · 구조 28.44dB · 다른 픽셀 5.0% |

**결론: 14/14 체크 통과** (`final-closure-audit.json`), Studio 콘솔 오류 0건.

### 이번에 고친 것 (없던 것만)

1. **배경 그림 위치·확대** — `BackgroundData`/`BackgroundVideoData`에 `offsetX`·`offsetY`·`zoom`(모두 optional)을 추가하고 `scene.ts`의 `drawImageFit`이 적용합니다. 프리뷰와 컴패니언이 같은 `renderScene`을 쓰므로 두 화면이 자동으로 일치합니다.
2. **배경 밝기** — `brightness`(optional, 1 = 원본)를 추가하고, Blur와 함께 **하나의 canvas filter**(`blur(…) brightness(…)`)로 그립니다. Chromium 캔버스와 컴패니언의 Skia 서피스가 같은 CSS filter를 지원하는 것을 실측으로 확인했습니다(위 07의 PSNR).
3. **`캔버스 채우기` / `구도 초기화` 버튼** — 배경 레이어를 화면 전체로 되돌리는 원클릭과, 그림의 확대·위치만 초기화하는 버튼.
4. **`LJOMA_ORIGINS` 파싱 버그** — 목록을 경로 구분자 `:`로 쪼개고 있어 `http://host:port`가 반토막 나 **모든 Origin이 거부**되었습니다. 쉼표·공백 구분으로 고치고 끝의 `/`를 제거합니다(`tests/unit/config.test.ts`).

호환성: 새 필드는 모두 optional이고 `repairLayer`가 기본값·범위로 채우므로, 예전 프로젝트 JSON은 **한 픽셀도 달라지지 않습니다**(`tests/unit/background.test.ts`).

---

## 2. WO-02 — 대표 시나리오 4종

각 시나리오는 Studio에서 실제 조작으로 구성하고, **내보내기는 Export 다이얼로그와 같은 컴패니언 `/api/jobs`** 로 요청했습니다(1920×1080 · 30fps · 0–8s · libx264/aac).

| 시나리오 | UI 스크린샷 | MP4 | 검증 |
| --- | --- | --- | --- |
| 1. 정적 배경 이미지 + Circular Bar | `scenarios/scenario-1-circular-bar-studio.png` | `scenarios/scenario-1-circular-bar.mp4` | 240프레임 · 8.00s · A/V 0s · 프리뷰↔MP4 PSNR 39.47dB |
| 2. 반복 배경 영상 + Elliptical Rounded Bar | `scenarios/scenario-2-video-elliptical-studio.png` | `scenarios/scenario-2-video-elliptical.mp4` | 240프레임 · A/V 0s · 영상 디코더 사용 · PSNR 27.88dB |
| 3. 정적 배경 이미지 + 하단 Linear 스펙트럼 | `scenarios/scenario-3-linear-bottom-studio.png` | `scenarios/scenario-3-linear-bottom.mp4` | 240프레임 · A/V 0s · PSNR 36.02dB |
| 4. 배경 영상 + Liquid + LRC 가사 | `scenarios/scenario-4-video-liquid-lyrics-studio.png` | `scenarios/scenario-4-video-liquid-lyrics.mp4` | 240프레임 · A/V 0s · 가사 10줄 · PSNR 29.11dB |

시나리오마다 함께 저장한 것: `-preview.png`(Studio 프리뷰 캔버스), `-inspector.png`(해당 레이어 Inspector), `-preview-4s.png`(1920×1080 프리뷰 프레임), `-mp4-4s.png`·`-mp4-mid.png`(파일에서 뽑은 프레임), `-background-only.png`(배경만 켠 같은 장면 — 합성 여부 대조).

검증 기준: h264+aac · 1920×1080 · 240프레임 · 길이 8.00s · A/V 차이 ≤ 0.1s · 비어 있지 않음(휘도·디테일) · 배경 대비 합성 ≥ 2% · 프리뷰↔MP4 구조 PSNR ≥ 20dB. **4/4 통과 + LRC 연결 확인** (`final-closure-scenarios.json`).

---

## 3. WO-03 — V2 매트릭스와 릴리스 게이트

### 3.1 Visualizer V2 매트릭스

배포 매트릭스는 7 지오메트리의 **31조합**입니다(작업지시의 21은 상위집합으로 모두 포함).

| Geometry | 허용 Render Style | 개수 |
| --- | --- | --- |
| circular · elliptical · linear · mirror | bar · rounded-bar · block · dot · line · filled-wave | 6 × 4 = 24 |
| ribbon · liquid | line · filled-wave | 2 × 2 = 4 |
| tunnel | dot · line · filled-wave | 3 |
| **합계** | | **31** |

31조합을 한 장의 1080p 몽타주로 프로덕션 렌더 경로에 그려 칸별 편차를 측정: **31/31 실제로 그려짐, 빠진 칸 0개**(최소 편차 11.53) → `matrix/visualizer-v2-matrix-31.png`, `matrix/matrix-report.json`.

### 3.2 RC2 배경 영상 내보내기

시나리오 2·4가 배경 영상 + V2 비주얼라이저 조합으로 완주했고(영상 디코더 경고 로그에 디코드 해상도·트림·속도 기록), MP4가 240프레임으로 검증되었습니다. RC2 경로 회귀 없음.

### 3.3 품질 게이트

| 항목 | 결과 |
| --- | --- |
| `tsc --noEmit` (앱) | 통과 |
| `tsc -p tsconfig.companion.json` | 통과 |
| `vitest run` | 22파일 · 211테스트 통과 (기존 196 + 배경 12 + 설정 3) |
| `vite build` | 통과 |
| 포커스 QA | `node tools/qa-final-closure.mjs --mode all` — audit 14/14 · scenarios 5/5 · matrix 4/4 |

### 3.4 남겨 둔 BLOCKED 항목

| 항목 | 상태 | 이유 |
| --- | --- | --- |
| macOS / Windows 하드웨어 인코더 | **BLOCKED** | 이 QA 호스트는 Linux x64(FFmpeg 7.0.2 static, libx264만). 실기에서 `node tools/rc2/verify-encoders.mjs` 필요 |
| 단일 프로세스 60분 연속 렌더 | **BLOCKED** | 컨테이너가 프로세스를 5분까지만 유지. 5분 구간 12개로 측정한 값이 `docs/QA-PHASE-C.md`에 있음 |
| GitHub Actions CI | **BLOCKED** | GitHub App에 `workflows` 권한 없음. `docs/ci.yml.example`은 템플릿 |

### 3.5 릴리스 패키지

`tools/rc2/package-rc2.mjs --out /workspace/downloads/ljoma-final-closure-qa` 산출물:

- `release/ljoma-1.0.0-rc2/` (Studio `dist/` + 컴패니언 + 문서 + 런처) — 126파일, `SHA256SUMS` **전 파일 검증 완료**
- `release/ljoma-1.0.0-rc2.zip` — 15,706,019 B · SHA-256 `ba961c27ccca83bb76571a90c92bf488805953c905388d5bb660f4d30fe73f0d`
- `release/ljoma-1.0.0-rc2.zip.sha256` — 같은 해시의 파일

실행 방법(패키지 안 `docs/QUICKSTART.md`): Node.js 20.10+ 와 FFmpeg 7.x 준비 → 압축 해제 → `node companion/dist/companion.mjs serve` → Studio `studio/index.html`을 로컬 서버로 열고(또는 `release/launchers/`의 `.command`/`.bat`) Export에서 컴패니언 연결.
