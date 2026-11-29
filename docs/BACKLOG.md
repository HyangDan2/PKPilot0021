# LJÓMA Backlog — Phase B 종료 시점

> 실행 정책(Lean Engineering): P0/P1은 Phase B에서 완료했고, 아래는 **의도적으로 미룬** 항목이다.
> 각 항목은 "왜 지금 하지 않았는지"와 "무엇이 준비되면 착수 가능한지"를 함께 적는다.

## P2 — Phase C 전후로 처리할 것

| # | 항목 | 현재 상태 | 착수 조건 |
| --- | --- | --- | --- |
| B-P2-01 | 레이어 리스트 **드래그** Z-Order | 위/아래 버튼과 `[` `]` 단축키만 지원. 패널 내 드래그 정렬은 없음 | HTML5 DnD 대신 포인터 기반 정렬(타임라인 재정렬 코드 재사용) |
| B-P2-02 | 대용량 배경 영상 저장 | `videoUrl`을 데이터 URL로 프로젝트 JSON·localStorage에 저장. 수십 MB 영상은 쿼터 초과 위험 | IndexedDB 자산 저장 + `assetId` 참조 스키마(v3), 렌더 CLI의 `--media` 연계 |
| B-P2-03 | 비디오 레이어 세부 편집 | 오디오 마스터 클럭 동기 + `syncOffset`만. 트림/구간/속도/키프레임 없음 | Phase C 프레임 추출 계약 확정 후 `videoStart/videoEnd/rate` 필드 추가 |
| B-P2-04 | 사용자 템플릿 aspect 적응 | 저장 당시 aspect의 레이어 기하를 그대로 복원 | `layoutFor`와 동일한 재배치 함수를 커스텀 템플릿에도 적용 |
| B-P2-05 | Inspector 숫자 입력 Undo 배칭 | 타이핑 한 글자마다 1 undo step | 입력 commit을 blur/Enter 기준으로 묶는 공용 훅 |
| B-P2-06 | 9:16 / 1:1 전용 타이포 스케일 | 템플릿이 ×1.12~1.15 배율만 적용 | 기기별 미리보기 QA 후 세로 전용 프리셋 추가 |
| B-P2-07 | LRC 단어 단위(enhanced LRC) | 줄 단위 동기화만. `<mm:ss.xx>` 태그는 파서가 제거 | 렌더러에 단어 진행률 추가(현재 계약은 줄 단위) |
| B-P2-08 | 워커에서 그레인 | `document.createElement('canvas')` 패턴 사용, DOM 없는 워커에서는 그레인 생략 | `OffscreenCanvas` 타일 경로 추가 |
| B-P2-09 | 레이어별 효과 | 효과는 장면 전역 스택 | 레이어 `effectsOverride` 스키마(v3) |

## P3 — 여유가 생기면

| # | 항목 |
| --- | --- |
| B-P3-01 | 타임라인 스냅 세밀도(프레임 단위 1/24, 1/30) 옵션 |
| B-P3-02 | 오디오 클립 이동 시 크로스페이드 자동 재계산 UX 개선 |
| B-P3-03 | 비주얼라이저 프리셋 추가(사용자 커스텀 프리셋 저장) |
| B-P3-04 | Inspector 검색/필터(속성명) |
| B-P3-05 | Safari/iOS 오디오 정책 안내 문구 세분화 |
| B-P3-06 | 프로젝트 이름 변경 시 파일명 규칙 사용자 지정 |

## CI / OPS Backlog

| # | 항목 | 상태 |
| --- | --- | --- |
| OPS-01 | GitHub Actions 워크플로 등록 | **미등록.** GitHub App에 `workflows` 권한이 없어 `.github/workflows/`를 추가·수정할 수 없다. 템플릿은 [`docs/ci.yml.example`](./ci.yml.example)에 유지. 권한 승인 후 그대로 복사하면 `upstream:verify → tsc → vitest → vite build`가 돈다 |
| OPS-02 | CI에서의 헤드리스 QA | `tools/qa-phase-b.mjs`는 로컬 Chromium + `LD_LIBRARY_PATH=/workspace/.tools/chromedeps/...` 조합. 러너에는 Playwright 브라우저 설치 스텝과 오디오/비디오 fixture 생성(ffmpeg) 스텝이 필요 |
| OPS-03 | 업스트림 lock 자동 검증 | `npm run upstream:verify`는 CI 템플릿에 포함. 현재는 수동 실행 |
| OPS-04 | 번들 크기 예산 | 현재 JS 418 KB(gzip 128 KB), CSS 22 KB. Phase C의 ffmpeg.wasm 번들은 별도 청크로 분리 필요 |
| OPS-05 | Lighthouse/접근성 자동 측정 | 미착수. 스튜디오는 키보드 단축키와 aria-label을 갖췄으나 자동 감사는 없음 |
| OPS-06 | main 병합·운영 배포 | 워크오더 16항에 따라 PO 승인 대상. Phase B 브랜치는 원격 Push까지만 수행 |
