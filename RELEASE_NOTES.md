# RELEASE NOTES — LJÓMA

## v1.0.0-rc1 — Release Candidate 1 (2026-11-29)

첫 릴리스 후보입니다. Phase A(기반) → Phase B(크리에이티브 스튜디오) → Phase C(프로덕션 엔진) → Phase D(품질·보안·패키징)을 거쳐, **실제 음원으로 영상을 만들어 유튜브 패키지까지 나오는 상태**를 확인했습니다.

### 포함된 것

- **Studio**: 장면 편집(레이어·키프레임), 타임라인(트림·페이드·크로스페이드), SONA 메타데이터/LRC, 재생, 프로젝트 저장·복원, 자동 저장.
- **템플릿 8종**: NÓTT · REGN · DRAUMR · AURORA · NEON · KYRR · MÓÐA · STJARNA.
- **비주얼라이저 9종**: 실제 음원 FFT 기반, 프리뷰와 렌더 동일 경로.
- **로컬 컴패니언**: 루프백 HTTP/WebSocket, 잡 큐(1–4), 오프라인 오디오 믹스, FFmpeg 인코딩, FFprobe 검증, YouTube 패키지.
- **패키징**: Studio 정적 빌드 + 컴패니언 번들 + 실행 스크립트(macOS `.command`/`.sh`, Windows `.bat`/`.ps1`) + `SHA256SUMS` + `manifest.json`.
- **문서 6종**: README · QUICKSTART · USER_GUIDE · RELEASE_NOTES · THIRD_PARTY_NOTICES · KNOWN_LIMITATIONS (+ docs/FFMPEG.md).

### Phase D에서 고친 실제 결함

| # | 증상 | 원인 / 수정 |
| --- | --- | --- |
| 1 | 비주얼라이저 오른쪽 절반이 거의 죽은 선 | 주파수 기울기 보정 없음 → 200 Hz 이상 완만한 리프트(+1 dB/oct 수준) |
| 2 | 내보낸 영상에 `NO ARTWORK`·한국어 안내문이 인쇄됨 | 편집 힌트를 렌더에도 그림 → `showPlaceholders` 경로 신설, 렌더는 끔 |
| 3 | 템플릿을 바꿔도 타이틀이 이전 위치에 남음 | `y` 키프레임이 절대 위치 → 레이아웃 이동량만큼 재기준 |
| 4 | 앨범 표지가 프리뷰에 안 보임(렌더에는 보임) | 표지 이미지 로딩 트리거 없음 → 프리뷰에서 로드·리페인트 |
| 5 | 바이닐(디스크)·오브(링) 레이아웃이 타이틀과 겹침 | 디스크 0.42→0.32, 링 0.56→0.42, 중심 0.43→0.40 |
| 6 | 태그 없는 곡의 제목이 `lee-rosevere-...` 파일명 그대로 | `readableTitle`로 확장자·구분자 제거 |
| 7 | 조용한 구간의 파형이 평평한 직선 | 표시 게인(최대 6×, 무음은 무음) |
| 8 | 1080p 배경 영상이 있는 프로젝트의 내보내기에서 `ImageData is not defined` | skia-canvas에 전역 `ImageData` 없음 → 서피스 `createImageData` 사용 |
| 9 | 비디오 프레임 리더가 프레임을 무한정 버퍼링 | 백프레셔 추가(3프레임 상한) |
| 10 | **보안**: 프로젝트 `fileName`에 `../../x`를 넣으면 미디어 폴더 밖 파일을 읽음 | 파일명을 basename으로 축소(`safeMediaName`) |
| 11 | **보안**: HTTP로 임의 절대경로 믹스(`mixPath`)·`mediaFiles`를 넘겨 임의 파일 읽기 | 컴패니언 스크래치/출력 루트 안으로 제한 |
| 12 | **보안**: `LJOMA_MAX_JOBS`에 숫자가 아닌 값이 오면 동시 실행 제한 무력화 | 1–4로 정수화(`clampMaxJobs`) |
| 13 | 1080p·30fps 스틸·썸네일의 비주얼라이저가 평평 | 스틸은 스무딩 이력이 없음 → 1.5초 워밍업 후 렌더 |

### 검증 요약 (Linux x64 · 2 vCPU · GPU 없음)

- 단위 테스트 **146개 통과**, `tsc --noEmit` 2종 통과, `vite build` 통과, `upstream:verify` 9파일 SHA-256 일치.
- 실사용 UAT **43/43** (실제 CC0/퍼블릭도메인 음원 5곡 · 실제 그림 · LRC · 저장/재열기/재연결 · 1080p MP4 · YouTube 패키지 6종).
- 템플릿 검수 **56/56** (8종 × 1080p 스틸 + 프리뷰 대조, PSNR 29.7–44.1 dB, 변경 픽셀 0.45–2.7%).
- 컴패니언 보안 **36/36** (루프백·Origin·토큰·경로 탈출·명령 주입·출력 경로·임의 읽기·동시 잡·임시파일·악성 웹페이지).
- 샘플 3본: NÓTT 46.0s / NEON 44.0s / DRAUMR 48.0s, 모두 1920×1080·30fps·H.264 yuv420p·AAC 48 kHz, A/V 길이차 0.000s.

### 이번 릴리스에서 하지 않은 것

- `main` 병합, 공식 GitHub Release, 운영 배포 — PO 승인 대상입니다.
- macOS/Windows 실기 검증, CI 등록, 단일 프로세스 60분 연속 렌더 — [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md).

### 업그레이드

기존 Phase C 프로젝트 JSON은 그대로 열립니다(schema v2). 렌더 결과물의 파일명 규칙은 동일합니다.
