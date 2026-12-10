# SONALUX — Music Visualization Studio

> **버전 `1.0.0`** · Product ID `sonalux` · 조직 HD2Lab · 슬로건 *Let the music become light.*

음악 플레이리스트를 비주얼라이저 영상으로 만드는 HD2Lab 스튜디오입니다. 서버 Beta는 SONA 카탈로그의 음원, 앨범아트, LRC를 연결해 편집 상태를 저장하고 Pi에서 영상을 렌더링합니다. 독립 실행판은 SONA Music(`HyangDan2/PKPilot0016`, `fe9d58a`) 파일 규격과 로컬 컴패니언을 사용합니다.

[서버 아키텍처와 SONA 연동 계약](docs/SONALUX_SERVER.md)

### 로컬 Studio

- 음원과 프로젝트 파일은 기기 밖으로 나가지 않습니다. 컴패니언은 `127.0.0.1`에만 열립니다.
- 미리보기와 최종 영상은 **같은 렌더 함수**를 씁니다(`sceneAt` / `analysisAtBuffer` / `renderFrame`). 미리보기에서 본 그림이 그대로 MP4가 됩니다.
- 내보내기는 영상 하나로 끝나지 않습니다. `thumbnail.jpg` · `chapters.txt` · `description.txt` · `playlist.mp4` · `project.json`을 함께 만듭니다.

## 지금 상태 (v1.0.0)

| 항목 | 상태 |
| --- | --- |
| Studio UI · 장면 편집 · 8개 템플릿 · 9개 비주얼라이저 + Visualizer V2(7 geometry × 31조합) | 동작 (Phase A–B, V2) |
| 로컬 컴패니언 · 오프라인 오디오 믹스 · FFmpeg 인코딩 · YouTube 패키지 | 동작 (Phase C) |
| 배경 영상 내보내기(MP4 · WebM/VP9 · AV1, 트림·속도·루프·Fit) | 동작 (RC2) |
| 품질·보안·패키징 검증 (Phase D) | Linux x64 호스트에서 통과 — `docs/QA-PHASE-D.md` |
| Light/Dark 테마(상단 슬라이드 토글 · 저장·새로고침 유지) | 동작 (WO-02) |
| 모바일 셸(320–430 px, 페이지 스크롤 0 · 하단 내비 · 한 줄 재생 바) | 동작 (WO-03…WO-06, Chromium 모바일 에뮬레이션) |
| 샘플 음원 3종 · 샘플 배경 6종 · `Try Sample Project` 원클릭 시작 | 동작 (WO-07…WO-09) |
| macOS / Windows 네이티브 | **미검증 (UNVERIFIED)** — `KNOWN_LIMITATIONS.md` |
| iOS Safari 실기 | **미검증 (UNVERIFIED)** — Chromium 모바일 뷰포트 검증만 완료 |
| CI | **미설치**(GitHub App `workflows` 권한 없음) — `docs/ci.yml.example` |

**기존 로컬 배포 지원 기준** Linux x86_64 컴패니언 + 데스크톱 Chromium 계열 브라우저(Chrome · Edge · Chromium), 그리고 컴패니언 없이 화면만 보는 정적 웹 프리뷰. 그 밖의 조합은 동작할 수 있지만 검증된 지원 대상으로 표기하지 않습니다.

## 빠르게 시작

처음이라면 음원이 없어도 됩니다 — 빈 화면의 **`Try Sample Project`** 한 번으로 샘플 음원 + Aurora Sky 배경 + Visualizer V2 구성이 바로 열립니다.

```bash
# 1) 요구 사항: Node.js 20.10+, FFmpeg 7.x (docs/FFMPEG.md)
node -v && ffmpeg -version

# 2) 의존성 · 빌드
npm ci
npm run build            # Studio (dist/)
npm run companion:build  # 컴패니언 번들 (companion/dist/)

# 3) 실행 — 두 개의 터미널
npm run companion        # http://127.0.0.1:8765
npm run dev              # http://127.0.0.1:5177
```

브라우저에서 스튜디오를 열고(데스크톱·태블릿·휴대폰 화면 모두 같은 앱), 상단의 **해/달 토글**로 라이트·다크 테마를 바꿀 수 있습니다. 선택은 `localStorage`(`ljoma.theme`)에 남아 새로고침해도 유지됩니다.

배포용으로는 `release/launchers/`의 실행 파일을 쓰면 스튜디오 서버·컴패니언·브라우저가 한 번에 뜹니다. 자세한 절차는 **[QUICKSTART.md](./QUICKSTART.md)**.

### 웹에서 먼저 보기 (배포 후보)

<https://hyangdan2.github.io/PKPilot0021/> — 정적 빌드를 GitHub Pages로 올린 **프리뷰**입니다. 화면·재생·샘플 라이브러리·샘플 프로젝트는 그대로 동작하지만, MP4 내보내기와 YouTube 패키지는 로컬 컴패니언(`127.0.0.1`)과 FFmpeg가 필요합니다.

## 문서

| 문서 | 내용 |
| --- | --- |
| [QUICKSTART.md](./QUICKSTART.md) | 설치·실행·첫 영상까지 5분 절차 (샘플 프로젝트 포함) |
| [USER_GUIDE.md](./USER_GUIDE.md) | 화면 사용법, 테마, 휴대폰 셸, 플레이리스트·템플릿·가사·내보내기 |
| [RELEASE_NOTES.md](./RELEASE_NOTES.md) | v1.0.0 변경점과 이전 후보의 수정된 결함 |
| [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md) | 아직 안 되는 것과 그 이유 |
| [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) | 사용한 오픈소스·폰트·음원 라이선스 |
| [docs/SAMPLE_ASSETS.md](./docs/SAMPLE_ASSETS.md) | 샘플 음원 3종·배경 6종의 제작 방식과 라이선스 |
| [docs/QA-V1.0.0-FINAL.md](./docs/QA-V1.0.0-FINAL.md) | v1.0.0 릴리스 게이트 — 재사용한 증거, 재검증 결과, 남은 UNVERIFIED/BLOCKED |
| [docs/QA-UIUX-FINAL.md](./docs/QA-UIUX-FINAL.md) | UI/UX 최종 교정 227항목 (뷰포트 8종 × 두 테마) |
| [docs/QA-FINAL-CLOSURE.md](./docs/QA-FINAL-CLOSURE.md) | 배경 합성 12항목 감사, 대표 시나리오 4종, V2 매트릭스·릴리스 게이트 |
| [docs/FFMPEG.md](./docs/FFMPEG.md) | FFmpeg 설치·탐지·인코더 확인 |
| [docs/COVER-LAYOUT-POLISH.md](./docs/COVER-LAYOUT-POLISH.md) | Cover Layout 모듈 — 6 배경 모드·6 아트 프레임·타이포그래피·4 레이아웃 + 가사 통합(레이아웃별 배치·표현 4종·타이포 연동), Preview/Export 정합성 |
| [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) | 코드 구조와 계약 |
| [docs/UPSTREAM.md](./docs/UPSTREAM.md) | SONA 업스트림 고정 규칙 |

## 개발 명령

```bash
npm test                       # 단위 테스트 (vitest)
npm run upstream:verify        # SONA 벤더 파일 SHA-256 검증
npm run qa:phase-d:uat         # 실사용 10단계 UAT (실제 음원 필요)
npm run qa:phase-d:templates   # 8개 템플릿 1080p 검수
npm run qa:phase-d:security    # 컴패니언 보안 36항목
npm run qa:phase-d:package     # 배포 트리·manifest·SHA256SUMS·zip
node tools/qa-final-closure.mjs --mode all   # 배경 합성 감사 + 시나리오 + V2 매트릭스
node tools/qa-uiux-final.mjs                 # 데스크톱·휴대폰 셸 227항목 (Playwright)
```

## 라이선스

이 저장소의 코드는 HD2Lab 내부 프로젝트입니다. 함께 배포되는 오픈소스와 미디어의 라이선스는 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)에 정리했습니다. 샘플 음원·배경은 이 프로젝트가 직접 만든 자체 자산이며([docs/SAMPLE_ASSETS.md](./docs/SAMPLE_ASSETS.md)), 특히 **FFmpeg는 별도 설치**이고 배포본에 포함되지 않습니다.
