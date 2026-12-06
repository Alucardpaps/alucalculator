import { addCircle, addLine, addPoint, type Sketch } from '@/cad/part/sketch';
import { ORIGIN_PLANES, newSketchFeature, planeFromFace, worldToSketch, type PartDoc } from '@/cad/part/features';
import * as THREE from 'three';

export function poly(s: Sketch, pts: [number, number][], closed = true): Sketch {
  let sk = s;
  const ids: string[] = [];
  for (const [x, y] of pts) { const r = addPoint(sk, x, y, 1e-6); sk = r.sketch; ids.push(r.id); }
  for (let i = 0; i < (closed ? ids.length : ids.length - 1); i++) sk = addLine(sk, ids[i], ids[(i + 1) % ids.length]).sketch;
  return sk;
}

/** The owner's part: Ø500×100 disc, chamfered block joined across it, polyline pocket, Ø20 hole. */
export function ownerPart(opts: { pocketOpen?: boolean } = {}): PartDoc {
  const doc: PartDoc = { name: 'Owner', features: [] };
  const s1 = newSketchFeature(doc, ORIGIN_PLANES.XZ, 'XZ');
  s1.sketch = addCircle(s1.sketch, { x: 0, y: 0 }, 250).sketch;
  doc.features.push(s1, { id: 'disc', type: 'extrude', name: 'Disc', sketchId: s1.id, regionKeys: [], distance: 100, direction: 'normal', operation: 'new' });
  const s2 = newSketchFeature(doc, ORIGIN_PLANES.XZ, 'XZ');
  s2.sketch = poly(s2.sketch, [[60, -300], [300, -300], [320, -280], [320, 280], [300, 300], [60, 300]]);
  doc.features.push(s2, { id: 'block', type: 'extrude', name: 'Block', sketchId: s2.id, regionKeys: [], distance: 100, direction: 'normal', operation: 'join' });
  const top = planeFromFace(new THREE.Vector3(0, 100, 0), new THREE.Vector3(0, 1, 0));
  const s3 = newSketchFeature(doc, top, 'Face');
  const w = (x: number, z: number) => { const q = worldToSketch(top, new THREE.Vector3(x, 100, z)); return [q.x, q.y] as [number, number]; };
  let sk = poly(s3.sketch, [w(-150, -40), w(-60, -110), w(20, -60), w(10, 40), w(-120, 60)], !opts.pocketOpen);
  if (opts.pocketOpen) {
    // the last side is a separate line that stops 0.02 mm short of the start point
    const a = addPoint(sk, ...w(-120, 60)); sk = a.sketch;
    const b = addPoint(sk, ...w(-150 + 0.02, -40)); sk = b.sketch;
    sk = addLine(sk, a.id, b.id).sketch;
  }
  s3.sketch = sk;
  doc.features.push(s3, { id: 'pocket', type: 'extrude', name: 'Pocket', sketchId: s3.id, regionKeys: [], distance: 60, direction: 'reverse', operation: 'cut' });
  const s4 = newSketchFeature(doc, top, 'Face');
  const hc = worldToSketch(top, new THREE.Vector3(150, 100, 60));
  s4.sketch = addCircle(s4.sketch, hc, 10).sketch;
  doc.features.push(s4, { id: 'hole', type: 'extrude', name: 'Hole', sketchId: s4.id, regionKeys: [], distance: 100, direction: 'reverse', operation: 'cut' });
  return doc;
}

