'use client';
/**
 * Freeform workspace state: the editable cage with undo / redo, the selection (vertex / edge /
 * face), modifiers (mirror, subdivision preview) and tool settings. The tree, ribbon,
 * inspector and viewport all read this store, so the studio shell can mount them separately.
 */
import { create } from 'zustand';
import {
  type FMesh, cube, cylinder, sphere, plane, torus, extrudeFaces, insetFaces, loopCut, bevelLoop, bridgeFaces, fillHoles,
  mergeVertices, deleteFaces, deleteVertices, dissolveEdges, edgeLoop, edgeRing, parseEdge, edgeKey, clone, topology,
} from './mesh';
import { type History, startHistory, push, undo, redo } from './history';
import { arrayMesh, duplicateFaces, flipFaces, growFaces, growVerts, linkedFaces, linkedVerts, pokeFaces, smoothVerts, solidify, subdivideFaces } from './meshTools';
import type { Falloff, BrushKind } from './sculpt';

export type SelectMode = 'vertex' | 'edge' | 'face';
export type Axis = 0 | 1 | 2;

export interface CageState { mesh: FMesh; subdiv: number; mirror: Axis[] }

export interface Selection { verts: number[]; edges: string[]; faces: number[] }
const NONE: Selection = { verts: [], edges: [], faces: [] };

interface FreeformState {
  h: History<CageState>;
  /** name of the starting primitive / converted part */
  baseName: string;
  /** part the cage came from / goes back to */
  partId: string | null;
  mode: SelectMode;
  sel: Selection;
  proportional: { on: boolean; radius: number; falloff: Falloff };
  snap: { on: boolean; step: number };
  insetAmount: number;
  bevelWidth: number;
  extrudeDist: number;
  /** last loop cut, so the slide value can re-cut it */
  lastCut: { base: FMesh; key: string; t: number } | null;
  sculpt: { on: boolean; brush: BrushKind; radius: number; strength: number; symmetry: Axis[] };
  status: string;
  /** Ctrl+R armed: the next edge click makes a loop cut */
  cutArmed: boolean;

  load: (s: CageState, name: string, partId: string | null) => void;
  commit: (next: Partial<CageState>, sel?: Selection) => void;
  /** live update while dragging (not recorded); `commitLive` records it */
  live: CageState | null;
  setLive: (s: CageState | null) => void;
  commitLive: () => void;
  undo: () => void;
  redo: () => void;

  setMode: (m: SelectMode) => void;
  setSel: (s: Selection) => void;
  toggle: (kind: keyof Selection, id: number | string, additive: boolean) => void;
  selectAll: () => void;
  selectNone: () => void;
  selectLoop: (k: string, additive: boolean) => void;
  selectRing: (k: string, additive: boolean) => void;

  set: (p: Partial<Pick<FreeformState, 'proportional' | 'snap' | 'insetAmount' | 'bevelWidth' | 'extrudeDist' | 'sculpt' | 'status' | 'partId' | 'baseName' | 'cutArmed'>>) => void;

  // operations
  newPrimitive: (kind: 'cube' | 'cylinder' | 'sphere' | 'plane' | 'torus', seg?: number) => void;
  extrude: () => boolean;
  inset: () => boolean;
  cutLoop: (k: string, t?: number) => boolean;
  slideCut: (t: number) => void;
  bevel: () => boolean;
  bridge: () => boolean;
  fill: () => boolean;
  merge: () => boolean;
  remove: () => boolean;
  dissolve: () => boolean;
  /** Blender-style tools (meshTools.ts) */
  duplicate: () => boolean;
  selectLinked: () => boolean;
  grow: (dir: 1 | -1) => boolean;
  flip: () => boolean;
  smooth: () => boolean;
  subdivide: () => boolean;
  poke: () => boolean;
  solidify: (thickness: number) => boolean;
  array: (count: number, step: [number, number, number]) => boolean;
  setCrease: (w: number) => void;
  setSubdiv: (n: number) => void;
  toggleMirror: (a: Axis) => void;
}

export const present = (st: Pick<FreeformState, 'live' | 'h'>) => st.live ?? st.h.present;

/** vertices touched by the selection, whatever the mode */
export function selectedVerts(m: FMesh, sel: Selection, mode: SelectMode): number[] {
  if (mode === 'vertex') return sel.verts;
  if (mode === 'edge') return [...new Set(sel.edges.flatMap(parseEdge))];
  return [...new Set(sel.faces.flatMap((fi) => m.f[fi] || []))];
}

/** keep a selection across undo / redo while every id still exists */
function keepSel(m: FMesh, s: Selection): Selection {
  const t = topology(m);
  const ok = s.verts.every((i) => i < m.v.length) && s.faces.every((i) => i < m.f.length) && s.edges.every((k) => t.edges.has(k));
  return ok ? s : NONE;
}

const START: CageState = { mesh: cube(20, 1), subdiv: 2, mirror: [] };

export const useFreeformStore = create<FreeformState>((set, get) => {
  const cur = () => get().h.present;
  const record = (next: Partial<CageState>, sel: Selection = NONE, status = '') => {
    set((s) => ({ h: push(s.h, { ...s.h.present, ...next }), sel, live: null, status, lastCut: next.mesh ? s.lastCut : s.lastCut }));
  };
  return {
    h: startHistory(START),
    baseName: 'Cube',
    partId: null,
    mode: 'face',
    sel: NONE,
    proportional: { on: false, radius: 10, falloff: 'smooth' },
    snap: { on: false, step: 1 },
    insetAmount: 2,
    bevelWidth: 1.5,
    extrudeDist: 5,
    lastCut: null,
    sculpt: { on: false, brush: 'draw', radius: 6, strength: 0.4, symmetry: [] },
    status: '',
    cutArmed: false,
    live: null,

    load: (s, name, partId) => set({ h: startHistory(s), baseName: name, partId, sel: NONE, live: null, lastCut: null }),
    commit: (next, sel) => record(next, sel ?? get().sel),
    setLive: (live) => set({ live }),
    commitLive: () => { const l = get().live; if (l) set((s) => ({ h: push(s.h, l), live: null })); },
    undo: () => set((s) => { const h = undo(s.h); return { h, sel: keepSel(h.present.mesh, s.sel), live: null, lastCut: null }; }),
    redo: () => set((s) => { const h = redo(s.h); return { h, sel: keepSel(h.present.mesh, s.sel), live: null, lastCut: null }; }),

    setMode: (mode) => {
      // convert the selection to the new mode where it is obvious
      const m = cur().mesh, s = get().sel, old = get().mode;
      const verts = selectedVerts(m, s, old);
      const vs = new Set(verts);
      const t = topology(m);
      const sel: Selection = mode === 'vertex' ? { ...NONE, verts }
        : mode === 'edge' ? { ...NONE, edges: [...t.edges.keys()].filter((k) => parseEdge(k).every((i) => vs.has(i))) }
          : { ...NONE, faces: m.f.map((f, i) => (f.every((x) => vs.has(x)) ? i : -1)).filter((i) => i >= 0) };
      set({ mode, sel: old === mode ? s : sel });
    },
    setSel: (sel) => set({ sel }),
    toggle: (kind, id, additive) => set((s) => {
      const list = s.sel[kind] as (number | string)[];
      const has = list.includes(id);
      const next = additive ? (has ? list.filter((x) => x !== id) : [...list, id]) : [id];
      return { sel: { ...NONE, [kind]: next } as Selection };
    }),
    selectAll: () => {
      const m = cur().mesh, mode = get().mode;
      set({ sel: mode === 'vertex' ? { ...NONE, verts: m.v.map((_, i) => i) } : mode === 'edge' ? { ...NONE, edges: [...topology(m).edges.keys()] } : { ...NONE, faces: m.f.map((_, i) => i) } });
    },
    selectNone: () => set({ sel: NONE }),
    selectLoop: (k, additive) => {
      const m = cur().mesh, mode = get().mode;
      const loop = edgeLoop(m, k);
      const s = get().sel;
      if (mode === 'face') {
        // face loop = the ring of quads crossing the clicked edge
        const r = edgeRing(m, k);
        set({ sel: { ...NONE, faces: additive ? [...new Set([...s.faces, ...r.faces])] : r.faces } });
      } else if (mode === 'vertex') set({ sel: { ...NONE, verts: additive ? [...new Set([...s.verts, ...loop.verts])] : loop.verts } });
      else set({ sel: { ...NONE, edges: additive ? [...new Set([...s.edges, ...loop.edges])] : loop.edges } });
    },
    selectRing: (k, additive) => {
      const m = cur().mesh;
      const r = edgeRing(m, k);
      const edges = r.edges.map(([a, b]) => edgeKey(a, b));
      const s = get().sel;
      set({ mode: 'edge', sel: { ...NONE, edges: additive ? [...new Set([...s.edges, ...edges])] : edges } });
    },

    set: (p) => set(p as Partial<FreeformState>),

    newPrimitive: (kind, seg = 8) => {
      const mesh = kind === 'cube' ? cube(20, 1) : kind === 'cylinder' ? cylinder(10, 20, seg, 1) : kind === 'sphere' ? sphere(10, seg, Math.max(3, Math.round(seg / 2)))
        : kind === 'plane' ? plane(20, 1) : torus(15, 5, Math.max(6, seg), Math.max(4, Math.round(seg / 2)));
      set({ h: startHistory({ mesh, subdiv: kind === 'plane' ? 0 : 2, mirror: [] }), baseName: kind[0].toUpperCase() + kind.slice(1), sel: NONE, live: null, lastCut: null, partId: null });
    },
    extrude: () => {
      const { sel, extrudeDist } = get();
      if (get().mode !== 'face' || !sel.faces.length) return false;
      const r = extrudeFaces(cur().mesh, sel.faces, extrudeDist);
      record({ mesh: r.mesh }, { ...NONE, faces: r.faces });
      return true;
    },
    inset: () => {
      const { sel, insetAmount } = get();
      if (get().mode !== 'face' || !sel.faces.length) return false;
      const r = insetFaces(cur().mesh, sel.faces, insetAmount);
      record({ mesh: r.mesh }, { ...NONE, faces: r.faces });
      return true;
    },
    cutLoop: (k, t = 0.5) => {
      const base = cur().mesh;
      const r = loopCut(base, k, t);
      if (!r.verts.length) return false;
      record({ mesh: r.mesh }, { ...NONE, verts: r.verts }, '');
      set({ lastCut: { base, key: k, t }, mode: 'vertex' });
      return true;
    },
    slideCut: (t) => {
      const lc = get().lastCut;
      if (!lc) return;
      const r = loopCut(lc.base, lc.key, t);
      // replace the cut in place (one undo step for the whole cut + slide)
      set((s) => ({ h: { ...s.h, present: { ...s.h.present, mesh: r.mesh } }, sel: { ...NONE, verts: r.verts }, lastCut: { ...lc, t } }));
    },
    bevel: () => {
      const { sel } = get();
      const k = sel.edges[0];
      if (get().mode !== 'edge' || !k) return false;
      const out = bevelLoop(cur().mesh, k, get().bevelWidth);
      if (!out) return false;
      record({ mesh: out }, NONE);
      return true;
    },
    bridge: () => {
      const { sel } = get();
      if (get().mode !== 'face' || sel.faces.length !== 2) return false;
      const out = bridgeFaces(cur().mesh, sel.faces[0], sel.faces[1]);
      if (!out) return false;
      record({ mesh: out }, NONE);
      return true;
    },
    fill: () => {
      const m = cur().mesh;
      const verts = selectedVerts(m, get().sel, get().mode);
      const out = fillHoles(m, verts);
      if (out.f.length === m.f.length) return false;
      record({ mesh: out }, NONE);
      return true;
    },
    merge: () => {
      const m = cur().mesh;
      const verts = selectedVerts(m, get().sel, get().mode);
      if (verts.length < 2) return false;
      record({ mesh: mergeVertices(m, verts) }, NONE);
      return true;
    },
    remove: () => {
      const m = cur().mesh, s = get().sel, mode = get().mode;
      if (mode === 'face' && s.faces.length) { record({ mesh: deleteFaces(m, s.faces) }, NONE); return true; }
      const verts = selectedVerts(m, s, mode);
      if (!verts.length) return false;
      record({ mesh: deleteVertices(m, verts) }, NONE);
      return true;
    },
    dissolve: () => {
      const s = get().sel;
      if (get().mode !== 'edge' || !s.edges.length) return false;
      record({ mesh: dissolveEdges(cur().mesh, s.edges) }, NONE);
      return true;
    },
    duplicate: () => {
      const s = get().sel;
      if (get().mode !== 'face' || !s.faces.length) return false;
      const r = duplicateFaces(cur().mesh, s.faces);
      record({ mesh: r.mesh }, { ...NONE, faces: r.faces });
      return true;
    },
    selectLinked: () => {
      const m = cur().mesh, s = get().sel, mode = get().mode;
      if (mode === 'face') { if (!s.faces.length) return false; set({ sel: { ...NONE, faces: linkedFaces(m, s.faces) } }); return true; }
      const verts = selectedVerts(m, s, mode);
      if (!verts.length) return false;
      set({ mode: 'vertex', sel: { ...NONE, verts: linkedVerts(m, verts) } });
      return true;
    },
    grow: (dir) => {
      const m = cur().mesh, s = get().sel, mode = get().mode;
      if (mode === 'face') { if (!s.faces.length) return false; set({ sel: { ...NONE, faces: growFaces(m, s.faces, dir) } }); return true; }
      const verts = selectedVerts(m, s, mode);
      if (!verts.length) return false;
      set({ mode: 'vertex', sel: { ...NONE, verts: growVerts(m, verts, dir) } });
      return true;
    },
    flip: () => {
      const s = get().sel;
      record({ mesh: flipFaces(cur().mesh, get().mode === 'face' ? s.faces : undefined) }, s);
      return true;
    },
    smooth: () => {
      const m = cur().mesh, s = get().sel;
      const verts = selectedVerts(m, s, get().mode);
      record({ mesh: smoothVerts(m, verts.length ? verts : null, 0.5, 1) }, s);
      return true;
    },
    subdivide: () => {
      const s = get().sel;
      const r = subdivideFaces(cur().mesh, get().mode === 'face' ? s.faces : undefined);
      record({ mesh: r.mesh }, get().mode === 'face' ? { ...NONE, faces: r.faces } : NONE);
      return true;
    },
    poke: () => {
      const s = get().sel;
      if (get().mode !== 'face' || !s.faces.length) return false;
      record({ mesh: pokeFaces(cur().mesh, s.faces) }, NONE);
      return true;
    },
    solidify: (thickness) => {
      if (!(thickness > 0)) return false;
      record({ mesh: solidify(cur().mesh, thickness) }, NONE);
      return true;
    },
    array: (count, step) => {
      if (count < 2) return false;
      record({ mesh: arrayMesh(cur().mesh, count, step) }, NONE);
      return true;
    },
    setCrease: (w) => {
      const s = get().sel;
      if (get().mode !== 'edge' || !s.edges.length) return;
      const mesh = clone(cur().mesh);
      for (const k of s.edges) { if (w > 0) mesh.crease[k] = w; else delete mesh.crease[k]; }
      record({ mesh }, s);
    },
    setSubdiv: (n) => record({ subdiv: Math.max(0, Math.min(3, Math.round(n))) }, get().sel),
    toggleMirror: (a) => { const m = cur().mirror; record({ mirror: m.includes(a) ? m.filter((x) => x !== a) : [...m, a] }, get().sel); },
  };
});
