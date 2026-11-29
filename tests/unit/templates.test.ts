import { describe, expect, it } from 'vitest';
import { createProject } from '../../src/core/project/types';
import {
  CUSTOM_TEMPLATE_KEY,
  TEMPLATES,
  applyCustomTemplate,
  applyTemplate,
  customTemplateFromProject,
  exportCustomTemplates,
  importCustomTemplates,
  loadCustomTemplates,
  saveCustomTemplates,
  templateById,
} from '../../src/core/scene/templates';
import { VISUALIZER_LABELS } from '../../src/core/scene/types';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  get length(): number {
    return this.map.size;
  }
}

const asStorage = (storage: MemoryStorage) => storage as unknown as Storage;

describe('built-in templates', () => {
  it('ships the eight requested moods', () => {
    expect(TEMPLATES).toHaveLength(8);
    expect(TEMPLATES.map((template) => template.name)).toEqual([
      'NÓTT',
      'REGN',
      'DRAUMR',
      'AURORA',
      'NEON',
      'KYRR',
      'MÓÐA',
      'STJARNA',
    ]);
  });

  it('applies every template to a full scene without losing layers', () => {
    for (const template of TEMPLATES) {
      const project = createProject('T', '16:9');
      const result = applyTemplate(project, template);
      expect(result.layers).toHaveLength(5);
      expect(result.templateId).toBe(template.id);
      expect(result.effects.seed).toBe(template.seed);
      const visualizer = result.layers.find((layer) => layer.type === 'visualizer');
      expect(visualizer?.type).toBe('visualizer');
      if (visualizer?.type === 'visualizer') {
        expect(VISUALIZER_LABELS[visualizer.data.preset]).toBeTruthy();
        expect(visualizer.data.color1).toBe(template.visualizer.color1);
      }
      const text = result.layers.find((layer) => layer.type === 'text');
      expect(text?.transform.x).toBeGreaterThanOrEqual(0);
      expect(text?.transform.x).toBeLessThanOrEqual(1);
    }
  });

  it('is deterministic: the same template applied twice gives the same scene', () => {
    const project = createProject('T', '16:9');
    const template = templateById('neon')!;
    const a = applyTemplate(project, template);
    const b = applyTemplate(project, template);
    expect(JSON.stringify({ ...b, layers: b.layers.map(stripIds) })).toBe(
      JSON.stringify({ ...a, layers: a.layers.map(stripIds) }),
    );
  });

  it('sets each template’s signature effect and visualizer', () => {
    const project = createProject('T', '16:9');
    const aurora = applyTemplate(project, templateById('aurora')!);
    const auroraViz = aurora.layers.find((layer) => layer.type === 'visualizer');
    expect(auroraViz?.type === 'visualizer' && auroraViz.data.preset).toBe('orbit');
    expect(aurora.effects.glow.enabled).toBe(true);

    const star = applyTemplate(project, templateById('stjarna')!);
    expect(star.effects.snow.enabled).toBe(true);
    expect(star.effects.particles.enabled).toBe(true);
    expect(star.effects.seed).toBe(808);

    const moda = applyTemplate(project, templateById('moda')!);
    expect(moda.effects.grain.amount).toBeCloseTo(0.34, 5);
    expect(moda.effects.kenBurns.enabled).toBe(true);

    const kyrr = applyTemplate(project, templateById('kyrr')!);
    const lyrics = kyrr.layers.find((layer) => layer.type === 'lyrics');
    expect(lyrics?.type === 'lyrics' && lyrics.data.contextLines).toBe(2);
  });

  it('gives NÓTT an intro fade on the title', () => {
    const result = applyTemplate(createProject('T', '16:9'), templateById('nott')!);
    const text = result.layers.find((layer) => layer.type === 'text');
    expect(text?.animation?.opacity).toHaveLength(2);
    expect(text?.animation?.opacity?.[0].value).toBe(0);
    expect(text?.animation?.opacity?.[1].value).toBe(1);
  });
});

describe('custom templates', () => {
  it('snapshots the project and re-applies it', () => {
    const project = createProject('Mine');
    project.effects = { ...project.effects, seed: 77 };
    const template = customTemplateFromProject('My Look', project);
    expect(template.layers).toHaveLength(5);
    expect(template.effects.seed).toBe(77);
    const applied = applyCustomTemplate(project, template);
    expect(applied.effects.seed).toBe(77);
    expect(applied.layers.map((layer) => layer.type)).toEqual(project.layers.map((layer) => layer.type));
  });

  it('persists to storage and loads back', () => {
    const storage = new MemoryStorage();
    const project = createProject('Mine');
    const template = customTemplateFromProject('Saved', project);
    expect(saveCustomTemplates([template], asStorage(storage))).toBe(true);
    expect(storage.getItem(CUSTOM_TEMPLATE_KEY)).toContain('Saved');
    const loaded = loadCustomTemplates(asStorage(storage));
    expect(loaded).toHaveLength(1);
    expect(loaded[0].name).toBe('Saved');
  });

  it('exports JSON and imports it back, rejecting garbage', () => {
    const project = createProject('Mine');
    const template = customTemplateFromProject('Portable', project);
    const json = exportCustomTemplates([template]);
    const imported = importCustomTemplates(json);
    expect(imported.error).toBeUndefined();
    expect(imported.templates).toHaveLength(1);
    expect(imported.templates[0].name).toBe('Portable');
    expect(importCustomTemplates('nope').error).toBe('JSON을 읽지 못했습니다');
    expect(importCustomTemplates('{"templates":[]}').error).toBe('템플릿이 없습니다');
  });

  it('ignores corrupt entries in storage', () => {
    const storage = new MemoryStorage();
    storage.setItem(CUSTOM_TEMPLATE_KEY, JSON.stringify([{ nope: true }, null, { schemaVersion: 1, name: 'ok', layers: [] }]));
    const loaded = loadCustomTemplates(asStorage(storage));
    expect(loaded).toHaveLength(1);
    expect(loaded[0].name).toBe('ok');
  });
});

function stripIds(layer: unknown): Record<string, unknown> {
  const clone = JSON.parse(JSON.stringify(layer)) as Record<string, unknown>;
  delete clone.id;
  const animation = clone.animation as Record<string, Array<{ id?: string }>> | undefined;
  if (animation) {
    for (const frames of Object.values(animation)) for (const frame of frames) delete frame.id;
  }
  return clone;
}
