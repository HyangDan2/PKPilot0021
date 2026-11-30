# QA — LJÓMA v1.0.0 RELEASE GATE

> 브랜치: **`release/v1.0.0-final`** · 기준선: `53a81bd` (`main` = `fix/ui-ux-final-correction` 헤드) · 날짜: 2026-11-30
> 범위: `WORK ORDER — LJÓMA v1.0.0 Final Closure` (WO-01 … WO-05)
> 정책: Lean Engineering — 신규 기능 없음, 같은 SHA 반복 QA 없음, 기존 PASS 증거 재사용, 통합 후보에서는 **회귀만** 다시 측정
> 산출물: `/workspace/downloads/ljoma-v1.0.0-final/` (`release/ljoma-1.0.0.zip` · `.sha256` · `release/ljoma-1.0.0/SHA256SUMS` · `uiux/` · `final-closure-matrix.json`)

이 문서는 **이 커밋을 포함하는 통합 후보**를 가리킵니다. 문서가 자기 자신을 포함한 커밋의 SHA를 적을 수는 없으므로, 최종 SHA는 `git rev-parse release/v1.0.0-final`(및 릴리스 보고서)로 확인합니다.

---

## 1. WO-01 — Feature Freeze

| 범위 | 동결된 내용 | 증거 |
| --- | --- | --- |
| Phase A | SONA 고정(`fe9d58a`) · 스튜디오 셸 · 장면 엔진 · 실음원 비주얼라이저 | `docs/QA-PHASE-A.md` |
| Phase B | 크리에이티브 스튜디오(레이어·키프레임·템플릿 8종) | `docs/QA-PHASE-B.md` |
| Phase C | 프로덕션 엔진(컴패니언·믹스·FFmpeg·YouTube 패키지) | `docs/QA-PHASE-C.md` |
| Phase D | 품질·보안·패키징(UAT 43/43 · 템플릿 56/56 · 보안 36/36) | `docs/QA-PHASE-D.md` |
| RC2 | 배경 영상 내보내기(MP4/WebM/AV1 · 트림·속도·루프) | `docs/QA-RC2.md` |
| Visualizer V2 | 7 지오메트리 · 31조합 · Motion/Colour | `docs/VISUALIZER-V2.md`, `docs/QA-FINAL-CLOSURE.md` §3.1 |
| 배경 합성 마감 | 12항목 감사 · 대표 시나리오 4종 | `docs/QA-FINAL-CLOSURE.md` |
| UI/UX 최종 교정 | 테마 토글 · 휴대폰 셸 · 샘플 라이브러리 · 샘플 프로젝트 | `docs/QA-UIUX-FINAL.md` |

이번 작업에서 **새 기능은 하나도 추가하지 않았습니다.** 코드 변경은 버전 표기 통일, 문서, 패키징 스크립트, 그리고 아래 2절의 회귀 결함 1건뿐입니다.

---

## 2. WO-02 — Release Integration

### 2.1 원격 브랜치 누락 확인 (`git branch -r`)

| 브랜치 | 팁 | `53a81bd`에 포함 |
| --- | --- | --- |
| `feat/phase-a-foundation` | `125cdff` | ✔ (조상) |
| `feat/phase-b-creative-studio` | `521d4d0` | ✔ |
| `feat/phase-c-production-engine` | `21f06e7` | ✔ |
| `feat/phase-d-release-qualification` | `7d8ba06` | ✔ |
| `feat/visualizer-engine-v2` | `512bd54` | ✔ |
| `fix/mobile-responsive-ux` | `9755054` | ✔ |
| `fix/rc2-release-closure` | `d28f1d9` | ✔ |
| `fix/ui-ux-final-correction` = `main` | `53a81bd` | 기준선 |
| `gh-pages` | 배포 전용 (별도 작업이 관리) | 해당 없음 |

`git merge-base --is-ancestor`로 7개 브랜치 전부 **조상 확인** — `53a81bd`에 빠진 기능 브랜치는 없습니다. 따라서 통합 후보는 `main`에서 분기한 `release/v1.0.0-final` 하나로 충분합니다(다른 브랜치 병합 없음).

### 2.2 SONA 업스트림 계약

`npm run upstream:verify` → `src/upstream/sona/` 9파일 SHA-256 전부 `UPSTREAM_LOCK.json`과 일치, `fe9d58a` 고정 유지. `UPSTREAM_LOCK.json`·`src/upstream/`·`tools/sync-sona.mjs`는 이번 작업에서 **건드리지 않았습니다**(단방향 의존·바이트 동일 규칙 유지).

### 2.3 통합 중 발견해 고친 결함

| # | 증상 | 원인 | 수정 |
| --- | --- | --- | --- |
| 1 | `tsc -p tsconfig.companion.json` 실패 — `src/core/samples.ts(129): Property 'env' does not exist on type 'ImportMeta'` | `tsconfig.companion.json`이 `types: ["node"]`로 재정의해 상위 `tsconfig.json`의 `vite/client`를 지웠고, WO-07의 `import.meta.env.BASE_URL`이 `src/core`에 들어오면서 깨졌습니다. **기준선 `53a81bd`에서도 동일하게 실패**(워크트리로 재현) — 문서상 "두 타입 검사 통과"가 사실이 아니었습니다. | `"types": ["node", "vite/client"]` (설정만, 런타임 영향 없음) |
| 2 | 버전 표기 4곳 불일치 | `package-lock.json` = `0.1.0`, `index.html` 메타 = `1.0.0-rc1`, `package.json`/`appInfo.ts`/런처 배너 = `1.0.0-rc2` | 전부 **`1.0.0`** 으로 통일(3절) |

---

## 3. WO-03 — Release Gate

### 3.1 이번 후보에서 새로 측정한 것 (회귀)

| 항목 | 명령 | 결과 |
| --- | --- | --- |
| 앱 타입 | `npx tsc --noEmit` | **통과** |
| 컴패니언 타입 | `npx tsc -p tsconfig.companion.json --noEmit` | **통과** (2.3-1 수정 후) |
| 단위 테스트 | `npx vitest run` | **24파일 · 225테스트 통과** (실패 0) |
| 스튜디오 빌드 | `npm run build` (`vite build`) | 통과 · `dist/assets/index-*.js` 508 KB (gzip 155 KB) |
| 컴패니언 빌드 | `npm run companion:build` | `companion/dist/companion.mjs` 생성 |
| 업스트림 | `npm run upstream:verify` | 9파일 일치 |
| Visualizer V2 매트릭스 | `node tools/qa-final-closure.mjs --mode matrix --out /workspace/downloads/ljoma-v1.0.0-final` | **4/4 PASS — 31/31조합 렌더, 빠진 칸 0, 최소 편차 11.53** (`final-closure-matrix.json`, `matrix/visualizer-v2-matrix-31.png`) |
| UI/UX 227항목 | `QA_OUT=…/uiux node tools/qa-uiux-final.mjs` | **227/227 PASS, 콘솔 오류 0** — 320/375/390/430 세로·가로 + 데스크톱 1440 두 테마 (`uiux/qa-report.md`) |
| 패키지 스모크 | 아래 5절 | 통과 |

V2 매트릭스는 "필수 지원 조합 누락 여부"를 이 후보에서 **다시 그려** 확인했습니다 — 작업지시의 21조합은 배포 매트릭스 31조합의 부분집합이며 31칸 전부 렌더됩니다.

### 3.2 재사용한 PASS 증거 (다시 돌리지 않음)

| 증거 | 수치 | 문서 |
| --- | --- | --- |
| Phase C 성능 (60분 구간 합산) | 30분 41.0 fps · **60분 39.1 fps** · 피크 **321 MB RSS** · A/V 0 ms | `docs/QA-PHASE-C.md` |
| Phase D UAT / 템플릿 / 보안 | 43/43 · 56/56 · 36/36 | `docs/QA-PHASE-D.md` |
| RC2 배경 영상 | 17/17 (MP4·VP9·AV1, PSNR 36.4–37.4 dB, 보안·취소 9/9) | `docs/QA-RC2.md` |
| 배경 합성 마감 | 감사 14/14 · 시나리오 4/4 (PSNR 27.9–39.5 dB) | `docs/QA-FINAL-CLOSURE.md` |

이 증거들의 대상 코드(`src/core/render`, `core/audio`, `companion/`)는 `53a81bd` 이후 **변경되지 않았습니다**(UI/UX 브랜치는 스타일·셸·샘플만 수정).

### 3.3 공식 지원 플랫폼 (미검증 제외)

- **Linux x86_64 + 로컬 컴패니언 + FFmpeg 7.x(libx264)** — 인코딩·믹스·YouTube 패키지까지 실검증.
- **데스크톱 Chromium 계열 브라우저(Chrome · Edge · Chromium)** — 1440×900 두 테마, 3패널 셸.
- **정적 웹 프리뷰**(컴패니언 없이 화면·재생·샘플만) — GitHub Pages 배포 후보에서 확인.
- macOS · Windows · iOS Safari 실기 · Android 실기 · 하드웨어 인코더는 **공식 지원으로 표기하지 않습니다.**

### 3.4 남은 제한

| 항목 | 상태 | 근거 / 해소 방법 |
| --- | --- | --- |
| macOS / Windows 네이티브 컴패니언 | **UNVERIFIED** | QA 호스트가 Linux x64. 실기에서 `node companion/dist/companion.mjs capabilities`, `node tools/rc2/verify-encoders.mjs` |
| 실제 iOS Safari | **UNVERIFIED** | 휴대폰 셸은 320–430 px Chromium 에뮬레이션(227항목)만 측정. `100dvh`·URL 바·Safe Area·핀치 줌은 실기 필요 |
| 단일 60분 연속 렌더 | **BLOCKED** | QA 컨테이너가 프로세스를 5분까지만 유지 → 5분 구간 12개 합산 실측(39.1 fps · 321 MB). 제약 없는 기기에서 `node tools/rc2/render-60min.mjs --minutes 60` |
| GitHub Actions CI | **BLOCKED** | GitHub App에 `workflows` 권한 없음(403). `docs/ci.yml.example` 템플릿 유지, 이번 작업에서 `.github/workflows/*` 변경 없음 |

---

## 4. WO-04 — Final Packaging

### 4.1 버전·About 통일 (`1.0.0`)

| 위치 | 이전 | 지금 |
| --- | --- | --- |
| `package.json` | `1.0.0-rc2` | **`1.0.0`** |
| `package-lock.json` (top + `packages[""]`) | `0.1.0` | **`1.0.0`** |
| `src/core/appInfo.ts` (`APP_INFO.version`) | `1.0.0-rc2` | **`1.0.0`** |
| `index.html` `<meta name="ljoma:version">` | `1.0.0-rc1` | **`1.0.0`** |
| `release/launchers/*` 배너 4종 | `v1.0.0-rc2` | **`v1.0.0`** |

About 다이얼로그·상단 버전 pill·컴패니언 `COMPANION_VERSION`은 모두 `APP_INFO.version`을 읽으므로 함께 `1.0.0`이 됩니다(빌드 산출물에서 `"1.0.0"` 확인, `1.0.0-rc2` 문자열 0건).

### 4.2 문서

- `README.md` — **v1.0.0 상태표**(테마·휴대폰 셸·샘플·V2·배경 영상), 공식 지원 기준 명시, Quick Start에 `Try Sample Project`·테마 토글·배포 후보 URL, 문서 색인 갱신.
- `QUICKSTART.md` — 샘플 프로젝트 30초 시작 절차, 테마·휴대폰 셸, 샘플 음원/배경 사용법, zip 이름 `ljoma-1.0.0.zip`, 문제 해결 2항 추가.
- `USER_GUIDE.md` — 「2. 테마 · 화면 크기 · 샘플」 신설(토글·저장 위치·영상 무영향, 화면 크기별 셸, 샘플), Media·배경 항목에 샘플 경로 추가, 절 번호 3–8로 재정렬.
- `RELEASE_NOTES.md` — **v1.0.0 절 신설**(rc2 → v1.0.0 변경점, 버전 통일, 게이트 요약, 남은 제한, 하지 않은 것).
- `KNOWN_LIMITATIONS.md` — 제목 `v1.0.0`, 플랫폼 표에 **iOS Safari 실기 · Android Chrome 실기 = UNVERIFIED** 행 추가.
- `docs/SAMPLE_ASSETS.md` — **라이선스 확인 절 추가**: 전 파일 자체 제작(합성 음원 3 · 이미지 6 · 썸네일 6), 제3자 라이선스 없음, CC0-equivalent, 실측값(`ffprobe`: 52.04 s / 48.04 s / 50.05 s, MP3 44.1 kHz 2ch 160 kbps; 그림 1920×1080, 썸네일 480×270), 용량.
- `THIRD_PARTY_NOTICES.md` — 「Bundled sample media (part of the product)」 절 신설.
- `tools/qa-package.mjs` — 패키지에 문서를 **루트(README·QUICKSTART·USER_GUIDE·RELEASE_NOTES·THIRD_PARTY_NOTICES·KNOWN_LIMITATIONS)와 `docs/`(기술 문서)** 로 나눠 넣고, `docs/SAMPLE_ASSETS.md` · `docs/QA-UIUX-FINAL.md` · `docs/QA-V1.0.0-FINAL.md`를 추가. 이전에는 루트 문서가 `docs/` 안에만 들어가 `./release/launchers/…` 같은 상대 링크가 한 단계 어긋났습니다.

### 4.3 패키지

```bash
npm run qa:phase-d:package -- --out /workspace/downloads/ljoma-v1.0.0-final
```

- `release/ljoma-1.0.0/` — Studio `dist/`(샘플 자산 포함) + 컴패니언 번들 + 런타임 의존성 + 런처 4종 + 루트 문서 6 + `docs/` 12 + `manifest.json` + `SHA256SUMS` + `VERSION`
- `release/ljoma-1.0.0.zip`
- `release/ljoma-1.0.0.zip.sha256`

zip의 해시·용량은 **문서에 박지 않습니다** — 이 문서가 zip 안에 들어가므로 문서를 고치면 해시가 바뀝니다. 배포 폴더의 `ljoma-1.0.0.zip.sha256`과 릴리스 보고서가 정본입니다.

저장소에는 **큰 바이너리·영상을 커밋하지 않았습니다.** 샘플 음원 3.0 MB + 그림 1.4 MB는 `public/samples/`에 있는 제품 자산이고(이전 커밋에서 이미 들어감), 이번 커밋은 텍스트만 추가합니다.

---

## 5. WO-05 — 패키지 스모크와 판정

### 5.1 스모크 (패키지 산출물 그대로)

```bash
cd /workspace/downloads/ljoma-v1.0.0-final/release/ljoma-1.0.0
sha256sum -c SHA256SUMS                                  # 전 파일 일치
node companion/dist/companion.mjs capabilities             # FFmpeg·인코더 탐지
node release/serve-studio.mjs --port 4199 &               # studio/index.html 서빙
```

기록은 5.2절과 최종 보고서에 있습니다.

실행 결과 (`/workspace/downloads/ljoma-v1.0.0-final/release/ljoma-1.0.0`, 2026-11-30):

| 스모크 | 결과 |
| --- | --- |
| `sha256sum -c SHA256SUMS` | **144 파일 전부 OK** (실패 0) |
| `node companion/dist/companion.mjs capabilities` | Linux · FFmpeg 7.0.2 (env) 탐지 · 하드웨어 인코더는 `compiled: false`로 정확히 보고(VideoToolbox "not applicable on linux", NVENC/QSV "not compiled") |
| `companion fixture` → `render --width 640 --height 360 --fps 30 --package` | **성공** — `smoke.mp4` 180프레임(6.0 s) h264 640×360 + AAC 48 kHz, 패키지 `thumbnail.jpg` · `chapters.txt` · `description.txt` · `playlist.mp4` · `project.json` 생성 |
| `node release/serve-studio.mjs --port 4199` | `/` → 302 `/PKPilot0021/`, `/PKPilot0021/` → 200, `<meta name="ljoma:version" content="1.0.0">`, `assets/index-*.js` 200, `samples/backgrounds/cosmic-space.jpg` 200 |
| `VERSION` · `manifest.json` | `1.0.0` · product `LJÓMA` / productId `ljoma` / upstream `fe9d58a` |

### 5.2 배포 후보·허브 상태

| 항목 | 상태 |
| --- | --- |
| GitHub Pages 후보 | `https://hyangdan2.github.io/PKPilot0021/` — 200, Studio 부팅·샘플 자산 200. **`gh-pages`는 이번 작업에서 건드리지 않았습니다**(다른 작업이 배포 중). 현재 Pages 빌드는 `53a81bd` 산출물이라 버전 메타가 아직 `1.0.0-rc1` — 승인 후 최종 SHA로 재배포가 필요합니다 |
| `HyangDan2/ApplicationHub` 등록 | `data/apps.json`의 `ljoma` 항목 존재 — `version: "v1.0.0-rc2"`, `releaseState: "preview"`, `releaseUrl`/`downloadUrl`이 rc2 태그·자산을 가리킴. **v1.0.0 전환 시 갱신 필요**: `version` · `releaseState` · `releaseNote` · `releaseUrl` · `downloadUrl` · `updatedAt` + `docs/onboarding/ljoma.md` 갱신(승인·정식 Release 후) |
| `main` 병합 · GitHub Release | **하지 않음** (PO 승인 대상) |

### 5.3 판정

**Conditional Go.** 근거:

- 통합 후보에서 타입 검사 2종 · 단위 테스트 225 · 빌드 2종 · 업스트림 고정 · V2 매트릭스 31/31 · UI/UX 227/227 · 패키지 체크섬이 모두 통과했습니다.
- 릴리스 차단급 결함은 0건이며, 통합 중 찾은 결함 2건(컴패니언 타입 검사 회귀, 버전 표기 불일치)은 이 후보에서 고쳤습니다.
- 남은 항목은 모두 **환경 제약**입니다: macOS/Windows·iOS 실기 UNVERIFIED, 60분 단일 렌더·CI BLOCKED. 이 항목들은 릴리스 노트·KNOWN_LIMITATIONS·허브 카드 문구에 그대로 표기해 "지원한다"고 말하지 않습니다.
- 조건: PO 승인 → `main` 병합 → 태그·Release(`v1.0.0`) → `gh-pages` 재빌드 → ApplicationHub 카드 `v1.0.0` 전환. 각 단계는 이 후보를 그대로 쓰면 되고 추가 코드 변경이 필요 없습니다.
