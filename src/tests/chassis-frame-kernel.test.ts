import { calculateAssemblyMassProperties } from '@/design-studio/materialsEngine';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildFrame, checkBeam, cutListCsv, sectionProps, type V3 } from '@/design-studio/weldments/chassis/frameKernel';
import { buildChassis, buildFrameFromAi, CHASSIS_TEMPLATES, parseChassisPrompt } from '@/design-studio/weldments/chassis/chassisTemplates';
import { developChannel, sheetBlanksDxf } from '@/design-studio/weldments/chassis/sheetParts';
import { calcSheetMetalBA, lookupSheetMetalKFactor } from '@/design-studio/sheetMetalEngine';
import { parseDXF } from '@/cad/dxf/DxfParser';
import { createCustomGeometry } from '@/design-studio/geometryFactory';
import type { DesignPart } from '@/design-studio/designStore';

/** World-space mesh box in mm, from the same geometry the viewport and STEP export use. */
function worldBox(p: DesignPart) {
  const g = createCustomGeometry({ ...p, holes: [] }).clone();
  const e = new THREE.Euler(...([p.rotation.x, p.rotation.y, p.rotation.z].map((v) => (v * Math.PI) / 180) as [number, number, number]), 'XYZ');
  g.applyMatrix4(new THREE.Matrix4().compose(
    new THREE.Vector3(p.position.x, p.position.y, p.position.z), new THREE.Quaternion().setFromEuler(e), new THREE.Vector3(10, 10, 10)));
  g.computeBoundingBox();
  return g.boundingBox!;
}

function meshVolumeMm3(p: DesignPart) {
  const g0 = createCustomGeometry({ ...p, holes: [] });
  const g = g0.index ? g0.toNonIndexed() : g0;
  const a = g.attributes.position;
  let v = 0;
  const [A, B, C] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < a.count; i += 3) {
    A.fromBufferAttribute(a, i); B.fromBufferAttribute(a, i + 1); C.fromBufferAttribute(a, i + 2);
    v += A.dot(B.cross(C)) / 6;
  }
  return Math.abs(v) * 1000;
}

const S = { b: 50, h: 50, t: 3 };

describe('hollow section properties', () => {
  it('matches published EN 10219 values for 80x80x5 (14.4 cm², 11.3 kg/m)', () => {
    const q = sectionProps({ b: 80, h: 80, t: 5 });
    expect(q.areaMm2 / 100).toBeCloseTo(14.4, 1);
    expect((q.areaMm2 * 7.85) / 1000).toBeCloseTo(11.3, 1);
  });

  it('agrees with numerical integration for the second moment', () => {
    const s = { b: 50, h: 100, t: 4 };
    const inside = (x: number, y: number, b: number, h: number, r: number) => {
      const dx = Math.abs(x) - (b / 2 - r);
      const dy = Math.abs(y) - (h / 2 - r);
      if (dx > r || dy > r) return false;
      return dx <= 0 || dy <= 0 || dx * dx + dy * dy <= r * r;
    };
    let I = 0;
    const d = 0.1;
    for (let x = -25 + d / 2; x < 25; x += d) for (let y = -50 + d / 2; y < 50; y += d) {
      if (inside(x, y, 50, 100, 8) && !inside(x, y, 42, 92, 4)) I += y * y * d * d;
    }
    expect(sectionProps(s).IyMm4 / I).toBeCloseTo(1, 2);
  });
});

describe('frame kernel', () => {
  it('runs the first member through a corner and trims the second square', () => {
    const r = buildFrame({ members: [
      { name: 'A', from: [0, 25, 0], to: [1000, 25, 0], section: S },
      { name: 'B', from: [1000, 25, 0], to: [1000, 25, 500], section: S },
    ] });
    expect(r.parts[0].params.length).toBe(1025);
    expect(r.parts[1].params.length).toBe(475);
    expect(r.cutList.every((l) => l.angles[0] === 0 && l.angles[1] === 0)).toBe(true);
  });

  it('cuts a 45° brace at 45° and the real mesh lands flush on both faces', () => {
    const r = buildFrame({ members: [
      { name: 'post', from: [0, 0, 0], to: [0, 1000, 0], section: S },
      { name: 'beam', from: [0, 0, 0], to: [1000, 0, 0], section: S },
      { name: 'brace', from: [0, 500, 0], to: [500, 0, 0], section: S },
    ] });
    expect(r.cutList.find((l) => l.names.includes('brace'))!.angles).toEqual([45, 45]);
    const box = worldBox(r.parts[2]);
    expect(box.min.x).toBeCloseTo(25, 1);
    expect(box.min.y).toBeCloseTo(25, 1);
  });

  it('reports mass that matches the meshed volume, mitres included', () => {
    const r = buildChassis({ templateId: 'trailer-chassis' });
    const mesh = r.parts.reduce((s, p) => s + meshVolumeMm3(p), 0) * 7.85e-6;
    expect(r.massKg / mesh).toBeGreaterThan(0.99);
    expect(r.massKg / mesh).toBeLessThan(1.01);
  });

  it('agrees with the mass readout of the 3D studio', () => {
    for (const t of CHASSIS_TEMPLATES) {
      const d = buildChassis({ templateId: t.id });
      const studio = calculateAssemblyMassProperties(d.parts).massKg;
      expect(studio / d.massKg, t.id).toBeGreaterThan(0.985);
      expect(studio / d.massKg, t.id).toBeLessThan(1.015);
    }
  });

  it('weighs every grade of the part editor with its own density', () => {
    const part = { params: { width: 100, height: 100, depth: 100 }, position: { x: 0, y: 0, z: 0 } };
    const kg = (materialId: string) => calculateAssemblyMassProperties([{ ...part, materialId }]).massKg;
    expect(kg('steel-s355')).toBeCloseTo(7.85, 2);
    expect(kg('steel-c45')).toBeCloseTo(7.85, 2);
    expect(kg('ss-316l')).toBeCloseTo(8, 2);
    expect(kg('al-6061-t6')).toBeCloseTo(2.7, 1);
  });

  it('matches hand calculations for the beam check', () => {
    const section = { b: 50, h: 100, t: 4 };
    const { IyMm4, WyMm3 } = sectionProps(section);
    const r = checkBeam({ spanMm: 2000, beams: 2, section, payloadKg: 800, selfKg: 0, load: 'uniform' });
    const F = (800 * 9.81) / 2;
    expect(r.stressMPa).toBeCloseTo((1.5 * F * 2000) / 8 / WyMm3, 0);
    expect(r.deflectionMm).toBeCloseTo((5 * F * 2000 ** 3) / (384 * 210000 * IyMm4), 1);
  });
});

describe('chassis templates', () => {
  const overlapDepth = (a: THREE.Box3, b: THREE.Box3) =>
    Math.min(...(['x', 'y', 'z'] as const).map((k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k])));

  const BUILDS = [{}, { form: 'channel' as const, deck: { type: 'tray' as const, t: 2 } }, { form: 'box' as const, deck: { type: 'flat' as const, t: 3 } }, { deck: { type: 'tray' as const, t: 3 } }];
  for (const t of CHASSIS_TEMPLATES) for (const build of BUILDS) {
    for (const size of ['def', 'min', 'max'] as const) {
      it(`${t.id} (${size}, ${JSON.stringify(build)}): on the floor, connected, no straight members overlapping`, () => {
        const params = Object.fromEntries(t.params.map((p) => [p.key, p[size]]));
        const d = buildChassis({ templateId: t.id, params, ...build });
        expect(d.issues).toEqual([]);
        expect(d.parts.length).toBeGreaterThan(2);
        const boxes = d.parts.map((p) => worldBox(p));
        expect(Math.min(...boxes.map((b) => b.min.y))).toBeCloseTo(0, 1);
        // Interpenetration between axis-parallel parts
        const straight = d.parts.map((p) => [p.rotation.x, p.rotation.y, p.rotation.z].every((v) => Math.abs(v % 90) < 1e-3) && p.params.profileAxis !== 'normal');
        // Bent parts are concave: compare their web and flanges, after checking those against the mesh
        const pieces = d.parts.map((p) => d.solids.filter((q) => q.id.split('~')[0] === p.id)
          .map((q) => new THREE.Box3().setFromPoints(q.corners.map((c) => new THREE.Vector3(...c)))));
        pieces.forEach((list, i) => {
          if (!straight[i]) return;
          const u = list.reduce((b, q) => b.union(q), new THREE.Box3());
          expect(u.min.distanceTo(boxes[i].min) + u.max.distanceTo(boxes[i].max), d.parts[i].name).toBeLessThan(0.1);
        });
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          if (!straight[i] || !straight[j]) continue;
          for (const a of pieces[i]) for (const b of pieces[j]) expect(overlapDepth(a, b), `${d.parts[i].name} / ${d.parts[j].name}`).toBeLessThan(0.1);
        }
        // Everything connected
        const seen = new Set([0]);
        const queue = [0];
        while (queue.length) {
          const i = queue.pop()!;
          boxes.forEach((b, j) => { if (!seen.has(j) && overlapDepth(boxes[i], b) > -1) { seen.add(j); queue.push(j); } });
        }
        expect(seen.size).toBe(boxes.length);
        for (const w of d.beads) expect([w.position.x, w.position.y, w.position.z, w.rotation.x, w.rotation.y, w.rotation.z].every(Number.isFinite)).toBe(true);
      });
    }
  }

  it('keeps the requested overall size', () => {
    const d = buildChassis({ templateId: 'machine-table', params: { length: 1200, width: 700, height: 900 } });
    const top = d.parts.filter((p) => p.kind === 'profile').map((p) => worldBox(p));
    expect(Math.max(...top.map((b) => b.max.x)) - Math.min(...top.map((b) => b.min.x))).toBeCloseTo(1200, 1);
    expect(Math.max(...top.map((b) => b.max.z)) - Math.min(...top.map((b) => b.min.z))).toBeCloseTo(700, 1);
    expect(Math.max(...top.map((b) => b.max.y))).toBeCloseTo(900, 1);
  });

  it('keeps every weld on the frame and at the 3 mm minimum throat', () => {
    const d = buildChassis({ templateId: 'machine-table', section: { b: 40, h: 40, t: 2 } });
    for (const w of d.beads) {
      expect(w.throatThicknessA!).toBeGreaterThanOrEqual(3);
      expect(Math.abs(w.position.x)).toBeLessThan(d.size[0] / 2 + 10);
    }
  });

  it('exports a cut list with every profile and plate', () => {
    const d = buildChassis({ templateId: 'storage-rack' });
    const qty = [...d.cutList, ...d.plateList].reduce((s, l) => s + l.qty, 0);
    expect(qty).toBe(d.parts.length);
    expect(cutListCsv(d).split('\r\n')).toHaveLength(1 + d.cutList.length + d.plateList.length);
  });
});

describe('prompt and AI wireframe input', () => {
  it('reads template, size, section, load and material from Turkish text', () => {
    const c = parseChassisPrompt('1200x700x900 mm kaynaklı makine sehpası, 50x50x3 kutu profil, 750 kg taşısın, paslanmaz')!;
    expect(c.templateId).toBe('machine-table');
    expect(c.params).toMatchObject({ length: 1200, width: 700, height: 900, payload: 750 });
    expect(c.section).toEqual({ h: 50, b: 50, t: 3 });
    expect(c.materialId).toBe('steel-304');
    expect(parseChassisPrompt('2,5 m uzunluğunda römork şasisi 6 travers')!.params).toMatchObject({ length: 2500, crossBars: 6 });
  });

  it('leaves unrelated prompts alone', () => {
    for (const s of ['DN50 PN16 boru flanşı', 'quadcopter drone chassis', '40x40 sigma profil 350mm', 'Elektronik muhafaza kutusu 140x90x45mm'])
      expect(parseChassisPrompt(s)).toBeNull();
  });

  it('builds a wireframe and reports unknown nodes', () => {
    const r = buildFrameFromAi({
      section: '40x40x3',
      nodes: { A: [0, 0, 0], B: [0, 500, 0], C: [600, 500, 0], D: { x: 600, y: 0, z: 0 } },
      members: [['B', 'C'], ['A', 'B'], { from: 'D', to: 'C', section: '60x40x3' }, ['A', 'Z']],
    });
    expect(r.parts).toHaveLength(3);
    expect(r.issues.join()).toContain('Z');
  });
});

describe('bent sheet and sheet panels', () => {
  it('develops a U to the DIN 6935 flat width', () => {
    const k = lookupSheetMetalKFactor(1);
    const flat = 100 + 2 * 50 - 4 * 8 + 2 * calcSheetMetalBA(90, 4, k, 4);
    const d = developChannel(100, 50, 4, 4, 1000, -25);
    expect(d.widthMm).toBeCloseTo(flat, 6);
    expect(d.outline).toHaveLength(4);
    expect(d.bendLines).toHaveLength(2);
  });

  it('matches the thin-wall hand formula for a U section', () => {
    const { areaMm2, IyMm4 } = sectionProps({ h: 100, b: 50, t: 4, form: 'channel' });
    const sharp = { A: 50 * 100 - 46 * 92, I: (50 * 100 ** 3 - 46 * 92 ** 3) / 12 };
    expect(areaMm2 / sharp.A).toBeGreaterThan(0.96);
    expect(areaMm2 / sharp.A).toBeLessThan(1);
    expect(IyMm4 / sharp.I).toBeGreaterThan(0.95);
    expect(IyMm4 / sharp.I).toBeLessThan(1);
  });

  it('puts the mitre of a 45° bent brace into the blank contour', () => {
    const d = developChannel(40, 40, 3, 3, 500, -20, { x: 0, z: 1 }, { x: 0, z: 0 });
    const ys = d.outline.map((p) => p.y);
    // Neutral fibres of the two flanges sit almost one section height apart
    expect(Math.max(...ys)).toBeGreaterThan(500 + 17);
    expect(Math.max(...ys)).toBeLessThan(500 + 20);
    expect(d.outline.length).toBeGreaterThan(8);
  });

  it('turns the web towards the joint and leaves no weld on the open side', () => {
    const d = buildChassis({ templateId: 'ladder-chassis', form: 'channel', params: { bracing: 0 } });
    expect(d.closed).toEqual([]);
    const rails = d.parts.filter((p) => p.name === 'Ana taşıyıcı');
    for (const r of rails) {
      const x = new THREE.Vector3(1, 0, 0).applyEuler(new THREE.Euler(...([r.rotation.x, r.rotation.y, r.rotation.z].map((v) => (v * Math.PI) / 180) as [number, number, number]), 'XYZ'));
      expect(Math.sign(x.z)).toBe(Math.sign(r.position.z));
    }
    // Three welded sides per cross-member end instead of four
    expect(d.beads).toHaveLength(5 * 2 * 3);
  });

  it('cuts left- and right-hand braces from one blank', () => {
    const d = buildChassis({ templateId: 'ladder-chassis', form: 'channel' });
    const braces = d.sheets.filter((b) => b.names.includes('Çapraz'));
    expect(braces).toHaveLength(1);
    expect(braces[0].qty).toBe(4);
  });

  it('closes members that are loaded from both sides and lists both blanks', () => {
    const d = buildChassis({ templateId: 'robot-pedestal', form: 'channel' });
    expect(d.closed).toEqual(['Kutu kolon']);
    expect(d.sheets.map((b) => b.kind)).toEqual(expect.arrayContaining(['channel', 'cover', 'plate', 'gusset']));
  });

  it('keeps mass, mesh and blank list in agreement', () => {
    for (const t of CHASSIS_TEMPLATES) for (const form of ['tube', 'channel', 'box'] as const) {
      const d = buildChassis({ templateId: t.id, form, deck: { type: 'tray', t: 2 } });
      const mesh = d.parts.reduce((s, p) => s + meshVolumeMm3(p), 0) * 7.85e-6;
      expect(mesh / d.massKg, `${t.id} ${form}`).toBeGreaterThan(0.985);
      expect(mesh / d.massKg, `${t.id} ${form}`).toBeLessThan(1.015);
      const listed = [...d.cutList, ...d.sheets].reduce((s, l) => s + l.massKg, 0);
      expect(listed / d.massKg, t.id).toBeCloseTo(1, 2);
      if (form !== 'tube') expect(d.cutList).toEqual([]);
    }
  });

  it('keeps the overall size when a tray deck is added', () => {
    for (const type of ['flat', 'tray'] as const) {
      const d = buildChassis({ templateId: 'machine-table', deck: { type, t: 3 }, params: { length: 1200, width: 700, height: 900, gusset: 0 } });
      const b = d.parts.filter((p) => !p.name.includes('Taban')).map((p) => worldBox(p));
      expect(Math.max(...b.map((q) => q.max.y))).toBeCloseTo(900, 1);
      expect(Math.max(...b.map((q) => q.max.z)) - Math.min(...b.map((q) => q.min.z))).toBeCloseTo(700, 1);
    }
  });

  it('flags thin walls instead of passing them', () => {
    const check = (t: number) => checkBeam({ spanMm: 1000, beams: 2, section: { h: 100, b: 50, t, form: 'channel' }, payloadKg: 10, selfKg: 0, load: 'uniform' });
    expect(check(4)).toMatchObject({ slender: false, ok: true });
    expect(check(2)).toMatchObject({ slender: true, ok: false });
  });

  it('exports a DXF with closed contours, holes and bend lines', () => {
    const d = buildChassis({ templateId: 'trailer-chassis', form: 'channel', deck: { type: 'tray', t: 2 } });
    const e = parseDXF(sheetBlanksDxf(d.sheets)).entities;
    const on = (l: string) => e.filter((q) => q.layerId === `layer-${l}`);
    expect(on('BEND')).toHaveLength(d.sheets.reduce((n, b) => n + b.bends, 0));
    expect(on('CUT').filter((q) => q.geometry.type === 'CIRCLE')).toHaveLength(4);
    expect(on('CUT').length).toBe(d.sheets.length + 4);
  });

  it('reads sheet wishes from the prompt', () => {
    expect(parseChassisPrompt('bükümlü sac şase 3000x900 mm')).toMatchObject({ form: 'channel', deck: null });
    expect(parseChassisPrompt('3000x900 mm araç şasesi, 100x50x4 profil, üstü 3 mm saç levha kaplı')).toMatchObject({ form: undefined, deck: { type: 'flat', t: 3 } });
    expect(parseChassisPrompt('1200x700x900 makine sehpası, 2 mm bükümlü sac tabla')).toMatchObject({ form: undefined, deck: { type: 'tray', t: 2 } });
    expect(parseChassisPrompt('trailer chassis with bent sheet U profile and folded deck')).toMatchObject({ form: 'channel', deck: { type: 'tray' } });
    expect(parseChassisPrompt('2500x1000 mm şase, 3 mm bükümlü sacdan, üstü 2,5 mm saç kaplı')).toMatchObject({ form: 'channel', section: { h: 100, b: 50, t: 3 }, deck: { type: 'flat', t: 2.5 } });
    expect(parseChassisPrompt('1500x800 makine sehpası')).toMatchObject({ form: undefined, deck: null });
  });
});
