import { describe, it, expect } from 'vitest';
import { runAiCadPipeline, AiCadGenerationError, evaluateAnswer, type AiCadChat } from '@/engines/cad/ai/aiCadPipeline';
import { planAttachments, imageSupport } from '@/engines/cad/ai/aiCadVision';
import { buildSolidFromAiDoc, mapToValidDesignKind } from '@/engines/cad/AegisGenerativeEngine';
import type { ChatMessage } from '@/lib/ai/providers';
import type { DesignPart } from '@/design-studio/designStore';

/** Recorded model answers (shortened from real-world failure patterns). */
const REC = {
  good: JSON.stringify({
    name: 'Motor stand',
    isAssembly: true,
    parts: [
      { name: 'Base', kind: 'box', params: { width: 200, height: 12, depth: 150 }, position: { x: 0, y: 6, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, materialId: 'steel-s235' },
      { name: 'Motor', kind: 'cylinder', params: { diameter: 80, length: 120 }, position: { x: 0, y: 72, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
    ],
    standards: [],
    explanation: { en: 'ok', tr: 'tamam' },
    features: [],
  }),
  fenced: 'Here is the JSON you asked for:\n```json\n{\n  "name": "Pin", // dowel\n  "kind": "cylinder",\n  "params": { "diameter": "8mm", "length": 40, },\n}\n```\nThe pin is Ø8.',
  malformed: '{"name": "Plate" "kind": "box", "params": {"width": 100}}',
  missingDims: JSON.stringify({ name: 'Shaft', kind: 'cylinder', params: { diameter: 25 } }),
  metres: JSON.stringify({ name: 'Plate', kind: 'box', params: { width: 0.2, height: 0.012, depth: 0.15 } }),
  floating: JSON.stringify({
    name: 'Stand',
    parts: [
      { name: 'Base', kind: 'box', params: { width: 200, height: 12, depth: 150 }, position: { x: 0, y: 6, z: 0 } },
      { name: 'Motor', kind: 'cylinder', params: { diameter: 80, length: 120 }, position: { x: 0, y: 300, z: 0 } },
    ],
  }),
  truncated: '```json\n{"name":"Gearbox","isAssembly":true,"parts":[{"name":"Housing","kind":"box","params":{"width":300,"height":200,"depth":',
};

function recorded(...answers: (string | { text: string; stopReason?: string })[]): { chat: AiCadChat; calls: ChatMessage[][] } {
  const calls: ChatMessage[][] = [];
  let i = 0;
  const chat: AiCadChat = async (messages) => {
    calls.push(messages);
    const a = answers[Math.min(i++, answers.length - 1)];
    return typeof a === 'string' ? { text: a } : a;
  };
  return { chat, calls };
}

const base: ChatMessage[] = [
  { role: 'system', content: 'sys' },
  { role: 'user', content: 'make it' },
];

describe('runAiCadPipeline with recorded answers', () => {
  it('good answer: no repair round', async () => {
    const { chat, calls } = recorded(REC.good);
    const r = await runAiCadPipeline({ messages: base, chat });
    expect(calls.length).toBe(1);
    expect(r.repairRounds).toBe(0);
    expect(r.doc.format).toBe('assembly');
    expect(r.warnings).toEqual([]);
  });

  it('fenced answer with prose, comments, trailing commas and "8mm" strings parses without repair', async () => {
    const { chat, calls } = recorded(REC.fenced);
    const r = await runAiCadPipeline({ messages: base, chat });
    expect(calls.length).toBe(1);
    expect(r.doc.format === 'single' && r.doc.part.params.diameter).toBe(8);
  });

  it('malformed JSON → one repair round with the parse error → fixed answer is used', async () => {
    const { chat, calls } = recorded(REC.malformed, REC.good);
    const r = await runAiCadPipeline({ messages: base, chat });
    expect(calls.length).toBe(2);
    expect(r.usedRepair).toBe(true);
    const repairMsg = calls[1][calls[1].length - 1];
    expect(repairMsg.role).toBe('user');
    expect(repairMsg.content).toMatch(/could not be parsed as JSON/);
    expect(calls[1][calls[1].length - 2]).toEqual({ role: 'assistant', content: REC.malformed });
  });

  it('missing dimension → the repair message names the exact field', async () => {
    const { chat, calls } = recorded(REC.missingDims, REC.fenced);
    await runAiCadPipeline({ messages: base, chat });
    expect(calls[1][calls[1].length - 1].content).toContain('params.length: is required for kind "cylinder"');
  });

  it('answer in metres → unit warning is sent back; if not fixed, the warning stays visible', async () => {
    const fixed = recorded(REC.metres, JSON.stringify({ name: 'Plate', kind: 'box', params: { width: 200, height: 12, depth: 150 } }));
    const r1 = await runAiCadPipeline({ messages: base, chat: fixed.chat });
    expect(fixed.calls[1][fixed.calls[1].length - 1].content).toMatch(/metres/);
    expect(r1.warnings).toEqual([]);

    const stubborn = recorded(REC.metres, REC.metres);
    const r2 = await runAiCadPipeline({ messages: base, chat: stubborn.chat });
    expect(r2.warnings.map((w) => w.code)).toEqual(['units-metres']);
  });

  it('floating part → warning fed into the repair round', async () => {
    const { chat, calls } = recorded(REC.floating, REC.good);
    const r = await runAiCadPipeline({ messages: base, chat });
    expect(calls[1][calls[1].length - 1].content).toMatch(/floats/);
    expect(r.warnings).toEqual([]);
  });

  it('keeps the better first answer when the repair makes it worse', async () => {
    const { chat } = recorded(REC.floating, REC.malformed);
    const r = await runAiCadPipeline({ messages: base, chat });
    expect(r.usedRepair).toBe(false);
    expect(r.warnings.map((w) => w.code)).toEqual(['floating']);
  });

  it('truncated twice → AiCadGenerationError("truncated"), never a partial model', async () => {
    const { chat, calls } = recorded(REC.truncated, { text: REC.truncated, stopReason: 'length' });
    await expect(runAiCadPipeline({ messages: base, chat })).rejects.toMatchObject({ name: 'AiCadGenerationError', code: 'truncated' });
    expect(calls[1][calls[1].length - 1].content).toMatch(/cut off/);
  });

  it('invalid twice → AiCadGenerationError("invalid") listing the field errors', async () => {
    const { chat } = recorded(REC.missingDims, REC.missingDims);
    try {
      await runAiCadPipeline({ messages: base, chat });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(AiCadGenerationError);
      const err = e as AiCadGenerationError;
      expect(err.code).toBe('invalid');
      expect(err.message).toContain('params.length');
      expect(err.rounds).toBe(1);
    }
  });

  it('a stop reason of "max_tokens" marks an unparsable answer as truncated', () => {
    const ev = evaluateAnswer('{"name":"x", "parts": [', 'max_tokens');
    expect(ev.truncated).toBe(true);
  });
});

describe('edit flow (FORMAT C) end to end', () => {
  const scene: DesignPart[] = [
    {
      id: 'ai-part-1',
      name: 'Flange',
      kind: 'tube',
      params: { diameter: 160, innerDiameter: 60, length: 18 },
      position: { x: 0, y: 9, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      color: '#38bdf8',
      visible: true,
      locked: false,
      parentId: null,
      holes: [],
    },
  ];

  it('"make the flange 10 mm thicker and add 6 × M8 on PCD 120" edits the existing part', async () => {
    const holes = Array.from({ length: 6 }, (_, i) => ({ id: `h${i + 1}`, size: 'M8', face: 'top', x: Math.round(60 * Math.cos((i * Math.PI) / 3) * 100) / 100, y: Math.round(60 * Math.sin((i * Math.PI) / 3) * 100) / 100 }));
    const answer = JSON.stringify({ edits: [{ target: 'ai-part-1', params: { length: 28 }, position: { y: 14 }, addHoles: holes }], explanation: { en: 'thicker', tr: 'kalın' } });
    const { chat } = recorded(answer);
    const r = await runAiCadPipeline({ messages: base, chat, validate: { scene, mapKind: mapToValidDesignKind } });
    expect(r.warnings).toEqual([]);
    const solid = buildSolidFromAiDoc(r, { providerLabel: 'test', scene, idSeed: 't' });
    expect(solid.sceneEdit?.changedIds).toEqual(['ai-part-1']);
    const edited = solid.sceneEdit!.parts[0];
    expect(edited.params.length).toBe(28);
    expect(edited.position.y).toBe(14);
    expect(edited.holes).toHaveLength(6);
    expect(edited.id).toBe('ai-part-1');
  });

  it('an edit that leaves the part sunk into the floor gets a warning for that part only', async () => {
    const answer = JSON.stringify({ edits: [{ target: 'ai-part-1', params: { length: 28 } }] });
    const { chat } = recorded(answer, answer);
    const r = await runAiCadPipeline({ messages: base, chat, validate: { scene } });
    expect(r.warnings.map((w) => w.code)).toEqual(['below-floor']);
  });
});

describe('buildSolidFromAiDoc: no invented content', () => {
  it('assembly: mass from geometry, standards only from the answer, bolt size honoured', async () => {
    const answer = JSON.stringify({
      name: 'Bolted',
      parts: [
        { name: 'Base', kind: 'box', params: { width: 100, height: 10, depth: 100 }, position: { x: 0, y: 5, z: 0 }, materialId: 'steel-s235' },
        { name: 'Bolt', kind: 'hex-bolt', params: { size: 'M10', length: 8 }, position: { x: 0, y: 10, z: 0 } },
      ],
    });
    const { chat } = recorded(answer);
    const r = await runAiCadPipeline({ messages: base, chat });
    const solid = buildSolidFromAiDoc(r, { providerLabel: 'test', idSeed: 's' });
    expect(solid.standards).toEqual([]);
    // 100 × 10 × 100 mm steel ≈ 0.785 kg plus the bolt estimate
    expect(solid.estimatedMassKg!).toBeGreaterThan(0.78);
    expect(solid.estimatedMassKg!).toBeLessThan(1.2);
    const bolt = solid.assemblyParts!.find((p) => p.kind === 'hex-bolt')!;
    expect(bolt.params.diameter).toBe(10);
    expect(solid.methodology?.tier).toBe('heuristic');
  });

  it('single part gets a floor-resting position', async () => {
    const { chat } = recorded(JSON.stringify({ name: 'Disc', kind: 'cylinder', params: { diameter: 50, length: 20 } }));
    const r = await runAiCadPipeline({ messages: base, chat });
    const solid = buildSolidFromAiDoc(r, { providerLabel: 'test' });
    expect(solid.groundedPosition).toEqual({ x: 0, y: 10, z: 0 });
  });
});

describe('vision support is reported honestly', () => {
  const img = { name: 'p.png', mimeType: 'image/png' };
  const pdf = { name: 'd.pdf', mimeType: 'application/pdf', extractedText: 'Ø40 120x80' };
  const emptyPdf = { name: 'scan.pdf', mimeType: 'application/pdf', extractedText: '' };

  it('blocks images for text-only models instead of pretending', () => {
    expect(planAttachments('ollama', 'llama3.1', [img]).blocking?.code).toBe('vision-unsupported');
    expect(planAttachments('openrouter', 'deepseek/deepseek-chat-v3-0324:free', [img]).blocking?.code).toBe('vision-unsupported');
    expect(planAttachments('ollama', 'llava', [img]).blocking).toBeUndefined();
  });

  it('native vision for Claude / Gemini, model-dependent notice for auto routing', () => {
    expect(imageSupport('anthropic', 'claude-sonnet-5-5')).toBe('native');
    expect(imageSupport('gemini', 'gemini-flash-latest')).toBe('native');
    expect(planAttachments('openrouter', 'openrouter/auto', [img]).notices.map((n) => n.code)).toEqual(['vision-unknown']);
  });

  it('PDFs: text-only providers get a notice; nothing readable at all is blocked', () => {
    expect(planAttachments('openai', 'gpt-4o-mini', [pdf]).notices.map((n) => n.code)).toEqual(['pdf-text-only']);
    expect(planAttachments('anthropic', 'claude-sonnet-5-5', [pdf]).notices).toEqual([]);
    expect(planAttachments('openai', 'gpt-4o-mini', [emptyPdf]).blocking?.code).toBe('pdf-unreadable');
    expect(planAttachments('openai', 'gpt-4o-mini', [emptyPdf], 'flange 160 mm').notices.map((n) => n.code)).toEqual(['pdf-text-only', 'pdf-no-text']);
  });
});
