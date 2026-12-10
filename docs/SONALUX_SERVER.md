# SONALUX R1.0 서버 Beta

통합 기준은 `df892d7145cde7567c6719734db275d3405c83ff`다. GitHub Pages의 마지막 성공 배포는 `3acfe920098ab1d54b9ecab6142a25baae7ebbff`이며, 그 안의 `beta/build-info.json`은 소스 `209be52798c3c519291dbe6bf8b291381abfe4b5`를 기록한다. 해당 Beta 소스는 통합 기준의 조상이고 두 소스 트리는 같다. 기본 개발 브랜치의 OG 카드 커밋 `26bf73139c6928a2571ace777f51e49b024b7a88`은 별도 계열이며 새 SONALUX 브랜딩으로 대체했다.

```mermaid
flowchart LR
  SONAUI["SONA Beta 플레이어"] -->|곡 또는 앨범 ID| Browser["SONALUX Studio"]
  Browser --> Nginx["Nginx · HD2Lab SSO"]
  Nginx -->|Unix 소켓| API["SONALUX API"]
  API -->|읽기 전용 HTTPS| SONA["SONA 카탈로그 · 자산"]
  API --> DB["SQLite WAL · 프로젝트 리비전 · 대기열"]
  API --> Assets["저장소 · SHA-256 원본 스냅샷"]
  DB --> Worker["systemd 렌더 워커 · 동시 1건"]
  Assets --> Worker
  Worker --> Renderer["기존 장면 렌더러 · Skia · FFmpeg"]
  Renderer --> Exports["검증된 MP4"]
  Exports --> API
```

## SONA 연동 계약

- 공개 목록은 `GET /sona/api/v1/catalog`의 `workspaces[].tracks[]`를 사용한다. 트랙 ID는 기존 24자리 ID를 유지하고 제공된 `audio`, `cover`, `lyrics`를 사용한다. 운영 커버는 `/tracks/{id}/cover`와 `/covers/{id}`를 반환할 수 있다. 가사와 커버 URL은 비어 있을 수 있다.
- 비공개 모드는 사용자의 SONA Admiral 권한으로 기존 `GET /admin/sona/api/config`와 `GET /admin/sona/api/files/download`를 호출한다. 카탈로그에 유효한 길이와 함께 등록된 미게시 곡을 지원한다. 서버가 기존 SSO 세션 쿠키를 동일 HTTPS 출처의 두 읽기 전용 경로로만 전달한다. 비공개 프로젝트·작업·자산·결과 접근 시 권한을 다시 확인한다.
- SONA 플레이어의 링크는 `/sonalux/?track=<id>` 또는 `/sonalux/?album=<workspace-id>`를 열고, Studio가 사용자의 선택을 확인한 뒤 프로젝트 생성 요청을 보낸다. Studio 라이브러리에서 공개 또는 비공개 카탈로그를 열어 직접 고를 수도 있다.
- 프로젝트 리비전에 원본 트랙 ID, 제목, 아티스트, 앨범, 길이, LRC, 자산 해시를 저장한다. 소스 리비전은 카탈로그 행, 음원/커버 해시, LRC의 SHA-256을 합성해 계산한다. 파일은 같은 해시의 바이트를 공유한다. 신규 생성 시 원본이 삭제·비공개 전환되었으면 오류를 표시하고, 기존 프로젝트는 확보한 스냅샷으로 계속 열고 렌더링할 수 있다.
- Studio API는 `/sonalux/api/`와 `/admin/sonalux/api/` 아래에 있다. 쓰기 요청은 HD2Lab CSRF 토큰과 동일 출처를 검증하고, 프로젝트와 작업 접근은 로그인 계정의 소유권을 검증한다. 서버 렌더 요청은 현재 프로젝트 리비전을 명시한다. 작업이 시작된 뒤 문서를 편집해도 결과에는 고정된 리비전이 사용된다.

## 서버 Beta 지원 범위

- 출력은 H.264/AAC, 1920×1080, 30fps다. 소프트웨어 `libx264`를 사용한다. 렌더는 한 건, 대기는 최대 12건이다. 12곡 또는 30분 한도이며 곡당 최대 15분, 음원은 최대 256MiB다.
- 서버 렌더 입력은 SONA에 연결된 트랙이다. 서버 배경은 번들 영상, 번들 이미지 또는 프로젝트에 포함된 허용 래스터 이미지를 사용한다. 기기에서 여는 로컬 프로젝트 및 컴패니언 렌더는 독립 실행판에서 계속 이용할 수 있다. `.ljoma.json` 파일은 기존 마이그레이션으로 읽고, 로컬 저장 키도 유지한다. 컴패니언은 `SONALUX_*` 설정을 우선 읽고 대응하는 `LJOMA_*` 환경변수를 대체 이름으로 받는다.
- 완료 파일은 FFprobe 규격 검증과 SHA-256 계산 후 다운로드할 수 있다. 프로세스가 중단되면 작업은 실패나 취소로 종결되며 새 작업으로 재시도할 수 있다. 삭제는 소프트 삭제로 처리한다. 스냅샷이나 결과의 자동 보존 기간은 아직 설정하지 않았다.
