# FFmpeg 설치와 탐지

LJÓMA는 FFmpeg를 **포함하지 않습니다**. 사용자의 기기에 설치된 FFmpeg를 찾아 자식 프로세스로 실행합니다.

## 1. 설치

### macOS (Homebrew)

```bash
brew install ffmpeg
ffmpeg -version   # 7.x, libx264 포함 확인
```

### Windows

1. <https://www.gyan.dev/ffmpeg/builds/> 또는 <https://github.com/BtbN/FFmpeg-Builds/releases>에서 `ffmpeg-release-essentials.zip`을 받습니다.
2. 압축을 `C:\ffmpeg`에 풉니다(`C:\ffmpeg\bin\ffmpeg.exe`).
3. `C:\ffmpeg\bin`을 PATH에 추가하거나, LJÓMA 실행 전에 `set FFMPEG=C:\ffmpeg\bin\ffmpeg.exe`로 지정합니다.

### Linux

```bash
sudo apt install ffmpeg        # Debian/Ubuntu
sudo dnf install ffmpeg        # Fedora
```

배포판 패키지가 4.x라면 libx264는 대개 포함되어 있습니다. H.264 인코딩만 필요하다면 그것으로 충분합니다.

## 2. 탐지 순서

컴패니언은 다음 순서로 찾고, **실제로 `ffmpeg -version`이 성공하는 첫 후보**를 씁니다.

1. `FFMPEG` 환경변수 (그리고 `FFPROBE`)
2. `PATH`
3. 일반 설치 경로: `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`, `/opt/local/bin`, `C:\ffmpeg\bin`, `C:\Program Files\ffmpeg\bin`
4. 저장소 개발용 경로: `/workspace/.tools/ffmpeg`

찾지 못하면 실행/렌더가 명확한 오류로 실패합니다.

```bash
# 무엇을 찾았는지 확인
FFMPEG=/usr/bin/ffmpeg node companion/dist/companion.mjs capabilities
```

출력에서 확인할 것:

- `tools.ffmpeg` — 실제 경로
- `tools.version` — 버전 문자열
- `encoders[].compiled` — 이 빌드에 포함된 인코더
- `encoders[].verified` — **실제 테스트 인코딩 + FFprobe 되읽기까지 성공**한 인코더 (이것만 사용됨)
- `preferred` — `auto`가 고를 인코더

## 3. 인코더

| 인코더 | 플랫폼 | 필요 조건 |
| --- | --- | --- |
| `libx264` | 모두 | FFmpeg에 libx264 포함(대부분의 배포판 빌드) |
| `h264_videotoolbox` | macOS | 하드웨어 미디어 엔진 |
| `h264_nvenc` | Windows/Linux | NVIDIA 드라이버 + NVENC 빌드 |
| `h264_qsv` | Windows/Linux | Intel iGPU/QSV 빌드 |
| `h264_amf` | Windows | AMD 드라이버 |

`auto`는 검증된 하드웨어 인코더가 있으면 그것을, 없으면 `libx264`를 씁니다. 하드웨어 인코더가 실패하면 자동으로 `libx264`로 폴백하고 잡 로그에 남깁니다.

## 4. 문제 해결

| 증상 | 원인 / 조치 |
| --- | --- |
| `FFmpeg was not found` | PATH에 없음 → `FFMPEG=/경로/ffmpeg` 지정 |
| `encoder ... failed` | 하드웨어 인코더 초기화 실패 → `auto`가 libx264로 폴백, 로그 확인 |
| `Unknown encoder 'libx264'` | GPL 코덱 없는 빌드 → 다른 FFmpeg 빌드 설치 또는 `h264_*` 하드웨어 인코더 사용 |
| 인코딩이 매우 느림 | 2 vCPU 기준 1080p30이 실시간의 약 1.3배. 하드웨어 인코더 사용 권장 |
