import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  RENDER_MATERIALS, RENDER_MATERIAL_GROUPS, getRenderMaterial, resolvePartAppearance, appearancePatch,
  faceAppearancePatch, clearFaceAppearancePatch, sanitizeAppearance, partStudioPart, FAMILY_DEFAULT_MATERIAL,
  type FaceAppearance, type ProceduralTextureKind,
} from '@/design-studio/rendering/materials/renderMaterialLibrary';
import { resolvePartMaterial } from '@/design-studio/partMaterial';
import { faceRegion, triangleNormal } from '@/design-studio/rendering/materials/faceRegions';
import { partRenderMaterials, buildPhysicalMaterial, sourceTriangle } from '@/design-studio/rendering/materials/buildRenderMaterial';
import { generateHeightField, getSurfaceTextures, withBoxUVs } from '@/design-studio/rendering/materials/proceduralTextures';
import { classifyGpu, shortGpuName } from '@/design-studio/rendering/realism/gpuInfo';
import {
  QUALITY_PRESETS, TIER_PRESET, heuristicSettings, extractJsonObject, validateProposal, applyProposal, presetSettings,
  type SceneStats, type RealismSettings, type SettingsProposal,
} from '@/design-studio/rendering/realism/qualityPresets';
import { generateEnvironmentPixels, environmentRadiance } from '@/design-studio/rendering/render/studioEnvironment';
import { buildProjectFile, stringifyStudioFile, parseStudioFile, type StudioProjectFile } from '@/design-studio/fileio/studioFile';
import type { DesignPart } from '@/design-studio/designStore';

const ids = (x: ReadonlyArray<{ id: string }>) => x.map((m) => m.id);

describe('render material library', () => {
  it('has unique ids and valid physical ranges', () => {
    expect(new Set(ids(RENDER_MATERIALS)).size).toBe(RENDER_MATERIALS.length);
    const groups = new Set(RENDER_MATERIAL_GROUPS.map((g) => g.id));
    for (const m of RENDER_MATERIALS) {
      expect(m.metalness, m.id).toBeGreaterThanOrEqual(0);
      expect(m.metalness, m.id).toBeLessThanOrEqual(1);
      expect(m.roughness, m.id).toBeGreaterThanOrEqual(0);
      expect(m.roughness, m.id).toBeLessThanOrEqual(1);
      expect(m.baseColor, m.id).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(groups.has(m.group), m.id).toBe(true);
    }
  });

  it('engineering material ids resolve with the same family', () => {
    for (const m of RENDER_MATERIALS) {
      if (!m.engineeringMaterialId) continue;
      const spec = resolvePartMaterial({ materialId: m.engineeringMaterialId });
      expect(spec.source, m.id).toBe('materialId');
      if (m.family) expect(spec.family, m.id).toBe(m.family);
    }
  });

  it('contains the required owner set', () => {
    const have = new Set(ids(RENDER_MATERIALS));
    for (const id of ['al-anodised-clear', 'al-brushed', 'ss-brushed', 'steel-mild', 'cast-iron', 'brass', 'copper', 'abs', 'pom', 'nylon', 'rubber', 'glass', 'paint-gloss']) {
      expect(have.has(id), id).toBe(true);
    }
    expect(RENDER_MATERIALS.some((m) => m.group === 'aluminium' && m.id.includes('anodised'))).toBe(true);
  });

  it('resolvePartAppearance: explicit wins, family default, painted fallback, tint rules', () => {
    const ex = resolvePartAppearance({ materialId: 'brass-c360', appearance: { materialId: 'rubber' }, color: '#ff0000' });
    expect(ex.preset.id).toBe('rubber');
    expect(ex.explicit).toBe(true);

    const brass = resolvePartAppearance({ materialId: 'brass-c360' });
    expect(brass.preset.id).toBe(FAMILY_DEFAULT_MATERIAL['copper-brass']);
    expect(brass.explicit).toBe(false);

    const painted = resolvePartAppearance({ color: '#12ab34' });
    expect(painted.preset.id).toBe('paint-gloss');
    expect(painted.tint).toBe('#12ab34');

    // tint ignored for non-tintable presets
    expect(resolvePartAppearance({ appearance: { materialId: 'brass', tint: '#112233' } }).tint).toBeUndefined();
    expect(resolvePartAppearance({ appearance: { materialId: 'abs', tint: '#112233' } }).tint).toBe('#112233');
  });

  it('appearancePatch keeps grade within a family and switches across families', () => {
    const same = appearancePatch({ materialId: 'al-7075-t6' }, 'al-brushed');
    expect(same.appearance.materialId).toBe('al-brushed');
    expect('materialId' in same).toBe(false);

    const other = appearancePatch({ materialId: 'al-6061-t6' }, 'brass');
    expect(other.materialId).toBe('brass-c360');
    expect(other.appearance.materialId).toBe('brass');

    expect(() => appearancePatch({}, 'does-not-exist')).toThrow();
  });

  it('face appearance patches replace by seedTri and clear', () => {
    const f = (seedTri: number, materialId: string): FaceAppearance => ({ seedTri, seedNormal: [0, 0, 1], materialId });
    const part = { appearance: { materialId: 'paint-gloss', faces: [f(0, 'brass'), f(4, 'copper')] } };
    const r = faceAppearancePatch(part, f(0, 'rubber'));
    expect(r.appearance.faces).toHaveLength(2);
    expect(r.appearance.faces!.filter((x) => x.seedTri === 0)).toHaveLength(1);
    expect(r.appearance.faces!.find((x) => x.seedTri === 0)!.materialId).toBe('rubber');

    const one = clearFaceAppearancePatch(part, 4);
    expect(one.appearance!.faces!.map((x) => x.seedTri)).toEqual([0]);
    const all = clearFaceAppearancePatch(part);
    expect(all.appearance!.faces).toBeUndefined();
    expect(all.appearance!.materialId).toBe('paint-gloss');
  });

  it('sanitizeAppearance rejects bad data and keeps valid data', () => {
    expect(sanitizeAppearance({ materialId: 'nope' })).toBeNull();
    expect(sanitizeAppearance(null)).toBeNull();
    expect(sanitizeAppearance('x')).toBeNull();
    expect(sanitizeAppearance({ materialId: 'abs', tint: 'red' })!.tint).toBeUndefined();
    expect(sanitizeAppearance({ materialId: 'abs', tint: '#A0b1C2' })!.tint).toBe('#A0b1C2');
    const out = sanitizeAppearance({
      materialId: 'paint-gloss',
      faces: [
        { seedTri: 3, seedNormal: [0, 1, 0], materialId: 'brass', tint: '#000000' },
        { seedTri: -1, seedNormal: [0, 1, 0], materialId: 'brass' },
        { seedTri: 1.5, seedNormal: [0, 1, 0], materialId: 'brass' },
        { seedTri: 2, seedNormal: [0, 1], materialId: 'brass' },
        { seedTri: 2, seedNormal: [0, 1, NaN], materialId: 'brass' },
        { seedTri: 2, seedNormal: [0, 1, 0], materialId: 'unknown' },
        null, 'junk',
      ],
    })!;
    expect(out.faces).toHaveLength(1);
    expect(out.faces![0].seedTri).toBe(3);
    expect(sanitizeAppearance({ materialId: 'abs', faces: [{ seedTri: 0 }] })!.faces).toBeUndefined();
  });

  it('partStudioPart maps mass material ids', () => {
    expect(partStudioPart({ name: 'X' }, 'alu-6061').materialId).toBe('al-6061-t6');
    const cu = partStudioPart({}, 'copper-c110');
    expect(cu.appearance?.materialId).toBe('copper');
    expect(partStudioPart({ appearance: { materialId: 'abs' } }, 'copper-c110').appearance?.materialId).toBe('abs');
  });
});

describe('faceRegions', () => {
  it('box: a region is exactly one side (2 triangles)', () => {
    const g = new THREE.BoxGeometry(10, 10, 10);
    const r = faceRegion(g, 0)!;
    expect(r).toHaveLength(2);
    const n0 = triangleNormal(g, r[0])!;
    const n1 = triangleNormal(g, r[1])!;
    expect(n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2]).toBeCloseTo(1, 5);
  });

  it('returns null for mismatched expected normal or out-of-range seed', () => {
    const g = new THREE.BoxGeometry(10, 10, 10);
    const n = triangleNormal(g, 0)!;
    expect(faceRegion(g, 0, n)).toHaveLength(2);
    expect(faceRegion(g, 0, [-n[0], -n[1], -n[2]])).toBeNull();
    expect(faceRegion(g, 999)).toBeNull();
    expect(faceRegion(g, -1)).toBeNull();
    expect(triangleNormal(g, 999)).toBeNull();
  });

  it('smooth cylinder side is one region; normals are unit length', () => {
    const g = new THREE.CylinderGeometry(5, 5, 10, 32, 1, true);
    const triCount = g.getIndex()!.count / 3;
    const r = faceRegion(g, 0)!;
    expect(r).toHaveLength(triCount);
    const n = triangleNormal(g, 0)!;
    expect(Math.hypot(n[0], n[1], n[2])).toBeCloseTo(1, 5);
  });
});

describe('buildRenderMaterial', () => {
  it('single material for a plain metal part, with uv', () => {
    const box = new THREE.BoxGeometry(10, 10, 10);
    const r = partRenderMaterials(box, { id: 'p', materialId: 'al-6061-t6' } as never, 10);
    expect(Array.isArray(r.material)).toBe(false);
    const m = r.material as THREE.MeshPhysicalMaterial;
    expect(m.isMeshPhysicalMaterial).toBe(true);
    expect(m.metalness).toBe(1);
    expect(r.geometry.getAttribute('uv')).toBeTruthy();
  });

  it('face override yields 2 materials, full-coverage groups and source-triangle mapping', () => {
    const box = new THREE.BoxGeometry(10, 10, 10);
    const uvBox = withBoxUVs(box, 10);
    const seedNormal = triangleNormal(uvBox, 0)!;
    const r = partRenderMaterials(box, {
      id: 'p',
      appearance: { materialId: 'paint-gloss', faces: [{ seedTri: 0, seedNormal, materialId: 'brass' }] },
    } as never, 10);
    expect(Array.isArray(r.material)).toBe(true);
    expect((r.material as THREE.Material[]).length).toBe(2);
    const g = r.geometry;
    const total = g.groups.reduce((s, x) => s + x.count, 0);
    expect(total).toBe(g.getAttribute('position').count);
    const brassGroup = g.groups.find((x) => x.materialIndex === 1)!;
    expect(brassGroup).toBeTruthy();
    const tris: number[] = [];
    for (let t = brassGroup.start / 3; t < (brassGroup.start + brassGroup.count) / 3; t++) tris.push(sourceTriangle(g, t));
    const expected = faceRegion(uvBox, 0)!;
    expect(tris).toHaveLength(2);
    expect([...tris].sort((a, b) => a - b)).toEqual([...expected].sort((a, b) => a - b));
  });

  it('glass has full transmission', () => {
    const m = buildPhysicalMaterial(getRenderMaterial('glass')!, undefined);
    expect(m.transmission).toBe(1);
  });
});

describe('proceduralTextures', () => {
  const kinds: ProceduralTextureKind[] = ['brushed', 'knurl', 'cast', 'bead', 'orange-peel', 'grain'];
  for (const kind of kinds) {
    it(`height field ${kind} is in range and deterministic`, () => {
      const a = generateHeightField(kind, 64);
      const b = generateHeightField(kind, 64);
      expect(a).toHaveLength(64 * 64);
      for (const v of a) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
      expect(Array.from(a)).toEqual(Array.from(b));
    });
  }

  it('brushed is anisotropic (varies across rows, not along a row)', () => {
    const n = 64;
    const h = generateHeightField('brushed', n);
    const rowMeans: number[] = [];
    let within = 0;
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += h[j * n + i];
      const mean = s / n;
      rowMeans.push(mean);
      let v = 0;
      for (let i = 0; i < n; i++) v += (h[j * n + i] - mean) ** 2;
      within += v / n;
    }
    within /= n;
    const gm = rowMeans.reduce((a, b) => a + b, 0) / n;
    const across = rowMeans.reduce((a, b) => a + (b - gm) ** 2, 0) / n;
    expect(across).toBeGreaterThan(3 * within);
  });

  it('surface textures: none gives null, knurl gives repeat-wrapped data textures', () => {
    expect(getSurfaceTextures('none', 1)).toBeNull();
    const t = getSurfaceTextures('knurl', 1)!;
    expect(t.roughnessMap.wrapS).toBe(THREE.RepeatWrapping);
    expect(t.bumpMap.wrapT).toBe(THREE.RepeatWrapping);
    expect(getSurfaceTextures('knurl', 1)).toBe(t);
  });

  it('withBoxUVs: uv per vertex and cached', () => {
    const box = new THREE.BoxGeometry(10, 10, 10);
    const a = withBoxUVs(box, 10);
    expect(a.getAttribute('uv').count).toBe(a.getAttribute('position').count);
    expect(withBoxUVs(box, 10)).toBe(a);
  });
});

describe('gpuInfo', () => {
  it('classifies known renderer strings', () => {
    const rtx4070 = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 (0x00002786) Direct3D11 vs_5_0 ps_5_0, D3D11)';
    expect(classifyGpu({ renderer: rtx4070 })).toBe('ultra');
    expect(classifyGpu({ renderer: 'NVIDIA GeForce RTX 3060' })).toBe('high');
    expect(classifyGpu({ renderer: 'NVIDIA GeForce GTX 1650' })).toBe('mid');
    expect(classifyGpu({ renderer: 'Intel(R) UHD Graphics 620' })).toBe('low');
    expect(classifyGpu({ renderer: 'Intel(R) Iris(R) Xe Graphics' })).toBe('mid');
    expect(classifyGpu({ renderer: 'AMD Radeon RX 7900 XTX' })).toBe('ultra');
    expect(classifyGpu({ renderer: 'Apple M2 Pro' })).toBe('high');
    expect(classifyGpu({ renderer: 'Google SwiftShader' })).toBe('low');
    expect(classifyGpu({ renderer: rtx4070, webgl2: false })).toBe('low');
  });

  it('shortGpuName strips the ANGLE wrapper', () => {
    const s = shortGpuName('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 (0x00002786) Direct3D11 vs_5_0 ps_5_0, D3D11)');
    expect(s).toContain('RTX 4070');
    expect(s).not.toContain('ANGLE');
  });
});

describe('qualityPresets', () => {
  const stats = (o: Partial<SceneStats> = {}): SceneStats => ({ parts: 5, triangles: 1000, sizeMm: 800, materials: [], hasTransparent: false, ...o });
  const gpu = (tier: 'low' | 'mid' | 'high' | 'ultra', o: { floatTargets?: boolean; software?: boolean } = {}) => ({ tier, floatTargets: true, software: false, ...o });

  it('samples increase draft < balanced < high < ultra', () => {
    const s = (['draft', 'balanced', 'high', 'ultra'] as const).map((p) => QUALITY_PRESETS[p].render.samples);
    expect(s[0]).toBeLessThan(s[1]);
    expect(s[1]).toBeLessThan(s[2]);
    expect(s[2]).toBeLessThan(s[3]);
  });

  it('heuristicSettings follows the tier, hardware limits, scene size and glass', () => {
    expect(heuristicSettings(stats(), gpu('high')).preset).toBe(TIER_PRESET.high);
    expect(heuristicSettings(stats(), gpu('ultra', { floatTargets: false })).preset).toBe('draft');
    expect(heuristicSettings(stats(), gpu('ultra', { software: true })).preset).toBe('draft');
    expect(heuristicSettings(stats({ triangles: 4_000_000 }), gpu('ultra')).preset).toBe('high');
    expect(heuristicSettings(stats({ triangles: 4_000_000 }), gpu('low')).preset).toBe('draft');
    const glass = heuristicSettings(stats({ materials: ['glass', 'brass'] }), gpu('mid'));
    expect(glass.render.transmissiveBounces).toBeGreaterThanOrEqual(10);
  });

  it('extractJsonObject handles fences, prose and braces in strings', () => {
    expect(extractJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJsonObject('Sure! Here you go: {"a":{"b":2}} hope it helps')).toEqual({ a: { b: 2 } });
    expect(extractJsonObject('x {"s":"a } b { c \\" }","n":3} y')).toEqual({ s: 'a } b { c " }', n: 3 });
    expect(extractJsonObject('no json here')).toBeNull();
  });

  it('validateProposal sanitises AI output', () => {
    const parts = new Set(['p1', 'p2']);
    expect(validateProposal(null, parts, { tier: 'high' })).toBeNull();
    expect(validateProposal({}, parts, { tier: 'high' })).toBeNull();
    expect(validateProposal({ preset: 'insane' }, parts, { tier: 'high' })).toBeNull();

    const hi = validateProposal({ preset: 'high', render: { samples: 999999 } }, parts, { tier: 'high' })!;
    expect(hi.render.samples).toBe(4000);
    expect(validateProposal({ preset: 'high', render: { samples: 1 } }, parts, { tier: 'high' })!.render.samples).toBe(16);

    const p = validateProposal({
      preset: 'high',
      render: { environment: 'moon', ground: 'glossy' },
      materials: [
        { partId: 'p1', materialId: 'brass', tint: '#aabbcc' },
        { partId: 'ghost', materialId: 'brass' },
        { partId: 'p2', materialId: 'unobtainium' },
        { partId: 'p2', materialId: 'abs', tint: 'blue' },
      ],
    }, parts, { tier: 'high' })!;
    expect(p.render.environment).toBeUndefined();
    expect(p.render.ground).toBe('glossy');
    expect(p.materials.map((m) => m.partId)).toEqual(['p1', 'p2']);
    expect(p.materials[0].tint).toBe('#aabbcc');
    expect(p.materials[1].tint).toBeUndefined();
    expect(p.source).toBe('ai');

    expect(validateProposal({ preset: 'ultra' }, parts, { tier: 'low' })!.preset).toBe('balanced');
  });

  it('applyProposal merges overrides over the preset and keeps output size', () => {
    const cur: RealismSettings = presetSettings('draft');
    cur.render.width = 777; cur.render.height = 333;
    const prop: SettingsProposal = { preset: 'high', render: { samples: 123 }, live: {}, materials: [], rationale: '', source: 'ai' };
    const out = applyProposal(cur, prop);
    expect(out.preset).toBe('high');
    expect(out.render.samples).toBe(123);
    expect(out.render.bounces).toBe(QUALITY_PRESETS.high.render.bounces);
    expect(out.render.width).toBe(777);
    expect(out.render.height).toBe(333);
  });
});

describe('studioEnvironment', () => {
  it('generates finite, non-negative pixels with width = 2 * height', () => {
    const { data, width, height } = generateEnvironmentPixels('studio', 32);
    expect(width).toBe(64);
    expect(height).toBe(32);
    expect(data).toHaveLength(64 * 32 * 4);
    for (const v of data) { expect(Number.isFinite(v)).toBe(true); expect(v).toBeGreaterThanOrEqual(0); }
  });

  it('studio overhead softbox is brighter than the dim horizon behind it', () => {
    const up = environmentRadiance('studio', 0, 80);
    const behind = environmentRadiance('studio', 180, 0);
    expect(up[1]).toBeGreaterThan(behind[1]);
  });

  it('sunset sun direction is far brighter than the opposite ground', () => {
    const sun = environmentRadiance('sunset', -20, 9);
    const away = environmentRadiance('sunset', 160, -30);
    expect(sun[0]).toBeGreaterThan(50 * away[0]);
  });
});

describe('studioFile appearance', () => {
  const basePart = (appearance: unknown): DesignPart => ({
    id: 'a', name: 'A', kind: 'box', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    ...(appearance === undefined ? {} : { appearance }),
  } as unknown as DesignPart);

  it('round-trips a valid appearance', () => {
    const face: FaceAppearance = { seedTri: 2, seedNormal: [0, 1, 0], materialId: 'copper', tint: '#112233' };
    const proj = buildProjectFile(
      { projectName: 'T', parts: [basePart({ materialId: 'brass', faces: [face] })], subAssemblies: [], mates: [], weldBeads: [] },
      () => null,
    );
    const back = parseStudioFile(stringifyStudioFile(proj)) as StudioProjectFile;
    expect(back.scene.parts[0].appearance).toEqual({ materialId: 'brass', faces: [face] });
  });

  it('drops an unknown appearance instead of failing', () => {
    const proj = buildProjectFile(
      { projectName: 'T', parts: [basePart({ materialId: 'nope' })], subAssemblies: [], mates: [], weldBeads: [] },
      () => null,
    );
    const back = parseStudioFile(stringifyStudioFile(proj)) as StudioProjectFile;
    expect(back.scene.parts).toHaveLength(1);
    expect('appearance' in back.scene.parts[0]).toBe(false);
  });
});
