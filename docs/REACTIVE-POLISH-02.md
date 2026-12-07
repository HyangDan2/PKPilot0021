# LJÓMA — Reactive Polish 02 (Visualizer FFT · Aurora Mist)

사용자 피드백 — *"오로라도 리액티브, 비쥬얼라이져는 시원하게 갈겨봐 / 먼가 너무 심심함"* —
을 반영한 브랜치 작업 기록. 기준 `fix/aurora-mist-polish` (`142e5cc`, Aurora Mist Polish 01),
`main`·`gh-pages` 병합·배포 없이 `origin/fix/aurora-mist-polish` 푸시 후 정지.

## 1. 왜 바가 얌전했나 (진단)

CHROMA + SERENE, 기본 스무딩 0.72, 실제 샘플 곡(`public/samples/audio/dynamic.mp3`)에서
그려지는 막대 길이를 재보면 이랬다.

| 항목 (dramatic, 30fps 12초) | before |
| --- | --- |
| 막대 값 p50 | 0.375 |
| 막대 값 p95 / 최대 | 0.718 / 0.870 |
| 한 프레임 최고 막대 p10 / p50 / p90 | 0.448 / 0.567 / 0.807 |
| 값이 1을 넘는 비율 | **0 %** |

원인은 네 가지가 겹친 것이었다.

1. **게인이 낮았다.** SERENE `amplitude 0.74` × dB 계측값(음악 대부분 0.5~0.7) × `contrast 0.9`
   (값을 눌러 내림)라서, 가장 큰 막대도 칸의 절반을 못 채웠다. `unitReach`가 넘침을 허용해도
   애초에 1을 넘는 값이 0 %였으니 소용이 없었다.
2. **어택이 느렸다.** `smoothFrame`이 상승/하강에 같은 계수(0.72)를 써서, 킥이 제 높이에
   도달하는 데 약 4프레임(0.13초)이 걸렸다. 트랜지언트가 부드러운 상승으로 도착했다.
3. **바닥값이 높았다.** `fine-bar`는 0 값을 `0.16 + 0.84 × value`로 그려서, 조용한 구간에도
   칸의 16 %가 늘 칠해졌다. 조용함과 큰 소리의 차이가 거기서 지워졌다.
4. **링이 뻗을 공간이 없었다.** 진짜 원형 링은 `radius 0.78`에서 바깥 테두리까지의 거리
   (반지름의 22 %, QA 장면에서 66 px)만큼만 뻗을 수 있었다. 값이 두 배가 되어도 화면에서는
   30 px 차이였다 — 이게 "삐뚝삐뚝 서 있는 담장(picket fence)"의 정체다.

여기에 더해 원형 기본 `balanced` 레이아웃이 `pow(gained, 0.78)`로 중간값을 들어올려
스펙트럼의 모양 자체를 평평하게 만들고 있었다.

## 2. 무엇을 바꿨나

| | before | Reactive Polish 02 |
| --- | --- | --- |
| FFT 반응 커브 (`frame.ts`) | dB 값을 그대로 · `weight` · `tilt` | `(raw − 0.10)/0.90`로 바닥을 깎고 `^1.22`로 확장 — 조용한 빈값은 짧게, 킥은 칸을 채우게 |
| SERENE 프로필 | amp 0.74 · contrast 0.9 · punch 0.08 · smoothness 0.55 | amp 0.98 · contrast 0.82 · punch 0.36 · smoothness 0.20 |
| DREAMY | 0.88 · 0.9 · 0.1 · 0.8 | 1.10 · 0.86 · 0.32 · 0.48 |
| BOUNCY / GROOVY / POWERFUL / DRAMATIC | punch 0.32 / 0.2 / 0.55 / 0.4 | punch 0.5 / 0.44 / 0.66 / 0.56 (amp 1.14~1.28) |
| 펀치 곡선 (`modulateBars`) | `bass^1.7` | `bass^2.4` — dB로 뭉쳐 있던 베이스 미터에서 킥만 뽑아낸다 |
| 어택 (`smoothFrame`) | 상승도 `alpha` | 상승 `1 − 0.35·alpha²` (0.72 → 0.82), 하강은 그대로 → 킥은 즉시, 꼬리는 유지 |
| 바닥값 (`draw.ts`) | `0.16 + 0.84 v` (ring/row fine-bar) | `0.08 + 0.92 v` · rounded ring `0.18 → 0.12` |
| 링 뻗기 (`ringUnits`) | 테두리까지의 거리 | 테두리 거리와 **국소 반지름의 45 %** 중 큰 값 — 링이 박스에 닿아 있어도 피크가 화면에서 뻗는다 |
| 전체 스케일 펄스 (`shapeShift`) | 1 + 0.02·punch·level | 1 + 0.09·punch·(0.35+0.65·level)·`bass^2.2` |
| 글로우 (`draw.ts`) | 고정 | 킥에서 `1 + 0.6·bass²` 배로 번짐 |
| `balanced` 레이아웃 | gain 0.72→1.72, gamma 0.78 | gain 0.75→1.75, gamma 0.85 — 고역은 살리되 중간값 눌림을 줄임 |
| CHROMA 프리셋 | lineThickness 0.42 · glow 0.22 | 0.70 · 0.34 — 헤어라인이 1080p에서 1.0 px → 1.7 px |

`unitReach`의 넘침 상한(1.18)과 1.3 클램프는 그대로 두었고, 그 대신 **값이 천장에 붙는 비율**을
낮췄다. 최종적으로 dramatic 트랙에서 값이 1.3에 닿는 프레임은 없다(최대 1.227).

### 결과 (같은 곡, 같은 스무딩 0.72)

| 항목 | before | after |
| --- | --- | --- |
| dramatic 막대 p50 / p95 / 최대 | 0.375 / 0.718 / 0.870 | **0.420 / 1.032 / 1.227** |
| dramatic 한 프레임 최고 막대 p10 / p50 / p90 | 0.448 / 0.567 / 0.807 | **0.753 / 0.948 / 1.118** |
| calm 막대 p50 / p95 | 0.269 / 0.481 | 0.231 / 0.637 |
| calm 한 프레임 최고 막대 p50 | 0.472 | 0.623 |
| 그려진 길이(heat strip) p10 → p90 폭 | 0.455 | **0.589** |
| 1.3 클램프에 붙은 값 | 0 % | 0 % (최대 1.227) |

조용한 곡(calm)은 더 낮게, 드라마틱한 곡은 더 높게 — 곡 사이의 다이내믹 레인지도 함께 벌어졌다.

## 3. Aurora Mist — 오디오 리액티브

`auroraMistPuffs(data, box, time, audio)`가 이제 같은 순간의 `AudioAnalysis`를 받는다.
그리는 값은 전부 `(seed, index, time, audio)`의 순수 함수이므로 프리뷰와 내보내기가 같다.

- **드라이버**: `level×0.6 + beat×0.25 + bassPulse×0.15`, `reactivity = sensitivity × driver^1.6`
  (조용한 마디 ≈ 0.1, 킥 ≈ 0.6).
- **밝기**: 커튼 alpha `×(1 + 1.8·reactivity)`, 상단 안개(wash) alpha `×(1 + 2.2·reactivity)`.
- **높이**: 커튼 길이/세로 반지름 `×(1 + 0.9·reactivity)` — 킥마다 커튼이 더 내려온다.
- **흐름**: 좌우 흔들림 `×(1 + 1.1·reactivity)`, 폭 `×(1 + 0.35·reactivity)`.
- **깊이별 차등**: 근경 커튼이 원경보다 더 크게 반응한다(0.45 / 0.75 / 1.05).
- **기본값 켜짐**: `DEFAULT_VFX['aurora-mist'].audioReactive = true`, `sensitivity = 0.7`.
- **인스펙터**: `VFX_CONTROLS['aurora-mist']`에 `audioReactive`·`sensitivity`를 다시 넣어
  Polish 01의 6종 위에 **Audio Reactive 토글 하나**(켜면 Sensitivity 슬라이더)만 더 보인다.
  Density·Direction·Accent Color는 여전히 읽지 않고 숨긴다.
- **끄면**: Polish 01과 픽셀 단위로 같은 그림(테스트가 고정).

## 4. Preview ↔ Export

Aurora가 오디오에 반응하면, 일시정지 미리보기가 스무딩 체인을 거치지 않고 원본 프레임을 쓰던
기존 경로가 문제가 된다(같은 순간인데 미리보기와 파일의 안개 밝기가 10~22 % 달랐다).
`StudioController.frameAt`의 오프라인 경로가 **내보내기와 같은 `visualizerWarmup`(1.5초 워밍업)** 을
쓰도록 맞췄다. 이제 정지 미리보기 프레임 = 내보내기 스틸 프레임이다.

| 항목 | 값 |
| --- | --- |
| PSNR (전체, 타이틀 글자 포함) | **30.19 dB** |
| PSNR (상단 80 %, 그래픽만) | **36.77 dB** |
| SSIM (8×8 루마 윈도 평균) | **0.9928** |
| 채널 오차 12/255 이내 | **96.9 %** |
| 판정 | **MATCH** |

프로젝트는 기본 스무딩 0.72를 그대로 둔 채 측정했다(0으로 끄지 않음).

## 5. 검증

- `npx tsc --noEmit` — 통과
- `npx vitest run` — **31 files / 406 tests 통과** (기존 401 + 신규 5)
  - `visualizer frames > attacks near-instantly and releases slowly`
  - `visualizer v2 > keeps a quiet bar short and lets a hit fill the slot`
  - `visualizer v2 > shapes the whole layer on a kick without leaving the ceiling`
  - `Aurora Mist > is audio-reactive by default …`
  - `Aurora Mist > ignores the music completely when Audio Reactive is off`
- `npm run build` — 통과 (`dist/`)
- 실제 UI (Chromium, `dist/`): 데스크톱 1440×900 · 모바일 390×844
  - 인스펙터: Intensity·Speed·Opacity·Scale·Color(4 swatch)·Blend·Audio Reactive(+Sensitivity) / Density 0 · Direction 0
  - Audio Reactive를 끄면 같은 순간 상단 1/3 밝기 **63.5 → 52.0** (18 % 감소)
  - 프리뷰 fps 13.0 (같은 장면 안개 끔 20.1) — 안개 비용 **1.55×**, Polish 01의 1.60×와 같은 대역
  - 모바일 13.8 fps, 콘솔 에러 0
- 오프라인 프레임 시간 (Skia 1920×1080): 비주얼라이저 단독 **3.01 ms**, +오로라 **3.52 ms**,
  사진+타이틀 포함 **3.67 ms** (272 fps). 10초 실행 힙 8.3 MB 고정.

## 6. 산출물

`/workspace/downloads/ljoma-aurora-mist-02/`

- `reactive-before-after.png` — 기준(`142e5cc`) vs 현재: 조용한 마디 / 킥 / 전체 장면
- `spectrum-response.png` — 10초 막대 필드 heat strip과 프레임 최고값 곡선, before vs after
- `aurora-reactivity.png` — 오로라만 조용/킥, 같은 프레임에서 Audio Reactive OFF/ON
- `before/` · `after/` — 각 버전 스틸 7장과 `spectrum.json`
- `video/` — 10초 MP4 6편 (`report.json`):
  정지 배경+링+오로라 / 영상 배경+링+오로라 / 잔잔한 곡 / 오로라 단독 / 영상 배경 오로라 단독 / PULSE 링
- `parity/` — `preview.png` · `export.png` · `parity.json`
- `perf/perf.json`
- `screenshots/` — 데스크톱 1440×900, 모바일 390×844, 인스펙터(Aurora Mist 선택)
- `browser/` — `checks.json`(13항목) · `metrics.json` · `reactive-project.ljoma.json`
