# SONALUX R2.0 프런트엔드

`a559140`을 기준으로 작업 화면과 Studio 배치를 교체했다. Pi Backend는 R1.0 계약을 사용한다.

```mermaid
flowchart TD
  Design["HD2Lab 브랜드와 hd2-theme"] --> Header["공통 타이틀바"]
  Header --> Work["Projects · SONA Library · Queue · Exports"]
  Header --> Studio["Studio 작업 화면"]
  Studio --> D["Desktop · 멀티 패널"]
  Studio --> T["Tablet · Drawer"]
  Studio --> M["Mobile · Preview와 단일 Context Panel"]
  D --> Features["공통 Media · Cover · Visual · Lyrics · Layer 편집"]
  T --> Features
  M --> Features
  Features --> Controller["기존 Studio Controller"]
  Work --> Session["서버 프로젝트 세션과 R1 클라이언트"]
  Studio --> Session
  Session --> Pi["SONALUX Backend R1.0"]
```

- 작업 화면을 전환해도 Studio Controller와 편집기는 탭 안에서 유지된다. Mobile은 Media, Cover, Visual, Lyrics, More를 단일 패널에 배치하고 Preview 집중 모드에서 패널을 접는다.
- 서버 Save에는 현재 리비전을 보내고 응답을 받은 시점에 저장 상태를 갱신한다. 충돌이나 통신 중단에는 편집 문서를 유지한다. 다른 프로젝트를 열 때 미저장 내용을 확인하고, 새 음원 스냅샷을 확보한 뒤 편집기를 교체한다.
- Export는 지원되는 트랙과 배경을 확인하고 프로젝트를 저장한 뒤 해당 리비전을 대기열에 등록한다. Exports의 재생기와 다운로드는 기존 MP4 응답을 공유한다. 로컬 빌드에서는 JSON 저장과 Companion 내보내기를 사용할 수 있다.
- 프로젝트 목록의 커버는 기존 프로젝트 상세에서 조회한다. Save와 Preview는 화면 색상과 렌더 데이터가 독립적으로 동작한다. 같은 오리진의 HD2Lab 탭은 `hd2-theme`를 공유하고 기존 테마 값이 있을 때 한 번 이전한다.
- Pi 배포에서는 `/sonalux/`와 `/admin/sonalux/`의 Vite 빌드만 교체한다. Backend와 SONA 미리보기 소스는 기존 릴리스에서 가져온다. 배포와 복원 절차는 Server-HQ의 `services/sonalux/README.md`에 있다.
