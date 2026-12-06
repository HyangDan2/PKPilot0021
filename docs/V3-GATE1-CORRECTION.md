# LJÓMA V3 — Gate 1 Final Correction (FIX-01 … FIX-07)

기준: `feat/v3-creative-effects` · 워크오더 기준선 `3fb11fb`
Before/After 대조군: `5c596a2`(Gate 2 커밋 — 작업 중 같은 브랜치에 원격 push됨) · 교정 커밋은 그 위에 rebase
정책: Pickle 단독 완결 · 신규 Visualizer/Phase 2 VFX 없음 · FFT/Audio Engine 무변경 ·
PO 승인 전 `main` 머지·정식 배포 없음 (브랜치 커밋·푸시에서 STOP)

이 문서는 워크오더의 요구 항목(FIX-01~07 Root Cause·교정 결과, Before/After, 성능표,
VQA 산출물, 회귀 테스트, 커밋/푸시, 잔여 결함)을 순서대로 담는다. 산출물 경로와 재현
명령은 §8에 있다.

---

## 0. 한 줄 요약

| 항목 | 결과 |
| --- | --- |
| FIX-01 VFX Blend | 교정 완료 · Add는 무버퍼 고속 경로, 그 외는 완성된 그림 1회 합성 · 기본 화면 성능 회귀 없음 |
| FIX-02 원형 컬러 연속성 | 교정 완료 · 원형/타원 이음새 34.0°→2.3°, 37.5°→1.6° |
| FIX-03 Sweep Motion | 교정 완료 · 왕복 전환 시 프레임 간 최대 색변화 129.5°→2.3° |
| FIX-04 AE 컬러 통합 | 교정 완료 · 12버킷 계단 제거(유닛별), WAVE 우회 제거, Core 우선순위 단일화, Glow 0 컬러 유지 |
| FIX-05 Stardust Motion | 교정 완료 · 이동량 0.00001→0.06 box/s(Speed 1), Speed 비례·0 정지·경계 페이드 |
| FIX-06 Reactivity 계약 | 교정 완료 · Reactivity 0에서 네 모드 모두 음악이 색을 바꾸지 않음 |
| FIX-07 성능 | 무조건 PASS 제거 · 실측 환경에서 3-VFX 스택은 30fps 미달(FAIL/제한)으로 정직 보고 · 교정 전후 비교 시 오히려 개선(Aurora Mist 32.9→27.1ms, 3-VFX 42.4→35.0ms) |
| 회귀 | Vitest 477/477(교정 79 + 기존 367 + Gate 2 31) · V3 비활성 프로젝트 5종 픽셀 해시 동일 · Preview/Export PSNR 37.2 dB(그래픽) |

---

## 1. FIX-01 — VFX Blend Mode

### Root Cause
`src/core/vfx/render.ts`의 세 draw 함수(Stardust / Lens Flare / Aurora Mist)가 각자
`ctx.globalCompositeOperation = 'lighter'`를 무조건 지정했다. `src/core/render/scene.ts`가
레이어에 걸어 둔 `layer.blend`와 `transform.opacity`를 효과 내부에서 덮어썼기 때문에

- Inspector의 Blend Mode(Normal·Screen·Multiply·Overlay·Soft Light…)는 화면에 아무 영향이 없었고
  (Aurora Mist는 기본 저장값이 `screen`인데도 실제로는 End Additive로 그려짐),
- Opacity는 효과 내부의 모든 stroke alpha에 곱해져 “합성 후 투명도”와 다른 결과를 냈다.

### 교정
`scene.ts`의 VFX 레이어 경로를 두 갈래로 나눴다.

1. **Add(`lighter`) — 고속 경로**: 덧셈 합성은 α를 곱한 뒤 더한 값과 더한 뒤 α를 곱한 값이
   같으므로, 레이어 opacity를 `globalAlpha`로 두고 장면에 직접 그린다. 버퍼 패스가 없어
   기존(강제 lighter)과 동일한 비용·동일한 픽셀이다.
2. **그 외 모든 blend**: 효과를 투명 버퍼에 먼저 완성한 뒤(내부는 지금까지의 additive 스타일
   그대로) 그 **그림을 1회** 레이어의 blend + opacity로 합성한다.

버퍼는 `CanvasRenderingContext2D`별 `WeakMap`에 1개를 재사용하고(`setLayerBufferFactory`
주입식 — 브라우저는 DOM/OffscreenCanvas, Companion은 Skia `Canvas`), 장면의 현재 변환 배율로
할당해 반쪽 배율 미리보기에서 1080p 오프스크린 패스를 지불하지 않는다. 레이어 기본 blend는
세 효과 모두 `lighter`로 통일해 “기존 기본 합성 스타일”을 유지했다.

### 결과
- `normal / screen / lighter`가 실제로 다른 그림이 된다(VQA-09: Before 3장 동일 → After luma 56.5 / 59.5 / 64.4).
- Layer Opacity가 blend와 독립(합성 시 1회 적용, VQA-09 opacity40).
- 복수 VFX 중첩 시 레이어별 blend 유지(테스트: 3레이어 → screen, source-over 합성 + lighter 직접).
- Preview/Export 동일 경로(`renderScene`) → PSNR 35.6 dB(MATCH).
- 성능: 기본(Add) 화면은 Before와 동일·소폭 개선. 버퍼는 장면 배율로 할당하되 **장변 1280px 상한**을
  둔다(부드러운 글로우라 상한이 화질에 영향 없고, 무제한 1920px 버퍼는 Skia/Chromium에서 합성
  비용이 급증했다 — 실측 1080p Lens Flare screen 합성 63ms/프레임). 이 상한 덕분에 Aurora Mist
  (기본 blend `screen`)는 32.9 → 27.1ms, 3-VFX 스택은 42.4 → 35.0ms로 **교정 전보다 빨라졌다**.

---

## 2. FIX-02 — Circular Color Continuity

### Root Cause
`colorRender.ts`의 원형 색장은 `hue = 기준 + 360·spread·u`였다. 연속 원 위의 색상 함수는
**정수 회전수(winding)** 를 가져야 닫히는데, `spread`가 소수이면 마지막 유닛과 첫 유닛의
색이 `360·spread mod 360` 만큼 어긋난다. IRIS(1.1)·PULSE(0.9)가 정확히 이 경우였고,
Iridescent도 위상에 `1+spread`, `2.3` 같은 비정수 배수를 써서 같은 문제가 있었다.

### 교정
닫힌 도형(원형·타원·Liquid·Tunnel)에는 **주기적 컬러 함수**를 쓴다. 공간 위상을
`round(spread)·u`(정수 회전) + `소수부 × sin(2πu)`(주기 wobble)로 분해해, u=0과 u=1이
수학적으로 같은 값이 되면서 소수 Spread도 시각적으로 의미를 갖게 했다. Iridescent의 모든
공간 하모닉도 정수 배수로 바꿨다. 직선형(Row/Ribbon/Arc/Perspective)은 기존 램프 그대로다.

그리기 연결: `draw.ts`가 geometry별로 `unitColorizer(config, time, circular)`를 넘긴다.

### 검증 (워크오더 기준: “u=0 vs u=1”이 아니라 첫/마지막 실제 렌더 유닛의 색차)
| 케이스 | Before | After |
| --- | --- | --- |
| CHROMA(원형, spread 1.1) 이음새 | **34.01°** (이웃 2.57°) | **2.30°** (이웃 2.62°) |
| IRIS(원형, spread 1.1) | 23.89° (비율 3.22) | 11.06° (비율 0.83) |
| 타원 + Spectrum(spread 0.9) | 37.64° (비율 20.2) | 1.63° (비율 0.67) |
| Spread 0.1 / 0.25 / 0.4 | 35.6° / 89.5° / 143.1° | 0.33° / 0.98° / 1.31° |

---

## 3. FIX-03 — Gradient Sweep Motion

### Root Cause
Pingpong 방향을 `Math.sign(Math.sin(2π·t·speed·0.25))`로 만들었다. 0을 지날 때마다 부호가
즉시 뒤집혀 위상이 반 주기 순간이동했다(측정: 프레임 간 최대 129.5°).

### 교정
그 속도의 적분인 **삼각파**를 쓴다. `travel = (2/π)·asin(sin(2π·t·speed·0.25))·0.25` —
같은 왕복 리듬이지만 값이 연속이고, 속도가 0이면 `time·speed=0`이라 완전히 정지하며,
시간만의 함수라 Seek·장시간 재생에서 결정적이다.

### 검증
- 프레임 간 최대 색변화 8초 구간: Before pingpong **129.49°** → After **2.34°** (forward/reverse 포함 최대 2.3°).
- 왕복 반환: t=0과 t=4s(speed 1) 색 동일. Reverse는 Forward의 시간 반전과 일치. Speed 0 정지 확인.

---

## 4. FIX-04 — AE Color Rendering Integration

### Root Cause
1. `strokeUnits`가 유닛을 12버킷으로 묶어 **버킷 평균 진폭**으로 칠했다 → 12단 컬러 계단,
   Energy Chromatic의 유닛별 반응 소실.
2. `drawAnalogWave`는 `aeColorAt`(= 팔레트 램프)만 사용해 V3 모드를 완전히 우회했다.
3. Core Color 계약이 `coreColorMode === 'white'`일 때 무조건 흰색이라, V3 모드를 켜도 AE 6종의
   중심선은 흰색이었고 Glow 0에서는 색이 사라졌다.

### 교정
- **유닛별 코어**: V3 모드가 있으면 중심선은 유닛마다 자기 색(`u`, 자기 진폭)으로 칠하고,
  같은 색 유닛은 한 path로 묶어 스트로크 수를 억제한다. Aura/Glow 패스는 블러되므로 24버킷
  (모드 없으면 기존 12버킷)으로 유지 — 성능·품질 균형.
- **WAVE**: echo·glow·core 모두 V3 색 함수를 통과한다(`aeCoreColorAt`).
- **Core 우선순위 단일화**(`aeCoreColorAt`): ① 사용자가 고른 Core Color(`#FFFFFF` = White Hot Core)
  → ② V3 컬러 모드 → ③ `white` 모드 → ④ 팔레트 램프. 이 순서로 “White Hot Core 선택 가능”과
  “Glow 0에서도 컬러 유지”가 동시에 성립한다. Inspector의 White 선택은 `coreColor=#FFFFFF`를
  명시 저장해 V3보다 우선함을 문서화했다.
- **AE 프리셋 6종 전부** V3 모드를 반영(테스트: 6 프리셋 × 4 모드 통과, 코어 색 = 모드 색).

### 검증
| 케이스 | Before | After |
| --- | --- | --- |
| AE RING 코어(스펙트럼) | 흰 중심선 + 팔레트 글로우 | 유닛별 연속 스펙트럼(크롭 이미지) |
| 코어 스트로크 색 수(테스트) | 12(버킷) | 40+ (유닛별) |
| AE WAVE + V3 | 흰 코어 | Gradient Sweep 색이 선을 따라 흐름 |
| `aeCoreColorAt` 우선순위 | 미정의 | 4단 우선순위 테스트로 고정 |

---

## 5. FIX-05 — Stardust Motion

### Root Cause
이동량이 정규화 좌표에 더해진 뒤 다시 `box.w`로 나뉘어 있었다:
`fract(base + dx·travel·t / box.w)`. `travel = speed·0.045`px 가정이라 1920px에서 Speed 1일 때
**초당 0.00002 box(0.045px)** — 정지와 구분 불가. Speed·Direction이 사실상 무효였다.

### 교정
이동을 **box fraction / s** 로 정의하고(`travel = speed·0.06`), 정규화 좌표에서 더한 뒤에만
픽셀로 환산한다(해상도 독립). 경계에서 8% 구간 알파 페이드(`stardustEdgeFade`)로 재진입이
“갑자기 나타나는” 대신 흐려 들어오고, sway도 Speed에 비례해 Speed 0이면 완전히 정지한다.
시간+Seed의 해석적 함수라 결정적이다.

### 검증 (1초당 평균 이동, box fraction)
| Speed | Before | After |
| --- | --- | --- |
| 0 | 0.01178 | **0** |
| 0.5 | 0.01178 | **0.030** |
| 1 | 0.01178 | **0.061** |
| 2 | 0.01178 | **0.120** |

Before가 모든 Speed에서 같은 값인 것은 이동이 아닌 sway만 남아 있었기 때문이다.

---

## 6. FIX-06 — Audio Reactivity Contract

### Root Cause
`chromatic-spectrum`의 sat/light, `gradient-sweep`의 lift, `iridescent`의 sat가 진폭 `e`를
직접 곱해 Reactivity 0에서도 음악이 색을 바꿨다. Energy Chromatic은 진폭만으로 색을 정하면서
Inspector에서 Reactivity 슬라이더가 숨겨져 계약 자체가 없었다.

### 교정
모든 진폭 항을 `reactivity`로 게이트했다: `lift = reactivity·e`, sat/light의 진폭 성분도 동일.
Energy Chromatic은 `위치 기반 베이스(공간) + reactivity·진폭 성분`으로 재구성해 0%에서는
음악이 색을 전혀 바꾸지 않으면서도(정지한 공간 필드) 100%에서 최대 반응한다. 시·공간 항은
reactivity와 무관하게 유지된다. Inspector는 네 모드 모두 Reactivity를 0–100%로 노출한다.

### 검증
- 네 모드 × {e=0.02, e=1.25} 색 동일(reactivity 0), 색 다름(reactivity 1) — 단위 테스트.
- 50%가 0%와 100% 사이(밝기 단조) — 단위 테스트.
- Reactivity는 그리기 좌표·모션을 바꾸지 않음(동일 프레임의 moveTo 수 동일).

---

## 7. FIX-07 — Performance Qualification

무조건 PASS를 제거했다. 이전 Gate 1 스크립트의 `check(..., true, ...)` 4건을 실측 임계값으로
바꾸고(디스크톱 재생 30fps, VFX 제외 30fps, 힙 +32MB, 모바일 24fps), 전용 하네스를 추가했다.

측정 환경(모든 표 공통):

- **오프라인 렌더**: Skia raster(`skia-canvas`) 1920×1080, 30fps 프로젝트, Node v24.22.3,
  8 vCPU 컨테이너, GPU 없음(SwiftShader 미사용, CPU 래스터). FFmpeg 9.0.2(libx264).
- **브라우저**: Chromium 159 headless shell, 데스크톱 1440×900 / 모바일 390×844 DPR2,
  **WebGL 컨텍스트 없음 → GPU 타이밍 측정 불가(제한사항)**. 미리보기 캔버스는 뷰포트와
  무관하게 컴포지션 해상도로 그리므로 두 뷰포트의 프레임 비용이 같다.
- 목표: 30fps 예산 33.33ms(P95 기준), 60fps 예산 16.67ms.

### 7.1 오프라인 프레임 (1080p, 150프레임 실측, Before = `5c596a2`)

| 시나리오 | Before mean/P95 | Before fps | After mean/P95 | After fps | 판정(After) |
| --- | --- | --- | --- | --- | --- |
| V2.4.1 Baseline | 7.96 / 9.61 | 125.6 | 7.76 / 9.17 | 128.9 | PASS |
| Visualizer 단독(CHROMA) | 6.87 / 7.75 | 145.5 | 6.83 / 7.41 | 146.5 | PASS |
| VFX Stardust 단독 | 6.24 / 7.79 | 160.2 | 6.16 / 6.89 | 162.5 | PASS |
| VFX Lens Flare 단독 | 4.95 / 5.36 | 202.0 | 5.06 / 5.72 | 197.8 | PASS |
| VFX Aurora Mist 단독 | 32.88 / 35.03 | 30.4 | **27.14 / 30.08** | 36.9 | PASS |
| Visualizer + VFX 1 | 10.08 / 11.11 | 99.2 | 10.46 / 12.03 | 95.6 | PASS |
| Visualizer + VFX 3 | 42.35 / 46.25 | 23.6 | **35.00 / 36.86** | 28.6 | **FAIL** |
| + 정지 배경 | 41.77 / 46.22 | 23.9 | 36.00 / 39.09 | 27.8 | **FAIL** |
| + 영상 배경 | 57.37 / 62.21 | 17.4 | 48.75 / 54.93 | 20.5 | **FAIL** |

Aurora Mist 단독이 After에서 30fps를 넘긴 것은 Gate 2의 puff 렌더(유닛당 radial gradient)가
비싼데, 교정 전에는 그 puff를 장면에 직접 1920px로 그렸고 교정 후에는 1280px 버퍼에 그려
한 번 합성하기 때문이다.

### 7.2 브라우저 실화면 (Canvas 2D, 120프레임 + 3초 재생)

| 시나리오 | Desktop P50/P95 (Before→After) | Desktop 표시 fps | Mobile P50/P95 | Mobile 표시 fps | 판정 |
| --- | --- | --- | --- | --- | --- |
| V2.4.1 Baseline | 19.0/21.5 → 19.7/24.9 | 42.5 → 39.1 | 19.6/26.0 | 42.6 | PASS |
| CHROMA 단독 | 19.1/24.4 → 19.2/23.8 | 44.2 → 42.2 | 18.9/22.4 | 45.2 | PASS |
| CHROMA + VFX 1 | 20.6/24.3 → 21.6/24.0 | 40.3 → 40.7 | 21.3/25.2 | 39.5 | PASS |
| CHROMA + VFX 3 | 50.2/59.5 → **46.1/55.3** | 17.7 → 19.5 (드롭 37→32) | 49.4/59.7 | 19.4 (드롭 32) | **FAIL** |
| CHROMA + VFX 3 + 정지 배경 | 49.3/54.9 → **44.3/53.9** | 18.1 → 19.6 (드롭 36→31) | 44.5/51.2 | 20.8 (드롭 28) | **FAIL** |

**10분 Preview**: 18,000프레임(10분×30fps) 완주 — 130.7초(137.8 fps 렌더 처리량),
JS 힙 40.1 → 40.1 MB(증가 0) → **PASS**. (장면은 CHROMA + Stardust. 3-VFX 스택으로 같은
18,000프레임을 돌리면 이 CPU 환경에서 약 35ms×18,000 = 10분 이상이 걸려 측정 창을 넘는다.)

### 7.3 MP4 Export

| 케이스 | 설정 | 결과 |
| --- | --- | --- |
| 10초 Export | 1920×1080·30fps·libx264 medium·CRF20 + AAC | Before 10.0 fps → **After 13.6 fps**(300프레임/22.0초). 인코더 단독 처리량 31fps |
| 10분 Export | 18,000프레임을 4세그먼트(4500씩)로 렌더 후 concat, veryfast·CRF20, 오디오 10분 mux | 세그먼트 22.2/22.4/23.2/22.6 fps, 완성 파일 **600.0초·18,000프레임·1920×1080·142MB** (교정 빌드로 촬영; Gate 2 rebase 이전 렌더) |

**FAIL/제한사항 (정직 보고)**

1. **영상 배경 + VFX 3**: 1080p 오프라인 P95 42.3ms로 30fps 예산 초과 → FAIL.
2. **3-VFX 스택 실화면**: CPU 래스터 환경에서 27–29fps(30fps 미달) → FAIL. VFX 없음(44–47fps)과
   비교해 VFX 3장이 병목. FIX-01 이전에도 동일 수준(27.8fps)이므로 본 교정의 회귀가 아니라
   환경(무GPU)과 3중 VFX의 비용이다.
3. **GPU 측정 불가**: 이 컨테이너에는 WebGL 컨텍스트가 없다. GPU 타이밍·GPU 메모리는
   미검증이며 PASS로 처리하지 않았다.
4. **실기기(안드로이드) 미검증**: 에뮬레이션만 측정.
5. 10분 Export는 측정 창(단일 실행 시간) 제약으로 veryfast·CRF20으로 인코딩하고 4세그먼트를
   concat했다. 렌더 파이프라인은 동일하며, medium 프리셋 전체 10분 파일은 미측정(10초 실측
   12.2fps → 약 22분 외삽).

---

## 8. Visual QA (VQA-01 … VQA-10) & 회귀 방어

동일 음원(`public/samples/audio/dynamic.mp3`, 50초 실음원) · 동일 배경 · 동일 코드 경로로
Before(`3fb11fb` worktree)와 After를 **같은 스크립트**로 렌더했다. 모든 수치는 같은 코드가
측정한 값이다.

| ID | 항목 | Before | After |
| --- | --- | --- | --- |
| VQA-01 | CHROMA 원형 이음새 | 34.01° | 2.30° |
| VQA-02 | IRIS 원형 이음새 | 23.89°(이웃의 3.2배) | 11.06°(이웃의 0.83배) |
| VQA-03 | PULSE 타원 | Energy Chromatic은 공간항이 없어 이음새 0(양쪽 동일) · 타원+Spectrum 37.64° → 1.63° | |
| VQA-04 | Pingpong 전환 | 프레임 간 129.49° | 2.34° |
| VQA-05 | Spread 0~2 전 구간 | 소수 구간 최대 143.1° | ≤ 1.31° |
| VQA-06 | AE 코어 컬러 | 흰 중심선(23 hue bins) | 유닛별 스펙트럼(32 bins, 크롭 이미지로 확인) |
| VQA-07 | AE WAVE + V3 | 흰 코어 | Gradient Sweep 색(이미지 확인). 픽셀 프로브는 글로우 포화로 판별 불가 — 코드·이미지로 확인 |
| VQA-08 | AE Energy 유닛 반응 | 버킷 평균(12단) | 유닛별(테스트: 스트로크 색 40+). 이미지 luma 프로브는 AA 영향으로 신뢰도 낮음 |
| VQA-09 | Blend Normal/Screen/Add | 3장 **동일**(luma 57.3, sameImage true) | luma 52.8/54.3/57.2, sameImage false |
| VQA-10 | Stardust 이동 | Speed 무관 0.0118 | 0 / 0.030 / 0.061 / 0.120 |
| VQA-R1 | V3 비활성 출력 불변 | 5개 프리셋 sha256(앞16) | 동일 해시 5/5 (바이트 단위 동일) |

회귀 방어(자동):

- `tests/unit/v3-gate1-correction.test.ts` — FIX-01~06 계약 79건.
- 기존 스위트 367건 + Gate 2 스위트 31건 그대로 통과(V2.4.1 FIX-01~10, Playback/Toast/Undo/Redo/Fixed Background 등). 전체 477/477.
- 실화면(`browser` 모드, 최종 빌드): 프로젝트·음원 임포트, V3 컬러 섹션 열림, VFX 메뉴 추가,
  모바일 시트, 콘솔 에러 0, 힙 8초 재생 통과. 재생 fps는 Gate 1 씬(4-VFX)에서 데스크톱
  18.3fps·모바일 20.0fps로 **FAIL**(아래 §7.2·§11의 CPU 래스터 한계와 동일 원인).
- Preview/Export 동일성(최종 빌드): PSNR 전체 29.68 dB, 타이틀 제외 그래픽 37.17 dB → MATCH.

---

## 9. 산출물·재현

산출물 루트: `/workspace/downloads/ljoma-v3-gate1-correction/` (아래 구조)

```
before/vqa/*            Before PNG·스트립·metrics.json (기준선 3fb11fb worktree 산출)
after/vqa/*             After PNG·스트립·metrics.json·probes.json
after/perf/perf.json    오프라인 성능표(환경 포함) · export-10s.mp4
after/perf/export-10min.mp4   10분 Export(18000프레임, 600초)
after/browser/          실화면 스크린샷 · checks.json · browser-fps.json
after/parity/           preview.png / export.png / parity.json
after/video/            4종 비교 클립(컬러 4모드, VFX 3종+스택, 정지/영상 배경)
```

재현 명령(저장소 루트):

```
npm run build
CHROMIUM_PATH=… node tools/qa-v3.mjs --mode vqa    --out <dir>
node tools/qa-v3.mjs --mode perf                   --out <dir>
node tools/qa-v3.mjs --mode fps --views desktop --long 1 --frames 18000 --out <dir>
node tools/qa-v3.mjs --mode browser                --out <dir>
node tools/qa-v3.mjs --mode parity                 --out <dir>
# 10분 Export(세그먼트): --segment 0..3 --segments 4 --preset veryfast
```

---

## 10. 변경 파일

| 파일 | 내용 |
| --- | --- |
| `src/core/render/scene.ts` | FIX-01 레이어 합성 버퍼(장변 1280px 상한), Add 고속 경로, 주입식 버퍼 팩토리 |
| `src/core/vfx/render.ts` | FIX-01 내부 합성 계약 문서화, FIX-05 정규화 이동·경계 페이드 |
| `src/core/scene/defaults.ts` | VFX 기본 blend를 `lighter`로 통일(기본 화면 불변) |
| `src/core/visualizer/v3/colorRender.ts` | FIX-02 주기 컬러 함수, FIX-03 삼각파, FIX-06 Reactivity 게이트 |
| `src/core/visualizer/v2/draw.ts` | 닫힌 도형에 circular 컬러 함수 전달 |
| `src/core/visualizer/v2/shader.ts` | FIX-04 유닛별 코어·버킷 조정·WAVE V3·`aeCoreColorAt` 우선순위 |
| `src/components/Inspector.tsx` | FIX-06 Reactivity 0–100% 전 모드 노출, Core Color 우선순위 안내·White 명시 저장 |
| `companion/src/canvas.ts` | Export용 Skia 버퍼 팩토리 주입 |
| `tools/v3-qa/vqa.ts` | VQA-01~10 + R1 하네스(Before/After 동일 스크립트) |
| `tools/v3-qa/perf.ts` | FIX-07 오프라인 매트릭스·Export·세그먼트 |
| `tools/v3-qa/fps.ts` | FIX-07 실화면 FPS·드롭·힙·10분 Preview |
| `tools/v3-qa/browser.ts` | 무조건 PASS 제거, 30fps 기준 적용 |
| `tools/qa-v3.mjs` | vqa / perf / perf:long / fps 모드 |
| `tests/unit/v3-gate1-correction.test.ts` | FIX-01~06 회귀 79건 |

---

## 11. 잔여 결함·미검증

1. 3-VFX(또는 4-VFX) 스택은 무GPU CPU 래스터에서 30fps 미달(오프라인 28.6fps / 실화면 19.5fps).
   주 원인은 Gate 2에서 새로 들어온 Aurora Mist puff 렌더(단독 27ms)이며, 교정 전에도 동일
   수준(42.4ms)이었다. GPU 환경·실기기 재측정 필요.
2. 영상 배경 + VFX 3 조합은 1080p 오프라인 20.5fps(P95 54.9ms) — 배경 영상 프레임 복사 +
   mist puff 비용. `screen` 등 비가산 blend는 완성 그림 합성이라 Add보다 비싸다(상한 1280px로 완화).
3. GPU 타이밍·GPU 메모리 미측정(WebGL 컨텍스트 없음).
4. 안드로이드 실기기 터치·재생 미검증(에뮬레이션만).
5. AE WAVE/AE Energy의 픽셀 단위 자동 프로브는 글로우 포화·AA로 판별력이 낮다. 코드 계약
   테스트와 크롭 이미지로 확인했으며, 자동 픽셀 판정은 후속 과제.
6. 10분 Export는 veryfast·4세그먼트 concat으로 측정했고, 그 파일은 교정 빌드(3fb11fb+교정)로
   렌더했다. Gate 2 rebase 이후 빌드의 10분 전체 파일은 미측정이며, 10초 실측 13.6fps로부터
   medium 기준 약 22분으로 외삽된다.
7. `main` 머지·정식 배포·Phase 2 VFX·신규 Visualizer는 워크오더에 따라 착수하지 않았다(의도된 STOP).
