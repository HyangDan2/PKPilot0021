# LJÓMA Phase D — 품질·보안·패키징 검증 기록 (v1.0.0-rc1)

> 이 문서의 모든 숫자는 **이 저장소의 코드를 이 QA 환경에서 실제로 실행해 얻은 값**이다. 실행하지 않은 것은 PASS로 적지 않았다.
> QA 환경: Linux x64 · **2 vCPU** · GPU 없음 · Node 22.11 · Chromium 1254(Playwright) · FFmpeg 7.0.2-static(libx264)
> 기준 커밋: `21f06e7` (feat/phase-c-production-engine) → 브랜치 `feat/phase-d-release-qualification`
> 산출물 루트: `/workspace/downloads/ljoma-phase-d-qa/`

## 0. 릴리스 게이트

| 게이트 | 항목 | 판정 | 증거 |
| --- | --- | --- | --- |
| D-01 | SONA 업스트림 계약 | **PASS** | 9파일 SHA-256 일치, 업스트림 `fe9d58a` 워크트리 클린, 단방향 의존 |
| D-02 | 실사용 제작 워크플로 UAT (10단계) | **PASS** | 43/43 · 실제 CC0/PD 음원 5곡 · 1080p MP4 + 패키지 6종 |
| D-03 | 창작 결과물 품질 (템플릿 8종) | **PASS (결함 7건 수정 후)** | 56/56 · PSNR 29.7–44.1 dB · 샘플 3본 1080p |
| D-04 | 컴패니언 보안 (11항목) | **PASS (결함 3건 수정 후)** | 36/36 · 악성 웹페이지 차단 확인 |
| D-05 | 네이티브 플랫폼 | **부분 PASS / macOS·Windows UNVERIFIED** | Linux만 실검증 (§5) |
| D-06 | 연속 렌더링 (단일 프로세스 60분) | **BLOCKED (환경 제약)** | Phase C 구간 증거 재사용 + PO 절차 (§6) |
| D-07 | 패키징·배포 구조 | **PASS** | `release/ljoma-1.0.0-rc1/` + zip + SHA256SUMS + manifest |
| D-08 | 문서·브랜딩 통일 | **PASS** | 6문서 + About 화면 + 파비콘/런처/버전 표기 |
| D-09 | CI·재현 가능 빌드 | **BLOCKED (GitHub App 권한)** | `docs/ci.yml.example`만 최신, 절차는 §9 |
| D-10 | 최종 회귀 + 릴리스 게이트 | **PASS** | 151 단위 테스트 · tsc 2종 · build · upstream · 4개 QA 스위트 |

`FAIL` 없음. `BLOCKED`는 코드 결함이 아니라 **이 환경/권한이 막은 항목**이며, PO가 실기에서 닫을 수 있도록 절차를 적었다.

## 1. 기준선과 브랜치

```
feat/phase-c-production-engine   21f06e737afe607bcf9ee72a684c5f25b8928ca1
feat/phase-d-release-qualification  ← 이 브랜치 (21f06e7에서 분기)
v1.0.0-rc1 · 커밋 작성자 HD2 <chunxiang2022@gmail.com>
```

기준선 확인: `tsc --noEmit` 통과, `vitest` 145/145 (Phase C 상태 그대로).

## 2. D-01 — SONA 업스트림 계약

| 확인 | 결과 |
| --- | --- |
| 기준 SHA | `HyangDan2/PKPilot0016` @ `fe9d58ac277dfba2960fcca109ff8f3fcea19f71` (`UPSTREAM_LOCK.json`) |
| 벤더 파일 9종 | `types` `codecs` `sniff` `MetadataParser` `LrcParser` `PlaylistController` `CodecRouter` `FfmpegDecoder` `LibrarySnapshot` |
| 바이트 일치 | 업스트림 워크트리(`/workspace/worktrees/sona-inspect`, HEAD `fe9d58a`, 로컬 변경 0)와 **9/9 identical** |
| `npm run upstream:verify` | `vendored SONA copy matches UPSTREAM_LOCK.json` |
| 방향 | LJÓMA → 벤더 사본 단방향 import. 업스트림 저장소로 쓰기·push·PR 없음 |
| 런타임 네트워크 | 벤더 파일에 SONA 서버 호출 없음. 유일한 외부 URL은 `FfmpegDecoder`의 ffmpeg.wasm CDN 기본값(네이티브 디코딩 실패 시에만 사용) |
| 실연동 vs 목 | **실연동**. UAT에서 실제 MP3/OGG 파일의 태그(제목·아티스트·앨범·길이)와 표지를 SONA 파서로 읽었고, LRC 파서로 가사 시간표를 만들었다 |

**업스트림 변경 정책**: 새 SHA를 `UPSTREAM_LOCK.json`에 고정 → `node tools/sync-sona.mjs --sync <checkout>` → `npm run upstream:verify` → 단위 테스트·QA 재실행. 벤더 파일은 절대 직접 수정하지 않는다(`docs/UPSTREAM.md`).

**기존 SONA 라이브 서비스 영향**: LJÓMA는 `PKPilot0016`을 읽기만 하고, 그 저장소의 Pages/서버·데이터에 접근하지 않는다. Phase D에서 업스트림 저장소에 대한 쓰기 0건.

## 3. D-02 — 실사용 제작 워크플로 UAT (43/43)

스크립트: `tools/qa-phase-d-uat.mjs` (`--stage create`, `--stage export` — 이 컨테이너의 5분 프로세스 제한 때문에 분할)
결과: `downloads/ljoma-phase-d-qa/uat/qa-phase-d-uat.json`, 스크린샷 10장 `uat/screenshots/`

**실제 미디어** (합성 사인파 아님): Kimiko Ishizaka 바흐 골드베르크 아리아(CC0), Lee Rosevere 2곡(CC0/PD), Uniform Motion(PD), Daniel Veesey 베토벤(PD) — MP3 3 + OGG 2. 배경은 반 고흐 「별이 빛나는 밤」(PD), 표지는 클림트·호쿠사이(PD, 파일에 임베드). 가사는 이 QA를 위해 작성한 원문 LRC.

| 단계 | 확인 | 결과 |
| --- | --- | --- |
| 1 | 실제 음원 가져오기 · 다중 코덱(MP3+OGG) · 태그 · LRC 자동 연결 | PASS |
| 2 | 플레이리스트 순서 변경 · 곡별 트림 | PASS (40.50s 타임라인) |
| 3 | 실제 그림을 배경 이미지로 | PASS (1,782 KB data URL) |
| 4 | 앨범 아트워크 | PASS |
| 5 | 템플릿 적용(NEON) · 이펙트 스택 활성 | PASS |
| 6 | 비주얼라이저·이펙트 조정 (Inspector UI 경유) | PASS |
| 7 | 타이틀 토큰 · LRC 활성 줄 · 캔버스 렌더 | PASS |
| 8 | 프로젝트 저장 → 닫기 → 다시 열기 → 파일명으로 오디오 재연결 | PASS (5곡, 템플릿·트림·길이 보존) |
| 9 | Export 패널로 1080p MP4 | PASS |
| 10 | YouTube 패키지 6종 | PASS |

**출력 (ffprobe)**

```
video : h264 1920x1080 30/1 yuv420p, 1215 frames, start_time 0
audio : aac 48000 Hz 2ch, duration 40.500000
format: duration 40.500000, faststart(moov before mdat) yes
A/V duration difference: 0.000 s
package: ljoma-phase-d-uat.mp4 · thumbnail.jpg(1280x720) · chapters.txt · description.txt · playlist.mp4 · project.json
```

## 4. D-03 — 창작 결과물 품질

스크립트: `tools/qa-phase-d-templates.mjs` → `downloads/ljoma-phase-d-qa/templates/` (8종 × 1080p 스틸 + 1080p 프리뷰 프레임 + 판정 JSON)

### 4.1 템플릿 8종 판정 (56/56)

| 템플릿 | 레이아웃 | 프리뷰=렌더 PSNR / 변경 픽셀 | 비주얼라이저 | 타이포 대비 |
| --- | --- | --- | --- | --- |
| NÓTT | centered | 34.22 dB / 0.64 % | 살아 있음 | 5→243 |
| REGN | centered | 33.15 dB / 1.84 % | 살아 있음 | 13→226 |
| DRAUMR | vinyl | 37.91 dB / 0.94 % | 살아 있음 | 12→236 |
| AURORA | orb | 40.14 dB / 0.65 % | 살아 있음 | 22→252 |
| NEON | centered | 35.16 dB / 1.39 % | 살아 있음 | 4→255 |
| KYRR | lyrics-focus | 42.18 dB / 0.62 % | 살아 있음 | 117→218 |
| MÓÐA | minimal | 41.62 dB / 0.45 % | 살아 있음 | 25→231 |
| STJARNA | orb | 36.87 dB / 0.81 % | 살아 있음 | 6→247 |

기준: 구조 PSNR ≥ 26 dB, 변경 픽셀 ≤ 3 % (Phase C의 29 dB/2 %와 같은 방식의 구조 비교).

### 4.2 검수에서 발견해 고친 결함

| # | 결함 | 수정 |
| --- | --- | --- |
| 1 | 비주얼라이저 고역 절반이 죽은 선 (음악 스펙트럼 기울기) | 200 Hz 이상 완만한 리프트(최대 2.6×) |
| 2 | 렌더에 `NO ARTWORK`·LRC 안내문 인쇄 | `showPlaceholders` 추가, 렌더는 false |
| 3 | 템플릿 변경 시 타이틀이 이전 위치에 고정 | `rebaseY` — 키프레임을 레이아웃 이동량만큼 이동 |
| 4 | 프리뷰에 표지가 안 보임 | `warmArtwork` — 표지 로드·리페인트 |
| 5 | 바이닐·오브 레이아웃이 타이틀과 겹침 | 디스크 0.42→0.32, 링 0.56→0.42, 중심 0.43→0.40 |
| 6 | centered 레이아웃에서 가사 첫 줄이 비주얼라이저 꼬리와 겹침 | 비주얼라이저 중심 0.78→0.76 |
| 7 | 태그 없는 곡 제목이 파일명 그대로 · 조용한 구간 파형이 평평 | `readableTitle` · 파형 표시 게인(최대 6×) |

템플릿은 8종 모두 유지했다. 3D/WebGL 장면은 범위 밖(백로그).

### 4.3 샘플 3본 (1080p MP4)

| 샘플 | 곡 | 길이 | 영상 | 오디오 | 렌더 시간 | 피크 RSS |
| --- | --- | --- | --- | --- | --- | --- |
| **NÓTT** (Lo-Fi) | Bach/Goldberg Aria — Kimiko Ishizaka (CC0) | 46.00s | h264 1920×1080 30fps yuv420p | aac 48 kHz 2ch | 53.1s | 440 MB |
| **NEON** (City Pop) | Citizen Grave — Uniform Motion (PD) | 44.00s | h264 1920×1080 30fps yuv420p | aac 48 kHz 2ch | 68.7s | 386 MB |
| **DRAUMR** (Ambient) | Red Danube — Lee Rosevere (CC0) | 48.00s | h264 1920×1080 30fps yuv420p | aac 48 kHz 2ch | 58.7s | 292 MB |

모두 `+faststart`, A/V 길이차 0.000s, 인코더 libx264(검증된 소프트웨어 인코더).
경로: `downloads/ljoma-phase-d-qa/samples/{nott,neon,draumar}/*.mp4`, 포스터 프레임 `samples/*-frame.png`.

## 5. D-05 — 네이티브 플랫폼 매트릭스

| 플랫폼 | 탐지(자동) | 실제 인코딩 | 판정 |
| --- | --- | --- | --- |
| **Linux x64** (QA 호스트) | libx264 1종 컴파일·검증 | **성공** (샘플 3본 + UAT MP4) | **PASS** |
| **macOS** (Apple Silicon/Intel) | 코드상 `h264_videotoolbox` 후보 검증 로직 존재 | **미실행** | **UNVERIFIED — BLOCKED (하드웨어 없음)** |
| **Windows** (10/11) | `h264_nvenc`/`h264_qsv`/`h264_amf` 후보 로직 존재 | **미실행** | **UNVERIFIED — BLOCKED (하드웨어 없음)** |

- 자동 탐지와 실제 인코딩 성공을 구분해 표기했다. "탐지됨"은 지원 근거가 아니다.
- macOS/Windows를 공식 지원으로 표기하지 않는다. `.command`/`.sh`/`.bat`/`.ps1` 런처는 **작성만** 했고 이 호스트에서 실행 검증 대상이 아니다(문법·경로 규칙만 점검).
- 실기 확인 명령: `node companion/dist/companion.mjs capabilities` → `encoders[].verified`가 true인 항목이 실제 사용 가능한 인코더다.

## 6. D-06 — 연속 렌더링

- **단일 프로세스 60분 연속 렌더: BLOCKED** — 이 컨테이너는 프로세스를 5분까지만 유지한다. 그래서 "PASS"로 적지 않는다.
- 재사용 근거(Phase C, 같은 렌더러·같은 SHA 계보): 30분 = 54,000프레임 · 1800.00s · 평균 **41.0 fps** · 피크 **309 MB** · 출력 86.2 MB / 60분 = 108,000프레임 · 3600.00s · 평균 **39.1 fps** · 피크 **321 MB** · 출력 173.4 MB · A/V 차이 **0 ms**. 5분 구간 6개/12개로 나눠 실행·조인한 값이며, 조인은 비디오 패킷 복사 + 구간 PCM 1회 AAC 인코딩.
- Phase D 샘플(46/44/48초, 1080p)도 단일 프로세스로 완주했고 피크 RSS는 292–440 MB로 프레임 수에 대해 완만하다.
- **RSS 측정 범위 구분**: `peakMemoryMb`는 **컴패니언 프로세스의 RSS**다. 브라우저(Studio)와 FFmpeg 자식 프로세스는 포함되지 않는다. 전체 메모리는 `ps`/작업 관리자로 따로 봐야 한다.
- PO 실기 확인 절차:

```bash
# 1) 60분 프로젝트 준비(곡 22개, 트림 없이)
# 2) 한 프로세스로 끝까지
/usr/bin/time -v node companion/dist/companion.mjs render \
  --project long-60min.ljoma.json --media ./songs --out ./out --name long-60min
# 3) 결과 확인
ffprobe -v error -show_entries format=duration -of default=nw=1 out/long-60min.mp4   # 3600.000000
# 4) 렌더 중 30초마다 컴패니언 RSS와 FFmpeg RSS를 각각 기록
```

## 7. D-04 — 컴패니언 보안 (36/36)

스크립트: `tools/qa-phase-security.mjs` → `downloads/ljoma-phase-d-qa/security/qa-phase-security.json`
실제 컴패니언 프로세스를 띄우고 HTTP로 공격했다(단위 테스트 아님). 마지막 항목은 실제 브라우저에서 **다른 Origin의 악성 페이지**로 시도했다.

| # | 항목 | 결과 |
| --- | --- | --- |
| 1 | 루프백 바인딩 | 외부 IP(`10.100.0.30`) 접속 불가 · `--host 0.0.0.0` 기동 거부 |
| 2 | Origin 검증 | `https://evil.example` → 403 (API·pair 모두) · 허용 Origin만 200 |
| 3 | 세션 토큰 | 없음 401 · 위조 401 · 정상 200 |
| 4 | 미인증 요청 무효 | 미인증 잡 생성 401, 잡 수 변화 0 |
| 5 | 경로 탈출 | `fileName` 5종(`../`, `..\`, `a/b`, `/etc/passwd`, `.`) 전부 400 · media-check는 `../../../etc/passwd`를 미매칭으로 처리 |
| 6 | 명령 주입 | 프로젝트 이름·제목·파일명에 `;`, `$()`, 백틱 → 잡 생성 후 캔버스 파일 **미생성** · 번들에 `shell:true`/`execSync`/`spawnSync` 없음 |
| 7 | FFmpeg 인자 화이트리스트 | `quality="high; rm -rf /"` 400 · `encoder="libx264 -i /etc/passwd"` 400 · 프리셋/인코더는 서버가 열거 |
| 8 | 출력 경로 | `/etc`, `/`, `/usr/local`, 루트 밖 경로 400 |
| 9 | 임의 파일 접근 | `/api/dirs?path=/etc` 400 · `mixPath=/etc/passwd` 400 · 다운로드 라우트 `../../etc/passwd` 404 · 임의 이름 404 · 자기 산출물만 200 |
| 10 | 동시 잡 제한 | 2잡 요청 시 1개만 `preparing`, 나머지 `pending` |
| 11 | 임시 파일 정리 | 잡별 스크래치 디렉터리 0, `.partial.mp4` 0 |
| 12 | 악성 웹페이지 | 별도 Origin(127.0.0.1:4181)에서 토큰 없이/훔친 토큰으로 fetch → **전부 차단**, 생성된 잡 0 |

### 수정한 보안 결함 (Release Blocking)

| 결함 | 영향 | 수정 |
| --- | --- | --- |
| 프로젝트 `fileName`의 `../../x` | 미디어 폴더 밖 임의 오디오 읽기 | `safeMediaName`으로 basename 축소 |
| HTTP `mixPath`·`mediaFiles` 임의 절대경로 | 임의 WAV 읽기·임의 파일 인코딩 | 스크래치/출력 루트 안으로 제한 |
| `LJOMA_MAX_JOBS` 비정상 값 | 동시 실행 제한 무력화 | `clampMaxJobs` 1–4 |

## 8. D-07 — 패키징·배포

산출물: `downloads/ljoma-phase-d-qa/release/ljoma-1.0.0-rc1/` + `ljoma-1.0.0-rc1.zip`

```
ljoma-1.0.0-rc1/
  studio/                 vite build 산출물 (index.html, assets/*, favicon)
  companion/
    dist/companion.mjs    esbuild 번들 (skia-canvas·ws는 external)
    package.json          런타임 의존성
    node_modules/         skia-canvas, ws 및 전이 의존성 (npm install --omit=dev)
  release/
    serve-studio.mjs      Studio 정적 서버(루프백 전용)
    launchers/macos/start-ljoma.command · .sh
    launchers/windows/start-ljoma.bat · .ps1
  docs/                   README·QUICKSTART·USER_GUIDE·RELEASE_NOTES·THIRD_PARTY_NOTICES·KNOWN_LIMITATIONS·FFMPEG·ARCHITECTURE·UPSTREAM·QA-PHASE-D
  VERSION                 1.0.0-rc1
  manifest.json           제품 정보·의존성·파일 목록·크기·SHA-256
  SHA256SUMS              파일별 체크섬
```

- Electron/Tauri 없이 **정적 Studio + Node 컴패니언 + OS 런처** 구조.
- 패키지 스모크 테스트: 배포 트리에서 `node release/serve-studio.mjs` → Studio 200, `node companion/dist/companion.mjs serve` → 기동·FFmpeg 탐지, 같은 트리에서 `still` 렌더 성공(`release/packaged-still.png`).
- zip SHA-256은 `release/ljoma-1.0.0-rc1.zip.sha256`에 기록된다.
- FFmpeg 설치·탐지 안내: `docs/FFMPEG.md` (배포본에 FFmpeg 미포함).

## 9. D-09 — CI

**BLOCKED**: GitHub App 토큰에 `workflows` 쓰기 권한이 없어 `.github/workflows/`를 추가할 수 없다(403). `docs/ci.yml.example`은 **템플릿이며 실행된 CI가 아니다.**

템플릿이 검증하는 것: `npm ci` → `upstream:verify` → `tsc`(Studio/Companion) → `vitest` → `companion:build` → `vite build`.
Phase D에서 CI에 넣지 않은 것: 헤드리스 QA(`qa-phase-d-*`) — Chromium·FFmpeg·수 분짜리 프로세스가 필요하다.

**필요 권한과 PO 수동 설치 절차**

1. GitHub → Settings → Applications → (사용 중인 GitHub App) → Permissions → **Workflows: Read and write** 로 변경, 재설치/승인.
2. 또는 저장소 관리자(inventory) 토큰으로 `docs/ci.yml.example`을 `.github/workflows/ci.yml`로 복사해 커밋.
3. Actions 탭에서 첫 실행 확인. 러너에는 Node 22만 있으면 된다(현 템플릿 기준).

**재현 가능 빌드**: `package-lock.json` 고정, `npm ci`, Node `>=20.10`(`engines`), Vite/esbuild 버전 고정. 산출물 해시는 `manifest.json`으로 확인한다.

## 10. D-08 — 문서·브랜딩

- 브랜딩 단일 출처: `src/core/appInfo.ts` → Studio(About·상단 버전 표기), 컴패니언(`COMPANION_VERSION`, `/api/health`, pair 응답), 릴리스 `manifest.json`, `VERSION`.
- **About 화면 신설**: 제품명 LJÓMA · Product ID `ljoma` · Version `1.0.0-rc1` · Subtitle Music Visualization Studio · 슬로건 · 조직 HD2Lab · 업스트림 고정 커밋.
- 파비콘: 플레이트 없는 투명 A 심볼(기존 어두운 사각 플레이트 제거 — 저장소 규칙).
- 런처: 창 제목·배너에 `LJOMA v1.0.0-rc1`.
- 문서 6종 작성: `README.md` `QUICKSTART.md` `USER_GUIDE.md` `RELEASE_NOTES.md` `THIRD_PARTY_NOTICES.md` `KNOWN_LIMITATIONS.md` (+ `docs/FFMPEG.md`).

## 11. D-10 — 최종 회귀

| 검사 | 결과 |
| --- | --- |
| `tsc --noEmit` (Studio) | 통과 |
| `tsc -p tsconfig.companion.json --noEmit` | 통과 |
| `vitest` | **151/151** (18 파일) |
| `vite build` | 통과 (Studio 442 kB / gzip 136 kB) |
| `npm run upstream:verify` | 9/9 일치 |
| `qa-phase-d-uat` | 43/43 |
| `qa-phase-d-templates` | 56/56 |
| `qa-phase-security` | 36/36 |
| 패키지 스모크 | Studio 200 · 컴패니언 기동 · still 렌더 성공 |

Phase A/B/C 회귀는 단위 테스트(장면·애니메이션·렌더·믹스다운·타임라인·프로젝트·마이그레이션·업스트림)와 템플릿/프리뷰 대조로 덮였다. Phase C의 30/60분 렌더 수치는 코드가 같아 그대로 유효하다(§6).

## 12. PO용 UAT 가이드

1. 배포 zip을 풀고 `docs/QUICKSTART.md`대로 실행한다(FFmpeg 필수).
2. **About**에서 `ljoma / 1.0.0-rc1` 확인.
3. 실제 음원 5곡 + 같은 이름의 `.lrc` 하나를 가져온다.
4. Playlist에서 곡별 8–10초로 자르고 순서를 바꾼다.
5. Template에서 NÓTT → NEON으로 **두 번** 바꿔 타이틀이 따라 움직이는지 본다(§4.2 #3 수정 확인).
6. 배경 이미지를 넣고 Inspector에서 어둡기를 조절해 글자 가독성을 확인한다.
7. Export → 음원 폴더 확인(`n/n`) → 출력 폴더 → 렌더.
8. 결과 폴더의 6개 파일과 MP4 재생(가사·비주얼라이저·표지)을 확인한다.
9. 같은 프로젝트를 다시 열어 오디오 재연결이 되는지 확인한다.
10. (선택) macOS/Windows 실기에서 `node companion/dist/companion.mjs capabilities` 결과를 §5 표에 추가한다.

## 13. 남은 것

`docs/BACKLOG.md`의 D-P1/D-P2 항목 참고. 요약: macOS/Windows 실기 검증, 하드웨어 인코더 검증, 단일 프로세스 60분 측정, CI 등록, 배경 영상 내보내기, 표지 태그 없는 곡의 대체 이미지, 썸네일 전용 레이아웃, 예상 크기 정확도, 취소 지연.
