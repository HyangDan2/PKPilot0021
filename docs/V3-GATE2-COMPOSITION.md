# LJÓMA V3 — Gate 2: VFX Phase 2 · Composition Preset · 통합

기준 `origin/feat/v3-creative-effects` `3fb11fb` (Gate 1 승인 상태). 브랜치 `feat/v3-creative-effects`.
Gate 2는 **VFX Phase 2 3종 + Gate 1 시각 보완 + Composition Preset 통합**만 다룬다.
Main Merge·정식 Release는 PO 최종 승인 전 하지 않는다.

## 1. VFX Phase 2 — Shockwave · Light Streak · Prism Light

Phase 1과 같은 독립 레이어 아키텍처(`src/core/vfx/`)에 3종을 더했다. 모든 위치·색·알파는
`(seed, index, time)`의 해석적 함수(`unit()` 해시)라 프리뷰와 오프라인 렌더가 같은 순간에 같은
그림을 그린다. 재생 위치를 건너뛰거나 되감아도 잔상이 남지 않는다.

| 효과 | 읽는 입력 | 구현 |
| --- | --- | --- |
| `Shockwave` | bass·level, density, speed, scale, intensity, color/color2 | 동심원 파면. 링마다 `age = fract(t·rate + i/n)`로 방출→확장→소멸. 파면은 얇은 고리 경로(안쪽 구멍)에 방사 그라디언트를 채워 그리므로 경계가 부드럽고, 1300 px 원판을 매 프레임 칠하지 않는다. 저역이 세면 파면이 더 멀리·밝게 퍼진다. |
| `Light Streak` | mid·treble·level, direction, density, speed, scale | 휘어진 빛 궤적. 꼬리→헤드로 폭이 커지는 리본 폴리곤(2차 베지어 14분할) + 넓은 헤일로 + 발광 헤드. 진행은 `direction`으로 정해지고, 진행 방향의 박스 실제 폭만큼만 이동해 16:9에서 화면 밖으로 나가 낭비되지 않는다. 가장자리에서 알파가 0으로 페이드. |
| `Prism Light` | treble·mid, direction, color(빔), color2(분산 팬 시드) | 빛줄기가 유리에 들어와 스펙트럼 팬으로 갈라진다. 유리(apex)가 아주 느리게 흔들리고, 광선마다 색상환 ±85°가 분산되며 폭이 끝으로 갈수록 넓어진다. 글래스 안의 코스틱 글린트와 진입점의 매듭광. |

UI 노출은 Phase 1과 같은 규칙(`VFX_CONTROLS`)으로 **실제로 읽는 컨트롤만** 보여준다.
Shockwave는 동심원이라 Direction이 없고, Light Streak·Prism Light는 방향을 읽는다.

합성 순서(기본 z): Title/Lyrics(30~40) → Lens Flare(22) → Shockwave(21) → Stardust·Light Streak(20)
→ Prism Light(19) → Visualizer(5) → Aurora Mist(4) → 배경(0~1). 실제 순서는 z로 자유롭게 바꿀 수 있다.
Blend 기본값은 빛 계열 `lighter`, 안개·프리즘은 `screen`.

## 2. Gate 1 시각 보완

> **Polish 01에서 다시 설계됨.** 아래 Gate 2 설명은 역사 기록이다. Aurora Mist는 이제 가로 밴드가
> 아니라 상단에서 늘어지는 세로 커튼(원경·중경·근경 3겹)으로 그려진다. Polish 01은 컨트롤을
> Intensity·Speed·Opacity·Scale·Color·Blend Mode 6종으로 줄였고(`docs/AURORA-MIST-POLISH-01.md`),
> Reactive Polish 02가 여기에 **Audio Reactive 토글(+ Sensitivity)** 을 더해 오로라가 음악의
> 에너지·킥에 맞춰 밝기와 커튼 높이를 바꾼다. `docs/REACTIVE-POLISH-02.md` 참조.

**Aurora Mist — 경계 없는 안개.** Gate 1은 밴드마다 테이퍼된 다각형을 세로 그라디언트로 채웠고,
그 실루엣이 "반투명 띠"로 보였다. 지금은 밴드를 따라 놓인 부드러운 원형 퍼프(알파가 자기 반경에서
0으로 끝남)의 합으로 그린다. 퍼프는 실제 반경으로 만든 방사 그라디언트를 쓴다 — 1단위 그라디언트를
`scale()`로 늘리면 Chromium이 작은 셰이더를 만들어 늘리는 비용이 픽셀보다 커졌다(Aurora Mist 단독
프리뷰가 8 fps로 떨어졌다). `ctx.filter`/블러 패스를 쓰지 않아 Chromium(프리뷰)과 Skia(내보내기)가
같은 필드를 만든다. 밴드 수 기본값은 5(밀도 0.6), 최대 7.

**Lens Flare — 중심 흰 원.** 코어 반경을 박스 반각의 0.062 → 0.042로 줄이고, 평면 흰 원 대신
중심이 흰 방사 그라디언트(0.45에서 80% 흰색, 0.78에서 컬러, 1에서 0)로 바꿨다. 새 Lens Flare
레이어의 기본 배치는 정중앙(0.5, 0.5, 100%)에서 우상단(0.72, 0.26, 62%)으로 옮겨, 중앙 비주얼라이저의
링을 흰 원이 덮지 않는다. 기존 프로젝트의 레이어 transform은 건드리지 않는다.

## 3. Composition Preset

`src/core/scene/composition.ts` — Colorful Visualizer의 색 렌더링 모드(4종)와 VFX 6종을 미리
조합한 6가지. 비주얼라이저 설정과 VFX 스택을 **한 번에** 적용한다.

| ID | 이름 | 비주얼라이저 | VFX |
| --- | --- | --- | --- |
| `neon-pulse` | NEON PULSE | 타원 rounded-bar · energy-chromatic | Shockwave, Stardust |
| `prism-bloom` | PRISM BLOOM | 원형 fine-bar · chromatic-spectrum | Prism Light, Lens Flare, Stardust |
| `streak-halo` | STREAK HALO | 리본 thin-wave · gradient-sweep | Aurora Mist, Light Streak, Lens Flare |
| `aurora-veil` | AURORA VEIL | 원형 spike · iridescent | Aurora Mist, Prism Light, Light Streak |
| `dust-drift` | DUST DRIFT | 리본 thin-wave · chromatic-spectrum | Aurora Mist, Light Streak, Stardust |
| `total-spectrum` | TOTAL SPECTRUM | 원형 fine-bar · iridescent | 6종 전부 |

동작 계약:
- **한 단계 undo.** `controller.applyCompositionPreset(id)`는 `store.commit` 한 번 = Undo 1회.
  Redo도 1회로 돌아온다.
- **상태 동기화.** 프로젝트 파일에는 "적용한 프리셋" 필드를 저장하지 않는다(스키마 불변).
  현재 조합은 레이어에서 역산한다(`activeCompositionId`) — VFX 종류 집합 + 색 렌더링 모드 +
  기하를 비교하므로 Undo·Redo·재로드·손 편집 뒤에도 표시가 맞는다.
- **교체 범위.** 적용은 그 프리셋의 VFX 스택으로 **교체**한다(직접 만든 VFX 레이어도 교체 대상 —
  Undo로 복원). 트랙·배경·제목·가사·전역 이펙트·비주얼라이저 레이어의 배치는 그대로 둔다.
  프리셋이 이름하지 않은 값(예: barCount)은 손대지 않는다.
- 진입점은 두 곳: Inspector Scene 패널의 `Composition Preset`(칩 6개 + 스튜디오 버튼)과
  모바일 Style 시트의 같은 섹션. 스튜디오 모달은 카드마다 실제 캔버스 썸네일(배경 → 앰비언트 VFX
  → 비주얼라이저 → 전경 VFX 순서로 그림)과 스택한 효과 태그를 보여준다.

## 4. 렌더링 계약·회귀

- Preview·Export 공통 경로(`renderScene` → `drawVfxLayer`, `drawVisualizerV2`). Companion은
  수정 없이 새 레이어와 프리셋 결과를 그린다.
- VFX 레이어 OFF/타임라인 범위 밖/삭제 시 기존 출력 그대로(테스트).
- Phase 1 프로젝트·프리셋 18종·V2 엔진은 그대로다. V3 값이 없는 파일은 이전과 같은 그림.
- 스키마는 4 그대로. `repairVfxData`가 Phase 2 kind와 모든 값을 클램프하고, 알 수 없는 kind는
  Stardust로 떨어진다.
- `createVfxLayer`는 `data`를 패치 뒤에 정규화한다 — 부분 VFX 페이로드를 넘겨도 모든 필드가 찬다.

## 5. 테스트

- `tests/unit/v3-gate2.test.ts` (31): Phase 2 3종의 결정성·밀도/스케일 상한·음원 반응(끄면 완전 무반응)·
  경계(링 반경·스트리크 페이드·프리즘 분산 각도/색)·컨트롤 노출·합성 순서·씬 렌더(ON/OFF·타임라인·
  불투명도)·저장/복원·마이그레이션·Composition 6종·한 단계 undo/redo·활성 프리셋 역산·6종 전부 렌더.
- `tests/unit/v3-creative.test.ts`: Gate 1 회귀(Phase 1 3종이 여전히 앞 trio).
- 전체 398 테스트 PASS, `npm run build`(tsc --noEmit + vite build) 성공.

## 6. 성능 (1080p, Skia — 이 저장소의 오프라인 렌더 경로)

| 씬 | 평균 프레임 | p95 | 환산 |
| --- | --- | --- | --- |
| Shockwave 단일 | 2.9 ms | — | 341 fps |
| Light Streak 단일 | 2.3 ms | — | 429 fps |
| Prism Light 단일 | 3.1 ms | — | 323 fps |
| Aurora Mist 단일(개정판) | 3.2 ms | — | 309 fps |
| 6종 중첩 | 6.2 ms | — | 162 fps |
| Composition `total-spectrum` | 6.8 ms | — | 147 fps |

장시간 300프레임 heap은 9.7~16.0 MB 사이 톱니(누적 증가 없음).

브라우저 프리뷰(headless Chromium, `--disable-gpu`, 소프트웨어 래스터, 2코어 공유 부하)에서는
6종 중첩 10.7 fps(최고/중앙값 10.2), VFX 없음 39.9 fps, 효과별로 Aurora Mist만 18.4 fps,
나머지 30~39 fps. Aurora Mist가 프리뷰 비용의 대부분을 차지한다(전면 안개 = 화면 여러 장을 덧칠).
GPU 가속 실기기 프리뷰는 이 수치보다 높을 것으로 보지만 **실기기 미검증**이다.

## 7. 미검증 / 잔여

- WebKit·실제 iOS Safari, GPU 가속 실기기 프리뷰 fps: 미검증(headless Chromium 소프트웨어 래스터만 측정).
- 프리뷰 vs 익스포트 PSNR: 6종 중첩 씬에서 전체 26.2 dB, 그래픽 28.2 dB, 구조 28.0 dB,
  12/255 이내 일치 픽셀 82.9% — 조성은 같고 얇은 에지·그라디언트 디더의 래스터화 차이.
- Composition 적용은 VFX 스택을 교체한다(직접 만든 VFX 레이어는 Undo로만 복원).
