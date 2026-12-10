#!/usr/bin/env node
/**
 * `ljoma-companion` — one binary for the local rendering server and the CLI.
 *
 *   ljoma-companion serve                      start the Studio companion
 *   ljoma-companion capabilities               print what this machine can encode
 *   ljoma-companion render  --project p.ljoma.json --media ./songs --out ./out [--preset …]
 *   ljoma-companion still   --project p.ljoma.json --media ./songs --time 12 --out frame.png
 */

import { existsSync, readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { defaultConfig, isWritableOutputPath } from './config';
import { buildEnvironment, estimateOutputBytes, EXPORT_PRESETS, mixProjectToWav, normalizeSettings, renderStillFile, RenderError, RenderRunner, type ExportPresetId, type ExportSettings } from './render';
import { parseProject } from '../../src/core/project/types';
import { buildTimeline } from '../../src/core/audio/timeline';
import { startServer } from './server';
import { makeFixture } from './fixture';
import { detectCapabilities, resolveTools } from './ffmpeg';

function arg(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith('--')) return process.argv[index + 1];
  const inline = process.argv.find((entry) => entry.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : fallback;
}

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function usage(): void {
  const presets = EXPORT_PRESETS.map((preset) => `    ${preset.id.padEnd(18)} ${preset.note}`).join('\n');
  process.stdout.write(`SONALUX Rendering Companion

  ljoma-companion serve [--port 8765] [--host 127.0.0.1]
  ljoma-companion capabilities
  ljoma-companion render --project <x.ljoma.json> --media <dir> --out <dir> [options]
  ljoma-companion still  --project <x.ljoma.json> --media <dir> --time <sec> --out <file.png>
  ljoma-companion fixture --out <dir> [--tracks 3] [--seconds 30] [--template nott]
  ljoma-companion mix --project <x.ljoma.json> --media <dir> --out <mix.wav>
    (render also takes --from <sec> --to <sec> --mix <mix.wav> for segmented runs)

render options
  --preset <id>        ${EXPORT_PRESETS.map((preset) => preset.id).join(' | ')}
  --width <px> --height <px> --fps <24|30|60>
  --quality <high|standard|small>
  --encoder <auto|libx264|h264_videotoolbox|h264_nvenc|h264_qsv|h264_amf>
  --fit <fit|fill|crop>
  --name <file name>   output file name without .mp4
  --package            also write thumbnail/description/chapters/project.json
  --thumbnail <sec>    thumbnail timestamp
  --description <text> description text for the package
  --copyright <text>   credits line for the package

presets
${presets}
`);
}

function loadProject(path: string) {
  if (!existsSync(path)) throw new RenderError(`project not found: ${path}`, 'bad-project');
  const report = parseProject(readFileSync(path, 'utf8'));
  if (!report.project) throw new RenderError(`project rejected: ${report.error}`, 'bad-project');
  return report.project;
}

async function main(): Promise<number> {
  const [command = 'serve'] = process.argv.slice(2).filter((entry) => !entry.startsWith('-'));

  if (command === 'help' || flag('help')) {
    usage();
    return 0;
  }

  if (command === 'fixture') {
    const outDir = resolve(arg('out') ?? 'fixtures');
    const config = defaultConfig();
    const tools = await resolveTools(config);
    if (!tools.ffmpeg) throw new RenderError('FFmpeg was not found', 'ffmpeg-missing');
    const result = await makeFixture({
      outDir,
      tracks: Number(arg('tracks', '3')),
      seconds: Number(arg('seconds', '30')),
      ffmpeg: tools.ffmpeg,
      templateId: arg('template', 'nott'),
      crossfade: Number(arg('crossfade', '2.5')),
      aspect: (arg('aspect', '16:9') as '16:9' | '9:16' | '1:1'),
    });
    process.stdout.write(
      JSON.stringify(
        {
          project: result.projectPath,
          media: result.mediaDirectory,
          tracks: result.project.tracks.length,
          durationSeconds: result.durationSeconds,
          files: result.files.length,
        },
        null,
        2,
      ) + '\n',
    );
    return 0;
  }

  if (command === 'mix') {
    const projectPath = arg('project');
    const media = arg('media');
    if (!projectPath || !media) {
      usage();
      return 2;
    }
    const config = defaultConfig();
    const env = await buildEnvironment(config);
    const result = await mixProjectToWav(env, {
      project: loadProject(resolve(projectPath)),
      mediaDirectory: resolve(media),
      outPath: resolve(arg('out') ?? 'mix.wav'),
      fromSeconds: arg('from') ? Number(arg('from')) : 0,
      toSeconds: arg('to') ? Number(arg('to')) : undefined,
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }

  if (command === 'capabilities') {
    const config = defaultConfig();
    const tools = await resolveTools(config);
    if (!tools.ffmpeg) {
      process.stderr.write('FFmpeg was not found. Install it or set FFMPEG=/path/to/ffmpeg.\n');
      return 2;
    }
    const report = await detectCapabilities(tools);
    process.stdout.write(
      JSON.stringify(
        {
          platform: report.platform,
          tools: report.tools,
          hwaccels: report.hwaccels,
          encoders: report.encoders,
          preferred: report.preferred,
        },
        null,
        2,
      ) + '\n',
    );
    return 0;
  }

  if (command === 'serve') {
    const config = defaultConfig({ port: Number(arg('port', '8765')), host: arg('host', '127.0.0.1') });
    const server = await startServer({ config, onLog: (line) => process.stdout.write(`${line}\n`) });
    process.stdout.write(`\npair token: ${config.token}\n`);
    process.stdout.write(`studio URL: http://127.0.0.1:5177/  (add ?companion=http://127.0.0.1:${server.port})\n`);
    const shutdown = async () => {
      await server.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return new Promise<number>(() => undefined);
  }

  if (command === 'render' || command === 'still') {
    const projectPath = arg('project');
    const media = arg('media');
    if (!projectPath || !media) {
      usage();
      return 2;
    }
    const project = loadProject(resolve(projectPath));
    const config = defaultConfig();
    const env = await buildEnvironment(config);

    if (command === 'still') {
      const out = arg('out') ?? 'still.png';
      const time = Number(arg('time', '0'));
      const width = Number(arg('width', '1920'));
      const height = Number(arg('height', '1080'));
      const result = await renderStillFile(env, {
        project,
        mediaDirectory: resolve(media),
        time,
        width,
        height,
        policy: (arg('fit', 'fit') as 'fit' | 'fill' | 'crop'),
        outPath: resolve(out),
        format: out.endsWith('.jpg') || out.endsWith('.jpeg') ? 'jpeg' : 'png',
      });
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return 0;
    }

    const preset = (arg('preset', 'youtube-standard') as ExportPresetId);
    const spec = EXPORT_PRESETS.find((entry) => entry.id === preset) ?? EXPORT_PRESETS[0];
    const outDir = arg('out') ?? '';
    const settings: ExportSettings = normalizeSettings({
      outputDirectory: isAbsolute(outDir) ? outDir : resolve(outDir),
      fileName: arg('name') ?? (project.name.replace(/[^\w\-가-힣 ]+/g, '').trim() || 'ljoma-export'),
      preset: spec.id,
      width: Number(arg('width', String(spec.width))),
      height: Number(arg('height', String(spec.height))),
      fps: Number(arg('fps', String(spec.fps))),
      quality: (arg('quality', 'standard') as ExportSettings['quality']),
      encoder: (arg('encoder', 'auto') as ExportSettings['encoder']),
      aspectPolicy: (arg('fit', 'fit') as ExportSettings['aspectPolicy']),
      youtubePackage: flag('package'),
      thumbnailTime: arg('thumbnail') ? Number(arg('thumbnail')) : null,
      description: arg('description', '') ?? '',
      copyright: arg('copyright', '') ?? '',
      segment: arg('from') && arg('to') ? { startSeconds: Number(arg('from')), endSeconds: Number(arg('to')) } : null,
      mixPath: arg('mix') ? resolve(arg('mix')!) : null,
      mixFrom: arg('mix-from') ? Number(arg('mix-from')) : 0,
    });
    const outputCheck = isWritableOutputPath(settings.outputDirectory, config);
    if (!outputCheck.ok) throw new RenderError(outputCheck.reason ?? 'output directory refused', 'bad-output');
    settings.outputDirectory = outputCheck.path!;
    await mkdir(settings.outputDirectory, { recursive: true });

    const timeline = buildTimeline(project.tracks);
    process.stderr.write(`project ${project.name}: ${timeline.clips.length} tracks, ${(timeline.total / 60).toFixed(2)} min\n`);
    process.stderr.write(
      `output ${settings.width}x${settings.height} @ ${settings.fps}fps, ${settings.quality}, encoder ${settings.encoder}, estimate ${(
        estimateOutputBytes(timeline.total, settings.width, settings.height, settings.fps, settings.quality) /
        (1024 * 1024)
      ).toFixed(1)} MB\n`,
    );

    const runner = new RenderRunner(env);
    let lastLine = 0;
    const result = await runner.run(
      { project, mediaDirectory: resolve(media), settings },
      {
        jobId: `cli-${Date.now().toString(36)}`,
        onProgress: (progress) => {
          const now = Date.now();
          if (now - lastLine < 1000 && !['completed', 'failed', 'cancelled'].includes(progress.phase)) return;
          lastLine = now;
          const pct = progress.framesTotal ? ((progress.framesDone / progress.framesTotal) * 100).toFixed(1) : '0.0';
          process.stderr.write(
            `[${progress.phase}] ${pct}% ${progress.framesDone}/${progress.framesTotal} ${progress.fps}fps ${(progress.outputBytes / 1048576).toFixed(1)}MB ${progress.message}\n`,
          );
        },
      },
    );
    process.stdout.write(
      JSON.stringify(
        {
          phase: result.phase,
          outputPath: result.outputPath,
          frames: result.frames,
          durationSeconds: result.durationSeconds,
          totalMs: result.totalMs,
          peakMemoryMb: result.peakMemoryMb,
          cpuMs: result.cpuMs,
          encoder: result.encoder,
          video: result.video,
          fallbacks: result.fallbacks,
          warnings: result.warnings,
          verify: result.verify && { ok: result.verify.ok, problems: result.verify.problems, video: result.verify.video, audio: result.verify.audio, duration: result.verify.duration, avDurationDiff: result.verify.avDurationDiff, faststart: result.verify.faststart },
          package: result.package && { directory: result.package.directory, files: result.package.files, chapters: result.package.chapters },
          error: result.error,
        },
        null,
        2,
      ) + '\n',
    );
    return result.phase === 'completed' ? 0 : 1;
  }

  usage();
  return 2;
}

main()
  .then((code) => {
    if (code !== 0) process.exitCode = code;
  })
  .catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`error: ${message}\n`);
    process.exitCode = 1;
  });

