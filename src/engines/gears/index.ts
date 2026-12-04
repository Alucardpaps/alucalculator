/**
 * AluCAD OS — shared exact gear & timing-pulley geometry kernel (pure, no React).
 * Every tool that draws teeth (pages, 2D CAD, Part Studio, VR desk, Flow) uses this module.
 * Three.js mesh helpers live in ./mesh (import that file only from lazily loaded 3D code).
 */

export * from './envelope';
export * from './profile';
export * from './involuteGear';
export * from './timingPulley';
export * from './dxf';
export * from './din3967';
export * from './sprocket';

import type { GearData } from './involuteGear';
import type { TimingPulleyData } from './timingPulley';
import type { DxfTableRow } from './dxf';

const f = (v: number | undefined, d = 3) => (v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));

/** Gear data block for the drawing (ISO 1340 / DIN 3966-1 content). */
export function gearManufacturingTable(g: GearData, mateLabel?: string): DxfTableRow[] {
    const rows: DxfTableRow[] = [
        { label: 'Normal module mn', value: f(g.mn, 3) },
        { label: 'Number of teeth z', value: String(g.kind === 'internal' ? -g.z : g.z) },
        { label: 'Normal pressure angle αn', value: `${f(g.alphaN, 2)}°` },
        { label: 'Helix angle β / hand', value: g.hand === 'spur' ? '0°' : `${f(g.beta, 3)}° ${g.hand === 'right' ? 'RH' : 'LH'}` },
        { label: 'Basic rack profile', value: 'ISO 53' },
        { label: 'Profile shift coeff. x', value: f(g.x, 4) },
        { label: 'Reference diameter d', value: f(g.d, 3) },
        { label: 'Tip diameter da', value: f(g.da, 3) },
        { label: 'Root diameter df', value: f(g.df, 3) },
        { label: 'Base diameter db', value: f(g.db, 3) },
        { label: 'Form diameter dFf', value: f(g.dFf, 3) },
    ];
    if (g.Wk !== undefined) {
        rows.push({ label: `Span Wk (k = ${g.k})`, value: `${f(g.Wk, 4)}  (${f(g.WkMax, 4)} / ${f(g.WkMin, 4)})` });
    }
    rows.push({
        label: `${g.kind === 'internal' ? 'Between balls' : 'Over balls'} MdK (DM ${f(g.DM, 2)})`,
        value: `${f(g.MdK, 4)}  (${f(g.MdKMax, 4)} / ${f(g.MdKMin, 4)})`,
    });
    rows.push({ label: 'Tooth thickness sn at d', value: f(g.sn, 4) });
    rows.push({ label: 'Allowance Asne / Asni [mm]', value: `${f(g.Asne, 3)} / ${f(g.Asni, 3)}` });
    if (g.din3967) rows.push({ label: 'Tooth thickness fit DIN 3967', value: `${g.din3967.fit} (Tsn ${g.din3967.TsnUm} µm)` });
    if (g.tolerances) {
        rows.push({ label: 'Accuracy grade ISO 1328-1', value: String(g.tolerances.grade) });
        rows.push({ label: 'fpT / FpT [µm]', value: `${f(g.tolerances.fpT, 1)} / ${f(g.tolerances.FpT, 1)}` });
    }
    if (g.mesh) {
        rows.push({ label: 'Mating gear', value: mateLabel ?? '—' });
        rows.push({ label: 'Centre distance a', value: f(g.mesh.a, 4) });
        rows.push({ label: 'εα / εβ', value: `${f(g.mesh.epsAlpha, 3)} / ${f(g.mesh.epsBeta, 3)}` });
        rows.push({ label: 'Backlash jn min / max', value: `${f(g.mesh.jnMin, 3)} / ${f(g.mesh.jnMax, 3)}` });
    }
    rows.push({ label: 'Face width b', value: f(g.faceWidth, 2) });
    return rows;
}

/** Short groove-source label for the drawing table: the source up to " — ", without a trailing descriptive "(…)". */
export function grooveSourceShort(source: string): string {
    return source.split(' — ')[0].replace(/\s\([^()]*\s[^()]*\)$/, '').trim() || 'source';
}

export function pulleyManufacturingTable(p: TimingPulleyData): DxfTableRow[] {
    return [
        { label: 'Profile', value: p.label },
        { label: 'Pitch p', value: f(p.pitch, 3) },
        { label: 'Number of grooves z', value: String(p.z) },
        { label: 'Pitch diameter PD', value: f(p.PD, 3) },
        { label: 'Outside diameter OD', value: `${f(p.OD, 3)}${p.verified.pdOd ? '' : '  (a UNVERIFIED)'}` },
        { label: 'Pitch line differential a', value: f(p.a, 4) },
        { label: 'Groove depth', value: f(p.grooveDepth, 3) },
        { label: 'Groove width at OD', value: f(p.grooveWidth, 3) },
        { label: 'Groove form', value: p.verified.groove ? `${grooveSourceShort(p.sources[1] ?? '')} (verified)` : 'UNVERIFIED approximation' },
        { label: 'Face width', value: f(p.faceWidth, 1) },
    ];
}
