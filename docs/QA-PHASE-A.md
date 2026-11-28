# Phase A 검증 기록

- 실행일: 2026-11-29 (KST)
- 빌드: `npx tsc --noEmit` → `npx vitest run` → `npx vite build`
- 브라우저 QA: Chromium (Playwright, 1440×900, headless), 실제 WAV 3곡 + LRC + 추가 드롭 1곡
- 결과: **Vitest 66/66**, **UI QA 23/23**, 콘솔 에러 0

## 정적 검증

| 항목 | 결과 |
| --- | --- |
| `tsc --noEmit` | 통과 (strict, unused 검사 포함) |
| `vitest run` | 7 파일 / 66 테스트 통과 |
| `vite build` | 성공 (JS 약 351 KB, CSS 19 KB) |
| `node tools/sync-sona.mjs --verify --checkout ../sona-inspect` | 9개 파일 SHA-256 일치, 체크아웃 HEAD `fe9d58a` 확인 |
| `node tools/sync-sona.mjs --verify` | vendored 복사본이 lock과 일치 |

테스트 커버리지(단위): 장면 기본값·프리셋·히트테스트·회전 리사이즈, 타임라인 배치·크로스페이드 상한·챕터, 게인 엔벨로프(선형 페이드·이퀄파워 크로스페이드·정규화), 피크/정규화, FFT(사인 피크·결정론·Hann), 72밴드 프레임(저역/고역 분리·무음), 비주얼라이저 5종 draw 호출, 장면 렌더(토큰·가사·숨김), LRC, SONA 어댑터(TrackMeta·스냅샷 매칭·ID), 프로젝트 스키마·자동 저장·Undo/Redo.

## UI QA 시나리오 (23개, 모두 통과)

| # | 확인 항목 | 증거 |
| --- | --- | --- |
| 1 | 1440×900에서 좌/중/우/하 5패널 레이아웃 | `01-empty-studio.png` |
| 2 | 상단 Menu가 프로젝트 동작과 단축키를 노출 | `02-menu.png` |
| 3 | 로컬 WAV 3곡 import 후 타임라인 배치 | `03-three-tracks-imported.png` |
| 4 | 크로스페이드가 총 길이를 줄임 (24+24+24−1.5−1.5 = 69초) | QA report |
| 5 | LRC가 첫 곡에 연결됨 | QA report |
| 6 | 프로젝트가 localStorage에 자동 저장됨 | QA report |
| 7 | SONA 스냅샷 import가 일치 2곡을 보고 | `04-snapshot-imported.png` |
| 8 | 타임라인 클릭 시크 (8초) | `05-preview-at-8s.png` |
| 9 | 다음 곡 → 22.5초(2번째 곡 시작) | QA report |
| 10 | 이전 곡 → 0초 | QA report |
| 11 | 프리뷰 캔버스가 실제 프레임을 그림 (픽셀 분산 검사) | QA report |
| 12 | 캔버스 클릭으로 비주얼라이저 선택 | QA report |
| 13 | 레이어 드래그 → Inspector X 50 → 67.2 | `07-artwork-dragged.png` |
| 14 | Undo → X 67.2 → 50 | QA report |
| 15 | 재생이 트랜스포트를 전진시킴 | `08-playing.png` |
| 16 | 9:16 전환 시 컴포지션 1080×1920 | `09-vertical-9x16.png` |
| 17 | 9:16에서 커버가 정사각형 유지 (비율 1.0) | QA report |
| 18 | Playlist 탭의 클립 트림/페이드 편집기 | `12-playlist-clip-editor.png` |
| 19 | 패널 리사이저 (288 → 348px) | QA report |
| 20 | 창에 파일 드롭 → 4번째 곡 import | `13-drag-drop-import.png` |
| 21 | 새로고침 후 프로젝트 복원 + 오디오 재연결 필요 표시 | `14-restored-project.png` |
| 22 | 파일명 재연결 → 디코딩·파형 복원 | `15-relinked.png` |
| 23 | 세션 전체 콘솔 에러 0 | `qa-report.json` |

## 재현

```bash
npm install
npm run build
python3 tools/make-test-audio.py ../downloads/ljoma-phase-a-qa/fixtures
node tools/qa-phase-a.mjs --out ../downloads/ljoma-phase-a-qa --fixtures ../downloads/ljoma-phase-a-qa/fixtures
```

Chromium 경로는 `CHROMIUM_PATH`로 지정한다(기본값은 이 워크스페이스의 Playwright Chromium). 스크립트는 `dist/`를 `/PKPilot0021/` 아래에서 직접 서빙하므로 별도 서버가 필요 없다.
