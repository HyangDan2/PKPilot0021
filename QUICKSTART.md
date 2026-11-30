# QUICKSTART — LJÓMA v1.0.0

처음 설치해서 첫 영상을 뽑기까지의 절차입니다. (Linux x86_64에서 실검증되었고, macOS/Windows와 iOS Safari 실기는 미검증입니다 — [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md))

## 0. 준비물

| 프로그램 | 최소 | 확인 |
| --- | --- | --- |
| Node.js | 20.10 | `node -v` |
| FFmpeg | 7.x (libx264 포함) | `ffmpeg -version` |
| 브라우저 | Chromium 계열 권장(Chrome/Edge), Safari 동작 | — |

FFmpeg가 없다면 [docs/FFMPEG.md](./docs/FFMPEG.md)를 보세요. Studio는 FFmpeg 없이도 열리지만, 내보내기는 되지 않습니다. 음원이 없어도 괜찮습니다 — 샘플 음원 3종과 샘플 배경 6종이 함께 들어 있습니다.

## 1. 설치

### 배포 zip으로 설치한 경우

```bash
unzip ljoma-1.0.0.zip
cd ljoma-1.0.0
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

## 3. 첫 영상 만들기 — 30초 샘플로 먼저

1. 스튜디오가 열리면 빈 화면의 **`Try Sample Project`** 를 누릅니다.
   샘플 음원(`Calm`) · Aurora Sky 배경 · Visualizer V2 · 16:9 · 30fps 구성이 한 번에 열리고, 재생을 누르면 스펙트럼이 실제 음원에 반응합니다.
   이미 작업 중인 프로젝트가 열려 있으면 **덮어쓰기 확인 줄**이 먼저 뜨고, 취소하면 원래 프로젝트가 그대로 남습니다.
2. 상단의 **해/달 토글**로 라이트·다크 테마를 바꿔 봅니다(즉시 적용, 새로고침해도 유지, 영상 색에는 영향 없음).
3. 휴대폰이나 좁은 창에서 열면 같은 앱이 **모바일 셸**(상단 햄버거 · 한 줄 재생 바 · 하단 Media/Scene/Style/Timeline 내비)로 바뀌고, 페이지 스크롤 없이 패널 안에서만 스크롤됩니다.

## 4. 내 음악으로 만들기

1. 왼쪽 **Media** 탭에 음원 파일을 끌어다 놓습니다(MP3·FLAC·WAV·OGG·M4A·OPUS 등). 같은 이름의 `.lrc`가 있으면 함께 넣으면 가사가 붙습니다.
   음원이 없으면 **Media → Sample Audio**(`Calm` · `Pop` · `Dynamic`)를 눌러 내려받아 바로 쓸 수 있습니다.
2. **Playlist** 탭에서 순서를 바꾸고, 곡별 트림(구간)을 자릅니다.
3. **Template** 탭에서 분위기를 고릅니다(NÓTT·REGN·DRAUMR·AURORA·NEON·KYRR·MÓÐA·STJARNA).
4. 오른쪽 Inspector에서 배경(그라디언트/이미지/영상), 비주얼라이저, 타이틀 문구(`{{title}}`), 이펙트를 다듬습니다.
   배경 그림은 **Media → Sample Background**(Nordic Night · Aurora Sky · Sunset Coast · Rainy City · Sakura Landscape · Cosmic Space)에서 골라도 됩니다.
5. 상단 **Export** → 컴패니언이 `connected`로 바뀌는지 확인 → 음원 폴더와 출력 폴더를 지정 → `YouTube Standard`(1920×1080) → **렌더 시작**.
6. 완료되면 출력 폴더에 MP4와 YouTube 패키지(썸네일·챕터·설명·재생목록·프로젝트)가 생깁니다.

## 5. 잘 안 될 때

| 증상 | 확인 |
| --- | --- |
| Export 패널이 `offline` | 컴패니언이 떠 있는지, 주소(기본 `http://127.0.0.1:8765`)가 맞는지 |
| `invalid companion token` | Studio와 컴패니언의 토큰이 다릅니다. `~/.ljoma/companion.json`을 지우고 둘 다 다시 시작 |
| `FFmpeg was not found` | `FFMPEG=/경로/ffmpeg` 환경변수로 지정하거나 PATH에 추가 |
| 음원을 못 찾음(`missing audio files`) | 출력할 프로젝트의 곡 파일명이 음원 폴더에 그대로 있어야 합니다(이름 변경 금지) |
| 렌더가 매우 느림 | 1080p30 기준 2 vCPU에서 실시간의 약 1.3배. 코어가 많거나 하드웨어 인코더가 있으면 `auto`가 알아서 고릅니다 |
| 한국어 가사가 안 보임 | `.lrc` 파일명이 음원 파일명과 같아야 합니다(`song.mp3` ↔ `song.lrc`) |
| 화면이 위아래로 스크롤됨 | 휴대폰 셸은 페이지 스크롤이 없습니다. 브라우저를 새로고침하거나 창을 한 번 회전해 보세요(핀치 확대 상태면 축소) |
| 샘플이 안 열림 | 배포본이 아니라 저장소에서 띄웠다면 `public/samples/`가 정적 서버 루트 아래에 있어야 합니다(`npm run dev`/`vite preview`는 자동) |
