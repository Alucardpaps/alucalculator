/**
 * AluCAD OS — Solid mesh from an exact gear / pulley outline (no React).
 *
 * Straight extrusion, or helicoidal sweep for helical gears: each transverse layer is the
 * exact transverse profile rotated by θ(z) = z·tanβ / r (true helicoid). Caps share their
 * ring positions with the side walls, so the solid is closed (watertight for STL / STEP-mesh
 * export). Only imported by 3D code paths (Three.js is loaded lazily there).
 *
 * Methodology: Heuristic tier (mesh construction), verified in src/tests/gear-exact-kernel.test.ts.
 */

import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2 } from 'three';
import type { Pt } from './envelope';
import type { GearOutline } from './involuteGear';
import { signedArea } from './profile';

export interface SweepOptions {
    /** Face width along +Z (mm). */
    length: number;
    /** Rotation per mm along Z (rad/mm); 0 = spur. */
    twistPerMm?: number;
    /** Z of the first face (default −length/2). */
    z0?: number;
    /** Max angular step between layers (rad), default 0.02. */
    maxStep?: number;
}

export interface MeshArrays {
    positions: Float32Array;
    indices: Uint32Array;
}

function orient(loop: Pt[], ccw: boolean): Pt[] {
    const a = signedArea(loop);
    return (a > 0) === ccw ? loop : loop.slice().reverse();
}

export function sweepOutline(outline: GearOutline, opts: SweepOptions): MeshArrays {
    const L = opts.length;
    const z0 = opts.z0 ?? -L / 2;
    const twist = opts.twistPerMm ?? 0;
    const total = twist * L;
    const layers = twist === 0 ? 1 : Math.min(400, Math.max(2, Math.ceil(Math.abs(total) / (opts.maxStep ?? 0.02))));
    const outer = orient(outline.outer, true);
    const holes = outline.holes.map((h) => orient(h, false));
    const loops = [outer, ...holes];
    const pos: number[] = [];
    const idx: number[] = [];

    // Side walls.
    for (const loop of loops) {
        const n = loop.length;
        const base = pos.length / 3;
        for (let l = 0; l <= layers; l++) {
            const z = z0 + (L * l) / layers;
            const th = twist * (z - z0);
            const c = Math.cos(th);
            const s = Math.sin(th);
            for (const p of loop) pos.push(c * p.x - s * p.y, s * p.x + c * p.y, z);
        }
        for (let l = 0; l < layers; l++) {
            const r0 = base + l * n;
            const r1 = base + (l + 1) * n;
            for (let i = 0; i < n; i++) {
                const j = (i + 1) % n;
                // Outer loop CCW, holes CW → outward-facing normals with this winding.
                idx.push(r0 + i, r0 + j, r1 + j, r0 + i, r1 + j, r1 + i);
            }
        }
    }

    // Caps.
    const contour = outer.map((p) => new Vector2(p.x, p.y));
    const holeVecs = holes.map((h) => h.map((p) => new Vector2(p.x, p.y)));
    const tris = ShapeUtils.triangulateShape(contour, holeVecs);
    const flat: Pt[] = [...outer, ...holes.flat()];
    for (const [cap, z] of [[0, z0], [1, z0 + L]] as const) {
        const th = cap === 1 ? total : 0;
        const c = Math.cos(th);
        const s = Math.sin(th);
        const base = pos.length / 3;
        for (const p of flat) pos.push(c * p.x - s * p.y, s * p.x + c * p.y, z);
        for (const t of tris) {
            const [a, b, d] = t;
            const pa = flat[a], pb = flat[b], pd = flat[d];
            const ccw = (pb.x - pa.x) * (pd.y - pa.y) - (pb.y - pa.y) * (pd.x - pa.x) > 0;
            // Top cap faces +Z (CCW seen from +Z), bottom cap faces −Z.
            const wantCcw = cap === 1;
            if (ccw === wantCcw) idx.push(base + a, base + b, base + d);
            else idx.push(base + a, base + d, base + b);
        }
    }
    return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

export function meshToGeometry(m: MeshArrays): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(m.positions, 3));
    g.setIndex(new BufferAttribute(m.indices, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
}

/** Signed volume of a closed triangle mesh (divergence theorem). */
export function meshVolume(m: MeshArrays): number {
    const p = m.positions;
    let v = 0;
    for (let i = 0; i < m.indices.length; i += 3) {
        const a = m.indices[i] * 3, b = m.indices[i + 1] * 3, c = m.indices[i + 2] * 3;
        v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
            - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c])
            + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    }
    return v / 6;
}

/** Binary-free ASCII STL text for a mesh. */
export function meshToStl(m: MeshArrays, name = 'gear'): string {
    const p = m.positions;
    const lines = [`solid ${name}`];
    for (let i = 0; i < m.indices.length; i += 3) {
        const a = m.indices[i] * 3, b = m.indices[i + 1] * 3, c = m.indices[i + 2] * 3;
        const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
        const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        lines.push(` facet normal ${nx} ${ny} ${nz}`, '  outer loop');
        for (const k of [a, b, c]) lines.push(`   vertex ${p[k]} ${p[k + 1]} ${p[k + 2]}`);
        lines.push('  endloop', ' endfacet');
    }
    lines.push(`endsolid ${name}`);
    return lines.join('\n');
}
