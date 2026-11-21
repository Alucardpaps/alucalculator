/**
 * Visible background geometry for the Render view's scene backgrounds — built once per render
 * setup from primitives, at real-world scale (mm converted to scene units), so the subject sits in
 * a believable place: on a workbench in the machine shop, on a coffee table in the living room, on
 * a plinth in the showroom, on concrete in the factory hall, on sand at the beach.
 *
 * The props are laid out in a canonical frame where the camera looks along −Z (the "back" of the
 * set is −Z) and the group is turned to face the actual camera, so the backdrop is always behind
 * the subject. Lighting comes from the matching analytic environment (studioEnvironment.ts); props
 * are ordinary path-traced geometry, so their shadows, reflections and bounce light are real.
 *
 * Heuristic Tier: furniture and building dimensions are typical values (workbench 900 mm high,
 * coffee table 450 mm, factory bay 7 m × 8 m, HEB 300 columns), not taken from a standard.
 */

import * as THREE from 'three';
import type { EnvironmentId } from '../realism/qualityPresets';
import { getSurfaceTextures, withBoxUVs } from '../materials/proceduralTextures';

export interface PropsInput {
  id: EnvironmentId;
  /** Subject bounding box (scene units). */
  box: THREE.Box3;
  /** Scene units → mm (assembly 10, Part Studio 1). */
  unitToMm: number;
  /** Camera position, used to turn the set so its back faces away from the camera. */
  cameraPosition: THREE.Vector3;
}

export interface BuiltProps {
  group: THREE.Group;
  /** Materials + geometries to dispose with the render view. */
  dispose: () => void;
}

const lin = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);

interface MatOpts { rough?: number; metal?: number; clearcoat?: number; texture?: 'cast' | 'grain' | 'brushed' | 'bead'; texStrength?: number; texScaleMm?: number; emissive?: THREE.Color; emissiveIntensity?: number; sheen?: number }

/**
 * Builds the props for a scene background, or null for backgrounds without props.
 * All sizes are in mm and converted with `mm()`.
 */
export function buildSceneProps(input: PropsInput): BuiltProps | null {
  const { id, box, unitToMm } = input;
  const mm = (v: number) => v / unitToMm;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const R = box.getBoundingSphere(new THREE.Sphere()).radius;
  // Sets are laid out for a subject of at least ~350 mm radius and scaled down uniformly for
  // smaller parts (like a scale-model photo), otherwise a real-scale factory or room would sit far
  // outside the frame of a close-up. Layout uses the subject size divided by this scale.
  const setScale = Math.min(1, Math.max(0.12, (R * unitToMm) / 350));
  const Rmm = (R * unitToMm) / setScale;
  const y0 = box.min.y;

  const group = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const mat = (c: THREE.Color, o: MatOpts = {}) => {
    const m = new THREE.MeshPhysicalMaterial({ color: c, roughness: o.rough ?? 0.8, metalness: o.metal ?? 0, clearcoat: o.clearcoat ?? 0, sheen: o.sheen ?? 0 });
    if (o.texture) {
      const t = getSurfaceTextures(o.texture, o.texStrength ?? 0.6);
      if (t) {
        const tex = t.roughnessMap.clone();
        const s = 1 / (o.texScaleMm ?? 200);
        tex.repeat.set(s, s);
        tex.needsUpdate = true;
        m.roughnessMap = tex;
        m.roughness = Math.min(1, (o.rough ?? 0.8) / 0.75);
      }
    }
    if (o.emissive) { m.emissive = o.emissive; m.emissiveIntensity = o.emissiveIntensity ?? 1; }
    m.name = 'prop';
    mats.push(m);
    return m;
  };
  /** Axis-aligned box from min/max corners in mm, relative to (subject centre x/z, floor y0). */
  const boxMesh = (x0: number, y0mm: number, z0: number, x1: number, y1: number, z1: number, m: THREE.Material) => {
    const g = new THREE.BoxGeometry(mm(x1 - x0), mm(y1 - y0mm), mm(z1 - z0));
    const gu = (m as THREE.MeshPhysicalMaterial).roughnessMap ? withBoxUVs(g, unitToMm) : g;
    geos.push(g); if (gu !== g) geos.push(gu);
    const mesh = new THREE.Mesh(gu, m);
    mesh.position.set(mm((x0 + x1) / 2), mm((y0mm + y1) / 2), mm((z0 + z1) / 2));
    group.add(mesh);
    return mesh;
  };
  const cyl = (x: number, yBot: number, z: number, radius: number, height: number, m: THREE.Material, seg = 24) => {
    const g = new THREE.CylinderGeometry(mm(radius), mm(radius), mm(height), seg);
    geos.push(g);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(mm(x), mm(yBot + height / 2), mm(z));
    group.add(mesh);
    return mesh;
  };
  /** Large floor plane at height y (mm, relative to y0), square of half-size `half` (mm). */
  const floor = (y: number, half: number, m: THREE.Material) => boxMesh(-half, y - 20, -half, half, y, half, m);

  // clearances around the subject (mm)
  const sx = (size.x * unitToMm) / 2 / setScale, sz = (size.z * unitToMm) / 2 / setScale;
  const span = Math.max(sx, sz);

  switch (id) {
    case 'cyc-white':
    case 'cyc-grey':
    case 'cyc-black': {
      const c = id === 'cyc-white' ? lin(0.78, 0.78, 0.78) : id === 'cyc-grey' ? lin(0.22, 0.22, 0.23) : lin(0.012, 0.012, 0.012);
      const m = mat(c, { rough: id === 'cyc-black' ? 0.55 : 0.9 });
      // infinite cove: floor → quarter-circle sweep → back wall, extruded across the width
      const back = Math.max(1200, Rmm * 3.5);
      const radius = Math.max(800, Rmm * 3);
      const height = Math.max(8000, Rmm * 30);   // tall enough that an eye-level camera never sees over it
      const width = Math.max(16000, Rmm * 60);
      const shape = new THREE.Shape();
      const front = Math.max(4000, Rmm * 15);
      shape.moveTo(mm(front), 0);
      shape.lineTo(mm(-(back - radius)), 0);
      shape.absarc(mm(-(back - radius)), mm(radius), mm(radius), -Math.PI / 2, -Math.PI, true);
      shape.lineTo(mm(-back), mm(height));
      shape.lineTo(mm(-back - 50), mm(height));
      shape.lineTo(mm(-back - 50), mm(-50));
      shape.lineTo(mm(front), mm(-50));
      shape.closePath();
      const g = new THREE.ExtrudeGeometry(shape, { depth: mm(width), bevelEnabled: false, curveSegments: 48 });
      // shape lies in XY with x = depth axis; turn it so x → z and extrusion → x
      g.rotateY(-Math.PI / 2);   // shape +x (front) → +z (toward the camera), back wall → −z
      g.translate(mm(width) / 2, 0, 0);
      geos.push(g);
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(0, 0, 0);
      group.add(mesh);
      break;
    }
    case 'showroom': {
      const plinthH = 250, plinthHalf = Math.max(400, span * 1.4);
      const white = mat(lin(0.75, 0.75, 0.76), { rough: 0.35, clearcoat: 0.3 });
      boxMesh(-plinthHalf, -plinthH, -plinthHalf, plinthHalf, 0, plinthHalf, white);
      const glossy = mat(lin(0.03, 0.03, 0.035), { rough: 0.08, clearcoat: 1 });
      floor(-plinthH, 40000, glossy);
      // back wall panels with light strips
      const wallZ = -Math.max(5000, Rmm * 6);
      const panel = mat(lin(0.5, 0.5, 0.52), { rough: 0.6 });
      boxMesh(-12000, -plinthH, wallZ - 200, 12000, 6000, wallZ, panel);
      const strip = mat(lin(0, 0, 0), { emissive: lin(1, 1, 1), emissiveIntensity: 6, rough: 1 });
      for (const x of [-6000, -2000, 2000, 6000]) boxMesh(x - 60, 300, wallZ + 1, x + 60, 5200, wallZ + 40, strip);
      break;
    }
    case 'factory': {
      const concrete = mat(lin(0.3, 0.3, 0.29), { rough: 0.85, texture: 'cast', texStrength: 0.8, texScaleMm: 900 });
      floor(0, 60000, concrete);
      const steel = mat(lin(0.18, 0.2, 0.24), { rough: 0.45, metal: 0.6 });   // painted steel
      const off = Math.max(6000, Rmm * 3);
      for (const side of [-1, 1]) for (let z = 4000; z >= -60000; z -= 7000) {
        const x = side * off;
        boxMesh(x - 150, 0, z - 150, x + 150, 8000, z + 150, steel);          // HEB 300 column
      }
      for (let z = 4000; z >= -60000; z -= 7000) boxMesh(-off - 150, 7700, z - 120, off + 150, 8000, z + 120, steel); // roof beam
      const yellow = mat(lin(0.75, 0.55, 0.02), { rough: 0.5 });
      for (const side of [-1, 1]) boxMesh(side * off * 0.55 - 50, 0, -60000, side * off * 0.55 + 50, 3, 20000, yellow); // aisle lines
      const wall = mat(lin(0.33, 0.34, 0.36), { rough: 0.7, texture: 'brushed', texStrength: 0.5, texScaleMm: 400 });
      boxMesh(-off * 3, 0, -62000, off * 3, 9000, -61500, wall);
      // a machine silhouette and pallets in the hall for scale
      const machine = mat(lin(0.08, 0.22, 0.12), { rough: 0.4, clearcoat: 0.4 });
      boxMesh(off * 0.3, 0, -18000, off * 0.3 + 3500, 2200, -15500, machine);
      const pallet = mat(lin(0.35, 0.22, 0.1), { rough: 0.85, texture: 'grain', texStrength: 0.6, texScaleMm: 300 });
      boxMesh(-off * 0.6, 0, -12000, -off * 0.6 + 1200, 150, -11200, pallet);
      boxMesh(-off * 0.6, 150, -12000, -off * 0.6 + 1200, 1100, -11200, mat(lin(0.55, 0.45, 0.3), { rough: 0.9 }));
      break;
    }
    case 'workshop': {
      // subject on the bench top (y0), bench legs to the floor 900 mm below
      const benchH = 900, topT = 40;
      const halfW = Math.max(900, sx * 2.2), halfD = Math.max(380, sz * 2);
      const oak = mat(lin(0.42, 0.26, 0.12), { rough: 0.55, texture: 'grain', texStrength: 0.7, texScaleMm: 250 });
      boxMesh(-halfW, -topT, -halfD, halfW, 0, halfD, oak);
      const frame = mat(lin(0.12, 0.2, 0.32), { rough: 0.45, clearcoat: 0.3 });
      for (const x of [-halfW + 60, halfW - 100]) for (const z of [-halfD + 60, halfD - 100]) boxMesh(x, -benchH, z, x + 40, -topT, z + 40, frame);
      boxMesh(-halfW + 60, -benchH + 120, -halfD + 60, halfW - 60, -benchH + 150, halfD - 60, frame);   // lower shelf
      const floorM = mat(lin(0.22, 0.22, 0.21), { rough: 0.8, texture: 'cast', texStrength: 0.6, texScaleMm: 600 });
      floor(-benchH, 30000, floorM);
      // pegboard with a few tools behind the bench
      const pegZ = -halfD - 60;
      const board = mat(lin(0.3, 0.24, 0.17), { rough: 0.85, texture: 'bead', texStrength: 0.8, texScaleMm: 25 });
      boxMesh(-halfW, 0, pegZ - 20, halfW, 1200, pegZ, board);
      const tool = mat(lin(0.6, 0.62, 0.64), { rough: 0.3, metal: 1 });
      const red = mat(lin(0.5, 0.03, 0.02), { rough: 0.4 });
      for (let i = 0; i < 6; i++) {
        const x = -halfW * 0.8 + (i * halfW * 1.6) / 5;
        boxMesh(x - 12, 300 + (i % 2) * 120, pegZ + 1, x + 12, 650 + (i % 3) * 80, pegZ + 18, tool);   // wrenches / files
      }
      boxMesh(halfW * 0.4, 750, pegZ + 1, halfW * 0.4 + 180, 900, pegZ + 50, red);                     // red tool box
      const wall = mat(lin(0.45, 0.43, 0.4), { rough: 0.9 });
      boxMesh(-20000, -benchH, pegZ - 400, 20000, 3500, pegZ - 380, wall);
      break;
    }
    case 'living-room': {
      // subject on a coffee table (top at y0, 450 mm above the floor)
      const tableH = 450;
      const halfW = Math.max(550, sx * 1.8), halfD = Math.max(320, sz * 1.8);
      const walnut = mat(lin(0.2, 0.1, 0.05), { rough: 0.4, clearcoat: 0.5, texture: 'grain', texStrength: 0.5, texScaleMm: 200 });
      boxMesh(-halfW, -30, -halfD, halfW, 0, halfD, walnut);
      for (const x of [-halfW + 40, halfW - 70]) for (const z of [-halfD + 40, halfD - 70]) boxMesh(x, -tableH, z, x + 30, -30, z + 30, walnut);
      const planks = mat(lin(0.38, 0.22, 0.1), { rough: 0.5, clearcoat: 0.25, texture: 'brushed', texStrength: 0.5, texScaleMm: 600 });
      floor(-tableH, 15000, planks);
      const rug = mat(lin(0.42, 0.4, 0.36), { rough: 1, sheen: 0.6, texture: 'grain', texStrength: 0.8, texScaleMm: 40 });
      boxMesh(-halfW * 2.2, -tableH, -halfD * 2.5, halfW * 2.2, -tableH + 8, halfD * 2.5, rug);
      // sofa behind the table
      const sofaZ = -halfD - 700;
      const fabric = mat(lin(0.12, 0.16, 0.22), { rough: 0.95, sheen: 0.8 });
      boxMesh(-1100, -tableH, sofaZ - 900, 1100, -tableH + 420, sofaZ, fabric);              // seat
      boxMesh(-1100, -tableH, sofaZ - 900, 1100, -tableH + 850, sofaZ - 700, fabric);       // back
      for (const x of [-1100, 900]) boxMesh(x, -tableH, sofaZ - 900, x + 200, -tableH + 600, sofaZ, fabric); // arms
      // back wall with a window opening (the environment's sky shows through)
      const wallZ = sofaZ - 1300;
      const plaster = mat(lin(0.62, 0.56, 0.47), { rough: 0.95 });
      const winX0 = 600, winX1 = 2400, winY0 = 400, winY1 = 2300;
      boxMesh(-6000, -tableH, wallZ - 150, winX0, 2800, wallZ, plaster);
      boxMesh(winX1, -tableH, wallZ - 150, 6000, 2800, wallZ, plaster);
      boxMesh(winX0, -tableH, wallZ - 150, winX1, winY0, wallZ, plaster);
      boxMesh(winX0, winY1, wallZ - 150, winX1, 2800, wallZ, plaster);
      const frameM = mat(lin(0.8, 0.8, 0.78), { rough: 0.4 });
      boxMesh(winX0, winY0, wallZ - 80, winX1, winY0 + 50, wallZ - 20, frameM);
      boxMesh((winX0 + winX1) / 2 - 25, winY0, wallZ - 80, (winX0 + winX1) / 2 + 25, winY1, wallZ - 20, frameM);
      // floor lamp
      const brass = mat(lin(0.7, 0.5, 0.25), { rough: 0.3, metal: 1 });
      cyl(-1700, -tableH, sofaZ - 300, 12, 1550, brass, 12);
      const shade = mat(lin(0.9, 0.85, 0.75), { rough: 1, emissive: lin(1, 0.75, 0.45), emissiveIntensity: 2 });
      cyl(-1700, -tableH + 1450, sofaZ - 300, 180, 260, shade, 24);
      break;
    }
    case 'beach': {
      const sand = mat(lin(0.62, 0.5, 0.33), { rough: 0.95, texture: 'grain', texStrength: 0.9, texScaleMm: 60 });
      floor(0, 18000, sand);
      const sea = mat(lin(0.01, 0.05, 0.07), { rough: 0.04, clearcoat: 0.6 });
      const seaZ = -Math.max(12000, Rmm * 20);
      boxMesh(-400000, -80, -400000, 400000, -40, seaZ, sea);
      const rock = mat(lin(0.18, 0.16, 0.14), { rough: 0.9, texture: 'cast', texStrength: 1, texScaleMm: 300 });
      const s1 = new THREE.SphereGeometry(mm(900), 20, 14); geos.push(s1);
      const r1 = new THREE.Mesh(s1, rock); r1.scale.set(1.4, 0.55, 1); r1.position.set(mm(-5000), mm(150), mm(-6000)); group.add(r1);
      const r2 = new THREE.Mesh(s1, rock); r2.scale.set(0.8, 0.4, 0.7); r2.position.set(mm(4200), mm(80), mm(-8500)); group.add(r2);
      break;
    }
    case 'night': {
      const asphalt = mat(lin(0.025, 0.025, 0.028), { rough: 0.18, clearcoat: 0.6, texture: 'cast', texStrength: 0.9, texScaleMm: 500 });
      floor(0, 60000, asphalt);
      const pole = mat(lin(0.08, 0.08, 0.09), { rough: 0.5, metal: 0.8 });
      const lamp = mat(lin(0, 0, 0), { emissive: lin(1, 0.62, 0.3), emissiveIntensity: 25, rough: 1 });
      for (const [x, z] of [[-6000, -9000], [6000, -9000], [-6000, -30000], [6000, -30000]] as const) {
        cyl(x, 0, z, 60, 6000, pole, 12);
        boxMesh(x - 250, 5900, z - 120, x + 250, 6000, z + 120, lamp);
      }
      const kerb = mat(lin(0.2, 0.2, 0.2), { rough: 0.8 });
      for (const side of [-1, 1]) boxMesh(side * 4500 - 150, 0, -60000, side * 4500 + 150, 150, 20000, kerb);
      break;
    }
    case 'day':
    case 'sunset':
    case 'overcast': {
      // light concrete plaza with tile joints (bead texture) — the sky is the backdrop
      const plaza = mat(lin(0.42, 0.4, 0.37), { rough: 0.8, texture: 'cast', texStrength: 0.7, texScaleMm: 600 });
      floor(0, 60000, plaza);
      const joint = mat(lin(0.2, 0.2, 0.19), { rough: 0.9 });
      for (let i = -10; i <= 10; i++) {
        boxMesh(i * 1200 - 6, 0, -30000, i * 1200 + 6, 1, 30000, joint);
        boxMesh(-30000, 0, i * 1200 - 6, 30000, 1, i * 1200 + 6, joint);
      }
      break;
    }
    default:
      return null;
  }

  // turn the set so its back (−Z) is behind the subject as seen from the camera
  const d = input.cameraPosition.clone().sub(center);
  group.rotation.y = Math.atan2(d.x, d.z);
  group.position.set(center.x, y0, center.z);
  group.scale.setScalar(setScale);
  group.updateMatrixWorld(true);

  return {
    group,
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) { (m as THREE.MeshPhysicalMaterial).roughnessMap?.dispose(); m.dispose(); }
    },
  };
}
