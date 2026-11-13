/**
 * Taper pipe thread dynamic block: registered, driven by the shared tables (taperThreadSpec),
 * true 1:32-per-side cones in 2D, make-up assembly arithmetic, 3D parts.
 */
import { describe, it, expect } from 'vitest';
import { DYNAMIC_BLOCKS } from '@/cad/blocks/dynamic/registry';
import { DYN_TAPER_THREAD, TAPER_THREAD_OPTIONS } from '@/cad/blocks/dynamic/definitions/taperThread';
import { allTaperThreads, taperThreadSpec, makeUpOf } from '@/lib/fastener/taperThreadSpec';
import { NPT_STANDARD } from '@/lib/fastener/nptStandard';
import { BSPT_STANDARD } from '@/lib/fastener/bsptStandard';

const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);
type Ln = { s: { x: number; y: number }; e: { x: number; y: number } };
function lines(params: Record<string, any>): Ln[] {
  return DYN_TAPER_THREAD.generate2D(params, { x: 0, y: 0 })
    .map((e) => e.geometry as any).filter((g) => g.type === 'LINE').map((g) => ({ s: g.start, e: g.end }));
}
const slopeOf = (l: Ln) => Math.abs((l.e.y - l.s.y) / (l.e.x - l.s.x));

describe('taper thread dynamic block', () => {
  it('is registered and lists every NPT / NPTF / R size from the tables (no second copy)', () => {
    expect(DYNAMIC_BLOCKS.some((b) => b.id === 'dyn_taper_thread')).toBe(true);
    expect(TAPER_THREAD_OPTIONS).toHaveLength(NPT_STANDARD.length * 2 + BSPT_STANDARD.length);
    expect(allTaperThreads()).toHaveLength(TAPER_THREAD_OPTIONS.length);
  });

  for (const thread of ['npt:1/16', 'npt:1/2', 'nptf:2', 'bspt:1/2', 'bspt:4']) {
    it(`${thread}: nipple cone lines have slope 1/32 and span the threaded length`, () => {
      const s = taperThreadSpec(...(thread.split(':') as ['npt', string]))!;
      const ls = lines({ thread, part: 'nipple' }).filter((l) => Math.abs(l.e.x - l.s.x) > 1e-6 && Math.abs(l.e.y - l.s.y) > 1e-9);
      // 3 cone lines per side
      expect(ls.filter((l) => Math.abs(Math.abs(l.e.x - l.s.x) - s.Lt) < 1e-6 && Math.abs(slopeOf(l) - 1 / 32) < 1e-9)).toHaveLength(6);
    });
  }

  it('port: female cone lines close inward at 1/32 per side', () => {
    const s = taperThreadSpec('npt', '1/2')!;
    const ls = lines({ thread: 'npt:1/2', part: 'port' }).filter((l) => Math.abs(Math.abs(l.e.x - l.s.x) - s.L2) < 1e-6 && Math.abs(slopeOf(l) - 1 / 32) < 1e-9);
    expect(ls).toHaveLength(6);
    for (const l of ls) expect(Math.abs(l.e.y)).toBeLessThan(Math.abs(l.s.y)); // narrower at depth
  });

  it('assembly: the nipple small end sits `engagement` deep, engagement grows by P per turn', () => {
    const s = taperThreadSpec('npt', '1/2')!;
    const at = (turns: number) => {
      const mk = makeUpOf(s, { turnsPastHandTight: turns });
      const free = lines({ thread: 'npt:1/2', part: 'assembly', turns }).filter((l) => Math.abs(l.s.x - l.e.x) < 1e-9 && Math.abs(l.s.x - mk.engagement) < 1e-6);
      return { mk, free: free.length };
    };
    const a0 = at(0), a3 = at(3);
    expect(a0.free).toBeGreaterThan(0);
    expect(a3.free).toBeGreaterThan(0);
    near(a3.mk.engagement - a0.mk.engagement, 3 * s.pitch, 1e-9);
  });

  it('3D parts follow the cone (largest segment at the base/shoulder) and exist for every state', () => {
    const s = taperThreadSpec('npt', '1/2')!;
    const parts = DYN_TAPER_THREAD.generate3D({ thread: 'npt:1/2', part: 'nipple' });
    const dias = parts.map((p) => p.params!.diameter as number);
    expect(parts.length).toBeGreaterThanOrEqual(8);
    expect(dias[0]).toBeGreaterThan(dias[dias.length - 1]); // shoulder (large) at the base, free end on top
    expect(dias[dias.length - 1]).toBeGreaterThan(s.dTipMajor - 0.1);
    for (const part of ['port', 'plug', 'coupling', 'assembly']) expect(DYN_TAPER_THREAD.generate3D({ thread: 'npt:1/2', part }).length).toBeGreaterThan(0);
  });

  it('2D block carries the designation and the labelled taper angle', () => {
    const texts = DYN_TAPER_THREAD.generate2D({ thread: 'npt:1/2', part: 'nipple' }, { x: 0, y: 0 }).map((e) => (e.geometry as any).content).filter(Boolean).join(' | ');
    expect(texts).toContain('1/2-14 NPT');
    expect(texts).toContain('Included taper angle 3.58°');
    expect(texts).toContain('half angle 1°47′24″');
  });
});
