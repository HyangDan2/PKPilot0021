/**
 * Video background registry (B-08, revised in RC2).
 *
 * One HTMLVideoElement per source URL, kept muted and inline so autoplay is
 * allowed. The preview seeks it to the moment `videoSampleAt` names — the same
 * function the offline renderer uses — so trim, playback rate and looping look
 * the same in the editor and in the exported file.
 */

import { playbackRateOf, videoSampleAt } from './videoTiming';
import type { BackgroundVideoData } from '../scene/types';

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
 * Paused: exact seek. Playing: let it run at the layer's rate and correct drift.
 *
 * The seek aims a few milliseconds *inside* the frame rather than exactly on its
 * boundary: a browser asks for the frame that contains the timestamp, and a
 * boundary sits on two frames at once (measured: seeking to 0.400 s on a 30 fps
 * clip displayed frame 0.367, one frame behind the renderer).
 */
const SEEK_INSIDE_FRAME = 0.008;

export function syncVideo(
  url: string | null | undefined,
  time: number,
  playing: boolean,
  layerStart: number,
  data: BackgroundVideoData,
): void {
  const video = ensureVideo(url);
  if (!video) return;
  video.muted = data.muted !== false;
  if (!Number.isFinite(video.duration) || video.duration <= 0) return;
  const sample = videoSampleAt(data, time, layerStart, video.duration);
  if (!sample.active) return;
  const rate = playbackRateOf(data);
  if (Math.abs(video.playbackRate - rate) > 1e-3) video.playbackRate = rate;
  const target = Math.min(Math.max(0, video.duration - 0.001), sample.sourceTime + SEEK_INSIDE_FRAME);
  if (playing) {
    if (video.paused) void video.play().catch(() => undefined);
    if (Math.abs(video.currentTime - target) > 0.28) video.currentTime = target;
    return;
  }
  if (!video.paused) video.pause();
  if (Math.abs(video.currentTime - target) > 0.045) video.currentTime = target;
}
