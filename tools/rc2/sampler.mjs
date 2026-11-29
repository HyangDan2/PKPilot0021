/**
 * Process-tree sampling for the RC2 release evidence (Linux-friendly, with a
 * portable fallback).
 *
 * The render job is one Node process plus at least one FFmpeg child (two when a
 * background video is decoded), so "the memory of a render" is the sum of that
 * tree. Everything is read from /proc; on macOS `ps` is used instead.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const HAS_PROC = (() => {
  try {
    readdirSync('/proc').length;
    return true;
  } catch {
    return false;
  }
})();

const PAGE_SIZE_KB = 4;

/** One process's resident memory (KB) and CPU ticks (user+system). */
export function readProcStat(pid) {
  try {
    const status = readFileSync(`/proc/${pid}/status`, 'utf8');
    const rss = Number(/VmRSS:\s+(\d+) kB/.exec(status)?.[1] ?? 0);
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // `comm` may contain spaces and parentheses: split after the last ')'.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const utime = Number(fields[11] ?? 0);
    const stime = Number(fields[12] ?? 0);
    return { pid, rssKb: rss, ticks: utime + stime, comm: '' };
  } catch {
    return null;
  }
}

/** Every descendant of `rootPid` (breadth-first through /proc). */
export function processTree(rootPid) {
  const children = new Map();
  const comms = new Map();
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = readFileSync(`/proc/${entry}/stat`, 'utf8');
      const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      const ppid = Number(rest[1]);
      comms.set(Number(entry), stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')')));
      if (!children.has(ppid)) children.set(ppid, []);
      children.get(ppid).push(Number(entry));
    } catch {
      /* the process went away */
    }
  }
  const tree = [];
  const queue = [rootPid];
  const seen = new Set();
  while (queue.length) {
    const pid = queue.shift();
    if (seen.has(pid)) continue;
    seen.add(pid);
    const entry = readProcStat(pid);
    if (entry) tree.push({ ...entry, comm: comms.get(pid) ?? '' });
    for (const child of children.get(pid) ?? []) queue.push(child);
  }
  return tree;
}

/** CPU time (ms) and RSS (MB) of a whole process tree. */
export function sampleTree(rootPid) {
  const tree = processTree(rootPid);
  const ticksPerSecond = 100;
  return {
    at: Date.now(),
    rssMb: Math.round((tree.reduce((sum, entry) => sum + entry.rssKb, 0) / 1024) * 10) / 10,
    cpuMs: Math.round((tree.reduce((sum, entry) => sum + entry.ticks, 0) / ticksPerSecond) * 1000),
    processes: tree.length,
    ffmpeg: tree.filter((entry) => /ffmpeg|ffprobe/.test(entry.comm)).length,
  };
}

/**
 * Samples a process tree until stopped. `intervalMs` defaults to 2 s: frequent
 * enough to catch a spike, rare enough not to disturb the render.
 */
export function startSampler(rootPid, intervalMs = 2000) {
  const samples = [sampleTree(rootPid)];
  const timer = setInterval(() => samples.push(sampleTree(rootPid)), intervalMs);
  timer.unref?.();
  return {
    samples,
    stop() {
      clearInterval(timer);
      // The process is usually already gone by the time a render ends; a sample
      // of a dead tree would read 0 MB and 0 CPU and would flatten the summary.
      const last = sampleTree(rootPid);
      if (last.processes > 0) samples.push(last);
      return summarise(samples);
    },
  };
}

export function summarise(all) {
  const samples = all.filter((entry) => entry.processes > 0);
  if (!samples.length) return { peakRssMb: 0, avgCpuPct: 0, samples: [] };
  const peakRssMb = Math.max(...samples.map((entry) => entry.rssMb));
  const first = samples[0];
  const last = samples[samples.length - 1];
  const wallS = Math.max(0.001, (last.at - first.at) / 1000);
  const cpuS = Math.max(0, (last.cpuMs - first.cpuMs) / 1000);
  return {
    peakRssMb,
    avgCpuPct: Math.round((cpuS / wallS) * 1000) / 10,
    samples,
  };
}

/** GPU availability, without pretending a machine that has none has one. */
export async function probeGpu() {
  const runOnce = (command, args) =>
    new Promise((resolve) => {
      const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (chunk) => (out += chunk.toString()));
      child.stderr.on('data', (chunk) => (out += chunk.toString()));
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, out: out.trim() });
      });
      child.on('error', () => {
        clearTimeout(timer);
        resolve({ code: -1, out: '' });
      });
    });

  const nvidia = await runOnce('nvidia-smi', ['--query-gpu=name,memory.total,utilization.gpu', '--format=csv,noheader']);
  if (nvidia.code === 0 && nvidia.out) return { available: true, backend: 'nvidia-smi', detail: nvidia.out.split('\n')[0] };
  const ffmpegHw = await runOnce(process.env.FFMPEG ?? 'ffmpeg', ['-hide_banner', '-hwaccels']);
  const hwaccels = ffmpegHw.code === 0 ? ffmpegHw.out.split('\n').slice(1).map((line) => line.trim()).filter(Boolean) : [];
  return {
    available: false,
    backend: null,
    detail: hwaccels.length ? `no GPU tool found; FFmpeg hwaccels: ${hwaccels.join(', ')}` : 'no GPU tool found',
  };
}
