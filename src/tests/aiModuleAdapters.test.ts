/**
 * Module adapter coverage — computed from the registries, never typed. Prints the
 * matrix (module → bus / AI tool / 3D / 2D / Flow) and guards the priority modules.
 */
import { describe, it, expect } from 'vitest';
import { adapterMatrix, resolveRouteAdapter, flowFileFor, blockById, blockParams, publishCalculatorValues } from '@/lib/ai/moduleAdapters';
import { read, clearBus } from '@/system/parameterBus';

describe('module adapters', () => {
  it('reports the adapter matrix', async () => {
    const rows = await adapterMatrix();
    const count = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length;
    const tick = (b: boolean) => (b ? '✓' : '·');
    process.stdout.write(`\n[adapters] ${rows.length} modules · bus ${count((r) => r.bus)} · live ${count((r) => r.live)} · AI ${count((r) => r.ai)} · 3D ${count((r) => r.d3)} · 2D ${count((r) => r.d2)} · Flow ${count((r) => r.flow)}\n`);
    for (const r of rows) process.stdout.write(`  ${r.key.padEnd(34)} bus ${tick(r.bus)}  live ${tick(r.live)}  AI ${tick(r.ai)}  3D ${tick(r.d3)}  2D ${tick(r.d2)}  Flow ${tick(r.flow)}\n`);
    expect(count((r) => r.ai)).toBeGreaterThan(rows.length / 2);
    // every priority page carries its on-screen values to AeGiS and Flow
    for (const route of ['/gears/', '/bearings/', '/bolt-torque/', '/advanced-spring/', '/welding/', '/fits/', '/press-fit/', '/beam-deflection/', '/column-buckling/', '/pressure-vessel/', '/sheet-metal/', '/wire-rope/', '/linear-motion/', '/shafts/']) {
      const row = rows.find((r) => r.key === route);
      expect(row, route).toBeDefined();
      expect(row!.live && row!.ai && row!.flow, route).toBe(true);
    }
  }, 120000);

  it('priority modules have AI + Flow (+ 2D/3D where a part exists)', async () => {
    for (const [route, title, block] of [
      ['/bearings/', 'Bearings', true],
      ['/bolt-torque/', 'Bolt torque', true],
      ['/gears/', 'Gears', true],
      ['/welding/', 'Welding', false],
      ['/beam-deflection/', 'Beam deflection', true],
      ['/column-buckling/', 'Column buckling', true],
      ['/pressure-vessel/', 'Pressure vessel', true],
      ['/sheet-metal/', 'Sheet metal', false],
    ] as const) {
      const a = await resolveRouteAdapter(route, title);
      expect(a.aiCapabilityId, route).toBeTruthy();
      expect(a.flowNodeId, route).toBeTruthy();
      if (block) expect(a.blockId, route).toBeTruthy();
    }
  }, 60000);

  it('builds a Flow graph: node prefilled + report node wired', () => {
    const f = flowFileFor('mech-column-buckling', { P: 120000, L: 3000 })!;
    expect(f.nodes[0].data).toMatchObject({ schemaId: 'mech-column-buckling', P: 120000, L: 3000 });
    expect(f.nodes[1].data.schemaId).toBe('export-pdf-report');
    expect(f.edges.map((e) => e.sourceHandle)).toContain('validation_report');
  });

  it('dynamic block params: defaults overridden by same-named values', () => {
    const b = blockById('dyn_involute_gear')!;
    const p = blockParams(b, { teeth: 31, nonsense: 1 });
    expect(p.teeth).toBe(31);
    expect('nonsense' in p).toBe(false);
    expect(b.generate2D(p, { x: 0, y: 0 }).length).toBeGreaterThan(0);
  });

  it('calculator values reach the bus in semantic units (kN → N explicitly)', () => {
    clearBus();
    publishCalculatorValues('bolt-stress', 'Bolt', [{ key: 'load', unit: 'kN' }, { key: 'grade', unit: '-' }], { load: 25, grade: 8.8 }, [{ key: 'stressArea', unit: 'mm2' }], { stressArea: 84.3 });
    expect(read('calc.bolt-stress.load', 'force_n')?.value).toBe(25000);
    expect(read('calc.bolt-stress.grade', 'number')?.value).toBe(8.8);
    expect(read('calc.bolt-stress.stressArea')?.verified).toBe(true);
  });
});
