import { describe, expect, it } from 'vitest';
import { createBackgroundVideoLayer, createDefaultLayers } from '../../src/core/scene/defaults';
import { compOf } from '../../src/core/scene/defaults';
import { createProject, parseProject, serializeProject, PROJECT_SCHEMA_VERSION } from '../../src/core/project/types';
import { CURRENT_SCHEMA_VERSION, migrateProject, repairEffects } from '../../src/core/project/migrations';
import { upsertKeyframe } from '../../src/core/scene/animation';

function legacyProject(): Record<string, unknown> {
  const layers = createDefaultLayers('16:9').map((layer) => {
    const clone = JSON.parse(JSON.stringify(layer)) as Record<string, unknown>;
    delete clone.animation;
    if (clone.type === 'visualizer') {
      const data = clone.data as Record<string, unknown>;
      delete data.style;
      delete data.barCount;
      delete data.glowColor;
      delete data.gradientAngle;
    }
    if (clone.type === 'text') {
      const data = clone.data as Record<string, unknown>;
      delete data.box;
      delete data.outlineColor;
      delete data.uppercase;
    }
    if (clone.type === 'lyrics') {
      const data = clone.data as Record<string, unknown>;
      delete data.transition;
      delete data.box;
    }
    return clone;
  });
  return {
    schemaVersion: 1,
    id: 'legacy-1',
    name: 'Phase A Project',
    aspect: '16:9',
    fps: 30,
    normalize: false,
    tracks: [],
    layers,
    createdAt: 1,
    updatedAt: 2,
  };
}

describe('schema versioning', () => {
  it('reports the current schema as 4', () => {
    expect(PROJECT_SCHEMA_VERSION).toBe(4);
    expect(CURRENT_SCHEMA_VERSION).toBe(4);
  });

  it('migrates a v1 project to the current schema and fills the new defaults', () => {
    const report = parseProject(JSON.stringify(legacyProject()));
    expect(report.project).not.toBeNull();
    const project = report.project!;
    expect(project.schemaVersion).toBe(4);
    expect(report.migratedFrom).toBe(1);
    expect(report.migrations?.some((step) => step.includes('v1 → v2'))).toBe(true);
    expect(report.migrations?.some((step) => step.includes('v2 → v3'))).toBe(true);
    expect(report.migrations?.some((step) => step.includes('v3 → v4'))).toBe(true);
    expect(project.effects.seed).toBeTypeOf('number');
    expect(project.effects.grain.enabled).toBe(false);
    const visualizer = project.layers.find((layer) => layer.type === 'visualizer')!;
    expect(visualizer.animation).toEqual({});
    if (visualizer.type === 'visualizer') {
      expect(visualizer.data.style).toBe('bars');
      expect(visualizer.data.barCount).toBe(72);
      expect(visualizer.data.gradientAngle).toBe(0);
    }
    const lyrics = project.layers.find((layer) => layer.type === 'lyrics')!;
    if (lyrics.type === 'lyrics') {
      expect(lyrics.data.transition).toBe('fade');
      expect(lyrics.data.fallback.length).toBeGreaterThan(0);
    }
    const video = createBackgroundVideoLayer(compOf('16:9'));
    expect(video.data.trimStart).toBe(0);
    expect(video.data.trimEnd).toBe(0);
    expect(video.data.playbackRate).toBe(1);
  });

  it('treats a file without a version as legacy v0', () => {
    const legacy = legacyProject();
    delete legacy.schemaVersion;
    const { project, report } = migrateProject(legacy);
    expect(report.from).toBe(0);
    expect(report.steps[0]).toContain('v0 → v1');
    expect(project?.schemaVersion).toBe(4);
  });

  it('refuses a newer schema instead of half-reading it', () => {
    const report = parseProject('{"schemaVersion":99,"layers":[]}');
    expect(report.project).toBeNull();
    expect(report.error).toContain('unsupported schema version');
  });

  it('repairs a partial effects object without losing known values', () => {
    const effects = repairEffects({ seed: 7, rain: { enabled: true, density: 2 } });
    expect(effects.seed).toBe(7);
    expect(effects.rain.enabled).toBe(true);
    expect(effects.rain.density).toBe(2);
    expect(effects.rain.speed).toBeGreaterThan(0);
    expect(effects.snow).toBeDefined();
  });
});

describe('project round-trip', () => {
  it('keeps effects, keyframes and template id through JSON', () => {
    const project = createProject('Round Trip');
    project.effects = { ...project.effects, seed: 4242, rain: { ...project.effects.rain, enabled: true } };
    project.templateId = 'nott';
    project.layers = project.layers.map((layer) =>
      layer.type === 'text'
        ? { ...layer, animation: upsertKeyframe(undefined, 'opacity', { time: 1, value: 0.4, easing: 'linear' }) }
        : layer,
    );
    const report = parseProject(serializeProject(project));
    expect(report.project).not.toBeNull();
    expect(report.project!.effects.seed).toBe(4242);
    expect(report.project!.effects.rain.enabled).toBe(true);
    expect(report.project!.templateId).toBe('nott');
    const text = report.project!.layers.find((layer) => layer.type === 'text')!;
    expect(text.animation?.opacity?.[0].value).toBe(0.4);
  });

  it('rejects garbage and empty input', () => {
    expect(parseProject('').project).toBeNull();
    expect(parseProject('not json').error).toBe('not valid JSON');
    expect(parseProject('[]').project).toBeNull();
  });
});
