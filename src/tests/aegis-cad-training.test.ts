import { beforeEach, describe, expect, it, vi } from 'vitest';

const { chat } = vi.hoisted(() => ({ chat: vi.fn() }));
vi.mock('@/lib/ai/providers', async (orig) => ({ ...(await orig<object>()), streamChat: chat }));
vi.mock('@/lib/ai/aiSettingsStore', async (orig) => ({
  ...(await orig<object>()),
  getActiveConnection: () => ({ provider: 'openai', model: 'test', apiKey: 'test-key' }),
}));

import { generateSolidFromPrompt, generateSolidWithAI } from '@/engines/cad/AegisGenerativeEngine';
import { generate2DCadFromPrompt, generate2DCadWithAI, MASTER_2D_CAD_TRAINING_PROMPT } from '@/engines/cad/Aegis2DCadEngine';
import { sanitize2DEntities } from '@/engines/cad/Aegis2DLocalGenerators';
import { reviewAssembly } from '@/engines/cad/AegisAssemblyReview';
import { aiCadTrainingPromptFor, MASTER_AI_CAD_TRAINING_PROMPT } from '@/engines/cad/training/AegisCadTrainingKnowledge';
import { STRUCTURAL_FRAME_EXAMPLES } from '@/engines/cad/training/structuralFrameTraining';
import { buildFrameFromAi, CHASSIS_TEMPLATES } from '@/design-studio/weldments/chassis/chassisTemplates';

const box = (name: string, y: number, w = 100, h = 100) => ({ name, kind: 'box', params: { width: w, height: h, depth: 100 }, position: { x: 0, y, z: 0 } });
const answer = (v: unknown) => JSON.stringify(v);

beforeEach(() => chat.mockReset());

describe('training prompt', () => {
  it('teaches every template to the 3D and 2D model', () => {
    const frames = aiCadTrainingPromptFor('2500x1000 araç şasisi');
    for (const t of CHASSIS_TEMPLATES) {
      expect(frames).toContain(`"${t.id}"`);
      expect(MASTER_2D_CAD_TRAINING_PROMPT).toContain(`"${t.id}"`);
    }
  });

  it('only shows wireframe examples that build cleanly and stand on the floor', () => {
    const ex = STRUCTURAL_FRAME_EXAMPLES.find((e) => 'frame' in e.output)!.output as any;
    const r = buildFrameFromAi(ex.frame);
    expect(r.issues).toEqual([]);
    expect(r.parts).toHaveLength(ex.frame.members.length);
    expect(Math.min(...r.solids.flatMap((s) => s.corners.map((c) => c[1])))).toBeCloseTo(0, 1);
    expect(r.size.map(Math.round)).toEqual([1500, 500, 800]);
    expect(reviewAssembly(r.parts).issues).toEqual([]);
  });
});

describe('3D generation', () => {
  it('turns a template answer into a trimmed, welded chassis in one call', async () => {
    chat.mockResolvedValue(answer({ template: 'ladder-chassis', section: '120x60x5', params: { length: 4000, crossBars: 6 } }));
    const s = await generateSolidWithAI('araç şasisi');
    expect(chat).toHaveBeenCalledTimes(1);
    expect(s.aiSynthesized).toBe(true);
    expect(s.params).toMatchObject({ length: 4000, wall: 5 });
    expect(s.weldBeads!.length).toBeGreaterThan(20);
  });

  it('builds bent sheet with a deck from a template answer', async () => {
    chat.mockResolvedValue(answer({ template: 'ladder-chassis', section: '100x50x4', form: 'channel', deck: { type: 'tray', t: 2 } }));
    const s = await generateSolidWithAI('bükümlü sac şase');
    expect(chat).toHaveBeenCalledTimes(1);
    expect(s.standards).toContain('DIN 6935');
    expect(s.standards).not.toContain('EN 10219');
    expect(s.assemblyParts!.some((p) => p.name === 'Platform sacı')).toBe(true);
    expect(s.reviewIssues).toBeUndefined();
  });

  it('sends a floating part back once and keeps the repaired model', async () => {
    const good = { name: 'ok', parts: [box('base', 50), box('top', 150)] };
    chat.mockResolvedValueOnce(answer({ name: 'bad', parts: [box('base', 50), box('top', 600)] })).mockResolvedValueOnce(answer(good));
    const s = await generateSolidWithAI('iki blok');
    expect(chat).toHaveBeenCalledTimes(2);
    expect(chat.mock.calls[1][0].messages.at(-1).content).toContain('"top"');
    expect(s.name).toBe('ok');
    expect(s.reviewIssues).toBeUndefined();
    // Two 100 mm aluminium cubes: 2 x 2.7 kg
    expect(s.estimatedMassKg).toBeCloseTo(5.4, 1);
  });

  it('keeps the first model and reports the defect when the repair is no better', async () => {
    chat.mockResolvedValue(answer({ name: 'bad', parts: [box('base', 50), box('top', 600)] }));
    const s = await generateSolidWithAI('iki blok');
    expect(chat).toHaveBeenCalledTimes(2);
    // The geometry warning stays on the result after the repair round
    expect((s.aiWarnings ?? []).map((w) => w.message).join()).toMatch(/float/i);
  });

  it('does not pass off a substitute model as the AI answer', async () => {
    chat.mockResolvedValue('sorry, no');
    await expect(generateSolidWithAI('NEMA 23 plaka')).rejects.toMatchObject({ name: 'AiCadGenerationError' });
  });

  it('accepts separate items that stand on the floor', () => {
    const s = generateSolidFromPrompt('ofis masa sandalye');
    expect(reviewAssembly(s.assemblyParts!).issues.filter((i) => i.includes('no valid solid'))).toEqual([]);
  });

  it('builds a chassis locally without any AI connection', () => {
    const s = generateSolidFromPrompt('2000x1200 mm römork şasisi, 80x40x4 kutu profil, 5 travers, 500 kg yük, çelik');
    expect(s.assemblyParts!.length).toBeGreaterThan(8);
    expect(s.params).toMatchObject({ length: 2000, width: 1200, crossBars: 5, payload: 500 });
    expect(chat).not.toHaveBeenCalled();
  });
});

describe('2D generation', () => {
  const dimsOf = (p: string) => generate2DCadFromPrompt(p).entities.filter((e) => e.geometry.type === 'DIMENSION').map((e: any) => e.geometry.value);

  it('draws what was asked instead of one fixed plate', () => {
    expect(dimsOf('IPE 200 çelik profil kesiti')).toEqual([100, 200]);
    expect(dimsOf('NEMA 23 motor plakası 60x60mm')).toContain(47.14);
    expect(dimsOf('DIN 6885 kamalı mil kesiti: mil çapı Ø40mm')).toEqual([40, 12, 5]);
    expect(dimsOf('200x150x12 mm plaka 6xM10')).toEqual([200, 150, 12, 164, 114]); // sizes, thickness, hole pattern
    expect(dimsOf('DN100 PN16 flanş')).toContain(220);
    const flange = generate2DCadFromPrompt('DN100 PN16 flanş').entities.filter((e: any) => e.geometry.type === 'CIRCLE' && e.geometry.radius === 9);
    expect(flange).toHaveLength(8);
  });

  it('draws three chassis views with a cut list', () => {
    const d = generate2DCadFromPrompt('3000x900 mm merdiven tipi araç şasisi, 100x50x4 kutu profil, 5 travers');
    const values = d.entities.filter((e) => e.geometry.type === 'DIMENSION').map((e: any) => e.geometry.value);
    // Three views first, then the part drawings of the cut list
    expect(values.slice(0, 4)).toEqual([3000, 100, 900, 900]);
    expect(values.every((v: number) => v > 0)).toBe(true);
    const texts = d.entities.filter((e: any) => e.geometry.type === 'TEXT').map((e: any) => e.geometry.content);
    expect(texts).toEqual(expect.arrayContaining(['PARÇA RESİMLERİ', '2 adet, 100x50x4, L=3000', '5 adet, 100x50x4, L=800']));
    expect(d.entities.filter((e: any) => e.geometry.type === 'TEXT').some((e: any) => e.geometry.content.includes('100x50x4'))).toBe(true);
    expect(d.entities.length).toBeLessThan(220);
  });

  it('lists flat blanks and keeps the frame visible under the sheet', () => {
    const d = generate2DCadFromPrompt('2500x1000 mm araç şasisi, 4 mm bükümlü sacdan U 100x50x4 profil, 5 travers, üstü 3 mm saç levha kaplı');
    const text = d.entities.filter((e) => e.geometry.type === 'TEXT').map((e: any) => e.geometry.content).join('|');
    expect(text).toContain('U 100x50x4 L=2500');
    expect(text).toContain('açınım');
    expect(text).toContain('PL 2480x980x3');
    const plain = generate2DCadFromPrompt('2500x1000 mm araç şasisi, U 100x50x4 bükümlü profil, 5 travers');
    const lines = (q: typeof d) => q.entities.filter((e) => e.geometry.type === 'POLYLINE').length;
    expect(lines(d)).toBeGreaterThan(lines(plain));
  });

  it('drops broken entities, keeps arc radians and measures dimensions', () => {
    const { entities, issues } = sanitize2DEntities([
      { geometry: { type: 'CIRCLE', center: { x: 0, y: 0 }, radius: 'abc' } },
      { geometry: { type: 'ARC', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2 } },
      { geometry: { type: 'DIMENSION', start: { x: 0, y: 0 }, end: { x: 80, y: 0 }, value: 100, text: '100 mm' } },
    ]);
    expect(entities).toHaveLength(2);
    expect((entities[0].geometry as any).endAngle).toBeCloseTo(Math.PI / 2, 9);
    expect((entities[1].geometry as any)).toMatchObject({ value: 80, text: '80' });
    expect(issues).toHaveLength(2);
  });

  it('asks for one correction and keeps the better drawing', async () => {
    const line = (dimValue: number) => ({
      entities: [
        { geometry: { type: 'RECTANGLE', center: { x: 0, y: 0 }, width: 80, height: 40 } },
        { geometry: { type: 'DIMENSION', start: { x: -40, y: 20 }, end: { x: 40, y: 20 }, value: dimValue } },
      ],
    });
    chat.mockResolvedValueOnce(answer(line(100))).mockResolvedValueOnce(answer({ name: 'fixed', ...line(80) }));
    const d = await generate2DCadWithAI('80x40 plaka');
    expect(chat).toHaveBeenCalledTimes(2);
    expect(d.name).toBe('fixed');
  });
});

describe('specialist training sections', () => {
  it('keeps the master prompt small and adds only the sections a request needs', () => {
    expect(MASTER_AI_CAD_TRAINING_PROMPT).not.toContain('FORMAT M:');
    expect(aiCadTrainingPromptFor('iki blok üst üste')).toBe(MASTER_AI_CAD_TRAINING_PROMPT);
    const machine = aiCadTrainingPromptFor('12 m bantlı konveyör');
    expect(machine).toContain('FORMAT M:');
    expect(machine).not.toContain('"ladder-chassis"');
    expect(aiCadTrainingPromptFor('uzunluğu 15 m yap', 'chassis')).toContain('"ladder-chassis"');
    // ~9k tokens at most for the largest single specialist request
    expect(aiCadTrainingPromptFor('kaynaklı profil şase').length).toBeLessThan(36000);
  });
});
