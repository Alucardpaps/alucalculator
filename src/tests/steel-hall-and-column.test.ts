import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { parseDXF } from '@/cad/dxf/DxfParser';
import { reviewAssembly } from '@/engines/cad/AegisAssemblyReview';
import { generate2DCadFromPrompt } from '@/engines/cad/Aegis2DCadEngine';
import { generateSolidFromPrompt } from '@/engines/cad/AegisGenerativeEngine';
import { reviseLocally, type DesignSource } from '@/engines/cad/designRevision';
import { bodiesOf } from '@/engines/cad/local/localDrawing';
import { findMachine, parseMachinePrompt } from '@/engines/cad/machine/machineProject';
import { machinePlates, machinePlatesDxf } from '@/engines/cad/machine/machinePlates';

// Whole buildings with hole CSG: slow when the full suite runs in parallel
vi.setConfig({ testTimeout: 60000 });

const design = (p: string) => parseMachinePrompt(p)!;
const row = (p: string, symbol: string) => design(p).calc.find((r) => r.symbol === symbol)!.value;
const names = (p: string) => new Set(design(p).parts.map((q) => q.name));
const revise = (prompt: string, texts: string[]) => {
  let s = generateSolidFromPrompt(prompt).source!;
  for (const t of texts) {
    const r = reviseLocally(s, t);
    expect(r.source, `${t}: ${r.note?.tr}`).toBeTruthy();
    s = r.source!;
  }
  return (s as Extract<DesignSource, { type: 'machine' }>).given;
};

describe('steel hall and roof', () => {
  it('reads sizes, loads, slope and options', () => {
    expect(design('12x30 m çelik hangar, saçak yüksekliği 5 m, kar yükü 1 kN/m²').given).toEqual({ span: 12000, length: 30000, height: 5000, snow: 1 });
    const roof = design('çelik çatı 10x20 m betonarme kolon üstü, eğim %20').given;
    expect(roof).toMatchObject({ span: 10000, length: 20000, columns: 0 });
    expect(roof.pitch).toBeCloseTo(11.31, 2);
    expect(design('20x40 m portal çerçeveli çelik yapı, rüzgar 100 km/h, kar 150 kg/m2').given).toMatchObject({ system: 2 });
    expect(design('20x40 m portal çerçeveli çelik yapı, rüzgar 108 km/h').given.wind).toBeCloseTo(30, 6);
    expect(design('24x60 m makaslı hangar yükseklik 8 m 5 ton gezer vinç').given).toMatchObject({ crane: 5, system: 1, height: 8000 });
  });

  it('does not take other things for a roof', () => {
    expect(findMachine('5 ton portal vinç, açıklık 8 m')!.id).toBe('gantry-crane');
    expect(findMachine('100 ton hidrolik pres')!.id).toBe('hydraulic-press');
    for (const p of ['160x100x20 plaka', 'makaslı platform']) expect(findMachine(p), p).toBeNull();
  });

  it('matches hand calculations', () => {
    // EN 1991-1-3: 0.8 up to 30 degrees, 0.8 (60 - 35) / 30 at 35 degrees
    expect(row('10x20 m çelik çatı kar 1 kN/m2 eğim 10 derece', 's')).toBeCloseTo(0.8, 3);
    expect(row('10x20 m çelik çatı kar 1 kN/m2 eğim 35 derece', 's')).toBeCloseTo(0.667, 3);
    // Roof on walls: each support carries half of the frame load, 1.35 G + 1.5 S
    const d = design('çelik çatı 10x20 m duvar üstü kar 1 kN/m2 rüzgar 15 m/s');
    const steel = d.parts.length && d.calc.find((r) => r.symbol === 'g')!.value * 0.00981;
    const half = (g: number) => (1.35 * g + 1.5 * 0.8) * 5 * 5;
    const N = d.calc.find((r) => r.symbol === 'N_Ed')!.value;
    expect(N).toBeGreaterThan(half(0.15));
    expect(N).toBeLessThan(half(0.15 + steel) * 1.05);
  });

  it('is a complete roof and passes its checks over the usual range', () => {
    const n = names('12x30 m çelik hangar');
    for (const p of ['Üst başlık', 'Alt başlık', 'Dikme', 'Çapraz', 'Aşık', 'Çatı rüzgâr çaprazı', 'Cephe rüzgâr çaprazı', 'Saçak bağ kirişi', 'Kalkan kolonu', 'Alt başlık bağı', 'Taban levhası']) expect(n, p).toContain(p);
    for (const p of ['Mertek', 'Guse gövde levhası', 'Mahya alın levhası', 'Alt başlık desteği']) expect(names('20x40 m portal çerçeve hangar'), p).toContain(p);
    expect(names('15x30 m hangar 3,2 ton gezer vinç, yükseklik 7 m')).toContain('Vinç yolu kirişi');
    expect(names('10x20 m çatı kaplamalı')).toContain('Çatı paneli');
    for (const p of ['6x6 m çatı', '12x30 m çelik hangar, kar yükü 1 kN/m²', '8x15 m portal çerçeve hangar', '20x40 m portal çerçeveli çelik yapı saçak 6 m', '24x60 m makaslı hangar yükseklik 8 m 5 ton gezer vinç', 'çelik çatı 10x20 m beton üstü, eğim %20', '15x30 m depo binası cephe kaplamalı']) {
      const d = design(p);
      expect(d.issues, p).toEqual([]);
      expect(reviewAssembly(d.parts).issues, p).toEqual([]);
    }
  }, 60000);

  it('gets heavier with snow', () => {
    expect(design('16x32 m hangar kar 2,5 kN/m2').massKg).toBeGreaterThan(design('16x32 m hangar kar 0,75 kN/m2').massKg * 1.1);
  });

  it('takes revisions', () => {
    const g = revise('12x30 m çelik hangar', ['açıklığı 15 m yap', 'portal çerçeve olsun', 'eğim %15 olsun', 'kar yükü 1,5 kN/m2 olsun', 'çatı kaplaması ekle']);
    expect(g).toMatchObject({ span: 15000, length: 30000, system: 2, snow: 1.5, cover: 1 });
    expect(g.pitch).toBeCloseTo(8.53, 2);
    expect(revise('12x30 m çelik hangar', ['5 ton gezer vinç ekle', 'saçak yüksekliğini 7 m yap'])).toMatchObject({ crane: 5, height: 7000 });
  }, 60000);

  it('draws each frame once', () => {
    const d = generate2DCadFromPrompt('12x30 m çelik hangar');
    expect(d.machine!.def.id).toBe('steel-building');
    expect(d.entities.length).toBeLessThan(6000);
  });
});

/** World extent of every part with a name. */
const extents = (p: string, name: string) => {
  const d = design(p);
  return d.parts.flatMap((q, i) => (q.name === name ? [new THREE.Box3().setFromPoints(bodiesOf([d.parts[i]])[0].points.map((v) => new THREE.Vector3(...v)))] : []));
};

describe('plates point the right way', () => {
  it('column machine', () => {
    const p = 'kolonlu makine gövdesi, C kol 5 kızak, 2 ton, yarıçap 500 mm';
    const arms = extents(p, 'C kol yan sacı');
    expect(arms).toHaveLength(2);
    for (const b of arms) expect(b.min.x).toBeGreaterThan(50);
    const column = extents(p, 'Kolon yan sacı');
    const outside = Math.max(...column.map((b) => b.max.z));
    for (const b of [...extents(p, 'Kolon yan takviyesi'), ...extents(p, 'Taban takviye üçgeni')]) expect(Math.max(b.max.z, -b.min.z)).toBeGreaterThan(outside + 90);
    for (const b of extents('C gövdeli 10 ton boğaz 400 mm', 'Baş konsolu yan sacı')) expect(b.min.x).toBeGreaterThan(50);
  });

  it('the drawing shows the open C, not its hull', () => {
    const d = design('kolonlu makine gövdesi, C kol 5 kızak, 2 ton, yarıçap 500 mm');
    const body = bodiesOf(d.parts.filter((q) => q.name === 'C kol yan sacı'))[0];
    expect(body.outline?.axis).toBe(2);
    expect(body.outline!.points.length).toBe(d.parts.find((q) => q.name === 'C kol yan sacı')!.outer!.length);
  });

  it('portal haunches and crane corbels point into the hall', () => {
    for (const [p, name] of [['20x40 m portal çerçeve hangar', 'Guse gövde levhası'], ['20x40 m hangar 5 ton gezer vinç yükseklik 8 m', 'Vinç konsolu gövdesi']]) {
      const list = extents(p, name);
      expect(list.length).toBeGreaterThan(4);
      for (const b of list) expect(Math.max(b.max.x, -b.min.x), name).toBeLessThan(10000);
    }
  });
});

describe('column machine body', () => {
  it('reads the head type', () => {
    expect(design('kolonlu makine gövdesi, C kol radyal 5 kızak, 2 ton, yarıçap 500 mm').given).toEqual({ force: 2, reach: 500, head: 2, slides: 5 });
    expect(design('C gövdeli 10 ton boğaz 400 mm').given).toMatchObject({ force: 10, reach: 400, head: 1 });
  });

  it('passes its checks over the usual range', () => {
    for (const p of ['makine gövdesi', 'kolonlu makine gövdesi, C kol radyal 5 kızak, 2 ton, yarıçap 500 mm', 'C gövdeli 10 ton boğaz 400 mm', 'kolonlu makine 20 ton boğaz 800 mm tabla 1200x800', 'C kol 7 kızak 5 ton yarıçap 900 mm', 'C kol 3 kızak 1 ton yarıçap 300 mm']) {
      const d = design(p);
      expect(d.issues, p).toEqual([]);
      expect(reviewAssembly(d.parts).issues, p).toEqual([]);
      expect(d.bom.every((l) => l.bought || l.massKg! > 0), p).toBe(true);
    }
  });

  it('takes revisions', () => {
    expect(revise('kolonlu makine gövdesi, C kol 5 kızak, 2 ton', ['yarıçapı 700 yap', '3 kızak olsun', 'kuvveti 3 ton yap'])).toMatchObject({ reach: 700, slides: 3, force: 3 });
  });
});

describe('laser plates of a machine', () => {
  it('writes contours, holes and labels', () => {
    const d = design('kolonlu makine gövdesi, C kol 5 kızak, 2 ton, yarıçap 500 mm');
    const plates = machinePlates(d);
    expect(plates.map((p) => p.names[0])).toEqual(expect.arrayContaining(['Kaide taban sacı', 'C kol yan sacı', 'Kolon iç perdesi']));
    expect(plates.every((p) => p.tMm <= 40)).toBe(true);
    const foot = plates.find((p) => p.names[0] === 'Kaide taban sacı')!;
    expect(foot.holes).toHaveLength(8);
    expect(foot.holes[0].d).toBe(22);
    const { entities } = parseDXF(machinePlatesDxf(d));
    expect(entities.filter((e) => e.geometry.type === 'POLYLINE')).toHaveLength(plates.reduce((n, p) => n + 1 + (p.openings?.length ?? 0), 0));
    const texts = entities.filter((e) => e.geometry.type === 'TEXT').map((e) => (e.geometry as { content: string }).content).join('|');
    for (const t of ['S235', 'Adet: 2', 'Toplam a']) expect(texts).toContain(t);
  });
});

describe('production details', () => {
  it('truss joints have bolt holes inside the column and a bolt line', () => {
    const d = design('15x30 m çelik hangar, saçak yüksekliği 5 m, eğim %15, kar yükü 1 kN/m²');
    const col = d.bom.find((l) => l.name === 'Kolon')!;
    const L = Number(/L=([\d.]+)/.exec(col.size)![1]);
    const rows = /alt uçtan ([\d, ]+) mm/.exec(col.note!)![1].split(', ').map(Number);
    expect(rows).toHaveLength(4);
    for (const y of rows) expect(y).toBeLessThan(L - 20);
    const plates = machinePlates(d).filter((p) => /birleşim|bağlantı/.test(p.names[0]));
    expect(plates.length).toBe(4);
    for (const p of plates) expect(p.holes).toHaveLength(4);
    expect(d.bom.find((l) => l.name.startsWith('Cıvata'))!.qty).toBe(4 * 2 * 3 * 7);
    expect(d.calc.filter((r) => r.symbol === 'F_t' && r.ok === false)).toEqual([]);
  });

  it('web members carry their saw angles', () => {
    const d = design('15x30 m çelik hangar');
    const web = d.bom.filter((l) => l.name === 'Çapraz');
    expect(web.length).toBeGreaterThan(2);
    for (const l of web) expect(l.size).toMatch(/\(\d+(\.\d)?°\/\d+(\.\d)?°\)/);
  });

  it('every radial slide of the C-arm has a motor and the cover has an opening', () => {
    const d = design('kolonlu makine gövdesi, C kol radyal 5 kızak, 3 ton, yarıçap 500 mm, strok 400 mm');
    expect(d.parts.filter((p) => p.name.startsWith('Elektrik motoru 0.')).length).toBe(5);
    const plates = machinePlates(d);
    expect(plates.find((p) => p.names[0] === 'Kaide yan sacı (kapaklı)')!.openings).toHaveLength(1);
    expect(plates.find((p) => p.names[0] === 'Kolon baş levhası')!.holes).toHaveLength(1);
    expect(plates.map((p) => p.names[0])).toContain('C kol uç sacı');
  });
});
