/**
 * Places machine parts by world axes and collects the part list and the
 * calculation sheet. Layout only; no formulas.
 */

import type { DesignPart, Point2D } from '@/design-studio/designStore';
import type { HoleItem } from '@/design-studio/holeStandards';
import { add, cross, eulerFromAxes, len, scale, sectionOutline, sub, unit, type V3 } from '@/design-studio/weldments/chassis/frameKernel';
import type { SteelProfile } from '@/data/steelProfileStandards';
import * as THREE from 'three';
import { partVolumeMm3 } from '../AegisAssemblyReview';
import { makePart, r1, type Bi } from '../local/localPartBase';
import type { BomLine, CalcRow } from './machineTypes';

export const COLOR = { frame: '#64748b', dark: '#475569', bright: '#cbd5e1', drive: '#38bdf8', motor: '#f59e0b', rubber: '#1f2937', grey: '#94a3b8', accent: '#10b981' };

const DENSITY: Record<string, number> = { 'S235': 7.85, 'S355': 7.85, 'C45': 7.85, '1.4301': 7.93, 'Kauçuk': 1.15 };

export interface PartInfo {
  /** Size text of the part list. */
  size: string;
  material?: string;
  bought?: boolean;
  color?: string;
  note?: string;
}

const deg = 180 / Math.PI;

export class MachineModel {
  parts: DesignPart[] = [];
  private info: PartInfo[] = [];
  private loose: { name: string; size: string; qty: number }[] = [];

  private push(p: DesignPart, info: PartInfo) {
    this.parts.push(p);
    this.info.push(info);
    return p;
  }

  box(name: string, size: V3, at: V3, info: Partial<PartInfo> = {}, holes: Partial<HoleItem>[] = []) {
    const s = [...size].sort((a, b) => b - a).map(r1).join('x');
    return this.push(
      makePart(name, 'box', { width: r1(size[0]), height: r1(size[1]), depth: r1(size[2]) }, at, info.color ?? COLOR.frame, {
        holes: holes.map((h, i) => ({ id: `h${i}`, type: 'clearance', face: 'top', x: 0, y: 0, size: 'M16', ...h })) as HoleItem[],
      }),
      { size: s, material: 'S235', ...info }
    );
  }

  /** Bought items that are listed but not modelled, such as bolts. */
  listOnly(name: string, size: string, qty: number) {
    if (qty > 0) this.loose.push({ name, size, qty });
  }

  /** Round bar or tube between two points. */
  round(name: string, a: V3, b: V3, d: number, info: Partial<PartInfo> = {}, bore = 0) {
    const L = len(sub(b, a));
    const p = makePart(name, bore ? 'tube' : 'cylinder', bore ? { diameter: r1(d), innerDiameter: r1(bore), length: r1(L) } : { diameter: r1(d), length: r1(L) }, scale(add(a, b), 0.5), info.color ?? COLOR.grey);
    p.rotation = axes(sub(b, a));
    return this.push(p, { size: bore ? `Ø${r1(d)}/${r1(bore)}x${r1(L)}` : `Ø${r1(d)}x${r1(L)}`, material: 'S235', ...info });
  }

  /** Extruded outline between two points; outline y follows `up`, x follows direction x up. */
  prism(name: string, outline: Point2D[], a: V3, b: V3, info: PartInfo, opts: { inner?: Point2D[]; up?: V3; slopes?: [number, number, number, number] } = {}) {
    const L = len(sub(b, a));
    const xs = outline.map((q) => q.x);
    const ys = outline.map((q) => q.y);
    const p = makePart(name, 'profile', {
      width: r1(Math.max(...xs) - Math.min(...xs)), height: r1(Math.max(...ys) - Math.min(...ys)), depth: r1(L), length: r1(L), extrudeDepth: r1(L),
      ...(opts.slopes?.some((v) => v) ? { cutStartX: opts.slopes[0], cutStartZ: opts.slopes[1], cutEndX: opts.slopes[2], cutEndZ: opts.slopes[3] } : {}),
    }, scale(add(a, b), 0.5), info.color ?? COLOR.frame, { outer: outline, inner: opts.inner ? [opts.inner] : undefined, solidOp: 'extrude' });
    p.rotation = axes(sub(b, a), opts.up);
    return this.push(p, { material: 'S235', ...info });
  }

  /** Hot-rolled I or U section; the web stands along `up`, U flanges point to direction x up times `side`. */
  steel(name: string, s: SteelProfile, a: V3, b: V3, opts: { up?: V3; side?: 1 | -1; color?: string; note?: string } = {}) {
    const U = s.name.startsWith('UPN');
    const [h, w, tw, tf] = [s.h / 2, s.b, s.tw, s.tf];
    const k = opts.side ?? 1;
    const outline: Point2D[] = U
      ? [[0, -h], [w, -h], [w, -h + tf], [tw, -h + tf], [tw, h - tf], [w, h - tf], [w, h], [0, h]].map(([x, y]) => ({ x: k * x, y }))
      : [[-w / 2, -h], [w / 2, -h], [w / 2, -h + tf], [tw / 2, -h + tf], [tw / 2, h - tf], [w / 2, h - tf], [w / 2, h], [-w / 2, h], [-w / 2, h - tf], [-tw / 2, h - tf], [-tw / 2, -h + tf], [-w / 2, -h + tf]].map(([x, y]) => ({ x, y }));
    return this.prism(name, outline, a, b, { size: `${s.name} L=${r1(len(sub(b, a)))}`, color: opts.color, note: opts.note }, { up: opts.up });
  }

  /**
   * Square or rectangular hollow section, h along `up`. `a` and `b` are the ends of the
   * centre line; `ends` are the normals of the two saw cuts (square cuts when missing).
   * The part list gives the length over the long points.
   */
  tube(name: string, s: { h: number; b: number; t: number }, a: V3, b: V3, opts: { up?: V3; color?: string; note?: string; ends?: [V3, V3] } = {}) {
    const o = sectionOutline(s);
    const [x, d, w] = frameOf(sub(b, a), opts.up);
    const slope = (n: V3): [number, number] => [x, w].map((v) => { const q = -dot(v, n) / dot(d, n); return Math.abs(q) < 1e-4 ? 0 : Number(q.toFixed(5)); }) as [number, number];
    const slopes = (opts.ends ? [...slope(opts.ends[0]), ...slope(opts.ends[1])] : [0, 0, 0, 0]) as [number, number, number, number];
    const L = sawLength(o.outer, len(sub(b, a)), slopes);
    const angles = [slopes.slice(0, 2), slopes.slice(2)].map(([p, q]) => r1(Math.atan(Math.hypot(p, q)) * deg));
    const cut = angles.some((v) => v >= 0.1) ? ` (${angles.sort((p, q) => q - p).map((v) => `${v}°`).join('/')})` : '';
    return this.prism(name, o.outer, a, b, { size: `${s.h}x${s.b}x${s.t} L=${r1(L)}${cut}`, color: opts.color, note: opts.note }, { inner: o.inner, up: opts.up, slopes });
  }

  /** Solid of revolution about a vertical axis; profile in (radius, height), origin at `at`. */
  turned(name: string, profile: Point2D[], at: V3, info: PartInfo) {
    const R = Math.max(...profile.map((q) => q.x));
    const H = Math.max(...profile.map((q) => q.y)) - Math.min(...profile.map((q) => q.y));
    return this.push(makePart(name, 'profile', { width: r1(2 * R), height: r1(H), depth: r1(2 * R) }, at, info.color ?? COLOR.frame, { outer: profile, solidOp: 'revolve' }), { material: 'S235', ...info });
  }

  /** Four-pole IEC motor along `dir`, its face at `at`. */
  motor(kW: number, frame: number, at: V3, dir: V3) {
    const d = unit(dir);
    this.round(`Elektrik motoru ${kW} kW`, at, add(at, d, 3.6 * frame), 1.9 * frame, { size: `IEC ${frame}, 4 kutup`, bought: true, color: COLOR.motor });
    return add(at, d, 3.6 * frame);
  }

  /** Turns every part from index `from` on about a Z-parallel axis through the origin. */
  tiltZ(angle: number, from = 0) {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle / deg);
    for (const p of this.parts.slice(from)) {
      const v = new THREE.Vector3(p.position.x, p.position.y, p.position.z).applyQuaternion(q);
      const e = new THREE.Euler().setFromQuaternion(
        q.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rotation.x / deg, p.rotation.y / deg, p.rotation.z / deg, 'XYZ'))), 'XYZ'
      );
      p.position = { x: v.x, y: v.y, z: v.z };
      p.rotation = { x: e.x * deg, y: e.y * deg, z: e.z * deg };
    }
  }

  /**
   * Copies every part to the given X offsets (the parts themselves move to the first one).
   * `keep(part, copy)` drops a part from one copy, e.g. a column shared by two spans.
   */
  repeatX(offsets: number[], keep: (p: DesignPart, copy: number) => boolean = () => true) {
    const src = this.parts.map((p, i) => [structuredClone(p), this.info[i]] as const);
    this.parts = [];
    this.info = [];
    offsets.forEach((dx, copy) => {
      for (const [p, info] of src) {
        if (!keep(p, copy)) continue;
        const c: DesignPart = { ...structuredClone(p), id: copy === 0 ? p.id : `${p.id}-s${copy}` };
        c.position = { ...p.position, x: p.position.x + dx };
        this.push(c, info);
      }
    });
    this.loose = this.loose.map((q) => ({ ...q, qty: q.qty * offsets.length }));
  }

  lift(dy: number, from = 0) {
    for (const p of this.parts.slice(from)) p.position = { ...p.position, y: p.position.y + dy };
  }

  /** Groups equal parts; mass from the real meshes, only for parts that are made. */
  bom(): BomLine[] {
    const lines = new Map<string, BomLine>();
    const cache = new Map<string, number>();
    this.parts.forEach((p, i) => {
      const q = this.info[i];
      const key = `${p.name}|${q.size}|${q.material}`;
      const line = lines.get(key) ?? { item: lines.size + 1, name: p.name, qty: 0, size: q.size, material: q.bought ? 'Satın alma' : q.material!, bought: Boolean(q.bought), massKg: q.bought ? undefined : 0, partId: p.id, note: q.note };
      line.qty += 1;
      if (!q.bought) {
        if (!cache.has(key)) cache.set(key, (partVolumeMm3(p) * (DENSITY[q.material!] ?? 7.85)) / 1e6);
        line.massKg! += cache.get(key)!;
      }
      lines.set(key, line);
    });
    this.loose.forEach((q) => lines.set(`loose|${q.name}|${q.size}`, { item: lines.size + 1, ...q, material: 'Satın alma', bought: true }));
    return [...lines.values()].map((l) => ({ ...l, massKg: l.massKg == null ? undefined : Number(l.massKg.toFixed(1)) }));
  }
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Length over the long points of a bar with sloping ends (y = ±L/2 + x·sx + z·sz). */
export function sawLength(outline: Point2D[], L: number, [ax, az, bx, bz]: [number, number, number, number]): number {
  return L + Math.max(...outline.map((q) => q.x * bx + q.y * bz)) - Math.min(...outline.map((q) => q.x * ax + q.y * az));
}

const axes = (dir: V3, upHint?: V3) => eulerFromAxes(...frameOf(dir, upHint));

/** Local axes of a bar: section x, length, section y. */
function frameOf(dir: V3, upHint?: V3): [V3, V3, V3] {
  const d = unit(dir);
  const hint: V3 = upHint && Math.abs(d[0] * upHint[0] + d[1] * upHint[1] + d[2] * upHint[2]) < 0.999 ? upHint : Math.abs(d[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0];
  const w = unit(sub(hint, scale(d, hint[0] * d[0] + hint[1] * d[1] + hint[2] * d[2])));
  return [cross(d, w), d, w];
}

const digits = (v: number) => (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : Math.abs(v) >= 1 ? 2 : 3);

/** Collects calculation rows. */
export class CalcSheet {
  rows: CalcRow[] = [];
  add(tr: string, en: string, symbol: string, expr: string, value: number, unit: string, source: string): number {
    this.rows.push({ tr, en, symbol, expr, value: Number(value.toFixed(digits(value))), unit, source });
    return value;
  }
  /** Value must not exceed the limit (or must reach it, with `atLeast`). */
  check(tr: string, en: string, symbol: string, expr: string, value: number, limit: number, unit: string, source: string, fix: Bi, atLeast = false): boolean {
    const ok = atLeast ? value >= limit * 0.9999 : value <= limit * 1.0001;
    this.rows.push({ tr, en, symbol, expr, value: Number(value.toFixed(digits(value))), unit, source, limit: Number(limit.toFixed(digits(limit))), ok, fix: ok ? undefined : fix });
    return ok;
  }
}
