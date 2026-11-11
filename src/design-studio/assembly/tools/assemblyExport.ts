/**
 * Export of the whole assembly or a selection of parts as STL (binary / ASCII) and STEP.
 *
 * STEP is written as ISO 10303-21 (AP203 configuration-controlled design) with one product per
 * part and a FACETED_BREP of the tessellated mesh in world coordinates (mm). It is a faceted
 * (tessellated) solid, not a parametric B-rep: CAD systems import it as a solid per part but the
 * original faces / holes are not recoverable. Heuristic Tier — interface verified by the
 * structural tests in src/tests/assembly-data-tools.test.ts.
 */
import * as THREE from 'three';
import type { DesignPart } from '../../designStore';
import { forEachTriangle, partWorldGeometry } from './partMesh';

function selected(parts: DesignPart[], ids?: string[]): DesignPart[] {
  const sel = ids ? new Set(ids) : null;
  return parts.filter((p) => p.visible !== false && (!sel || sel.has(p.id)));
}

interface Tri { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3 }

function trianglesOf(p: DesignPart): Tri[] {
  const g = partWorldGeometry(p);
  if (!g) return [];
  const flip = (() => {
    // mirrored parts have a negative signed volume: swap winding so normals point outwards
    let v = 0;
    forEachTriangle(g, (a, b, c) => { v += a.dot(new THREE.Vector3().crossVectors(b, c)); });
    return v < 0;
  })();
  const out: Tri[] = [];
  forEachTriangle(g, (a, b, c) => out.push(flip ? { a: a.clone(), b: c.clone(), c: b.clone() } : { a: a.clone(), b: b.clone(), c: c.clone() }));
  return out;
}

const normalOf = (t: Tri) => new THREE.Vector3().crossVectors(t.b.clone().sub(t.a), t.c.clone().sub(t.a)).normalize();

export function assemblyToStlBinary(parts: DesignPart[], ids?: string[]): Uint8Array {
  const tris = selected(parts, ids).flatMap(trianglesOf);
  const buf = new ArrayBuffer(84 + tris.length * 50);
  const dv = new DataView(buf);
  const head = 'AluCAD OS assembly STL (mm)';
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, tris.length, true);
  let o = 84;
  for (const t of tris) {
    const n = normalOf(t);
    for (const v of [n, t.a, t.b, t.c]) { dv.setFloat32(o, v.x, true); dv.setFloat32(o + 4, v.y, true); dv.setFloat32(o + 8, v.z, true); o += 12; }
    dv.setUint16(o, 0, true); o += 2;
  }
  return new Uint8Array(buf);
}

export function assemblyToStlAscii(parts: DesignPart[], ids?: string[], name = 'AluAssembly'): string {
  const solid = name.replace(/\s+/g, '_');
  const lines = [`solid ${solid}`];
  for (const p of selected(parts, ids)) {
    for (const t of trianglesOf(p)) {
      const n = normalOf(t);
      lines.push(`facet normal ${n.x.toExponential(6)} ${n.y.toExponential(6)} ${n.z.toExponential(6)}`, ' outer loop');
      for (const v of [t.a, t.b, t.c]) lines.push(`  vertex ${v.x.toFixed(5)} ${v.y.toFixed(5)} ${v.z.toFixed(5)}`);
      lines.push(' endloop', 'endfacet');
    }
  }
  lines.push(`endsolid ${solid}`);
  return lines.join('\n') + '\n';
}

const q = (s: string) => `'${s.replace(/'/g, "''").replace(/[^\x20-\x7e]/g, '?')}'`;
const num = (x: number) => { const s = (Math.abs(x) < 1e-9 ? 0 : x).toFixed(5); return s.includes('.') ? s : `${s}.`; };

export function assemblyToStep(parts: DesignPart[], ids?: string[], name = 'AluCAD_Assembly'): string {
  const list = selected(parts, ids);
  const out: string[] = [];
  let n = 0;
  const e = (body: string) => { n++; out.push(`#${n}=${body};`); return n; };

  const appCtx = e("APPLICATION_CONTEXT('configuration controlled 3d designs of mechanical parts and assemblies')");
  e(`APPLICATION_PROTOCOL_DEFINITION('international standard','config_control_design',1994,#${appCtx})`);
  const mechCtx = e(`MECHANICAL_CONTEXT('none',#${appCtx},'mechanical')`);
  const pdCtx = e(`PRODUCT_DEFINITION_CONTEXT('part definition',#${appCtx},'design')`);
  const lenU = e('(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))');
  const angU = e('(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))');
  const solU = e('(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())');
  const unc = e(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),#${lenU},'distance_accuracy_value','confusion accuracy')`);
  const ctx = e(`(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${unc})) GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lenU},#${angU},#${solU})) REPRESENTATION_CONTEXT('ID1','3D'))`);

  let solids = 0; // eslint-disable-line prefer-const
  for (const p of list) {
    const tris = trianglesOf(p);
    if (!tris.length) continue;
    // share vertices
    const pointId = new Map<string, number>();
    const pt = (v: THREE.Vector3) => {
      const k = `${v.x.toFixed(4)}|${v.y.toFixed(4)}|${v.z.toFixed(4)}`;
      let id = pointId.get(k);
      if (!id) { id = e(`CARTESIAN_POINT('',(${num(v.x)},${num(v.y)},${num(v.z)}))`); pointId.set(k, id); }
      return id;
    };
    const faces: number[] = [];
    for (const t of tris) {
      const loop = e(`POLY_LOOP('',(#${pt(t.a)},#${pt(t.b)},#${pt(t.c)}))`);
      const bound = e(`FACE_OUTER_BOUND('',#${loop},.T.)`);
      faces.push(e(`FACE('',(#${bound}))`));
    }
    const shell = e(`CLOSED_SHELL('',(${faces.map((f) => `#${f}`).join(',')}))`);
    const brep = e(`FACETED_BREP(${q(p.name)},#${shell})`);
    const origin = e("CARTESIAN_POINT('',(0.,0.,0.))");
    const dz = e("DIRECTION('',(0.,0.,1.))");
    const dx = e("DIRECTION('',(1.,0.,0.))");
    const axis = e(`AXIS2_PLACEMENT_3D('',#${origin},#${dz},#${dx})`);
    const rep = e(`FACETED_BREP_SHAPE_REPRESENTATION('',(#${axis},#${brep}),#${ctx})`);
    const prod = e(`PRODUCT(${q(p.id)},${q(p.name)},'',(#${mechCtx}))`);
    e(`PRODUCT_RELATED_PRODUCT_CATEGORY('part','',(#${prod}))`);
    const pdf = e(`PRODUCT_DEFINITION_FORMATION('','',#${prod})`);
    const pd = e(`PRODUCT_DEFINITION('design','',#${pdf},#${pdCtx})`);
    const pds = e(`PRODUCT_DEFINITION_SHAPE('','',#${pd})`);
    e(`SHAPE_DEFINITION_REPRESENTATION(#${pds},#${rep})`);
    solids++;
  }

  const date = new Date().toISOString().slice(0, 19);
  return [
    'ISO-10303-21;', 'HEADER;',
    `FILE_DESCRIPTION(('AluCAD OS assembly, faceted solids, mm'),'2;1');`,
    `FILE_NAME(${q(name + '.step')},'${date}',('AluCAD OS'),(''),'AluCAD OS','AluCAD OS','');`,
    `FILE_SCHEMA(('CONFIG_CONTROL_DESIGN'));`, 'ENDSEC;', 'DATA;',
    ...out, 'ENDSEC;', 'END-ISO-10303-21;', '',
  ].join('\n');
}
