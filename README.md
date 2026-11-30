# LJÓMA — Music Visualization Studio

> **버전 `1.0.0-rc2`** · Product ID `ljoma` · 조직 HD2Lab · 슬로건 *Let the music become light.*

음악 플레이리스트를 **유튜브에 바로 올릴 수 있는 비주얼라이저 영상**으로 만드는 로컬 스튜디오입니다. 음원·플레이리스트·메타데이터·LRC 가사는 상위 프로젝트 **SONA Music**(`HyangDan2/PKPilot0016`, `fe9d58a`) 규격을 그대로 이어받고, 렌더링은 사용자의 컴퓨터에서 도는 **로컬 컴패니언 + FFmpeg**가 맡습니다.

- 음원과 프로젝트 파일은 기기 밖으로 나가지 않습니다. 컴패니언은 `127.0.0.1`에만 열립니다.
- 미리보기와 최종 영상은 **같은 렌더 함수**를 씁니다(`sceneAt` / `analysisAtBuffer` / `renderFrame`). 미리보기에서 본 그림이 그대로 MP4가 됩니다.
- 내보내기는 영상 하나로 끝나지 않습니다. `thumbnail.jpg` · `chapters.txt` · `description.txt` · `playlist.mp4` · `project.json`을 함께 만듭니다.

## 지금 상태 (v1.0.0-rc2)

| 항목 | 상태 |
| --- | --- |
| Studio UI · 장면 편집 · 8개 템플릿 · 9개 비주얼라이저 | 동작 (Phase A–B) |
| 로컬 컴패니언 · 오프라인 오디오 믹스 · FFmpeg 인코딩 · YouTube 패키지 | 동작 (Phase C) |
| 품질·보안·패키징 검증 (Phase D) | Linux x64 호스트에서 통과 — `docs/QA-PHASE-D.md` |
| macOS / Windows | **미검증** — `KNOWN_LIMITATIONS.md` |
| CI | **미설치**(GitHub App `workflows` 권한 없음) — `docs/ci.yml.example` |

## 빠르게 시작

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

배포용으로는 `release/launchers/`의 실행 파일을 쓰면 스튜디오 서버·컴패니언·브라우저가 한 번에 뜹니다. 자세한 절차는 **[QUICKSTART.md](./QUICKSTART.md)**.

## 문서

| 문서 | 내용 |
| --- | --- |
| [QUICKSTART.md](./QUICKSTART.md) | 설치·실행·첫 영상까지 5분 절차 |
| [USER_GUIDE.md](./USER_GUIDE.md) | 화면 사용법, 플레이리스트·템플릿·가사·내보내기 |
| [RELEASE_NOTES.md](./RELEASE_NOTES.md) | v1.0.0-rc2 변경점과 수정된 결함 |
| [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md) | 아직 안 되는 것과 그 이유 |
| [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) | 사용한 오픈소스·폰트·음원 라이선스 |
| [docs/FFMPEG.md](./docs/FFMPEG.md) | FFmpeg 설치·탐지·인코더 확인 |
| [docs/QA-FINAL-CLOSURE.md](./docs/QA-FINAL-CLOSURE.md) | 배경 합성 12항목 감사, 대표 시나리오 4종, V2 매트릭스·릴리스 게이트 |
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
```

## 라이선스

이 저장소의 코드는 HD2Lab 내부 프로젝트입니다. 함께 배포되는 오픈소스와 미디어의 라이선스는 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)에 정리했습니다. 특히 **FFmpeg는 별도 설치**이며 배포본에 포함되지 않습니다.
