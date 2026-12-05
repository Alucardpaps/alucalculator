import { describe, it, expect } from 'vitest';
import {
  classifyRaster, routeImage, parsePhotoReading, photoInputsFromReading, photoToBrief, frontSide,
  generateBuilding, PHOTO_DEFAULTS, EAVE_MM,
} from '@/engines/cad/archPlan';
import { generateDrawingFromBrief, readBuildingPhoto } from '@/engines/cad/Aegis2DCadEngine';
import { generateDXF } from '@/cad/dxf/DxfGenerator';
import type { AIFileAttachment } from '@/lib/ai/providers';

// ─── synthetic images ────────────────────────────────────────────────────────

function image(w: number, h: number, px: (x: number, y: number) => [number, number, number]) {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = px(x, y);
    const i = (y * w + x) * 4;
    a[i] = r; a[i + 1] = g; a[i + 2] = b; a[i + 3] = 255;
  }
  return a;
}

/** A floor-plan-like scan: off-white paper, black wall lines, a little grey text noise. */
const drawing = image(400, 300, (x, y) => {
  const wall = x % 80 < 4 || y % 60 < 4 || (x > 120 && x < 125 && y > 30);
  if (wall) return [20, 20, 20];
  if ((x * 7 + y * 13) % 97 === 0) return [120, 120, 120];
  return [246, 244, 238];
});

/** A street photo: blue sky gradient, a beige facade with dark windows, grey road. */
const photo = image(400, 300, (x, y) => {
  const n = ((x * 31 + y * 17) % 23) - 11; // texture
  if (y < 80) return [110 + y / 2 + n, 160 + y / 3 + n, 225];
  if (y > 250) return [95 + n, 98 + n, 100 + n];
  const win = x % 50 > 15 && x % 50 < 38 && y % 45 > 12 && y % 45 < 35;
  return win ? [40 + n, 55 + n, 70 + n] : [205 + n, 180 + n, 140 + n];
});

describe('image routing: drawing → trace, building photo → project', () => {
  it('classifies a plan scan as a drawing and a street photo as a photo (offline)', () => {
    const d = classifyRaster(drawing, 400, 300);
    const p = classifyRaster(photo, 400, 300);
    expect(d.kind).toBe('drawing');
    expect(p.kind).toBe('photo');
    expect(d.features.paper).toBeGreaterThan(0.55);
    expect(p.features.colourful).toBeGreaterThan(0.2);
  });

  it('routes by the vision answer when it is confident, else by the pixel classifier', () => {
    const d = classifyRaster(drawing, 400, 300);
    const p = classifyRaster(photo, 400, 300);
    expect(routeImage(d)).toBe('trace');
    expect(routeImage(p)).toBe('photo');
    expect(routeImage(d, { kind: 'exterior', kindConfidence: 0.9 })).toBe('photo');
    expect(routeImage(p, { kind: 'plan', kindConfidence: 0.8 })).toBe('trace');
    expect(routeImage(p, { kind: 'sketch', kindConfidence: 0.7 })).toBe('trace');
    // a hesitant vision answer does not override the pixels
    expect(routeImage(p, { kind: 'plan', kindConfidence: 0.4 })).toBe('photo');
    expect(routeImage(undefined)).toBe('photo');
  });
});

// ─── vision JSON (mocked) ────────────────────────────────────────────────────

const VISION = {
  kind: 'exterior', kindConfidence: 0.93,
  typology: { value: 'residential', confidence: 0.8 },
  floors: { value: 5, confidence: 0.9 },
  basement: { value: false, confidence: 0.5 },
  roof: { value: 'hip', confidence: 0.75 },
  facadeWidthM: { value: 24, confidence: 0.6 },
  baysPerFloor: { value: 8, confidence: 0.7 },
  balconiesPerFloor: { value: 2, confidence: 0.65 },
  groundCommercial: { value: true, confidence: 0.85 },
  notes: 'corner building, shop fronts on the ground floor',
};

describe('vision reading → validated fields', () => {
  it('keeps valid fields and drops impossible ones', () => {
    const r = parsePhotoReading({ ...VISION, floors: { value: 400, confidence: 0.9 }, roof: { value: 'dome', confidence: 0.9 }, facadeWidthM: '18.5', baysPerFloor: { value: '6', confidence: '0.8' } });
    expect(r.kind).toBe('exterior');
    expect(r.floors).toBeUndefined();
    expect(r.roof).toBeUndefined();
    expect(r.facadeWidthM).toEqual({ value: 18.5, confidence: 0.5 });
    expect(r.baysPerFloor).toEqual({ value: 6, confidence: 0.8 });
    expect(parsePhotoReading(null).kind).toBe('other');
  });

  it('readBuildingPhoto parses a fenced JSON answer from the (mocked) vision model', async () => {
    const att = { name: 'facade.jpg', mimeType: 'image/jpeg', base64: 'AA==', dataUrl: 'data:image/jpeg;base64,AA==' } as unknown as AIFileAttachment;
    let sent: unknown;
    const { reading, error } = await readBuildingPhoto(att, undefined, async (messages) => {
      sent = messages;
      return '```json\n' + JSON.stringify(VISION) + '\n```';
    });
    expect(error).toBeUndefined();
    expect(reading?.floors?.value).toBe(5);
    expect(reading?.roof?.value).toBe('hip');
    // the image goes to the model as an attachment of the prompt
    expect((sent as Array<{ attachments: unknown[] }>)[0].attachments).toHaveLength(1);
    const failed = await readBuildingPhoto(att, undefined, async () => { throw new Error('model has no vision'); });
    expect(failed.error).toMatch(/vision/);
  });

  it('ignores low-confidence values, marks the rest as from-photo, shops → mixed use', () => {
    const { inputs, sources, confidence } = photoInputsFromReading(parsePhotoReading({ ...VISION, roof: { value: 'gable', confidence: 0.2 } }));
    expect(inputs.roof).toBe(PHOTO_DEFAULTS.roof);
    expect(sources.roof).toBe('default');
    expect(inputs.floors).toBe(5);
    expect(sources.floors).toBe('photo');
    expect(confidence.floors).toBe(0.9);
    expect(inputs.typology).toBe('mixed');
    // without a width reading the width follows the bays
    const w = photoInputsFromReading(parsePhotoReading({ kind: 'exterior', kindConfidence: 0.9, baysPerFloor: { value: 5, confidence: 0.8 } }));
    expect(w.inputs.facadeWidthM).toBe(16);
  });
});

// ─── end to end: reading → brief → sheet set ─────────────────────────────────

describe('building photo → full project', () => {
  const reading = parsePhotoReading(VISION);
  const form = photoInputsFromReading(reading);
  const brief = photoToBrief(form.inputs, form.sources, 'tr');
  const p = brief.building!;

  it('turns the reading into a building brief with from-photo sources', () => {
    expect(brief.kind).toBe('building');
    expect(p.floors).toBe(5);
    expect(p.typology).toBe('mixed');
    expect(p.envelope).toMatchObject({ roof: 'hip', front: 'x0', fromPhoto: true, facadeWidthM: 24, bays: 8 });
    expect(brief.sources.floors).toBe('photo');
    expect(brief.sources.roof).toBe('photo');
    expect(brief.sources.unitsPerFloor).toBe('photo');
    expect(brief.sources.lifts).toBe('default');
    // the fit gets the front facade close to the photo
    expect(Math.abs(p.envelope!.fit!.lengthM - 24)).toBeLessThan(2.5);
    expect(Math.abs(p.envelope!.fit!.windows - 8)).toBeLessThanOrEqual(2);
  });

  it('draws plans, roof, sections and four elevations; the front elevation shows every storey and the hip roof', () => {
    const d = generateDrawingFromBrief(brief, { idPrefix: 'ph' });
    const kinds = d.sheets!.map((s) => s.kind);
    expect(kinds.filter((k) => k === 'plan').length).toBeGreaterThanOrEqual(2);
    expect(kinds.filter((k) => k === 'elevation')).toHaveLength(4);
    expect(kinds.filter((k) => k === 'section')).toHaveLength(2);
    expect(kinds).toContain('roof');
    const front = d.sheets!.find((s) => s.key === 'elev-x0')!;
    expect(front.title).toMatch(/ÖN CEPHE/);
    expect(d.assumptions!.some((a) => a.tr.includes('fotoğrafından'))).toBe(true);

    // every opening of the front facade on every storey above ground appears in the elevation
    const bm = generateBuilding(p);
    const B = bm.levels[bm.levels.length - 1].model.building;
    let expected = 0;
    for (const l of bm.levels) for (const f of l.floors) {
      if (f < 0) continue;
      expected += l.model.openings.filter((o) => o.axis === 'v' && Math.abs(o.at - B.x0) <= 1 && o.rooms.includes('outside') && o.kind !== 'opening').length;
    }
    const fine = d.entities.filter((e) => e.id.startsWith('ph-elev-x0-') && e.layerId === 'layer-arch-elev-fine' && e.geometry.type === 'POLYLINE' && (e.geometry as { vertices: unknown[] }).vertices.length === 4);
    expect(expected).toBeGreaterThanOrEqual(p.floors * 4);
    expect(fine.length).toBe(expected);

    // the hip roof on the front elevation: a closed outline whose ridge is shorter than its eaves
    const hipOutline = d.entities.filter((e) => e.id.startsWith('ph-elev-x0-') && e.layerId === 'layer-arch-elev' && e.geometry.type === 'POLYLINE').some((e) => {
      const v = [...(e.geometry as { vertices: { x: number; y: number }[] }).vertices].sort((a, c) => a.y - c.y);
      if (v.length < 3) return false;
      const yLo = v[0].y, yHi = v[v.length - 1].y;
      const width = (y: number) => { const xs = v.filter((q) => Math.abs(q.y - y) < 1).map((q) => q.x); return Math.max(...xs) - Math.min(...xs); };
      return yHi - yLo > 1500 && width(yLo) > width(yHi) + 2 * EAVE_MM;
    });
    expect(hipOutline).toBe(true);
    const roofLines = d.entities.filter((e) => e.id.startsWith('ph-roof-') && e.layerId === 'layer-arch-roof' && e.geometry.type === 'LINE');
    expect(roofLines.length).toBe(5); // ridge + 4 hips
    expect(d.entities.length).toBeLessThan(7000);
  });

  it('a flat-roof photo keeps the parapet; a gable roof replaces it and exports to DXF', () => {
    const flat = generateDrawingFromBrief(photoToBrief({ ...form.inputs, roof: 'flat' }, form.sources), { idPrefix: 'fl' });
    expect(flat.entities.some((e) => e.id.startsWith('fl-roof-') && e.geometry.type === 'TEXT' && String((e.geometry as { content: string }).content).startsWith('TERAS'))).toBe(true);
    const g = generateDrawingFromBrief(photoToBrief({ ...form.inputs, roof: 'gable', groundCommercial: false, typology: 'residential' }, form.sources), { idPrefix: 'gb' });
    expect(g.entities.some((e) => e.id.startsWith('gb-roof-') && e.geometry.type === 'TEXT' && String((e.geometry as { content: string }).content).startsWith('BEŞİK'))).toBe(true);
    const dxf = generateDXF(g.entities, g.layers);
    expect(dxf).toContain('\r\nA-ROOF\r\n');
    expect(dxf.endsWith('EOF\r\n') || dxf.endsWith('EOF')).toBe(true);
  });

  it('bar typologies put the front on the south facade and fit the count to the width', () => {
    const b = photoToBrief({ ...PHOTO_DEFAULTS, typology: 'school', floors: 3, facadeWidthM: 50, bays: 14, roof: 'shed' }, { typology: 'user', facadeWidthM: 'photo', bays: 'photo' });
    expect(frontSide('school')).toBe('y0');
    expect(b.building!.envelope!.front).toBe('y0');
    expect(Math.abs(b.building!.envelope!.fit!.lengthM - 50)).toBeLessThan(6);
    expect(b.sources['school.classrooms']).toBe('photo');
    expect(b.sources.typology).toBe('text');
    const d = generateDrawingFromBrief(b, { idPrefix: 'sc' });
    expect(d.sheets!.find((s) => s.key === 'elev-y0')!.title).toMatch(/ÖN CEPHE/);
    expect(EAVE_MM).toBe(500);
  });
});
