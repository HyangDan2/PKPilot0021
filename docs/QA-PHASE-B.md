# Phase B 검증 기록 — Creative Studio

- 실행일: 2026-11-29 (KST)
- 브랜치: `feat/phase-b-creative-studio` (base `feat/phase-a-foundation` `125cdff`)
- 빌드: `npx tsc --noEmit` → `npx vitest run` → `npx vite build`
- 브라우저 QA: Chromium (Playwright, 1440×900, headless), 실제 WAV 3곡 + LRC + 배경 PNG + VP9 WebM
- 결과: **Vitest 14 파일 / 116 테스트 통과**, **UI QA 40/40**, 콘솔 에러 0

## 정적 검증

| 항목 | 결과 |
| --- | --- |
| `tsc --noEmit` | 통과 (strict, noUnusedLocals 포함) |
| `vitest run` | 14 파일 / 116 테스트 통과 (Phase A 66 + Phase B 50) |
| `vite build` | 성공 — JS 417.6 KB (gzip 128.1 KB), CSS 21.8 KB |
| `node tools/sync-sona.mjs --verify` | vendored SONA 복사본 lock 일치 (Phase A에서 확인, 변경 없음) |
| `.github/workflows/` | **변경 없음** — 권한 제한으로 CI는 `docs/ci.yml.example` + `docs/BACKLOG.md` OPS-01로 관리 |

### Phase B 신규 단위 테스트

| 파일 | 내용 |
| --- | --- |
| `tests/unit/animation.test.ts` | 키프레임 선형/이즈 보간, 첫/마지막 프레임 유지, 2 ms 중복 교체, 이동/삭제, 회전 정규화, `Scene(t)` 결정론 |
| `tests/unit/effects.test.ts` | `mulberry32` 시퀀스 고정, rain/snow/particle 결정론·경계, 다른 시드/시간 변화, `grainTile` 반복, 카메라 줌/팬/저음 반응 |
| `tests/unit/analysis.test.ts` | 8밴드·메트릭 클램프, 프레임 결정론, 실제 샘플(110 Hz) 분석, 무음 |
| `tests/unit/lyrics.test.ts` | LRC 활성 줄/진행률/남은 시간, 다음 줄 크로스페이드, 컨텍스트 렌더, LRC 없을 때 플레이스홀더, 가사 배경 박스 |
| `tests/unit/migrations.test.ts` | v1→v2 마이그레이션, v0(버전 없음), 미래 버전 거부, 부분 effects 보정, 프로젝트 왕복 |
| `tests/unit/templates.test.ts` | 8종 템플릿 전체 적용·시그니처 효과·결정론·인트로 키프레임, 커스텀 템플릿 저장/불러오기/Export/Import/손상 항목 무시 |
| `tests/unit/timeline-edit.test.ts` | 스냅 대상(경계·마커·초·추가 지점), 임계값, 트림 클램프, 드롭 인덱스 |

## UI QA 시나리오 (40개, 모두 통과)

| # | 확인 항목 | 증거 |
| --- | --- | --- |
| 1–3 | 1440×900 5패널 · WAV 3곡 + LRC import | `01-empty-studio.png`, `02-three-tracks.png` |
| 4–5 | `NÓTT` 적용(seed 101, 모노 솔리드 스펙트럼) | `03-template-nott.png`, `03b-preview-nott.png` |
| 6–7 | `AURORA` 적용(orbit, glow) | `04-template-aurora.png`, `04b-preview-aurora.png` |
| 8–9 | `NEON` 적용(미러 네온, glow 0.95) | `05-template-neon.png`, `05b-preview-neon.png` |
| 10–11 | `REGN` 적용(결정론적 비, seed 202) | `06-template-regn.png`, `06b-preview-regn.png` |
| 12–13 | `STJARNA` 적용(눈+별 파티클) | `07-template-stjarna.png`, `07b-preview-stjarna.png` |
| 14–15 | `MÓÐA` 적용(그레인 0.34 + Ken Burns) | `08-template-moda.png`, `08b-preview-moda.png` |
| 16 | `RenderFrame(t)` 동일 seed·동일 t 픽셀 해시 동일, 다른 t/시드 다름 | QA 로그 (FNV 해시 `4148452469`) |
| 17–18 | 회전 핸들 드래그 0°→42.4°, Undo로 0° 복귀 | `09-artwork-rotated.png` |
| 19 | 잠금 레이어 드래그 무효 | `10-layer-locked.png` |
| 20–21 | Inspector에서 X 키프레임 2개 생성, 8초 보간 0.400 | `11-keyframes-inspector.png` |
| 22–23 | 타임라인 키프레임 다이아몬드 표시·드래그로 4→6초 이동 | `12-keyframes-timeline.png` |
| 24 | 스냅 토글 ON/OFF | QA 로그 |
| 25 | 트림 핸들로 24.00→21.00초 | `13-timeline-trimmed.png` |
| 26 | 오디오 클립 드래그 재정렬 | `14-timeline-reordered.png` |
| 27–28 | LRC 활성 줄 표시, 가사 전환 scroll | `15-lyrics-kyrr.png`, `15b-preview-lyrics.png`, `16-lyrics-inspector.png` |
| 29–31 | 새 비주얼라이저 `blocks`·`dots`·`orbit` | `17~19-visualizer-*.png` |
| 32–33 | 8개 효과 동시 활성, Inspector Effects 패널 | `20-effects-all.png`, `20b-preview-effects-all.png` |
| 34 | 배경 PNG 적용 | `21-background-image.png` |
| 35–36 | 배경 WebM 레이어, 시크 3.0s/5.5s 동기 | `22-background-video.png` |
| 37 | `.ljoma.json`에 schema 2·템플릿·효과·키프레임·비디오 레이어 | `saved-project.ljoma.json` |
| 38 | 사용자 템플릿 localStorage 저장 | `23-custom-template-saved.png` |
| 39 | 새로고침 복원(효과/키프레임/템플릿/비디오, 오디오 재연결 대기) | `24-restored-after-reload.png` |
| 40 | 오디오 재연결 → 저장 JSON 재개방 → 동일 상태, v1 파일 마이그레이션, S 단축키, 패널 리사이저, 전체 화면, 콘솔 0 | `25-reopened-project.png`, QA 로그 |

## 재현

```bash
export PATH=/workspace/.tools/node-v22.11.0-linux-x64/bin:$PATH
npm ci
npm run build

# fixtures: Phase A 오디오 3곡 + LRC/스냅샷 복사, 배경 PNG/WebM은 ffmpeg로 생성
python3 tools/make-test-audio.py /workspace/downloads/ljoma-phase-b-qa/fixtures
/workspace/.tools/ffmpeg/x/ffmpeg-7.0.2-amd64-static/ffmpeg -y \
  -f lavfi -i "gradients=s=1920x1080:c0=0x1b2a4a:c1=0x0a0f1e" -frames:v 1 \
  /workspace/downloads/ljoma-phase-b-qa/fixtures/bg-gradient.png
/workspace/.tools/ffmpeg/x/ffmpeg-7.0.2-amd64-static/ffmpeg -y \
  -f lavfi -i "testsrc2=size=640x360:rate=30:duration=6" -c:v libvpx-vp9 -b:v 400k -pix_fmt yuv420p \
  /workspace/downloads/ljoma-phase-b-qa/fixtures/bg-loop.webm

export LD_LIBRARY_PATH=/workspace/.tools/chromedeps/usr/lib/x86_64-linux-gnu:/workspace/.tools/chromedeps/usr/lib:$LD_LIBRARY_PATH
CHROMIUM_PATH=/workspace/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome \
node tools/qa-phase-b.mjs \
  --out /workspace/downloads/ljoma-phase-b-qa \
  --fixtures /workspace/downloads/ljoma-phase-b-qa/fixtures
```

- 스크립트는 `dist/`를 `/PKPilot0021/` 아래에서 직접 서빙하므로 별도 서버가 필요 없다.
- `--out`/`--fixtures`는 절대 경로를 권장한다(워크트리 기준 상대 경로는 `worktrees/downloads`로 풀린다).
- 아티팩트: 스크린샷 30여 장, `qa-report.json`, `saved-project.ljoma.json` — `/workspace/downloads/ljoma-phase-b-qa/`.

## 알려진 한계 (상세: `docs/BACKLOG.md`)

- CI 미실행 — GitHub App `workflows` 권한 없음. 로컬 정적 검증 + 헤드리스 QA로 대체했고, PASS는 위 결과에 근거한다.
- 대용량 배경 영상은 데이터 URL로 저장되어 localStorage 쿼터에 취약(P2-02).
- 레이어 Z-Order는 버튼·단축키만 지원, 리스트 드래그는 P2-01.
- 비주얼라이저 `smoothing`은 시간 축 상태이므로 Phase C는 순차 프레임 체인 또는 `smoothing: 0` 정책을 확정해야 한다(`docs/PHASE-C-CONTRACT.md`).
- MP4 Export 버튼은 Phase C 안내 토스트만 띄운다(운영 배포·main 병합 금지 조건 유지).
