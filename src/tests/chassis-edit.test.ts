import { beforeEach, describe, expect, it } from 'vitest';
import { reviewAssembly } from '@/engines/cad/AegisAssemblyReview';
import { generateSolidFromPrompt, interpretAiSolid } from '@/engines/cad/AegisGenerativeEngine';
import { insertSolid, useDesignProject } from '@/engines/cad/designProject';
import { reviseLocally, type DesignSource } from '@/engines/cad/designRevision';
import { MASTER_AI_CAD_TRAINING_PROMPT } from '@/engines/cad/training/AegisCadTrainingKnowledge';
import { useDesignStore } from '@/design-studio/designStore';
import { buildChassis, CHASSIS_TEMPLATES, type ChassisConfig, type ChassisDesign } from '@/design-studio/weldments/chassis/chassisTemplates';
import { addPart, canDuplicate, clearEdits, duplicateItem, hasEdits, moveItem, removeItem, resetPositions, restoreItem, setParam, setSection, updateAdded } from '@/design-studio/weldments/chassis/chassisEdit';
import { absorbSceneChanges, activeChassis, applyChassis, chassisTag, placeChassis, removeChassis } from '@/design-studio/weldments/chassis/chassisScene';
import { findOverlaps } from '@/design-studio/weldments/chassis/frameKernel';

const LADDER: ChassisConfig = { templateId: 'ladder-chassis', params: { length: 3000, crossBars: 5, bracing: 0 } };
const item = (d: ChassisDesign, key: string) => d.items.find((q) => q.key === key)!;
const part = (d: ChassisDesign, key: string) => d.parts.find((p) => p.id.endsWith(`-${key}`) || p.id === `frame-${key}`);

describe('editing the description of a chassis', () => {
  it('gives every part a key and keeps it when other values change', () => {
    for (const t of CHASSIS_TEMPLATES) {
      const d = buildChassis({ templateId: t.id });
      expect(new Set(d.items.map((q) => q.key)).size, t.id).toBe(d.items.length);
      expect(d.parts.map((p) => p.id).sort(), t.id).toEqual(d.items.map((q) => `frame-${q.key}`).sort());
    }
    const [a, b] = [buildChassis(LADDER), buildChassis(setParam(LADDER, 'length', 3600))];
    expect(a.parts.map((p) => p.id)).toEqual(b.parts.map((p) => p.id));
  });

  it('changes the section of a group, of one part and of the main frame', () => {
    const d = buildChassis(LADDER);
    const light = { h: 60, b: 40, t: 3 };
    let cfg = setSection(LADDER, item(d, 'cross-member-2'), light, 'group');
    let e = buildChassis(cfg);
    expect(e.items.filter((q) => q.group === 'cross-member').every((q) => q.section!.h === 60)).toBe(true);
    expect(item(e, 'main-rail-1').section!.h).toBe(100);
    expect(e.massKg).toBeLessThan(d.massKg);
    // Upper faces stay level: 100 high rail, 60 high cross-member -> centre at 70
    expect(part(e, 'cross-member-2')!.position.y).toBe(70);
    expect(e.issues).toEqual([]);

    cfg = setSection(cfg, item(e, 'cross-member-3'), { h: 80, b: 50, t: 4 }, 'one');
    e = buildChassis(cfg);
    expect(e.items.filter((q) => q.group === 'cross-member').map((q) => q.section!.h)).toEqual([60, 60, 80, 60, 60]);
    cfg = setSection(cfg, item(e, 'main-rail-1'), { h: 120, b: 60, t: 4 }, 'one');
    e = buildChassis(cfg);
    expect([e.section.h, item(e, 'main-rail-2').section!.h]).toEqual([120, 120]);
    expect(e.check!.stressMPa).toBeLessThan(d.check!.stressMPa);
    expect(setSection(cfg, item(e, 'cross-member-3'), { h: 10, b: 5, t: 4 }, 'one')).toBe(cfg);
    expect(buildChassis(setSection(LADDER, item(d, 'cross-member-2'), { h: 140, b: 50, t: 4 }, 'group')).issues[0]).toContain('yüksek');
  });

  it('moves a part, limits it to the frame and restores equal spacing', () => {
    const d = buildChassis(LADDER);
    const q = item(d, 'cross-member-2');
    expect(q.station!.value).toBeCloseTo(762.5, 1);
    const cfg = moveItem(LADDER, q, 1000);
    expect(part(buildChassis(cfg), 'cross-member-2')!.position.x).toBe(-500);
    expect(item(buildChassis(moveItem(LADDER, q, 99999)), 'cross-member-2').station!.value).toBe(2975);
    expect(buildChassis(moveItem(LADDER, q, 1490)).issues.join()).toContain('İç içe geçiyor');
    expect(buildChassis(resetPositions(cfg, 'cross-member')).parts.map((p) => p.position.x)).toEqual(d.parts.map((p) => p.position.x));
  });

  it('removes a part with what hangs on it and puts it back', () => {
    const table: ChassisConfig = { templateId: 'machine-table', params: { legPairs: 3 } };
    const d = buildChassis(table);
    const cfg = removeItem(table, item(d, 'leg-3'));
    const e = buildChassis(cfg);
    expect(part(e, 'leg-3')).toBeUndefined();
    expect(part(e, 'foot-plate-3')).toBeUndefined();
    expect(e.parts.filter((p) => /corner-gusset/.test(p.id)).length).toBe(d.parts.filter((p) => /corner-gusset/.test(p.id)).length - 2);
    expect(item(e, 'leg-3').removed).toBe(true);
    expect(buildChassis(restoreItem(cfg, 'leg-3')).parts).toHaveLength(d.parts.length);
    expect(hasEdits(cfg)).toBe(true);
    expect(hasEdits(clearEdits(cfg))).toBe(false);
    // Without a main rail nothing claims that the frame is strong enough
    expect(buildChassis(removeItem(LADDER, item(buildChassis(LADDER), 'main-rail-1'))).check).toBeNull();
  });

  it('moves a leg pair together with its feet and checks the overhang', () => {
    const table: ChassisConfig = { templateId: 'machine-table', params: { length: 2000 } };
    const d = buildChassis(table);
    const e = buildChassis(moveItem(table, item(d, 'leg-1'), 500));
    expect([1, 2].map((n) => part(e, `leg-${n}`)!.position.x)).toEqual([-500, -500]);
    expect(part(e, 'foot-plate-1')!.position.x).toBe(-500);
    expect(part(e, 'end-stretcher-1')!.position.x).toBe(-500);
    expect(e.issues).toEqual([]);
    // Legs at 500 and 1970 of 2000 mm: bay 1470 + 60 is longer than 2 x 500
    expect(e.check!.spanMm).toBe(1530);
    const far = buildChassis(moveItem(table, item(d, 'leg-1'), 900));
    expect(far.check!.spanMm).toBe(1800);
  });

  it('adds cross-members, rails, posts and plates that are joined to the frame', () => {
    let cfg = LADDER;
    for (const kind of ['cross', 'long', 'post', 'plate'] as const) cfg = addPart(cfg, kind).config;
    const d = buildChassis(cfg);
    expect(d.issues).toEqual([]);
    expect(reviewAssembly(d.parts).issues).toEqual([]);
    // 6 cross-members, so the rail comes in 5 pieces
    expect(d.parts.filter((p) => /-add2-/.test(p.id))).toHaveLength(5);
    const posts = d.items.filter((q) => q.added === 'add3');
    expect(posts).toHaveLength(3);
    expect(d.size[1]).toBe(700);
    cfg = updateAdded(cfg, 'add3', { height: 1000, side: 'front' });
    expect(buildChassis(cfg).size[1]).toBe(1100);
    expect(buildChassis(cfg).items.filter((q) => q.added === 'add3')).toHaveLength(1);
    // The plate loses its support
    expect(buildChassis(updateAdded(cfg, 'add4', { at: 300, z: 100, size: [80, 80, 10] })).issues.join()).toContain('bağlı değil');
    // Positions follow a longer frame
    const longer = buildChassis(setParam(cfg, 'length', 4000));
    expect(longer.items.find((q) => q.added === 'add3')!.station!.value).toBe(3975);
    // A plate goes with the cross-member under it
    const shifted = buildChassis(moveItem(cfg, d.items.find((q) => q.key === 'cross-member-3')!, 1800));
    expect(shifted.items.find((q) => q.added === 'add4')!.station!.value).toBe(1800);
    expect(shifted.issues).toEqual([]);
    expect(buildChassis({ ...cfg, deck: { type: 'flat', t: 3 } }).issues.join()).toContain('sacı kaldırın');
    expect(buildChassis({ ...cfg, deck: { type: 'flat', t: 3 } }).addable).toEqual(['cross', 'long']);
  });

  it('copies a cross-member into the next bay', () => {
    const d = buildChassis(LADDER);
    const q = item(d, 'cross-member-2');
    expect(canDuplicate(d, q)).toBe(true);
    expect(canDuplicate(d, item(d, 'main-rail-1'))).toBe(false);
    const r = duplicateItem(LADDER, q);
    expect(r.config.edits!.added![0].at).toBe(Math.round((762.5 + 1500) / 2));
    expect(duplicateItem(r.config, buildChassis(r.config).items.find((k) => k.added)!).config.edits!.added).toHaveLength(2);
  });

  it('stays sound for every template when parts are changed one after the other', () => {
    for (const t of CHASSIS_TEMPLATES) for (const form of ['tube', 'channel'] as const) {
      let cfg: ChassisConfig = { templateId: t.id, form };
      const first = buildChassis(cfg);
      for (const k of first.addable) cfg = addPart(cfg, k).config;
      for (const g of new Set(first.items.filter((q) => q.section && !q.main).map((q) => q.group))) {
        const q = first.items.find((k) => k.group === g)!;
        cfg = setSection(cfg, q, { ...q.section!, h: q.section!.h - 5, b: q.section!.b - 5 }, 'group');
      }
      const d = buildChassis(cfg);
      // A rail through the middle meets the diagonals of a ladder frame: that has to be reported
      const expected = t.id === 'ladder-chassis' ? ['İç içe geçiyor: Çapraz ve Ek boy kayıt'] : [];
      expect(d.issues, `${t.id} ${form}`).toEqual(expected);
      expect(d.parts.every((p) => [p.position.x, p.position.y, p.position.z].every(Number.isFinite))).toBe(true);
    }
  });

  it('finds crossing members also when they are inclined', () => {
    const bar = (id: string, c: [number, number, number][]) => ({ id, type: 'plate' as const, corners: c });
    const box = (x0: number, y0: number, z0: number, s: number) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [x0 + (i & 1 ? s : 0), y0 + (i & 2 ? s : 0), z0 + (i & 4 ? s : 0)] as [number, number, number]);
    expect(findOverlaps([bar('a', box(0, 0, 0, 10)), bar('b', box(10, 0, 0, 10))])).toEqual([]);
    expect(findOverlaps([bar('a', box(0, 0, 0, 10)), bar('b', box(5, 5, 5, 10))])).toEqual([['a', 'b']]);
  });
});

describe('editing a chassis in the scene', () => {
  beforeEach(() => {
    useDesignStore.setState({ parts: [], weldBeads: [], selectedId: null, historyPast: [], historyFuture: [] });
    useDesignProject.setState({ name: '', source: null, partIds: [], beadIds: [], entityIds: [], anchor: null });
  });
  const scene = () => useDesignStore.getState();
  const drag = (id: string, by: { x?: number; y?: number; z?: number }) =>
    useDesignStore.setState((s) => ({ parts: s.parts.map((p) => (p.id === id ? { ...p, position: { x: p.position.x + (by.x ?? 0), y: p.position.y + (by.y ?? 0), z: p.position.z + (by.z ?? 0) } } : p)) }));

  it('rebuilds in place, keeps the other parts and what was set on single parts', () => {
    useDesignStore.setState({ parts: [{ id: 'motor', kind: 'box', name: 'Motor', color: '#fff', visible: true, locked: false, parentId: null, position: { x: 0, y: 5000, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, params: { width: 100, height: 100, depth: 100 } }] });
    const { id } = placeChassis(LADDER);
    const hole = { id: 'h1', size: 'M10', type: 'clearance', face: 'top', x: 0, y: 0, depth: 10 } as never;
    useDesignStore.setState((s) => ({ parts: s.parts.map((p) => (p.id === `${id}-main-rail-1` ? { ...p, color: '#123456', holes: [hole] } : p)) }));
    applyChassis(id, setParam(chassisTag(id)!.config, 'length', 3500));
    const rail = scene().parts.find((p) => p.id === `${id}-main-rail-1`)!;
    expect([rail.params.length, rail.color, rail.holes!.length]).toEqual([3500, '#123456', 1]);
    expect(scene().parts[0].id).toBe('motor');
    expect(scene().weldBeads.every((b) => b.id.startsWith(id))).toBe(true);
  });

  it('reads a dragged cross-member back and keeps one undo step', () => {
    const { id } = placeChassis(LADDER);
    expect(absorbSceneChanges(id)).toBeNull();
    drag(`${id}-cross-member-2`, { x: 100, z: 30 });
    const r = absorbSceneChanges(id)!;
    expect(r.moved.map((q) => q.key)).toEqual(['cross-member-2']);
    expect(chassisTag(id)!.config.edits!.pos!['cross-member@2']).toBeCloseTo(862.5, 1);
    const p = () => scene().parts.find((q) => q.id === `${id}-cross-member-2`)!.position;
    expect([p().x, p().z]).toEqual([-637.5, 0]);
    expect(absorbSceneChanges(id)).toBeNull();
    scene().undo();
    expect(p().x).toBeCloseTo(-737.5, 1);
    expect(chassisTag(id)!.config.edits?.pos).toBeUndefined();
    expect(absorbSceneChanges(id)).toBeNull();
  });

  it('reads a section typed in the general part editor, but not a length', () => {
    const { id } = placeChassis(LADDER);
    const patch = (key: string, params: object) => useDesignStore.setState((s) => ({ parts: s.parts.map((p) => (p.id === `${id}-${key}` ? { ...p, params: { ...p.params, ...params } } : p)) }));
    patch('cross-member-2', { height: 60 });
    expect(absorbSceneChanges(id)!.moved).toHaveLength(1);
    expect(chassisTag(id)!.config.edits!.members!['cross-member-2']).toMatchObject({ h: 60, b: 50, t: 4 });
    patch('cross-member-2', { length: 1200 });
    expect(absorbSceneChanges(id)!.fixed).toHaveLength(1);
    expect(scene().parts.find((p) => p.id === `${id}-cross-member-2`)!.params.length).toBe(800);
  });

  it('puts a dragged main rail back and accepts a move of the whole chassis', () => {
    const { id } = placeChassis(LADDER);
    const z = scene().parts[0].position.z;
    drag(`${id}-main-rail-1`, { z: 200 });
    expect(absorbSceneChanges(id)!.fixed.map((q) => q.key)).toEqual(['main-rail-1']);
    expect(scene().parts[0].position.z).toBe(z);
    for (const p of scene().parts) drag(p.id, { x: 700 });
    expect(absorbSceneChanges(id)!.fixed).toEqual([]);
    expect(chassisTag(id)!.origin.x).toBe(700);
    applyChassis(id, setParam(chassisTag(id)!.config, 'crossBars', 3));
    expect(scene().parts[0].position.x).toBe(700);
    expect(scene().weldBeads[0].position.x).toBeGreaterThan(700 - 1600);
  });

  it('reads a deleted part back, and undo brings parts and welds back', () => {
    const { id } = placeChassis(LADDER);
    const beads = scene().weldBeads.length;
    scene().select(`${id}-cross-member-3`);
    scene().deleteSelected();
    expect(absorbSceneChanges(id)!.removed.map((q) => q.key)).toEqual(['cross-member-3']);
    expect(scene().weldBeads.length).toBeLessThan(beads);
    applyChassis(id, setParam(chassisTag(id)!.config, 'width', 1000));
    expect(scene().parts.some((p) => p.id === `${id}-cross-member-3`)).toBe(false);
    scene().undo();
    scene().undo();
    expect(scene().parts.some((p) => p.id === `${id}-cross-member-3`)).toBe(true);
    expect(scene().weldBeads).toHaveLength(beads);
  });

  it('joins the steps of one slider into one undo step', () => {
    const { id } = placeChassis(LADDER);
    const n = scene().historyPast.length;
    for (const v of [3100, 3200, 3300]) applyChassis(id, setParam(chassisTag(id)!.config, 'length', v), 'param.length');
    applyChassis(id, setParam(chassisTag(id)!.config, 'width', 1000), 'param.width');
    expect(scene().historyPast.length).toBe(n + 2);
  });

  it('keeps two chassis apart and edits the selected one', () => {
    const a = placeChassis(LADDER);
    const b = placeChassis({ templateId: 'machine-table' });
    expect(activeChassis(scene().parts, null)!.id).toBe(b.id);
    expect(activeChassis(scene().parts, `${a.id}-main-rail-1`)!.id).toBe(a.id);
    const box = (id: string) => scene().parts.filter((p) => p.chassis!.id === id).map((p) => p.position.z);
    expect(Math.min(...box(b.id))).toBeGreaterThan(Math.max(...box(a.id)));
    removeChassis(a.id);
    expect(scene().parts.every((p) => p.chassis!.id === b.id) && scene().weldBeads.every((w) => w.id.startsWith(b.id))).toBe(true);
  });

  it('survives saving and loading', () => {
    const { id } = placeChassis(LADDER);
    useDesignStore.setState({ parts: JSON.parse(JSON.stringify(scene().parts)) });
    expect(absorbSceneChanges(id)).toBeNull();
    applyChassis(id, setParam(chassisTag(id)!.config, 'crossBars', 4));
    expect(scene().parts.filter((p) => /cross-member/.test(p.id))).toHaveLength(4);
  });

  it('shares the edited chassis with the AI project', () => {
    insertSolid(generateSolidFromPrompt('3000x900 mm merdiven tipi araç şasisi, 100x50x4 kutu profil, 5 travers'));
    const id = useDesignProject.getState().source!.id!;
    applyChassis(id, setParam(chassisTag(id)!.config, 'length', 3400));
    const src = useDesignProject.getState().source as Extract<DesignSource, { type: 'chassis' }>;
    expect(src.config.params!.length).toBe(3400);
    const r = reviseLocally(src, '7 travers');
    const parts = insertSolid({ ...generateSolidFromPrompt('x'), source: r.source });
    expect(parts.replaced).toBe(true);
    expect(scene().parts.filter((p) => /-cross-member-/.test(p.id))).toHaveLength(7);
    expect(chassisTag(id)!.config.params!.length).toBe(3400);
  });
});

describe('editing single parts in words', () => {
  const src: DesignSource = { type: 'chassis', config: LADDER, log: [] };
  const run = (text: string, from: DesignSource = src) => {
    const r = reviseLocally(from, text);
    expect(r.source, `${text}: ${r.note?.tr}`).toBeTruthy();
    expect(r.note, text).toBeUndefined();
    return (r.source as typeof src & { config: ChassisConfig }).config;
  };

  it('understands group sections, numbers, moves and additions', () => {
    expect(run('traversler 60x40x3 olsun').edits!.sections).toEqual({ 'cross-member': { h: 60, b: 40, t: 3 } });
    expect(run('traversler 60x40x3 olsun').section).toBeUndefined();
    expect(run('profil 120x60x5 olsun').section).toMatchObject({ h: 120 });
    expect(run('2. traversi sil').edits!.removed).toEqual(['cross-member-2']);
    expect(run("2. traversi 1000 mm'ye al").edits!.pos).toEqual({ 'cross-member@2': 1000 });
    expect(run('2. traversi 100 mm sağa kaydır').edits!.pos!['cross-member@2']).toBeCloseTo(862.5, 1);
    expect(run("1200 mm'ye travers ekle").edits!.added).toMatchObject([{ kind: 'cross', at: 1200 }]);
    expect(run('dikme ekle').edits!.added![0].kind).toBe('post');
    expect(run('add cross-member at 900 mm').edits!.added).toMatchObject([{ kind: 'cross', at: 900 }]);
    expect(run('7 travers').params!.crossBars).toBe(7);
    const both = run('traversler 60x40x3, genişliği 1200 yap');
    expect([both.edits!.sections!['cross-member'].h, both.params!.width]).toEqual([60, 1200]);
    expect(run('ayaklar 80x80x4', { type: 'chassis', config: { templateId: 'machine-table' }, log: [] }).edits!.sections!.leg.h).toBe(80);
  });

  it('accepts edits from a connected AI and drops what is not usable', () => {
    const s = interpretAiSolid({ template: 'ladder-chassis', params: { length: 3000, bracing: 0 }, edits: { sections: { 'cross-member': '60x40x3', diagonal: 'x' }, pos: { 'cross-member@2': '900' }, removed: [3, 'cross-member-4'], added: [{ kind: 'cross', at: 2000 }, { kind: 'rocket' }] } }, '', [], 'Test', 'm');
    const cfg = (s.source as Extract<DesignSource, { type: 'chassis' }>).config;
    expect(cfg.edits).toMatchObject({ sections: { 'cross-member': { h: 60 } }, pos: { 'cross-member@2': 900 }, removed: ['cross-member-4'], added: [{ id: 'add1', kind: 'cross', at: 2000 }] });
    expect(Object.keys(cfg.edits!.sections!)).toEqual(['cross-member']);
    expect(s.reviewIssues).toBeUndefined();
    for (const t of CHASSIS_TEMPLATES) for (const q of buildChassis({ templateId: t.id }).items) {
      if (q.section && !q.main) expect(MASTER_AI_CAD_TRAINING_PROMPT, q.group).toContain(q.group);
    }
  });
});
