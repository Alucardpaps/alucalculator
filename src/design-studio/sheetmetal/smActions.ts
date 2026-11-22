import { addCut, locateFlat, regenerate } from './model';
import { fixFoldCollisions } from './collisions';
import { useSmStore } from './smStore';
import type { V2 } from './geom2d';

const segDist = (p: V2, a: V2, b: V2) => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};

/**
 * "Fix collisions": runs the deterministic fix on the current model and applies it as one
 * history step (Ctrl+Z / Undo puts it back); the change log is kept in the store.
 */
export function runCollisionFix(): void {
  const st = useSmStore.getState();
  if (!st.model || st.fixBusy) return;
  st.set({ fixBusy: true });
  window.setTimeout(() => {
    const s2 = useSmStore.getState();
    if (!s2.model) { s2.set({ fixBusy: false }); return; }
    const fx = fixFoldCollisions(s2.model, s2.joinKind);
    if (fx.changes.length) s2.commit(fx.model);
    useSmStore.getState().set({ fixLog: fx, fixBusy: false });
  }, 30);
}

/** A click at a flat-pattern point: place a cut with the active tool, or select the feature under it. */
export function clickFlatPoint(p: V2): void {
  const st = useSmStore.getState();
  if (!st.model) return;
  const r = regenerate(st.model);
  const loc = locateFlat(st.model, r, p);
  if (st.tool === 'hole' || st.tool === 'slot' || st.tool === 'rect') {
    const face = loc.face === 'flange' ? ({ kind: 'flange', id: loc.flangeId! } as const) : ({ kind: 'base' } as const);
    const b = { face, x: loc.x, y: loc.y } as const;
    const cut = st.tool === 'hole' ? { ...b, shape: 'circle' as const, d: st.holeD }
      : st.tool === 'slot' ? { ...b, shape: 'slot' as const, w: st.slotW, h: st.slotH }
        : { ...b, shape: 'rect' as const, w: st.slotW, h: st.slotH };
    const out = addCut(st.model, cut);
    st.commit(out.model);
    st.set({ selectedId: out.id, tool: 'select' });
    return;
  }
  if (st.tool === 'select') {
    const near = r.cutLoops.find((c) => c.poly.some((q, i) => segDist(p, q, c.poly[(i + 1) % c.poly.length]) < 1.5));
    if (near) { st.select(near.id); return; }
    st.select(loc.face === 'flange' ? loc.flangeId! : null);
  }
}
