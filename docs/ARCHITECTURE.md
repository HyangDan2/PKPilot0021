# LJÓMA R1.0 — 아키텍처

> 제품: LJÓMA (Product ID `ljoma`) · 조직: HD2Lab
> 한 줄 정의: SONA Music의 음원 데이터를 그대로 이어받아, 실제 음원 분석으로 유튜브 플레이리스트 영상을 만드는 스튜디오. *Let the music become light.*
> 이 문서는 **Phase C — Production Engine** 종료 시점의 사실 기록이다. 구현되지 않은 것은 구현된 것으로 쓰지 않는다.
> Phase C의 구현·보안·성능 기록은 [PHASE-C.md](./PHASE-C.md), 측정치는 [QA-PHASE-C.md](./QA-PHASE-C.md)에 있다.

- 저장소: `HyangDan2/PKPilot0021` (PUBLIC, 독립 릴리스)
- Phase A 브랜치: `feat/phase-a-foundation` (`125cdff`) · Phase B 브랜치: `feat/phase-b-creative-studio` (`521d4d0`) · Phase C 브랜치: `feat/phase-c-production-engine`
- Upstream: `HyangDan2/PKPilot0016` @ `fe9d58ac277dfba2960fcca109ff8f3fcea19f71` (`fe9d58a`)
- 스택: React 19 · TypeScript 5.7 · Vite 6 · Vitest 3 · Web Audio · Canvas 2D
- 실행 정책: Server-HQ Lean Engineering Policy (변경 범위 중심 필수 테스트, 중복 QA 금지, Phase 완료 시 Feature Branch Push)

---

## 1. SONA Upstream 기준 SHA

| 항목 | 값 |
| --- | --- |
| 저장소 | `HyangDan2/PKPilot0016` |
| 제품 | SONA / Hlýja Hljóm — 올코덱 로컬 음악 플레이어 |
| 기준 커밋 | `fe9d58ac277dfba2960fcca109ff8f3fcea19f71` (short `fe9d58a`) |
| 커밋 메시지 | `fix(brand): serve the SVG mark first and cache-bust the tab icon` |
| 고정 위치 | `UPSTREAM_LOCK.json` → `upstream.ref` |
| 검증 | `npm run upstream:verify` (9개 파일 SHA-256 + 체크아웃 HEAD 대조) |

이 SHA는 "그때의 SONA"를 가리키는 유일한 기준이다. LJÓMA는 이 커밋의 코드를 **복사본(vendor)** 으로만 사용하며, 원격 저장소나 SONA 운영 코드를 수정하지 않는다.

---

## 2. 재사용 가능한 모듈과 실제 API·한계

Upstream `src/core/`의 실제 export를 기준으로 한 판정이다. `fe9d58a`에 존재하지 않는 기능은 재사용 대상으로 적지 않았다.

### 2.1 연결한 모듈 (vendored + adapter)

| 모듈 | 실제 export (요약) | LJÓMA에서의 역할 | 한계 (있는 그대로) |
| --- | --- | --- | --- |
| `types.ts` | `CodecId`, `DecoderPath`, `RouteDecision`, `DecodedAudio`, `TrackMeta`, `QueueItem`, `PlaybackState`, `LibraryQuery`, `EQ_BANDS` … | 모든 미디어 데이터의 공통 타입 | 플레이리스트/장면 타입은 없음 (LJÓMA가 별도 정의) |
| `codecs.ts` | `CODECS`(20종), `CODEC_BY_ID`, `EXT_TO_CODEC`, `PLAYABLE_CODECS`, `extensionOf`, `codecForExtension`, `isAudioFile`, `codecLabel`, `formatBytes` | 확장자 → 코덱 표, UI 배지 | MIDI는 목록에만 있고 라우팅되지 않음 |
| `sniff.ts` | `sniffCodec(head)` | 확장자가 틀린 파일 보정 (ALAC-in-M4A, Opus-in-Ogg 등) | 앞부분 64 KiB만 판독. 늦게 놓인 `moov`는 실패 가능 |
| `MetadataParser.ts` | `parseMetadataBytes(bytes)`, `parseFileMetadata(file, headBytes=4MiB)`, `ParsedMeta`, `ArtworkData` | 제목·아티스트·앨범·트랙번호·연도·커버·샘플레이트·채널·비트레이트 | ID3v2.2/2.3/2.4+ID3v1, FLAC Vorbis, MP4 `ilst`, Ogg, RIFF `LIST/INFO`만. VBR MP3 길이는 디코딩 전엔 추정 불가. 4 MiB 이후의 태그는 못 읽음 |
| `LrcParser.ts` | `parseLrc`, `activeLineIndex`, `formatClock`, `lrcFromPlainText` | 곡별 LRC 파싱·현재 줄 계산 | 줄 단위만. 강화 태그(`<mm:ss.xx>`)는 제거하고 단어 타이밍은 버림. 번역/2줄 병기는 없음 |
| `PlaylistController.ts` | `PlaylistController`, `queueFrom`, `PlaylistState`, `RepeatMode` | **곡 이동 내비게이션**(이전/다음 곡)의 큐. 프로젝트 순서에서 매번 재구성 | 셔플·반복은 선형 영상에 의미가 없어 `shuffle:false, repeat:'off'`. 트림/페이드 같은 항목 편집 API는 없음 (그건 LJÓMA `TrackClip`) |
| `CodecRouter.ts` | `CodecRouter`, `DecodeTarget`, `DecodeRequest`, `RouterEvent` | `decode(file)` → `AudioBuffer` + 라우팅 결정. 네이티브 `decodeAudioData` 실패 시 ffmpeg.wasm 폴백 | 디코딩은 전체 파일을 메모리에 올림. 진행률 콜백은 단계(`reading/native/ffmpeg/done`)뿐. Abort는 ffmpeg 워커 종료 |
| `FfmpegDecoder.ts` | `FfmpegDecoder`, `abortError`, `isAbortError` | WMA/APE/AC3/DTS/ALAC, Safari Opus/FLAC 폴백 | core(~32 MB wasm)를 첫 필요 시 CDN(unpkg `@ffmpeg/core@0.12.6`)에서 받거나 `window.__HLJOM_FFMPEG_CORE__` 로컬 경로 사용. LJÓMA는 아직 core를 번들하지 않음 → 오프라인 폴백은 미보장 |
| `LibrarySnapshot.ts` | `parseSnapshot`, `createSnapshot`, `trackToSnapshot`, `snapshotToTrack`, `SNAPSHOT_VERSION` 등 | SONA 라이브러리 스냅샷 JSON의 메타데이터 import | **오디오 바이트는 스냅샷에 없다.** 파일명이 일치하는 곡만 태그를 복원하고 나머지는 미매칭으로 보고 |

### 2.2 연결하지 않은 모듈과 이유

| 모듈 | 이유 |
| --- | --- |
| `AudioEngine.ts` (501줄) | 2-deck 플레이어다. `load/play/seek/transitionTo(crossfade, gapless)`와 `spectrum/wave`(AnalyserNode)는 있지만, **타임라인 오프셋 재생, 곡별 트림 구간, 페이드 인/아웃 게인 엔벨로프, 3곡 이상의 겹침**을 표현할 수 없다. 영상의 마스터 클럭이 되는 타임라인 재생에는 맞지 않아 LJÓMA가 `PlaybackEngine`을 따로 두고, 디코딩 파이프라인(`CodecRouter`)만 재사용한다. |
| `Equalizer.ts` | 미리보기 EQ는 최종 영상 오디오에 반영되지 않는다. 넣으면 Preview와 Render의 오디오 체인이 갈라진다. |
| `LibraryStore.ts` | IndexedDB 보관함은 SONA의 자산이다. WO-12는 SONA 원본 데이터와 LJÓMA 프로젝트를 분리하라고 요구한다. 순수 함수 `trackId`/`artworkToDataUrl` 상당만 어댑터에서 LJÓMA 방식으로 다시 구현했다. |
| `SampleLibrary.ts` | SONA의 내장 샘플 음원은 LJÓMA 자산이 아니다. |
| `src/components/*` | SONA 셸은 모바일 우선 플레이어 UI다. 공유하는 것은 컴포넌트가 아니라 색·타이포 토큰이다. |

### 2.3 LJÓMA가 직접 구현한 것 (Upstream에 없음)

Visualizer Engine, Scene Composition Engine, Layer 모델, Timeline(마스터 클럭), PlaybackEngine(타임라인 스케줄러), 트림/페이드/크로스페이드 게인 계산, 파형 피크, 프로젝트 저장/자동 저장, Studio UI 전체. WO-01의 "독립 개발 대상"과 일치한다.

---

## 3. LJÓMA 독립 저장소와 브랜치

| 항목 | 값 |
| --- | --- |
| 저장소 | `HyangDan2/PKPilot0021` (PUBLIC) |
| 기본 브랜치 | `main` (초기 스캐폴드) |
| Phase A 작업 브랜치 | `feat/phase-a-foundation` (`125cdff`) |
| Phase B 작업 브랜치 | `feat/phase-b-creative-studio` (base `125cdff`) |
| 릴리스 단위 | LJÓMA 자체 버전. SONA와 릴리스 주기를 공유하지 않음 |
| 배포 | GitHub Pages는 `main` 머지 후 (PO 승인 대상). Phase A에서는 배포하지 않음 |
| CI | **미등록.** GitHub App에 `workflows` 권한이 없어 `.github/workflows/`를 만들 수 없다. 템플릿만 `docs/ci.yml.example`에 두고, OPS Backlog(`docs/BACKLOG.md`)로 관리한다 |

main 머지·정식 릴리스·운영 배포는 워크오더 16항에 따라 PO 승인 대상으로 남긴다.

---

## 4. 공통 모듈 연결 방식

**전체 포크 금지 · 단방향 의존 · SHA 고정.** 세 가지를 코드와 파일로 강제한다.

```
HyangDan2/PKPilot0016 @ fe9d58a        (읽기 전용, 절대 수정하지 않음)
        │  tools/sync-sona.mjs (수동, SHA 일치 시에만 복사)
        ▼
src/upstream/sona/*.ts                 바이트 동일 vendored 복사본 (9개 파일)
        │
        ▼
src/upstream/sona/index.ts             어댑터: export 재노출 + SonaAudioSource + TrackMeta 변환
        │
        ▼
src/core/** , src/app/**               LJÓMA 코드 (역방향 import 없음)
```

- `UPSTREAM_LOCK.json`: 커밋 SHA, 파일별 경로·SHA-256, 연결 여부, 미사용 모듈과 사유를 기록.
- `npm run upstream:verify`: lock과 디스크 해시를 대조하고, `--checkout`을 주면 그 체크아웃의 HEAD와 파일 해시까지 대조한다. 불일치 시 exit 1.
- `node tools/sync-sona.mjs --sync <checkout>`: 체크아웃 HEAD가 lock과 다르면 **거부**한다. 새 SHA를 lock에 먼저 고정해야 한다.
- vendored 파일은 절대 직접 수정하지 않는다. 바꿔야 하면 어댑터(`index.ts`)나 LJÓMA 쪽 코드에서 감싼다.
- SONA 수정이 필요해 보이면 별도 브랜치·보고 대상이며, 이 저장소에서는 원격에 쓰지 않는다.
- 의존성은 `@ffmpeg/ffmpeg@0.12.10`, `@ffmpeg/util@0.12.1`만 upstream과 동일하게 맞춘다.

### 어댑터가 실제로 하는 일

1. `SonaAudioSource`: `AudioContext`를 `DecodeTarget`으로 감싸 `CodecRouter.decode`를 호출하고, `parseFileMetadata` 결과와 합쳐 `TrackMeta`를 만든다(`toTrackMeta`).
2. `clipId(file)`: LJÓMA 프로젝트용 안정 ID(FNV-1a). SONA의 IndexedDB 키와 무관 — WO-12 데이터 분리.
3. `artworkDataUrl`: 커버 바이트를 데이터 URL로. 240 KB 초과는 버린다.
4. `matchSnapshotToFiles(rows, files)`: 스냅샷 행과 로컬 파일을 파일명(대소문자 무시)으로 매칭. 매칭 안 된 행은 `unmatched`로 정직하게 반환.
5. `PlaylistController`를 이전/다음 곡 내비게이션에 사용. 프로젝트가 바뀔 때마다 프로젝트 순서에서 재구성하므로 이중 진실원이 생기지 않는다.

---

## 5. 렌더링 엔진 구성

### 5.1 하나의 장면, 두 개의 실행기

```
ProjectState(JSON) ──► buildTimeline(tracks) ──► TimelineClip[] (start/end/trim/xfade)
        │                                              │
        │                                              ├─ PlaybackEngine (Web Audio, 마스터 클럭)
        │                                              └─ 오프라인 믹스 (Phase C, OfflineAudioContext)
        │
        ├─ Layer[] ──────────────┐
        │                         ▼
        │                  renderScene(ctx, SceneRenderInput)   ← 단 하나의 장면 그리기 함수
        │                         │
        │             ┌───────────┴────────────┐
        │             ▼                        ▼
        │      Preview Canvas 2D          Render (Phase C)
        │      (매 rAF, 컴포지션 해상도)   OffscreenCanvas 프레임 → ffmpeg.wasm 스트리밍
        │
        └─ AudioBuffer ──► analyzeMono / buildFrame ──► VisualizerFrame(72 bars + wave)
                                  │
                     Preview: 재생 중 AnalyserNode, 정지/무음 시 동일 샘플의 FFT
                     Render: 항상 샘플 FFT (결정론적, 같은 함수)
```

핵심 규칙:

1. **Scene은 JSON 하나다.** 레이어 좌표는 컴포지션 대비 비율(`x`, `y`는 중심, `w`, `h`는 폭·높이 비율)로 저장해 1080p와 4K가 같은 장면을 만든다.
2. **오디오가 마스터 클럭이다.** 재생 시간은 `AudioContext.currentTime`에서 계산하고(`PlaybackEngine.time()`), 타임라인 재생 위치·가사 줄·비주얼라이저가 모두 같은 시각을 쓴다. 프레임 카운터로 시간을 세지 않으므로 드리프트가 누적되지 않는다.
3. **분석은 한 함수 계열만 쓴다.** `windowSpectrum`(Hann + radix-2 FFT, −90 dB → 0…1) → `buildFrame`(로그 72밴드, 감도·대역 가중, 160점 파형). 재생 중에는 AnalyserNode 바이트를 같은 `buildFrame`에 넣는다. 랜덤 애니메이션은 코드에 존재하지 않는다.
4. **무음은 무음으로 그린다.** 입력이 0이면 bars가 전부 0이다(테스트로 고정). 엔진이 무음/서스펜드 상태를 보고하면 같은 시각의 샘플 FFT로 폴백해, 출력 장치가 막힌 환경에서도 화면이 비지 않는다.
5. **게인은 하나의 수식이다.** `gainAt(spec, t)` = 볼륨 × 정규화 × 페이드인 × 페이드아웃 × 이퀄파워 크로스페이드. Preview는 `setValueCurveAtTime`, Phase C 오프라인 믹스는 같은 함수를 샘플 단위로 곱한다.

### 5.2 Preview (Phase A, 구현 완료)

- 컴포지션 해상도(1920×1080 / 1080×1920 / 1080×1080)의 Canvas 2D에 매 rAF마다 `renderScene`.
- 선택 오버레이(핸들·라벨·안전 영역)는 별도 캔버스. **오버레이는 장면이 아니므로 렌더 결과에 포함되지 않는다.**
- 재생: `PlaybackEngine` — 시크 지점 이후 모든 클립을 `AudioBufferSourceNode`로 예약하고, 각 클립에 게인 커브를 붙인다. 시크는 예약을 폐기하고 다시 건다.
- 정지 프리뷰: 재생 위치의 샘플을 FFT로 분석해 그린다(재생 중과 같은 그림 계열).

### 5.3 Render (Phase C, 설계)

- 실시간 화면 녹화를 쓰지 않는다. 프레임을 하나씩 `renderScene`으로 그려 인코더에 넣는다.
- 전체 프레임을 메모리에 쌓지 않는다: OffscreenCanvas → `convertToBlob`/원시 픽셀 → ffmpeg.wasm `writeFile` → `exec` 파이프를 프레임 단위로 흘리고 즉시 삭제한다.
- 오디오는 `OfflineAudioContext`로 타임라인 전체를 한 번(또는 구간별로) 믹스한다. 게인 커브는 `gainCurve`를 그대로 사용한다.
- 출력: 1080p/1440p/4K, 16:9·9:16·1:1, 24/30/60fps, MP4 H.264 + AAC, 품질/비트레이트 설정, 진행률·남은 시간·취소·임시 파일 정리.
- 결정론: 시드가 필요한 효과(Phase B)는 Scene JSON에 시드를 저장하고, 같은 프로젝트 → 같은 프레임이 나와야 한다.
- 환경: macOS/Windows 로컬 우선. Raspberry Pi 운영 서버는 정적 서빙·API만 담당하고 대규모 인코딩을 하지 않는다.
- 렌더 방식 최종 확정(로컬 ffmpeg.wasm vs 로컬 Node ffmpeg 헬퍼)은 Phase C 착수 시 SONA 실행 환경 분석 후 결정한다. Phase A는 **공유 경계**(Scene JSON + `renderScene` + `gainAt` + `buildFrame`)만 확정했다.

### 5.4 데이터 모델 요약

```ts
ProjectState {
  schemaVersion: 1, id, name, aspect: '16:9'|'9:16'|'1:1', fps: 24|30|60,
  normalize: boolean,
  tracks: TrackClip[],        // 트림·볼륨·페이드·크로스페이드·LRC (원본 파일 무수정)
  layers: Layer[],            // background-image | album-artwork | visualizer | text | lyrics
  createdAt, updatedAt, upstream: { repo, sha }
}

TrackClip { id, fileName, title, artist, album, codec, duration,
            trimStart, trimEnd, volume, fadeIn, fadeOut, crossfade,
            lyrics, missing }        // missing = 재시작 후 파일 재연결 필요

Layer { id, name, type, visible, locked, z, start, end, blend,
        transform { x, y, w, h, rotation, opacity }, data }
```

타임라인 배치: `start_i = end_{i-1} − overlap_i`, `overlap_i = min(crossfade_i, span_i/2, span_{i-1}/2)`. 총 길이는 마지막 클립의 end. 마커(챕터)는 각 클립 start. `chapters()`가 `00:00 제목` 형식의 WO-11 챕터 문자열을 만든다.

---

## 6. 개발 마일스톤과 Gate

| Phase | 범위 | 이번 릴리스에서의 상태 | Gate (통과 기준) |
| --- | --- | --- | --- |
| **A — Foundation** | Upstream 분석·고정, 독립 저장소, 공통 모듈 연동, Studio UI Skeleton, Audio/Playlist, 기본 Scene Engine, 기본 Visualizer | **완료 (이 브랜치)** | `tsc --noEmit` · `vitest run` · `vite build` 통과, 1440×900 헤드리스 QA 시나리오 통과, `feat/phase-a-foundation` push |
| **B — Creative Studio** | 다중 트랙 타임라인 편집(클립 이동·길이·스냅·키프레임), 레이어 편집 고도화, Visual Effects, Typography/Lyrics 애니메이션, 템플릿 8종 + JSON Import/Export, 프로젝트 관리(Save/Open/Auto Save/복구/Asset Relink/Schema Versioning) | **완료 (이 브랜치)** | 8종 템플릿이 실제 렌더 가능, 10곡 이상 재생 프로젝트, 프로젝트 저장→복원 라운드트립, P1 0건 |
| **C — Production Engine** | ffmpeg 로컬 렌더 파이프라인, Offline Frame Rendering, A/V Sync, 하드웨어 인코딩 감지·소프트웨어 폴백, 장시간 렌더, YouTube Export Package | 미착수 (경계만 설계) | 1080p/30fps MP4(H.264+AAC) 정상 출력, 30~60분 렌더에서 메모리 비정상 증가 없음, 취소·실패 복구, 챕터 정확성 |
| **D — Release Qualification** | 통합 기능 검증, Upstream 호환성, Preview/Render 시각 정합성, 장시간 렌더, macOS/Windows 확인, RC | 미착수 | Release Gate 15항 중 P0/P1 0건, Preview↔Render 프레임 차이 허용치 이내, RC 태그 |

### Phase A에서 구현된 것 / 아닌 것 (정직한 경계)

**구현됨**
- 5패널 다크 스튜디오: 상단 메뉴/툴바/Undo·Redo/Export(Phase C 표기), 좌측 Media·Playlist·Template, 중앙 16:9·9:16·1:1 프리뷰(핸들·전체화면·안전영역), 우측 Inspector/Layer Properties, 하단 Timeline·Transport.
- 패널 리사이저(좌/우/하), 드래그 앤 드롭(음원·LRC·배경 이미지·프로젝트 JSON), 키보드(Space, Ctrl/Cmd+Z, Shift+Z, Ctrl+S, Delete, 방향키, Home/End, Esc), 프로젝트 자동 저장(localStorage) 및 복원.
- 로컬 MP3/WAV/FLAC/AAC(+OGG/Opus/M4A/WMA 등 라우터 지원 전부) import, SONA `LibrarySnapshot` 메타데이터 import(파일명 매칭), 파일명 기준 오디오 재연결, LRC 동봉 import.
- 곡 순서 변경, 트림 시작/끝, 볼륨, Fade in/out, 크로스페이드, 피크 정규화 옵션, 전체 길이 자동 계산, 실제 디코딩 기반 파형, 곡 전환 마커/챕터 문자열.
- 5종 레이어(배경 이미지/그라디언트, 앨범 아트워크, 비주얼라이저, 텍스트, 가사) + 공통 속성(위치·크기·회전·불투명도·표시·Z·시작/끝·Blend) + 캔버스 직접 선택·이동·크기 조절 + Inspector 양방향 동기화 + Undo.
- 비주얼라이저 5종(Linear/Circular/Mirrored Spectrum, Waveform, Progress) + OFF, FFT Size·감도·스무딩·주파수 범위·Bass/Mid/Treble 가중·색/그라디언트·글로우·바 폭/간격·원형 반지름.
- 텍스트 토큰(`{{title}}`, `{{artist}}`, `{{album}}`, `{{index}}`, `{{total}}`, `{{time}}`, `{{playlist}}`)과 LRC 동기 가사.

**Phase A 아님 (워크오더상 Phase B~C)**
- WO-06 Visual Effects(Rain·Snow·Dust·Film Grain·Light Leak·Bloom·Vignette·Blur·Color Grading·Ken Burns·Parallax·Audio Reactive Zoom/Lighting), 배경 **영상** 레이어·자연 루프.
- WO-07 타이포그래피 애니메이션, 트랙 리스트/재생 시간/진행 표시/워터마크 전용 레이어, 다국어 폰트 라이선스 점검.
- WO-08 클립 이동·길이 조절·스냅·트랙 잠금·키프레임·트랙 전환(현재 타임라인은 시크·줌·선택·곡 전환 마커까지).
- WO-09 8종 템플릿(NÓTT·REGN·DRAUMR·AURORA·NEON·KYRR·MÓÐA·STJARNA) 및 JSON Import/Export. 현재 Template 탭은 3종 **배치 프리셋**만 제공한다.

### Visualizer Engine V2 (`feat/visualizer-engine-v2`)

WO-01~07로 추가된 V2 엔진은 Geometry(7) × Render Style(6) × Motion Style(6) + 동적 색상(팔레트 6 · 모드 3)을 조합한다.
레이어 데이터에 `geometry`가 있을 때만 켜지고, 없으면 기존 Phase A/B 렌더러가 그대로 동작한다.
구현·검증 기록은 [VISUALIZER-V2.md](./VISUALIZER-V2.md)에 있다.

V2.4(`f33c1dd`)의 AE Audio Spectrum 오버레이는 V2.4 Final Correction에서 공통 파이프라인에
연결됐다 — 같은 FFT 필드·Spectrum Map·Motion Style·Dynamic Color를 쓰고, 선택 상자는
`shader.ts`의 레이아웃에서 계산한다. 폐기된 WebGL2 shader id(`opal-fluid` 등)는 로드 시
지오메트리 렌더러로 폴백한다. 기록: [V2.4-FINAL-CORRECTION.md](./V2.4-FINAL-CORRECTION.md)
- WO-10 FFmpeg 렌더, WO-11 YouTube Export 패키지, WO-12 최근 프로젝트·포터블 내보내기·스키마 마이그레이션.

---

### 5.5 Phase B — Creative Studio 구조

```
ProjectState(effects, templateId)
        │
        ├─ sceneAt(project, t, duration)                 SceneSnapshot ── 계약 1
        │      └─ evaluateTransform(layer, t)            키프레임 보간(출발 프레임 easing)
        │
        ├─ analysisAtBuffer / analysisFromFrame          AudioAnalysis(t) ── 계약 2
        │      └─ windowSpectrum → buildFrame → 8밴드·RMS·bassPulse·beat
        │
        └─ renderFrame(ctx, request)                     RenderFrame(t) ── 계약 3
               ├─ cameraAt(Ken Burns + reactive zoom)
               ├─ 레이어 z 순서 (background-image/video → artwork → visualizer → text → lyrics)
               └─ drawEffects(rain → snow → particles → grain → vignette → glow)
                        └─ unit(seed,index,salt) / mulberry32 / grainTile — 결정론
```

- **키프레임**: `Layer.animation`은 `x/y/w/h/rotation/opacity`별 희소 프레임. 첫/끝 프레임은 값 유지, 구간은 출발 프레임 easing(`linear`/`ease-in-out`). Inspector 입력은 애니메이션된 속성이면 재생 위치에 자동 키프레임(auto-key)을 만든다.
- **타임라인**: 클립 본문 드래그 → 순서 변경, 좌/우 핸들 → `trimStart/trimEnd`, `⌖ Snap` → 눈금·마커·클립 경계·선택 레이어 키프레임에 스냅(8px 임계). 키프레임 다이아몬드를 끌어 시점을 옮긴다.
- **효과**: 장면 전역 스택. 미리보기와 오프라인 렌더가 같은 `drawEffects`를 쓴다. 시드는 `effects.seed` 하나.
- **템플릿**: 8종 내장(`src/core/scene/templates.ts`)이 배경·스펙트럼·타이포·가사·효과·시드·레이아웃을 한 번에 적용. 사용자 템플릿은 현재 레이어+효과 스냅샷으로 localStorage(`ljoma.templates.v1`)와 JSON Export/Import를 지원. 템플릿의 인트로 키프레임은 사용자가 이미 만든 속성을 덮어쓰지 않는다.
- **프로젝트**: `schemaVersion 2`. `src/core/project/migrations.ts`가 v0/v1 → v2로 올리고, 미래 버전은 거부한다. 자동 저장은 `ljoma.project.v1` 키(기존 자동 저장과 호환), 파일은 `.ljoma.json`.
- **배경 영상**: `background-video` 레이어. 미리보기는 `<video>`를 오디오 마스터 클럭에 동기(정지 시 정확 시크, 재생 시 0.28 s 드리프트 보정). Phase C는 해당 시점 프레임을 FFmpeg로 추출해 같은 `renderFrame`에 넘긴다.
- **Phase C 계약 문서**: [`docs/PHASE-C-CONTRACT.md`](./PHASE-C-CONTRACT.md).

Phase C 착수 전에 확정해야 할 것(스무딩 처리, 비디오 프레임 추출, 워커 그레인)은 계약 문서 5절 체크리스트에 있다.

## 부록 A. 코드 지도

```
src/
  upstream/sona/        vendored SONA (9 파일) + index.ts 어댑터
  core/
    audio/              types(클립) · timeline(배치·챕터·스냅·트림) · gains · peaks · playbackEngine · analysis(AudioAnalysis)
    scene/              types(레이어·효과·키프레임 타입) · defaults(기본 장면·효과) · geometry(히트테스트·리사이즈·회전 핸들) · presets · animation · templates(8종)
    project/            types(스키마·직렬화) · migrations(v0/v1→v2) · store(Undo/Redo) · autosave
    visualizer/         fft · frame(가변 밴드) · draw(9종 프리셋·dots/outline/blocks)
    render/             scene(공유 장면 렌더러) · frame(Scene/RenderFrame 계약) · effects(결정론 효과) · lyrics(LRC 뷰) · video · images
  app/controller.ts     프로젝트·미디어·디코딩·엔진·큐·키프레임·템플릿·효과를 잇는 단일 진입점
  components/           TopBar · LeftPanel · PreviewStage · Inspector · AnimationPanel · EffectsPanel · Timeline · Transport
  hooks/                studio 상태·메시지·busy·시계
tests/unit/             116 테스트 (Phase A 66 + Phase B 50)
tools/                  sync-sona.mjs · qa-phase-a.mjs · qa-phase-b.mjs · make-test-audio.py
```

## 부록 B. 알려진 제약

1. 재생 중 비주얼라이저는 라이브 AnalyserNode를 쓴다. 출력 장치가 뮤트/서스펜드면 샘플 FFT로 폴백한다(두 경로 모두 같은 `buildFrame`).
2. ffmpeg.wasm 폴백은 core를 CDN에서 받는다. 오프라인에서 WMA/APE 등을 열려면 core를 `public/`에 두고 `window.__HLJOM_FFMPEG_CORE__`를 지정해야 한다(Phase B 과제).
3. 프로젝트 자동 저장은 JSON만 저장한다. 오디오·커버는 저장하지 않으며, 재시작 후 파일명으로 재연결한다(WO-12 범위).
4. 비율(16:9↔9:16↔1:1)을 바꾸면 Centered 레이아웃으로 장면을 재배치한다. 사용자가 옮긴 위치는 Undo로 복원할 수 있다.
5. 아트워크가 없는 음원은 `NO ARTWORK` 플레이스홀더로 그린다(가짜 커버를 만들지 않는다).
6. 비주얼라이저 `smoothing`은 시간 축 상태다. Phase C가 프레임을 건너뛰며 렌더하면 미리보기와 달라질 수 있어 계약 문서에서 순차 체인 또는 0 정책을 확정해야 한다.
7. 배경 영상은 데이터 URL로 프로젝트에 저장된다. 수십 MB 영상은 localStorage 쿼터를 넘길 수 있어 IndexedDB 자산 저장이 P2로 남아 있다(B-P2-02).
8. CI는 미등록이다. GitHub App `workflows` 권한 승인 전까지 `docs/ci.yml.example`과 로컬 QA가 유일한 검증 경로다(OPS-01).


---

## 9. Phase C — 렌더링 실행기 (추가)

Phase B까지의 "하나의 장면, 두 개의 실행기"는 그대로다. Phase C는 두 번째 실행기를 실제로 붙였다.

```
ProjectState ─┬─▶ (브라우저) PreviewStage → controller.renderAt → renderFrame
              └─▶ (Node)    Companion     → frameSourcesAt → renderFrame → FFmpeg stdin
```

- **공유 모듈**: `src/core/render/sources.ts`(분석 윈도·비주얼라이저·가사), `src/core/render/tokens.ts`, `src/core/audio/mixdown.ts`, `src/core/render/effects.ts`(그레인 타일 공장). 프리뷰와 렌더가 같은 함수를 호출하므로 "미리보기 = 렌더"가 구현 속성이 된다.
- **분리된 것**: 업로드/편집 UI, 오디오 재생(Web Audio)은 브라우저에만, 파일 I/O·FFmpeg·잡 수명은 컴패니언에만 있다. 둘은 127.0.0.1의 JSON+WebSocket으로만 말한다.
- **결정론**: 렌더 루프의 clock은 `frameIndex / fps`이고, 난수는 프로젝트 시드뿐이다. 배경 영상은 프레임 인덱스로 FFmpeg에서 뽑는다.
- **메모리**: 오디오는 구간별 블록 믹스, 영상은 프레임 1장 + 파이프 backpressure. 60분 렌더에서도 RSS 321 MB.
