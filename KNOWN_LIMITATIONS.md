# KNOWN LIMITATIONS — LJÓMA v1.0.0

정직하게 남기는 목록입니다. 각 항목에는 **무엇이 확인되지 않았는지**와 **어떻게 확인할 수 있는지**를 적었습니다.

## 1. 플랫폼

| 플랫폼 | 상태 | 근거 / 확인 방법 |
| --- | --- | --- |
| **Linux x64** | 검증됨 | 이 QA 호스트(2 vCPU, GPU 없음)에서 인코딩·검증·샘플 렌더까지 수행 |
| **macOS (Apple Silicon / Intel)** | **미검증 (UNVERIFIED)** | VideoToolbox 인코더와 `.command` 실행 파일은 코드·스크립트만 준비됨. 실기에서 `node companion/dist/companion.mjs capabilities`로 인코더 실검증 결과를 확인해야 함 |
| **Windows 10/11** | **미검증 (UNVERIFIED)** | NVENC/QSV/AMF 후보와 `.bat`/`.ps1`만 준비됨. 같은 명령으로 확인 필요 |
| **iOS Safari (실기)** | **미검증 (UNVERIFIED)** | 휴대폰 셸은 Chromium 에뮬레이션(320–430 px, 세로·가로)으로만 측정됨. 주소창 접힘·가상 키보드·실기 핀치 줌·`100dvh` 동작은 iPhone 실기에서 확인해야 함(`docs/QA-UIUX-FINAL.md` 의 「Not verified here」) |
| **Android Chrome (실기)** | **미검증 (UNVERIFIED)** | 같은 Chromium 엔진이므로 에뮬레이션 결과가 가장 가깝지만, 실기 확인은 아님 |

auto-detection(FFmpeg 탐지, 인코더 목록)은 플랫폼별로 다르게 동작하지만, **실제 인코딩 성공**은 Linux libx264만 확인했습니다. macOS/Windows를 "공식 지원"으로 표기하지 않습니다.

## 2. 렌더링

- **배경 영상은 RC2에서 지원합니다** (MP4·WebM/VP9·AV1). 확인된 것과 남은 경계:
  - 트림(시작/끝), 재생 속도 0.1~8×, 루프(짧은 클립이 타임라인보다 짧을 때), fit `cover`/`contain`/`crop`/`stretch`, 비주얼라이저·이펙트와의 합성 — 모두 검증됨(`docs/QA-RC2.md`).
  - 영상 파일의 **원래 소리는 쓰지 않습니다**(믹스가 유일한 오디오). 의도된 동작입니다.
  - 4K(3840×2160) 이상 소스는 컴포지션 크기로 **축소 디코드**합니다(메모리·속도). 4K 출력에서 4K 소스를 1:1로 쓰지는 않습니다.
  - 루프 클립이 짧으면 바퀴마다 디코더를 다시 시작합니다(프레임마다가 아님). 8초 클립·24초 렌더에서 4회.
  - `blob:`/`http(s):` URL은 컴패니언이 읽지 않습니다. 배경 영상은 프로젝트에 저장되거나(데이터 URL) 미디어 폴더에 있어야 합니다.
- **단일 프로세스 60분 연속 렌더는 측정하지 않았습니다.** QA 컨테이너가 프로세스를 5분까지만 유지하므로, Phase C에서 30분/60분을 5분 구간으로 나눠 측정했습니다(30분 41.0fps / 60분 39.1fps / 피크 321MB / A/V 0ms). 제약 없는 기기에서 아래처럼 한 번에 확인하세요:

```bash
# RC2: 프로젝트 생성 + 한 프로세스 렌더 + 프로세스 트리 측정을 한 번에
node tools/rc2/render-60min.mjs --minutes 60 --width 1920 --height 1080 --out ./rc2-60min
# 임의의 렌더를 감싸 메모리/CPU/GPU만 재기
node tools/rc2/measure.mjs --out measure.json -- node companion/dist/companion.mjs render ...
```

- **하드웨어 인코더**는 이 빌드(FFmpeg 7.0.2 static, libx264만 포함)에서 libx264만 실검증했습니다. macOS/Windows 실기에서 `node tools/rc2/verify-encoders.mjs`로 각각 확인이 필요합니다.
- **예상 출력 크기**는 경험식입니다(어두운 장면은 실제가 추정의 1/8 수준일 수 있음).
- **취소 지연**: SIGTERM 후 최대 2초(배경 영상 디코더는 1초) 뒤 SIGKILL. 큰 파일을 먹싱하는 중이면 종료가 그만큼 늦어질 수 있습니다.
- **썸네일**: 현재 장면을 1280×720으로 렌더합니다(썸네일 전용 레이아웃 아님).

## 3. 기능

- **앨범 표지**는 음원 파일에 박힌 태그만 씁니다. 표지가 없는 곡은 아트워크 영역이 비어 있습니다(내보낸 영상에 안내 문구는 인쇄되지 않음). 표지를 넣으려면 파일에 태그를 추가하세요.
- **배경 이미지 + 밝은 사진**은 템플릿의 `어둡기`로만 조절됩니다. 밝은 사진 위 흰 글씨는 Inspector에서 배경 어둡기를 올려야 읽힙니다.
- **배경 그림의 위치·확대**는 배경 레이어 박스 안에서만 움직입니다(레이어 자체 이동·회전은 Transform). `zoom`은 0.5–4배(파일에는 0.1–8까지 허용·클램프), 위치는 박스 크기 대비 −100…100%입니다. 그림이 박스보다 작아지면(Dim한 가장자리) 뒤의 단색 배경이 보입니다.
- **밝기**는 canvas `filter`로 적용됩니다. Chromium·Skia 모두 지원하지만, 매우 큰 Blur(40px)와 밝기를 함께 걸면 프레임당 비용이 늘어납니다.
- **가사**: LRC만 지원(TTML/SRT 없음). 가사가 없는 곡은 프리뷰에서 안내 문구를 보여 주고 렌더에는 안 나옵니다.
- **동시 렌더 1잡**이 기본입니다(`LJOMA_MAX_JOBS` 1–4).
- **잡 로그**는 메모리에 최대 400줄, 재시작하면 사라집니다.
- **부분 렌더 재개**는 없습니다(구간 렌더는 CLI로 가능).

## 4. 보안 모델의 경계

- 컴패니언은 **루프백 전용**이며 토큰·Origin 검증을 합니다(D-04에서 36항목 확인). 그러나 토큰은 `~/.ljoma/companion.json`에 평문(0600)으로 저장됩니다.
- 허용 Origin 중 하나(`https://hyangdan2.github.io`)는 페어링으로 토큰을 받을 수 있습니다. 이 도메인에 악성 코드가 들어가면 로컬 렌더를 요청할 수 있으므로, 배포 시 `LJOMA_ORIGINS`로 실제 사용하는 Origin만 두는 것을 권합니다(쉼표 또는 공백으로 구분: `LJOMA_ORIGINS="http://127.0.0.1:5173,https://example.com"`).
- 브라우저가 음원을 네이티브로 디코딩하지 못하면 **ffmpeg.wasm 폴백**이 동작하며, 이때 ffmpeg core(약 30 MB)를 CDN(unpkg)에서 내려받습니다. 음원 자체가 전송되지는 않습니다. 완전 오프라인을 원하면 `src/upstream/sona/FfmpegDecoder.ts`의 CDN 옵션을 로컬 경로로 바꾸세요.
- 출력 루트 기본값에 `process.cwd()`가 포함됩니다. 런처를 홈 폴더에서 실행하면 홈 전체가 출력 가능 영역이 됩니다. 좁히려면 `LJOMA_OUTPUT_ROOTS`를 지정하세요.

## 5. CI / 배포

- **CI 미설치**: GitHub App에 `workflows` 권한이 없어 `.github/workflows/`를 쓸 수 없습니다. `docs/ci.yml.example`은 템플릿일 뿐 실행된 CI가 아닙니다. 절차는 `docs/CODEX_HANDOFF.md` 7절.
- **코드 서명·공증 없음**(macOS Gatekeeper 경고, Windows SmartScreen 경고 가능).
- 자동 업데이트 없음.

## 6. 알려진 UX 한계

- 3D/WebGL 장면은 없습니다(Canvas 2D 전용).
- 챕터가 10초 미만이면 YouTube가 무시합니다. `chapters.txt`는 타임라인 그대로 쓰고 경고하지 않습니다.
- 대용량 배경 영상 자산은 프로젝트 JSON에 data URL로 들어가 파일이 커집니다(상한 512 MB). 미디어 폴더의 파일 이름을 쓰면 프로젝트가 가벼워집니다.
