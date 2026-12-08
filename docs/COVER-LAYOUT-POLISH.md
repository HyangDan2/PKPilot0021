# Cover Layout — Unified Cover Layout Module

> 작업 범위: `PKPilot0021` (LJÓMA) · 브랜치 `feat/cover-layout-polish` · 기준선 `origin/refactor/unified-visualizer` (`a01363f`)
> 이 문서는 구현된 것만 적는다. 검증하지 못한 항목은 맨 끝의 **UNVERIFIED**에 모아 둔다.
> 2026-12-08 — **WO — Cover Layout Lyrics Integration**으로 가사 레이어까지 같은 모듈에 들어왔다(6~8절).

플레이리스트 영상의 첫인상은 커버 프레임이다. 이 모듈은 **배경 처리 · 앨범아트 프레임 · Title/Subtitle/Meta 타이포그래피**를 하나의 단위로 다루고, 네 가지 레이아웃 프리셋으로 그 셋을 한 번에 배치한다. Visualizer 엔진·VFX·렌더 파이프라인은 건드리지 않았다.

---

## 1. 왜 새 렌더러가 아니라 레이어인가

커버 모듈은 자체 캔버스를 그리지 않는다. 이미 있는 세 종류 레이어(`background-image`/`background-video`, `album-artwork`, `text`)의 **데이터를 쓰고**, `renderScene`이 그 레이어를 그린다.

```
사용자 조작
  └─ CoverLayoutPanel ──► StudioController.applyCoverPreset / updateCover…
        └─ core/cover/apply.ts ──► ProjectState (레이어 데이터) ──► 저장·Undo·자동저장
              └─ renderScene ──► 미리보기 캔버스 (Studio)
                             └─ Companion renderFrame ──► MP4 프레임
```

이 구조라서:

- **Preview = Export**: 두 경로가 같은 `renderScene`을 호출한다. 커버를 따로 그리는 코드가 없으므로 "미리보기와 내보내기가 다를 수 있는 지점"이 생기지 않는다.
- **Undo/Redo·프로젝트 저장/불러오기**: 씬의 레이어가 유일한 진실이므로 기존 기능이 그대로 동작한다. 프리셋 적용은 `commit` 한 번 = Undo 한 단계.
- **수동 조정**: 패널은 `readCoverState(project)`로 현재 프레임을 읽어 값을 보여주고, 조정은 다시 레이어에 쓴다. 패널이 프레임과 어긋날 수 없다.
- **Visualizer/VFX 불변**: 엔진·설정은 그대로다. 프리셋은 스펙트럼이 놓이는 **박스**만 정한다(커버와 제목을 가로지르지 않도록).

## 2. 데이터

`src/core/scene/types.ts`의 선택 필드로만 추가했다. 값이 없으면 예전 프로젝트는 한 픽셀도 달라지지 않는다.

| 위치 | 필드 |
| --- | --- |
| `BackgroundData` / `BackgroundVideoData` | `coverMode`, `tint`, `tintOpacity`, `vignette`, `scrim`, `readability`, `coverSource` |
| `ArtworkFrame` | `frame`(6종 추가), `borderWidth`, `shadowIntensity`, `padding`, `glowColor` |
| `TextData` | `role` (`title`/`subtitle`/`meta`) |

`repairBackgroundImage`/`repairLayer`가 이 필드들을 보존·클램프하므로 저장→불러오기에서 값이 사라지지 않는다(`tests/unit/cover-layout.test.ts`).

## 3. 배경 표현 (6 모드)

`original` · `blurred` · `dimmed` · `tinted` · `blurred-dimmed` · `blurred-cover`.
모드는 이름 붙은 상태이고, 실제 값은 `blur`/`dim`/`tint`/`tintOpacity`/`vignette`/`scrim`/`scale`/`position`이다. 슬라이더로 값을 바꾸면 모드 이름이 값에서 다시 계산된다(`modeFromBackdrop`).

컨트롤: `Blur Amount`, `Dim Amount`, `Tint Color`, `Tint Opacity`, `Vignette`, `Bottom Scrim`, `Background Scale`, `Position X/Y`, `밝은 배경 자동 보정(가독성 보호)`.

두 가지 디테일:

- **저품질 확대 방지** — 그림을 먼저 절반 해상도 표면에 매끄럽게 한 번 그리고(정적 그림은 (그림·크기·블러) 키로 캐시), 그 표면을 목적 크기로 늘리며 `blur()`를 건다. 블록 노이즈가 생기는 업스케일 경계가 블러 뒤로 사라지고, 큰 반경 가우시안 비용도 절반이 된다. 영상 배경은 매 프레임 새로 디코드되므로 캐시 없이 목적 공간에서 바로 블러한다(디코드 소스 자체가 매끄럽다).
- **가독성 보호** — 켜져 있으면 그림의 평균 휘도를 16×16 다운샘플에서 읽어(정적 그림은 캐시) 중간 회색 이상일 때 최대 0.26까지 어둡게 더한다. 흰 앨범 표지가 제목을 삼키지 않는다.

## 4. 앨범아트 프레임 (6종)

`plain-square` · `rounded-cover` · `thin-border` · `soft-shadow` · `glass-frame` · `glow-frame`.

- 컨트롤: `Frame Style`, `Corner Radius`, `Border Width`, `Shadow Intensity`, `Padding`, `Scale`, `Position X/Y`, `Fit`.
- 원칙: 테두리는 최대 4px, 하이라이트는 유리 판 상단의 한 줄(알파 ≤ 0.10), 글로우는 그림 뒤의 넓은 저알파 방사광. 두꺼운 외곽선·베벨·번쩍임 없음.
- 기존 `none`/`card`/`vinyl`은 그대로 그려진다(이전 빌드로 연 프로젝트 안전).

## 5. 타이포그래피

세 역할(`title`/`subtitle`/`meta`)이 각각 자기 `TextData`를 가진다.

- 컨트롤: `Font Family`, `Font Weight`, `Font Size`, `Letter Spacing`, `Line Height`, `Text Alignment`, `Text Color`, `Soft Shadow`, `Backplate`(+색·불투명도), `Uppercase`, 위치/박스 폭.
- 폰트는 저장소에 번들된 Pretendard(Regular/Medium/SemiBold/Bold)만 제공한다. 패널의 Weight 선택지도 그 네 값으로 제한했다 — 내보내기에 없는 굵기를 고르면 브라우저가 합성한 굵기와 Skia가 고른 정적 컷이 달라져 "미리보기 ≠ 내보내기"가 되기 때문이다.
- 기본 토큰: Title `{{title}}`, Subtitle `{{artist}}`, Meta `{{album}} · {{year}}`. 빈 값이면 그 줄은 그려지지 않는다.

## 6. 레이아웃 프리셋 (4종)

| 프리셋 | 배경 | 앨범아트 | 타이포 |
| --- | --- | --- | --- |
| **Cover Left** | blurred + dimmed | 왼쪽 1/3, soft shadow | 오른쪽 열, 좌측 정렬 |
| **Center Focus** | dimmed + vignette | 중앙, rounded cover | 하단 중앙, 커버 아래 스펙트럼 |
| **Bottom Card** | blurred cover + 강한 하단 스크림 | 하단 밴드 왼쪽, thin border | 밴드 오른쪽, 좌측 정렬 |
| **Floating Frame** | blurred + violet tint | 중앙, glow frame | 하단 중앙 |

- 세로(9:16)는 별도 값으로 쌓는다(`coverPresetState(id, comp)`).
- 프리셋 한 번 = `commit` 한 번. 배경·아트·세 역할·스펙트럼 박스가 모두 한 Undo 단계다.
- 프리셋은 **가사 레이어를 건드리지 않는다**. 켜져 있으면 그대로 켜진 채로, 꺼져 있으면 꺼진 채로 둔다(Lyrics Integration, 6절).
- 프리셋을 적용한 뒤 값을 하나라도 바꾸면 패널 상태가 `사용자 조정`이 된다(현재 레이어가 어느 프리셋과도 일치하지 않으므로).

## 7. 가사 통합 (WO — Cover Layout Lyrics Integration)

새 가사 엔진은 만들지 않았다. 이미 있는 `lyrics` 레이어·LRC 파서·타임라인·`lyricsView`를 그대로 쓰고, **어디에 놓고 어떻게 입힐지**만 커버 모듈이 정한다.

### 7.1 레이아웃이 가사 자리를 비켜준다

프리셋마다 **가사 포함 변형**(`coverPresetWithLyrics`)이 따로 있다. 가사 레이어가 켜져 있으면 그 변형이, 꺼져 있으면 원래 수치가 적용된다.

| 프리셋 | 가사 밴드 (16:9) | 커버 그룹이 하는 일 |
| --- | --- | --- |
| Cover Left | 오른쪽 열 `x .66 · w .5`, y `.68…955`, 좌측 정렬 | 앨범아트를 살짝 올리고 줄여 오른쪽 열 전체를 비운다 |
| Center Focus | `x .5 · w .78`, y `.43…712` | 아트를 위로 올려 가사 밴드를 만들고 제목 블록은 아래로 |
| Bottom Card | `x .5 · w .8`, y `.10…48` | 하단 카드는 그대로, 위쪽 빈 하늘을 가사에 준다 |
| Floating Frame | `x .5 · w .76`, y `.745…955` | 아트·제목·스펙트럼을 위로 모아 아래를 비운다 |

- 가사 밴드 높이는 `min(남는 높이, 그 표현이 필요한 높이)` — 표현이 필요한 만큼만 쓰고, 좁으면 컨텍스트 줄부터 버린다.
- 가사 레이어의 ON/OFF는 사용자의 것이다. 프리셋은 `visible`을 **바꾸지 않는다**. Layers의 눈 아이콘은 `setLyricsVisible()`을 거쳐 지금 레이아웃을 가사 포함 형태로 다시 잡는다(되돌리기 한 단계).
- 프리셋 4종 × 16:9·9:16·1:1 × 표현 4종 = 48조합에서 **앨범아트·Title·Subtitle·Meta·Visualizer·가사 박스가 서로 겹치지 않음**을 단위 테스트가 박스 기하로 확인한다.

### 7.2 가사 표현 4종

`LyricsData`만 바꾼다(새 필드 없이 저장·불러오기·내보내기가 그대로 동작).

| 표현 | 크기(1920 기준) | 컨텍스트 | 전환 | 특징 |
| --- | --- | --- | --- | --- |
| Minimal Caption | 34px | 0줄 | fade 0.28s | 한 줄 캡션, 얇은 판(α .34) |
| Lyric Focus | 46px | 앞뒤 1줄 (α .42) | fade 0.40s | 현재 줄 중심 |
| Scrolling Lyrics | 35px | 앞뒤 2줄 (α .30) | scroll | 줄이 바뀌면 위로 흐른다 |
| Cinematic Lyrics | 43px | 앞뒤 1줄 (α .34) | fade 0.75s | 넓은 자간(+1.1px), 긴 크로스페이드 |

크기는 컴포지션 **폭**에 비례한다 — 9:16에서도 같은 위계가 유지된다.

### 7.3 타이포그래피 통일 (제목 ↔ 가사)

`followCover`가 켜져 있으면 가사는 커버의 Title/Subtitle에서 **패밀리·굵기·자간·행간·색**을 가져온다(현재 줄 = Title 색, 앞뒤 줄 = Subtitle 색, 굵기는 번들된 4종으로 스냅). 제목을 고치면 가사가 따라오고, 가사 값을 직접 만지면 링크가 자동으로 풀린다(다음 제목 수정이 사용자의 값을 덮지 않도록).

- 앞뒤 줄 불투명도는 `contextOpacity`(기본 0.72, 표현별 0.30~0.44)로 낮게, 현재 줄만 1.0.
- 외곽선은 표현 프리셋에서 끄고(`outline: false`), 그림자는 `size × 0.28`의 얕은 값 — 과한 발광·외곽선 없음.

### 7.4 그리는 규칙

- **무가사 음원은 아무것도 그리지 않는다.** 표현을 적용하면 `fallback`이 빈 문자열이 되어 placeholder도, 빈 판도, 예약된 영역도 남지 않는다. (레거시 레이어가 `fallback`을 직접 채워 둔 경우는 예전처럼 그린다.)
- **줄은 상자 밖으로 나가지 않는다.** 줄마다 `wrapText`로 레이어 폭에 맞춰 접고(한글·영문·일본어 동일), `fitToBox`인 레이어는 상자 높이를 넘으면 먼 곳의 컨텍스트 줄부터 버린다. 현재 줄이 마지막까지 남는다.
- **Seek 동기화**는 기존 `lyricsView` 그대로 — 재생 위치만 넣으면 현재 줄·진행도·남은 시간이 나온다.

## 8. 코드

| 파일 | 역할 |
| --- | --- |
| `src/core/cover/types.ts` | 어휘·기본값·모드 표 |
| `src/core/cover/presets.ts` | 4 프리셋, 스펙트럼 박스, 프리셋 일치 판정 |
| `src/core/cover/lyrics.ts` | 가사 포함 변형 4종, 가사 밴드, 표현 4종, 타이포 연동 |
| `src/core/cover/apply.ts` | 씬 → `CoverState` 읽기, 상태 → 씬 쓰기, 프리셋·가사 적용 |
| `src/core/render/backdrop.ts` | 배경 표현 렌더(절반 해상도 블러, 오버레이, 휘도 가드) |
| `src/core/render/scene.ts` | 배경/앨범아트 프레임 + 가사 블록 드로잉(줄바꿈·상자 맞춤) |
| `src/core/render/lyrics.ts` | `lyricsView`·`lineOpacity`(+컨텍스트 반경) |
| `src/components/CoverLayoutPanel.tsx` · `CoverLyricsPanel.tsx` | Inspector `커버` 탭 + Lyrics 그룹 |
| `src/components/Inspector.tsx` | 레이어 `스타일` 탭의 가사 표현 칩, 눈 아이콘 → `setLyricsVisible` |
| `tools/cover-layout/main.ts` · `run.mjs` | 커버 실렌더 QA |
| `tools/cover-layout/lyrics.ts` · `lyrics-run.mjs` | 가사 실렌더 QA(레이아웃×표현 16장, 언어 12장, 무가사 4장, 세로 8장, 비교 시트) |
| `tools/cover-layout/lyrics-parity.mjs` | 가사 Preview/Export PSNR·SSIM (11 케이스) |
| `tools/cover-layout/lyrics-ui.mjs` | Desktop/Mobile UI 스크린샷 |
| `tools/cover-layout/lyrics-video.ts` · `lyrics-video.mjs` | 가사 레이아웃별 실제 재생 클립 4종(MP4 30초) |
| `tools/cover-layout/masan-e2e.mjs` · `masan-project.ts` · `masan-render.mjs` | 실곡 E2E — 원곡 전체 MP4 제작·검증(분할 렌더·이음) |

## 9. 검증

```
npm run build          # tsc --noEmit && vite build
npx vitest run         # 546 tests (커버 30 + 가사 75 포함)
node tools/build-companion.mjs      # 컴패니언 재빌드(내보내기 경로)
node tools/cover-layout/run.mjs     # 커버 실렌더 스틸·비교 시트
node tools/cover-layout/lyrics-run.mjs   # 가사 실렌더 스틸·비교 시트
node tools/cover-layout/lyrics-parity.mjs # 가사 Preview/Export PSNR·SSIM
node tools/cover-layout/lyrics-video.mjs  # 가사 레이아웃별 재생 클립 4종
node tools/cover-layout/lyrics-ui.mjs    # Desktop 1440×900 / Mobile 390×844
node tools/cover-layout/live-smoke.mjs   # 배포된 /beta/ 라이브 스모크
```

산출물:
- `/workspace/downloads/ljoma-cover-layout/` — `01-presets/` · `02-ui/` · `03-background-modes/` · `04-album-frames/` · `05-typography/` · `06-parity/` · `samples/`
- `/workspace/downloads/ljoma-cover-lyrics/` — `01-video/`(가사 레이아웃별 재생 MP4 4종) · `02-ui/`(데스크톱·모바일) · `03-lyrics/`(레이아웃×표현 16장 + 표현별 시트 4장) · `04-languages/`(한글·영문·일본어) · `05-no-lyrics/` · `06-portrait/` · `07-comparison.png` · `08-parity/`(비교 이미지 + `lyrics-parity-report.json`)
- `/workspace/downloads/ljoma-masan-e2e/` — 원곡 전체 MP4 + 프로젝트 파일 + 대표 장면 + 정합성 수치

## 10. UNVERIFIED

- **iOS Safari 실기**: 이 환경에서 확인하지 못했다. 특히 `ctx.filter` 블러와 대용량 data URL 배경의 디코딩은 실기에서 다시 봐야 한다.
- **밝은/어두운 테마 전환 시 캔버스**: 캔버스는 테마와 무관하게 같은 그림을 그린다(변경 없음). UI 패널만 테마 토큰을 쓴다.
- **초대형 앨범아트(4000px+)에서의 절반 해상도 캐시 메모리**: 크기별 캐시는 (그림·크기·블러) 키로 무한정 늘지 않지만, 배경 그림을 여러 장 번갈아 쓰는 프로젝트에서의 장기 메모리는 측정하지 않았다.
- **스페이스 없는 초장문 CJK 한 줄**: 100자 이상 띄어쓰기 없는 줄은 글자 단위로 접히지만, 한 행에 들어가는 글자 수가 많은 만큼 컨텍스트 판독성은 실기 화면에서 다시 봐야 한다.
- **커버 아트가 미리보기에 안 뜨는 경우** — Studio의 `artworkDataUrl` 상한이 240KB이고, vendored SONA 파서는 WAV의 ID3 APIC과 FLAC의 PICTURE 블록을 읽지 못한다. 내보내기(ffmpeg)는 셋 다 읽으므로, 그런 파일은 **미리보기만 커버가 비어 보인다**(E2E에서 확인, 이번 WO 범위 밖).
- **전면 블러 배경의 미세 차이** — Preview/Export 잔차(구조 PSNR 29.8dB, changed 1.9%)의 대부분은 전면 가우시안 블러를 Chromium과 Skia가 조금 다르게 계산하는 데서 온다.
- **직접 만든(프리셋과 무관한) 커버에 가사를 켠 경우**: 남는 공간을 재어 배치하지만, 커버가 화면을 꽉 채운 배치는 밴드가 좁아 컨텍스트 줄이 줄어든다 — 패널의 Position/Box 슬라이더로 조정하는 것을 전제로 한다.
