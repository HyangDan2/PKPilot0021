# Upstream — SONA (`HyangDan2/PKPilot0016`)

LJÓMA는 SONA Music의 음악 데이터 계층을 **고정된 커밋의 복사본**으로만 사용한다. 이 문서는 그 계약을 기록한다.

## 1. 고정 기준

| 항목 | 값 |
| --- | --- |
| 저장소 | https://github.com/HyangDan2/PKPilot0016 |
| 제품 | SONA / Hlýja Hljóm |
| 커밋 | `fe9d58ac277dfba2960fcca109ff8f3fcea19f71` |
| 짧은 SHA | `fe9d58a` |
| 고정일 | 2026-11-28 |
| 방식 | vendored copy (전체 포크 아님, npm 패키지 아님, git subtree 아님) |

전체 포크를 쓰지 않은 이유: SONA는 React 셸·IndexedDB 보관함·EQ·플레이어 UI까지 포함한 완성 앱이다. LJÓMA는 그중 **음악 데이터 계층 9개 파일**만 필요하고, 나머지를 가져오면 양방향 드리프트와 불필요한 복제가 생긴다. npm 패키지로 빼려면 SONA 쪽 배포 파이프라인을 바꿔야 하는데, 이번 릴리스는 SONA 운영 코드를 건드리지 않는 것이 원칙이다. 그래서 SHA가 찍힌 복사본 + 검증 스크립트를 선택했다.

## 2. 복사된 파일과 해시

`UPSTREAM_LOCK.json`이 원본이다. 아래는 그 내용의 요약이며, 해시가 다르면 `npm run upstream:verify`가 실패한다.

| vendored 경로 | upstream 경로 | SHA-256 (앞 12자) | 연결 |
| --- | --- | --- | --- |
| `src/upstream/sona/types.ts` | `src/core/types.ts` | `63447c15afe5` | ✅ |
| `src/upstream/sona/codecs.ts` | `src/core/codecs.ts` | `308d728c4921` | ✅ |
| `src/upstream/sona/sniff.ts` | `src/core/sniff.ts` | `b6e747afbc61` | ✅ |
| `src/upstream/sona/MetadataParser.ts` | `src/core/MetadataParser.ts` | `16a7c4a38149` | ✅ |
| `src/upstream/sona/LrcParser.ts` | `src/core/LrcParser.ts` | `16013b73f28c` | ✅ |
| `src/upstream/sona/PlaylistController.ts` | `src/core/PlaylistController.ts` | `d6414e3a0ee7` | ✅ (곡 이동 내비게이션) |
| `src/upstream/sona/CodecRouter.ts` | `src/core/CodecRouter.ts` | `96e62fd19f18` | ✅ (디코딩) |
| `src/upstream/sona/FfmpegDecoder.ts` | `src/core/FfmpegDecoder.ts` | `5f5e9166883d` | ✅ (폴백) |
| `src/upstream/sona/LibrarySnapshot.ts` | `src/core/LibrarySnapshot.ts` | `ec9197c65aff` | ✅ (메타데이터 import) |

복사본은 **바이트 단위로 동일**하다. 헤더 주석도 붙이지 않았다(해시가 바뀌기 때문). 출처 표시는 이 문서와 `UPSTREAM_LOCK.json`, 그리고 `src/upstream/sona/index.ts`의 상단 주석이 담당한다.

## 3. 어댑터 표면 (`src/upstream/sona/index.ts`)

```ts
// 그대로 재노출
parseFileMetadata, parseMetadataBytes
parseLrc, activeLineIndex, formatClock, lrcFromPlainText
PlaylistController, queueFrom
CodecRouter, FfmpegDecoder
parseSnapshot, createSnapshot, snapshotToTrack, trackToSnapshot
CODECS, CODEC_BY_ID, codecLabel, extensionOf, formatBytes, isAudioFile
// 타입
TrackMeta, QueueItem, CodecId, RouteDecision, DecodedAudio, PlaybackState,
LrcLine, ParsedLrc, LibrarySnapshot, SnapshotTrack, ArtworkData, ParsedMeta

// LJÓMA 쪽 글루
clipId(file)                     // FNV-1a 기반 LJÓMA 프로젝트 ID
artworkDataUrl(artwork)          // 커버 → data URL (240KB 초과 폐기)
toTrackMeta(file, parsed, decision, artworkUrl)
class SonaAudioSource { load(file, onStatus): Promise<LoadedMedia>; router; dispose() }
matchSnapshotToFiles(rows, files)
```

`LoadedMedia`는 `{ meta, buffer, artworkUrl, decision, decodeMs, fellBack }`이다. 디코딩 라우팅 결정(어떤 코덱을 네이티브/ffmpeg로 처리했는지)까지 보존해 UI와 보고에 쓴다.

## 4. 동기화 절차

```bash
# 1) 검증 (lock ↔ 디스크, 선택적으로 체크아웃 HEAD까지)
npm run upstream:verify
node tools/sync-sona.mjs --verify --checkout /path/to/PKPilot0016

# 2) 새 SHA로 올릴 때
#    - UPSTREAM_LOCK.json의 upstream.ref 를 새 SHA로 먼저 바꾼다
#    - 체크아웃이 그 SHA인지 확인한 뒤 복사
node tools/sync-sona.mjs --sync /path/to/PKPilot0016
npm test && npm run build
```

`--sync`는 체크아웃 HEAD가 lock과 다르면 거부한다. `--force`는 의도적으로만 쓴다.

## 5. 호환성 정책

- **단방향**: LJÓMA → vendored SONA. 역방향 import, SONA로의 PR·push는 없다.
- vendored 파일을 직접 고치지 않는다. 동작을 바꿔야 하면 어댑터에서 감싼다.
- Upstream 업데이트는 "새 SHA 고정 → sync → 전체 테스트 → 시각 QA" 순서로만 받는다.
- SONA 쪽에 고쳐야 할 결함이 보이면 이 저장소에서 고치지 않고, 별도 브랜치/이슈로 분리해 PO에게 보고한다(워크오더 2.3).
- LJÓMA 릴리스는 SONA 릴리스와 독립이다. SONA가 바뀌어도 LJÓMA는 lock을 올리기 전까지 영향받지 않는다.

## 6. Upstream에서 확인한 사실과 한계 (요약)

- `CodecRouter`는 확장자 → 시그니처 sniff → 네이티브 `decodeAudioData` → ffmpeg.wasm 순서로 라우팅한다. 네이티브 실패 시 `fallback` 이벤트를 낸다.
- `FfmpegDecoder`의 core는 기본적으로 unpkg `@ffmpeg/core@0.12.6` ESM 번들(~32MB)이다. `window.__HLJOM_FFMPEG_CORE__` 또는 `localCoreBase`로 로컬 경로를 지정할 수 있다. LJÓMA는 아직 core를 동봉하지 않았다.
- `MetadataParser`는 태그 판독만 한다. VBR MP3의 정확한 길이는 디코딩 후 `AudioBuffer.duration`으로 채운다(LJÓMA `clipFromMedia`가 그렇게 한다).
- `LrcParser`는 줄 단위 동기만 지원하고 `<mm:ss.xx>` 단어 타이밍은 제거한다.
- `PlaylistController`는 셔플 백·반복 모드를 갖지만, 선형 영상에는 셔플/반복이 의미가 없어 LJÓMA는 `next/previous` 내비게이션에만 쓴다.
- `LibrarySnapshot`에는 오디오 바이트가 없다. 따라서 스냅샷 import는 메타데이터 복원이고, 오디오는 파일명 재연결로만 돌아온다.
- `AudioEngine`은 2-deck 플레이어로 타임라인 오프셋·곡별 게인 엔벨로프를 표현하지 못해 재사용하지 않았다(자세한 내용은 `docs/ARCHITECTURE.md` 2.2).
