# LJÓMA V3 — Gate 1: Creative PoC

기준 `origin/main` `8233622` (Stability Correction). 브랜치 `feat/v3-creative-effects`.
Gate 1은 **PoC 게이트**다: TRACK 1(Colorful Visualizer) 4모드와 TRACK 2(VFX Layer) Phase 1
3종만 구현하고, Main Merge·정식 Release·Phase 2 VFX(Shockwave / Light Streak / Prism Light)는
승인 전 하지 않는다.

## 1. TRACK 1 — Color Rendering Modes

FFT·Audio Engine·Visualizer Engine(V2 기하/렌더 스타일/모션)은 건드리지 않았다. 색이 **어디서
오는지**만 새 축(`colorRender`)으로 얹었다. 값이 없는 프로젝트는 이전과 완전히 같은 그림을 그린다
(`unitColorizer()`가 `null` → 기존 단일 페인트 경로).

| 모드 | 색의 출처 | 구현 |
| --- | --- | --- |
| `chromatic-spectrum` | 위치(u) | `hue = 기준색 + spread·360·u`. u는 링에서 감기는 연속 함수라 인접 유닛은 몇 도 차이, 이음새는 처음 색으로 닫힌다. |
| `gradient-sweep` | 위치 + 시간 | 사용자 Stop(2~4색)의 색상환을 `colorSpeed`로 흘린다. 원형은 원주 순환, 직선은 좌우 이동, 방향 3종(순방향/역방향/왕복). |
| `energy-chromatic` | FFT 진폭 | 조용하면 기준색 근처·어둡게, 크면 색상환을 더 돌고 밝게. 시간항이 없어 같은 음량은 같은 색. |
| `iridescent` | 위치 + 시간(아주 느림) | 두 개의 비정수배 사인파 + 0.06 Hz 드리프트. 파스텔(s 0.4~0.45, l 0.52~0.88), 알파 변조 없음 → 점멸 없음. |

공통 설정: Color Rendering Mode, 사용자 지정 색(기존 Stop/팔레트 재사용), Saturation,
Color Speed, Color Spread, Audio Reactivity, Direction, Glow Intensity(조형 Glow와 독립 배수),
Core Color(AE 중심선이 있는 레이어에서만 노출 — 실제로 쓰이는 자리에만 보인다).

그리기 연결:
- `drawRow` / `drawRing` / `drawRibbon` / `drawLiquid` / `drawTunnel`: 유닛별 색을 직접 지정
  (bar · rounded-bar · block · dot · line · fine-bar · spike). 연속 도형(filled-wave · thin-wave)은
  행은 샘플 그라디언트, 링은 유닛 quad, 곡선은 구간별 스트로크(`strokePathColored`)로 색을 잇는다.
- `drawArc`(OPAL) · `drawPerspective`(KINETIX) · AE 오버레이(`strokeUnits`)도 같은 색 함수를 쓴다
  (AE는 12 버킷 평균 진폭 기준이라 버킷 단위).
- Glow 색도 색 모드를 따른다. white halo가 hairline 링을 덮어 전체를 회색으로 만들던 문제를
  막기 위해 halo 색을 색 함수에서 뽑는다.

Reference Presets 4종(그룹 `creative`): `CHROMA`(원형 fine-bar · 다채로운 스펙트럼),
`SPECTRA`(리본 thin-wave · 이동 컬러 웨이브), `PULSE`(타원 rounded-bar · 음악 반응 컬러),
`IRIS`(원형 spike · 홀로그램). 기존 프리셋 18종(Classic 8 · Premium 4 · AE 6)은 그대로다.

## 2. TRACK 2 — VFX Layer (Phase 1)

새 레이어 타입 `vfx`. 기존 Effect/Layer 구현을 먼저 확인했고, 씬 효과 스택(rain/snow/particles/
grain/vignette/glow)은 장면 전역 후처리라 레이어 순서·타임라인을 가질 수 없어 재사용하지 않았다.
대신 Phase B의 결정적 해시(`unit(seed, index, salt)`)를 그대로 쓰는 별도 렌더러를 레이어로 넣었다.

- `Stardust` — 부유하는 발광 입자. 드리프트 방향/속도/크기/밀도, 저역 반응.
- `Lens Flare` — 광원 블룸 + 아이리스 링 + 아나모픽 스트리크 + 12개 회절 스파이크(그라디언트로
  끝이 사라짐) + 고스트 체인(디스크/링).
- `Aurora Mist` — 3~10개의 넓은 다중 컬러 띠. 박스 양 끝에서 두께가 0으로 테이퍼져 레이어 사각형이
  드러나지 않는다.

레이어 아키텍처: 모든 VFX는 독립 레이어(z · transform · start/end · blend · opacity · undo/redo ·
프로젝트 저장/복원). 기본 합성 순서는 z 값으로만 표현한다 — Title/Lyrics(30~40) → 전경 VFX(20~22)
→ Visualizer(5) → 앰비언트 VFX(4) → 고정 배경(0~1). 새 VFX는 `addVfxLayer(kind)`가 자기 종류의
기본 z로 넣고 선택한다.

Inspector는 **효과별로 실제 읽는 컨트롤만** 노출한다(`VFX_CONTROLS`):
- Intensity, Density, Speed, Scale, Direction, Color, Opacity, Blend, Audio Reactive, Sensitivity
- Accent Color는 Lens Flare · Aurora Mist에만, Stardust에는 없다.

## 3. 렌더링 계약

- Preview · Export 공통 경로(`renderScene` → `drawVfxLayer`, `drawVisualizerV2`)를 그대로 쓴다.
  Companion(`companion/src/render.ts` → `renderFrame` → `renderScene`)은 수정 없이 새 레이어를
  그린다(레이어 목록을 그대로 순회).
- 모든 VFX 위치는 `(seed, time)`의 해석적 함수 — 프레임을 건너뛰거나 역순으로 렌더해도 같은
  시점은 같은 입자/고스트/띠를 그린다.
- VFX 레이어를 끄거나 지우면 기존 출력과 같다(테스트로 확인). 배경 이미지/영상은 손대지 않는다.
- 장시간 렌더 메모리: 1080p 300프레임에서 heap 15.2 → 15.3 MB (증가 없음).

## 4. 산출물

`/workspace/downloads/ljoma-v3-gate1/` 참고 — `REPORT.md`에 영상·스틸·스크린샷 경로와 측정값,
`browser/checks.json`에 실화면 체크 12건이 있다.
