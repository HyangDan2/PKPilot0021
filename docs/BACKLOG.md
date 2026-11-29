# LJÓMA Backlog — Phase C 종료 시점

> 실행 정책(Lean Engineering): P0/P1은 Phase C에서 완료했다. 아래는 **의도적으로 미룬** 항목이며, 각 항목에 "왜 지금 하지 않았는지"와 "무엇이 준비되면 착수 가능한지"를 적는다.
> Phase C에서 해소된 Phase B 항목: `B-P2-08`(워커/headless 그레인), `B-P2-03`의 프레임 추출 계약(구현은 syncOffset 수준 유지).

## P1 — Phase C에서 남긴 것

| # | 항목 | 현재 상태 | 착수 조건 |
| --- | --- | --- | --- |
| C-P1-01 | 하드웨어 인코더 실기 검증 | 코드는 VideoToolbox/NVENC/QSV/AMF를 **실제 테스트 인코딩으로** 검증하고 검증된 것만 쓴다. 그러나 이 QA 환경(2 vCPU·GPU 없음·Linux)에서는 libx264만 검증됐다 | macOS/Windows 실기에서 `ljoma-companion capabilities`를 돌려 결과를 QA 문서에 추가. 코드 변경은 없다 |
| C-P1-02 | 예상 출력 크기 정확도 | 해상도·fps·품질 기반 경험식(비트/픽셀). 실제 파일은 장면 복잡도에 따라 크게 달라진다(어두운 장면 실측 3.2 MB vs 추정 28 MB) | 30초 시험 인코딩으로 계수를 보정하는 2단계 추정, 또는 첫 렌더 결과를 캐시해 보정 |
| C-P1-03 | 단일 프로세스 장시간 실행 | 30/60분 렌더는 5분 구간으로 나눠 측정했다(QA 세션 제약: 프로세스 5분, 파일 512 MB). 파이프라인 자체는 프레임을 쌓지 않아 장시간에 안전하다 | 제약 없는 기기에서 60분 연속 1회 실행으로 재측정 |
| C-P1-04 | 취소 지연 | SIGTERM 후 최대 3초 뒤 SIGKILL. FFmpeg가 파이프 쓰기 도중이면 즉시 죽지 않을 수 있다 | `-nostdin` + 프로세스 그룹 종료로 즉시화 |

## P2 — 다음 단계

| # | 항목 | 현재 상태 | 착수 조건 |
| --- | --- | --- | --- |
| C-P2-01 | 대용량 배경 영상 자산 | `videoUrl`을 데이터 URL로 프로젝트 JSON에 저장(B-P2-02 그대로). Phase C는 이를 임시 파일로 풀어 프레임을 읽는다 | IndexedDB 자산 + `assetId` 스키마(v3), `--media` 연계 |
| C-P2-02 | 썸네일 템플릿 | 현재 장면을 그대로 1280×720으로 렌더한다. 제목/텍스트 위치를 썸네일 전용으로 바꾸지 않는다 | 썸네일 전용 레이아웃 프리셋 |
| C-P2-03 | 챕터 10초 규칙 안내 | YouTube는 10초 미만 챕터를 무시한다. `chapters.txt`는 타임라인 그대로 쓰고 경고하지 않는다 | 짧은 구간 경고 + 자동 병합 옵션 |
| C-P2-04 | 렌더 큐 여러 개 | 컴패니언은 동시 1잡. `LJOMA_MAX_JOBS`로 늘릴 수 있지만 CPU 경합으로 느려진다 | 잡별 우선순위/코어 배분 정책 |
| C-P2-05 | 3D/WebGL 장면 | `renderFrame`은 Canvas 2D 전용. 그레인은 해결했지만 WebGL 효과는 headless 경로가 없다 | WebGL을 Skia 표면에 그리는 경로(현재 WO 범위 아님) |
| C-P2-06 | 렌더 로그 파일 | 잡 로그는 메모리에 최대 400줄. 재시작하면 사라진다 | `~/.ljoma/logs/<jobId>.log` 기록 |
| C-P2-07 | 부분 렌더 재개 | 구간 렌더(`--from/--to`)는 있지만, 중단된 잡을 이어서 렌더하지는 않는다 | 구간 경계·믹스 재사용을 잡 상태에 저장 |

## P3 — 여유가 생기면

| # | 항목 |
| --- | --- |
| C-P3-01 | 원본 오디오 없이 SONA 라이브러리에서 직접 읽기 |
| C-P3-02 | 렌더 전 “미리보기 1프레임” 확인 다이얼로그 |
| C-P3-03 | 여러 프로젝트 일괄 렌더(배치) |
| C-P3-04 | 출력 파일명 규칙(날짜·곡 수·해상도 토큰) |

## CI / OPS Backlog

| # | 항목 | 상태 |
| --- | --- | --- |
| OPS-01 | GitHub Actions 워크플로 등록 | **미등록.** GitHub App에 `workflows` 권한이 없어 `.github/workflows/`를 추가·수정할 수 없다. 템플릿은 [`docs/ci.yml.example`](./ci.yml.example)에 유지. 권한 승인 후 그대로 복사하면 `upstream:verify → tsc → vitest → vite build`가 돈다 (Phase C에서도 CI는 실행하지 않았다) |
| OPS-02 | CI에서의 헤드리스 QA | `tools/qa-phase-c.mjs`는 로컬 Chromium + 컴패니언 자식 프로세스 + FFmpeg이 필요하다. 러너에는 Playwright 브라우저, FFmpeg, 그리고 **5분 이상 사는 프로세스**가 필요하다 |
| OPS-03 | 업스트림 lock 자동 검증 | `npm run upstream:verify`는 CI 템플릿에 포함. 현재 수동 |
| OPS-04 | 번들 크기 예산 | Studio 439 KB(gzip 135 KB), CSS 28 KB. 컴패니언은 별도 번들(`companion/dist`, skia-canvas/ws는 external) |
| OPS-05 | Lighthouse/접근성 자동 측정 | 미착수 |
| OPS-06 | main 병합·운영 배포 | 워크오더 16항에 따라 PO 승인 대상. Phase C 브랜치는 원격 Push까지만 수행 |

## Phase D에서 남긴 것 (v1.0.0-rc1)

| # | 항목 | 현재 상태 | 착수 조건 |
| --- | --- | --- | --- |
| D-P1-01 | macOS/Windows 실기 검증 | 런처·인코더 후보 코드만 있음. Linux만 실검증 | 실기에서 `capabilities` 실행 후 `docs/QA-PHASE-D.md` §5 표 갱신 |
| D-P1-02 | 단일 프로세스 60분 렌더 | QA 컨테이너 5분 제한으로 **BLOCKED**. Phase C 구간 증거(41.0/39.1fps·321MB·0ms)로 대체 | 제약 없는 기기에서 1회 연속 실행 |
| ~~D-P1-03~~ | ~~배경 영상 MP4 내보내기~~ | **RC2에서 해결** — 지속 스트리밍 디코더(`companion/src/video.ts`), 트림·속도·루프·fit, 취소 정리, 보안 경로 제한. 검증 17/17 (`docs/QA-RC2.md`) | 남은 것: 4K 소스 1:1 디코드(현재 컴포지션 크기로 축소) |
| D-P1-04 | CI 등록 | GitHub App `workflows` 권한 없음 | 권한 승인 후 `docs/ci.yml.example` → `.github/workflows/ci.yml` |
| D-P1-05 | 하드웨어 인코더 실기 | libx264만 검증 | macOS VideoToolbox / Windows NVENC·QSV·AMF 실검증 |
| D-P2-01 | 표지 없는 곡의 대체 이미지 | 아트워크 영역이 비어 있음(문구는 안 인쇄) | 곡별 기본 커버/이니셜 카드 프리셋 |
| D-P2-02 | 썸네일 전용 레이아웃 | 현재 장면을 1280×720으로 렌더 | 썸네일 프리셋(C-P2-02와 동일) |
| D-P2-03 | 예상 크기 정확도 / 취소 지연 | Phase C 그대로 | C-P1-02, C-P1-04 |
| D-P2-04 | ffmpeg.wasm CDN 폴백 고지 | 네이티브 디코딩 실패 시 unpkg에서 core를 받음 | 오프라인 번들 옵션 또는 UI 고지 |
