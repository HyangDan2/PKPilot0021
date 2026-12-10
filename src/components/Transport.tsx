import { useEffect, useRef, useState } from 'react';
import type { StudioController } from '../app/controller';
import { formatTime, formatTimecode } from '../core/audio/timeline';
import type { StudioState } from '../core/project/store';
import { useEngineTime, usePlayback } from '../hooks/useStudio';
import { Icons } from './Icons';

interface Props {
  controller: StudioController;
  state: StudioState;
  /**
   * WO-05 — one compact row for the phone shell: previous / play-pause / next,
   * the playback time and a volume button that opens its slider as a popover.
   */
  compact?: boolean;
}

export function Transport({ controller, state, compact = false }: Props) {
  const time = useEngineTime(controller, 12);
  const playback = usePlayback(controller);
  const loading = playback.state === 'loading';
  const failed = playback.state === 'error' ? playback.error : null;
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const volumeRef = useRef<HTMLDivElement | null>(null);
  const timeline = controller.timeline();
  const active = controller.activeClipAt(time);

  useEffect(() => {
    if (!volumeOpen) return;
    const close = (event: PointerEvent) => {
      if (!volumeRef.current?.contains(event.target as Node)) setVolumeOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [volumeOpen]);

  const volumeSlider = (
    <input
      type="range"
      min={0}
      max={1}
      step={0.01}
      value={muted ? 0 : volume}
      onChange={(event) => {
        const next = Number(event.target.value);
        setVolume(next);
        controller.setVolume(next);
        if (muted && next > 0) {
          setMuted(false);
          controller.engine.setMuted(false);
        }
      }}
      aria-label="볼륨"
      data-testid="volume-slider"
    />
  );

  if (compact) {
    return (
      <div className="transport compact" aria-label="재생 컨트롤">
        <button className="tp-btn" onClick={() => controller.previousTrack()} title="이전 곡" aria-label="이전 곡" data-testid="track-prev">
          <Icons.trackPrev size={20} />
        </button>
        <button
          className={`tp-btn play ${state.playing ? 'playing' : ''}`}
          onClick={() => void controller.togglePlay()}
          title="재생 / 일시정지 (Space)"
          aria-label={state.playing ? '일시정지' : '재생'}
          aria-pressed={state.playing}
          data-testid="transport-play"
          data-playback-state={playback.state}
          aria-busy={loading}
        >
          {loading ? <span className="spinner" /> : state.playing ? <Icons.pause size={22} /> : <Icons.play size={22} />}
        </button>
        <button className="tp-btn" onClick={() => controller.nextTrack()} title="다음 곡" aria-label="다음 곡" data-testid="track-next">
          <Icons.trackNext size={20} />
        </button>

        <input className="phone-seek" type="range" min={0} max={timeline.total || 1} step={0.01}
          value={Math.min(time, timeline.total)} disabled={!timeline.total}
          onChange={(event) => controller.seek(Number(event.target.value))}
          aria-label="재생 위치" data-testid="phone-seek" />
        <span className="timecode" data-testid="transport-time">
          {formatTime(time)}
          <span className="sep">/</span>
          <span className="total">{timeline.total ? formatTime(timeline.total) : '0:00'}</span>
        </span>

        {failed && (
          <span className="transport-error compact" role="alert" data-testid="transport-error">
            <span>{failed}</span>
            <button className="btn tiny" onClick={() => void controller.togglePlay()} data-testid="transport-retry">
              다시 시도
            </button>
          </span>
        )}

        <div className="vol" ref={volumeRef}>
          <button
            className={`tp-btn vol-btn ${muted ? 'muted' : ''} ${volumeOpen ? 'active' : ''}`}
            onClick={() => {
              if (window.matchMedia?.('(pointer: coarse)').matches) {
                setVolumeOpen((open) => !open);
                return;
              }
              const next = !muted;
              setMuted(next);
              controller.engine.setMuted(next);
            }}
            title={muted ? '소리 켜기' : '음소거'}
            aria-label={muted ? '소리 켜기' : '음소거'}
            aria-expanded={volumeOpen}
            data-testid="volume-button"
          >
            <Icons.volume size={20} />
          </button>
          {volumeOpen && (
            <div className="vol-pop" role="dialog" aria-label="볼륨 조절" data-testid="volume-pop">
              {volumeSlider}
              <button
                className="btn tiny ghost"
                onClick={() => {
                  setMuted((value) => {
                    controller.engine.setMuted(!value);
                    return !value;
                  });
                }}
                data-testid="volume-mute-toggle"
              >
                {muted ? '소리 켜기' : '음소거'}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="transport" aria-label="재생 컨트롤">
      <button className="tp-btn" onClick={() => controller.previousTrack()} title="이전 곡" data-testid="track-prev">
        <Icons.trackPrev size={15} />
      </button>
      <button className="tp-btn" onClick={() => controller.step(-5)} title="5초 뒤로">
        <Icons.back size={15} />
      </button>
      <button
        className="tp-btn play"
        onClick={() => void controller.togglePlay()}
        title="재생 / 일시정지 (Space)"
        data-testid="transport-play"
        data-playback-state={playback.state}
        aria-busy={loading}
      >
        {loading ? <span className="spinner" /> : state.playing ? <Icons.pause size={15} /> : <Icons.play size={15} />}
      </button>
      <button
        className="tp-btn hide-mobile"
        onClick={() => {
          controller.pause();
          controller.seek(0);
        }}
        title="정지 후 처음으로"
      >
        <Icons.stop size={14} />
      </button>
      <button className="tp-btn" onClick={() => controller.step(5)} title="5초 앞으로">
        <Icons.forward size={15} />
      </button>
      <button className="tp-btn" onClick={() => controller.nextTrack()} title="다음 곡" data-testid="track-next">
        <Icons.trackNext size={15} />
      </button>

      <span className="timecode" data-testid="transport-time">
        {formatTimecode(time)}
        <span className="sep">/</span>
        <span className="total">{formatTime(timeline.total)}</span>
      </span>

      <span className="pill hide-mobile">{active ? `${active.index + 1}/${timeline.clips.length}` : `0/${timeline.clips.length}`}</span>

      {failed && (
        <span className="transport-error" role="alert" data-testid="transport-error">
          <span>{failed}</span>
          <button className="btn tiny" onClick={() => void controller.togglePlay()} data-testid="transport-retry">
            다시 시도
          </button>
        </span>
      )}

      <div className="vol">
        <button
          className="tp-btn vol-btn"
          onClick={() => {
            const next = !muted;
            setMuted(next);
            controller.engine.setMuted(next);
          }}
          title={muted ? '소리 켜기' : '음소거'}
        >
          <Icons.volume size={14} />
        </button>
        {volumeSlider}
      </div>

      <div className="spacer" />

      <span className="hide-mobile" style={{ fontSize: 11, color: 'var(--muted)' }}>
        {timeline.clips.length ? `${formatTime(timeline.total)}짜리 영상 · 곡 전환 ${Math.max(0, timeline.clips.length - 1)}회` : '음원 없음'}
      </span>
    </div>
  );
}
