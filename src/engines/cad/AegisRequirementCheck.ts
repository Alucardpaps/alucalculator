/**
 * Compares an AI answer with the sizes written in the request.
 *
 * The local reader extracts the explicit sizes; differences go into the repair
 * round, and stay visible to the user when the model does not fix them.
 * Tier: heuristic, verified by src/tests/aegis-local-parts.test.ts.
 */

import type { CadEntity } from '@/cad/kernel/types';
import type { DesignPart } from '@/design-studio/designStore';
import { partsExtents } from './AegisAssemblyReview';
import { localDesignParts } from './AegisLibraryParts';
import { readLocalPart } from './local/localParts';
import { readPrompt } from './local/promptReader';

const sides = (parts: DesignPart[]): number[] | null => {
  const b = partsExtents(parts);
  return b ? [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z].sort((p, q) => q - p) : null;
};
const same = (a: number, b: number, rel = 0.01) => Math.abs(a - b) <= Math.max(0.5, rel * b);
const show = (v: number[]) => v.map((x) => Math.round(x * 10) / 10).join(' x ');

/**
 * Overall size and hole count of a 3D answer. Judges only what the text states in
 * full: a part the library knows, without any assumed size.
 */
export function checkRequestedSolid(prompt: string, parts: DesignPart[], isAssembly: boolean): string[] {
  if (!prompt.trim()) return [];
  const want = readLocalPart(prompt);
  if (!want || want.assumed.some((a) => !/^(?:material|bolt circle)/.test(a.en))) return [];
  // Own assemblies differ legitimately, except furniture given by its outer size
  if (isAssembly ? !['table', 'shelf'].includes(want.noun) : Boolean(want.parts)) return [];
  const issues: string[] = [];
  const asked = sides(localDesignParts(want));
  const got = sides(parts);
  // A key groove takes about 2.5 % off the height of a shaft
  const rel = want.noun === 'shaft' ? 0.03 : 0.01;
  if (asked && got && asked.some((v, i) => !same(got[i], v, rel))) {
    issues.push(`Overall size is ${show(got)} mm, but the request describes ${show(asked)} mm.`);
  }
  if (!isAssembly) {
    const count = (p: Pick<DesignPart, 'holes' | 'cuts'>) => (p.holes?.length || 0) + (p.cuts || []).filter((c) => c.type === 'circle').length;
    const n = count(want.solid);
    const have = count(parts[0]) + (parts[0].inner?.length || 0);
    if (n && have !== n) issues.push(`The part has ${have} holes, but the request asks for ${n}.`);
  }
  return issues;
}

/** Sizes of "a x b x c" groups in the request that appear nowhere in a 2D answer. */
export function checkRequestedDrawing(prompt: string, entities: CadEntity[]): string[] {
  const asked = [...new Set(readPrompt(prompt).chains.filter((c) => c.v.length >= 2).flatMap((c) => c.v))];
  if (!asked.length) return [];
  const shown: number[] = [];
  const numbers = (t?: string) => (t?.replace(/,/g, '.').match(/\d+(?:\.\d+)?/g) || []).forEach((n) => shown.push(Number(n)));
  for (const { geometry: g } of entities) {
    if (g.type === 'DIMENSION') { shown.push(g.value); numbers(g.text); }
    if (g.type === 'TEXT') numbers(g.content);
  }
  const missing = asked.filter((v) => !shown.some((s) => same(s, v)));
  return missing.length ? [`Requested sizes without a dimension or note: ${missing.join(', ')} mm. Draw the part to these sizes and dimension them.`] : [];
}
