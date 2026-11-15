import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FlowEngine } from '@/flow/engine/ExecutionEngine';
import { NODE_REGISTRY } from '@/flow/nodes/Registry';
import {
  GUIDE_2D,
  GUIDE_3D,
  GUIDE_FLOW,
  GUIDE_STRINGS,
  ERRATA_FLOW_TEXT,
  getTabMarkdown,
  getTabPromptText,
  type GuideTabId,
} from '@/design-studio/v2/aiGuide/aiGuideData';

const LANGS = ['tr', 'de', 'es', 'fr', 'it', 'pt', 'ru', 'zh', 'ja', 'ko', 'ar'];

describe('AI guide: Flow examples run on the real engine', () => {
  GUIDE_FLOW.examples.forEach((ex, i) => {
    it(`example ${i + 1} (${ex.title.en}) executes without errors`, () => {
      const out = ex.output as { nodes: any[]; edges: any[] };
      const engine = new FlowEngine(out.nodes, out.edges, NODE_REGISTRY);
      const result = engine.execute({ full: true });
      const errs = [...result.errors.entries()].filter(([, list]) => list.length > 0);
      expect(errs).toEqual([]);
      expect(result.success).toBe(true);
    });
  });

  it('every schemaId and port mentioned in the verified catalog is registered', () => {
    const ids = new Set(ERRATA_FLOW_TEXT.match(/\b(?:input-constant[\w-]*|mech-[\w-]+|geom-[\w-]+|val-[\w-]+|export-[\w-]+)\b/g));
    expect(ids.size).toBeGreaterThan(20);
    // geom-rhs / geom-chs / beam-deflection are quoted as the WRONG ids the built-in prompt uses
    const quotedWrong = new Set(['geom-rhs', 'geom-chs']);
    const unknown = [...ids].filter((id) => !quotedWrong.has(id) && !NODE_REGISTRY.has(id));
    expect(unknown).toEqual([]);
  });
});

describe('AI guide: 2D examples follow the kernel schema', () => {
  const ALLOWED = new Set(['LINE', 'CIRCLE', 'ARC', 'RECTANGLE', 'POLYLINE', 'DIMENSION', 'TEXT']);
  GUIDE_2D.examples.forEach((ex, i) => {
    it(`example ${i + 1} (${ex.title.en}) has valid entities`, () => {
      const d = ex.output as { entities: any[] };
      expect(d.entities.length).toBeGreaterThan(3);
      expect(d.entities.length).toBeLessThan(60);
      const ids = new Set<string>();
      for (const e of d.entities) {
        expect(ids.has(e.id)).toBe(false);
        ids.add(e.id);
        expect(ALLOWED.has(e.geometry.type)).toBe(true);
        if (e.geometry.type === 'ARC') {
          expect(Math.abs(e.geometry.endAngle - e.geometry.startAngle)).toBeLessThanOrEqual(2 * Math.PI + 1e-6);
          expect(e.geometry.radius).toBeGreaterThan(0);
        }
        if (e.geometry.type === 'CIRCLE') expect(e.geometry.radius).toBeGreaterThan(0);
        if (e.geometry.type === 'DIMENSION') {
          expect(typeof e.geometry.value).toBe('number');
          expect(e.geometry.textPoint).toBeTruthy();
        }
      }
    });
  });
});

describe('AI guide: 3D examples', () => {
  const KINDS = new Set(['box', 'plate', 'cylinder', 'tube', 'L-bracket', 'keyway-shaft', 'gear-blank', 'pulley', 'bearing-race', 'profile']);
  GUIDE_3D.examples.forEach((ex, i) => {
    it(`example ${i + 1} (${ex.title.en}) uses known kinds and grounded positions`, () => {
      const o = ex.output as any;
      const parts = o.isAssembly ? o.parts : [o];
      expect(parts.length).toBeGreaterThan(0);
      for (const p of parts) {
        expect(KINDS.has(p.kind)).toBe(true);
        if (o.isAssembly) expect(p.position.y - (p.params.height ?? p.params.length) / 2).toBeGreaterThanOrEqual(-1e-6);
      }
    });
  });
});

describe('AI guide: exports and translations', () => {
  (['3d', '2d', 'flow', 'axioms', 'examples'] as GuideTabId[]).forEach((tab) => {
    it(`tab ${tab} has a prompt and a markdown export`, () => {
      expect(getTabPromptText(tab).length).toBeGreaterThan(200);
      const md = getTabMarkdown(tab);
      expect(md).toContain('How to use AI design in 3 steps');
      expect(md.length).toBeGreaterThan(500);
    });
  });

  it('every human-facing guide string exists in all 11 translations', () => {
    const table = JSON.parse(readFileSync(join(__dirname, '..', 'locales', 't12table.json'), 'utf8')) as Record<string, Record<string, string>>;
    const missing: string[] = [];
    for (const { en } of GUIDE_STRINGS) {
      const row = table[en];
      if (!row || LANGS.some((l) => !row[l])) missing.push(en);
    }
    expect(missing).toEqual([]);
  });
});
