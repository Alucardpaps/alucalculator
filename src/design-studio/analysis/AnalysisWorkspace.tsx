'use client';
/**
 * Analysis workspace — solid FEA on a real part (studio part, imported STL/STEP or a sample):
 * structural (linear static), thermal steady, thermal transient and thermo-mechanical.
 * Steps: analysis type → part & material → mesh → boundary conditions → solve → results.
 * The numbers come from src/engines/fea/solid (run in a Web Worker); this file is UI only.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import * as THREE from 'three';
import {
  Activity, Anchor, ArrowDownToLine, CircleDot, Crosshair, Grid3x3, Layers, Loader2, MousePointerClick,
  Play, Plus, Square, Trash2, Upload, Weight, X, AlertTriangle, CheckCircle2, Move3d,
  Thermometer, Flame, Wind, Sun, Pause, LogIn, LogOut, Link2,
} from 'lucide-react';
import { thermalPropsFor } from '@/materials/thermalCatalog';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { CANONICAL_MATERIALS, resolveMaterial } from '@/materials/canonical';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import type { LoadSpec, PreparedSurface, SolidMaterial, SolveProgress, StaticResult, TetMesh, ThermalLoadSpec, ThermalMaterial, ThermalResult, Vec3 } from '@/engines/fea/solid/types';
import { runFeaJob, FeaCancelled, FeaJobError, type FeaJob } from './feaClient';
import { applyDeformation, applyField, applyGroupColors, buildMeshDisplay, buildSurfaceDisplay, disposeDisplay, type DisplayMesh } from './displayMesh';
import { legendGradient, makeColormapTexture } from './colormap';
import { importFileAsSource, type AnalysisSource } from './importSource';
import { BusLoadsStrip, type BusLoadRequest } from './BusLoadsStrip';
import type { FlowBc, FlowResult } from '@/engines/fea/solid/flow';
import type { Glyph, Marker } from './AnalysisViewport';

const AnalysisViewport = dynamic(() => import('./AnalysisViewport'), { ssr: false });

type ResultField = 'vm' | 'disp' | 'ux' | 'uy' | 'uz' | 's1' | 's3' | 'sf' | 'temp' | 'hflux' | 'speed' | 'pressure';
type FlowSolved = FlowResult & { metadata: EngineMetadata };
type FlowUiBc = { kind: 'inlet'; id: string; groups: number[]; velocity: number } | { kind: 'outlet'; id: string; groups: number[]; pressure: number };
const FLUIDS: { id: string; name: string; density: number }[] = [
  { id: 'water', name: 'Water 20 °C', density: 998 },
  { id: 'air', name: 'Air 20 °C, 1 atm', density: 1.204 },
  { id: 'oil', name: 'Hydraulic oil ISO VG 46', density: 870 },
];
type Solved = StaticResult & { metadata: EngineMetadata };
type ThermalSolved = ThermalResult & { metadata: EngineMetadata };
type AnyLoad = LoadSpec | ThermalLoadSpec | FlowUiBc;
type LoadKind = AnyLoad['kind'];
export type AnalysisType = 'structural' | 'thermal-steady' | 'thermal-transient' | 'thermo-mechanical' | 'flow';

const THERMAL_KINDS: ReadonlySet<LoadKind> = new Set<LoadKind>(['temperature', 'heatFlow', 'heatFlux', 'convection', 'generation']);
const isThermalLoad = (l: AnyLoad): l is ThermalLoadSpec => THERMAL_KINDS.has(l.kind);
const hasGroups = (l: AnyLoad): l is Extract<AnyLoad, { groups: number[] }> => l.kind !== 'gravity' && l.kind !== 'generation';
const isFlowLoad = (l: AnyLoad): l is FlowUiBc => l.kind === 'inlet' || l.kind === 'outlet';
const usesThermal = (t: AnalysisType) => t === 'thermal-steady' || t === 'thermal-transient' || t === 'thermo-mechanical';
const usesStructural = (t: AnalysisType) => t === 'structural' || t === 'thermo-mechanical';
const relevant = (t: AnalysisType, l: AnyLoad) => (isFlowLoad(l) ? t === 'flow' : isThermalLoad(l) ? usesThermal(t) : usesStructural(t));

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

function defaultLoad(kind: LoadKind): AnyLoad {
  const id = newId(kind);
  switch (kind) {
    case 'temperature': return { kind, id, groups: [], value: 100 };
    case 'heatFlow': return { kind, id, groups: [], power: 10 };
    case 'heatFlux': return { kind, id, groups: [], flux: 10000 };
    case 'convection': return { kind, id, groups: [], h: 10, ambient: 20 };
    case 'generation': return { kind, id, power: 1e5 };
    case 'inlet': return { kind, id, groups: [], velocity: 1 };
    case 'outlet': return { kind, id, groups: [], pressure: 0 };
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
  const [loads, setLoads] = useState<AnyLoad[]>([]);
  const [analysisType, setAnalysisType] = useState<AnalysisType>('structural');
  const [transient, setTransient] = useState({ duration: 600, steps: 60, theta: 1, initial: 20 });
  const [refTemp, setRefTemp] = useState(20);
  const [thermalResult, setThermalResult] = useState<ThermalSolved | null>(null);
  const [flowResult, setFlowResult] = useState<FlowSolved | null>(null);
  const [fluidId, setFluidId] = useState('water');
  // assembly: prepared parts, their names and a material per part
  const [assemblyParts, setAssemblyParts] = useState<PreparedSurface[] | null>(null);
  const [partNames, setPartNames] = useState<string[]>([]);
  const [partMaterials, setPartMaterials] = useState<string[]>([]);
  const [bonded, setBonded] = useState(true);
  const [contactTol, setContactTol] = useState(0);
  const [timeIndex, setTimeIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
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
  /** probes remember their triangle (FE nodes + barycentrics) so they follow the field and time */
  const [probes, setProbes] = useState<{ key: string; pos: [number, number, number]; nodes: [number, number, number]; bary: [number, number, number] }[]>([]);
  const [version, setVersion] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const material = useMemo(() => toSolidMaterial(materialId), [materialId]);
  const thermalProps = useMemo(() => thermalPropsFor(materialId), [materialId]);
  const thermalMaterial = useMemo<ThermalMaterial>(() => ({ id: material.id, name: material.name, k: thermalProps.k, density: material.density, c: thermalProps.c }), [material, thermalProps]);
  const activeLoads = useMemo(() => loads.filter((l) => relevant(analysisType, l)), [loads, analysisType]);
  /** conduction time across the largest part dimension, L²/α (α = k/ρc) */
  const conductionTime = useMemo(() => {
    if (!prepared) return 0;
    const d = prepared.diagnostics;
    const L = Math.max(d.bboxMax[0] - d.bboxMin[0], d.bboxMax[1] - d.bboxMin[1], d.bboxMax[2] - d.bboxMin[2]) / 1000;
    const a = thermalProps.k / (material.density * 1000 * thermalProps.c);
    return a > 0 ? (L * L) / a : 0;
  }, [prepared, thermalProps, material.density]);
  const durationTouched = useRef(false);
  useEffect(() => {
    if (analysisType !== 'thermal-transient' || durationTouched.current || !(conductionTime > 0)) return;
    const p = Math.pow(10, Math.floor(Math.log10(conductionTime)));
    const nice = [1, 2, 5, 10].map((m) => m * p).find((v) => v >= conductionTime) ?? 10 * p;
    setTransient((s) => ({ ...s, duration: nice }));
  }, [analysisType, conductionTime]);
  const groups = prepared?.groups ?? [];
  const diag = prepared ? Math.hypot(...prepared.diagnostics.bboxMax.map((v, i) => v - prepared.diagnostics.bboxMin[i])) : 1;

  // ── 1. prepare the surface whenever the source changes ──────────────────
  useEffect(() => {
    let alive = true;
    jobRef.current?.cancel();
    setPrepared(null); setMesh(null); setResult(null); setThermalResult(null); setFlowResult(null); setLoads([]); setProbes([]); setError(null); setPrepError(null); setView('setup');
    setAssemblyParts(null); setPartNames([]); setPartMaterials([]);
    const source = sourcesRef.current.find((s) => s.id === sourceId);
    if (!source) return;
    const m = source.materialId ? resolveMaterial(source.materialId) : undefined;
    if (m) setMaterialId(m.id);
    (async () => {
      try {
        setJob({ label: T('Reading geometry…', 'Geometri okunuyor…'), p: null });
        let prep: PreparedSurface;
        if (source.getAssembly) {
          const list = await source.getAssembly();
          if (list.length === 0) throw new Error('The assembly has no solid parts.');
          const names = list.map((p) => p.name);
          const j = runFeaJob<{ parts: PreparedSurface[]; combined: PreparedSurface }>({ op: 'prepareAssembly', surfaces: list.map((p) => p.surface), names, featureAngleDeg: 30 });
          jobRef.current = j as FeaJob<unknown>;
          const res = await j.promise;
          if (!alive) return;
          prep = res.combined;
          setAssemblyParts(res.parts); setPartNames(names);
          setPartMaterials(list.map((p) => resolveMaterial(p.materialId ?? '')?.id ?? 'steel-s355'));
        } else {
          const surface = await source.getSurface();
          const j = runFeaJob<PreparedSurface>({ op: 'prepare', surface, featureAngleDeg: 30 });
          jobRef.current = j as FeaJob<unknown>;
          prep = await j.promise;
          if (!alive) return;
        }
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
    const role = new Map<number, 'fixed' | 'load' | 'hot' | 'cool'>();
    for (const l of activeLoads) {
      if (!hasGroups(l)) continue;
      const r = l.kind === 'fixed' || l.kind === 'support' || l.kind === 'outlet' ? 'fixed' : l.kind === 'temperature' ? 'hot' : l.kind === 'convection' || l.kind === 'inlet' ? 'cool' : 'load';
      for (const g of l.groups) role.set(g, r);
    }
    return role;
  }, [activeLoads]);
  const pickedGroups = useMemo(() => {
    const l = loads.find((x) => x.id === picking);
    return new Set(l && hasGroups(l) ? l.groups : []);
  }, [loads, picking]);

  useEffect(() => {
    if (!display || view === 'results') return;
    // a mid-grey model in every theme: on light surfaces --alu is a dark ink, so mix it further
    const bg = new THREE.Color(tokens.bg2);
    const light = bg.r * 0.2126 + bg.g * 0.7152 + bg.b * 0.0722 > 0.5;
    const base = new THREE.Color(tokens.alu).lerp(bg, light ? 0.6 : 0.25);
    const ok = new THREE.Color(tokens.ok), warn = new THREE.Color(tokens.warn), cyan = new THREE.Color(tokens.cyan);
    const bad = new THREE.Color(tokens.bad), std = new THREE.Color(tokens.std);
    applyGroupColors(display, (g) => {
      let c = base.clone();
      const r = groupRole.get(g);
      if (r === 'fixed') c = base.clone().lerp(ok, 0.75);
      else if (r === 'load') c = base.clone().lerp(warn, 0.75);
      else if (r === 'hot') c = base.clone().lerp(bad, 0.7);
      else if (r === 'cool') c = base.clone().lerp(std, 0.7);
      if (pickedGroups.has(g)) c = c.lerp(cyan, 0.7);
      if (g === hoverGroup && picking) c = c.lerp(cyan, 0.45);
      return c;
    });
    applyDeformation(display, null, 0);
    setVersion((v) => v + 1);
  }, [display, view, groupRole, pickedGroups, hoverGroup, picking, tokens]);

  // ── result fields ───────────────────────────────────────────────────────
  const historyLen = thermalResult?.history?.length ?? 0;
  const fieldData = useMemo(() => {
    if (!mesh) return null;
    const thermalField = field === 'temp' || field === 'hflux';
    const flowField = field === 'speed' || field === 'pressure';
    if (flowField ? !flowResult : thermalField ? !thermalResult : !result) return null;
    const n = mesh.nodes.length / 3;
    const out = new Float64Array(n);
    let unit = 'MPa', name = T('von Mises stress', 'von Mises gerilmesi'), invert = false;
    if (flowField && flowResult) {
      if (field === 'speed') { out.set(flowResult.speed); unit = 'm/s'; name = T('Flow speed (ideal flow)', 'Akış hızı (ideal akış)'); }
      else { out.set(flowResult.pressure); unit = 'Pa'; name = T('Pressure (Bernoulli)', 'Basınç (Bernoulli)'); }
    }
    if (thermalField && thermalResult) {
      const hist = thermalResult.history;
      if (field === 'temp') {
        const src = hist && hist.length ? hist[Math.min(timeIndex, hist.length - 1)] : thermalResult.temperature;
        for (let i = 0; i < n; i++) out[i] = src[i];
        unit = '°C'; name = T('Temperature', 'Sıcaklık');
      } else {
        out.set(thermalResult.fluxMagnitude);
        unit = 'W/m²'; name = T('Heat flux', 'Isı akısı');
      }
    }
    const u = result?.displacement ?? new Float64Array(n * 3);
    const yieldOf = (i: number) => (mesh.nodeBody && partMaterials.length ? toSolidMaterial(partMaterials[mesh.nodeBody[i]] ?? materialId).yieldStrength : material.yieldStrength);
    if (!thermalField && !flowField && result) for (let i = 0; i < n; i++) {
      switch (field) {
        case 'vm': out[i] = result.vonMises[i]; break;
        case 'disp': out[i] = Math.hypot(u[i * 3], u[i * 3 + 1], u[i * 3 + 2]); break;
        case 'ux': out[i] = u[i * 3]; break;
        case 'uy': out[i] = u[i * 3 + 1]; break;
        case 'uz': out[i] = u[i * 3 + 2]; break;
        case 's1': out[i] = result.principal[i * 3]; break;
        case 's3': out[i] = result.principal[i * 3 + 2]; break;
        case 'sf': out[i] = Math.min(15, yieldOf(i) / Math.max(result.vonMises[i], 1e-12)); break;
      }
    }
    if (field === 'disp') { unit = 'mm'; name = T('Total displacement', 'Toplam yer değiştirme'); }
    if (field === 'vm' && thermalResult && result) name = T('von Mises stress (mechanical + thermal)', 'von Mises gerilmesi (mekanik + ısıl)');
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
    // markers report the current frame; the colour scale of a transient spans the whole
    // history so frames stay comparable
    const frameMin = min, frameMax = max;
    if (field === 'temp' && thermalResult?.history?.length) {
      let lo = Infinity, hi = -Infinity;
      for (const h of thermalResult.history) for (let k = 0; k < F.length; k++) { const v = h[F[k]]; if (v < lo) lo = v; if (v > hi) hi = v; }
      min = lo; max = hi;
    }
    return { values: out, min, max, minN, maxN, frameMin, frameMax, unit, name, invert };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, thermalResult, flowResult, mesh, field, timeIndex, material.yieldStrength, partMaterials, T]);

  const autoScale = result && result.maxDisplacement > 0 ? (0.06 * diag) / result.maxDisplacement : 0;
  const scale = !result ? 0 : trueScale ? 1 : autoScale * deform * 2;

  useEffect(() => {
    if (view !== 'results' || !meshDisplay || !fieldData) return;
    applyField(meshDisplay, fieldData.values, fieldData.min, fieldData.max, fieldData.invert);
    applyDeformation(meshDisplay, result?.displacement ?? null, scale);
    setVersion((v) => v + 1);
  }, [view, meshDisplay, fieldData, result, scale]);

  // transient playback
  useEffect(() => {
    if (!playing || historyLen < 2) return;
    const id = window.setInterval(() => setTimeIndex((i) => (i + 1 >= historyLen ? 0 : i + 1)), 120);
    return () => window.clearInterval(id);
  }, [playing, historyLen]);

  // ── jobs ────────────────────────────────────────────────────────────────
  const runMesh = useCallback(async (): Promise<TetMesh | null> => {
    if (!prepared) return null;
    setError(null);
    const onMeshProg = (p: SolveProgress) => setJob({ label: T('Meshing…', 'Ağ örülüyor…'), p });
    const j = assemblyParts
      ? runFeaJob<TetMesh>({ op: 'meshAssembly', parts: assemblyParts, names: partNames, options: { elementSize, elementType, bonded, contactTolerance: contactTol > 0 ? contactTol : undefined } }, onMeshProg)
      : runFeaJob<TetMesh>({ op: 'mesh', surface: prepared, options: { elementSize, elementType } }, onMeshProg);
    jobRef.current = j as FeaJob<unknown>;
    setJob({ label: T('Meshing…', 'Ağ örülüyor…'), p: null });
    try {
      const m = await j.promise;
      setMesh(m); setResult(null); setThermalResult(null); setFlowResult(null); setProbes([]); setView('setup');
      return m;
    } catch (e) {
      if (!(e instanceof FeaCancelled)) setError((e as Error).message);
      return null;
    } finally { setJob(null); jobRef.current = null; }
  }, [prepared, assemblyParts, partNames, bonded, contactTol, elementSize, elementType, T]);

  const meshMatches = mesh && mesh.elementSize === elementSize && mesh.type === elementType;
  // contact settings changed after meshing → the ties must be rebuilt
  useEffect(() => { if (assemblyParts) setMesh(null); }, [bonded, contactTol]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasSupport = activeLoads.some((l) => (l.kind === 'fixed' || l.kind === 'support') && l.groups.length > 0);
  const hasThermalBc = activeLoads.some((l) => (l.kind === 'temperature' || l.kind === 'convection') && l.groups.length > 0);
  const emptyFaces = activeLoads.filter((l) => hasGroups(l) && l.groups.length === 0);
  const hasFlowBc = activeLoads.some((l) => l.kind === 'inlet' && l.groups.length > 0) && activeLoads.some((l) => l.kind === 'outlet' && l.groups.length > 0);
  const canSolve = analysisType === 'flow' ? hasFlowBc : (!usesStructural(analysisType) || hasSupport) && (analysisType === 'thermal-steady' || analysisType === 'thermo-mechanical' ? hasThermalBc : true);

  const runSolve = useCallback(async () => {
    setError(null);
    setPicking(null);
    const m = meshMatches ? mesh : await runMesh();
    if (!m) return;
    const structuralLoads = activeLoads.filter((l): l is LoadSpec => !isThermalLoad(l) && !isFlowLoad(l));
    const thermalLoads = activeLoads.filter(isThermalLoad);
    const onProg = (p: SolveProgress) => setJob({ label: T('Solving…', 'Çözülüyor…'), p });
    // assembly: one material per body
    const bodyIds = m.bodies ? m.bodies.map((_, i) => partMaterials[i] ?? materialId) : null;
    const bodySolid = bodyIds?.map(toSolidMaterial);
    const bodyThermal = bodyIds?.map((id) => { const s = toSolidMaterial(id), t = thermalPropsFor(id); return { id, name: s.name, k: t.k, density: s.density, c: t.c }; });
    const thermalProblem = {
      mesh: m, material: thermalMaterial, loads: thermalLoads, bodyMaterials: bodyThermal,
      transient: analysisType === 'thermal-transient' ? { ...transient } : undefined,
    };
    const structuralProblem = { mesh: m, material, loads: structuralLoads, bodyMaterials: bodySolid };
    const areaOf = (gs: number[]) => groups.filter((g) => gs.includes(g.id)).reduce((s, g) => s + g.area, 0);
    const fluid = FLUIDS.find((f) => f.id === fluidId) ?? FLUIDS[0];
    const j = analysisType === 'structural'
      ? runFeaJob<Solved>({ op: 'solve', problem: structuralProblem }, onProg)
      : analysisType === 'flow'
        ? runFeaJob<FlowSolved>({ op: 'flow', problem: { mesh: m, fluid, bcs: activeLoads.filter(isFlowLoad).map((b): FlowBc => ({ ...b, area: areaOf(b.groups) })) } }, onProg)
        : analysisType === 'thermo-mechanical'
          ? runFeaJob<{ thermal: ThermalSolved; structural: Solved }>({ op: 'thermoMechanical', thermal: thermalProblem, structural: { ...structuralProblem, thermal: undefined }, reference: refTemp, alpha: thermalProps.alpha, alphaByBody: bodyIds?.map((id) => thermalPropsFor(id).alpha) }, onProg)
          : runFeaJob<ThermalSolved>({ op: 'thermal', problem: thermalProblem }, onProg);
    jobRef.current = j as FeaJob<unknown>;
    setJob({ label: T('Solving…', 'Çözülüyor…'), p: null });
    try {
      const r = await j.promise;
      setFlowResult(null);
      if (analysisType === 'structural') { setResult(r as Solved); setThermalResult(null); setField('vm'); }
      else if (analysisType === 'flow') { setResult(null); setThermalResult(null); setFlowResult(r as FlowSolved); setField('speed'); }
      else if (analysisType === 'thermo-mechanical') {
        const tm = r as { thermal: ThermalSolved; structural: Solved };
        setResult(tm.structural); setThermalResult(tm.thermal); setField('vm');
      } else {
        const th = r as ThermalSolved;
        setResult(null); setThermalResult(th); setField('temp');
        setTimeIndex(th.history?.length ? th.history.length - 1 : 0);
      }
      setResultStale(false); setView('results'); setProbes([]); setPlaying(false);
    } catch (e) {
      if (!(e instanceof FeaCancelled)) setError((e as FeaJobError).message);
    } finally { setJob(null); jobRef.current = null; }
  }, [meshMatches, mesh, runMesh, material, materialId, thermalMaterial, thermalProps.alpha, activeLoads, analysisType, transient, refTemp, partMaterials, groups, fluidId, T]);

  useEffect(() => { if (result || thermalResult || flowResult) setResultStale(true); /* inputs changed after a solve */ }, [loads, materialId, analysisType, transient, refTemp, partMaterials, fluidId]); // eslint-disable-line react-hooks/exhaustive-deps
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
      setProbes((p) => [...p.slice(-5), {
        key: newId('probe'), pos: [point.x, point.y, point.z],
        nodes: [src[idx[fi * 3]], src[idx[fi * 3 + 1]], src[idx[fi * 3 + 2]]], bary: [bc.x, bc.y, bc.z],
      }]);
      return;
    }
    if (!pick) return;
    const g = display.triGroup[fi];
    setLoads((ls) => ls.map((l) => {
      if (l.id !== pick || !hasGroups(l)) return l;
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
    setPicking(hasGroups(l) ? l.id : null);
    setView('setup');
  };
  const addBusLoad = (req: BusLoadRequest) => {
    const l = { ...defaultLoad(req.kind), ...req } as AnyLoad;
    setLoads((ls) => [...ls, l]);
    setPicking(l.id);
    setView('setup');
  };
  const updateLoad = (id: string, patch: Partial<AnyLoad>) => setLoads((ls) => ls.map((l) => (l.id === id ? ({ ...l, ...patch } as AnyLoad) : l)));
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
    for (const l of activeLoads) {
      if (l.kind === 'fixed' || l.kind === 'support' || l.kind === 'temperature' || l.kind === 'convection' || l.kind === 'generation') continue;
      if (l.kind === 'outlet') continue;
      if (l.kind === 'inlet') {
        for (const id of l.groups) {
          const g = byId.get(id);
          if (g) out.push({ key: `${l.id}-${id}`, origin: g.centroid, dir: [-g.normal[0], -g.normal[1], -g.normal[2]], length: len * 0.7, color: tokens.std, pointing: true });
        }
        continue;
      }
      if (l.kind === 'heatFlux' || l.kind === 'heatFlow') {
        // heat into the face: arrow along the inward normal
        const into = (l.kind === 'heatFlux' ? l.flux : l.power) >= 0 ? 1 : -1;
        for (const id of l.groups) {
          const g = byId.get(id);
          if (g) out.push({ key: `${l.id}-${id}`, origin: g.centroid, dir: [-g.normal[0] * into, -g.normal[1] * into, -g.normal[2] * into], length: len * 0.7, color: tokens.bad, pointing: true });
        }
        continue;
      }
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
  }, [prepared, activeLoads, groups, diag, tokens]);

  const probeValue = (p: { nodes: [number, number, number]; bary: [number, number, number] }, v: ArrayLike<number>) =>
    p.bary[0] * v[p.nodes[0]] + p.bary[1] * v[p.nodes[1]] + p.bary[2] * v[p.nodes[2]];
  const markers = useMemo<Marker[]>(() => {
    if (view !== 'results' || !fieldData || !mesh) return [];
    const d = result?.displacement;
    const at = (n: number): [number, number, number] => [
      mesh.nodes[n * 3] + (d ? scale * d[n * 3] : 0),
      mesh.nodes[n * 3 + 1] + (d ? scale * d[n * 3 + 1] : 0),
      mesh.nodes[n * 3 + 2] + (d ? scale * d[n * 3 + 2] : 0),
    ];
    const u = fieldData.unit === '—' ? '' : ` ${fieldData.unit}`;
    const list: Marker[] = [
      { key: 'max', position: at(fieldData.maxN), label: `${T('Max', 'Maks')} ${fmt(fieldData.frameMax)}${u}`, tone: 'max' },
      { key: 'min', position: at(fieldData.minN), label: `${T('Min', 'Min')} ${fmt(fieldData.frameMin)}${u}`, tone: 'min' },
    ];
    for (const p of probes) {
      const [a, b, c] = p.nodes;
      const pos = [0, 1, 2].map((k) => p.bary[0] * at(a)[k] + p.bary[1] * at(b)[k] + p.bary[2] * at(c)[k]) as [number, number, number];
      list.push({ key: p.key, position: pos, label: `${fmt(probeValue(p, fieldData.values))}${u}`, tone: 'probe' });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, fieldData, mesh, result, scale, probes, T]);

  // temperature vs time at the latest probe (or at the hottest node)
  const timeSeries = useMemo(() => {
    const h = thermalResult?.history, times = thermalResult?.times;
    if (!h || !times || h.length < 2) return null;
    const p = probes[probes.length - 1];
    let hot = 0;
    if (!p) { const last = h[h.length - 1]; for (let i = 1; i < last.length; i++) if (last[i] > last[hot]) hot = i; }
    return {
      label: p ? T('at the probe', 'prob noktasında') : T('at the hottest point', 'en sıcak noktada'),
      t: times,
      v: h.map((snap) => (p ? probeValue(p, snap) : snap[hot])),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thermalResult, probes, T]);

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
    temperature: T('Temperature', 'Sıcaklık'),
    heatFlow: T('Heat flow', 'Isı akışı'),
    heatFlux: T('Heat flux', 'Isı akısı'),
    convection: T('Convection', 'Taşınım'),
    generation: T('Heat generation', 'Isı üretimi'),
    inlet: T('Inlet (velocity)', 'Giriş (hız)'),
    outlet: T('Outlet (pressure)', 'Çıkış (basınç)'),
  };
  const typeLabel: Record<AnalysisType, string> = {
    structural: T('Structural', 'Yapısal'),
    'thermal-steady': T('Thermal steady', 'Isıl kararlı'),
    'thermal-transient': T('Thermal transient', 'Isıl geçici'),
    'thermo-mechanical': T('Thermo-mechanical', 'Termo-mekanik'),
    flow: T('Flow (ideal)', 'Akış (ideal)'),
  };
  const addKinds: LoadKind[] = [
    ...(usesStructural(analysisType) ? (['fixed', 'support', 'force', 'pressure', 'bearing', 'remote', 'gravity'] as LoadKind[]) : []),
    ...(usesThermal(analysisType) ? (['temperature', 'convection', 'heatFlux', 'heatFlow', 'generation'] as LoadKind[]) : []),
    ...(analysisType === 'flow' ? (['inlet', 'outlet'] as LoadKind[]) : []),
  ];
  const kindTone = (k: LoadKind) =>
    k === 'fixed' || k === 'support' || k === 'outlet' ? 'text-[var(--ok)]' : k === 'inlet' ? 'text-[var(--std)]' : k === 'gravity' || k === 'convection' ? 'text-[var(--std)]' : k === 'temperature' || k === 'heatFlux' || k === 'heatFlow' || k === 'generation' ? 'text-[var(--bad)]' : 'text-[var(--warn)]';
  const hasResults = !!result || !!thermalResult || !!flowResult;
  const fieldOptions: [ResultField, string][] = [
    ...(flowResult ? ([['speed', T('Flow speed', 'Akış hızı')], ['pressure', T('Pressure (Bernoulli)', 'Basınç (Bernoulli)')]] as [ResultField, string][]) : []),
    ...(thermalResult ? ([['temp', T('Temperature', 'Sıcaklık')], ['hflux', T('Heat flux', 'Isı akısı')]] as [ResultField, string][]) : []),
    ...(result ? ([
      ['vm', T('von Mises stress', 'von Mises gerilmesi')], ['s1', T('Max principal σ1', 'En büyük asal σ1')], ['s3', T('Min principal σ3', 'En küçük asal σ3')],
      ['disp', T('Total displacement', 'Toplam yer değiştirme')], ['ux', `${T('Displacement', 'Yer değiştirme')} X`], ['uy', `${T('Displacement', 'Yer değiştirme')} Y`],
      ['uz', `${T('Displacement', 'Yer değiştirme')} Z`], ['sf', T('Safety factor (yield)', 'Güvenlik katsayısı (akma)')],
    ] as [ResultField, string][]) : []),
  ];
  const loadIcon: Record<LoadKind, React.ReactNode> = {
    fixed: <Anchor size={13} />, support: <Move3d size={13} />, force: <ArrowDownToLine size={13} />, pressure: <Layers size={13} />,
    remote: <Crosshair size={13} />, gravity: <Weight size={13} />, bearing: <CircleDot size={13} />,
    temperature: <Thermometer size={13} />, heatFlow: <Flame size={13} />, heatFlux: <Sun size={13} />, convection: <Wind size={13} />, generation: <Flame size={13} />,
    inlet: <LogIn size={13} />, outlet: <LogOut size={13} />,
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
          <div className="truncate text-[13px] font-semibold">{title ?? T('Analysis', 'Analiz')} · {typeLabel[analysisType]}</div>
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
          {/* analysis type */}
          <div className="border-b border-[var(--line)] px-3 py-3">
            <div className="mb-1.5 text-[10.5px] text-[var(--alu-dim)]">{T('Analysis type', 'Analiz türü')}</div>
            <div role="radiogroup" aria-label={T('Analysis type', 'Analiz türü')} className="grid grid-cols-2 gap-1">
              {(['structural', 'thermal-steady', 'thermal-transient', 'thermo-mechanical', 'flow'] as AnalysisType[]).map((t) => (
                <button key={t} type="button" role="radio" aria-checked={analysisType === t} disabled={busy}
                  onClick={() => { setAnalysisType(t); setPicking(null); }}
                  className={`rounded-[var(--radius-s)] border px-2 py-1.5 text-left text-[11px] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] ${analysisType === t ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--cyan)]' : 'border-[var(--line)] bg-[var(--bg-2)] text-[var(--alu)] hover:border-[var(--line-strong)]'}`}>
                  {typeLabel[t]}
                </button>
              ))}
            </div>
          </div>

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
            {analysisType === 'flow' ? (
              <>
                <Label>{T('Fluid (the part is the fluid region)', 'Akışkan (parça akışkan bölgesidir)')}</Label>
                <select value={fluidId} onChange={(e) => setFluidId(e.target.value)} className={inputCls}>
                  {FLUIDS.map((f) => <option key={f.id} value={f.id}>{f.name} · ρ {f.density} kg/m³</option>)}
                </select>
                <Alert tone="warn">{T('Ideal flow: inviscid and irrotational — it shows how the flow spreads and speeds up, not friction losses, separation or turbulence.', 'İdeal akış: viskozitesiz ve çevrisiz — akışın nasıl dağıldığını ve hızlandığını gösterir; sürtünme kaybını, ayrılmayı ve türbülansı göstermez.')}</Alert>
              </>
            ) : assemblyParts ? (
              <>
                <Label>{T('Parts & materials', 'Parçalar ve malzemeler')}</Label>
                <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                  {partNames.map((nm, i) => (
                    <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] items-center gap-1.5">
                      <span className="truncate text-[10.5px] text-[var(--alu)]" title={nm}>{nm}</span>
                      <select value={partMaterials[i] ?? materialId} onChange={(e) => setPartMaterials((ms) => ms.map((x, k) => (k === i ? e.target.value : x)))} className={inputCls + ' py-1 text-[10.5px]'}>
                        {CANONICAL_MATERIALS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
                <Label>{T('Contact between parts', 'Parçalar arası temas')}</Label>
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--alu)]">
                  <input type="checkbox" checked={bonded} onChange={(e) => setBonded(e.target.checked)} className="accent-[var(--cyan)]" />
                  {T('Bonded where faces touch', 'Yüzlerin değdiği yerde bağlı')}
                </label>
                {bonded && (
                  <div className="mt-1">
                    <NumField label={T('Contact search distance (mm, 0 = auto)', 'Temas arama mesafesi (mm, 0 = otomatik)')} value={contactTol} onChange={(v) => setContactTol(Math.max(0, v))} />
                  </div>
                )}
              </>
            ) : (
              <>
                <Label>{T('Material', 'Malzeme')}</Label>
                <select value={materialId} onChange={(e) => setMaterialId(e.target.value)} className={inputCls}>
                  {CANONICAL_MATERIALS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </>
            )}
            {analysisType !== 'flow' && !assemblyParts && (
              <div className="mt-1 font-mono text-[10px] tabular-nums text-[var(--muted)]">
                E {fmt(material.E / 1000)} GPa · ν {material.nu} · Re {material.yieldStrength} MPa · ρ {material.density} g/cm³
              </div>
            )}
            {usesThermal(analysisType) && !assemblyParts && (
              <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[var(--muted)]" title={thermalProps.source}>
                k {fmt(thermalProps.k)} W/(m·K) · c {fmt(thermalProps.c)} J/(kg·K) · α {fmt(thermalProps.alpha * 1e6)}·10⁻⁶/K
              </div>
            )}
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
                {mesh?.bodies && mesh.bodies.length > 1 && (
                  <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
                    <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-[var(--ink)]">
                      <Link2 size={12} className="text-[var(--cyan)]" />
                      {T('Bonded contacts', 'Bağlı temaslar')}: {mesh.ties?.contacts.length ?? 0}
                      <span className="font-mono text-[10px] font-normal text-[var(--muted)]">· {mesh.ties?.count ?? 0} {T('tie points', 'bağ noktası')} · ≤ {fmt(mesh.ties?.tolerance ?? 0, 2)} mm</span>
                    </div>
                    <div className="max-h-32 space-y-0.5 overflow-y-auto font-mono text-[10px] text-[var(--alu)]">
                      {(mesh.ties?.contacts ?? []).map((c) => (
                        <div key={`${c.a}-${c.b}`} className="truncate">{mesh.bodies![c.a].name} ↔ {mesh.bodies![c.b].name} <span className="text-[var(--muted)]">({c.ties})</span></div>
                      ))}
                    </div>
                    {(() => {
                      const linked = new Set<number>();
                      for (const c of mesh.ties?.contacts ?? []) { linked.add(c.a); linked.add(c.b); }
                      const free = mesh.bodies!.filter((_, i) => !linked.has(i));
                      return free.length > 0
                        ? <Alert tone="warn">{T(`Not connected to any other part: ${free.map((b) => b.name).join(', ')}. Support them, enlarge the contact distance or hide them.`, `Hiçbir parçaya bağlı değil: ${free.map((b) => b.name).join(', ')}. Bunları mesnetleyin, temas mesafesini büyütün veya gizleyin.`)}</Alert>
                        : null;
                    })()}
                  </div>
                )}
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
          <Section n={3} title={analysisType === 'structural' ? T('Supports & loads', 'Mesnetler ve yükler') : T('Boundary conditions', 'Sınır koşulları')}>
            <div className="grid grid-cols-2 gap-1.5">
              {addKinds.map((k) => (
                <button key={k} type="button" disabled={!prepared} onClick={() => addLoad(k)} className={btnCls + ' justify-start text-left'}>
                  <Plus size={11} className="text-[var(--muted)]" />{loadIcon[k]}<span className="truncate">{loadLabel[k]}</span>
                </button>
              ))}
            </div>
            {usesStructural(analysisType) && <BusLoadsStrip language={language} disabled={!prepared} onAdd={addBusLoad} />}
            <div className="mt-2 space-y-2">
              {activeLoads.map((l) => (
                <div key={l.id} className={`rounded-[var(--radius-m)] border p-2 ${picking === l.id ? 'border-[var(--accent-line)] bg-[var(--accent-soft)]' : 'border-[var(--line)] bg-[var(--bg-2)]'}`}>
                  <div className="flex items-center gap-1.5 text-[11.5px] font-medium">
                    <span className={kindTone(l.kind)}>{loadIcon[l.kind]}</span>
                    <span className="flex-1 truncate">{loadLabel[l.kind]}</span>
                    {hasGroups(l) && (
                      <button type="button" onClick={() => setPicking(picking === l.id ? null : l.id)} className={`flex items-center gap-1 rounded-[var(--radius-s)] px-1.5 py-0.5 text-[10px] ${picking === l.id ? 'bg-[var(--cyan)] text-[var(--accent-ink)]' : 'text-[var(--alu-dim)] hover:bg-[var(--hover)]'}`}>
                        <MousePointerClick size={11} />{picking === l.id ? T('Done', 'Tamam') : T('Pick faces', 'Yüz seç')}
                      </button>
                    )}
                    <button type="button" onClick={() => removeLoad(l.id)} className="rounded-[var(--radius-s)] p-0.5 text-[var(--muted)] hover:text-[var(--bad)]" aria-label={T('Remove', 'Kaldır')}><Trash2 size={12} /></button>
                  </div>
                  {hasGroups(l) && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {l.groups.length === 0 && <span className="text-[10.5px] text-[var(--warn)]">{T('Click faces on the model', 'Modelde yüzlere tıklayın')}</span>}
                      {l.groups.map((g) => (
                        <span key={g} className="flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--alu)]">
                          {groupName(g)}
                          <button type="button" onClick={() => updateLoad(l.id, { groups: l.groups.filter((x) => x !== g) } as Partial<AnyLoad>)} className="text-[var(--muted)] hover:text-[var(--bad)]" aria-label="×"><X size={9} /></button>
                        </span>
                      ))}
                    </div>
                  )}
                  <LoadFields load={l} T={T} onChange={(p) => updateLoad(l.id, p)} groups={groups} />
                </div>
              ))}
              {prepared && activeLoads.length === 0 && (
                <p className="text-[11px] leading-snug text-[var(--muted)]">
                  {analysisType === 'structural'
                    ? T('Add a fixed support and at least one load, then pick their faces on the model.', 'Bir ankastre mesnet ve en az bir yük ekleyin, sonra yüzlerini modelde seçin.')
                    : T('Add a temperature or convection boundary and a heat input, then pick their faces on the model.', 'Bir sıcaklık veya taşınım sınırı ve bir ısı girdisi ekleyin, sonra yüzlerini modelde seçin.')}
                </p>
              )}
            </div>
          </Section>

          {/* 4 solve */}
          <Section n={4} title={T('Solve', 'Çöz')}>
            {usesStructural(analysisType) && !hasSupport && prepared && <Alert tone="warn">{T('A fixed support with faces is required.', 'Yüzü seçilmiş bir ankastre mesnet gerekli.')}</Alert>}
            {analysisType === 'flow' && !hasFlowBc && prepared && <Alert tone="warn">{T('Ideal flow needs an inlet and an outlet with faces.', 'İdeal akış için yüzü seçilmiş bir giriş ve bir çıkış gerekir.')}</Alert>}
            {(analysisType === 'thermal-steady' || analysisType === 'thermo-mechanical') && !hasThermalBc && prepared && <Alert tone="warn">{T('A steady temperature field needs a temperature or convection boundary with faces.', 'Kararlı sıcaklık alanı için yüzü seçilmiş bir sıcaklık veya taşınım sınırı gerekir.')}</Alert>}
            {analysisType === 'thermal-transient' && (
              <div className="mb-2 grid grid-cols-2 gap-2">
                <NumField label={T('Duration (s)', 'Süre (s)')} value={transient.duration} onChange={(v) => { durationTouched.current = true; setTransient((s) => ({ ...s, duration: Math.max(1e-3, v) })); }} />
                <NumField label={T('Time steps', 'Zaman adımı')} value={transient.steps} step={1} onChange={(v) => setTransient((s) => ({ ...s, steps: Math.max(1, Math.min(2000, Math.round(v))) }))} />
                <NumField label={T('Initial temperature (°C)', 'Başlangıç sıcaklığı (°C)')} value={transient.initial} onChange={(v) => setTransient((s) => ({ ...s, initial: v }))} />
                <label className="block">
                  <span className="mb-1 block text-[10.5px] text-[var(--alu-dim)]">{T('Time scheme', 'Zaman şeması')}</span>
                  <select value={transient.theta} onChange={(e) => setTransient((s) => ({ ...s, theta: Number(e.target.value) }))} className={inputCls}>
                    <option value={1}>{T('Backward Euler (robust)', 'Geri Euler (kararlı)')}</option>
                    <option value={0.5}>{T('Crank–Nicolson (2nd order)', 'Crank–Nicolson (2. derece)')}</option>
                  </select>
                </label>
                {conductionTime > 0 && (
                  <p className="col-span-2 font-mono text-[10px] tabular-nums text-[var(--muted)]">
                    {T('Conduction time across the part L²/α', 'Parça boyunca iletim süresi L²/α')} ≈ {fmt(conductionTime)} s
                  </p>
                )}
              </div>
            )}
            {analysisType === 'thermo-mechanical' && (
              <div className="mb-2">
                <NumField label={T('Stress-free reference temperature (°C)', 'Gerilmesiz referans sıcaklık (°C)')} value={refTemp} onChange={setRefTemp} />
              </div>
            )}
            {emptyFaces.length > 0 && <Alert tone="warn">{T('Some items have no faces and will be ignored.', 'Bazı öğelerin yüzü yok; yok sayılacak.')}</Alert>}
            <button type="button" onClick={() => void runSolve()} disabled={!prepared || busy || !canSolve || !(elementSize > 0)} className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-[var(--radius-s)] bg-[var(--cyan)] px-3 py-2 text-[12px] font-semibold text-[var(--accent-ink)] hover:bg-[var(--cyan-dim)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:[box-shadow:var(--focus-ring)]">
              <Play size={13} /> {T('Run analysis', 'Analizi çalıştır')}
            </button>
            {error && <Alert tone="bad">{error}</Alert>}
            {flowResult && (
              <div className="mt-2 space-y-1">
                {resultStale && <Alert tone="warn">{T('Inputs changed — results are out of date.', 'Girdiler değişti — sonuçlar güncel değil.')}</Alert>}
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[10.5px] tabular-nums text-[var(--alu)]">
                  <span className="text-[var(--alu-dim)]">{T('Volume flow in / out', 'Giren / çıkan debi')}</span><span className="text-[var(--ink)]">{fmt(flowResult.flowIn * 60000)} / {fmt(flowResult.flowOut * 60000)} L/min</span>
                  <span className="text-[var(--alu-dim)]">{T('Continuity error', 'Süreklilik hatası')}</span><span>{(flowResult.continuityError * 100).toExponential(1)} %</span>
                  <span className="text-[var(--alu-dim)]">{T('Max speed', 'Maks hız')}</span><span className="text-[var(--ink)]">{fmt(flowResult.maxSpeed)} m/s</span>
                  <span className="text-[var(--alu-dim)]">{T('Mean outlet velocity', 'Ort. çıkış hızı')}</span><span>{fmt(flowResult.outletVelocity)} m/s</span>
                  <span className="text-[var(--alu-dim)]">{T('Pressure min / max', 'Basınç min / maks')}</span><span>{fmt(flowResult.minPressure)} / {fmt(flowResult.maxPressure)} Pa</span>
                  <span className="text-[var(--alu-dim)]">{T('Solver', 'Çözücü')}</span><span>{flowResult.iterations} it · {(flowResult.solveMs / 1000).toFixed(1)} s</span>
                </div>
                {flowResult.warnings.map((w) => <Alert key={w} tone="warn">{w}</Alert>)}
                <details className="mt-1 text-[10.5px] text-[var(--muted)]">
                  <summary className="cursor-pointer text-[var(--alu-dim)]">{T('Flow method & verification', 'Akış yöntemi ve doğrulama')}</summary>
                  <p className="mt-1 leading-snug">{flowResult.metadata.methodologyCitation}</p>
                  <p className="mt-1 leading-snug">{T('Verified in the test suite against continuity and Bernoulli for a duct and a 2:1 contraction (within 3 %).', 'Test paketinde bir kanal ve 2:1 daralma için süreklilik ve Bernoulli’ye karşı doğrulandı (%3 içinde).')}</p>
                  <p className="mt-1 font-mono">hash {flowResult.metadata.calculationHash}</p>
                </details>
              </div>
            )}
            {thermalResult && (
              <div className="mt-2 space-y-1">
                {resultStale && !result && <Alert tone="warn">{T('Inputs changed — results are out of date.', 'Girdiler değişti — sonuçlar güncel değil.')}</Alert>}
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[10.5px] tabular-nums text-[var(--alu)]">
                  <span className="text-[var(--alu-dim)]">{T('Temperature min / max', 'Sıcaklık min / maks')}</span><span className="text-[var(--ink)]">{fmt(thermalResult.minTemperature, 4)} / {fmt(thermalResult.maxTemperature, 4)} °C</span>
                  <span className="text-[var(--alu-dim)]">{T('Max heat flux', 'Maks ısı akısı')}</span><span className="text-[var(--ink)]">{fmt(thermalResult.maxFlux)} W/m²</span>
                  <span className="text-[var(--alu-dim)]">{T('Heat in: fixed T / convection', 'Isı girişi: sabit T / taşınım')}</span><span>{fmt(thermalResult.heat.fixedTemperature)} / {fmt(thermalResult.heat.convection)} W</span>
                  <span className="text-[var(--alu-dim)]">{T('Heat in: flux / generation', 'Isı girişi: akı / üretim')}</span><span>{fmt(thermalResult.heat.flux)} / {fmt(thermalResult.heat.generation)} W</span>
                  {thermalResult.history && <><span className="text-[var(--alu-dim)]">{T('Stored heat rate', 'Depolanan ısı hızı')}</span><span>{fmt(thermalResult.heat.storage)} W</span></>}
                  <span className="text-[var(--alu-dim)]">{T('Heat balance error', 'Isı dengesi hatası')}</span><span>{(Math.abs(thermalResult.heat.imbalance) * 100).toExponential(1)} %</span>
                  <span className="text-[var(--alu-dim)]">{T('Solver', 'Çözücü')}</span><span>{thermalResult.iterations} it · {(thermalResult.solveMs / 1000).toFixed(1)} s · {thermalResult.dofs.toLocaleString('en')} DOF</span>
                </div>
                {thermalResult.warnings.map((w) => <Alert key={w} tone="warn">{w}</Alert>)}
                <details className="mt-1 text-[10.5px] text-[var(--muted)]">
                  <summary className="cursor-pointer text-[var(--alu-dim)]">{T('Thermal method & verification', 'Isıl yöntem ve doğrulama')}</summary>
                  <p className="mt-1 leading-snug">{thermalResult.metadata.methodologyCitation}</p>
                  <p className="mt-1 leading-snug">{T('Verified in the test suite against Incropera closed forms (plane wall, film, generation, fin, lumped capacitance, semi-infinite solid) and NAFEMS T3 (within 1 %).', 'Test paketinde Incropera kapalı formlarına (düzlem duvar, film, ısı üretimi, kanat, toplu kapasite, yarı-sonsuz katı) ve NAFEMS T3’e (%1 içinde) karşı doğrulandı.')}</p>
                  <p className="mt-1">{T('Material data', 'Malzeme verisi')}: {thermalProps.source}</p>
                  <p className="mt-1 font-mono">hash {thermalResult.metadata.calculationHash}</p>
                </details>
              </div>
            )}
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
              mode={view === 'results' && hasResults ? 'results' : 'setup'}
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
          {hasResults && (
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
                  {fieldOptions.map(([v, lab]) => <option key={v} value={v}>{lab}</option>)}
                </select>
              )}
            </div>
          )}

          {view === 'results' && fieldData && hasResults && (
            <>
              <Legend name={fieldData.name} unit={fieldData.unit} min={fieldData.min} max={fieldData.max} bands={bands} invert={fieldData.invert} />
              {thermalResult?.times && thermalResult.history && thermalResult.history.length > 1 && (
                <div className="absolute bottom-[58px] left-3 right-3 flex flex-col gap-2 md:right-auto md:w-[440px]">
                  {timeSeries && field === 'temp' && (
                    <TimeChart t={timeSeries.t} v={timeSeries.v} cursor={timeIndex} title={`${T('Temperature', 'Sıcaklık')} — ${timeSeries.label}`} />
                  )}
                  <div className="flex items-center gap-2 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] px-3 py-2 text-[11px] text-[var(--alu)] shadow-[var(--shadow-1)]">
                    <button type="button" onClick={() => setPlaying((p) => !p)} className={btnCls + ' px-1.5'} aria-label={playing ? T('Pause', 'Duraklat') : T('Play', 'Oynat')}>
                      {playing ? <Pause size={12} /> : <Play size={12} />}
                    </button>
                    <input type="range" min={0} max={thermalResult.history.length - 1} step={1} value={timeIndex} onChange={(e) => { setPlaying(false); setTimeIndex(Number(e.target.value)); }} className="min-w-0 flex-1 accent-[var(--cyan)]" aria-label={T('Time', 'Zaman')} />
                    <span className="w-20 text-right font-mono tabular-nums">t = {fmt(thermalResult.times[Math.min(timeIndex, thermalResult.times.length - 1)], 4)} s</span>
                  </div>
                </div>
              )}
              <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] px-3 py-2 text-[11px] text-[var(--alu)] shadow-[var(--shadow-1)] md:right-auto">
                {result && <>
                <label className="flex items-center gap-2">
                  <span className="text-[var(--alu-dim)]">{T('Deformation', 'Deformasyon')}</span>
                  <input type="range" min={0} max={1} step={0.01} value={deform} disabled={trueScale} onChange={(e) => setDeform(Number(e.target.value))} className="w-28 accent-[var(--cyan)]" />
                  <span className="w-16 font-mono tabular-nums">×{fmt(scale, 3)}</span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={trueScale} onChange={(e) => setTrueScale(e.target.checked)} className="accent-[var(--cyan)]" />{T('True scale', 'Gerçek ölçek')}
                </label>
                </>}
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
                      {job.p?.phase === 'solve' && job.p.iteration != null ? (job.p.residual != null ? `it ${job.p.iteration} · r ${job.p.residual.toExponential(1)}` : `${job.p.message ?? job.p.iteration} · ${progressPct ?? 0} %`) : progressPct != null ? `${progressPct} %` : ''}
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

function LoadFields({ load, onChange, T, groups }: { load: AnyLoad; onChange: (p: Partial<AnyLoad>) => void; T: (en: string, tr: string) => string; groups: PreparedSurface['groups'] }) {
  const dirButtons = (f: Vec3, set: (v: Vec3) => void) => {
    const m = Math.hypot(...f) || 1000;
    const g = hasGroups(load) ? groups.find((x) => x.id === load.groups[0]) : undefined;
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
    case 'temperature':
      return <div className="mt-1.5"><NumField label={T('Temperature (°C)', 'Sıcaklık (°C)')} value={load.value} onChange={(v) => onChange({ value: v } as Partial<AnyLoad>)} /></div>;
    case 'convection':
      return (
        <div className="mt-1.5 grid grid-cols-2 gap-2">
          <NumField label={T('h (W/m²·K)', 'h (W/m²·K)')} value={load.h} onChange={(v) => onChange({ h: Math.max(0, v) } as Partial<AnyLoad>)} />
          <NumField label={T('Ambient (°C)', 'Ortam (°C)')} value={load.ambient} onChange={(v) => onChange({ ambient: v } as Partial<AnyLoad>)} />
          <p className="col-span-2 text-[10px] text-[var(--muted)]">{T('Typical h: still air 5–25, forced air 25–250, water 500–10 000 W/m²·K.', 'Tipik h: durgun hava 5–25, zorlanmış hava 25–250, su 500–10 000 W/m²·K.')}</p>
        </div>
      );
    case 'heatFlux':
      return <div className="mt-1.5"><NumField label={T('Heat flux into the face (W/m²)', 'Yüzeye giren ısı akısı (W/m²)')} value={load.flux} onChange={(v) => onChange({ flux: v } as Partial<AnyLoad>)} /></div>;
    case 'heatFlow':
      return <div className="mt-1.5"><NumField label={T('Total heat into the faces (W)', 'Yüzeylere giren toplam ısı (W)')} value={load.power} onChange={(v) => onChange({ power: v } as Partial<AnyLoad>)} /></div>;
    case 'generation':
      return <div className="mt-1.5"><NumField label={T('Heat generated in the whole part (W/m³)', 'Parçanın tamamında üretilen ısı (W/m³)')} value={load.power} onChange={(v) => onChange({ power: v } as Partial<AnyLoad>)} /></div>;
    case 'inlet':
      return <div className="mt-1.5"><NumField label={T('Velocity into the fluid (m/s)', 'Akışkana giriş hızı (m/s)')} value={load.velocity} onChange={(v) => onChange({ velocity: v } as Partial<AnyLoad>)} /></div>;
    case 'outlet':
      return <div className="mt-1.5"><NumField label={T('Outlet pressure, gauge (Pa)', 'Çıkış basıncı, gösterge (Pa)')} value={load.pressure} onChange={(v) => onChange({ pressure: v } as Partial<AnyLoad>)} /></div>;
  }
}

function NumField({ label, value, onChange, step }: { label: string; value: number; onChange: (v: number) => void; step?: number }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[10.5px] text-[var(--alu-dim)]">{label}</span>
      <input type="number" step={step ?? 'any'} value={value} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(v); }} className={inputCls + ' font-mono tabular-nums'} />
    </label>
  );
}

/**
 * Single-series line chart (temperature vs time) with a time cursor and a hover crosshair.
 * No legend (one series, named by the title); thin 2 px line in the accent token; recessive axes.
 */
function TimeChart({ t, v, cursor, title }: { t: number[]; v: number[]; cursor: number; title: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 420, H = 120, padL = 40, padR = 10, padT = 8, padB = 20;
  const tMax = t[t.length - 1] || 1;
  let lo = Math.min(...v), hi = Math.max(...v);
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const x = (tt: number) => padL + ((W - padL - padR) * tt) / tMax;
  const y = (vv: number) => padT + (H - padT - padB) * (1 - (vv - lo) / (hi - lo));
  const d = v.map((vv, i) => `${i ? 'L' : 'M'}${x(t[i]).toFixed(1)},${y(vv).toFixed(1)}`).join(' ');
  const ticks = [lo, (lo + hi) / 2, hi];
  const ci = Math.min(cursor, v.length - 1);
  const hi2 = hover ?? ci;
  return (
    <div className="rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] px-2 pb-1 pt-1.5 shadow-[var(--shadow-1)]">
      <div className="flex justify-between px-1 text-[10.5px]">
        <span className="text-[var(--ink)]">{title}</span>
        <span className="font-mono tabular-nums text-[var(--alu)]">t = {fmt(t[hi2], 4)} s · {fmt(v[hi2], 4)} °C</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-[120px] w-full" role="img" aria-label={title}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const tt = (((e.clientX - r.left) / r.width) * W - padL) / (W - padL - padR) * tMax;
          let best = 0;
          for (let i = 1; i < t.length; i++) if (Math.abs(t[i] - tt) < Math.abs(t[best] - tt)) best = i;
          setHover(best);
        }}
        onMouseLeave={() => setHover(null)}>
        {ticks.map((tv, i) => (
          <g key={i}>
            <line x1={padL} x2={W - padR} y1={y(tv)} y2={y(tv)} stroke="var(--line)" strokeWidth={1} />
            <text x={padL - 4} y={y(tv) + 3} textAnchor="end" className="fill-[var(--muted)] font-mono" fontSize={9}>{fmt(tv, 3)}</text>
          </g>
        ))}
        <text x={padL} y={H - 5} className="fill-[var(--muted)] font-mono" fontSize={9}>0</text>
        <text x={W - padR} y={H - 5} textAnchor="end" className="fill-[var(--muted)] font-mono" fontSize={9}>{fmt(tMax, 3)} s</text>
        <path d={d} fill="none" stroke="var(--cyan)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <line x1={x(t[ci])} x2={x(t[ci])} y1={padT} y2={H - padB} stroke="var(--alu-dim)" strokeWidth={1} strokeDasharray="3 3" />
        {hover != null && <line x1={x(t[hover])} x2={x(t[hover])} y1={padT} y2={H - padB} stroke="var(--line-strong)" strokeWidth={1} />}
        <circle cx={x(t[hi2])} cy={y(v[hi2])} r={4} fill="var(--cyan)" stroke="var(--bg-1)" strokeWidth={2} />
      </svg>
    </div>
  );
}
