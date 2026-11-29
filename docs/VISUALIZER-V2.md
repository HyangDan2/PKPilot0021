# LJÓMA — Visualizer Engine V2

> 브랜치: `feat/visualizer-engine-v2` · 기준: `fix/rc2-release-closure` (`d28f1d9`)
> 범위: WO-01 ~ WO-07 (Geometry · Render Style · Motion Style · Dynamic Color · Inspector · Preset/Template · Rendering & Compatibility)
> 이 문서는 **구현된 것만** 기록한다.

---

## 1. 한 줄 요약

기존 Phase A/B 비주얼라이저 9종은 그대로 두고, 그 위에 **세 축(Geometry × Render Style × Motion Style) + 동적 색상**으로 조합하는 V2 엔진을 추가했다.
V2는 레이어 데이터에 `geometry`가 있을 때만 켜지므로, 저장된 프로젝트·템플릿·기존 프리셋은 한 픽셀도 달라지지 않는다.

```
VisualizerConfig.geometry  ── 있으면 → drawVisualizerV2()
                           └─ 없으면 → 기존 drawVisualizer() (무변경)
```

---

## 2. 새 모듈

| 파일 | 역할 |
| --- | --- |
| `src/core/visualizer/v2/types.ts` | Geometry 7 · Render Style 6 · Motion Style 6 · Palette 6 · 색상 모드 3 · 방향 3, 지원 매트릭스(`RENDER_MATRIX`), 프리셋 8종, 기본값 |
| `src/core/visualizer/v2/motion.ts` | Motion Style 프로파일(7개 파라미터)과 결정론적 변조(`modulateBars`, `shapeShift`) |
| `src/core/visualizer/v2/color.ts` | 팔레트 램프, 보간(`sampleRamp`), `solid`/`gradient`/`cycle` 페인트 생성 |
| `src/core/visualizer/v2/draw.ts` | 행/링/리본/리퀴드/터널 렌더러와 진입점 `drawVisualizerV2` |
| `src/core/visualizer/path.ts` | 두 엔진이 공유하는 `roundedRect`, 매끄러운 열린/닫힌 경로 |

`src/core/visualizer/draw.ts`는 `geometry`가 있으면 V2로 넘기고, `roundedRect`는 `path.ts`에서 재수출한다(기존 import 경로 유지).

---

## 3. WO별 구현

### WO-01 Geometry (7종)
`Circular · Elliptical · Linear · Mirror · Ribbon · Liquid · Tunnel`.
Circular/Elliptical은 **레이어 박스 자체가 타원**이므로 폭·높이·회전이 자유롭다(타원 법선 방향으로 유닛이 뻗는다).
기존 9종 프리셋(`linear·circular·mirrored·waveform·progress·dots·orbit·blocks·off`)은 삭제하지 않았다.

### WO-02 Render Style (6종)과 매트릭스
`Bar · Rounded Bar · Block · Dot · Line · Filled Wave`.

| Geometry | 지원 스타일 |
| --- | --- |
| Circular · Elliptical · Linear · Mirror | 6종 전부 |
| Ribbon · Liquid | Line · Filled Wave |
| Tunnel | Dot · Line · Filled Wave |

매트릭스 밖의 조합은 `clampRenderStyle`이 해당 지오메트리의 첫 스타일로 되돌린다.
Bar 설정: `Bar Count`, `Bar Width`, `Bar Spacing`, `Corner Radius`, `Direction`(Inward/Outward/Both). 링 지오메트리의 Bar는 타원 둘레 법선을 따라 방사형으로 뻗는다.

### WO-03 Motion Style (6종)
`SERENE · DREAMY · BOUNCY · GROOVY · POWERFUL · DRAMATIC`.
각 스타일은 **진폭 포락선, 응답 곡선(contrast), 탄성/오버슈트, 회복(잔상량), 파형 스무딩, 잔상, 다중 레이어**를 서로 다른 값으로 조절한다.
모든 변조는 `(bars, frame.time, style, speed, intensity)`의 순수 함수다 — 난수도, 히스토리도 쓰지 않으므로 **프리뷰와 익스포트가 같은 프레임에서 같은 그림**을 그린다.
Bar/Block/Dot도 스타일별로 그려지는 도형이 달라진다(단위 테스트가 6종 × 3스타일 조합을 비교 검증).

### WO-04 Dynamic Color
팔레트: `Aurora · Sunset · Ocean · Sakura · Inferno · Cosmic`.
모드: `Single Color`(직접 지정색) · `Gradient`(팔레트 또는 사용자 Stop) · `Dynamic Color Cycle`(시간에 대해 연속 이동, 램프는 보간으로 이어짐).
설정: 사용자 색, Gradient Stop 3개, Cycle Speed, Glow, Opacity(레이어 Transform).

### WO-05 Visualizer Inspector
기존 Inspector를 재설계하지 않고 Visualizer 섹션을 확장했다.
엔진 스위치(`Visualizer Engine V2`) → 프리셋 8버튼 → `Geometry / Render Style / Motion Style / Color Palette / Color Mode` → `Intensity / Speed / Glow / Trail` → 색상 섹션(모드별로 Single 색 또는 Stop 3개 + Cycle Speed) → Style Details(선택한 Render Style에 해당하는 항목만: Bar Width/Spacing/Corner Radius/Line Thickness/Ring Radius/Direction/Layer Count/Bar Count).
Position·Width·Height·Rotation·Opacity는 기존 Transform 섹션이 담당한다. 값 변경은 즉시 프리뷰 캔버스에 반영된다.

### WO-06 Preset & Template
내장 프리셋 8종: `Soft Breathing · Aurora Silk · Idol Bounce · City Groove · Bass Impact · Digital Beat · Stardust · Cinematic Rise`.
기존 템플릿 8종(NÓTT · REGN · DRAUMR · AURORA · NEON · KYRR · MÓÐA · STJARNA)은 이름·id·레거시 `preset` 값을 그대로 두고 V2 비주얼라이저 설정만 추가했다. 저장된 사용자 프로젝트는 `geometry`가 없으므로 기존 렌더러로 그대로 열린다.

### WO-07 Rendering & Compatibility
`sceneAt · analysisAt · renderFrame · frameSourcesAt · Companion · FFmpeg 파이프라인`은 손대지 않았다. V2는 `drawVisualizer` 안에서만 분기한다. RC2 배경 영상 렌더링도 그대로다(내보내기 QA로 확인).

---

## 4. 데이터 호환

- `VisualizerConfig`에 추가된 필드는 전부 optional이며, `geometry`가 없으면 V2 키는 열 때 제거된다(`repairVisualizer`).
- 손으로 고친 파일은 열 때 범위로 클램프된다(강도 0…3, 속도 0.05…4, 레이어 1…4, 스톱은 유효한 hex 2…4개).
- 스키마 버전은 3 그대로다(추가형 변경).

---

## 5. 검증 (Lean QA)

| 항목 | 결과 |
| --- | --- |
| `tsc --noEmit` (앱) | 통과 |
| `tsc -p tsconfig.companion.json` | 통과 |
| `vitest run` | 20개 파일 · 196개 테스트 통과 (기존 162 + V2 34) |
| `vite build` | 통과 |
| 프리셋 8종 Studio 적용 | 8/8 통과 (Inspector 클릭 경로) |
| Preview vs Companion still (City Groove) | PSNR 33 dB대 · 변경 픽셀 1%대 |
| RC2 배경 영상 + V2 still | 변경 픽셀 90% (영상이 실제로 그려짐) |
| MP4 Export | 1920×1080 · 30fps · 180프레임 · 6.0s · h264+aac |
| 브라우저 콘솔 오류 | 0건 |

산출물 경로: `/workspace/downloads/ljoma-visualizer-v2-qa/` (`samples/`, `screenshots/`, `frames/`, `browser-qa.json`).

재현:

```bash
node tools/qa-visualizer-v2.mjs --mode stills    # 프리셋 스틸
node tools/qa-visualizer-v2.mjs --mode matrix    # 지오메트리 × 스타일 커버리지
node tools/qa-visualizer-v2.mjs --mode samples   # 비교 MP4 6종
node tools/qa-visualizer-v2.mjs --mode browser   # Studio 스크린샷 · 프리뷰/렌더 패리티
node tools/qa-visualizer-v2.mjs --mode export    # Companion MP4 내보내기
```
