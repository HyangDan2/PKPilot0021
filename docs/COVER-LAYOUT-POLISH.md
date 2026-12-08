# Cover Layout — Unified Cover Layout Module

> 작업 범위: `PKPilot0021` (LJÓMA) · 브랜치 `feat/cover-layout-polish` · 기준선 `origin/refactor/unified-visualizer` (`a01363f`)
> 이 문서는 구현된 것만 적는다. 검증하지 못한 항목은 맨 끝의 **UNVERIFIED**에 모아 둔다.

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
- 프리셋은 **가사 레이어를 숨긴다**(삭제 아님). 커버 프레임은 제목·부제·메타의 프레임이고, 가사는 다른 프레임의 일이다. Layers의 눈 아이콘으로 되돌릴 수 있고 Undo도 된다.
- 프리셋을 적용한 뒤 값을 하나라도 바꾸면 패널 상태가 `사용자 조정`이 된다(현재 레이어가 어느 프리셋과도 일치하지 않으므로).

## 7. 코드

| 파일 | 역할 |
| --- | --- |
| `src/core/cover/types.ts` | 어휘·기본값·모드 표 |
| `src/core/cover/presets.ts` | 4 프리셋, 스펙트럼 박스, 프리셋 일치 판정 |
| `src/core/cover/apply.ts` | 씬 → `CoverState` 읽기, 상태 → 씬 쓰기, 프리셋 적용 |
| `src/core/render/backdrop.ts` | 배경 표현 렌더(절반 해상도 블러, 오버레이, 휘도 가드) |
| `src/core/render/scene.ts` | 배경/앨범아트 프레임 드로잉(기존 경로 안에서) |
| `src/components/CoverLayoutPanel.tsx` | Inspector `커버` 탭 패널 |
| `tools/cover-layout/main.ts` · `run.mjs` | 실렌더 QA(스틸 12장 + 시트 4장) |
| `tools/cover-layout/parity.mjs` | Preview/Export PSNR·SSIM |
| `tools/cover-layout/ui.mjs` | Desktop/Mobile UI 스크린샷 |

## 8. 검증

```
npm run build          # tsc --noEmit && vite build
npx vitest run         # 468 tests (커버 29 포함)
node tools/cover-layout/run.mjs     # 실렌더 스틸·비교 시트
node tools/cover-layout/parity.mjs  # Preview/Export PSNR·SSIM
node tools/cover-layout/ui.mjs      # Desktop 1440×900 / Mobile 390×844
node tools/cover-layout/live-smoke.mjs  # 배포된 /beta/ 라이브 스모크
```

산출물: `/workspace/downloads/ljoma-cover-layout/`
`01-presets/`(4종 + 4-up 시트) · `02-ui/`(데스크톱·모바일) · `03-background-modes/`(6종) · `04-album-frames/`(6종) · `05-typography/` · `06-parity/`(비교 이미지 + `parity-report.json`) · `samples/`(요구 샘플 7종).

## 9. UNVERIFIED

- **iOS Safari 실기**: 이 환경에서 확인하지 못했다. 특히 `ctx.filter` 블러와 대용량 data URL 배경의 디코딩은 실기에서 다시 봐야 한다.
- **밝은/어두운 테마 전환 시 캔버스**: 캔버스는 테마와 무관하게 같은 그림을 그린다(변경 없음). UI 패널만 테마 토큰을 쓴다.
- **초대형 앨범아트(4000px+)에서의 절반 해상도 캐시 메모리**: 크기별 캐시는 (그림·크기·블러) 키로 무한정 늘지 않지만, 배경 그림을 여러 장 번갈아 쓰는 프로젝트에서의 장기 메모리는 측정하지 않았다.
- **가사 레이어를 켠 상태의 커버 프레임**: 4 프리셋은 가사를 숨긴다. 가사를 켜면 기본 위치(레거시 값)에 그려지므로 겹칠 수 있다 — 프리셋이 가사 위치까지 정하지는 않는다.
