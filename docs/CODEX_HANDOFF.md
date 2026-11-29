# LJÓMA RC2 — Codex 릴리스 인수인계

이 문서 하나로 RC2를 넘길 수 있게 정리했습니다. 요구된 10항목을 순서대로 담았고, 각 항목에 실제 경로·명령·값을 적었습니다. RC2에서 바뀐 범위의 검증 근거는 `docs/QA-RC2.md`에 있습니다.

- 제품: LJÓMA — Music Visualization Studio (HD2Lab)
- 버전: **v1.0.0-rc2**
- 저장소: `HyangDan2/PKPilot0021`
- 브랜치: **`fix/rc2-release-closure`** (기준선 `7d8ba06` = `feat/phase-d-release-qualification`)
- RC2 구현·문서 커밋: **`0d2d9ac5a5cbb8497e0f2e7216c4f47aa4bbdab5`** — 이 브랜치를 받으면 RC2 상태입니다(이 줄을 확정한 커밋은 그 바로 다음 커밋입니다).

---

## 1. 최종 커밋 SHA

| 항목 | 값 |
| --- | --- |
| 브랜치 | `fix/rc2-release-closure` |
| 기준선(fork point) | `7d8ba06c0726a57440026081c4ca3c3167af85db` |
| RC2 구현·문서 커밋 | `0d2d9ac5a5cbb8497e0f2e7216c4f47aa4bbdab5` |
| 커밋 작성자 | `HD2 <chunxiang2022@gmail.com>` |
| 이전 릴리스 후보 | `v1.0.0-rc1` = 같은 기준선 `7d8ba06`의 Phase D 결과물 |

`main` 병합, 공식 GitHub Release, 프로덕션 배포는 **하지 않았습니다**(작업 지시의 금지 항목). `origin`에는 브랜치만 올라가 있습니다.

```
git fetch origin
git checkout fix/rc2-release-closure      # 또는 git switch -c fix/rc2-release-closure origin/fix/rc2-release-closure
git log --oneline -3
```

## 2. 업스트림 SONA 고정

| 항목 | 값 |
| --- | --- |
| 업스트림 저장소 | `HyangDan2/PKPilot0016` (SONA Music) |
| 고정 SHA | `fe9d58ac277dfba2960fcca109ff8f3fcea19f71` (**`fe9d58a`**) |
| 고정 파일 | `UPSTREAM_LOCK.json`, `src/core/appInfo.ts`의 `upstream` |
| 무결성 확인 | `npm run upstream:verify` → 9파일 SHA-256 일치 |

RC2는 업스트림 파일을 수정하지 않았습니다(`src/upstream/sona/**` 무변경). 런타임 의존성:

| 패키지 | 버전 | 용도 |
| --- | --- | --- |
| `skia-canvas` | `^4.0.1` | 헤드리스 2D 렌더(프리뷰와 같은 Skia) |
| `ws` | `^8.23.1` | 컴패니언 WebSocket |
| `react` / `react-dom` | `^19.0.0` | Studio UI |
| `@ffmpeg/ffmpeg` / `@ffmpeg/util` | `0.12.10` / `0.12.1` | 브라우저 디코드 폴백 |
| FFmpeg | 7.0.2 static (QA 호스트) | 인코딩·검증·배경 영상 디코드. 사용자 기기에서는 `FFMPEG=/path/to/ffmpeg` 또는 PATH |

Node.js `>= 20.10` (QA 호스트 22.11.0).

## 3. macOS / Windows 설치·실행

배포물은 `ljoma-1.0.0-rc2.zip` 하나입니다(8절 참고). 압축을 풀면:

```
ljoma-1.0.0-rc2/
  studio/                     정적 Studio 빌드 (서버 없이도 열림)
  companion/dist/companion.mjs 로컬 렌더 컴패니언 (Node 번들)
  companion/node_modules/     skia-canvas, ws 런타임
  release/serve-studio.mjs    Studio 정적 서버 + 컴패니언 실행
  release/launchers/          macOS .command/.sh, Windows .bat/.ps1
  docs/  VERSION  manifest.json  SHA256SUMS
```

공통 준비물: **Node.js 20.10 이상**, **FFmpeg 7.x** (ffmpeg + ffprobe), 압축 해제 도구.

### macOS (Apple Silicon / Intel)

```bash
# 1) FFmpeg (Homebrew)
brew install ffmpeg
ffmpeg -version | head -1

# 2) 압축 해제 후 런처 실행
unzip ljoma-1.0.0-rc2.zip -d ~/Applications
chmod +x ~/Applications/ljoma-1.0.0-rc2/release/launchers/macos/start-ljoma.command
~/Applications/ljoma-1.0.0-rc2/release/launchers/macos/start-ljoma.command
```

- 런처는 `release/serve-studio.mjs`를 띄우고 브라우저에서 Studio를 엽니다(컴패니언 동시 시작).
- 서명·공증이 없어 Gatekeeper 경고가 뜰 수 있습니다: 우클릭 → 열기, 또는 `xattr -dr com.apple.quarantine ljoma-1.0.0-rc2`.
- 인코더는 `h264_videotoolbox`가 우선 선택됩니다(아래 4절로 실검증).

### Windows 10/11

```powershell
# 1) FFmpeg (winget 또는 수동)
winget install Gyan.FFmpeg
ffmpeg -version

# 2) 압축 해제 후 런처 실행 (탐색기에서 .bat 더블클릭도 가능)
Expand-Archive .\ljoma-1.0.0-rc2.zip -DestinationPath $env:USERPROFILE\Apps
$env:USERPROFILE\Apps\ljoma-1.0.0-rc2\release\launchers\windows\start-ljoma.bat
```

- PowerShell 실행 정책 때문에 `.ps1`이 막히면 `.bat`을 쓰거나 `powershell -ExecutionPolicy Bypass -File start-ljoma.ps1`.
- SmartScreen 경고: "추가 정보" → "실행".
- 인코더 후보: `h264_nvenc`(NVIDIA) → `h264_qsv`(Intel) → `h264_amf`(AMD) → `libx264`.

### 수동 실행(두 플랫폼 공통, 문제 진단용)

```bash
cd ljoma-1.0.0-rc2
node release/serve-studio.mjs            # Studio + 컴패니언
node companion/dist/companion.mjs capabilities   # 인코더 목록·실검증 결과
```

컴패니언은 **루프백 전용**(127.0.0.1)이며 첫 실행 시 `~/.ljoma/companion.json`에 토큰을 만듭니다(0600).

## 4. 하드웨어 인코더 검증 명령

"목록에 있음"은 증거가 아닙니다. 컴패니언은 후보마다 320×240 테스트 패턴을 **실제로 인코딩하고 FFprobe로 되읽어** 통과한 것만 씁니다.

```bash
# 한 줄 요약(플랫폼별 표 + JSON 저장)
node tools/rc2/verify-encoders.mjs --out encoders-macos.json
node tools/rc2/verify-encoders.mjs --out encoders-windows.json

# 원시 결과(컴패니언이 직접 판정)
node companion/dist/companion.mjs capabilities

# 후보를 지정해 실제 인코딩까지 해보기(검증된 것만 통과)
node companion/dist/companion.mjs render --project p.ljoma.json --media ./media --out ./out \
  --name enc-check --encoder h264_videotoolbox --width 1280 --height 720 --fps 30
```

읽는 법:

| 필드 | 의미 |
| --- | --- |
| `compiled` | 이 FFmpeg 빌드에 인코더가 들어 있음 |
| `verified` | 실제 테스트 인코딩 + FFprobe 되읽기 성공 |
| `detail` | 성공 시 코덱·해상도·프레임레이트, 실패 시 사유 |

`preferred`가 `auto`의 선택 결과입니다(검증된 하드웨어 → `libx264`). 검증되지 않은 후보는 절대 쓰이지 않고, 0프레임에서 실패하면 검증된 소프트웨어 인코더로 **한 번** 폴백하며 그 사실이 잡 로그에 남습니다.

게이트 기준: macOS에서 `h264_videotoolbox` `verified: true`, Windows는 해당 GPU가 있으면 `h264_nvenc`/`h264_qsv`/`h264_amf` 중 하나 이상 `verified: true`, 없으면 `libx264`만 검증되어도 통과(하드웨어 부재는 결함이 아님). 결과 JSON을 릴리스 기록에 첨부하세요.

## 5. 단일 60분 연속 렌더 실행

```bash
# 60분 프로젝트를 만들어 한 프로세스로 끝까지 렌더하고, 그 프로세스 트리를 계속 측정
node tools/rc2/render-60min.mjs --minutes 60 --width 1920 --height 1080 --fps 30 \
  --out /path/to/rc2-60min --media /path/to/test-project/media --background video

# 빠른 동작 확인(1분)
node tools/rc2/render-60min.mjs --minutes 1 --width 960 --height 540
```

- 실제 CC0/PD 음원 4곡을 이어 붙여 정확히 N분 타임라인을 만들고, 배경 영상(8초 클립 루프)·비주얼라이저·타이틀을 올립니다.
- `--background image|none`으로 영상 유무를 바꿔 비교할 수 있습니다.
- 산출물: `rc2-60min-report.json`(단계·프레임·검증·피크 RSS·평균 CPU·FFmpeg 동시 수·GPU), `rc2-60min-render.log`, `rc2-60min.mp4`.

QA 호스트에서는 **BLOCKED**입니다(이 컨테이너는 프로세스를 5분까지만 유지). 30초 스모크는 통과했습니다: 450프레임 / 14.2초 / 1.05× 실시간 / 피크 RSS 570 MB / 평균 CPU 77 % / FFmpeg 동시 2개.

게이트 기준(권장): 60분을 **한 프로세스로** 완주, 피크 RSS가 60분 내내 증가 추세가 아닐 것(±10 % 이내 평탄), A/V 길이차 ≤ 0.25 s, 출력 검증 PASS. RC1에서 측정한 5분 구간 렌더(30분 41.0 fps / 60분 39.1 fps / 피크 321 MB)가 참고값입니다.

## 6. 메모리 / CPU / GPU 측정

```bash
# 임의의 명령을 감싸서 그 프로세스 트리를 2초마다 샘플링
node tools/rc2/measure.mjs --out measure.json -- \
  node companion/dist/companion.mjs render --project long.ljoma.json --media ./media --out ./out --name long
```

`measure.json`:

| 필드 | 의미 |
| --- | --- |
| `peakRssMb` | 렌더 프로세스 + FFmpeg(인코더, 배경 영상이 있으면 디코더) **합산** 피크 RSS |
| `avgCpuPct` | 구간 CPU 시간 / 벽시계 (100 % = 1코어) |
| `ffmpegPeak` | 동시에 살아 있던 FFmpeg 수 (영상 없음 1, 영상 있음 2, 프레임마다 새 프로세스가 있으면 수백) |
| `gpu` | `nvidia-smi`가 있으면 GPU 이름·메모리·사용률, 없으면 FFmpeg `-hwaccels` 목록과 함께 "없음" |
| `timeline` | 초 단위 RSS/CPU 추이 |

macOS에서 GPU 사용률까지 원하면 `sudo powermetrics --samplers gpu_power -i 1000`을 별도 창에서 돌려 기록하세요(이 스크립트는 sudo 없이 도는 것만 합니다). Apple Silicon은 `h264_videotoolbox`가 GPU 미디어 엔진을 쓰므로 인코더 `verified`가 곧 하드웨어 경로 증거입니다.

## 7. GitHub Actions 워크플로 등록

GitHub App에 `workflows` 권한이 없어 `.github/workflows/`에 파일을 커밋할 수 없습니다. 템플릿은 `docs/ci.yml.example`로 저장되어 있습니다.

1. 저장소 Settings → GitHub Apps(또는 조직 소유자)에서 Pickle/해당 App의 **Workflows** 권한을 허용합니다.
2. 파일을 옮깁니다:
   ```bash
   mkdir -p .github/workflows
   cp docs/ci.yml.example .github/workflows/ci.yml
   git add .github/workflows/ci.yml
   git commit -m "ci: enable workflow from docs/ci.yml.example"
   git push origin fix/rc2-release-closure
   ```
3. 실행될 잡(템플릿 기준): `npm ci` → 업스트림 SHA-256 검증 → Studio/컴패니언 타입 검사 → 단위 테스트 → 컴패니언 번들 → `vite build`.
4. 배경 영상 QA는 Chromium·FFmpeg와 수 분의 실행 시간이 필요하므로 템플릿에 넣지 않았습니다. 필요하면 별도 잡으로:
   ```yaml
   video-qa:
     runs-on: ubuntu-latest
     steps:
       - uses: actions/checkout@v4
       - uses: actions/setup-node@v4
         with: { node-version: 22, cache: npm }
       - run: npm ci
       - run: sudo apt-get update && sudo apt-get install -y ffmpeg
       - run: npm run companion:build && npx vite build
       - run: node tools/qa-rc2-video.mjs --stage assets
       - run: node tools/qa-rc2-video.mjs --stage render
   ```
   (`--stage preview`는 Playwright Chromium이 필요합니다: `npx playwright install chromium`.)

## 8. RC2 패키징

```bash
npm ci
node tools/rc2/package-rc2.mjs --out /workspace/downloads/ljoma-rc2-qa
```

내부적으로 `vite build` → `companion:build` → 스테이징 → 런타임 의존성 설치 → `manifest.json` → `SHA256SUMS` → zip 순으로 진행하고, 마지막에 `SHA256SUMS`를 다시 검증합니다.

이번 RC2 산출물(QA 호스트에서 실제 생성):

| 항목 | 값 |
| --- | --- |
| 스테이징 | `/workspace/downloads/ljoma-rc2-qa/release/ljoma-1.0.0-rc2/` |
| 파일 수 | `SHA256SUMS` 124항목 **전부 일치** (매니페스트 29파일 + `node_modules`) |
| zip | `/workspace/downloads/ljoma-rc2-qa/release/ljoma-1.0.0-rc2.zip` |
| zip 크기 | 약 15.7 MB (문서 포함, 빌드마다 수십 바이트 차이) |
| zip SHA-256 | 빌드마다 달라집니다(문서가 zip 안에 들어가므로). `release/ljoma-1.0.0-rc2.zip.sha256`에 자동 기록되고, 이번 작업 빌드의 값은 릴리스 보고에 첨부했습니다. |
| 매니페스트 | `release/ljoma-1.0.0-rc2/manifest.json` (upstream SHA·의존성·파일별 해시) |
| 체크섬 | `release/ljoma-1.0.0-rc2/SHA256SUMS` |

검증:
```bash
cd release/ljoma-1.0.0-rc2 && sha256sum -c SHA256SUMS | tail -1
shasum -a 256 ../ljoma-1.0.0-rc2.zip    # macOS
```

배포 트리 자체로도 확인했습니다: 압축을 푼 `ljoma-1.0.0-rc2/companion/dist/companion.mjs`가 `capabilities`를 정상 출력하고, 같은 트리에서 테스트 프로젝트(24초, 배경 영상 트림 0–8초 루프)를 720프레임으로 완주했습니다(`downloads/ljoma-rc2-qa/release-smoke/`).

## 9. 릴리스 게이트 체크리스트

| # | 항목 | 기준 | RC2 상태 |
| --- | --- | --- | --- |
| G1 | 업스트림 고정 | `npm run upstream:verify` 9파일 일치 | PASS |
| G2 | 타입 | `tsc --noEmit`, `tsc -p tsconfig.companion.json` | PASS |
| G3 | 단위 테스트 | 전부 통과 | PASS (162/162) |
| G4 | 빌드 | `vite build`, `companion:build` | PASS |
| G5 | 배경 영상 내보내기 | MP4 + WebM(VP9/AV1), 프레임 시각 정확 | PASS (17/17) |
| G6 | 프리뷰 = 렌더 | 구조 PSNR ≥ 26 dB, 변경 ≤ 6 % | PASS (37.1 dB / 0.20 %) |
| G7 | 보안 | 경로 탈출·원격 URL·blob 거부, 취소 시 자식 프로세스 0 | PASS (10/10) |
| G8 | 취소·재시도 | 취소 후 partial 없음, 재시도가 디코더를 새로 열어 완주 | PASS |
| G9 | 패키징 | `SHA256SUMS` 전부 일치 | PASS (124항목) |
| G10 | macOS 실기 | 인코더 검증 + 런처 실행 | **BLOCKED** (하드웨어 없음) |
| G11 | Windows 실기 | 인코더 검증 + 런처 실행 | **BLOCKED** (하드웨어 없음) |
| G12 | 60분 연속 렌더 | 한 프로세스 완주, RSS 평탄 | **BLOCKED** (5분 프로세스 제한) |
| G13 | CI | 워크플로 실행 성공 | **BLOCKED** (`workflows` 권한 없음) |
| G14 | 문서 | 버전·제약·인수인계 일치 | PASS (`1.0.0-rc2`) |

G10~G13은 코드 문제가 아니라 환경 제약입니다. 실기에서 채우는 방법은 각각 4·5·7절에 있습니다.

## 10. 테스트 프로젝트·자산 번들

`/workspace/downloads/ljoma-rc2-qa/test-project/` — 14파일 50.8 MB, `SHA256SUMS` 포함.

| 파일 | 내용 |
| --- | --- |
| `rc2-test-project.ljoma.json` | 24초 프로젝트(스키마 v3): 그림 배경 + MP4 영상 레이어(트림 0–8초·루프) + 비주얼라이저 + 타이틀 + 가사 + grain/glow/vignette |
| `media/kimiko-ishizaka-goldberg-aria.mp3` + `.lrc` | Bach Goldberg Aria, Kimiko Ishizaka (CC0) + 이 QA용 원문 LRC |
| `media/lee-rosevere-red-danube.mp3` | Lee Rosevere — Red Danube (CC0) |
| `media/uniform-motion-citizen-grave.mp3` | Uniform Motion — Citizen Grave (PD) |
| `media/daniel-veesey-pathetique-adagio.ogg` | Daniel Veesey — Beethoven Pathétique (PD) |
| `media/vangogh-starry-night.jpg` | Van Gogh — The Starry Night (PD) |
| `media/lujiazui-night-720p.mp4` | 1280×720 30fps H.264 8초 — 기본 배경 영상 |
| `media/aurora-timelapse.webm` | 1920×1440 10fps VP9 1.5초 — WebM·짧은 클립 루프 |
| `media/motion-720p30.mp4` | 1280×720 30fps 12초 합성 모션 — 프레임 타이밍 기준 |
| `media/motion-360p30.webm` | 640×360 30fps 4초 VP9 — WebM 디코드 확인용 |
| `media/browser-1080p30.webm` | 1920×1080 30fps 3초 VP9 — Studio 프리뷰 대조용 |
| `media/portrait-360x640.mp4` | 세로 8초 — fit cover/contain/crop/stretch |
| `media/tone-clip.mp4` | 1280×720 8초 + 1 kHz 톤 — 영상 오디오 미포함 증명 |

실행:
```bash
cd /workspace/downloads/ljoma-rc2-qa/test-project
node ../../../worktrees/PKPilot0021/companion/dist/companion.mjs render \
  --project rc2-test-project.ljoma.json --media ./media --out ./out \
  --name rc2-test --width 1920 --height 1080 --fps 30 --quality standard --package
```

실측 결과(이번 RC2): 720프레임 / h264 1920×1080 30fps yuv420p / aac 48 kHz 2ch / A/V 0.000 s / faststart / YouTube 패키지 5종. 포스터 프레임: `screenshots/test-project-6s.png`, `screenshots/test-project-18s.png`.

---

## 남은 작업 (Codex가 이어받을 것)

1. macOS·Windows 실기에서 4절·5절 실행 → 결과 JSON 첨부.
2. 제약 없는 기기에서 60분 연속 렌더 1회 → `rc2-60min-report.json` 첨부.
3. `workflows` 권한 확보 후 7절대로 CI 등록.
4. 위 3개가 채워지면 `main` 병합과 공식 Release는 별도 판단(이번 작업 범위 밖).
