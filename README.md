# LJÓMA — Music Visualization & Playlist Video Studio

> **Let the music become light.**
> SONA Music의 음원·앨범·플레이리스트·메타데이터·가사를 그대로 이어받아, 실제 음원 반응형 비주얼라이저로 유튜브 플레이리스트 영상을 만드는 HD2Lab 스튜디오.

| | |
| --- | --- |
| 제품 ID | `ljoma` |
| 저장소 | `HyangDan2/PKPilot0021` (PUBLIC, 독립 릴리스) |
| Upstream | `HyangDan2/PKPilot0016` @ `fe9d58a` (SONA / Hlýja Hljóm) |
| 스택 | React 19 · TypeScript · Vite 6 · Vitest 3 · Web Audio · Canvas 2D |
| 현재 상태 | **Phase A — Foundation 완료** (브랜치 `feat/phase-a-foundation`) |

LJÓMA는 범용 영상 편집기가 아니다. 음악을 넣으면 장면이 살아나는, 음악 기반 영상 제작 자동화에 집중한다.

## 실행

```bash
npm install
npm run dev        # http://localhost:5173/PKPilot0021/
npm run build      # tsc --noEmit + vite build
npm test           # 66 unit tests
npm run preview    # built app
```

Node 22 이상.

## Phase A에서 되는 것

**Studio** — 5패널 다크 워크스페이스(상단 메뉴·툴바·Undo/Redo·Export, 좌측 Media/Playlist/Template, 중앙 16:9·9:16·1:1 프리뷰, 우측 Inspector, 하단 Timeline·Transport). 패널 리사이저, 드래그 앤 드롭, 키보드 단축키(Space · Ctrl/Cmd+Z · Shift+Z · Ctrl+S · Delete · 방향키 · Home/End · Esc), 프리뷰 전체화면, 자동 저장(localStorage)과 복원, 파일명 기준 오디오 재연결.

**Audio & Playlist** — 로컬 MP3/WAV/FLAC/AAC 등 import(SONA 라우터가 네이티브/ffmpeg.wasm 선택), LRC 동봉 import, SONA `LibrarySnapshot` 메타데이터 import, 곡 순서 변경, 곡별 Trim·볼륨·Fade in/out·Crossfade, 피크 정규화, 전체 길이 자동 계산, 실제 디코딩 기반 파형, 곡 전환 마커와 YouTube 챕터 문자열. **원본 음원 파일은 절대 수정하지 않는다.**

**Scene & Visualizer** — 레이어 5종(배경, 앨범 아트워크, 비주얼라이저, 텍스트, 가사)과 공통 속성(위치·크기·회전·불투명도·표시·Z-order·시작/끝·Blend). 캔버스에서 직접 선택·이동·크기 조절, Inspector 양방향 동기화, Undo/Redo. 비주얼라이저는 Linear/Circular/Mirrored Spectrum, Waveform, Progress, OFF — 모두 실제 FFT 분석(Hann + radix-2, 72 로그 밴드)이며 **랜덤 애니메이션은 없다**. 가사는 LRC 타임스탬프로 동기화된다.

## 아직 아닌 것

Phase B/C 범위다: Visual Effects 13종, 배경 **영상** 레이어, 타이포그래피/가사 애니메이션, 클립 이동·스냅·키프레임, 8종 템플릿(NÓTT·REGN·DRAUMR·AURORA·NEON·KYRR·MÓÐA·STJARNA), FFmpeg 렌더, YouTube Export 패키지, 최근 프로젝트/포터블 내보내기. 자세한 경계는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 6장.

## 구조

```
src/upstream/sona/   SONA fe9d58a vendored 복사본 + 어댑터 (단방향)
src/core/            audio · scene · project · visualizer · render
src/app/             StudioController (프로젝트·디코딩·엔진·큐)
src/components/      TopBar · LeftPanel · PreviewStage · Inspector · Timeline · Transport
docs/                ARCHITECTURE.md (아키텍처·마일스톤) · UPSTREAM.md (고정·동기화 계약)
```

Preview와 (Phase C) Render는 같은 `ProjectState` JSON, 같은 `renderScene`, 같은 `gainAt`·`buildFrame`을 쓴다. 자세한 설계는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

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
node tools/qa-phase-a.mjs --out ../downloads/ljoma-phase-a-qa --fixtures ../downloads/ljoma-phase-a-qa/fixtures
```

헤드리스 Chromium(1440×900)에서 실제 음원 3곡 + LRC를 import하고, 프리뷰 렌더·레이어 드래그·Undo·재생·곡 이동·비율 전환·패널 리사이저·드래그 앤 드롭·자동 저장 복원·재연결까지 22개 항목을 확인하고 스크린샷을 남긴다. 테스트 음원은 `python3 tools/make-test-audio.py <out-dir>`로 결정론적으로 생성한다.

## CI

`.github/workflows/ci.yml` — push/PR마다 `tsc --noEmit` → `vitest run` → `vite build`. GitHub Pages 배포는 `main` 머지 후 PO 승인 단계에서 붙인다.
