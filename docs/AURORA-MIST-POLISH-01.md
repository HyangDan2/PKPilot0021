# LJÓMA — Aurora Mist Polish 01

> 후속: `docs/REACTIVE-POLISH-02.md` — 오로라를 오디오 리액티브로 연결하고 비주얼라이저 FFT
> 반응을 강화한 작업. 이 문서의 Polish 01 상태는 그 작업의 기준선이다.

`WORK ORDER — LJÓMA Single Effect Polish 01 (Aurora Mist Only)` 수행 기록.
기준 `feat/v3-creative-effects` @ `5c596a2`, 브랜치 `fix/aurora-mist-polish`.
`main`·`gh-pages` 병합·배포 없음. 원격 push 후 정지(STOP).

## 1. 무엇을 바꿨나

| | Gate 2 (기준) | Polish 01 |
| --- | --- | --- |
| 그리는 것 | 가로 밴드 5~7개를 따라 놓은 원형 퍼프 | 상단에서 늘어지는 세로 커튼 36개 (원경 16 · 중경 12 · 근경 8) |
| 모양 | 화면 가운데를 덮는 안개 덩어리, 띠의 흔적 | 상단에서 중앙 위까지만 내려오고 아래로 갈수록 사라짐 |
| 색 | color/color2 두 색 혼합, 채도 그대로 | 한 색에서 −40°/+2°/+48°로 갈라진 3겹 + 가장자리 색, 채도 상한 0.85 |
| 컨트롤 | Intensity·Density·Speed·Scale·Direction·Color·Accent·Opacity·Blend·Audio Reactive·Sensitivity (11) | **Intensity·Speed·Opacity·Scale·Color·Blend Mode (6)** |
| 기본값 | intensity 0.85 · color `#7b5cff` | intensity 1 · **ice blue `#a5d8f2`** |
| 그리기 비용 | 90 퍼프 · 프레임마다 방사형 그라디언트 생성 | 157 퍼프 · (색, 반경)당 스프라이트 1장을 `drawImage`로 늘려 그림 |

### 1.1 컨트롤 축소

`VFX_CONTROLS['aurora-mist']`를 6종으로 잘랐다. 인스펙터는 이 표만 보고 그리므로
Density·Direction·Accent Color·Audio Reactive·Sensitivity는 UI에서 사라진다.
동시에 **렌더러가 그 값을 더 이상 읽지 않는다** — UI에 없는 값이 저장 파일에 남아 있어도
그림을 바꾸지 않는다(`tests/unit/v3-creative.test.ts`의 "reads only the controls the
Inspector offers"가 이를 고정한다). 프로젝트 스키마는 4 그대로이고
`repairVfxData`도 그대로라 기존 파일은 손대지 않아도 열린다.

Color 아래에 작업지시의 4가지 방향(Ice Blue · Cyan · Soft Violet · Pale Aurora Green)을
스와치로 붙였다. Accent Color가 없어진 자리를 이 스와치가 메우고, 커튼의 두 번째 색은
고른 색에서 자동으로 파생된다(채도 상한 0.85, 색상환 ±70° 이내 → 무지개색이 되지 않는다).

### 1.2 그리는 방식

- **커튼**: 세로로 길게 늘인 부드러운 타원(가로 30~80 px · 세로 160~330 px)을 커튼 하나당
  4~8개 겹쳐 쌓는다. 각 타원은 자기 반경에서 알파가 0이 되는 방사형 그라디언트라
  윤곽선이 없다. 커튼마다 폭·길이·색·흔들림·세기(0.18~1.0)를 시드에서 뽑으므로
  같은 폭의 막대가 늘어서지 않는다.
- **깊이**: 원경(길고 어둡고 차갑다, 시안) · 중경 · 근경(짧고 밝고 따뜻하다, 바이올렛)이
  서로 다른 속도로 흔들려 겹친다.
- **상단 진입**: 커튼의 꼭대기는 프레임 위(−0.55~−0.67 h)에서 시작하고, 그 위에 아주 크고
  아주 옅은 타원 5개를 깔아 상단이 톱니처럼 끊기지 않고 안개로 들어온다.
- **세로 프로필**: 상단 바로 아래가 가장 밝고 `(1−v)^1.7`로 줄어 프레임 중앙(y≈0.5 h)에
  닿기 전에 0이 된다 → 비주얼라이저·타이틀을 가리지 않는다. 가로로는 화면 폭을 덮되
  각 타원의 알파가 0으로 끝나 가장자리가 부드럽게 사라진다.
- **움직임**: 커튼이 좌우로 흔들리고(진폭 0.06~0.15 w, 아래로 갈수록 크다), 천천히 숨 쉰다.
  결정적 함수 `(seed, time)`라 프리뷰와 내보내기가 같은 순간에 같은 그림을 그린다.

### 1.3 성능: 스프라이트 이유

가로 1/8로 눌린 그라디언트를 매 프레임 래스터화하면 Chromium이 매번 작은 셰이더를 만들어
늘리는 비용이 픽셀보다 커진다(Gate 2에서 Aurora Mist 단독 8 fps였던 원인). 그래서
(본색, 주변색)마다 96×384 스프라이트를 한 번 만들어 두고, 프레임에서는 `drawImage`로
늘려 그린다. 스프라이트 표면은 기존 `setTileCanvasFactory`(그레인 타일) 경로를 그대로 써서
브라우저는 `OffscreenCanvas`, 동반 렌더러는 Skia 캔버스를 받는다. 표면이 아예 없는
환경(단위 테스트의 막 ctx)에서는 예전처럼 실제 반경 그라디언트로 떨어진다.

## 2. 검증

### 2.1 타입·테스트·빌드

- `npx tsc --noEmit` — 통과
- `npx vitest run` — **31 files / 401 tests 통과** (Aurora Mist 계약 테스트 4종 갱신·추가:
  결정성, 상단 편중(가중 y < 0.34 h), 컨트롤 6종만 읽음, 팔레트가 한 냉색 계열)
- `npm run build` — 통과 (`dist/`)

### 2.2 Preview ↔ Export 정합성 (`parity/parity.json`)

| 항목 | 값 |
| --- | --- |
| PSNR (전체, 타이틀 글자 포함) | **30.63 dB** |
| PSNR (상단 80 %, 그래픽만) | **40.52 dB** |
| SSIM (8×8 루마 윈도 평균) | **0.9931** |
| 채널 오차 12/255 이내 픽셀 | **99.43 %** |
| 판정 | **MATCH** |

전체 PSNR이 낮은 것은 타이틀 텍스트의 Chromium/Skia 글리프 힌팅 차이이며,
글자를 뺀 그래픽 영역은 40.5 dB다. 스프라이트를 쓴 뒤에도 두 래스터라이저가 같은
안개를 그린다는 뜻이다.

### 2.3 실제 UI (Chromium, `dist/`)

| | 데스크톱 1440×900 | 모바일 390×844 |
| --- | --- | --- |
| 컨트롤 노출 | Intensity·Speed·Opacity·Scale·Color·Blend 6종만, Density/Direction/Accent/Audio/Sensitivity 0개 | 동일 |
| 팔레트 스와치 | 4개, 누르면 Color가 `#a9e8c4`로 바뀌고 프레임도 바뀜 | 4개 |
| 재생 fps (안개+비주얼라이저) | 22.3 (best) / 21.7 (median) | 22.9 / 17.4 |
| 같은 장면, 안개만 끔 | 35.6 fps | 40.5 fps |
| 안개의 비용 | **1.60×** (Gate 2 안개는 같은 측정에서 2.17×) | **1.77×** |
| Opacity 0.3 | 상단 1/3 밝기 23.8(끔) → 32.7(30 %) → 49.4(100 %) | — |
| 힙 | 41~45 MB (8초 재생, 증가 없음) | 36.6 MB |
| 상단 1/3 평균 밝기 | 안개 끔 23.8 → 켬 49.4 | — |
| 콘솔 에러 | 0 | 0 |

이 환경은 GPU 없이 소프트웨어 래스터로 도는 공유 CI 박스라 절대 fps는 실행마다 크게
흔들린다(같은 조건에서 안개 없는 장면이 21~40 fps). 그래서 판정은 **같은 실행에서 잰
"안개 없음" 대비 비율**로 한다. 1.63×는 기준 버전의 2.17×보다 낮다.

### 2.4 오프라인 프레임 시간 (`perf/perf.json`, Skia 1920×1080)

| 장면 | 평균 | p95 |
| --- | --- | --- |
| 안개 단독 | **1.90 ms** (526 fps) | 6 ms |
| 안개 + 비주얼라이저 | 4.46 ms (224 fps) | 10 ms |
| 안개 + 사진 + 비주얼라이저 + 타이틀 | 3.97 ms (252 fps) | 7 ms |

Gate 2의 같은 측정은 안개 단독 4.16 ms였다 — 스프라이트 경로가 엔진 쪽에서도 2배 이상 빠르다.
10초(300프레임) 장기 실행 힙은 8.3 MB → 12.1 MB에서 안정(그래디언트·스프라이트 캐시가 상한을 가진다).

## 3. 산출물

`/workspace/downloads/ljoma-aurora-mist-01/`

- `aurora-mist-before-after.png` — 기준(5c596a2 워크트리에서 렌더) vs 개선, 안개 단독 / 비주얼라이저 뒤 2행
- `before/` — 기준 커밋으로 같은 장면을 렌더한 스틸 2장
- `stills/` — 안개 단독, 사진 위, 영상 배경 위, 비주얼라이저 뒤, 타이틀까지, Intensity 0.45/0.9/1.4, 4색 팔레트
- `video/` — 10초 MP4 8종 (정지 배경 · 영상 배경 · 잔잔한 곡 · 드라마틱한 곡 × 안개만 / +비주얼라이저), `report.json`
- `motion/` — 4초 모션 클립과 1초 간격 6컷 스트립
- `screenshots/` — 데스크톱 1440×900, 모바일 390×844, 인스펙터(Aurora Mist 선택), 팔레트 적용 화면
- `browser/` — `checks.json`(16항목), `metrics.json`, `preview.png`, 프로젝트 파일
- `parity/` — `preview.png` / `export.png` / `parity.json`
- `perf/perf.json`

재현:

```
node tools/qa-aurora-mist.mjs --mode all        # stills → video → browser → perf → parity
node tools/qa-aurora-mist.mjs --mode compare    # before/after 시트 (before/ 폴더가 있어야 함)
```

## 4. 남은 것 / 한계

- **실기기(iOS Safari·Android Chrome) 검증은 하지 않았다** — Chromium 소프트웨어 래스터 수치만 있다. PO 실기기 검수 항목으로 남긴다.
- 기존 프로젝트의 Aurora Mist 레이어에 남아 있는 `density`·`direction`·`color2`·`audioReactive`·
  `sensitivity`는 저장되지만 더 이상 그림에 영향을 주지 않는다(의도). `color2`만 있던 프리셋
  (`aurora-veil` 등)은 이제 `color` 하나로 그려져 색이 조금 달라진다.
- `composition.ts`의 프리셋 데이터와 `activeCompositionId` 로직은 건드리지 않았다(범위 엄수).
