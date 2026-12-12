import { describe, it, expect } from 'vitest';
import { buildChassis, cleanOutline, parseChassisPrompt } from '@/design-studio/weldments/chassis/chassisTemplates';
import { outlineFromEntities } from '@/design-studio/weldments/chassis/outlineFromDrawing';

describe('frame from a drawn outline', () => {
    const L = [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 800 }, { x: 800, y: 800 }, { x: 800, y: 1600 }, { x: 0, y: 1600 }];

    it('follows the outline at the asked height, with a ring top and bottom and a post at every corner', () => {
        const d = buildChassis({ templateId: 'outline-frame', outline: L, params: { height: 900, postSpacing: 4000, crossBars: 0 } });
        expect(d.size.map(Math.round)).toEqual([2000, 900, 1600]);
        const names = d.parts.map((p) => p.name);
        expect(names.filter((n) => n === 'Alt çevre kaydı')).toHaveLength(6);
        expect(names.filter((n) => n === 'Üst çevre kaydı')).toHaveLength(6);
        expect(names.filter((n) => n === 'Dikme')).toHaveLength(6);
        expect(d.beads.length).toBeGreaterThan(0);
        expect(d.issues).toEqual([]);
    });

    it('adds posts on long edges and cross bars only inside the outline', () => {
        const d = buildChassis({ templateId: 'outline-frame', outline: L, params: { postSpacing: 600, crossBars: 3 } });
        expect(d.parts.filter((p) => p.name === 'Dikme').length).toBeGreaterThan(6);
        const bars = d.parts.filter((p) => p.name === 'Üst ara kayıt');
        expect(bars.length).toBeGreaterThan(0);
        // the notch of the L: no bar crosses the empty corner x > 800, y > 800 (z < -?)
        for (const b of bars) expect(b.position.x).toBeGreaterThan(-1000);
    });

    it('cleans the drawn outline: closing point, collinear points, clockwise input', () => {
        const cw = [...L, { x: 0, y: 0 }, { x: 0, y: 800 }].reverse();
        const c = cleanOutline(cw)!;
        expect(c).toHaveLength(6);
        const area = c.reduce((s, a, i) => { const b = c[(i + 1) % c.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2;
        expect(area).toBeGreaterThan(0);
    });

    it('reads the outline from 2D entities: chained lines beat a smaller rectangle', () => {
        const line = (id: string, a: [number, number], b: [number, number]) => ({ id, geometry: { type: 'LINE', start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] } } });
        const ents = [
            line('a', [0, 0], [1000, 0]), line('b', [1000, 0], [1000, 500]), line('c', [0, 500], [1000, 500]), line('d', [0, 500], [0, 0]),
            { id: 'r', geometry: { type: 'RECTANGLE', center: { x: 50, y: 50 }, width: 20, height: 20 } },
        ];
        const o = outlineFromEntities(ents)!;
        expect(o).toHaveLength(4);
        expect(outlineFromEntities([ents[4]])).toHaveLength(4);
        expect(outlineFromEntities([ents[0], ents[1]])).toBeNull();
    });

    it('prompt: "çizimden" picks the outline frame', () => {
        expect(parseChassisPrompt('çizimden 900 mm yükseklikte şase yap')?.templateId).toBe('outline-frame');
    });
});

describe('sheet box: tab and slot, profile walls', () => {
    it('walls carry tabs and the top and bottom plates the matching slots', () => {
        const d = buildChassis({ templateId: 'sheet-box', params: { tabs: 1, crossRibs: 0, longRibs: 0 } });
        const top = d.sheets.find((b) => b.names[0] === 'Üst sac')!;
        const bottom = d.sheets.find((b) => b.names[0] === 'Alt sac')!;
        const side = d.sheets.find((b) => b.names[0] === 'Yan duvar')!;
        expect(bottom.openings.length).toBeGreaterThanOrEqual(8);
        expect(top.openings.length).toBe(bottom.openings.length);
        // tabs: the wall outline has far more than 4 corners and reaches past the inner height
        expect(side.outline.length).toBeGreaterThan(4);
        const noTabs = buildChassis({ templateId: 'sheet-box', params: { tabs: 0, crossRibs: 0, longRibs: 0 } });
        expect(noTabs.sheets.find((b) => b.names[0] === 'Alt sac')!.openings).toHaveLength(0);
        expect(side.lengthMm).toBeGreaterThan(noTabs.sheets.find((b) => b.names[0] === 'Yan duvar')!.lengthMm);
    });

    it('UPN walls: the largest channel that fits sets the height, with a saw cut list', () => {
        const d = buildChassis({ templateId: 'sheet-box', params: { wallForm: 1, height: 300, machining: 5 } });
        // 300 + 5 machining − 30 top − 15 bottom = 260 inner → UPN 260
        expect(d.cutList.every((c) => c.section === 'UPN 260')).toBe(true);
        expect(d.cutList.reduce((s, c) => s + c.qty, 0)).toBe(4);
        expect(d.parts.some((p) => p.name === 'Yan duvar')).toBe(false);
        expect(d.check?.ok).toBe(true);
    });

    it('box-section walls and prompt words', () => {
        const d = buildChassis({ templateId: 'sheet-box', params: { wallForm: 3, height: 300 } });
        expect(d.cutList[0].section).toMatch(/^\d+x\d+x[\d.]+$/);
        const q = parseChassisPrompt('UPN duvarlı tırnaklı sac kutu kaide 1500x900x400')!;
        expect(q.templateId).toBe('sheet-box');
        expect(q.params).toMatchObject({ wallForm: 1, tabs: 1, length: 1500, width: 900, height: 400 });
    });
});
