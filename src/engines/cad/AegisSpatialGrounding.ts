/**
 * 📐 ALUCAD OS — AEGIS SPATIAL GROUNDING & ASSEMBLY HEALER
 *
 * Corrects small placement errors in multi-part answers of an AI model: a tabletop
 * without support gets a side panel, loose items drop onto the surface below them,
 * and the whole assembly stands on Y = 0. All sizes come from the real part meshes,
 * so turned and lying parts are measured correctly. Tier: heuristic.
 */

import type * as THREE from 'three';
import { type DesignPart } from '@/design-studio/designStore';
import { partsExtents } from './AegisAssemblyReview';

/** Parts closer than this count as touching, mm. */
const GAP = 3;
const overlaps = (a: THREE.Box3, b: THREE.Box3, axis: 'x' | 'y' | 'z', gap = 0) => a.min[axis] - b.max[axis] < gap && b.min[axis] - a.max[axis] < gap;
const FLYING = /propeller|pervane|drone|quadcopter|\buav\b|satellite/i;
const ON_FLOOR = /ayak|keson|dolap|sandalye|kasa|base|zemin|floor/i;

export function groundAndAlignAssembly(rawParts: DesignPart[]): DesignPart[] {
  if (!rawParts || rawParts.length === 0) return rawParts;
  const parts = rawParts.map((p) => ({ ...p, position: { ...p.position }, params: { ...p.params } }));
  // Parts without a valid solid have no box; the review reports them
  const items = parts.flatMap((part) => {
    const box = partsExtents([part]);
    return box ? [{ part, box }] : [];
  });
  if (!items.length) return parts;
  const move = (it: (typeof items)[number], dy: number) => {
    it.part.position.y = Math.round((it.part.position.y + dy) * 1000) / 1000;
    it.box.min.y += dy;
    it.box.max.y += dy;
  };
  const lowest = () => Math.min(...items.map((i) => i.box.min.y));

  // 1. An assembly sunk into the floor or far up in space is moved as a whole
  if (lowest() < -1 || lowest() > 1500) {
    const dy = -lowest();
    items.forEach((i) => move(i, dy));
  }

  // 2. Wide, thin, high slabs are work surfaces and need a path to the floor
  const size = (b: THREE.Box3, axis: 'x' | 'y' | 'z') => b.max[axis] - b.min[axis];
  const surfaces = items.filter(({ box }) => size(box, 'x') >= 350 && size(box, 'z') >= 250 && size(box, 'y') <= 80 && box.min.y > 300);
  const legs: DesignPart[] = [];
  for (const s of surfaces) {
    const supported = items.some(
      (i) => i !== s && overlaps(i.box, s.box, 'x', GAP) && overlaps(i.box, s.box, 'z', GAP) && i.box.max.y >= s.box.min.y - 50 && i.box.min.y < s.box.min.y
    );
    if (supported || s.box.min.y <= 350) continue;
    const height = s.box.min.y;
    const width = Math.min(25, size(s.box, 'x') * 0.05);
    const depth = Math.max(100, size(s.box, 'z') * 0.85);
    [s.box.min.x + width / 2, s.box.max.x - width / 2].forEach((x, i) =>
      legs.push({
        id: `auto-leg-${s.part.id}-${i + 1}`,
        name: `${s.part.name} Taşıyıcı Yan Ayak`,
        kind: 'box',
        params: { width, height, depth },
        position: { x, y: height / 2, z: (s.box.min.z + s.box.max.z) / 2 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        color: s.part.color || '#d4b896',
        visible: true,
        locked: false,
        parentId: s.part.id,
      })
    );
  }

  // 3. A small item that touches nothing drops onto the surface below it
  for (const it of items) {
    const { box, part } = it;
    if (surfaces.includes(it) || box.min.y <= 50 || ON_FLOOR.test(part.name || '')) continue;
    if (size(box, 'x') > 650 || size(box, 'z') > 450 || size(box, 'y') > 500) continue;
    const held = items.some((i) => i !== it && overlaps(i.box, box, 'x', GAP) && overlaps(i.box, box, 'y', GAP) && overlaps(i.box, box, 'z', GAP));
    if (held) continue;
    const below = surfaces.find((s) => overlaps(s.box, box, 'x') && overlaps(s.box, box, 'z') && box.min.y > s.box.max.y && box.min.y < s.box.max.y + 500);
    if (below) move(it, below.box.max.y - box.min.y);
  }

  // 4. Everything except flying machines stands on the floor
  if (!legs.length && lowest() > 1 && !parts.some((p) => FLYING.test(p.name || ''))) {
    const dy = -lowest();
    items.forEach((i) => move(i, dy));
  }
  return [...parts, ...legs];
}
