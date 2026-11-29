# LJÓMA — Music Visualization & Playlist Video Studio

> **Let the music become light.**
> SONA Music의 음원·앨범·플레이리스트·메타데이터·가사를 그대로 이어받아, 실제 음원 반응형 비주얼라이저로 유튜브 플레이리스트 영상을 만드는 HD2Lab 스튜디오.

| | |
| --- | --- |
| 제품 ID | `ljoma` |
| 저장소 | `HyangDan2/PKPilot0021` (PUBLIC, 독립 릴리스) |
| Upstream | `HyangDan2/PKPilot0016` @ `fe9d58a` (SONA / Hlýja Hljóm) |
| 스택 | React 19 · TypeScript · Vite 6 · Vitest 3 · Web Audio · Canvas 2D |
| 현재 상태 | **Phase C — Production Engine 완료** (브랜치 `feat/phase-c-production-engine`, base `feat/phase-b-creative-studio` `521d4d0`) |

LJÓMA는 범용 영상 편집기가 아니다. 음악을 넣으면 장면이 살아나는, 음악 기반 영상 제작 자동화에 집중한다.

## 실행

```bash
npm install
npm run dev              # http://localhost:5173/PKPilot0021/
npm run build            # tsc --noEmit + vite build
npm test                 # 145 unit tests
npm run preview          # built app

npm run companion:build  # 로컬 렌더링 컴패니언 번들 (esbuild)
npm run companion        # http://127.0.0.1:8765 — Studio의 Export가 자동 연결
```

Node 22 이상, 그리고 렌더링에는 **FFmpeg + FFprobe**가 필요하다(`FFMPEG`/`FFPROBE` 환경변수, PATH, 일반 설치 경로 순으로 탐색). 컴패니언은 `skia-canvas`(Chromium과 같은 Skia)로 프레임을 그리고 FFmpeg로 인코딩한다.

명령줄만으로도 렌더할 수 있다:

```bash
npm run render -- --project my.ljoma.json --media ./songs --out ~/Movies/LJOMA --package
node companion/dist/companion.mjs capabilities        # 이 기기에서 실제 검증된 인코더
node companion/dist/companion.mjs still  --project my.ljoma.json --media ./songs --time 12 --out f.png
```

## Phase B에서 되는 것 (Phase A 포함)

**Studio** — 5패널 다크 워크스페이스(상단 메뉴·툴바·Undo/Redo·Export, 좌측 Media/Playlist/Template, 중앙 16:9·9:16·1:1 프리뷰, 우측 Inspector, 하단 Timeline·Transport). 패널 리사이저, 드래그 앤 드롭, 키보드 단축키(Space · Ctrl/Cmd+Z · Shift+Z · Ctrl+S · Delete · 방향키 · Home/End · Esc), 프리뷰 전체화면, 자동 저장(localStorage)과 복원, 파일명 기준 오디오 재연결.

**Audio & Playlist** — 로컬 MP3/WAV/FLAC/AAC 등 import(SONA 라우터가 네이티브/ffmpeg.wasm 선택), LRC 동봉 import, SONA `LibrarySnapshot` 메타데이터 import, 곡 순서 변경, 곡별 Trim·볼륨·Fade in/out·Crossfade, 피크 정규화, 전체 길이 자동 계산, 실제 디코딩 기반 파형, 곡 전환 마커와 YouTube 챕터 문자열. **원본 음원 파일은 절대 수정하지 않는다.**

**Scene & Visualizer** — 레이어 6종(배경 이미지, 배경 영상, 앨범 아트워크, 비주얼라이저, 텍스트, 가사)과 공통 속성(위치·크기·회전·불투명도·표시·잠금·Z-order·시작/끝·Blend). 캔버스에서 직접 선택·이동·8핸들 크기 조절·회전 핸들, Inspector 양방향 동기화, Undo/Redo. 속성별 **키프레임 애니메이션**(X/Y/W/H/회전/불투명도, linear·ease 보간)과 타임라인 키프레임 트랙. 비주얼라이저 9종(Linear·Mirrored·Blocks·Dots·Circular·Orbit·Waveform·Progress·OFF) — 모두 실제 FFT 분석이며 **랜덤 애니메이션은 없다**. 가사는 LRC 타임스탬프로 동기화되고 fade/scroll 전환·전후 줄 페이드·배경 박스를 지원한다.

**Creative Studio (Phase B)** — 8종 감성 템플릿(NÓTT·REGN·DRAUMR·AURORA·NEON·KYRR·MÓÐA·STJARNA) 원클릭 적용과 사용자 템플릿 저장/JSON Export·Import. 결정론적 시드 기반 효과(Rain·Snow·Particle·Film Grain·Glow·Vignette·Ken Burns·Audio Reactive Zoom). 타임라인 클립 이동·Trim·스냅·줌. 프로젝트 `.ljoma.json` 저장/복원, 자동 저장·복구, 오디오 재연결, `schemaVersion 2` 마이그레이션.

**Production Engine (Phase C)** — 웹 Studio는 그대로 두고, 로컬 **Rendering Companion**(Node, 127.0.0.1 전용·Origin 검증·세션 토큰·출력 경로 제한)이 FFmpeg로 실제 MP4를 만든다. 오프라인 오디오 믹스(트림·게인·페이드·크로스페이드·정규화, 블록 스트리밍), 결정론적 프레임(`frameIndex / fps`, 배경 영상 프레임 정확 사용), 인코더 실동작 검증(VideoToolbox/NVENC/QSV/AMF/libx264)과 폴백, FFprobe 최종 검증, 잡 상태머신(Pending→…→Completed/Failed/Cancelled)과 취소·재시도, Export 패널(6 프리셋·해상도·fps·품질·인코더·화면비 정책·예상 크기), YouTube 패키지(`playlist.mp4`·`thumbnail.jpg`·`description.txt`·`chapters.txt`·`project.json`). 실측 성능과 프리뷰/렌더 일치 결과는 [docs/QA-PHASE-C.md](docs/QA-PHASE-C.md).

## 아직 아닌 것

Phase D 범위와, Phase C에서 의도적으로 남긴 항목은 [docs/BACKLOG.md](docs/BACKLOG.md)에 있다. 계약 함수는 [docs/PHASE-C-CONTRACT.md](docs/PHASE-C-CONTRACT.md), 구현 기록은 [docs/PHASE-C.md](docs/PHASE-C.md).

## 구조

```
src/upstream/sona/   SONA fe9d58a vendored 복사본 + 어댑터 (단방향)
src/core/            audio · scene · project · visualizer · render
src/app/             StudioController (프로젝트·디코딩·엔진·큐)
src/components/      TopBar · LeftPanel · PreviewStage · Inspector · AnimationPanel · EffectsPanel · Timeline · Transport
companion/           로컬 렌더링 컴패니언 (server · jobs · render · ffmpeg · canvas · audio · ytpackage · cli)
docs/                ARCHITECTURE.md · PHASE-C-CONTRACT.md · PHASE-C.md · QA-PHASE-A/B/C.md · BACKLOG.md
```

Preview와 Render는 같은 `ProjectState` JSON, 같은 `sceneAt`/`renderFrame`, 같은 `analysisAtBuffer`(그리고 같은 토큰·가사·비주얼라이저 계산 `src/core/render/sources.ts`)를 쓴다. 자세한 설계는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)와 [docs/PHASE-C-CONTRACT.md](docs/PHASE-C-CONTRACT.md).

## Upstream 계약

SONA는 음악 데이터의 원본이며 읽기 전용이다. LJÓMA는 `fe9d58a`의 코어 9개 파일을 **바이트 동일 복사본**으로만 사용하고, `UPSTREAM_LOCK.json`에 SHA와 파일 해시를 고정한다. 전체 포크·양방향 의존·원격 수정은 금지다.

```bash
npm run upstream:verify
node tools/sync-sona.mjs --verify --checkout /path/to/PKPilot0016
```

자세한 절차는 [docs/UPSTREAM.md](docs/UPSTREAM.md).

## QA

```bash
npm run build
# Phase A (23 checks)
node tools/qa-phase-a.mjs --out ../downloads/ljoma-phase-a-qa --fixtures ../downloads/ljoma-phase-a-qa/fixtures
# Phase B (40 checks) — 절대 경로 권장
CHROMIUM_PATH=... LD_LIBRARY_PATH=... \
node tools/qa-phase-b.mjs --out /workspace/downloads/ljoma-phase-b-qa --fixtures /workspace/downloads/ljoma-phase-b-qa/fixtures
```

헤드리스 Chromium(1440×900)에서 실제 음원·LRC·배경 PNG·WebM을 import하고, 8종 템플릿·효과·회전/잠금·키프레임·스냅/Trim/재정렬·LRC 가사·비주얼라이저 9종·프로젝트 저장/복원/마이그레이션·결정론(픽셀 해시)까지 40개 항목을 확인한다. 테스트 음원은 `python3 tools/make-test-audio.py <out-dir>`로 생성한다. 결과: [docs/QA-PHASE-B.md](docs/QA-PHASE-B.md).

## CI

**미등록.** GitHub App에 `workflows` 권한이 없어 `.github/workflows/`를 추가·수정할 수 없다. 워크플로 템플릿은 [`docs/ci.yml.example`](docs/ci.yml.example)에 있고, 권한 승인 후 그대로 등록하면 `upstream:verify → tsc → vitest → vite build`가 돈다. 그때까지의 검증 근거는 로컬 정적 검증과 헤드리스 QA다(`docs/QA-PHASE-B.md`, OPS-01). GitHub Pages 배포는 `main` 머지 후 PO 승인 단계다.
