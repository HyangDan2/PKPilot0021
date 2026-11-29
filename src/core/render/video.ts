/**
 * Video background registry (B-08).
 *
 * One HTMLVideoElement per source URL, kept muted and inline so autoplay is
 * allowed. The preview seeks it to the master clock; when the transport plays,
 * the element plays and is only re-seeked on drift. The Phase C renderer does
 * not use this registry: it extracts the frame at `t` with FFmpeg and feeds the
 * same `renderFrame` path (see docs/PHASE-C-CONTRACT.md).
 */

const videos = new Map<string, HTMLVideoElement>();

/** A 1px, near-invisible pool so Chromium keeps decoding the clips. */
function videoPool(): HTMLElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  let pool = document.getElementById('ljoma-video-pool');
  if (!pool) {
    pool = document.createElement('div');
    pool.id = 'ljoma-video-pool';
    pool.setAttribute('aria-hidden', 'true');
    pool.style.cssText = 'position:fixed;left:-20px;top:-20px;width:4px;height:4px;overflow:hidden;opacity:0.01;pointer-events:none;';
    document.body.appendChild(pool);
  }
  return pool;
}

export function ensureVideo(url: string | null | undefined): HTMLVideoElement | null {
  if (!url) return null;
  const existing = videos.get(url);
  if (existing) return existing;
  if (typeof document === 'undefined') return null;
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.loop = true;
  video.preload = 'auto';
  video.dataset.ljomaVideo = 'true';
  video.src = url;
  videoPool()?.appendChild(video);
  video.load();
  videos.set(url, video);
  return video;
}

export function videoFor(url: string | null | undefined): HTMLVideoElement | null {
  if (!url) return null;
  return videos.get(url) ?? null;
}

export function forgetVideo(url: string): void {
  const video = videos.get(url);
  videos.delete(url);
  if (video) {
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
  }
}

/** True when the element has a frame to draw. */
export function videoReady(video: HTMLVideoElement | null): video is HTMLVideoElement {
  return Boolean(video && video.readyState >= 2 && video.videoWidth > 0);
}

/**
 * Aligns the element with the master clock.
 * Paused: exact seek. Playing: let it run and correct audio-clock drift.
 */
export function syncVideo(
  url: string | null | undefined,
  time: number,
  playing: boolean,
  offset = 0,
  muted = true,
): void {
  const video = ensureVideo(url);
  if (!video) return;
  video.muted = muted;
  if (!Number.isFinite(video.duration) || video.duration <= 0) return;
  const target = ((time + offset) % video.duration + video.duration) % video.duration;
  if (playing) {
    if (video.paused) void video.play().catch(() => undefined);
    if (Math.abs(video.currentTime - target) > 0.28) video.currentTime = target;
    return;
  }
  if (!video.paused) video.pause();
  if (Math.abs(video.currentTime - target) > 0.045) video.currentTime = target;
}
