/**
 * Evaluates a FORMAT D part in the Part Studio feature kernel (src/cad/part/features.ts,
 * regenerate() with three-bvh-csg booleans) and measures the real solid. Kernel errors are
 * returned as AI issues so the repair round can fix them. Imported lazily by the generator
 * (it pulls in Three.js and the CSG evaluator).
 */

import type * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { regenerate, volumeOf, type PartDoc } from '@/cad/part/features';
import type { AiCadIssue } from './aiCadSchema';
import { featurePartToPartDoc, type AiFeaturePart } from './aiFeaturePart';

export interface FeatureBuild {
  partDoc: PartDoc;
  /** Solid in mm (Part Studio units), base on y = 0. */
  geometryMm: THREE.BufferGeometry;
  /** Volume of the evaluated solid, mm³ (signed-tetrahedron sum of the mesh). */
  volumeMm3: number;
  bodies: number;
}

const KERNEL_HINTS: Record<string, string> = {
  'no-intersection': 'the feature does not touch the part (check its x/z position and that it lies on the top face)',
  'nothing-to-cut': 'there is no body to cut yet',
  'crosses-axis': 'the revolve profile crosses the axis (x must stay ≥ 0)',
  empty: 'the feature produced no geometry (check its sizes)',
  'target-missing': 'the pattern has no target feature',
};

export function buildFeaturePart(part: AiFeaturePart): { build: FeatureBuild | null; issues: AiCadIssue[] } {
  const issues: AiCadIssue[] = [];
  const partDoc = featurePartToPartDoc(part);
  let result: ReturnType<typeof regenerate>;
  try {
    result = regenerate(partDoc);
  } catch (e) {
    return { build: null, issues: [{ severity: 'error', code: 'kernel', path: 'base', message: `the feature kernel failed: ${(e as Error).message}` }] };
  }
  for (const [fid, code] of Object.entries(result.errors)) {
    const f = partDoc.features.find((x) => x.id === fid);
    issues.push({ severity: 'error', code: 'kernel', path: f?.name ?? fid, message: `kernel error "${code}": ${KERNEL_HINTS[code] ?? 'the feature could not be built'}` });
  }
  if (result.bodies.length === 0) {
    issues.push({ severity: 'error', code: 'kernel', path: 'base', message: 'the base feature produced no solid' });
    return { build: null, issues };
  }
  if (result.bodies.length > 1) {
    issues.push({ severity: 'warning', code: 'multiple-bodies', path: 'features', message: `the part fell apart into ${result.bodies.length} separate bodies (a cut goes through a thin wall); check pocket and bore sizes` });
  }
  const geoms = result.bodies.map((b) => {
    const g = b.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    return g.index ? g.toNonIndexed() : g;
  });
  const geometryMm = (geoms.length > 1 ? mergeGeometries(geoms, false) : geoms[0]) as THREE.BufferGeometry;
  const volumeMm3 = result.bodies.reduce((s, b) => s + Math.abs(volumeOf(b.geometry)), 0);
  return { build: { partDoc, geometryMm, volumeMm3, bodies: result.bodies.length }, issues };
}
