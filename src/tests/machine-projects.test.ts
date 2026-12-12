import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reviewAssembly } from '@/engines/cad/AegisAssemblyReview';
import { generate2DCadFromPrompt, reviseDrawing, sourceOfCanvas } from '@/engines/cad/Aegis2DCadEngine';

// Whole machines with hole CSG: slow when the full suite runs in parallel
vi.setConfig({ testTimeout: 60000 });
import { drawingFromSource, sanitize2DEntities } from '@/engines/cad/Aegis2DLocalGenerators';
import { generateSolidFromPrompt, interpretAiSolid, reviseSolid, revisionRequest } from '@/engines/cad/AegisGenerativeEngine';
import { insertSolid, useDesignProject } from '@/engines/cad/designProject';
import { looksLikeRevision, reviseLocally, type DesignSource } from '@/engines/cad/designRevision';
import { findMachine, buildMachine, machineCsv, MACHINES, parseMachinePrompt } from '@/engines/cad/machine/machineProject';
import { columnResistance, pickMotor, thickCylinderOuter } from '@/engines/cad/machine/machineCalc';
import { aiCadTrainingPromptFor } from '@/engines/cad/training/AegisCadTrainingKnowledge';
import { useDesignStore } from '@/design-studio/designStore';

const value = (prompt: string, symbol: string) => parseMachinePrompt(prompt)!.calc.find((r) => r.symbol === symbol)!.value;

describe('machine projects: reading the request', () => {
  it('takes only what the user stated', () => {
    expect(parseMachinePrompt('12 m bantlı konveyör, 120 t/h kum, 10 derece eğim')!.given).toEqual({ length: 12000, capacity: 120, incline: 10, density: 1.6 });
    expect(parseMachinePrompt('100 ton hidrolik pres, tabla 1000x600 mm, strok 400 mm, 250 bar')!.given).toEqual({ force: 100, bedWidth: 1000, bedDepth: 600, stroke: 400, pressure: 250 });
    expect(parseMachinePrompt('5 ton portal vinç, açıklık 8 m, kanca yüksekliği 5 m')!.given).toEqual({ capacity: 5, span: 8000, lift: 5000 });
    expect(parseMachinePrompt('2000 litre karıştırıcılı tank, viskozite 500 cP, yoğunluk 1,1 t/m³')!.given).toEqual({ volume: 2000, viscosity: 500, density: 1.1 });
  });

  it('does not take machine parts for machines', () => {
    for (const p of ['konveyör rulosu Ø89x300', 'pres için 200x200x20 plaka', 'press fit bush Ø20x30', 'vinç kancası', 'reaktör flanşı DN100', 'karıştırıcı mili Ø40x900', '160x100x20 plaka']) expect(findMachine(p), p).toBeNull();
  });

  it('says when an input is outside the valid range', () => {
    const d = parseMachinePrompt('80 ton portal vinç')!;
    expect(d.values.capacity).toBe(20);
    expect(d.issues[0].tr).toContain('hesap sınırının dışında');
  });
});

describe('machine projects: calculation', () => {
  it('matches hand calculations', () => {
    // Lift resistance: H g m_L = 12 sin10° · 9.81 · 120/3.6/1.31
    expect(value('12 m bantlı konveyör, 120 t/h kum, 10 derece eğim', 'F_St')).toBeCloseTo(12 * Math.sin(Math.PI / 18) * 9.81 * (120 / 3.6 / 1.31), -1);
    // Bore: sqrt(4 · 981 kN / (π · 25 MPa)) = 223.5 mm
    expect(value('100 ton hidrolik pres, 250 bar', 'D')).toBeCloseTo(224, 0);
    expect(thickCylinderOuter(250, 20, 177.5)).toBeCloseTo(250 * Math.sqrt(177.5 / 137.5), 3);
    // Hoist: 5 t · 9.81 · 5 m/min / 0.85
    expect(value('5 ton portal vinç', 'P_h')).toBeCloseTo((5000 * 9.81 * (5 / 60)) / 850, 1);
    expect(pickMotor(1.82)[0]).toBe(2.2);
  });

  it('follows the EN 1993-1-1 buckling curve c', () => {
    // λ̄ = 1.0, curve c: χ = 0.540
    const [A, I] = [1000, 1e6];
    const L = Math.sqrt((Math.PI ** 2 * 210000 * I) / (A * 235));
    expect((columnResistance(A, I, L, 235, 0.49) * 1.1) / (A * 235)).toBeGreaterThan(0.53);
    expect((columnResistance(A, I, L, 235, 0.49) * 1.0) / (A * 235)).toBeLessThan(0.545);
  });

  it('cites a source for every row and lists every part', () => {
    for (const def of MACHINES) {
      const d = buildMachine(def, {});
      expect(d.calc.every((r) => r.source && Number.isFinite(r.value)), def.id).toBe(true);
      expect(d.bom.reduce((s, l) => s + (l.partId ? l.qty : 0), 0), def.id).toBe(d.parts.length);
      expect(new Set(d.parts.map((p) => p.id)).size).toBe(d.parts.length);
      expect(d.assumed.length).toBeGreaterThan(0);
      expect(machineCsv(d)).toContain('PARÇA LİSTESİ');
    }
  });

  it('builds connected machines that pass their checks over the usual range', () => {
    const prompts = [
      '6 m konveyör 50 t/h', '25 m konveyör 300 t/h kömür 12 derece', '20 ton hidrolik pres', '300 ton hidrolik pres tabla 1200x800',
      '2 ton portal vinç açıklık 5 m', '10 ton portal vinç açıklık 8 m', '300 litre karıştırıcılı tank', '10000 litre karıştırıcılı tank',
    ];
    for (const p of prompts) {
      const d = parseMachinePrompt(p)!;
      expect(d.issues, p).toEqual([]);
      expect(reviewAssembly(d.parts).issues, p).toEqual([]);
    }
  });

  it('reports a failed check instead of hiding it', () => {
    const d = parseMachinePrompt('20 ton portal vinç, açıklık 20 m')!;
    expect(d.calc.some((r) => r.ok === false)).toBe(true);
    expect(generateSolidFromPrompt('20 ton portal vinç, açıklık 20 m').reviewIssues!.length).toBeGreaterThan(0);
  });
});

describe('revisions', () => {
  const steps = (prompt: string, texts: string[]) => {
    let src = generateSolidFromPrompt(prompt).source!;
    for (const t of texts) {
      const r = reviseLocally(src, t);
      expect(r.source, `${t}: ${r.note?.tr}`).toBeTruthy();
      src = r.source!;
    }
    return src;
  };

  it('changes a machine by absolute, relative and automatic values', () => {
    const s = steps('12 m bantlı konveyör, 120 t/h kum', ['uzunluğu 15 m yap', 'kapasiteyi %50 artır', '2 metre uzat', 'bandı 800 mm yap', 'make it 20 m long']) as Extract<DesignSource, { type: 'machine' }>;
    expect(s.given).toMatchObject({ length: 20000, capacity: 180, beltWidth: 800 });
    const auto = reviseLocally(s, 'bant genişliği otomatik').source as typeof s;
    expect(auto.given.beltWidth).toBeUndefined();
    expect(s.log).toHaveLength(5);
    expect((steps('5 ton portal vinç', ['1 m yükselt', '10 ton yap', 'kaldırma hızını yarıya indir']) as typeof s).given).toEqual({ capacity: 10, lift: 5000, hoistSpeed: 2.5 });
    expect((steps('100 ton hidrolik pres', ['tablayı 1200x800 yap']) as typeof s).given).toMatchObject({ bedWidth: 1200, bedDepth: 800 });
  });

  it('recalculates the machine', () => {
    const a = generateSolidFromPrompt('12 m bantlı konveyör, 120 t/h kum');
    const b = reviseSolid(a.source!, 'kapasiteyi 400 t/h yap').solid!;
    expect(b.machine!.values.beltWidth).toBeGreaterThan(a.machine!.values.beltWidth);
    expect(b.estimatedMassKg!).toBeGreaterThan(a.estimatedMassKg!);
  });

  it('applies what it understands and names the rest', () => {
    const r = reviseLocally(generateSolidFromPrompt('100 ton hidrolik pres').source!, 'kuvvet 160 ton olsun, kapak rengi mavi');
    expect(r.changes[0].tr).toContain('160 ton');
    expect(r.note!.tr).toContain('rengi mavi');
    expect(r.source!.log[0]).not.toContain('mavi');
  });

  it('revises chassis and library parts', () => {
    const c = steps('3000x900 mm merdiven tipi araç şasisi, 100x50x4 kutu profil, 5 travers', ['uzunluğu 3500 yap', 'profil 120x60x5 olsun', '7 travers']) as Extract<DesignSource, { type: 'chassis' }>;
    expect(c.config.params).toMatchObject({ length: 3500, crossBars: 7 });
    expect(c.config.section).toMatchObject({ h: 120, b: 60, t: 5 });
    const name = (p: string, t: string[]) => { const s = steps(p, t); return s.type === 'part' ? generateSolidFromPrompt(s.prompt) : null; };
    expect(name('160x100x20 mm plaka 4xM8 delik', ['kalınlık 25 olsun', 'delikler M10 olsun', '6 delik olsun'])!).toMatchObject({ name: 'Plaka 160x100x25 mm', holes: { length: 6 } });
    expect(name('Z28 M2.5 düz dişli çark 25mm', ['diş sayısını 32 yap'])!.name).toContain('z32');
    expect(name('DN50 PN16 boru flanşı', ['DN80 yap'])!.name).toContain('DN80');
    // Equal length and width: only the named one changes
    expect(name('100x100x10 plaka', ['uzunluk 150'])!.name).toBe('Plaka 150x100x10 mm');
  });

  it('tells a revision from a new design', () => {
    for (const t of ['uzunluğu 15 m yap', 'kalınlık 12 olsun', 'revize: 10 ton', 'make it longer']) expect(looksLikeRevision(t), t).toBe(true);
    for (const t of ['100 ton hidrolik pres yap', '160x100x20 plaka yap', 'NEMA 23 plakası', 'merkeze M8 delik']) expect(looksLikeRevision(t), t).toBe(false);
  });
});

describe('2D drawing and hand-over', () => {
  it('draws views, part list, calculation and revision table', () => {
    const d = generate2DCadFromPrompt('5 ton portal vinç, açıklık 8 m');
    const texts = (q: typeof d) => q.entities.filter((e) => e.geometry.type === 'TEXT').map((e) => (e.geometry as { content: string }).content);
    expect(texts(d)).toEqual(expect.arrayContaining(['PARÇA LİSTESİ', 'HESAP ÖZETİ', 'UYGUN']));
    expect(d.entities.filter((e) => e.geometry.type === 'DIMENSION').length).toBeGreaterThanOrEqual(6);
    // An inclined leg is not a circle
    expect(Math.max(...d.entities.map((e) => (e.geometry.type === 'CIRCLE' ? (e.geometry as { radius: number }).radius : 0)))).toBeLessThan(300);
    const r = reviseDrawing(d.source!, 'açıklığı 10 m yap').drawing!;
    expect(texts(r)).toContain('REVİZYONLAR');
    expect(r.machine!.values.span).toBe(10000);
  });

  it('draws a design that was made in 3D', () => {
    for (const p of ['100 ton hidrolik pres', '1500x800x850 mm kaynaklı makine sehpası', 'DN50 PN16 boru flanşı']) {
      expect(drawingFromSource(generateSolidFromPrompt(p).source!)!.entities.length, p).toBeGreaterThan(5);
    }
  });

  it('sends the canvas to an AI in the format of the prompt contract', () => {
    const { entities } = sanitize2DEntities([{ type: 'ARC', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2 }, { type: 'LINE', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }]);
    const src = sourceOfCanvas(entities)!;
    expect(src.type === 'ai' && JSON.parse(src.raw).entities[0].endAngle).toBeCloseTo(Math.PI / 2, 3);
    expect(revisionRequest(src, 'add a hole')).toContain('REVISION: add a hole');
    expect(reviseLocally(src, 'uzat').note!.tr).toContain('AI');
  });

  it('accepts the machine format of a connected AI', () => {
    const s = interpretAiSolid({ machine: 'belt-conveyor', params: { length: 12000, capacity: '120', colour: 'red' } }, '', [], 'Test', 'm');
    expect(s.machine!.given).toEqual({ length: 12000, capacity: 120 });
    expect(s.aiSynthesized).toBe(true);
    for (const m of MACHINES) expect(aiCadTrainingPromptFor('makine')).toContain(`"${m.id}"`);
  });
});

describe('project in the scene', () => {
  beforeEach(() => {
    useDesignStore.setState({ parts: [], weldBeads: [], selectedId: null });
    useDesignProject.setState({ name: '', source: null, partIds: [], beadIds: [], entityIds: [], anchor: null });
  });

  it('replaces the old version and keeps its place', () => {
    const a = insertSolid(generateSolidFromPrompt('5 ton portal vinç'));
    const first = useDesignStore.getState().parts[0].position.x;
    useDesignStore.setState((s) => ({ parts: s.parts.map((p) => ({ ...p, position: { ...p.position, x: p.position.x + 1000 } })) }));
    const b = insertSolid(reviseSolid(useDesignProject.getState().source!, '10 ton yap').solid!);
    expect([a.replaced, b.replaced]).toEqual([false, true]);
    expect(useDesignStore.getState().parts).toHaveLength(b.parts.length);
    expect(useDesignStore.getState().parts[0].position.x).toBeCloseTo(first + 1000, 1);
  });

  it('puts a second machine beside the first', () => {
    insertSolid(generateSolidFromPrompt('100 ton hidrolik pres'));
    insertSolid(generateSolidFromPrompt('2000 litre karıştırıcılı tank'));
    expect(reviewAssembly(useDesignStore.getState().parts).issues.join()).not.toMatch(/overlap|inside/i);
    expect(useDesignProject.getState().name).toContain('Tank');
  });
});
