import { useState } from 'react';
import type { StudioController } from '../app/controller';
import { formatTime, formatTimecode } from '../core/audio/timeline';
import type { StudioState } from '../core/project/store';
import { useEngineTime } from '../hooks/useStudio';
import { Icons } from './Icons';

interface Props {
  controller: StudioController;
  state: StudioState;
}

export function Transport({ controller, state }: Props) {
  const time = useEngineTime(controller, 12);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const timeline = controller.timeline();
  const active = controller.activeClipAt(time);

  return (
    <div className="transport" aria-label="재생 컨트롤">
      <button className="tp-btn" onClick={() => controller.previousTrack()} title="이전 곡" data-testid="track-prev">
        <Icons.trackPrev size={15} />
      </button>
      <button className="tp-btn" onClick={() => controller.step(-5)} title="5초 뒤로">
        <Icons.back size={15} />
      </button>
      <button className="tp-btn play" onClick={() => void controller.togglePlay()} title="재생 / 일시정지 (Space)" data-testid="transport-play">
        {state.playing ? <Icons.pause size={15} /> : <Icons.play size={15} />}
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
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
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
        />
      </div>

      <div className="spacer" />

      <span className="hide-mobile" style={{ fontSize: 11, color: 'var(--muted)' }}>
        {timeline.clips.length ? `${formatTime(timeline.total)}짜리 영상 · 곡 전환 ${Math.max(0, timeline.clips.length - 1)}회` : '음원 없음'}
      </span>
    </div>
  );
}
