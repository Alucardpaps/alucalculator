'use client';
/**
 * Analysis workspace — linear-static solid FEA on a real part (studio part, imported
 * STL/STEP or a sample). Steps: part & material → mesh → supports & loads → solve → results.
 * The numbers come from src/engines/fea/solid (run in a Web Worker); this file is UI only.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import * as THREE from 'three';
import {
  Activity, Anchor, ArrowDownToLine, CircleDot, Crosshair, Grid3x3, Layers, Loader2, MousePointerClick,
  Play, Plus, Square, Trash2, Upload, Weight, X, AlertTriangle, CheckCircle2, Move3d,
} from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { CANONICAL_MATERIALS, resolveMaterial } from '@/materials/canonical';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import type { LoadSpec, PreparedSurface, SolidMaterial, SolveProgress, StaticResult, TetMesh, Vec3 } from '@/engines/fea/solid/types';
import { runFeaJob, FeaCancelled, FeaJobError, type FeaJob } from './feaClient';
import { applyDeformation, applyField, applyGroupColors, buildMeshDisplay, buildSurfaceDisplay, disposeDisplay, type DisplayMesh } from './displayMesh';
import { legendGradient, makeColormapTexture } from './colormap';
import { importFileAsSource, type AnalysisSource } from './importSource';
import type { Glyph, Marker } from './AnalysisViewport';

const AnalysisViewport = dynamic(() => import('./AnalysisViewport'), { ssr: false });

type ResultField = 'vm' | 'disp' | 'ux' | 'uy' | 'uz' | 's1' | 's3' | 'sf';
type Solved = StaticResult & { metadata: EngineMetadata };
type LoadKind = LoadSpec['kind'];

interface Tokens { ink: string; alu: string; aluDim: string; cyan: string; ok: string; warn: string; bad: string; std: string; line: string; bg2: string }

function readTokens(): Tokens {
  const fallback: Tokens = { ink: '#e6e9ee', alu: '#c4cad3', aluDim: '#8a93a0', cyan: '#22b8d6', ok: '#22c55e', warn: '#f59e0b', bad: '#ef4444', std: '#5b8def', line: '#2a2f37', bg2: '#1b1f25' };
  if (typeof window === 'undefined') return fallback;
  const cs = getComputedStyle(document.documentElement);
  const get = (n: string, f: string) => {
    const v = cs.getPropertyValue(n).trim();
    if (!v) return f;
    try { new THREE.Color(v); return v; } catch { return f; }
  };
  return {
    ink: get('--ink', fallback.ink), alu: get('--alu', fallback.alu), aluDim: get('--alu-dim', fallback.aluDim),
    cyan: get('--cyan', fallback.cyan), ok: get('--ok', fallback.ok), warn: get('--warn', fallback.warn), bad: get('--bad', fallback.bad),
    std: get('--std', fallback.std), line: get('--line-strong', fallback.line), bg2: get('--bg-2', fallback.bg2),
  };
}

function useThemeTokens(): Tokens {
  const [tokens, setTokens] = useState<Tokens>(() => readTokens());
  useEffect(() => {
    const obs = new MutationObserver(() => setTokens(readTokens()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
    setTokens(readTokens());
    return () => obs.disconnect();
  }, []);
  return tokens;
}

function toSolidMaterial(id: string): SolidMaterial {
  const m = CANONICAL_MATERIALS.find((c) => c.id === id) ?? CANONICAL_MATERIALS[0];
  return { id: m.id, name: m.name, E: m.E * 1000, nu: m.nu, yieldStrength: m.Sy_typical, density: m.density };
}

const fmt = (v: number, digits = 3) => {
  if (!Number.isFinite(v)) return '∞';
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e5)) return v.toExponential(2);
  const s = v.toPrecision(digits);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
};

let uid = 0;
const newId = (k: string) => `${k}-${++uid}`;

function defaultLoad(kind: LoadKind): LoadSpec {
  const id = newId(kind);
  switch (kind) {
    case 'fixed': return { kind, id, groups: [] };
    case 'support': return { kind, id, groups: [], fix: [false, false, true] };
    case 'force': return { kind, id, groups: [], force: [0, -1000, 0] };
    case 'pressure': return { kind, id, groups: [], pressure: 1 };
    case 'remote': return { kind, id, groups: [], point: [0, 0, 0], force: [0, -1000, 0], moment: [0, 0, 0] };
    case 'gravity': return { kind, id, acceleration: [0, -9806.65, 0] };
    case 'bearing': return { kind, id, groups: [], force: [0, -1000, 0] };
  }
}

export interface AnalysisWorkspaceProps {
  sources: AnalysisSource[];
  initialSourceId?: string;
  onClose?: () => void;
  /** show the file import button (the /fea page) */
  allowImport?: boolean;
  title?: string;
}

export default function AnalysisWorkspace({ sources: initialSources, initialSourceId, onClose, allowImport, title }: AnalysisWorkspaceProps) {
  const { language } = useI18nStore();
  const T = useCallback((en: string, tr: string) => t12(language, en, tr), [language]);
  const tokens = useThemeTokens();

  const [sources, setSources] = useState<AnalysisSource[]>(initialSources);
  useEffect(() => { setSources((cur) => [...initialSources, ...cur.filter((s) => s.origin === 'import' && !initialSources.some((i) => i.id === s.id))]); }, [initialSources]);
  const [sourceId, setSourceId] = useState<string>(initialSourceId ?? initialSources[0]?.id ?? '');
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;

  const [prepared, setPrepared] = useState<PreparedSurface | null>(null);
  const [prepError, setPrepError] = useState<string | null>(null);
  const [materialId, setMaterialId] = useState('al-6061-t6');
  const [elementSize, setElementSize] = useState(0);
  const [elementType, setElementType] = useState<'tet10' | 'tet4'>('tet10');
  const [mesh, setMesh] = useState<TetMesh | null>(null);
  const [loads, setLoads] = useState<LoadSpec[]>([]);
  const [picking, setPickingState] = useState<string | null>(null);
  // the R3F root re-renders one effect later than this component; event handlers read the ref
  const pickingRef = useRef<string | null>(null);
  const setPicking = useCallback((id: string | null) => { pickingRef.current = id; setPickingState(id); }, []);
  const viewRef = useRef<'setup' | 'results'>('setup');
  const [hoverGroup, setHoverGroup] = useState(-1);
  const [job, setJob] = useState<{ label: string; p: SolveProgress | null } | null>(null);
  const jobRef = useRef<FeaJob<unknown> | null>(null);
  const [result, setResult] = useState<Solved | null>(null);
  const [resultStale, setResultStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setViewState] = useState<'setup' | 'results'>('setup');
  const setView = useCallback((v: 'setup' | 'results') => { viewRef.current = v; setViewState(v); }, []);
  const [field, setField] = useState<ResultField>('vm');
  const [deform, setDeform] = useState(0.5);
  const [trueScale, setTrueScale] = useState(false);
  const [bands, setBands] = useState(12);
  const [showEdges, setShowEdges] = useState(false);
  const [probes, setProbes] = useState<{ key: string; pos: [number, number, number]; value: number }[]>([]);
  const [version, setVersion] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const material = useMemo(() => toSolidMaterial(materialId), [materialId]);
  const groups = prepared?.groups ?? [];
  const diag = prepared ? Math.hypot(...prepared.diagnostics.bboxMax.map((v, i) => v - prepared.diagnostics.bboxMin[i])) : 1;

  // ── 1. prepare the surface whenever the source changes ──────────────────
  useEffect(() => {
    let alive = true;
    jobRef.current?.cancel();
    setPrepared(null); setMesh(null); setResult(null); setLoads([]); setProbes([]); setError(null); setPrepError(null); setView('setup');
    const source = sourcesRef.current.find((s) => s.id === sourceId);
    if (!source) return;
    const m = source.materialId ? resolveMaterial(source.materialId) : undefined;
    if (m) setMaterialId(m.id);
    (async () => {
      try {
        setJob({ label: T('Reading geometry…', 'Geometri okunuyor…'), p: null });
        const surface = await source.getSurface();
        const j = runFeaJob<PreparedSurface>({ op: 'prepare', surface, featureAngleDeg: 30 });
        jobRef.current = j as FeaJob<unknown>;
        const prep = await j.promise;
        if (!alive) return;
        setPrepared(prep);
        const { suggestElementSize } = await import('@/engines/fea/solid/tetMesher');
        setElementSize(suggestElementSize(prep));
      } catch (e) {
        if (!alive || e instanceof FeaCancelled) return;
        setPrepError((e as Error).message);
      } finally {
        if (alive) setJob(null);
      }
    })();
    return () => { alive = false; };
    // only a different part re-prepares (T changes with the language only)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId]);

  // ── display meshes ──────────────────────────────────────────────────────
  const surfaceDisplay = useMemo(() => (prepared ? buildSurfaceDisplay(prepared) : null), [prepared]);
  const meshDisplay = useMemo(() => (mesh ? buildMeshDisplay(mesh) : null), [mesh]);
  useEffect(() => () => disposeDisplay(surfaceDisplay), [surfaceDisplay]);
  useEffect(() => () => disposeDisplay(meshDisplay), [meshDisplay]);
  const display = view === 'results' && meshDisplay ? meshDisplay : (meshDisplay && showEdges ? meshDisplay : surfaceDisplay);
  const colorTexture = useMemo(() => makeColormapTexture(bands), [bands]);
  useEffect(() => () => colorTexture.dispose(), [colorTexture]);

  // set-up colouring by face-group role
  const groupRole = useMemo(() => {
    const role = new Map<number, 'fixed' | 'load'>();
    for (const l of loads) {
      if (l.kind === 'gravity') continue;
      for (const g of l.groups) role.set(g, l.kind === 'fixed' || l.kind === 'support' ? 'fixed' : 'load');
    }
    return role;
  }, [loads]);
  const pickedGroups = useMemo(() => {
    const l = loads.find((x) => x.id === picking);
    return new Set(l && l.kind !== 'gravity' ? l.groups : []);
  }, [loads, picking]);

  useEffect(() => {
    if (!display || view === 'results') return;
    const base = new THREE.Color(tokens.alu).lerp(new THREE.Color(tokens.bg2), 0.25);
    const ok = new THREE.Color(tokens.ok), warn = new THREE.Color(tokens.warn), cyan = new THREE.Color(tokens.cyan);
    applyGroupColors(display, (g) => {
      let c = base.clone();
      const r = groupRole.get(g);
      if (r === 'fixed') c = base.clone().lerp(ok, 0.75);
      else if (r === 'load') c = base.clone().lerp(warn, 0.75);
      if (pickedGroups.has(g)) c = c.lerp(cyan, 0.7);
      if (g === hoverGroup && picking) c = c.lerp(cyan, 0.45);
      return c;
    });
    applyDeformation(display, null, 0);
    setVersion((v) => v + 1);
  }, [display, view, groupRole, pickedGroups, hoverGroup, picking, tokens]);

  // ── result fields ───────────────────────────────────────────────────────
  const fieldData = useMemo(() => {
    if (!result || !mesh) return null;
    const n = mesh.nodes.length / 3;
    const out = new Float64Array(n);
    const u = result.displacement;
    let unit = 'MPa', name = T('von Mises stress', 'von Mises gerilmesi'), invert = false;
    for (let i = 0; i < n; i++) {
      switch (field) {
        case 'vm': out[i] = result.vonMises[i]; break;
        case 'disp': out[i] = Math.hypot(u[i * 3], u[i * 3 + 1], u[i * 3 + 2]); break;
        case 'ux': out[i] = u[i * 3]; break;
        case 'uy': out[i] = u[i * 3 + 1]; break;
        case 'uz': out[i] = u[i * 3 + 2]; break;
        case 's1': out[i] = result.principal[i * 3]; break;
        case 's3': out[i] = result.principal[i * 3 + 2]; break;
        case 'sf': out[i] = Math.min(15, material.yieldStrength / Math.max(result.vonMises[i], 1e-12)); break;
      }
    }
    if (field === 'disp') { unit = 'mm'; name = T('Total displacement', 'Toplam yer değiştirme'); }
    if (field === 'ux' || field === 'uy' || field === 'uz') { unit = 'mm'; name = `${T('Displacement', 'Yer değiştirme')} ${field.slice(1).toUpperCase()}`; }
    if (field === 's1') name = T('Max principal stress σ1', 'En büyük asal gerilme σ1');
    if (field === 's3') name = T('Min principal stress σ3', 'En küçük asal gerilme σ3');
    if (field === 'sf') { unit = '—'; name = T('Safety factor (yield)', 'Güvenlik katsayısı (akma)'); invert = true; }
    // range over boundary nodes (what is visible)
    let min = Infinity, max = -Infinity, minN = 0, maxN = 0;
    const F = mesh.boundaryFaces;
    for (let k = 0; k < F.length; k++) {
      const v = out[F[k]];
      if (v < min) { min = v; minN = F[k]; }
      if (v > max) { max = v; maxN = F[k]; }
    }
    if (field === 'sf') max = Math.min(max, 15);
    return { values: out, min, max, minN, maxN, unit, name, invert };
  }, [result, mesh, field, material.yieldStrength, T]);

  const autoScale = result && result.maxDisplacement > 0 ? (0.06 * diag) / result.maxDisplacement : 0;
  const scale = trueScale ? 1 : autoScale * deform * 2;

  useEffect(() => {
    if (view !== 'results' || !meshDisplay || !fieldData || !result) return;
    applyField(meshDisplay, fieldData.values, fieldData.min, fieldData.max, fieldData.invert);
    applyDeformation(meshDisplay, result.displacement, scale);
    setVersion((v) => v + 1);
  }, [view, meshDisplay, fieldData, result, scale]);

  // ── jobs ────────────────────────────────────────────────────────────────
  const runMesh = useCallback(async (): Promise<TetMesh | null> => {
    if (!prepared) return null;
    setError(null);
    const j = runFeaJob<TetMesh>({ op: 'mesh', surface: prepared, options: { elementSize, elementType } }, (p) => setJob({ label: T('Meshing…', 'Ağ örülüyor…'), p }));
    jobRef.current = j as FeaJob<unknown>;
    setJob({ label: T('Meshing…', 'Ağ örülüyor…'), p: null });
    try {
      const m = await j.promise;
      setMesh(m); setResult(null); setProbes([]); setView('setup');
      return m;
    } catch (e) {
      if (!(e instanceof FeaCancelled)) setError((e as Error).message);
      return null;
    } finally { setJob(null); jobRef.current = null; }
  }, [prepared, elementSize, elementType, T]);

  const meshMatches = mesh && mesh.elementSize === elementSize && mesh.type === elementType;
  const hasSupport = loads.some((l) => (l.kind === 'fixed' || l.kind === 'support') && l.groups.length > 0);
  const emptyFaces = loads.filter((l) => l.kind !== 'gravity' && l.groups.length === 0);

  const runSolve = useCallback(async () => {
    setError(null);
    setPicking(null);
    const m = meshMatches ? mesh : await runMesh();
    if (!m) return;
    const j = runFeaJob<Solved>({ op: 'solve', problem: { mesh: m, material, loads } }, (p) => setJob({ label: T('Solving…', 'Çözülüyor…'), p }));
    jobRef.current = j as FeaJob<unknown>;
    setJob({ label: T('Solving…', 'Çözülüyor…'), p: null });
    try {
      const r = await j.promise;
      setResult(r); setResultStale(false); setView('results'); setProbes([]);
    } catch (e) {
      if (!(e instanceof FeaCancelled)) setError((e as FeaJobError).message);
    } finally { setJob(null); jobRef.current = null; }
  }, [meshMatches, mesh, runMesh, material, loads, T]);

  useEffect(() => { if (result) setResultStale(true); /* inputs changed after a solve */ }, [loads, materialId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => jobRef.current?.cancel(), []);

  // ── picking ─────────────────────────────────────────────────────────────
  const onHover = useCallback((fi: number) => {
    if (!display || !pickingRef.current) { setHoverGroup(-1); return; }
    setHoverGroup(fi >= 0 ? display.triGroup[fi] : -1);
  }, [display]);

  const onPick = useCallback((fi: number, point: THREE.Vector3) => {
    if (!display) return;
    const pick = pickingRef.current;
    if (viewRef.current === 'results' && fieldData && meshDisplay) {
      // probe: barycentric interpolation of the displayed field on the hit triangle
      const idx = meshDisplay.geometry.index!.array as Uint32Array;
      const pos = meshDisplay.geometry.attributes.position as THREE.BufferAttribute;
      const tri = new THREE.Triangle(
        new THREE.Vector3().fromBufferAttribute(pos, idx[fi * 3]),
        new THREE.Vector3().fromBufferAttribute(pos, idx[fi * 3 + 1]),
        new THREE.Vector3().fromBufferAttribute(pos, idx[fi * 3 + 2]),
      );
      const bc = tri.getBarycoord(point, new THREE.Vector3()) ?? new THREE.Vector3(1 / 3, 1 / 3, 1 / 3);
      const src = meshDisplay.source;
      const value = bc.x * fieldData.values[src[idx[fi * 3]]] + bc.y * fieldData.values[src[idx[fi * 3 + 1]]] + bc.z * fieldData.values[src[idx[fi * 3 + 2]]];
      setProbes((p) => [...p.slice(-5), { key: newId('probe'), pos: [point.x, point.y, point.z], value }]);
      return;
    }
    if (!pick) return;
    const g = display.triGroup[fi];
    setLoads((ls) => ls.map((l) => {
      if (l.id !== pick || l.kind === 'gravity') return l;
      const has = l.groups.includes(g);
      const next = { ...l, groups: has ? l.groups.filter((x) => x !== g) : [...l.groups, g] };
      if (next.kind === 'remote' && !has && l.groups.length === 0) {
        const gr = groups.find((x) => x.id === g);
        if (gr) next.point = [gr.centroid[0] + gr.normal[0] * 0.15 * diag, gr.centroid[1] + gr.normal[1] * 0.15 * diag, gr.centroid[2] + gr.normal[2] * 0.15 * diag].map((v) => Number(v.toFixed(2))) as Vec3;
      }
      return next;
    }));
  }, [display, fieldData, meshDisplay, groups, diag]);

  const addLoad = (kind: LoadKind) => {
    const l = defaultLoad(kind);
    setLoads((ls) => [...ls, l]);
    setPicking(kind === 'gravity' ? null : l.id);
    setView('setup');
  };
  const updateLoad = (id: string, patch: Partial<LoadSpec>) => setLoads((ls) => ls.map((l) => (l.id === id ? ({ ...l, ...patch } as LoadSpec) : l)));
  const removeLoad = (id: string) => { setLoads((ls) => ls.filter((l) => l.id !== id)); if (picking === id) setPicking(null); };

  // ── glyphs & markers ────────────────────────────────────────────────────
  const glyphs = useMemo<Glyph[]>(() => {
    if (!prepared) return [];
    const out: Glyph[] = [];
    const len = 0.16 * diag;
    const byId = new Map(groups.map((g) => [g.id, g]));
    const centroidOf = (gs: number[]): Vec3 | null => {
      let a = 0, x = 0, y = 0, z = 0;
      for (const id of gs) { const g = byId.get(id); if (!g) continue; a += g.area; x += g.area * g.centroid[0]; y += g.area * g.centroid[1]; z += g.area * g.centroid[2]; }
      return a > 0 ? [x / a, y / a, z / a] : null;
    };
    for (const l of loads) {
      if (l.kind === 'fixed' || l.kind === 'support') continue;
      if (l.kind === 'gravity') {
        const c = prepared.diagnostics.bboxMin.map((v, i) => (v + prepared.diagnostics.bboxMax[i]) / 2) as Vec3;
        const m = Math.hypot(...l.acceleration);
        if (m > 0) out.push({ key: l.id, origin: c, dir: l.acceleration.map((v) => v / m) as Vec3, length: len, color: tokens.std });
        continue;
      }
      if (l.kind === 'pressure') {
        for (const id of l.groups) {
          const g = byId.get(id);
          if (!g) continue;
          const s = Math.sign(l.pressure) || 1;
          out.push({ key: `${l.id}-${id}`, origin: g.centroid, dir: [-g.normal[0] * s, -g.normal[1] * s, -g.normal[2] * s], length: len * 0.7, color: tokens.warn, pointing: true });
        }
        continue;
      }
      const c = l.kind === 'remote' ? l.point : centroidOf(l.groups);
      const f = l.force;
      const m = Math.hypot(...f);
      if (c && m > 0) out.push({ key: l.id, origin: c, dir: f.map((v) => v / m) as Vec3, length: len, color: tokens.warn, pointing: true });
    }
    return out;
  }, [prepared, loads, groups, diag, tokens]);

  const markers = useMemo<Marker[]>(() => {
    if (view !== 'results' || !fieldData || !mesh || !result) return [];
    const at = (n: number): [number, number, number] => [
      mesh.nodes[n * 3] + scale * result.displacement[n * 3],
      mesh.nodes[n * 3 + 1] + scale * result.displacement[n * 3 + 1],
      mesh.nodes[n * 3 + 2] + scale * result.displacement[n * 3 + 2],
    ];
    const u = fieldData.unit === '—' ? '' : ` ${fieldData.unit}`;
    const list: Marker[] = [
      { key: 'max', position: at(fieldData.maxN), label: `${T('Max', 'Maks')} ${fmt(fieldData.max)}${u}`, tone: 'max' },
      { key: 'min', position: at(fieldData.minN), label: `${T('Min', 'Min')} ${fmt(fieldData.min)}${u}`, tone: 'min' },
    ];
    for (const p of probes) list.push({ key: p.key, position: p.pos, label: `${fmt(p.value)}${u}`, tone: 'probe' });
    return list;
  }, [view, fieldData, mesh, result, scale, probes, T]);

  // ── import ──────────────────────────────────────────────────────────────
  const onImport = async (file: File) => {
    setError(null);
    setJob({ label: T('Importing…', 'İçe aktarılıyor…'), p: null });
    try {
      const s = await importFileAsSource(file);
      setSources((cur) => [...cur.filter((x) => x.id !== s.id), s]);
      setSourceId(s.id);
    } catch (e) {
      setError((e as Error).message);
    } finally { setJob(null); }
  };

  const busy = !!job;
  const q = mesh?.quality;
  const loadLabel: Record<LoadKind, string> = {
    fixed: T('Fixed support', 'Ankastre mesnet'),
    support: T('Roller / symmetry', 'Kayar / simetri mesnet'),
    force: T('Force', 'Kuvvet'),
    pressure: T('Pressure', 'Basınç'),
    remote: T('Remote force / moment', 'Uzak kuvvet / moment'),
    gravity: T('Gravity', 'Yerçekimi'),
    bearing: T('Bolt bearing', 'Cıvata yatak yükü'),
  };
  const loadIcon: Record<LoadKind, React.ReactNode> = {
    fixed: <Anchor size={13} />, support: <Move3d size={13} />, force: <ArrowDownToLine size={13} />, pressure: <Layers size={13} />,
    remote: <Crosshair size={13} />, gravity: <Weight size={13} />, bearing: <CircleDot size={13} />,
  };
  const groupName = (id: number) => {
    const g = groups.find((x) => x.id === id);
    if (!g) return `#${id}`;
    const kind = g.kind === 'planar' ? T('plane', 'düzlem') : g.kind === 'cylindrical' ? (g.concave ? T('hole', 'delik') : T('cylinder', 'silindir')) : T('curved', 'eğri');
    return `${kind} ${id}${g.kind === 'cylindrical' && g.radius ? ` Ø${fmt(2 * g.radius, 3)}` : ''}`;
  };

  const progressPct = job?.p ? Math.round(job.p.fraction * 100) : null;

  return (
    <div className="flex h-full w-full flex-col bg-[var(--bg-0)] font-[var(--font-ui)] text-[var(--ink)]">
      {/* header */}
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-[var(--line)] bg-[var(--bg-1)] px-3">
        <Activity size={16} className="text-[var(--cyan)]" />
        <div className="min-w-0">
          <div className="truncate text-[13px] font-semibold">{title ?? T('Analysis — linear static', 'Analiz — doğrusal statik')}</div>
        </div>
        <span className="hidden rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--alu)] sm:inline">
          {T('Solid FEA · Tet10 · Scientific tier', 'Katı FEA · Tet10 · Bilimsel seviye')}
        </span>
        <div className="flex-1" />
        {onClose && (
          <button type="button" onClick={onClose} className="rounded-[var(--radius-s)] p-1.5 text-[var(--alu-dim)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)]" aria-label={T('Close', 'Kapat')}>
            <X size={15} />
          </button>
        )}
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* left: steps */}
        <aside className="order-2 max-h-[46vh] w-full shrink-0 overflow-y-auto border-t border-[var(--line)] bg-[var(--bg-1)] md:order-1 md:max-h-none md:w-[320px] md:border-r md:border-t-0">
          {/* 1 part */}
          <Section n={1} title={T('Part & material', 'Parça ve malzeme')}>
            <Label>{T('Part', 'Parça')}</Label>
            <div className="flex gap-1.5">
              <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} disabled={busy} className={inputCls + ' min-w-0 flex-1'}>
                {sources.length === 0 && <option value="">{T('No part', 'Parça yok')}</option>}
                {sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              {allowImport && (
                <>
                  <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className={btnCls} title={T('Import STL / STEP', 'STL / STEP içe aktar')}>
                    <Upload size={13} />
                  </button>
                  <input ref={fileRef} type="file" accept=".stl,.step,.stp,.iges,.igs" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImport(f); e.target.value = ''; }} />
                </>
              )}
            </div>
            {prepError && <Alert tone="bad">{prepError}</Alert>}
            {prepared && (
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[10.5px] tabular-nums text-[var(--alu)]">
                <span className="text-[var(--alu-dim)]">{T('Volume', 'Hacim')}</span><span>{fmt(prepared.diagnostics.volume / 1000)} cm³</span>
                <span className="text-[var(--alu-dim)]">{T('Faces', 'Yüzler')}</span><span>{groups.length}</span>
                <span className="text-[var(--alu-dim)]">{T('Size', 'Boyut')}</span>
                <span>{prepared.diagnostics.bboxMax.map((v, i) => fmt(v - prepared.diagnostics.bboxMin[i], 3)).join(' × ')} mm</span>
                <span className="text-[var(--alu-dim)]">{T('Surface', 'Yüzey')}</span>
                <span className="flex items-center gap-1 text-[var(--ok)]"><CheckCircle2 size={11} />{T('watertight', 'kapalı')}</span>
              </div>
            )}
            {prepared?.diagnostics.warnings.map((w) => <Alert key={w} tone="warn">{w}</Alert>)}
            <Label>{T('Material', 'Malzeme')}</Label>
            <select value={materialId} onChange={(e) => setMaterialId(e.target.value)} className={inputCls}>
              {CANONICAL_MATERIALS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <div className="mt-1 font-mono text-[10px] tabular-nums text-[var(--muted)]">
              E {fmt(material.E / 1000)} GPa · ν {material.nu} · Re {material.yieldStrength} MPa · ρ {material.density} g/cm³
            </div>
          </Section>

          {/* 2 mesh */}
          <Section n={2} title={T('Mesh', 'Ağ (mesh)')}>
            <div className="grid grid-cols-[1fr_auto] items-end gap-2">
              <div>
                <Label>{T('Element size (mm)', 'Eleman boyutu (mm)')}</Label>
                <input type="number" min={0} step="any" value={elementSize ? Number(elementSize.toPrecision(3)) : ''} onChange={(e) => setElementSize(Math.max(0, Number(e.target.value)))} className={inputCls + ' font-mono tabular-nums'} />
              </div>
              <div className="flex overflow-hidden rounded-[var(--radius-s)] border border-[var(--line)]">
                {(['tet10', 'tet4'] as const).map((t) => (
                  <button key={t} type="button" onClick={() => setElementType(t)} className={`px-2 py-1.5 font-mono text-[10.5px] ${elementType === t ? 'bg-[var(--accent-soft)] text-[var(--cyan)]' : 'text-[var(--alu-dim)] hover:bg-[var(--hover)]'}`}>
                    {t.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            {prepared && elementSize > 0 && (() => {
              const est = (12 * prepared.diagnostics.volume) / elementSize ** 3;
              return (
                <div className={`mt-1 font-mono text-[10px] tabular-nums ${est > 80000 ? 'text-[var(--warn)]' : 'text-[var(--muted)]'}`}>
                  ≈ {Math.round(est).toLocaleString('en')} {T('elements', 'eleman')}{est > 80000 ? ` — ${T('slow; consider a larger size', 'yavaş; daha büyük boyut düşünün')}` : ''}
                </div>
              );
            })()}
            {prepared && elementSize > 0 && (() => {
              const t = (2 * prepared.diagnostics.volume) / Math.max(prepared.diagnostics.area, 1e-9);
              return elementSize > t / 1.6
                ? <Alert tone="warn">{T(`Walls are about ${fmt(t, 2)} mm thick — use an element size of ${fmt(t / 2.2, 2)} mm or less for reliable bending results.`, `Et kalınlığı yaklaşık ${fmt(t, 2)} mm — güvenilir eğilme sonuçları için eleman boyutunu ${fmt(t / 2.2, 2)} mm veya altında tutun.`)}</Alert>
                : null;
            })()}
            {elementType === 'tet4' && <Alert tone="warn">{T('Linear Tet4 elements are too stiff in bending; use Tet10 for results.', 'Doğrusal Tet4 elemanlar eğilmede fazla rijittir; sonuçlar için Tet10 kullanın.')}</Alert>}
            <button type="button" onClick={() => void runMesh()} disabled={!prepared || busy || !(elementSize > 0)} className={btnCls + ' mt-2 w-full justify-center'}>
              <Grid3x3 size={13} /> {mesh && meshMatches ? T('Remesh', 'Yeniden ağ ör') : T('Generate mesh', 'Ağ oluştur')}
            </button>
            {q && (
              <div className="mt-2 space-y-1.5">
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[10.5px] tabular-nums text-[var(--alu)]">
                  <span className="text-[var(--alu-dim)]">{T('Elements', 'Eleman')}</span><span>{q.elements.toLocaleString('en')}</span>
                  <span className="text-[var(--alu-dim)]">{T('Nodes', 'Düğüm')}</span><span>{q.nodes.toLocaleString('en')}</span>
                  <span className="text-[var(--alu-dim)]">{T('Scaled Jacobian min / mean', 'Ölçekli Jacobian min / ort.')}</span><span>{q.minScaledJacobian.toFixed(2)} / {q.meanScaledJacobian.toFixed(2)}</span>
                  <span className="text-[var(--alu-dim)]">{T('Aspect ratio max', 'En-boy oranı maks')}</span><span>{q.maxAspectRatio.toFixed(1)}</span>
                  {mesh?.type === 'tet10' && <><span className="text-[var(--alu-dim)]">{T('Jacobian ratio min', 'Jacobian oranı min')}</span><span>{q.minJacobianRatio.toFixed(2)}</span></>}
                  <span className="text-[var(--alu-dim)]">{T('Volume vs CAD', 'Hacim / CAD')}</span>
                  <span>{prepared ? `${(((q.volume / prepared.diagnostics.volume) - 1) * 100).toFixed(2)} %` : '—'}</span>
                </div>
                <Histogram bins={q.sjHistogram} label={T('Scaled Jacobian distribution', 'Ölçekli Jacobian dağılımı')} />
                {q.invertedElements > 0
                  ? <Alert tone="bad">{T(`${q.invertedElements} inverted elements — change the element size.`, `${q.invertedElements} ters eleman — eleman boyutunu değiştirin.`)}</Alert>
                  : q.poorElements > 0
                    ? <Alert tone="warn">{T(`${q.poorElements} poorly shaped elements (SJ < 0.1 or AR > 10); local stresses there are less reliable.`, `${q.poorElements} kötü biçimli eleman (SJ < 0,1 veya AR > 10); oradaki yerel gerilmeler daha az güvenilirdir.`)}</Alert>
                    : <Alert tone="ok">{T('Mesh quality is good.', 'Ağ kalitesi iyi.')}</Alert>}
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--alu)]">
                  <input type="checkbox" checked={showEdges} onChange={(e) => setShowEdges(e.target.checked)} className="accent-[var(--cyan)]" />
                  {T('Show mesh', 'Ağı göster')}
                </label>
              </div>
            )}
          </Section>

          {/* 3 loads */}
          <Section n={3} title={T('Supports & loads', 'Mesnetler ve yükler')}>
            <div className="grid grid-cols-2 gap-1.5">
              {(['fixed', 'support', 'force', 'pressure', 'bearing', 'remote', 'gravity'] as LoadKind[]).map((k) => (
                <button key={k} type="button" disabled={!prepared} onClick={() => addLoad(k)} className={btnCls + ' justify-start text-left'}>
                  <Plus size={11} className="text-[var(--muted)]" />{loadIcon[k]}<span className="truncate">{loadLabel[k]}</span>
                </button>
              ))}
            </div>
            <div className="mt-2 space-y-2">
              {loads.map((l) => (
                <div key={l.id} className={`rounded-[var(--radius-m)] border p-2 ${picking === l.id ? 'border-[var(--accent-line)] bg-[var(--accent-soft)]' : 'border-[var(--line)] bg-[var(--bg-2)]'}`}>
                  <div className="flex items-center gap-1.5 text-[11.5px] font-medium">
                    <span className={l.kind === 'fixed' || l.kind === 'support' ? 'text-[var(--ok)]' : l.kind === 'gravity' ? 'text-[var(--std)]' : 'text-[var(--warn)]'}>{loadIcon[l.kind]}</span>
                    <span className="flex-1 truncate">{loadLabel[l.kind]}</span>
                    {l.kind !== 'gravity' && (
                      <button type="button" onClick={() => setPicking(picking === l.id ? null : l.id)} className={`flex items-center gap-1 rounded-[var(--radius-s)] px-1.5 py-0.5 text-[10px] ${picking === l.id ? 'bg-[var(--cyan)] text-[var(--accent-ink)]' : 'text-[var(--alu-dim)] hover:bg-[var(--hover)]'}`}>
                        <MousePointerClick size={11} />{picking === l.id ? T('Done', 'Tamam') : T('Pick faces', 'Yüz seç')}
                      </button>
                    )}
                    <button type="button" onClick={() => removeLoad(l.id)} className="rounded-[var(--radius-s)] p-0.5 text-[var(--muted)] hover:text-[var(--bad)]" aria-label={T('Remove', 'Kaldır')}><Trash2 size={12} /></button>
                  </div>
                  {l.kind !== 'gravity' && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {l.groups.length === 0 && <span className="text-[10.5px] text-[var(--warn)]">{T('Click faces on the model', 'Modelde yüzlere tıklayın')}</span>}
                      {l.groups.map((g) => (
                        <span key={g} className="flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--alu)]">
                          {groupName(g)}
                          <button type="button" onClick={() => updateLoad(l.id, { groups: l.groups.filter((x) => x !== g) } as Partial<LoadSpec>)} className="text-[var(--muted)] hover:text-[var(--bad)]" aria-label="×"><X size={9} /></button>
                        </span>
                      ))}
                    </div>
                  )}
                  <LoadFields load={l} T={T} onChange={(p) => updateLoad(l.id, p)} groups={groups} />
                </div>
              ))}
              {prepared && loads.length === 0 && <p className="text-[11px] leading-snug text-[var(--muted)]">{T('Add a fixed support and at least one load, then pick their faces on the model.', 'Bir ankastre mesnet ve en az bir yük ekleyin, sonra yüzlerini modelde seçin.')}</p>}
            </div>
          </Section>

          {/* 4 solve */}
          <Section n={4} title={T('Solve', 'Çöz')}>
            {!hasSupport && prepared && <Alert tone="warn">{T('A fixed support with faces is required.', 'Yüzü seçilmiş bir ankastre mesnet gerekli.')}</Alert>}
            {emptyFaces.length > 0 && <Alert tone="warn">{T('Some items have no faces and will be ignored.', 'Bazı öğelerin yüzü yok; yok sayılacak.')}</Alert>}
            <button type="button" onClick={() => void runSolve()} disabled={!prepared || busy || !hasSupport || !(elementSize > 0)} className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-[var(--radius-s)] bg-[var(--cyan)] px-3 py-2 text-[12px] font-semibold text-[var(--accent-ink)] hover:bg-[var(--cyan-dim)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:[box-shadow:var(--focus-ring)]">
              <Play size={13} /> {T('Run analysis', 'Analizi çalıştır')}
            </button>
            {error && <Alert tone="bad">{error}</Alert>}
            {result && (
              <div className="mt-2 space-y-1">
                {resultStale && <Alert tone="warn">{T('Inputs changed — results are out of date.', 'Girdiler değişti — sonuçlar güncel değil.')}</Alert>}
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[10.5px] tabular-nums text-[var(--alu)]">
                  <span className="text-[var(--alu-dim)]">{T('Max von Mises', 'Maks von Mises')}</span><span className="text-[var(--ink)]">{fmt(result.maxVonMises)} MPa</span>
                  <span className="text-[var(--alu-dim)]">{T('Max displacement', 'Maks yer değiştirme')}</span><span className="text-[var(--ink)]">{fmt(result.maxDisplacement)} mm</span>
                  <span className="text-[var(--alu-dim)]">{T('Min safety factor', 'Min güvenlik katsayısı')}</span>
                  <span className={result.minSafetyFactor < 1 ? 'text-[var(--bad)]' : result.minSafetyFactor < 1.5 ? 'text-[var(--warn)]' : 'text-[var(--ok)]'}>{fmt(result.minSafetyFactor)}</span>
                  <span className="text-[var(--alu-dim)]">{T('Reaction ΣR', 'Tepki ΣR')}</span><span>{result.reaction.map((v) => fmt(v, 3)).join(', ')} N</span>
                  <span className="text-[var(--alu-dim)]">{T('Equilibrium error', 'Denge hatası')}</span><span>{(result.equilibriumError * 100).toExponential(1)} %</span>
                  <span className="text-[var(--alu-dim)]">{T('Solver', 'Çözücü')}</span><span>{result.iterations} it · {(result.solveMs / 1000).toFixed(1)} s · {result.dofs.toLocaleString('en')} DOF</span>
                </div>
                {result.warnings.map((w) => <Alert key={w} tone="warn">{w}</Alert>)}
                <details className="mt-1 text-[10.5px] text-[var(--muted)]">
                  <summary className="cursor-pointer text-[var(--alu-dim)]">{T('Method & verification', 'Yöntem ve doğrulama')}</summary>
                  <p className="mt-1 leading-snug">{result.metadata.methodologyCitation}</p>
                  <p className="mt-1 leading-snug">{T('Verified in the test suite against NAFEMS LE10 (σyy at D within 2 %) and a cantilever convergence study (Timoshenko, within 1.5 %).', 'Test paketinde NAFEMS LE10 (D noktasında σyy, %2 içinde) ve konsol kiriş yakınsama çalışmasıyla (Timoshenko, %1,5 içinde) doğrulandı.')}</p>
                  <p className="mt-1 font-mono">hash {result.metadata.calculationHash}</p>
                </details>
              </div>
            )}
          </Section>
        </aside>

        {/* viewport */}
        <main className="relative order-1 min-h-[300px] flex-1 bg-[var(--bg-3)] md:order-2">
          {display ? (
            <AnalysisViewport
              display={display}
              mode={view === 'results' && result ? 'results' : 'setup'}
              colorTexture={colorTexture}
              version={version}
              showEdges={showEdges && !!meshDisplay && display === meshDisplay}
              edgeColor={tokens.ink}
              baseColor={'#ffffff'}
              glyphs={glyphs}
              markers={markers}
              fitKey={`${sourceId}:${prepared?.diagnostics.volume ?? 0}`}
              pickCursor={!!picking || view === 'results'}
              onHover={onHover}
              onPick={onPick}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-[12px] text-[var(--muted)]">
              {prepError ? <span className="max-w-sm px-6 text-center">{prepError}</span> : <Loader2 size={18} className="animate-spin" />}
            </div>
          )}

          {/* view switch + result controls */}
          {result && (
            <div className="absolute left-3 top-3 flex flex-wrap items-center gap-1.5">
              <div className="flex overflow-hidden rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] shadow-[var(--shadow-1)]">
                {(['setup', 'results'] as const).map((v) => (
                  <button key={v} type="button" onClick={() => { setView(v); setPicking(null); }} className={`px-2.5 py-1 text-[11px] ${view === v ? 'bg-[var(--accent-soft)] text-[var(--cyan)]' : 'text-[var(--alu-dim)] hover:bg-[var(--hover)]'}`}>
                    {v === 'setup' ? T('Set-up', 'Kurulum') : T('Results', 'Sonuçlar')}
                  </button>
                ))}
              </div>
              {view === 'results' && (
                <select value={field} onChange={(e) => setField(e.target.value as ResultField)} className={inputCls + ' w-auto py-1 shadow-[var(--shadow-1)]'}>
                  <option value="vm">{T('von Mises stress', 'von Mises gerilmesi')}</option>
                  <option value="s1">{T('Max principal σ1', 'En büyük asal σ1')}</option>
                  <option value="s3">{T('Min principal σ3', 'En küçük asal σ3')}</option>
                  <option value="disp">{T('Total displacement', 'Toplam yer değiştirme')}</option>
                  <option value="ux">{T('Displacement', 'Yer değiştirme')} X</option>
                  <option value="uy">{T('Displacement', 'Yer değiştirme')} Y</option>
                  <option value="uz">{T('Displacement', 'Yer değiştirme')} Z</option>
                  <option value="sf">{T('Safety factor (yield)', 'Güvenlik katsayısı (akma)')}</option>
                </select>
              )}
            </div>
          )}

          {view === 'results' && fieldData && result && (
            <>
              <Legend name={fieldData.name} unit={fieldData.unit} min={fieldData.min} max={fieldData.max} bands={bands} invert={fieldData.invert} />
              <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] px-3 py-2 text-[11px] text-[var(--alu)] shadow-[var(--shadow-1)] md:right-auto">
                <label className="flex items-center gap-2">
                  <span className="text-[var(--alu-dim)]">{T('Deformation', 'Deformasyon')}</span>
                  <input type="range" min={0} max={1} step={0.01} value={deform} disabled={trueScale} onChange={(e) => setDeform(Number(e.target.value))} className="w-28 accent-[var(--cyan)]" />
                  <span className="w-16 font-mono tabular-nums">×{fmt(scale, 3)}</span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={trueScale} onChange={(e) => setTrueScale(e.target.checked)} className="accent-[var(--cyan)]" />{T('True scale', 'Gerçek ölçek')}
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={bands > 0} onChange={(e) => setBands(e.target.checked ? 12 : 0)} className="accent-[var(--cyan)]" />{T('Banded', 'Bantlı')}
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={showEdges} onChange={(e) => setShowEdges(e.target.checked)} className="accent-[var(--cyan)]" />{T('Mesh', 'Ağ')}
                </label>
                <span className="flex items-center gap-1 text-[var(--muted)]"><Crosshair size={11} />{T('Click to probe', 'Değer için tıklayın')}</span>
                {probes.length > 0 && <button type="button" onClick={() => setProbes([])} className="text-[var(--alu-dim)] underline-offset-2 hover:underline">{T('Clear probes', 'Probları temizle')}</button>}
              </div>
            </>
          )}

          {picking && view === 'setup' && (
            <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-[var(--radius-s)] border border-[var(--accent-line)] bg-[var(--bg-1)] px-2.5 py-1 text-[11px] text-[var(--cyan)] shadow-[var(--shadow-1)]">
              {T('Click faces to add or remove them', 'Eklemek veya çıkarmak için yüzlere tıklayın')}{hoverGroup >= 0 ? ` · ${groupName(hoverGroup)}` : ''}
            </div>
          )}

          {job && (
            <div className="absolute inset-x-0 top-0 flex justify-center p-3">
              <div className="flex min-w-[260px] items-center gap-3 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] px-3 py-2 shadow-[var(--shadow-2)]">
                <Loader2 size={14} className="animate-spin text-[var(--cyan)]" />
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between text-[11px]">
                    <span>{job.label}</span>
                    <span className="font-mono tabular-nums text-[var(--alu-dim)]">
                      {job.p?.phase === 'solve' && job.p.iteration != null ? `it ${job.p.iteration} · r ${job.p.residual?.toExponential(1)}` : progressPct != null ? `${progressPct} %` : ''}
                    </span>
                  </div>
                  <div className="mt-1 h-1 overflow-hidden rounded-full bg-[var(--bg-3)]">
                    <div className="h-full bg-[var(--cyan)] transition-[width] duration-200" style={{ width: `${progressPct ?? 8}%` }} />
                  </div>
                </div>
                <button type="button" onClick={() => { jobRef.current?.cancel(); setJob(null); }} className={btnCls} aria-label={T('Cancel', 'İptal')}>
                  <Square size={11} />{T('Cancel', 'İptal')}
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

// ── small UI pieces ───────────────────────────────────────────────────────

const inputCls = 'w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-2 py-1.5 text-[11.5px] text-[var(--ink)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] disabled:opacity-50';
const btnCls = 'flex items-center gap-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-2 py-1.5 text-[11px] text-[var(--alu)] hover:border-[var(--line-strong)] hover:text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]';

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-[var(--line)] px-3 py-3">
      <h3 className="mb-2 flex items-center gap-2 text-[12px] font-semibold text-[var(--ink)]">
        <span className="flex h-4 w-4 items-center justify-center rounded-[var(--radius-s)] bg-[var(--bg-3)] font-mono text-[10px] text-[var(--alu-dim)]">{n}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <div className="mb-1 mt-2 text-[10.5px] text-[var(--alu-dim)] first:mt-0">{children}</div>;
}

function Alert({ tone, children }: { tone: 'ok' | 'warn' | 'bad'; children: React.ReactNode }) {
  const cls = tone === 'ok' ? 'border-[var(--ok)] text-[var(--ok)] bg-[var(--ok-soft)]' : tone === 'warn' ? 'border-[var(--warn)] text-[var(--warn)] bg-[var(--warn-soft)]' : 'border-[var(--bad)] text-[var(--bad)] bg-[var(--bad-soft)]';
  return (
    <div className={`mt-1.5 flex gap-1.5 rounded-[var(--radius-s)] border-l-2 px-2 py-1 text-[10.5px] leading-snug ${cls}`}>
      {tone === 'ok' ? <CheckCircle2 size={11} className="mt-px shrink-0" /> : <AlertTriangle size={11} className="mt-px shrink-0" />}
      <span>{children}</span>
    </div>
  );
}

function Histogram({ bins, label }: { bins: number[]; label: string }) {
  const max = Math.max(1, ...bins);
  return (
    <div>
      <div className="mb-0.5 text-[10px] text-[var(--muted)]">{label}</div>
      <div className="flex h-8 items-end gap-px" role="img" aria-label={label}>
        {bins.map((b, i) => (
          <div key={i} className={`flex-1 rounded-t-[1px] ${i < 1 ? 'bg-[var(--bad)]' : i < 3 ? 'bg-[var(--warn)]' : 'bg-[var(--cyan)]'}`} style={{ height: `${Math.max(b > 0 ? 6 : 0, (b / max) * 100)}%` }} title={`${(i / 10).toFixed(1)}–${((i + 1) / 10).toFixed(1)}: ${b}`} />
        ))}
      </div>
      <div className="flex justify-between font-mono text-[9px] text-[var(--muted)]"><span>0</span><span>0.5</span><span>1</span></div>
    </div>
  );
}

function Legend({ name, unit, min, max, bands, invert }: { name: string; unit: string; min: number; max: number; bands: number; invert: boolean }) {
  const ticks = 7;
  return (
    <div className="absolute right-3 top-3 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-2.5 shadow-[var(--shadow-1)]">
      <div className="mb-1.5 max-w-[150px] text-[11px] font-medium leading-tight text-[var(--ink)]">{name}{unit !== '—' && <span className="text-[var(--alu-dim)]"> [{unit}]</span>}</div>
      <div className="flex gap-2">
        <div className="h-48 w-3.5 rounded-[2px] border border-[var(--line)]" style={{ background: legendGradient(bands, invert) }} />
        <div className="flex h-48 flex-col justify-between font-mono text-[10px] tabular-nums text-[var(--alu)]">
          {Array.from({ length: ticks }, (_, i) => max - ((max - min) * i) / (ticks - 1)).map((v, i) => <span key={i} className="leading-none">{fmt(v)}</span>)}
        </div>
      </div>
    </div>
  );
}

function VecInput({ value, onChange, unit }: { value: Vec3; onChange: (v: Vec3) => void; unit: string }) {
  return (
    <div className="grid grid-cols-3 gap-1">
      {(['X', 'Y', 'Z'] as const).map((ax, i) => (
        <label key={ax} className="relative">
          <span className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 font-mono text-[9.5px] text-[var(--muted)]">{ax}</span>
          <input type="number" step="any" value={value[i]} onChange={(e) => { const v = [...value] as Vec3; v[i] = Number(e.target.value) || 0; onChange(v); }} className={inputCls + ' pl-4 font-mono tabular-nums'} aria-label={`${ax} ${unit}`} />
        </label>
      ))}
    </div>
  );
}

function LoadFields({ load, onChange, T, groups }: { load: LoadSpec; onChange: (p: Partial<LoadSpec>) => void; T: (en: string, tr: string) => string; groups: PreparedSurface['groups'] }) {
  const dirButtons = (f: Vec3, set: (v: Vec3) => void) => {
    const m = Math.hypot(...f) || 1000;
    const g = load.kind !== 'gravity' ? groups.find((x) => x.id === load.groups[0]) : undefined;
    return (
      <div className="mt-1 flex flex-wrap gap-1">
        {([['+X', [1, 0, 0]], ['−X', [-1, 0, 0]], ['+Y', [0, 1, 0]], ['−Y', [0, -1, 0]], ['+Z', [0, 0, 1]], ['−Z', [0, 0, -1]]] as [string, Vec3][]).map(([lab, d]) => (
          <button key={lab} type="button" onClick={() => set(d.map((v) => v * m) as Vec3)} className="rounded-[var(--radius-s)] border border-[var(--line)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--alu-dim)] hover:text-[var(--ink)]">{lab}</button>
        ))}
        {g && (
          <button type="button" onClick={() => set(g.normal.map((v) => -v * m) as Vec3)} className="rounded-[var(--radius-s)] border border-[var(--line)] px-1.5 py-0.5 text-[9.5px] text-[var(--alu-dim)] hover:text-[var(--ink)]">{T('Into face', 'Yüze dik')}</button>
        )}
      </div>
    );
  };
  const mag = (v: Vec3) => fmt(Math.hypot(...v), 4);
  switch (load.kind) {
    case 'fixed':
      return <p className="mt-1 text-[10px] text-[var(--muted)]">{T('All translations fixed on the selected faces.', 'Seçili yüzlerde tüm ötelemeler sabit.')}</p>;
    case 'support':
      return (
        <div className="mt-1.5 flex items-center gap-3 text-[10.5px] text-[var(--alu)]">
          <span className="text-[var(--alu-dim)]">{T('Fix', 'Sabitle')}</span>
          {(['X', 'Y', 'Z'] as const).map((ax, i) => (
            <label key={ax} className="flex cursor-pointer items-center gap-1 font-mono">
              <input type="checkbox" checked={load.fix[i]} onChange={(e) => { const f = [...load.fix] as [boolean, boolean, boolean]; f[i] = e.target.checked; onChange({ fix: f } as Partial<LoadSpec>); }} className="accent-[var(--cyan)]" />{ax}
            </label>
          ))}
        </div>
      );
    case 'force':
    case 'bearing':
      return (
        <div className="mt-1.5">
          <div className="mb-1 flex justify-between text-[10px] text-[var(--alu-dim)]"><span>{T('Total force (N)', 'Toplam kuvvet (N)')}</span><span className="font-mono">|F| {mag(load.force)} N</span></div>
          <VecInput value={load.force} unit="N" onChange={(v) => onChange({ force: v } as Partial<LoadSpec>)} />
          {dirButtons(load.force, (v) => onChange({ force: v } as Partial<LoadSpec>))}
          {load.kind === 'bearing' && <p className="mt-1 text-[10px] text-[var(--muted)]">{T('Pick the hole face; a cosine pressure acts on the half facing the load.', 'Delik yüzünü seçin; yükün baktığı yarıda kosinüs dağılımlı basınç etkir.')}</p>}
        </div>
      );
    case 'pressure':
      return (
        <div className="mt-1.5 flex items-center gap-2">
          <span className="text-[10px] text-[var(--alu-dim)]">{T('Pressure (MPa)', 'Basınç (MPa)')}</span>
          <input type="number" step="any" value={load.pressure} onChange={(e) => onChange({ pressure: Number(e.target.value) || 0 } as Partial<LoadSpec>)} className={inputCls + ' w-24 font-mono tabular-nums'} />
        </div>
      );
    case 'remote':
      return (
        <div className="mt-1.5 space-y-1">
          <div className="text-[10px] text-[var(--alu-dim)]">{T('Point (mm)', 'Nokta (mm)')}</div>
          <VecInput value={load.point} unit="mm" onChange={(v) => onChange({ point: v } as Partial<LoadSpec>)} />
          <div className="text-[10px] text-[var(--alu-dim)]">{T('Force (N)', 'Kuvvet (N)')}</div>
          <VecInput value={load.force} unit="N" onChange={(v) => onChange({ force: v } as Partial<LoadSpec>)} />
          <div className="text-[10px] text-[var(--alu-dim)]">{T('Moment (N·mm)', 'Moment (N·mm)')}</div>
          <VecInput value={load.moment} unit="N·mm" onChange={(v) => onChange({ moment: v } as Partial<LoadSpec>)} />
        </div>
      );
    case 'gravity':
      return (
        <div className="mt-1.5">
          <div className="mb-1 text-[10px] text-[var(--alu-dim)]">{T('Acceleration (mm/s²)', 'İvme (mm/s²)')}</div>
          <VecInput value={load.acceleration} unit="mm/s²" onChange={(v) => onChange({ acceleration: v } as Partial<LoadSpec>)} />
        </div>
      );
  }
}
