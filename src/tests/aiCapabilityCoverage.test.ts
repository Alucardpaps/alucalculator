/**
 * The AeGiS capability index must cover every entry of every registry. When someone
 * adds a calculator, Flow node, module, 2D command, block, Part Studio feature or FEA
 * analysis type without a capability record, this test fails.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';
import { buildCapabilityIndex, type Capability } from '@/lib/ai/capabilities';
import { CAD2D_FAMILIES, PART_FEATURES, FEA_TYPES } from '@/lib/ai/capabilities/sources';
import { UDA_MANIFESTS } from '@/lib/ai/capabilities/manifests';
import { CANONICAL_TOOLS } from '@/data/canonicalInventory';
import { listNodes } from '@/flow/nodes/Registry';
import { CALCULATOR_REGISTRY } from '@/calculators/registry';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import { MODULE_REGISTRY } from '@/config/modules';
import { DYNAMIC_BLOCKS } from '@/cad/blocks/dynamic/registry';

const SRC = path.resolve(__dirname, '..');
let caps: Capability[] = [];
let ids = new Set<string>();

function findManifests(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) out.push(...findManifests(p));
    else if (e === 'manifest.json') out.push(p);
  }
  return out;
}

beforeAll(async () => {
  caps = await buildCapabilityIndex();
  ids = new Set(caps.map((c) => c.id));
}, 60000);

describe('AeGiS capability registry coverage', () => {
  it('covers every canonical tool page', () => {
    const missing = CANONICAL_TOOLS.filter((t) => !ids.has(`tool:${t.id}`)).map((t) => t.id);
    expect(missing).toEqual([]);
  });

  it('covers every Flow node with its typed ports', () => {
    for (const n of listNodes()) {
      const c = caps.find((x) => x.id === `flow:${n.id}`);
      expect(c, n.id).toBeDefined();
      expect(c!.inputs.map((i) => i.name)).toEqual(n.inputs.map((p) => p.id));
      expect(c!.inputs.every((i) => !!i.port)).toBe(true);
    }
  });

  it('covers every V1 and V2 calculator', () => {
    const all = new Set([...Object.keys(CALCULATOR_REGISTRY), ...Object.keys(CALCULATOR_REGISTRY_V2)]);
    const missing = [...all].filter((id) => !ids.has(`calc:${id}`));
    expect(missing).toEqual([]);
  });

  it('covers every UDA manifest on disk', () => {
    const onDisk = findManifests(path.join(SRC, 'modules')).map((p) => JSON.parse(readFileSync(p, 'utf8')) as { id: string; type: string });
    expect(UDA_MANIFESTS.length).toBe(onDisk.length);
    const missing = onDisk.filter((m) => !ids.has(`module:${m.type}`)).map((m) => m.id);
    expect(missing).toEqual([]);
  });

  it('covers every OS window module', () => {
    const missing = Object.keys(MODULE_REGISTRY).filter((k) => !ids.has(`os:${k}`));
    expect(missing).toEqual([]);
  });

  it('covers every 2D CAD command id', () => {
    const src = readFileSync(path.join(SRC, 'cad/commands/CommandProcessor.ts'), 'utf8');
    const block = src.slice(src.indexOf('export const COMMAND_ALIASES'), src.indexOf('};', src.indexOf('export const COMMAND_ALIASES')));
    const commands = new Set([...block.matchAll(/:\s*'([A-Z0-9_]+)'/g)].map((m) => m[1]));
    expect(commands.size).toBeGreaterThan(50);
    const covered = new Set(CAD2D_FAMILIES.flatMap((f) => f.covers));
    expect([...commands].filter((c) => !covered.has(c))).toEqual([]);
  });

  it('covers every 2D dynamic block', () => {
    expect(DYNAMIC_BLOCKS.filter((b) => !ids.has(`block:${b.id}`)).map((b) => b.id)).toEqual([]);
  });

  it('covers every Part Studio feature kind', () => {
    const src = readFileSync(path.join(SRC, 'cad/part/features.ts'), 'utf8');
    const kinds = [...src.matchAll(/export interface \w+Feature \{\s*\n\s*(?:\/\*\*[^]*?\*\/\s*)?(?:id: string;\s*)?type: '(\w+)'/g)].map((m) => m[1]);
    const direct = [...src.matchAll(/^\s+type: '(\w+)';/gm)].map((m) => m[1]);
    const all = new Set([...kinds, ...direct]);
    expect(all.size).toBeGreaterThan(20);
    expect([...all].filter((k) => !PART_FEATURES[k])).toEqual([]);
  });

  it('covers every FEA analysis type', () => {
    const src = readFileSync(path.join(SRC, 'design-studio/analysis/AnalysisWorkspace.tsx'), 'utf8');
    const line = src.match(/export type AnalysisType = ([^;]+);/)![1];
    const types = [...line.matchAll(/'([\w-]+)'/g)].map((m) => m[1]);
    expect(types.filter((t) => !FEA_TYPES[t])).toEqual([]);
  });

  it('every capability is complete and invocable', () => {
    for (const c of caps) {
      expect(c.title.en, c.id).toBeTruthy();
      expect(c.title.tr, c.id).toBeTruthy();
      expect(c.keywords.length + c.title.en.length, c.id).toBeGreaterThan(0);
      expect(c.invoke.tool, c.id).toBeTruthy();
      if (c.computes) expect(c.inputs.every((i) => typeof i.unit === 'string'), c.id).toBe(true);
    }
    expect(caps.filter((c) => c.computes).length).toBeGreaterThan(100);
  });
});
