# QUICKSTART — LJÓMA v1.0.0-rc2

처음 설치해서 첫 영상을 뽑기까지의 절차입니다. (Linux 기준으로 실검증되었고, macOS/Windows는 미검증입니다 — [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md))

## 0. 준비물

| 프로그램 | 최소 | 확인 |
| --- | --- | --- |
| Node.js | 20.10 | `node -v` |
| FFmpeg | 7.x (libx264 포함) | `ffmpeg -version` |
| 브라우저 | Chromium 계열 권장(Chrome/Edge), Safari 동작 | — |

FFmpeg가 없다면 [docs/FFMPEG.md](./docs/FFMPEG.md)를 보세요. Studio는 FFmpeg 없이도 열리지만, 내보내기는 되지 않습니다.

## 1. 설치

### 배포 zip으로 설치한 경우

```bash
unzip ljoma-1.0.0-rc2.zip
cd ljoma-1.0.0-rc2
cd companion && npm install --omit=dev && cd ..   # 이미 포함되어 있으면 생략
```

### 저장소에서 직접 빌드하는 경우

```bash
npm ci
npm run build
npm run companion:build
```

## 2. 실행

### macOS

```bash
./release/launchers/macos/start-ljoma.command      # 더블클릭도 가능
```

### Linux

```bash
./release/launchers/macos/start-ljoma.sh           # 같은 스크립트가 Linux에서도 동작
```

### Windows

```bat
release\launchers\windows\start-ljoma.bat
```

PowerShell을 쓴다면:

```powershell
powershell -ExecutionPolicy Bypass -File release\launchers\windows\start-ljoma.ps1
```

### 손으로 띄우는 경우 (모든 OS)

```bash
node release/serve-studio.mjs --port 4177          # Studio 정적 서버
node companion/dist/companion.mjs serve --port 8765 # 렌더링 컴패니언
```

브라우저에서 <http://127.0.0.1:4177/PKPilot0021/?companion=http://127.0.0.1:8765> 를 엽니다.
`?companion=` 주소를 빼면 Export 패널의 컴패니언 주소 칸에 직접 넣어도 됩니다.

## 3. 첫 영상 만들기

1. 왼쪽 **Media** 탭에 음원 파일을 끌어다 놓습니다(MP3·FLAC·WAV·OGG·M4A·OPUS 등). 같은 이름의 `.lrc`가 있으면 함께 넣으면 가사가 붙습니다.
2. **Playlist** 탭에서 순서를 바꾸고, 곡별 트림(구간)을 자릅니다.
3. **Template** 탭에서 분위기를 고릅니다(NÓTT·REGN·DRAUMR·AURORA·NEON·KYRR·MÓÐA·STJARNA).
4. 오른쪽 Inspector에서 배경(그라디언트/이미지), 비주얼라이저, 타이틀 문구(`{{title}}`), 이펙트를 다듬습니다.
5. 상단 **Export** → 컴패니언이 `connected`로 바뀌는지 확인 → 음원 폴더와 출력 폴더를 지정 → `YouTube Standard`(1920×1080) → **렌더 시작**.
6. 완료되면 출력 폴더에 MP4와 YouTube 패키지(썸네일·챕터·설명·재생목록·프로젝트)가 생깁니다.

## 4. 잘 안 될 때

| 증상 | 확인 |
| --- | --- |
| Export 패널이 `offline` | 컴패니언이 떠 있는지, 주소(기본 `http://127.0.0.1:8765`)가 맞는지 |
| `invalid companion token` | Studio와 컴패니언의 토큰이 다릅니다. `~/.ljoma/companion.json`을 지우고 둘 다 다시 시작 |
| `FFmpeg was not found` | `FFMPEG=/경로/ffmpeg` 환경변수로 지정하거나 PATH에 추가 |
| 음원을 못 찾음(`missing audio files`) | 출력할 프로젝트의 곡 파일명이 음원 폴더에 그대로 있어야 합니다(이름 변경 금지) |
| 렌더가 매우 느림 | 1080p30 기준 2 vCPU에서 실시간의 약 1.3배. 코어가 많거나 하드웨어 인코더가 있으면 `auto`가 알아서 고릅니다 |
| 한국어 가사가 안 보임 | `.lrc` 파일명이 음원 파일명과 같아야 합니다(`song.mp3` ↔ `song.lrc`) |
