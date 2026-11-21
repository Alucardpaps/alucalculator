'use client';
import { fastenerSheetNotes } from '@/lib/fastener/fastenerSheetNotes';
import { t12, t12f } from '@/locales/t12';

import * as THREE from 'three';
import { DesignPart, customCADGeometries } from './designStore';
import { MassProperties, calculateAssemblyMassProperties } from './materialsEngine';
import { meshVolumeMm3 } from './partVolume';
import { sheetGeometry, frameLayout, renderSheetFrameSvg, projectionSymbolSvg, revisionTableSvg, type SheetSize, type SheetOrientation, type RevisionRow } from './drawing/sheetFrame';
import { axisFeaturesOf, principalAxisOf, type AxisGroup } from './drawing/featureAxes';
import { measureModelDim, modelDimLabel } from './drawing/modelDims';
import { analyzeRevolvedMesh, type RevolvedInfo } from './drawing/meshRevolve';
import { renderGdtFrameSvg, renderDatumSvg } from './drawing/gdt';
import { clipForSection, dedupeSegments, insideSegments, hatchSegments, hatchStyleFor, segmentsArea, type SectionTri, type Seg2 as Seg2s } from './drawing/sectionCut';
import { createCustomGeometry } from './geometryFactory';
import { resolvePartMaterial, defaultProcessSpec } from './partMaterial';

import { ISO_METRIC_HOLES, type HoleItem, type SurfaceCutItem, type SurfaceFace } from './holeStandards';
import { Language } from '../store/i18nStore';
import { getReportBranding, peekDocumentNumber } from '@/lib/report/reportBranding';
import { flatPatternOfPart, sheetMetalTitleInfo, flatBlankNote } from './drawingFlatPattern';
import { renderFlatView, renderBendTable, bendTableHeight, flatViewScale, BEND_TABLE_W } from './drawingFlatView';
import { smoothSeamKeys, mergeCollinearSegments, type OpenEdge, type Seg2 } from './drawingEdgeCleanup';
import { extractPartManufacturingSpec, fmtMm, type PartManufacturingSpec, type V3, type LocalBox } from './drawingManufacturingDims';
import {
  chooseSectionPlane, threadOfCallout, threadEndViewArc, applyDimOverride, labelWithFit, weldSymbolText,
  heatTreatmentLines, generalToleranceNote, type SheetOverrides, type DimensionPlanEntry, type SurfaceTexture,
} from './drawingAnnotations';

export type DrawingTemplateStyle = 'iso7200' | 'din' | 'blueprint' | 'minimal' | 'modern';
export type DrawingColorTheme = 'classic' | 'blueprint' | 'dark';

export interface DrawingSheetConfig {
  sheetSize: SheetSize;
  /** ISO 5457 sheet orientation (default landscape) */
  orientation?: SheetOrientation;
  /** ISO 7200 revision rows printed above the title block (latest last) */
  revisions?: RevisionRow[];
  scale: number; // e.g. 1 = 1:1, 0.5 = 1:2
  projection: 'first-angle' | 'third-angle';
  projectName: string;
  partName: string;
  materialName: string;
  massKg: number;
  author: string;
  checker?: string;
  approver?: string;
  date: string;
  companyName?: string;
  companySubtext?: string;
  /** PNG data URL from Settings → Reports & branding. */
  logoDataUrl?: string;
  logoAspect?: number;
  drawingNumber?: string;
  revision?: string;
  tolerance?: string;
  surfaceFinish?: string;
  heatTreatment?: string;
  surfaceTreatment?: string;
  geometricTolerance?: string;
  aiDetailed?: boolean;
  notes?: string[];
  templateStyle?: DrawingTemplateStyle;
  colorTheme?: DrawingColorTheme;
  lang?: Language | string;
  showBomTable?: boolean;
  showBalloons?: boolean;
  showExplodedView?: boolean;
  showSectionView?: boolean;
  showMeshWireframe?: boolean;
  /** ISO 128-2 type 02 dashed hidden lines in the orthographic views (default: single parts only). */
  showHiddenLines?: boolean;
  /** ISO 129-1 feature dimensions, fits and gear / bend data on single-part sheets (default on). */
  showManufacturingDims?: boolean;
  /** Per-sheet manual edits, manufacturing annotations, section plane and dimension plan. */
  overrides?: SheetOverrides;
  /** 'flat': sheet 2/2 of a sheet-metal part — flat pattern view + bend table only (ISO 128-3 developed view) */
  sheetRole?: 'main' | 'flat';
  explodeFactor?: number;
  /** 'auto' (default): single parts are turned so the principal axis / longest size is horizontal in the front view. */
  viewOrientation?: 'auto' | 'model';
}

const DEG = Math.PI / 180;

/** Body-of-revolution analysis of a mesh part (cached per geometry); null for prismatic parts / feature-tree parts. */
export function revolvedInfoOf(part: DesignPart): RevolvedInfo | null {
  if (part.partDoc || part.params?.sheetMetalSpec) return null;
  const geom = (customCADGeometries.get(part.id) || part.customGeometry) as THREE.BufferGeometry | undefined;
  if (!geom?.attributes?.position || geom.attributes.position.count > 600000) return null;
  return analyzeRevolvedMesh(geom, String(part.name || ''));
}

/** Axis groups (part-local mm) of a revolved mesh: the main axis and the hole patterns with their PCD. */
function meshAxisGroups(info: RevolvedInfo | null): AxisGroup[] {
  if (!info) return [];
  const a = info.axis, o = info.origin;
  const at = (p: V3, t: number): V3 => [p[0] + a[0] * t, p[1] + a[1] * t, p[2] + a[2] * t];
  const out: AxisGroup[] = [{
    featureId: 'rev-axis', kind: info.slenderness > 1.2 ? 'shaft' : 'boss', r: info.rMax,
    instances: [{ featureId: 'rev-axis', kind: info.slenderness > 1.2 ? 'shaft' : 'boss', start: at(o, info.tMin), axis: a, length: info.tMax - info.tMin, r: info.rMax }],
  }];
  info.holes.forEach((h, i) => {
    const id = `rev-holes-${i}`;
    out.push({
      featureId: id, kind: 'hole', r: h.r,
      instances: h.centres.map((c) => ({ featureId: id, kind: 'hole' as const, start: at(c, h.t0), axis: a, length: h.t1 - h.t0, r: h.r })),
      ...(h.count > 1 && h.pcdR > 0 ? { pcd: { centre: at(o, h.t0), axis: a, d: 2 * h.pcdR, count: h.count, totalAngle: 360 } } : {}),
    });
  });
  return out;
}

/** Feature axes of a part in world mm (part rotation, scale and position applied). */
export function worldAxisGroups(part: DesignPart): AxisGroup[] {
  const geom = (customCADGeometries.get(part.id) || part.customGeometry) as THREE.BufferGeometry | undefined;
  let box: THREE.Box3 | null = null;
  if (geom?.attributes?.position) {
    if (!geom.boundingBox) geom.computeBoundingBox();
    box = geom.boundingBox ? geom.boundingBox.clone().applyMatrix4(new THREE.Matrix4().makeScale(10, 10, 10)) : null;
  }
  // THRU length: distance from the start point (on a face) to where the axis leaves the part box (local mm)
  const extent = (s: V3, a: V3) => {
    if (!box) return 0;
    let t = Infinity;
    const mn = box.min.toArray(), mx = box.max.toArray();
    for (let i = 0; i < 3; i++) {
      if (Math.abs(a[i]) < 1e-9) continue;
      t = Math.min(t, ((a[i] > 0 ? mx[i] : mn[i]) - s[i]) / a[i]);
    }
    return Number.isFinite(t) && t > 0 ? t : 0;
  };
  let groups = axisFeaturesOf(part.partDoc as { features?: unknown[] } | undefined, extent);
  // meshes without a feature tree (STEP / STL): axis and hole patterns from the revolution analysis
  if (!groups.length && !part.partDoc) groups = meshAxisGroups(revolvedInfoOf(part));
  if (!groups.length) return [];
  // axes without a length (revolves): span of the part box along the axis
  if (box) for (const g of groups) for (const i of g.instances) {
    if (i.length > 0) continue;
    let t0 = Infinity, t1 = -Infinity;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const t = (x - i.start[0]) * i.axis[0] + (y - i.start[1]) * i.axis[1] + (z - i.start[2]) * i.axis[2];
      t0 = Math.min(t0, t); t1 = Math.max(t1, t);
    }
    i.start = [i.start[0] + i.axis[0] * t0, i.start[1] + i.axis[1] * t0, i.start[2] + i.axis[2] * t0];
    i.length = t1 - t0;
  }
  const rot = part.rotation || { x: 0, y: 0, z: 0 };
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot.x * DEG, rot.y * DEG, rot.z * DEG, 'XYZ'));
  const scl = new THREE.Vector3(part.scale?.x ?? 1, part.scale?.y ?? 1, part.scale?.z ?? 1);
  const pos = new THREE.Vector3(part.position.x, part.position.y, part.position.z);
  const P = (v: V3): V3 => new THREE.Vector3(...v).multiply(scl).applyQuaternion(q).add(pos).toArray() as V3;
  const D = (v: V3): V3 => new THREE.Vector3(...v).multiply(scl).applyQuaternion(q).normalize().toArray() as V3;
  const s0 = Math.abs(scl.x);
  return groups.map((g) => ({
    ...g,
    r: g.r * s0,
    instances: g.instances.map((i) => ({ ...i, start: P(i.start), axis: D(i.axis), length: i.length * s0, r: i.r * s0 })),
    ...(g.pcd ? { pcd: { ...g.pcd, centre: P(g.pcd.centre), axis: D(g.pcd.axis), d: g.pcd.d * s0 } } : {}),
  }));
}

/**
 * Drawing orientation of a single part (ISO 5456-2 / ISO 128-30 principal view): the axis of a shaft
 * or revolved blank is laid along world X (horizontal in the front view) with a ±90° turn; prismatic
 * parts keep their modelled orientation. Returns a re-rotated copy (the model is not changed).
 */
export function orientPartForDrawing(part: DesignPart): DesignPart {
  try {
    const rot = part.rotation || { x: 0, y: 0, z: 0 };
    const q0 = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot.x * DEG, rot.y * DEG, rot.z * DEG, 'XYZ'));
    let dir: THREE.Vector3 | null = null;
    let slender = 2;
    const ax = principalAxisOf(axisFeaturesOf(part.partDoc as { features?: unknown[] } | undefined));
    const rinfo = ax ? null : revolvedInfoOf(part);
    if (ax) {
      dir = new THREE.Vector3(...ax).applyQuaternion(q0);
      const g0 = createCustomGeometry(part);
      if (!g0.boundingBox) g0.computeBoundingBox();
      const sz = g0.boundingBox!.getSize(new THREE.Vector3()).toArray();
      const k = [0, 1, 2].reduce((m, i) => (Math.abs(ax[i]) > Math.abs(ax[m]) ? i : m), 0);
      slender = sz[k] / Math.max(1e-6, Math.max(...sz.filter((_, i) => i !== k)));
    } else if (rinfo) {
      dir = new THREE.Vector3(...rinfo.axis).applyQuaternion(q0);
      slender = rinfo.slenderness;
    }
    // ISO 128-30 principal view: discs (rings, washers, gears, flanges) are drawn with the circles in
    // the front view (axis along Z); shafts with the axis horizontal (along X).
    if (dir && slender < 1.2) {
      const az = [Math.abs(dir.x), Math.abs(dir.y), Math.abs(dir.z)];
      if (az[2] >= 0.999) return part;
      const qd = az[0] >= 0.999 ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.sign(dir.x) * 90 * DEG)
        : az[1] >= 0.999 ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.sign(dir.y) * 90 * DEG)
          : new THREE.Quaternion().setFromUnitVectors(dir.clone().normalize(), new THREE.Vector3(0, 0, 1));
      const e2 = new THREE.Euler().setFromQuaternion(qd.multiply(q0), 'XYZ');
      const rr = (v: number) => Math.round((v / DEG) * 1e6) / 1e6;
      return { ...part, rotation: { x: rr(e2.x), y: rr(e2.y), z: rr(e2.z) } };
    }
    // prismatic parts keep the modelled orientation (their front view is the designer's choice)
    if (!dir) return part;
    const a = [Math.abs(dir.x), Math.abs(dir.y), Math.abs(dir.z)];
    let qR: THREE.Quaternion;
    if (a[0] >= 0.999) return part;
    if (a[2] >= 0.999) qR = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.sign(dir.z) * 90 * DEG);
    else if (a[1] >= 0.999) qR = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.sign(dir.y) * 90 * DEG);
    else qR = new THREE.Quaternion().setFromUnitVectors(dir.clone().normalize(), new THREE.Vector3(1, 0, 0));
    const e = new THREE.Euler().setFromQuaternion(qR.multiply(q0), 'XYZ');
    const r = (v: number) => Math.round((v / DEG) * 1e6) / 1e6;
    return { ...part, rotation: { x: r(e.x), y: r(e.y), z: r(e.z) } };
  } catch {
    return part;
  }
}

export interface DrawingBomRow {
  poz: number;
  partId: string;
  name: string;
  kind: string;
  qty: number;
  material: string;
  dimensions: string;
  unitMassKg: number;
  totalMassKg: number;
  part: DesignPart;
}

/**
 * Normalizes CAD part names by stripping instance suffixes like <1>, (1), [1], :1, #1, _1, -1, .1
 * and file extensions so identical components can be cleanly grouped in the BOM.
 */
export function normalizeBomPartName(rawName: string): string {
  if (!rawName) return 'Component';
  let s = rawName.trim();
  // Strip common CAD file extensions (.step, .stp, .sldprt, .sldasm, .ipt, .iam, .prt, .sat, .iges, .igs)
  s = s.replace(/\.(step|stp|sldprt|sldasm|ipt|iam|prt|sat|iges|igs)$/i, '').trim();
  // Strip CAD instance patterns like <1>, (1), [1]
  s = s.replace(/\s*[<(\[]\s*\d+\s*[>)\]]\s*$/, '').trim();
  // Strip CAD instance prefixes like :1, #1
  s = s.replace(/[:#]\s*\d+\s*$/, '').trim();
  // Strip generic part index suffixes like _part_1, -part-1
  s = s.replace(/[_-]part[_-]\d+$/i, ' Part').trim();
  // Strip trailing instance numbers like _1, _01, -1, -02 (1-4 digits preceded by _ or -)
  s = s.replace(/[_-]\s*\d{1,4}\s*$/, '').trim();
  // Re-strip extension if it was placed before instance bracket (e.g. part.step<1>)
  s = s.replace(/\.(step|stp|sldprt|sldasm|ipt|iam|prt|sat|iges|igs)$/i, '').trim();
  return s || rawName;
}

/**
 * Extracts bounding dimensions and estimated mass for parametric or imported CAD parts
 */
export function getPartDimensionsAndMass(part: DesignPart): {
  dimStr: string;
  unitMassKg: number;
  sortedDims: [number, number, number];
} {
  const p = part.params || {};
  const rho = resolvePartMaterial(part).density;

  // 1. Parametric shapes with explicit params
  if (part.kind === 'box' || part.kind === 'plate') {
    const w = Math.round(p.width || 40);
    const h = Math.round(p.height || 20);
    const d = Math.round(p.depth || 40);
    const sorted: [number, number, number] = [w, h, d].sort((a, b) => b - a) as [number, number, number];
    let mass = 0.15;
    if (p.width && p.height && p.depth) {
      mass = Number(((p.width * p.height * p.depth * rho) / 1000000).toFixed(3));
    }
    return { dimStr: `${w}×${h}×${d}`, unitMassKg: Math.max(0.01, mass), sortedDims: sorted };
  } else if (part.kind === 'cylinder' || part.kind === 'tube' || part.kind === 'pulley') {
    const dia = Math.round(p.radius ? p.radius * 2 : p.diameter || 50);
    const h = Math.round(p.height || p.length || 30);
    const sorted: [number, number, number] = [dia, dia, h].sort((a, b) => b - a) as [number, number, number];
    let mass = 0.15;
    if (dia && h) {
      mass = Number(((Math.PI * (dia / 2) * (dia / 2) * h * rho) / 1000000).toFixed(3));
    }
    return { dimStr: `Ø${dia}×${h}`, unitMassKg: Math.max(0.01, mass), sortedDims: sorted };
  } else if (part.kind === 'sphere') {
    const dia = Math.round((p.radius || 25) * 2);
    const mass = Number((((4 / 3) * Math.PI * Math.pow(dia / 2, 3) * rho) / 1000000).toFixed(3));
    return { dimStr: `Ø${dia}`, unitMassKg: Math.max(0.01, mass), sortedDims: [dia, dia, dia] };
  } else if (part.kind === 't-slot') {
    const s = p.series || 20;
    const l = Math.round(p.length || 500);
    const sorted: [number, number, number] = [s, s, l].sort((a, b) => b - a) as [number, number, number];
    return { dimStr: `${s}×${s}×${l}`, unitMassKg: 0.15, sortedDims: sorted };
  }

  // 2. Mesh parts (Part Studio, imported CAD): real solid volume (signed-tetrahedron sum, exact for a
  //    closed mesh) instead of a bounding-box fraction.
  try {
    const geom = customCADGeometries.get(part.id) || part.customGeometry;
    const vol = partMeshVolumeMm3(part);
    if (geom && geom.attributes && geom.attributes.position && vol) {
      if (!geom.boundingBox) geom.computeBoundingBox();
      const size = new THREE.Vector3();
      geom.boundingBox!.getSize(size);
      const w = Math.round(size.x * 10 * Math.abs(part.scale?.x ?? 1) * 10) / 10;
      const h = Math.round(size.y * 10 * Math.abs(part.scale?.y ?? 1) * 10) / 10;
      const d = Math.round(size.z * 10 * Math.abs(part.scale?.z ?? 1) * 10) / 10;
      const sorted: [number, number, number] = [w, h, d].sort((a, b) => b - a) as [number, number, number];
      return {
        dimStr: `${Math.round(sorted[0])}×${Math.round(sorted[1])}×${Math.round(sorted[2])}`,
        unitMassKg: Number(((vol * rho) / 1e6).toFixed(3)),
        sortedDims: sorted,
      };
    }
  } catch {
    // fall through to the bounding-box estimate
  }

  // 3. Mesh without a measurable volume (open shell): bounding-box estimate
  try {
    const geom = customCADGeometries.get(part.id) || part.customGeometry;
    if (geom && geom.attributes && geom.attributes.position) {
      if (!geom.boundingBox) geom.computeBoundingBox();
      if (geom.boundingBox) {
        const size = new THREE.Vector3();
        geom.boundingBox.getSize(size);
        const sx = Math.abs(part.scale?.x ?? 1);
        const sy = Math.abs(part.scale?.y ?? 1);
        const sz = Math.abs(part.scale?.z ?? 1);
        // CAD coordinates: 1 unit = 10mm
        const w = Math.round(size.x * 10 * sx * 10) / 10;
        const h = Math.round(size.y * 10 * sy * 10) / 10;
        const d = Math.round(size.z * 10 * sz * 10) / 10;
        const sorted: [number, number, number] = [w, h, d].sort((a, b) => b - a) as [number, number, number];
        const approxVolCm3 = (sorted[0] * sorted[1] * sorted[2]) / 1000;
        const mass = Number(((approxVolCm3 * rho * 0.45) / 1000).toFixed(3));
        return {
          dimStr: `${Math.round(sorted[0])}×${Math.round(sorted[1])}×${Math.round(sorted[2])}`,
          unitMassKg: Math.max(0.005, mass),
          sortedDims: sorted,
        };
      }
    }
  } catch {
    // fallback
  }

  return { dimStr: '—', unitMassKg: 0.15, sortedDims: [0, 0, 0] };
}

/** Real solid volume (mm³) of a part carried as a mesh (studio units mm/10, part scale applied); null when unknown. */
export function partMeshVolumeMm3(part: DesignPart): number | null {
  if (part.params?.sheetMetalSpec) return null;
  const geom = (customCADGeometries.get(part.id) || part.customGeometry) as THREE.BufferGeometry | undefined;
  if (!geom || !geom.attributes?.position) return null;
  const v = meshVolumeMm3(geom);
  if (!v) return null;
  return v * Math.abs((part.scale?.x ?? 1) * (part.scale?.y ?? 1) * (part.scale?.z ?? 1));
}

/**
 * Mass properties of what is on the sheet, with the real mesh volume of Part Studio / imported parts
 * (the plain call estimates such meshes from their bounding box). Use this for the title-block mass.
 */
export function sheetMassProperties(parts: DesignPart[]): MassProperties {
  return calculateAssemblyMassProperties(parts.map((p) => {
    const geom = (customCADGeometries.get(p.id) || p.customGeometry) as THREE.BufferGeometry | undefined;
    // materialsEngine applies the part scale itself: pass the unscaled mesh volume
    const v = p.params?.sheetMetalSpec || !geom?.attributes?.position ? null : meshVolumeMm3(geom);
    // The sheet prints resolvePartMaterial(part) in the title block / BOM, so the mass uses that same
    // material: an id unknown to the catalogue makes materialsEngine fall back to resolvePartMaterial.
    return v ? { ...p, volumeMm3: v, materialId: p.materialId || 'drawing:resolved-material' } : p;
  }) as unknown as Parameters<typeof calculateAssemblyMassProperties>[0]);
}

export function extractAssemblyBom(parts: DesignPart[], defaultMaterial = 'Aluminum 6061-T6'): DrawingBomRow[] {
  const visibleParts = parts.filter(p => p.visible !== false);
  const groups = new Map<string, { count: number; part: DesignPart; dimStr: string; unitMassKg: number }>();

  for (const part of visibleParts) {
    const cleanName = normalizeBomPartName(part.name || part.kind);
    const { dimStr, unitMassKg, sortedDims } = getPartDimensionsAndMass(part);
    // Dim signature rounded to nearest 0.5mm so slight numerical tolerance differences in mesh bounding boxes group together
    const dKey = sortedDims.map(v => Math.round(v * 2) / 2).join('_');
    const groupKey = `${cleanName}__${part.kind}__${dKey}`;

    const existing = groups.get(groupKey);
    if (existing) {
      existing.count += 1;
    } else {
      groups.set(groupKey, { count: 1, part, dimStr, unitMassKg });
    }
  }

  const rows: DrawingBomRow[] = [];
  let poz = 1;

  for (const [, { count, part, dimStr, unitMassKg }] of groups) {
    const cleanName = normalizeBomPartName(part.name || part.kind);
    rows.push({
      poz: poz++,
      partId: part.id,
      name: cleanName || `Component ${poz}`,
      kind: part.kind,
      qty: count,
      material: (part as any).material || resolvePartMaterial(part).designation.split(' (')[0] || defaultMaterial,
      dimensions: dimStr,
      unitMassKg,
      totalMassKg: Number((unitMassKg * count).toFixed(3)),
      part,
    });
  }

  return rows;
}

export interface FeatureScheduleItem {
  tag: string; // "H1", "H2", "C1", etc.
  partName: string;
  partId?: string;
  kind: 'hole' | 'cut' | 'bore';
  face: SurfaceFace;
  x: number; // mm
  y: number; // mm
  size: string; // "M6", "Ø12", "25x35"
  type: string; // "Clearance Hole", "Tap (Threaded)", "Counterbore"
  spec: string; // "ISO 4762 · Ø6.6 / C-Bore Ø10x6mm"
  depth: string; // "Through All" or "15.0 mm (Blind)"
  diameter?: number; // mm
  radius?: number; // mm
}

export interface ExtractedFormulaItem {
  partName: string;
  label: string;
  formula: string;
  result: string;
  unit?: string;
  standard?: string;
}

export function getDrawingI18n(lang: string = 'en') {
  const isTr = lang === 'tr';
  const isDe = lang === 'de';

  return {
    isTr,
    lang,
    views: {
      front: t12(lang, 'FRONT VIEW', 'ÖN GÖRÜNÜŞ'),
      top: t12(lang, 'TOP VIEW', 'ÜST GÖRÜNÜŞ'),
      side: t12(lang, 'RIGHT SIDE VIEW', 'SAĞ YAN GÖRÜNÜŞ'),
      sideLeft: t12(lang, 'VIEW FROM LEFT', 'SOL YAN GÖRÜNÜŞ'),
      isometric: t12(lang, '3D ISOMETRIC PROJECTION', '3D İZOMETRİK PROJEKSİYON'),
    },
    notes: {
      title: t12(lang, 'GENERAL DRAWING NOTES:', 'GENEL ÇİZİM NOTLARI:'),
      default: [
        t12(lang, '1. All dimensions are in millimeters (mm) unless noted.', '1. Tüm ölçüler milimetre (mm) cinsindendir.'),
        t12(lang, '2. General tolerances according to ISO 2768-m (Medium).', '2. Genel toleranslar ISO 2768-m standardına uygundur.'),
        t12(lang, '3. Deburr and break all sharp edges 0.5x45°, fillet radii R1.0 mm.', '3. Çapakları temizleyiniz, keskin kenarları kırınız (0.5x45°).'),
      ]
    },
    titleBlock: {
      project: t12(lang, 'PROJECT', 'PROJE'),
      assembly: t12(lang, 'Assembly', 'Montaj'),
      partsSuffix: t12(lang, 'Parts', 'Parça'),
      partDetail: t12(lang, 'Part Drawing', 'Parça Çizimi'),
      material: t12(lang, 'MATERIAL', 'MALZEME'),
      weight: t12(lang, 'WEIGHT', 'AĞIRLIK'),
      scale: t12(lang, 'SCALE', 'ÖLÇEK'),
      size: t12(lang, 'SIZE', 'BOYUT'),
      tolerance: t12(lang, 'TOLERANCE', 'TOLERANS'),
      surface: t12(lang, 'SURFACE', 'YÜZEY'),
      date: t12(lang, 'DATE', 'TARİH'),
      rev: t12(lang, 'REV', 'REV'),
      author: t12(lang, 'DRAWN BY', 'ÇİZEN'),
      checker: t12(lang, 'CHECKED BY', 'KONTROL EDEN'),
      approver: t12(lang, 'APPROVED BY', 'ONAYLAYAN'),
      drawingNumber: t12(lang, 'DRAWING NO', 'RESİM NO'),
    },
    holeSchedule: {
      title: (count: number) => t12f(lang, '🕳️ HOLE & CUT SCHEDULE ({count} Features / ISO 7200)', '🕳️ DELİK & KESİM ÇİZELGESİ ({count} Özellik / ISO 7200)', { count }),
      no: t12(lang, 'NO', 'NO'),
      face: t12(lang, 'FACE', 'YÜZEY'),
      x: t12(lang, 'X (mm)', 'X (mm)'),
      y: t12(lang, 'Y (mm)', 'Y (mm)'),
      spec: t12(lang, 'FEATURE SPECIFICATION', 'DELİK / KESİM ÖZELLİĞİ'),
      depth: t12(lang, 'DEPTH', 'DERİNLİK'),
      throughAll: t12(lang, 'Through All', 'Boydan Boya'),
      blind: t12(lang, 'Blind Hole', 'Kör Delik'),
      faces: {
        top: t12(lang, 'Top (+Y)', 'Üst (+Y)'),
        bottom: t12(lang, 'Bottom (-Y)', 'Alt (-Y)'),
        front: t12(lang, 'Front (+Z)', 'Ön (+Z)'),
        back: t12(lang, 'Back (-Z)', 'Arka (-Z)'),
        right: t12(lang, 'Right (+X)', 'Sağ (+X)'),
        left: t12(lang, 'Left (-X)', 'Sol (-X)'),
      }
    },
    mfgTable: {
      title: (count: number) => t12(lang, `📐 ENGINEERING & MANUFACTURING SUMMARY`, `📐 İMALAT VE MÜHENDİSLİK HESAP ÖZETİ`),
      param: t12(lang, 'PARAMETER', 'PARAMETRE'),
      formula: t12(lang, 'EQUATION', 'FORMÜL'),
      value: t12(lang, 'VALUE', 'DEĞER'),
      standard: t12(lang, 'STANDARD', 'STANDART'),
      appendixTitle: t12(lang, 'ENGINEERING CALCULATIONS & MANUFACTURING PASSPORT', 'MÜHENDİSLİK HESAPLARI VE İMALAT PASAPORTU'),
      appendixSubtitle: t12(lang, 'AluCAD OS Automated Engineering Design & Analysis Report', 'AluCAD OS Mühendislik ve İmalat Analiz Motoru Raporu'),
      partTitle: t12(lang, 'Part & Manufacturing Specifications', 'Parça ve İmalat Detayları'),
      notesTitle: t12(lang, 'Manufacturing & Quality Notes', 'İmalat ve Kalite Notları'),
    },
    pdf: {
      toolbarTitle: (count: number) => t12f(lang, '📑 Technical Drawing Portfolio ({count} Sheets)', '📑 Teknik Resim Portföyü ({count} Sayfa)', { count }),
      printButton: t12(lang, '🖨️ Print / Save Multi-Sheet PDF', '🖨️ Tümünü PDF Olarak Kaydet / Yazdır'),
      page: t12(lang, 'Sheet', 'Sayfa'),
    }
  };
}

export function extractManufacturingFormulas(parts: DesignPart[], lang: string = 'en'): ExtractedFormulaItem[] {
  const isTr = lang === 'tr';
  const list: ExtractedFormulaItem[] = [];

  for (const part of parts) {
    if (!part.visible) continue;
    if (part.manufacturingFormulas && part.manufacturingFormulas.length > 0) {
      for (const f of part.manufacturingFormulas) {
        let label = f.label;
        let formula = f.formula;
        let result = f.result;

        if (!isTr) {
          if (label.includes('Hatve')) label = 'Pitch Diameter (d)';
          else if (label.includes('Diş Üstü')) label = 'Tip Diameter (da)';
          else if (label.includes('Taban')) label = 'Root Diameter (df)';
          else if (label.includes('Helis')) label = 'Helix Angle (β)';
          else if (label.includes('Genişli')) label = 'Face Width (b)';
          else if (label.includes('Kavrama Oranı')) label = 'Contact Ratio (εα)';
          else if (label.includes('Lewis') || label.includes('Diş Dibi')) label = 'Tooth Bending Stress (σF)';
          else if (label.includes('Kutup Atalet')) label = 'Polar Moment (J)';
          else if (label.includes('Burulma Direnç')) label = 'Torsion Modulus (Wp)';
          else if (label.includes('Kama')) label = 'Keyway Pressure (p)';
          else if (label.includes('Eşdeğer Gerilme')) label = 'Equivalent Stress (σvM)';
          else if (label.includes('Dinamik Yük')) label = 'Dynamic Load (P)';
          else if (label.includes('L10 Anma')) label = 'Rating Life (L10)';
          else if (label.includes('Çalışma Saati')) label = 'Operating Life (L10h)';
          else if (label.includes('Statik Emniyet')) label = 'Static Safety (s0)';
          else if (label.includes('Gerilme Alanı')) label = 'Stress Area (As)';
          else if (label.includes('Ön Yük')) label = 'Preload (FM)';
          else if (label.includes('Sıkma Torku')) label = 'Tightening Torque (MA)';
          else if (label.includes('Emniyet Faktörü')) label = 'Safety Factor (SF)';
          else if (label.includes('Eğilme Mukavemet')) label = 'Section Modulus (Wx)';
          else if (label.includes('Maksimum Eğilme')) label = 'Max Bending Stress (σmax)';
          else if (label.includes('Sehim')) label = 'Max Deflection (fmax)';
          else if (label.includes('Burkulma')) label = 'Euler Buckling (Fcrit)';
          else if (label.includes('Kesit Alanı')) label = 'Cross-Section Area (A)';
          else if (label.includes('Hacmi')) label = 'Extrusion Volume (V)';
          else if (label.includes('Kütlesi')) label = 'Estimated Mass (m)';

          if (result.includes('Sağ Helis')) result = result.replace('Sağ Helis / RH', 'Right Hand (RH)').replace('Sağ Helis', 'Right Hand (RH)');
          if (result.includes('Sol Helis')) result = result.replace('Sol Helis / LH', 'Left Hand (LH)').replace('Sol Helis', 'Left Hand (LH)');
          if (result.includes('devir')) result = result.replace('devir', 'revs');
          if (result.includes('saat')) result = result.replace('saat', 'hours');
        } else {
          if (label.includes('Hatve Çapı')) label = 'Hatve Çapı (d)';
          else if (label.includes('Diş Üstü Çapı')) label = 'Diş Üstü Çapı (da)';
          else if (label.includes('Taban Dairesi')) label = 'Taban Çapı (df)';
          else if (label.includes('Helis Açısı')) label = 'Helis Açısı (β)';
          else if (label.includes('Diş Genişliği')) label = 'Diş Genişliği (b)';
          else if (label.includes('Kavrama Oranı')) label = 'Kavrama Oranı (εα)';
          else if (label.includes('Lewis')) label = 'Diş Dibi Gerilmesi (σF)';
        }

        if (formula.includes('√(ra1²-rb1²)')) {
          formula = 'εα = Contact Ratio';
        } else if (formula.includes('Ft / (b · m · Y_F)')) {
          formula = 'σF = Ft / (b · m · YF)';
        }

        list.push({
          partName: part.name || (t12(lang, 'Component', 'Bileşen')),
          label,
          formula,
          result,
          unit: f.unit,
          standard: f.standard || part.designStandard || 'ISO/DIN'
        });
      }
    }
  }
  return list;
}

export function extractFeatureSchedule(parts: DesignPart[], lang: string = 'en'): FeatureScheduleItem[] {
  const items: FeatureScheduleItem[] = [];
  let holeIdx = 1;
  let cutIdx = 1;

  for (const part of parts) {
    if (!part.visible) continue;
    const p = part.params || {};

    // 1. User-defined Holes (part.holes)
    if (part.holes && part.holes.length > 0) {
      for (const h of part.holes) {
        const std = ISO_METRIC_HOLES.find((s) => s.size === h.size);
        const nomDia = std ? std.nominalDiameter : (parseFloat(h.size.replace(/[^\d.]/g, '')) || 6);
        const pitch = std ? std.coarsePitch : 1.0;
        const tapDia = std ? std.tapDrillDiameter : (nomDia - pitch);
        const cbDia = std ? std.counterboreDiameter : (nomDia * 1.8);
        const cbDepth = std ? std.counterboreDepth : (nomDia);
        const csDia = std ? std.countersinkDiameter : (nomDia * 2.0);

        let typeLabel = t12(lang, 'Clearance Hole (H11)', 'Düz Geçme (Clearance)');
        let specStr = `Ø${std ? std.clearanceMedium : nomDia} mm (H11)`;

        if (h.type === 'counterbore') {
          typeLabel = t12(lang, 'Counterbore (DIN 912)', 'İmbus Havşa (DIN 912)');
          specStr = `Ø${std ? std.clearanceMedium : (nomDia + 0.6)} / C-Bore Ø${cbDia}x${cbDepth}mm`;
        } else if (h.type === 'tap') {
          typeLabel = t12(lang, 'Threaded Hole (Tap)', 'Dişli / Kılavuz (Tap)');
          specStr = `M${nomDia}x${pitch} (Drill Ø${tapDia}mm)`;
        } else if (h.type === 'countersink') {
          typeLabel = t12(lang, 'Countersink (DIN 7991)', '90° Konik Havşa (DIN 7991)');
          specStr = `Ø${std ? std.clearanceMedium : nomDia} / C-Sink Ø${csDia}x90°`;
        }

        const depthStr = h.isThroughAll !== false
          ? (t12(lang, 'Through All', 'Boydan Boya'))
          : `${h.depth || 15} mm (${t12(lang, 'Blind', 'Kör Delik')})`;

        items.push({
          tag: `H${holeIdx++}`,
          partName: part.name,
          partId: part.id,
          kind: 'hole',
          face: h.face || 'top',
          x: Math.round(h.x * 10) / 10,
          y: Math.round(h.y * 10) / 10,
          size: h.size,
          type: typeLabel,
          spec: specStr,
          depth: depthStr,
          diameter: nomDia,
          radius: Math.sqrt(h.x * h.x + h.y * h.y),
        });
      }
    }

    // 2. User-defined Surface Cuts / Pockets (part.cuts)
    if (part.cuts && part.cuts.length > 0) {
      for (const c of part.cuts) {
        let typeLabel = t12(lang, 'Rectangular Pocket', 'Dikdörtgen Havuz');
        let sizeStr = `${c.width || 30}x${c.length || 40} mm`;
        let specStr = t12f(lang, 'Milling Pocket ({width}x{len}mm)', 'Freze Havuzu ({width}x{len}mm)', { width: c.width || 30, len: c.length || 40 });

        if (c.type === 'circle') {
          typeLabel = t12(lang, 'Circular Pocket', 'Dairesel Havuz');
          sizeStr = `Ø${c.diameter || 25} mm`;
          specStr = t12f(lang, 'Bore Pocket (Ø{diameter}mm)', 'Silindirik Havuz (Ø{diameter}mm)', { diameter: c.diameter || 25 });
        } else if (c.type === 'slot') {
          typeLabel = t12(lang, 'Milling Slot', 'Freze Slot Kanalı');
          sizeStr = `${c.width || 10}x${c.length || 30} mm`;
          specStr = t12f(lang, 'Radius Slot ({width}x{len}mm)', 'Radyuslu Slot ({width}x{len}mm)', { width: c.width || 10, len: c.length || 30 });
        }

        const depthStr = c.isThroughAll
          ? (t12(lang, 'Through All', 'Boydan Boya'))
          : `${c.depth || 8} mm (${t12(lang, 'Depth', 'Derinlik')})`;

        items.push({
          tag: `C${cutIdx++}`,
          partName: part.name,
          partId: part.id,
          kind: 'cut',
          face: c.face || 'top',
          x: Math.round(c.x * 10) / 10,
          y: Math.round(c.y * 10) / 10,
          size: sizeStr,
          type: typeLabel,
          spec: specStr,
          depth: depthStr,
          radius: Math.sqrt(c.x * c.x + c.y * c.y),
        });
      }
    }

    // 3. Built-in bores and center holes from library shapes
    if (part.kind === 'tube') {
      const innerD = p.innerDiameter || 20;
      items.push({
        tag: `H${holeIdx++}`,
        partName: part.name,
        kind: 'bore',
        partId: part.id,
        face: 'top',
        x: 0,
        y: 0,
        size: `Ø${innerD}`,
        type: t12(lang, 'Tube Center Bore', 'İç Çap Deliği (Bore)'),
        spec: `Ø${innerD} mm ${t12(lang, 'Through Inner Bore', 'Boydan Boya İç Delik')}`,
        depth: t12(lang, 'Through All', 'Boydan Boya'),
        diameter: innerD,
        radius: 0,
      });
    } else if (part.kind === 'gear-blank') {
      const boreD = p.bore || p.boreDiameter || 12;
      const hasKey = p.hasKeyway !== false;
      const hasClampex = Boolean(p.conicalLock);
      items.push({
        tag: `H${holeIdx++}`,
        partName: part.name,
        kind: 'bore',
        partId: part.id,
        face: 'top',
        x: 0,
        y: 0,
        size: `Ø${boreD}`,
        type: hasClampex
          ? t12(lang, 'KTR CLAMPEX® Conical Clamping Bore (H7)', 'KTR CLAMPEX® Konik Kilit Yuvası (H7)')
          : hasKey
            ? t12(lang, 'Shaft Bore with DIN 6885-1 Keyway (H7)', 'DIN 6885-1 Kamalı Mil Deliği (H7)')
            : t12(lang, 'Center Shaft Bore (H7)', 'Mil Göbek Deliği (H7)'),
        spec: hasClampex
          ? `Ø${boreD} mm ${t12f(lang, 'KTR CLAMPEX® {model} (d={d}mm, TA={TA}Nm)', 'KTR CLAMPEX® {model} (Mil={d}mm, TA={TA}Nm)', { model: p.conicalLock.model, d: p.conicalLock.d, TA: p.conicalLock.TA })}`
          : `Ø${boreD} mm ${t12(lang, hasKey ? 'Shaft Fit Bore with DIN 6885 Keyway' : 'Shaft Fit Bore (H7)', hasKey ? 'DIN 6885 Kamalı Mil Geçme Deliği' : 'Mil Geçme Deliği (H7)')}`,
        depth: t12(lang, 'Through All', 'Boydan Boya'),
        diameter: boreD,
        radius: 0,
      });
    } else if (part.kind === 'pulley') {
      const boreD = p.innerDiameter || p.bore || 12;
      items.push({
        tag: `H${holeIdx++}`,
        partName: part.name,
        kind: 'bore',
        partId: part.id,
        face: 'top',
        x: 0,
        y: 0,
        size: `Ø${boreD}`,
        type: t12(lang, 'Pulley Shaft Bore (H7)', 'Kasnak Göbek Deliği'),
        spec: `Ø${boreD} mm ${t12(lang, 'Shaft Bore (H7)', 'Kasnak Mil Deliği (H7)')}`,
        depth: t12(lang, 'Through All', 'Boydan Boya'),
        diameter: boreD,
        radius: 0,
      });
    } else if (part.kind === 'bearing-race') {
      const innerD = p.innerDiameter || 20;
      items.push({
        tag: `H${holeIdx++}`,
        partName: part.name,
        kind: 'bore',
        partId: part.id,
        face: 'top',
        x: 0,
        y: 0,
        size: `Ø${innerD}`,
        type: t12(lang, 'Bearing Inner Bore (H6)', 'Rulman İç Bilezik Deliği'),
        spec: `Ø${innerD} mm ${t12(lang, 'Shaft Seat (H6)', 'Rulman Mil Yuvası (H6)')}`,
        depth: t12(lang, 'Through All', 'Boydan Boya'),
        diameter: innerD,
        radius: 0,
      });
    }
  }

  return items;
}

function getGeometryForPart(part: DesignPart): THREE.BufferGeometry {
  return createCustomGeometry(part);
}

function escapeXml(s: string): string {
  return (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Fits a single-line SVG label into `maxW` sheet units: shrinks the font down to `minSize`,
 * then truncates with an ellipsis. Width is estimated (0.58 em per glyph) since no DOM is available.
 */
export function fitSvgText(raw: string, maxW: number, size: number, minSize = size * 0.8): { text: string; size: number } {
  const CHAR_W = 0.58;
  const s = raw ?? '';
  if (s.length * CHAR_W * size <= maxW) return { text: escapeXml(s), size };
  const shrunk = maxW / (s.length * CHAR_W);
  if (shrunk >= minSize) return { text: escapeXml(s), size: Number(shrunk.toFixed(2)) };
  const maxChars = Math.max(1, Math.floor(maxW / (CHAR_W * minSize)) - 1);
  return { text: escapeXml(`${s.slice(0, maxChars).trimEnd()}…`), size: minSize };
}

/** ISO 5455 notation: 1:1, 1:2.5, 5:1 … */
export function formatDrawingScale(scale: number): string {
  if (!(scale > 0)) return '1:1';
  if (Math.abs(scale - 1) < 1e-9) return '1:1';
  if (scale > 1) return `${Number(scale.toFixed(2))}:1`;
  return `1:${Number((1 / scale).toFixed(2))}`;
}



/**
 * Generates an ISO Standard 2D Technical Drawing Sheet in SVG format containing:
 * - True 3D Polygon Projections for Front, Top, Right Side, and Isometric Views
 * - CAD Cel-Shaded Surfaces with Crisp Technical Linework
 * - Automatic Dimension Lines with Extension Witness Lines & Arrowheads
 * - Centerlines & Hole Markers
 * - Standard ISO 7200 Title Block (Antet)
 */
export function generateTechnicalDrawingSVG(
  target: DesignPart | DesignPart[],
  massProps: MassProperties,
  config: Partial<DrawingSheetConfig> = {}
): string {
  const rawParts: DesignPart[] = Array.isArray(target) ? target : [target];
  // ISO 128-30 / ISO 5456-2: the most informative view is the front view, a shaft lies with its axis
  // horizontal. Single-part sheets are re-oriented for drawing only (the model is not changed).
  const partsToDraw: DesignPart[] = rawParts.length === 1 && config.viewOrientation !== 'model'
    ? [orientPartForDrawing(rawParts[0])]
    : rawParts;
  const isAssembly = partsToDraw.length > 1;

  // Extract all 3D triangles from all parts in world / assembly coordinates
  interface Triangle3D {
    p0: [number, number, number];
    p1: [number, number, number];
    p2: [number, number, number];
    normal: [number, number, number];
    color: string;
    partId: string;
  }

  const triangles: Triangle3D[] = [];
  // One tessellation per part per sheet (balloons used to re-tessellate every BOM instance).
  const geomCache = new Map<string, THREE.BufferGeometry>();
  const geomFor = (part: DesignPart): THREE.BufferGeometry => {
    let g = geomCache.get(part.id);
    if (!g) { g = getGeometryForPart(part); geomCache.set(part.id, g); }
    return g;
  };
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  const totalParts = partsToDraw.length;
  // Dense assemblies keep the committed 12k/14k budget: every view now also runs hidden-line removal.
  const MAX_GLOBAL_TRIANGLES = totalParts > 2000 ? 12000 : totalParts > 150 ? 14000 : 40000;

  // In assemblies, sort parts by importance (bounding scale descending)
  // so major structural housings, covers, shafts, and gears get continuous geometry first
  const sortedParts = totalParts > 1
    ? [...partsToDraw].sort((a, b) => {
        const da = Math.hypot(a.scale?.x || 1, a.scale?.y || 1, a.scale?.z || 1);
        const db = Math.hypot(b.scale?.x || 1, b.scale?.y || 1, b.scale?.z || 1);
        return db - da;
      })
    : partsToDraw;

  for (const part of sortedParts) {
    if (!part.visible) continue;
    if (triangles.length >= MAX_GLOBAL_TRIANGLES) break;

    // Filter out micro-hardware if assembly is very dense (> 50 parts) to avoid ink blob clutter
    if (totalParts > 50) {
      const isFastener = (part.kind || '').includes('bolt') || (part.kind || '').includes('screw') || (part.kind || '').includes('nut') || (part.kind || '').includes('pin') || (part.kind || '').includes('washer');
      if (isFastener && triangles.length > 16000) {
        continue;
      }
    }

    const geom = geomFor(part);
    const posAttr = geom.attributes.position;
    if (!posAttr) continue;

    const index = geom.index;
    // CRITICAL: NEVER stride through triangles (triStep = 1 always) to preserve 2-manifold
    // mesh topology so shared edges cancel out and only true outer silhouette contours are drawn.
    const triStep = 1;

    const partPos = [part.position.x / 10, part.position.y / 10, part.position.z / 10];
    const partRot = [
      (part.rotation.x * Math.PI) / 180,
      (part.rotation.y * Math.PI) / 180,
      (part.rotation.z * Math.PI) / 180,
    ];
    const sx = part.scale?.x ?? 1;
    const sy = part.scale?.y ?? 1;
    const sz = part.scale?.z ?? 1;
    const euler = new THREE.Euler(partRot[0], partRot[1], partRot[2], 'XYZ');
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(partPos[0], partPos[1], partPos[2]),
      new THREE.Quaternion().setFromEuler(euler),
      new THREE.Vector3(sx, sy, sz)
    );

    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const normAttr = geom.attributes.normal;
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
    const attrN = new THREE.Vector3();
    const tmpN = new THREE.Vector3();

    // ISO 2203 conventional gear representation: the teeth are drawn as their tip cylinder (tip
    // circle continuous, pitch circle as a chain line added later). Every vertex of the toothed band
    // beyond the root circle is pushed radially onto the tip circle (part-local studio units).
    const gi = revolvedInfoOf(part)?.gear ? revolvedInfoOf(part) : null;
    const gc = gi && gi.gear ? {
      o: new THREE.Vector3(...gi.origin).multiplyScalar(0.1), a: new THREE.Vector3(...gi.axis),
      tip: gi.gear.tipR / 10, root: gi.gear.rootR / 10, t0: gi.gear.t0 / 10 - 1e-3, t1: gi.gear.t1 / 10 + 1e-3,
    } : null;
    const _rel = new THREE.Vector3(), _rad = new THREE.Vector3();
    const getVertex = (idx: number, dest: THREE.Vector3) => {
      dest.fromBufferAttribute(posAttr, idx);
      if (gc) {
        _rel.subVectors(dest, gc.o);
        const t = _rel.dot(gc.a);
        _rad.copy(_rel).addScaledVector(gc.a, -t);
        const rr = _rad.length();
        if (t >= gc.t0 && t <= gc.t1 && rr > gc.root - 0.002 && rr > 1e-9) dest.copy(gc.o).addScaledVector(gc.a, t).addScaledVector(_rad, gc.tip / rr);
      }
      dest.applyMatrix4(matrix);
      // Viewport units to mm (1 unit = 10mm)
      dest.multiplyScalar(10);

      if (dest.x < minX) minX = dest.x;
      if (dest.x > maxX) maxX = dest.x;
      if (dest.y < minY) minY = dest.y;
      if (dest.y > maxY) maxY = dest.y;
      if (dest.z < minZ) minZ = dest.z;
      if (dest.z > maxZ) maxZ = dest.z;
    };

    const count = index ? index.count : posAttr.count;
    for (let i = 0; i < count; i += 3 * triStep) {
      if (triangles.length >= MAX_GLOBAL_TRIANGLES) break;
      const i0 = index ? index.getX(i) : i;
      const i1 = index ? index.getX(i + 1) : i + 1;
      const i2 = index ? index.getX(i + 2) : i + 2;

      getVertex(i0, v0);
      getVertex(i1, v1);
      getVertex(i2, v2);

      const edge1 = new THREE.Vector3().subVectors(v1, v0);
      const edge2 = new THREE.Vector3().subVectors(v2, v0);
      const normal = new THREE.Vector3().crossVectors(edge1, edge2);
      // CSG output contains zero-area slivers: they carry no surface but create bogus edges.
      if (normal.lengthSq() < 1e-10 * Math.max(1, edge1.lengthSq() * edge2.lengthSq())) continue;
      normal.normalize();

      // ...and a few triangles with flipped winding. Trust the stored vertex normals for
      // orientation, otherwise a flipped bottom face counts as "facing up" and leaks lines.
      let flip = false;
      if (normAttr) {
        attrN.fromBufferAttribute(normAttr, i0)
          .add(tmpN.fromBufferAttribute(normAttr, i1))
          .add(tmpN.fromBufferAttribute(normAttr, i2))
          .applyMatrix3(normalMatrix);
        if (attrN.lengthSq() > 1e-6 && attrN.dot(normal) < 0) {
          normal.negate();
          flip = true;
        }
      }

      triangles.push({
        p0: [v0.x, v0.y, v0.z],
        p1: flip ? [v2.x, v2.y, v2.z] : [v1.x, v1.y, v1.z],
        p2: flip ? [v1.x, v1.y, v1.z] : [v2.x, v2.y, v2.z],
        normal: [normal.x, normal.y, normal.z],
        color: part.color || '#94a3b8',
        partId: part.id,
      });
    }
  }

  // Handle fallback if no vertices found
  if (minX === Infinity) {
    minX = -30; maxX = 30;
    minY = -20; maxY = 20;
    minZ = -15; maxZ = 15;
  }

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const centerZ = (minZ + maxZ) / 2;

  const dimW = Math.round(Math.max(0.1, maxX - minX) * 10) / 10;
  const dimH = Math.round(Math.max(0.1, maxY - minY) * 10) / 10;
  const dimD = Math.round(Math.max(0.1, maxZ - minZ) * 10) / 10;
  const lang = config.lang || 'en';
  const i18n = getDrawingI18n(lang);

  const defaultPartName = isAssembly
    ? `${i18n.titleBlock.assembly}: ${partsToDraw.length} ${i18n.titleBlock.partsSuffix}`
    : partsToDraw[0]?.name || i18n.titleBlock.partDetail;

  const brand = getReportBranding();
  const smTitle = isAssembly ? null : sheetMetalTitleInfo(partsToDraw[0]);
  const cfg: DrawingSheetConfig = {
    sheetSize: config.sheetSize || 'A3',
    scale: config.scale || 1,
    projection: config.projection || 'first-angle',
    projectName: config.projectName || 'ALU-CAD PROJECT',
    partName: config.partName || defaultPartName,
    // sheet-metal parts: material and thickness from the sheet data, no heat-treatment / coating defaults
    materialName: config.materialName || (isAssembly ? t12(i18n.lang, 'See BOM', 'Bkz. Malzeme Listesi') : smTitle ? `${smTitle.material}, t = ${smTitle.thickness} mm` : resolvePartMaterial(partsToDraw[0]).designation),
    massKg: massProps.massKg,
    // Settings → Reports & branding fills whatever the caller leaves empty.
    author: config.author || brand.designedBy,
    checker: config.checker || brand.checkedBy,
    approver: config.approver || brand.approvedBy,
    date: config.date || new Date().toISOString().split('T')[0],
    companyName: config.companyName || brand.companyName || 'ALUCALCULATOR CAD SYSTEMS',
    companySubtext: config.companySubtext || brand.companyLine || 'Precision Engineering & Manufacturing',
    logoDataUrl: config.logoDataUrl ?? brand.logoDataUrl,
    logoAspect: config.logoAspect ?? brand.logoAspect,
    drawingNumber: config.drawingNumber || peekDocumentNumber(brand),
    revision: config.revision || '01',
    tolerance: config.tolerance || 'ISO 2768-m',
    surfaceFinish: config.surfaceFinish || 'Ra 1.6 μm',
    heatTreatment: config.heatTreatment || (isAssembly || smTitle ? '-' : defaultProcessSpec(resolvePartMaterial(partsToDraw[0]), lang).heatTreatment),
    surfaceTreatment: config.surfaceTreatment || (isAssembly || smTitle ? '-' : defaultProcessSpec(resolvePartMaterial(partsToDraw[0]), lang).surfaceTreatment),
    geometricTolerance: config.geometricTolerance || 'ISO 1101',
    aiDetailed: config.aiDetailed || false,
    notes: config.notes && config.notes.length > 0 ? config.notes : i18n.notes.default,
    templateStyle: config.templateStyle || 'iso7200',
    colorTheme: config.colorTheme || 'classic',
    lang,
  };

  // ISO 216 sizes A4–A0 in either orientation (drawing/sheetFrame.ts); 1 sheet unit = 1/2.83 mm on paper.
  const sheetGeo = sheetGeometry(cfg.sheetSize, config.orientation ?? 'landscape');
  const sheetFrame = frameLayout(sheetGeo);
  const isA3 = cfg.sheetSize === 'A3';
  // A2, A1 and A0 share the large-sheet layout constants (they only gain free drawing area)
  const isA2 = cfg.sheetSize === 'A2' || cfg.sheetSize === 'A1' || cfg.sheetSize === 'A0';
  const sheetW = sheetGeo.W;
  const sheetH = sheetGeo.H;
  // ISO 5457 frame: 10 mm on the right, top and bottom (the 20 mm filing margin is on the left)
  const margin = +(10 * sheetGeo.unitsPerMm).toFixed(1);

  const isThemeBlueprint = cfg.colorTheme === 'blueprint';
  const isThemeDark = cfg.colorTheme === 'dark';

  const bgColor = isThemeBlueprint ? '#091833' : isThemeDark ? '#080c14' : '#ffffff';
  const primaryStroke = isThemeBlueprint ? '#38bdf8' : isThemeDark ? '#38bdf8' : '#0f172a';
  const secondaryStroke = isThemeBlueprint ? '#0284c7' : isThemeDark ? '#1e293b' : '#cbd5e1';
  const textPrimary = isThemeBlueprint ? '#f0f9ff' : isThemeDark ? '#f8fafc' : '#0f172a';
  const textSecondary = isThemeBlueprint ? '#7dd3fc' : isThemeDark ? '#94a3b8' : '#64748b';
  const antetBg = isThemeBlueprint ? '#040d1a' : isThemeDark ? '#020617' : '#ffffff';
  // paper sheets print centre lines black like every other line (ISO 128-2 has no colours); screen themes keep an accent
  const centerlineColor = isThemeBlueprint ? '#f43f5e' : isThemeDark ? '#f43f5e' : primaryStroke;

  // ISO 128-40: a section shows internal features — default on for parts with holes / bores / keyways
  const featureGroupsSingle = !isAssembly && partsToDraw[0] ? worldAxisGroups(partsToDraw[0]) : [];
  const psFeatures = (!isAssembly && Array.isArray((partsToDraw[0]?.partDoc as { features?: unknown[] } | undefined)?.features)
    ? (partsToDraw[0]!.partDoc as { features: Array<{ type: string; operation?: string; suppressed?: boolean }> }).features : []).filter((f) => !f.suppressed);
  const hasInternalPs = featureGroupsSingle.some((g) => g.kind === 'hole' || g.kind === 'bore') || psFeatures.some((f) => f.type === 'extrude' && f.operation === 'cut');
  const showSectionView = config.showSectionView ?? (isAssembly || isA2 || hasInternalPs);
  const showExplodedView = config.showExplodedView ?? (isAssembly && (isA2 || (config.explodeFactor && config.explodeFactor > 0)));
  const showBomTable = config.showBomTable ?? (isAssembly || isA2);
  const showBalloons = config.showBalloons ?? isAssembly;
  const showHiddenLines = config.showHiddenLines ?? !isAssembly;
  const explodeFactor = config.explodeFactor ?? 45;
  const isFirstAngle = cfg.projection !== 'third-angle';
  // ISO 5456-2: first-angle places the view from the LEFT on the right of the front view.
  const sideView: 'left' | 'right' = isFirstAngle ? 'left' : 'right';

  // Manufacturing dimensions (ISO 129-1) — single-part sheets only; assemblies keep overall sizes + BOM.
  const visibleParts = partsToDraw.filter((p) => p.visible);
  const mfgPart = !isAssembly && visibleParts.length === 1 ? visibleParts[0] : null;
  let mfgBox: LocalBox | undefined;
  const mfgSpec: PartManufacturingSpec | null = (() => {
    if (!mfgPart || config.showManufacturingDims === false) return null;
    const g = geomFor(mfgPart);
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox;
    const box = bb ? { min: [bb.min.x * 10, bb.min.y * 10, bb.min.z * 10] as V3, max: [bb.max.x * 10, bb.max.y * 10, bb.max.z * 10] as V3 } : undefined;
    mfgBox = box;
    try {
      return extractPartManufacturingSpec(mfgPart, lang, box, g);
    } catch {
      return null;
    }
  })();
  const hasMfgDims = !!mfgSpec && (mfgSpec.dims.length > 0 || mfgSpec.ordinates.length > 0 || mfgSpec.callouts.length > 0);
  // Room for up to three tiers of feature dimensions around each view.
  const dimBand = hasMfgDims ? 56 : 0;

  // Per-sheet manual edits (ISO 129-1 overrides) and the section plane A-A (ISO 128-3).
  const ov = config.overrides;
  const L12 = (en: string, tr: string) => t12(lang, en, tr);
  const unrotated = !!mfgPart && !mfgPart.rotation.x && !mfgPart.rotation.y && !mfgPart.rotation.z;
  // Default cutting plane x = c (world): shafts through the middle of the keyway, other parts through
  // the x position shared by the most hole / bore axes lying across X (ISO 128-40: the plane passes
  // through the features it is meant to show), else the centre.
  const autoSectionOffset = (): number => {
    const part = partsToDraw[0];
    if (isAssembly || !part) return 0;
    const shaftG = featureGroupsSingle.find((g) => g.kind === 'shaft');
    if (shaftG && Math.abs(shaftG.instances[0].axis[0]) > 0.99 && mfgSpec) {
      const kl = mfgSpec.dims.find((d) => /-key-l$/.test(d.id));
      if (kl) {
        const rot = part.rotation || { x: 0, y: 0, z: 0 };
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot.x * DEG, rot.y * DEG, rot.z * DEG, 'XYZ'));
        const wx = (v: V3) => new THREE.Vector3(...v).applyQuaternion(q).x + part.position.x;
        const v0 = kl.variants[0];
        return (wx(v0.a) + wx(v0.b)) / 2 - centerX;
      }
    }
    const xs = new Map<number, number>();
    for (const g of featureGroupsSingle) {
      if (g.kind !== 'hole' && g.kind !== 'bore') continue;
      for (const i of g.instances) if (Math.abs(i.axis[0]) < 0.01) { const k = Math.round(i.start[0] * 100) / 100; xs.set(k, (xs.get(k) || 0) + 1); }
    }
    let best: number | null = null, bestN = 0;
    for (const [x, n] of xs) if (n > bestN || (n === bestN && best !== null && Math.abs(x - centerX) < Math.abs(best - centerX))) { best = x; bestN = n; }
    return best === null ? 0 : best - centerX;
  };
  const sectionOffset = ov?.section?.offset ?? (mfgSpec && unrotated ? chooseSectionPlane(mfgSpec, mfgBox).offset : autoSectionOffset());
  // The model is drawn in world mm; for an unrotated part a local x offset is the same world offset.
  const sectionX = centerX + sectionOffset;
  const dimOv = (id: string) => ov?.dims?.[id];
  const dragAttr = (id: string) => {
    const o = dimOv(id);
    return o && (o.dx || o.dy) ? ` transform="translate(${(o.dx || 0).toFixed(1)} ${(o.dy || 0).toFixed(1)})"` : '';
  };
  const planById = new Map<string, DimensionPlanEntry>((ov?.plan?.entries || []).map((e) => [e.id, e]));
  const isHidden = (id: string) => !!dimOv(id)?.hidden || !!planById.get(id)?.hide;
  /** Overridden values are underlined so they are never mistaken for model values. */
  const ovMark = (overridden: boolean) => (overridden ? ' text-decoration="underline" data-overridden="1"' : '');

  // Sheet-metal part: flat pattern view + bend table from the engine result (ISO 128-3, DIN 6935).
  const flatFp = mfgPart ? flatPatternOfPart(mfgPart) : null;
  // Sheet 2/2 carries only the developed view; sheet 1 sends it there when asked or when it does not fit.
  const sheetRole: 'main' | 'flat' = config.sheetRole === 'flat' && flatFp ? 'flat' : 'main';
  const flatOn = ov?.sheetMetal?.flatOn ?? 'auto';
  let flatOnSecond = sheetRole === 'main' && !!flatFp && flatOn === 'second';
  let flatShown = !!flatFp && (sheetRole === 'flat' || (!isHidden('flat-view') && !flatOnSecond));
  let bendShown = !!flatFp && flatFp.bends.length > 0 && (sheetRole === 'flat' || (!isHidden('bend-table') && !flatOnSecond));

  // ── Sheet layout: orthographic group on the left, iso / tables in the right column ──
  const featureSchedule = extractFeatureSchedule(partsToDraw, lang);
  const uniqueFormulaCount = (() => {
    const seen = new Set<string>();
    for (const f of extractManufacturingFormulas(partsToDraw, lang)) {
      seen.add(`${f.partName}-${f.label}`);
      if (seen.size >= 6) break;
    }
    return seen.size;
  })();
  // Part sheets list up to 10 holes (ISO 129-1 tabular dimensioning); assembly sheets keep 5 rows.
  const holeRowsMax = isAssembly ? 5 : 10;
  const holeTblBlockH = featureSchedule.length > 0 ? 20 + Math.min(featureSchedule.length, holeRowsMax) * 15 + 16 : 0;
  const formulaTblBlockH = uniqueFormulaCount > 0 ? 20 + uniqueFormulaCount * 15 + 16 : 0;
  // the bend table replaces the legacy bend-data table on sheet-metal sheets
  const dataTblRows = mfgSpec?.table && !flatFp ? Math.min(mfgSpec.table.rows.length, 14) : 0;
  const dataTblBlockH = dataTblRows > 0 ? 18 + dataTblRows * 13 + 16 : 0;
  let bendTblBlockH = bendShown && flatFp ? bendTableHeight(flatFp) + 16 : 0;
  const bomMaxRows = isA2 ? 24 : isA3 ? 16 : 10;
  const bomRowCount = Math.min(extractAssemblyBom(partsToDraw, cfg.materialName).length, bomMaxRows);
  const bomBlockH = showBomTable && bomRowCount > 0 ? 14 + 22 + bomRowCount * 17 : 0;

  const titleBlockH = 132; // ISO 7200 block + approval row
  // ISO 7200 revision block stacked on the title block; everything above it moves up by its height
  const sheetPal = { primary: primaryStroke, secondary: secondaryStroke, text: textPrimary, text2: textSecondary, bg: antetBg };
  const revTable = config.revisions && config.revisions.length
    ? revisionTableSvg(config.revisions, sheetW - margin - 380, sheetH - margin - titleBlockH, 380, sheetPal, {
      rev: t12(lang, 'REV', 'REV'), date: t12(lang, 'DATE', 'TARİH'), desc: t12(lang, 'DESCRIPTION', 'AÇIKLAMA'), by: t12(lang, 'BY', 'YAPAN'),
    })
    : { svg: '', h: 0 };
  const titleStackH = titleBlockH + revTable.h;
  // A single part with no tables needs the right column only for the pictorial view: give the
  // orthographic group the room so it can be drawn at a larger ISO 5455 scale.
  const compactRight = !showBomTable && featureSchedule.length === 0 && uniqueFormulaCount === 0 && dataTblRows === 0 && !flatFp;
  // Portrait sheets (ISO 5457 A4 default): no right column — views span the width above the title block.
  const isPortrait = sheetH > sheetW;
  const rightColW = isPortrait ? 0 : showBomTable ? (isA2 ? 580 : 490) : compactRight ? (isA2 ? 400 : isA3 ? 300 : 240) : (isA2 ? 520 : isA3 ? 470 : 380);
  const orthoX0 = margin + 48 + dimBand;
  const orthoX1 = sheetW - margin - rightColW - 28;
  const orthoY0 = margin + 40 + dimBand;
  // general notes live below the views (portrait: notes sit on top of the title block stack)
  const notesTopY = isPortrait ? sheetH - margin - titleStackH - 86 : sheetH - margin - 85;
  const orthoY1 = isPortrait ? notesTopY - 14 : sheetH - margin - 100;
  const viewGap = (isA2 ? 72 : 56) + dimBand;

  // ISO 5455 preferred scales (+ 1:2.5 / 1:25 intermediates)
  // ISO 5455 preferred series plus the permitted 1:2.5 / 1:3 / 1:4 intermediates (and their decades).
  const STANDARD_SCALES = [50, 20, 10, 5, 2, 1, 0.5, 0.4, 1 / 3, 0.25, 0.2, 0.1, 0.05, 0.04, 1 / 30, 0.025, 0.02, 0.01, 0.005, 0.002, 0.001];
  const unitsPerMm = sheetGeo.unitsPerMm;
  const lowerRowMm = showSectionView ? Math.max(dimD, dimH) : dimD;
  const fitScale = Math.max(
    1e-4,
    Math.min(
      (orthoX1 - orthoX0 - viewGap) / Math.max(1, dimW + dimD),
      (orthoY1 - orthoY0 - viewGap) / Math.max(1, dimH + lowerRowMm),
    ),
  );
  const requestedScale = config.scale && config.scale > 0 ? config.scale : 0;
  const drawingScale = requestedScale && requestedScale * unitsPerMm <= fitScale * 1.02
    ? requestedScale
    : (STANDARD_SCALES.find((s) => s * unitsPerMm <= fitScale) ?? STANDARD_SCALES[STANDARD_SCALES.length - 1]);
  cfg.scale = drawingScale;
  const viewScale = drawingScale * unitsPerMm;
  // ISO 128-20 line group 0.5 (wide 0.5 mm, narrow 0.25 mm) and ISO 128-2 line elements with d = line
  // width: type 02 dashed 12d dash / 3d gap, type 04 long-dash-dot 24d / 3d / 0.5d dot / 3d (from memory,
  // unverified against the standard text). Lengths in sheet units at true paper size.
  const LINE = {
    wide: +(0.5 * unitsPerMm).toFixed(2),
    narrow: +(0.25 * unitsPerMm).toFixed(2),
    hidden: `${(3 * unitsPerMm).toFixed(1)},${(0.75 * unitsPerMm).toFixed(1)}`,
    chain: `${(6 * unitsPerMm).toFixed(1)},${(0.75 * unitsPerMm).toFixed(1)},${(0.125 * unitsPerMm).toFixed(2)},${(0.75 * unitsPerMm).toFixed(1)}`,
    /** centre lines run 3 mm past the outline (common practice; ISO 128-24 gives no fixed value) */
    centreOvershoot: 3 * unitsPerMm,
  };

  const sw = dimW * viewScale;
  const sh = dimH * viewScale;
  const sd = dimD * viewScale;
  const lowerRowPx = lowerRowMm * viewScale;
  const groupW = sw + viewGap + sd;
  const groupH = sh + viewGap + lowerRowPx;
  const groupX0 = orthoX0 + Math.max(0, (orthoX1 - orthoX0 - groupW) / 2);
  const groupY0 = orthoY0 + Math.max(0, (orthoY1 - orthoY0 - groupH) / 2);

  const frontX = groupX0 + sw / 2;
  const frontY = isFirstAngle ? groupY0 + sh / 2 : groupY0 + lowerRowPx + viewGap + sh / 2;
  const topX = frontX;
  // First angle: plan below the front view; third angle: plan above it.
  const topY = isFirstAngle ? groupY0 + sh + viewGap + lowerRowPx / 2 : groupY0 + lowerRowPx / 2;
  const rightX = groupX0 + sw + viewGap + sd / 2;
  const rightY = frontY;
  const secX = rightX;
  const secY = topY;

  // Isometric box: right column between BOM (top) and the table stack above the title block.
  const isoDirX = new THREE.Vector3(Math.cos(Math.PI / 4), 0, Math.sin(Math.PI / 4));
  const isoCorners: number[][] = [];
  for (const x of [minX, maxX]) for (const y of [minY, maxY]) for (const z of [minZ, maxZ]) isoCorners.push([x - centerX, y - centerY, z - centerZ]);
  const isoRX = 35.264 * (Math.PI / 180);
  let isoMinU = Infinity, isoMaxU = -Infinity, isoMinV = Infinity, isoMaxV = -Infinity;
  for (const [x, y, z] of isoCorners) {
    const u = x * isoDirX.x + z * isoDirX.z;
    const zy = -x * Math.sin(Math.PI / 4) + z * Math.cos(Math.PI / 4);
    const v = y * Math.cos(isoRX) - zy * Math.sin(isoRX);
    isoMinU = Math.min(isoMinU, u); isoMaxU = Math.max(isoMaxU, u);
    isoMinV = Math.min(isoMinV, v); isoMaxV = Math.max(isoMaxV, v);
  }
  const explodeGrowth = showExplodedView ? 1 + explodeFactor / 100 : 1;
  const isoW1 = Math.max(1, (isoMaxU - isoMinU) * explodeGrowth);
  const isoH1 = Math.max(1, (isoMaxV - isoMinV) * explodeGrowth);

  const colX0 = sheetW - margin - rightColW;
  const colBox = {
    x0: colX0, x1: sheetW - margin - 10,
    y0: (bomBlockH > 0 ? margin + 26 + bomBlockH + 26 : margin + 30),
    y1: sheetH - margin - titleStackH - holeTblBlockH - formulaTblBlockH - dataTblBlockH - bendTblBlockH - 22,
  };
  // Free quadrant of the orthographic group (no section view): below the side view (1st angle) / above it (3rd).
  const quadBox = {
    x0: rightX - sd / 2 - 10, x1: orthoX1 + 20,
    y0: isFirstAngle ? topY - lowerRowPx / 2 - 10 : orthoY0,
    y1: isFirstAngle ? orthoY1 : topY + lowerRowPx / 2 + 10,
  };
  const boxArea = (b: { x0: number; x1: number; y0: number; y1: number }) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0 - 30);
  const isoBox = (isPortrait || (!showSectionView && boxArea(quadBox) > boxArea(colBox) * 1.2)) ? quadBox : colBox;
  // the pictorial view is optional (ISO 128-30): leave it out when no free area can hold it legibly
  const isoRoom = boxArea(isoBox) > 120 * 120 && !(isPortrait && showSectionView);
  // Flat pattern takes the right column (or its lower part when the iso view lives there too).
  let flatBox: { x0: number; x1: number; y0: number; y1: number } | null = null;
  if (flatShown && flatFp && sheetRole === 'flat') {
    // sheet 2/2: the whole drawing area above the table stack
    flatBox = { x0: margin + 40, x1: sheetW - margin - 40, y0: margin + 36, y1: sheetH - margin - titleStackH - holeTblBlockH - formulaTblBlockH - dataTblBlockH - bendTblBlockH - 24 };
  } else if (flatShown && flatFp) {
    const split = colBox.y0 + (colBox.y1 - colBox.y0) * 0.42;
    const cand = isoBox !== colBox ? { ...colBox } : { x0: colBox.x0, x1: colBox.x1, y0: split + 6, y1: colBox.y1 };
    // auto: keep it on sheet 1 only when it reads at no less than 1/2.5 of the sheet scale
    const fits = flatOn === 'first' || (cand.y1 - cand.y0 >= 130
      && flatViewScale(flatFp, cand.x1 - cand.x0, cand.y1 - cand.y0, unitsPerMm, drawingScale, STANDARD_SCALES) >= drawingScale / 2.5 - 1e-9);
    if (fits) {
      flatBox = cand;
      if (isoBox === colBox) colBox.y1 = split - 6;
    } else {
      flatOnSecond = true;
      flatShown = false;
      if (bendShown) { colBox.y1 += bendTblBlockH; bendShown = false; bendTblBlockH = 0; }
    }
  }
  const isoBoxW = Math.max(80, isoBox.x1 - isoBox.x0);
  const isoBoxH = Math.max(80, isoBox.y1 - isoBox.y0 - 30);
  const isoViewScale = Math.min(viewScale * (isA2 ? 0.72 : 0.85), (isoBoxW * 0.82) / isoW1, (isoBoxH * 0.82) / isoH1);
  const isoX = (isoBox.x0 + isoBox.x1) / 2;
  const isoY = isoBox.y0 + 30 + isoBoxH / 2;
  // Title sits on the box top edge so balloons (kept inside the box) never cross it.
  const isoTitleY = -isoBoxH / 2 - 12;

  // Build Exploded Triangles for Exploded Assembly View (only when exploded view is active)
  const explodedTriangles: Triangle3D[] = [];
  const partExplodedOffsets = new Map<string, THREE.Vector3>();

  if (isAssembly && showExplodedView) {
    const f = explodeFactor / 100;
    partsToDraw.forEach((part, idx) => {
      if (!part.visible) return;
      const basePos = new THREE.Vector3(part.position.x, part.position.y, part.position.z);
      const dir = new THREE.Vector3(basePos.x - centerX, basePos.y - centerY, basePos.z - centerZ);
      let offset = new THREE.Vector3();
      if (dir.length() > 0.5) {
        offset = dir.normalize().multiplyScalar(Math.max(25, dir.length() * 1.8) * f);
      } else {
        offset = new THREE.Vector3(0, ((idx / Math.max(1, partsToDraw.length)) - 0.5) * 80 * f, 0);
      }
      partExplodedOffsets.set(part.id, offset);
    });

    for (const t of triangles) {
      const off = partExplodedOffsets.get(t.partId) || new THREE.Vector3(0, 0, 0);
      explodedTriangles.push({
        p0: [t.p0[0] + off.x, t.p0[1] + off.y, t.p0[2] + off.z],
        p1: [t.p1[0] + off.x, t.p1[1] + off.y, t.p1[2] + off.z],
        p2: [t.p2[0] + off.x, t.p2[1] + off.y, t.p2[2] + off.z],
        normal: t.normal,
        color: t.color,
        partId: t.partId,
      });
    }
  }

  const bomRows = extractAssemblyBom(partsToDraw, cfg.materialName);

  const isoRotX = 35.264 * (Math.PI / 180);
  const isoRotY = 45 * (Math.PI / 180);
  const cosX = Math.cos(isoRotX), sinX = Math.sin(isoRotX);
  const cosY = Math.cos(isoRotY), sinY = Math.sin(isoRotY);

  // Topological edge ids computed once and shared by every view (the exploded triangle list is
  // index-aligned with `triangles`), instead of rebuilding ~3 string keys per triangle per view.
  const triEdgeIds = new Int32Array(triangles.length * 3);
  {
    const ids = new Map<string, number>();
    const q = (v: number) => Math.round(v * 5);
    for (let i = 0; i < triangles.length; i++) {
      const t = triangles[i];
      const pts = [t.p0, t.p1, t.p2];
      for (let e = 0; e < 3; e++) {
        const pA = pts[e], pB = pts[(e + 1) % 3];
        const kA = `${q(pA[0])},${q(pA[1])},${q(pA[2])}`;
        const kB = `${q(pB[0])},${q(pB[1])},${q(pB[2])}`;
        const key = kA < kB ? `${kA}_${kB}` : `${kB}_${kA}`;
        let id = ids.get(key);
        if (id === undefined) { id = ids.size; ids.set(key, id); }
        triEdgeIds[i * 3 + e] = id;
      }
    }
  }

  // Parts not sectioned when the plane runs along their axis: fasteners, pins, keys and shafts
  // (ISO 128-44 convention for longitudinal sections, assembly drawings only).
  const modelSizeAll = Math.max(dimW, dimH, dimD, 1);
  const unsectionedParts = new Set<string>(!isAssembly ? [] : partsToDraw.filter((p) => {
    if (/bolt|screw|nut|washer|pin|rivet|stud|^key|parallel-key|dowel/i.test(p.kind || '')) return true;
    const g = worldAxisGroups(p).find((x) => x.kind === 'shaft');
    if (!g) return false;
    const i = g.instances[0];
    return Math.abs(i.axis[0]) < 0.01 && Math.abs(i.start[0] - sectionX) < g.r;
  }).map((p) => p.id));

  function projectView(
    viewType: 'front' | 'top' | 'right' | 'left' | 'iso' | 'exploded' | 'section-a',
    sunLightDir: THREE.Vector3,
    trisSource: Triangle3D[] = (viewType === 'exploded' ? explodedTriangles : triangles)
  ): string {
    const polys: Array<{ pts: string; fill: string; depth: number; area: number }> = [];
    const edgeMap = new Map<number, {
      x0: number; y0: number; z0: number;
      x1: number; y1: number; z1: number;
      a3: [number, number, number];
      b3: [number, number, number];
      norm1: THREE.Vector3;
      norm2?: THREE.Vector3;
      count: number;
      isCutEdge?: boolean;
    }>();
    const isPictorial = viewType === 'iso' || viewType === 'exploded';

    // Direction towards the observer; faces pointing away are culled so that
    // edges between front- and back-facing triangles become true silhouettes.
    const viewDir = viewType === 'front'
      ? new THREE.Vector3(0, 0, 1)
      : viewType === 'top'
        ? new THREE.Vector3(0, 1, 0)
        : viewType === 'right'
          ? new THREE.Vector3(1, 0, 0)
          : viewType === 'left' || viewType === 'section-a'
            ? new THREE.Vector3(-1, 0, 0)
            : new THREE.Vector3(-sinY * cosX, sinX, cosY * cosX).normalize();

    // Screen x/y in sheet units, third component = depth towards the observer (mm, larger = nearer).
    const projectVertex = (p: [number, number, number]): [number, number, number] => {
      if (viewType === 'front') {
        return [(p[0] - centerX) * viewScale, -(p[1] - centerY) * viewScale, p[2]];
      } else if (viewType === 'top') {
        return [(p[0] - centerX) * viewScale, (p[2] - centerZ) * viewScale, p[1]];
      } else if (viewType === 'right') {
        // Observer on +X looking towards -X: screen-right is -Z.
        return [-(p[2] - centerZ) * viewScale, -(p[1] - centerY) * viewScale, p[0]];
      } else if (viewType === 'left' || viewType === 'section-a') {
        // Observer on -X looking towards +X (also the A-A section viewing direction): screen-right is +Z.
        return [(p[2] - centerZ) * viewScale, -(p[1] - centerY) * viewScale, -p[0]];
      } else {
        // iso or exploded
        const rx = p[0] - centerX;
        const ry = p[1] - centerY;
        const rz = p[2] - centerZ;
        const x_y = rx * cosY + rz * sinY;
        const z_y = -rx * sinY + rz * cosY;
        const y_x = ry * cosX - z_y * sinX;
        const z_x = ry * sinX + z_y * cosX;
        return [x_y * isoViewScale, -y_x * isoViewScale, z_x];
      }
    };

    // ── Section A-A: exact clipping at the cutting plane (drawing/sectionCut.ts). Shafts, bolts, pins,
    // keys and similar parts cut along their axis stay unsectioned (ISO 128-44 convention, from
    // memory, unverified clause number): they are neither clipped nor hatched. ──
    let capLoops: Array<{ partId: string; segs: Seg2s[]; hatched: boolean; idx: number }> = [];
    if (viewType === 'section-a') {
      const whole: Triangle3D[] = [], toCut: Triangle3D[] = [];
      for (const t of trisSource) (unsectionedParts.has(t.partId) ? whole : toCut).push(t);
      const half = ov?.section?.half ? { zc: centerZ, side: 1 as const } : undefined;
      const r = clipForSection(toCut as SectionTri[], { x0: sectionX, half });
      trisSource = [...whole, ...(r.kept as Triangle3D[])];
      const tol = Math.max(0.01, modelSizeAll * 2e-5) * viewScale;
      let idx = 0;
      for (const p of partsToDraw) {
        const segs = r.cuts.get(p.id);
        if (!segs?.length) continue;
        const s2 = segs.map(([a, b]) => { const A = projectVertex(a), B = projectVertex(b); return [[A[0], A[1]], [B[0], B[1]]] as [[number, number], [number, number]]; });
        const clean = dedupeSegments(s2, tol);
        if (clean.length >= 3) capLoops.push({ partId: p.id, segs: clean, hatched: true, idx: idx++ });
      }
    }
    const inCap = (x: number, y: number) => capLoops.some((c) => insideSegments(c.segs, x, y));
    // edge ids of clipped triangles are not in triEdgeIds: key them by their quantized end points
    const localEdgeIds = new Map<string, number>();
    const localEdgeId = (a: [number, number, number], b: [number, number, number]) => {
      const q = (v: number) => Math.round(v * 200);
      const kA = `${q(a[0])},${q(a[1])},${q(a[2])}`, kB = `${q(b[0])},${q(b[1])},${q(b[2])}`;
      const key = kA < kB ? `${kA}_${kB}` : `${kB}_${kA}`;
      let id = localEdgeIds.get(key);
      if (id === undefined) { id = -1 - localEdgeIds.size; localEdgeIds.set(key, id); }
      return id;
    };
    // single parts can afford every fill triangle (no background holes); assemblies keep the budget
    const polyBudget = isAssembly ? 3200 : 12000;
    const polyStride = trisSource.length > polyBudget ? Math.ceil(trisSource.length / polyBudget) : 1;
    let triIndex = 0;
    // Front-facing triangles: kept for coplanar-chord rejection and the depth buffer.
    const keptTris: Triangle3D[] = [];
    const zTris: number[] = []; // x0,y0,z0, x1,y1,z1, x2,y2,z2 in projected space

    for (const tri of trisSource) {
      triIndex++;
      const norm = new THREE.Vector3(tri.normal[0], tri.normal[1], tri.normal[2]);

      if (norm.dot(viewDir) < -0.05) continue;
      keptTris.push(tri);

      const v0 = projectVertex(tri.p0);
      const v1 = projectVertex(tri.p1);
      const v2 = projectVertex(tri.p2);
      zTris.push(v0[0], v0[1], v0[2], v1[0], v1[1], v1[2], v2[0], v2[1], v2[2]);

      // the cut face itself is drawn from the welded cap loops (hatched polygons), not from triangles
      const isCutFace = false;

      // 2D screen-space triangle area
      const area2D = 0.5 * Math.abs((v1[0] - v0[0]) * (v2[1] - v0[1]) - (v2[0] - v0[0]) * (v1[1] - v0[1]));
      const isSubpixel = area2D < 0.4 && !isCutFace;

      // every visible triangle is a fill candidate; over budget the smallest ones are dropped after the
      // loop (dropping every n-th triangle left background spikes on dense sheet-metal meshes)
      if (!isSubpixel) {
        if (isCutFace || polyStride >= 1) {
          const lightDot = Math.max(0.15, norm.dot(sunLightDir));
          let fillColor = '#f1f5f9';

          if (isCutFace) {
            fillColor = 'url(#isoHatch45)';
          } else if (isThemeBlueprint) {
            const r = Math.round(11 + lightDot * 24);
            const g = Math.round(28 + lightDot * 52);
            const b = Math.round(62 + lightDot * 80);
            fillColor = `rgb(${r}, ${g}, ${b})`;
          } else if (isThemeDark) {
            const r = Math.round(14 + lightDot * 24);
            const g = Math.round(20 + lightDot * 32);
            const b = Math.round(32 + lightDot * 48);
            fillColor = `rgb(${r}, ${g}, ${b})`;
          } else {
            const shade = Math.round(245 - (1 - lightDot) * 45);
            fillColor = `rgb(${shade}, ${shade}, ${shade + 4})`;
          }

          // ISO 128 orthographic views are line drawings: the fill only paints the sheet colour (no shading)
          if (!isPictorial && !isCutFace) fillColor = bgColor;
          polys.push({
            pts: `${v0[0].toFixed(1)},${v0[1].toFixed(1)} ${v1[0].toFixed(1)},${v1[1].toFixed(1)} ${v2[0].toFixed(1)},${v2[1].toFixed(1)}`,
            fill: fillColor,
            depth: (v0[2] + v1[2] + v2[2]) / 3,
            area: isCutFace ? Infinity : area2D,
          });
        }
      }

      // Edge collector
      const addEdge = (edgeKey: number, pA: [number, number, number], pB: [number, number, number], va: [number, number, number], vb: [number, number, number]) => {

        const existing = edgeMap.get(edgeKey);
        if (existing) {
          existing.count += 1;
          existing.norm2 = norm;
        } else {
          edgeMap.set(edgeKey, {
            x0: va[0], y0: va[1], z0: va[2],
            x1: vb[0], y1: vb[1], z1: vb[2],
            a3: pA, b3: pB,
            norm1: norm,
            count: 1,
            isCutEdge: viewType === 'section-a' && Math.abs(pA[0] - sectionX) < 1e-4 && Math.abs(pB[0] - sectionX) < 1e-4
          });
        }
      };

      // Edges are collected even for sub-pixel / edge-on triangles: skipping them broke
      // edge pairing and turned shared edges into false silhouettes.
      if (viewType === 'section-a') {
        addEdge(localEdgeId(tri.p0, tri.p1), tri.p0, tri.p1, v0, v1);
        addEdge(localEdgeId(tri.p1, tri.p2), tri.p1, tri.p2, v1, v2);
        addEdge(localEdgeId(tri.p2, tri.p0), tri.p2, tri.p0, v2, v0);
      } else {
        const eBase = (triIndex - 1) * 3;
        addEdge(triEdgeIds[eBase], tri.p0, tri.p1, v0, v1);
        addEdge(triEdgeIds[eBase + 1], tri.p1, tri.p2, v1, v2);
        addEdge(triEdgeIds[eBase + 2], tri.p2, tri.p0, v2, v0);
      }
    }

    if (polys.length > polyBudget) {
      polys.sort((a, b) => b.area - a.area);
      polys.length = polyBudget;
    }
    polys.sort((a, b) => a.depth - b.depth);

    // Clean shaded polygons (stroke matches fill to eliminate internal triangle seams)
    const polysSvg = polys.map(p => `
      <polygon points="${p.pts}" fill="${p.fill}" stroke="${p.fill}" stroke-width="0.3" stroke-linejoin="round" />
    `).join('\n');

    // Section A-A cut faces: welded loops per part, hatched with explicit narrow lines (ISO 128-50),
    // outlined with the wide continuous line (ISO 128-20 type 01.2).
    let cutHatchSvg = '';
    if (viewType === 'section-a') {
      for (const c of capLoops) {
        // hatch spacing follows the area on paper (ISO 128-50), not the model size
        const areaMm2 = segmentsArea(c.segs) / (unitsPerMm * unitsPerMm);
        const st = hatchStyleFor(c.idx, areaMm2);
        const sp = st.spacingMm * unitsPerMm;
        const merged = mergeCollinearSegments(c.segs.map(([a, b]) => [a[0], a[1], b[0], b[1]] as Seg2));
        const d = merged.map(([x0, y0, x1, y1]) => `M${x0.toFixed(2)},${y0.toFixed(2)} L${x1.toFixed(2)},${y1.toFixed(2)}`).join(' ');
        if (c.hatched) {
          const hl = hatchSegments(c.segs, st.angle, sp);
          cutHatchSvg += `<g class="hatch" data-hatch-angle="${st.angle}" data-hatch-spacing="${st.spacingMm}">${hl.map(([x0, y0, x1, y1]) => `<line x1="${x0.toFixed(2)}" y1="${y0.toFixed(2)}" x2="${x1.toFixed(2)}" y2="${y1.toFixed(2)}" stroke="${primaryStroke}" stroke-width="${(LINE.narrow * 0.7).toFixed(2)}" />`).join('')}</g>`;
        }
        cutHatchSvg += `<path class="section-outline" data-part="${escapeXml(c.partId)}" data-layer="VISIBLE" d="${d}" fill="none" stroke="${primaryStroke}" stroke-width="${LINE.wide}" stroke-linecap="round" />`;
      }
    }

    // Silhouette & Sharp Mechanical Feature Edge Linework with adaptive budget
    const cutEdgeLines: string[] = [];
    const silhouetteLines: string[] = [];
    const featureLines: string[] = [];
    const wireLines: string[] = [];
    const hiddenLines: string[] = [];
    const showWire = config.showMeshWireframe === true;
    const drawHidden = showHiddenLines && (viewType === 'front' || viewType === 'top' || viewType === 'right' || viewType === 'left');

    // ── Coplanar-chord rejection ──
    // Tessellation chords and CSG T-junction seams lie inside one flat face: both sides of the
    // edge are covered by coplanar triangles. Real outlines have only one covered side.
    const modelSize = Math.max(dimW, dimH, dimD, 1);
    const planeTol = Math.max(0.02, modelSize * 2e-4);
    const nKey = (n: THREE.Vector3) => `${Math.round(n.x * 100)},${Math.round(n.y * 100)},${Math.round(n.z * 100)}`;
    const planeBuckets = new Map<string, number[]>();
    keptTris.forEach((t, idx) => {
      const n = new THREE.Vector3(t.normal[0], t.normal[1], t.normal[2]);
      const key = `${nKey(n)}|${Math.round(n.x * t.p0[0] + n.y * t.p0[1] + n.z * t.p0[2])}`;
      const bucket = planeBuckets.get(key);
      if (bucket) bucket.push(idx); else planeBuckets.set(key, [idx]);
    });
    const pointInTri = (q: THREE.Vector3, t: Triangle3D): boolean => {
      const ax = t.p0[0], ay = t.p0[1], az = t.p0[2];
      const v0x = t.p2[0] - ax, v0y = t.p2[1] - ay, v0z = t.p2[2] - az;
      const v1x = t.p1[0] - ax, v1y = t.p1[1] - ay, v1z = t.p1[2] - az;
      const v2x = q.x - ax, v2y = q.y - ay, v2z = q.z - az;
      const d00 = v0x * v0x + v0y * v0y + v0z * v0z;
      const d01 = v0x * v1x + v0y * v1y + v0z * v1z;
      const d02 = v0x * v2x + v0y * v2y + v0z * v2z;
      const d11 = v1x * v1x + v1y * v1y + v1z * v1z;
      const d12 = v1x * v2x + v1y * v2y + v1z * v2z;
      const denom = d00 * d11 - d01 * d01;
      if (Math.abs(denom) < 1e-12) return false;
      const u = (d11 * d02 - d01 * d12) / denom;
      const v = (d00 * d12 - d01 * d02) / denom;
      return u >= -1e-4 && v >= -1e-4 && u + v <= 1 + 1e-4;
    };
    // Each plane bucket gets a lazily built 2D grid (dominant normal axis dropped), so a large
    // flat face with thousands of triangles (gear faces, CSG plates) is not scanned linearly.
    interface PlaneGrid { ua: 0 | 1 | 2; va: 0 | 1 | 2; u0: number; v0: number; inv: number; nu: number; nv: number; cells: Map<number, number[]> }
    const planeGrids = new Map<string, PlaneGrid>();
    const gridFor = (key: string, bucket: number[], n: THREE.Vector3): PlaneGrid => {
      let g = planeGrids.get(key);
      if (g) return g;
      const an = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
      const drop = an[0] >= an[1] && an[0] >= an[2] ? 0 : an[1] >= an[2] ? 1 : 2;
      const ua = (drop === 0 ? 1 : 0) as 0 | 1 | 2;
      const va = (drop === 2 ? 1 : 2) as 0 | 1 | 2;
      let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
      for (const ti of bucket) {
        const t = keptTris[ti];
        for (const p of [t.p0, t.p1, t.p2]) {
          if (p[ua] < u0) u0 = p[ua];
          if (p[ua] > u1) u1 = p[ua];
          if (p[va] < v0) v0 = p[va];
          if (p[va] > v1) v1 = p[va];
        }
      }
      const side = Math.max(1, Math.ceil(Math.sqrt(bucket.length)));
      const inv = 1 / Math.max(1e-3, Math.max(u1 - u0, v1 - v0) / side);
      const nu = Math.max(1, Math.ceil((u1 - u0) * inv) + 1);
      const nv = Math.max(1, Math.ceil((v1 - v0) * inv) + 1);
      const cells = new Map<number, number[]>();
      for (const ti of bucket) {
        const t = keptTris[ti];
        const cu0 = Math.floor((Math.min(t.p0[ua], t.p1[ua], t.p2[ua]) - u0) * inv);
        const cu1 = Math.floor((Math.max(t.p0[ua], t.p1[ua], t.p2[ua]) - u0) * inv);
        const cv0 = Math.floor((Math.min(t.p0[va], t.p1[va], t.p2[va]) - v0) * inv);
        const cv1 = Math.floor((Math.max(t.p0[va], t.p1[va], t.p2[va]) - v0) * inv);
        for (let cu = cu0; cu <= cu1; cu++) {
          for (let cv = cv0; cv <= cv1; cv++) {
            const k = cv * nu + cu;
            const list = cells.get(k);
            if (list) list.push(ti); else cells.set(k, [ti]);
          }
        }
      }
      g = { ua, va, u0, v0, inv, nu, nv, cells };
      planeGrids.set(key, g);
      return g;
    };
    const coveredInPlane = (q: THREE.Vector3, n: THREE.Vector3): boolean => {
      const d = n.dot(q);
      const base = nKey(n);
      const dr = Math.round(d);
      const qa = [q.x, q.y, q.z];
      for (const dd of [dr, dr - 1, dr + 1]) {
        const key = `${base}|${dd}`;
        const bucket = planeBuckets.get(key);
        if (!bucket) continue;
        const g = gridFor(key, bucket, n);
        const cu = Math.floor((qa[g.ua] - g.u0) * g.inv);
        const cv = Math.floor((qa[g.va] - g.v0) * g.inv);
        if (cu < 0 || cv < 0 || cu >= g.nu || cv >= g.nv) continue;
        const cand = g.cells.get(cv * g.nu + cu);
        if (!cand) continue;
        for (const ti of cand) {
          const t = keptTris[ti];
          if (Math.abs(n.x * t.p0[0] + n.y * t.p0[1] + n.z * t.p0[2] - d) > planeTol) continue;
          if (pointInTri(q, t)) return true;
        }
      }
      return false;
    };
    const _m = new THREE.Vector3();
    const _dir = new THREE.Vector3();
    const _perp = new THREE.Vector3();
    const _q = new THREE.Vector3();
    const isInteriorChord = (a: [number, number, number], b: [number, number, number], n: THREE.Vector3): boolean => {
      _dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const len = _dir.length();
      if (len < 1e-6) return true;
      _perp.crossVectors(n, _dir).normalize();
      _m.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
      const eps = Math.max(0.01, Math.min(len * 0.05, modelSize * 4e-4));
      return coveredInPlane(_q.copy(_m).addScaledVector(_perp, eps), n)
        && coveredInPlane(_q.copy(_m).addScaledVector(_perp, -eps), n);
    };

    // ── Hidden-line removal with a software depth buffer ──
    let zbx0 = Infinity, zby0 = Infinity, zbx1 = -Infinity, zby1 = -Infinity;
    for (let i = 0; i < zTris.length; i += 3) {
      if (zTris[i] < zbx0) zbx0 = zTris[i];
      if (zTris[i] > zbx1) zbx1 = zTris[i];
      if (zTris[i + 1] < zby0) zby0 = zTris[i + 1];
      if (zTris[i + 1] > zby1) zby1 = zTris[i + 1];
    }
    // Coarser buffer for dense assemblies keeps a 500-part sheet interactive.
    const zTarget = totalParts > 150 ? 340 : totalParts > 50 ? 440 : 600;
    const zRes = zTris.length > 0 ? Math.min(1.5, zTarget / Math.max(1, zbx1 - zbx0, zby1 - zby0)) : 1;
    const zW = zTris.length > 0 ? Math.ceil((zbx1 - zbx0) * zRes) + 3 : 1;
    const zH = zTris.length > 0 ? Math.ceil((zby1 - zby0) * zRes) + 3 : 1;
    const zbuf = new Float32Array(zW * zH).fill(-Infinity);
    for (let i = 0; i < zTris.length; i += 9) {
      const x0 = (zTris[i] - zbx0) * zRes + 1, y0 = (zTris[i + 1] - zby0) * zRes + 1, z0 = zTris[i + 2];
      const x1 = (zTris[i + 3] - zbx0) * zRes + 1, y1 = (zTris[i + 4] - zby0) * zRes + 1, z1 = zTris[i + 5];
      const x2 = (zTris[i + 6] - zbx0) * zRes + 1, y2 = (zTris[i + 7] - zby0) * zRes + 1, z2 = zTris[i + 8];
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (Math.abs(area) < 1e-9) continue;
      const minPx = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
      const maxPx = Math.min(zW - 1, Math.ceil(Math.max(x0, x1, x2)));
      const minPy = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
      const maxPy = Math.min(zH - 1, Math.ceil(Math.max(y0, y1, y2)));
      // Barycentric weights are affine in (x, y). Per row, solve w0, w1, w2 >= 0 for the exact
      // pixel span instead of walking the bounding box (thin gear-face fan triangles have huge boxes).
      const inv = 1 / area;
      const dw0x = -(y2 - y1) * inv, dw1x = -(y0 - y2) * inv, dw2x = -(dw0x + dw1x);
      const tol = 1e-6;
      for (let py = minPy; py <= maxPy; py++) {
        const sy = py + 0.5;
        const sx0 = minPx + 0.5;
        const w0r = ((x1 - sx0) * (y2 - sy) - (x2 - sx0) * (y1 - sy)) * inv;
        const w1r = ((x2 - sx0) * (y0 - sy) - (x0 - sx0) * (y2 - sy)) * inv;
        const w2r = 1 - w0r - w1r;
        let lo = 0, hi = maxPx - minPx;
        if (dw0x > 1e-12) lo = Math.max(lo, Math.ceil((-tol - w0r) / dw0x));
        else if (dw0x < -1e-12) hi = Math.min(hi, Math.floor((-tol - w0r) / dw0x));
        else if (w0r < -tol) continue;
        if (dw1x > 1e-12) lo = Math.max(lo, Math.ceil((-tol - w1r) / dw1x));
        else if (dw1x < -1e-12) hi = Math.min(hi, Math.floor((-tol - w1r) / dw1x));
        else if (w1r < -tol) continue;
        if (dw2x > 1e-12) lo = Math.max(lo, Math.ceil((-tol - w2r) / dw2x));
        else if (dw2x < -1e-12) hi = Math.min(hi, Math.floor((-tol - w2r) / dw2x));
        else if (w2r < -tol) continue;
        if (lo > hi) continue;
        let w0 = w0r + dw0x * lo, w1 = w1r + dw1x * lo;
        let row = py * zW + minPx + lo;
        for (let k = lo; k <= hi; k++, row++, w0 += dw0x, w1 += dw1x) {
          const z = w0 * z0 + w1 * z1 + (1 - w0 - w1) * z2;
          if (z > zbuf[row]) zbuf[row] = z;
        }
      }
    }
    const zEps = Math.max(0.05, modelSize * 0.006);
    // A sample is visible when ANY pixel of its 3×3 neighbourhood is not covered by a nearer
    // surface — tolerant of the edge's own faces rasterizing around it.
    const isVisibleAt = (x: number, y: number, z: number): boolean => {
      // section: everything kept lies behind the cutting plane, so the cut face hides what is inside it
      if (capLoops.length && z < -sectionX - zEps && inCap(x, y)) return false;
      const cx = Math.floor((x - zbx0) * zRes + 1);
      const cy = Math.floor((y - zby0) * zRes + 1);
      if (cx < 1 || cy < 1 || cx >= zW - 1 || cy >= zH - 1) return true;
      const limit = z + zEps;
      for (let py = cy - 1; py <= cy + 1; py++) {
        const row = py * zW;
        if (zbuf[row + cx - 1] <= limit || zbuf[row + cx] <= limit || zbuf[row + cx + 1] <= limit) return true;
      }
      return false;
    };

    const visibleW = isPictorial ? +(0.35 * unitsPerMm).toFixed(2) : LINE.wide;
    const emitted = new Set<string>();
    const visSegs: Seg2[] = [];
    const hidSegs: Seg2[] = [];
    const pushWithHlr = (e: { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }, out: string[]) => {
      const dx = e.x1 - e.x0, dy = e.y1 - e.y0;
      const len = Math.hypot(dx, dy);
      if (len < 0.25) return;
      const n = Math.min(totalParts > 150 ? 8 : totalParts > 50 ? 16 : 32, Math.max(2, Math.ceil((len * zRes) / 2.5)));
      let runStart = 0;
      let runVis = isVisibleAt(e.x0 + dx * (0.5 / n), e.y0 + dy * (0.5 / n), e.z0 + (e.z1 - e.z0) * (0.5 / n));
      const flush = (tA: number, tB: number, vis: boolean) => {
        const ax = (e.x0 + dx * tA).toFixed(1), ay = (e.y0 + dy * tA).toFixed(1);
        const bx = (e.x0 + dx * tB).toFixed(1), by = (e.y0 + dy * tB).toFixed(1);
        // Edge-on faces project several 3D edges onto the same 2D segment — emit it once.
        const a = `${ax},${ay}`, b = `${bx},${by}`;
        const key = `${vis ? 'v' : 'h'}|${a < b ? `${a}|${b}` : `${b}|${a}`}`;
        if (emitted.has(key)) return;
        emitted.add(key);
        // collected as segments; collinear pieces are merged before drawing (no tessellation shows)
        if (vis) visSegs.push([+ax, +ay, +bx, +by]);
        else if (drawHidden) hidSegs.push([+ax, +ay, +bx, +by]);
        void out;
      };
      for (let k = 1; k < n; k++) {
        const t = (k + 0.5) / n;
        const vis = isVisibleAt(e.x0 + dx * t, e.y0 + dy * t, e.z0 + (e.z1 - e.z0) * t);
        if (vis !== runVis) {
          flush(runStart / n, k / n, runVis);
          runStart = k;
          runVis = vis;
        }
      }
      flush(runStart / n, 1, runVis);
    };

    // Unpaired mesh edges that continue smoothly into a collinear neighbour are tessellation
    // seams (CSG, folded sheet metal), not outlines: crease-angle rule (drawingEdgeCleanup.ts).
    const openEdges: OpenEdge[] = [];
    for (const [ekey, e] of edgeMap) if (e.count === 1 && !e.isCutEdge) openEdges.push({ key: ekey, a: e.a3, b: e.b3, n: [e.norm1.x, e.norm1.y, e.norm1.z] });
    const seamKeys = showWire ? new Set<number>() : smoothSeamKeys(openEdges, 0.85, Math.max(0.05, modelSize * 2e-4));

    for (const [ekey, edge] of edgeMap) {
      if (edge.count === 1 && seamKeys.has(ekey)) continue;
      // edges in the cutting plane are the cap outlines, drawn from the welded loops
      if (edge.isCutEdge) continue;

      // Silhouettes of curved faces lie where n·v changes sign between neighbouring facets. Facets kept
      // only by the culling tolerance (slightly back-facing) must not draw their own outline, and the
      // sign-change edge between two kept facets is the silhouette (approximation error = facet sagitta
      // r(1 − cos(π/n)) of the tessellation, ≈ 0.02 mm on a Ø10 hole at 32 segments).
      const d1 = edge.norm1.dot(viewDir);
      if (edge.count === 1) {
        if (!isPictorial && d1 < -1e-4 && !showWire) continue;
        // Silhouette (front/back face boundary) or open boundary — unless it is a chord inside a flat face.
        if (showWire || !isInteriorChord(edge.a3, edge.b3, edge.norm1)) {
          pushWithHlr(edge, silhouetteLines);
        }
      } else if (edge.norm2) {
        const dot = edge.norm1.dot(edge.norm2);
        const d2 = edge.norm2.dot(viewDir);
        if (!isPictorial && (d1 > 1e-4) !== (d2 > 1e-4) && Math.min(d1, d2) < -1e-4) {
          pushWithHlr(edge, silhouetteLines);
        } else if (dot < 0.85) {
          // Sharp dihedral feature edge (dihedral angle >= 32 deg)
          pushWithHlr(edge, featureLines);
        } else if (showWire) {
          wireLines.push(`<line x1="${edge.x0.toFixed(1)}" y1="${edge.y0.toFixed(1)}" x2="${edge.x1.toFixed(1)}" y2="${edge.y1.toFixed(1)}" stroke="${secondaryStroke}" stroke-width="0.35" stroke-opacity="0.35" />`);
        }
      }
    }

    // Circle substitution (single parts, orthographic end views): polygon segments of a tessellated
    // cylinder seen along its axis are replaced by the fitted circle, so a coarse STEP mesh draws true
    // circles (ISO 128 views show the nominal geometry; tolerance = chord sagitta of ≤ 30° segments).
    const circlesOut: string[] = [];
    if (!isPictorial && viewType !== 'section-a' && !isAssembly && partsToDraw[0]) {
      const p0 = partsToDraw[0];
      const info = revolvedInfoOf(p0);
      const axisG = info ? worldAxisGroups(p0).find((g) => g.featureId === 'rev-axis') : null;
      if (info && axisG && Math.abs(axisG.instances[0].axis[0] * viewDir.x + axisG.instances[0].axis[1] * viewDir.y + axisG.instances[0].axis[2] * viewDir.z) > 0.999) {
        const c = projectVertex(axisG.instances[0].start as [number, number, number]);
        const s0 = Math.abs(p0.scale?.x ?? 1);
        const radii = [...new Set([...info.cylinders.filter((cy) => cy.coverageDeg >= 300).map((cy) => cy.r), ...(info.gear ? [info.gear.tipR] : [])])]
          .filter((r) => !info.gear || r > info.gear.rootR + 0.5 || r < info.gear.rootR * 0.8)
          .map((r) => r * s0 * viewScale);
        for (const R of radii) {
          const tol = Math.max(0.6, R * (1 - Math.cos(Math.PI / 12)) + 0.3);
          const on = (x: number, y: number) => Math.abs(Math.hypot(x - c[0], y - c[1]) - R) < tol;
          let vis = 0, hid = 0;
          const take = (list: Seg2[], isVis: boolean) => {
            for (let i = list.length - 1; i >= 0; i--) {
              const [x0, y0, x1, y1] = list[i];
              const L = Math.hypot(x1 - x0, y1 - y0);
              if (L > R * 0.6 || !on(x0, y0) || !on(x1, y1) || !on((x0 + x1) / 2, (y0 + y1) / 2)) continue;
              if (isVis) vis += L; else hid += L;
              list.splice(i, 1);
            }
          };
          take(visSegs, true);
          take(hidSegs, false);
          if (vis + hid < Math.PI * R) continue;
          const isVis = vis >= hid;
          circlesOut.push(`<circle class="fitted-circle" data-layer="${isVis ? 'VISIBLE' : 'HIDDEN'}" cx="${c[0].toFixed(2)}" cy="${c[1].toFixed(2)}" r="${R.toFixed(2)}" fill="none" stroke="${primaryStroke}" stroke-width="${isVis ? visibleW : LINE.narrow}"${isVis ? '' : ` stroke-dasharray="${LINE.hidden}"`} />`);
        }
      }
    }
    if (circlesOut.length) silhouetteLines.push(...circlesOut);

    for (const [x0, y0, x1, y1] of mergeCollinearSegments(visSegs)) {
      silhouetteLines.push(`<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="${primaryStroke}" stroke-width="${visibleW}" stroke-linecap="round" />`);
    }
    for (const [x0, y0, x1, y1] of mergeCollinearSegments(hidSegs)) {
      hiddenLines.push(`<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="${primaryStroke}" stroke-width="${LINE.narrow}" stroke-dasharray="${LINE.hidden}" />`);
    }

    const MAX_EDGE_LINES = 4000;
    const finalEdgeLines: string[] = [
      // Hidden first so coincident visible outlines paint over them (ISO 128-2 precedence).
      ...hiddenLines.slice(0, 1200),
      ...cutEdgeLines,
      ...silhouetteLines.slice(0, 2500),
      ...featureLines.slice(0, Math.max(0, MAX_EDGE_LINES - cutEdgeLines.length - Math.min(2500, silhouetteLines.length))),
    ];
    if (showWire) {
      const remainingWireBudget = Math.max(0, MAX_EDGE_LINES - finalEdgeLines.length);
      finalEdgeLines.push(...wireLines.slice(0, remainingWireBudget));
    }

    // Exploded View Assembly Trail Lines
    let trailsSvg = '';
    if (viewType === 'exploded' && isAssembly) {
      const trailLines: string[] = [];
      partsToDraw.forEach(part => {
        const off = partExplodedOffsets.get(part.id);
        if (off && off.length() > 5) {
          const vAssembled = projectVertex([part.position.x, part.position.y, part.position.z]);
          const vExploded = projectVertex([part.position.x + off.x, part.position.y + off.y, part.position.z + off.z]);
          trailLines.push(`<line x1="${vAssembled[0].toFixed(1)}" y1="${vAssembled[1].toFixed(1)}" x2="${vExploded[0].toFixed(1)}" y2="${vExploded[1].toFixed(1)}" stroke="${secondaryStroke}" stroke-width="0.8" stroke-dasharray="4,4" />`);
        }
      });
      trailsSvg = trailLines.join('\n');
    }

    const hidCount = Math.min(1200, hiddenLines.length);
    return `<g data-layer="SHADING">${polysSvg}</g>\n<g data-layer="HATCH">${cutHatchSvg}</g>\n${trailsSvg}\n`
      + `<g data-layer="HIDDEN">${finalEdgeLines.slice(0, hidCount).join('\n')}</g>\n<g data-layer="VISIBLE">${finalEdgeLines.slice(hidCount).join('\n')}</g>`;
  }

  const sunDirFront = new THREE.Vector3(0.3, 0.5, 0.8).normalize();
  const sunDirTop = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
  const sunDirRight = new THREE.Vector3(0.8, 0.4, 0.3).normalize();
  const sunDirIso = new THREE.Vector3(0.6, 0.7, 0.5).normalize();

  const frontSvg = projectView('front', sunDirFront);
  const topSvg = projectView('top', sunDirTop);
  const rightSvg = projectView(sideView, sideView === 'left' ? new THREE.Vector3(-0.8, 0.4, 0.3).normalize() : sunDirRight);
  const isoSvg = projectView(showExplodedView ? 'exploded' : 'iso', sunDirIso);
  const secSvg = showSectionView ? projectView('section-a', new THREE.Vector3(-0.8, 0.4, 0.3).normalize()) : '';


  // Title Block (Antet)
  const projSym = projectionSymbolSvg(isFirstAngle ? "first-angle" : "third-angle", 14, { primary: primaryStroke, secondary: secondaryStroke, text: textPrimary, text2: textSecondary, bg: antetBg });
  const renderTitleBlock = (): string => {
    const bw = 380;
    const bh = titleBlockH;
    const bx = sheetW - margin - bw;
    const by = sheetH - margin - bh;

    const fitted = (raw: string, maxW: number, size: number, minSize: number, attrs: string, x: number, y: number) => {
      const f = fitSvgText(raw, maxW, size, minSize);
      return `<text x="${x}" y="${y}" font-size="${f.size}" ${attrs}>${f.text}</text>`;
    };
    const logoW = cfg.logoDataUrl ? Math.min(60, 18 * (cfg.logoAspect || 1)) + 6 : 0;
    const approvals: [string, string | undefined][] = [
      [i18n.titleBlock.author, cfg.author],
      [i18n.titleBlock.checker, cfg.checker],
      [i18n.titleBlock.approver, cfg.approver],
    ];
    const specRow = (label: string, value: string, y: number) => `
      <text x="198" y="${y}" font-size="6.8" font-weight="700" fill="${textSecondary}">${escapeXml(label)}</text>
      ${fitted(value || '-', 112, 7.5, 6, `font-weight="700" fill="${textPrimary}"`, 262, y)}`;

    return `
    <!-- ISO 7200 TITLE BLOCK -->
    <g data-layer="TITLE_BLOCK" transform="translate(${bx}, ${by})">
      <rect x="0" y="0" width="${bw}" height="${bh}" fill="${antetBg}" stroke="${primaryStroke}" stroke-width="${LINE.wide}" />
      <line x1="0" y1="24" x2="${bw}" y2="24" stroke="${primaryStroke}" stroke-width="1" />
      <line x1="0" y1="56" x2="190" y2="56" stroke="${primaryStroke}" stroke-width="0.8" />
      <line x1="0" y1="84" x2="${bw}" y2="84" stroke="${primaryStroke}" stroke-width="1" />
      <line x1="190" y1="24" x2="190" y2="110" stroke="${primaryStroke}" stroke-width="1" />
      <line x1="285" y1="84" x2="285" y2="110" stroke="${primaryStroke}" stroke-width="0.8" />

      <!-- Company (logo + name) and drawing number -->
      ${logoW > 0 ? `<image href="${cfg.logoDataUrl}" x="8" y="3" width="${logoW.toFixed(1)}" height="18" preserveAspectRatio="xMinYMid meet" />` : ''}
      ${fitted(cfg.companyName || '', (cfg.aiDetailed ? 160 : 250) - logoW, 10.5, 8, `font-weight="900" fill="${textPrimary}"`, 12 + logoW, 16)}
      ${cfg.aiDetailed ? `
      <rect x="178" y="6" width="108" height="13" rx="2" fill="none" stroke="${primaryStroke}" stroke-width="0.8" />
      <text x="232" y="15.5" text-anchor="middle" font-size="6.6" font-weight="800" fill="${primaryStroke}">${escapeXml(t12(i18n.lang, 'AI-ASSISTED SPEC', 'AI DESTEKLİ SPEK'))}</text>
      ` : ''}
      <text x="${bw - 10}" y="16" text-anchor="end" font-size="8.5" font-weight="700" fill="${textSecondary}">${escapeXml(cfg.drawingNumber || '')}</text>

      <!-- Project and part name -->
      ${fitted(`${i18n.titleBlock.project}: ${cfg.projectName}`, 170, 7.2, 6, `font-weight="700" fill="${textSecondary}"`, 10, 35)}
      ${fitted(cfg.partName, 172, 10, 6.8, `font-weight="700" fill="${textPrimary}"`, 10, 50)}
      <text x="10" y="66" font-size="6.8" font-weight="700" fill="${textSecondary}">${escapeXml(i18n.titleBlock.material)}</text>
      ${fitted(cfg.materialName, 172, 8.5, 6.4, `font-weight="700" fill="${textPrimary}"`, 10, 78)}

      <!-- Normative specification -->
      ${specRow(i18n.titleBlock.tolerance, cfg.tolerance || '', 37)}
      ${specRow(t12(i18n.lang, 'ROUGHNESS', 'PÜRÜZLÜLÜK'), cfg.surfaceFinish || 'Ra 1.6 μm', 50)}
      ${specRow(t12(i18n.lang, 'HEAT TREAT.', 'ISIL İŞLEM'), cfg.heatTreatment || '-', 63)}
      ${specRow(i18n.titleBlock.surface, cfg.surfaceTreatment || '-', 76)}

      <!-- Mass / scale / sheet / date / revision -->
      <text x="10" y="94" font-size="6.8" font-weight="700" fill="${textSecondary}">${escapeXml(i18n.titleBlock.weight)}</text>
      <text x="10" y="105" font-size="8.5" font-weight="700" fill="${textPrimary}">${cfg.massKg} kg (${massProps.massGrams} g)</text>
      <text x="198" y="96" font-size="7.5" fill="${textSecondary}">${escapeXml(i18n.titleBlock.scale)}: <tspan font-weight="700" fill="${textPrimary}">${formatDrawingScale(cfg.scale)}</tspan></text>
      <text x="292" y="96" font-size="7.5" fill="${textSecondary}">${escapeXml(i18n.titleBlock.size)}: <tspan font-weight="700" fill="${textPrimary}">${cfg.sheetSize}</tspan></text>
      <text x="198" y="106" font-size="7.5" fill="${textSecondary}">${escapeXml(i18n.titleBlock.date)}: ${cfg.date}</text>
      <text x="292" y="106" font-size="7.5" fill="${textSecondary}">${escapeXml(i18n.titleBlock.rev)}: ${escapeXml(cfg.revision || '')}</text>
      <!-- ISO 5456-2 projection method symbol -->
      <g class="projection-symbol" data-projection="${isFirstAngle ? 'first-angle' : 'third-angle'}" transform="translate(${(372 - projSym.w).toFixed(1)}, 90)">${projSym.svg}</g>

      <!-- Approval row (ISO 7200: drawn / checked / approved) -->
      <line x1="0" y1="110" x2="${bw}" y2="110" stroke="${primaryStroke}" stroke-width="1" />
      ${approvals.map(([label, name], i) => {
        const x = (bw / 3) * i;
        return `${i ? `<line x1="${x.toFixed(1)}" y1="110" x2="${x.toFixed(1)}" y2="${bh}" stroke="${primaryStroke}" stroke-width="0.8" />` : ''}
      <text x="${(x + 8).toFixed(1)}" y="119" font-size="6.4" font-weight="700" fill="${textSecondary}">${escapeXml(label)}</text>
      ${fitted(name || '—', bw / 3 - 16, 8, 6, `font-weight="700" fill="${textPrimary}"`, x + 8, 128.5)}`;
      }).join('')}
    </g>`;
  };


  function generateViewHoleAnnotations(viewType: 'top' | 'front' | 'right'): string {
    // Part sheets with feature callouts carry the hole data in the callouts and centre marks.
    if (mfgSpec && mfgSpec.callouts.length > 0) return '';
    const svgElements: string[] = [];
    // Feature coordinates are part-local (face plane). Place each one through the owning part's
    // rotation + position, and show it in the view its face actually looks at.
    const FACE_FRAME: Record<string, { n: [number, number, number]; at: (x: number, y: number) => [number, number, number] }> = {
      top: { n: [0, 1, 0], at: (x, y) => [x, 0, y] },
      bottom: { n: [0, -1, 0], at: (x, y) => [x, 0, y] },
      front: { n: [0, 0, 1], at: (x, y) => [x, y, 0] },
      back: { n: [0, 0, -1], at: (x, y) => [x, y, 0] },
      right: { n: [1, 0, 0], at: (x, y) => [0, y, x] },
      left: { n: [-1, 0, 0], at: (x, y) => [0, y, x] },
    };
    const placed: Array<{ f: FeatureScheduleItem; px: number; py: number }> = [];
    for (const f of featureSchedule) {
      const frame = FACE_FRAME[f.face] || FACE_FRAME.top;
      const part = partsToDraw.find((p) => p.id === f.partId);
      const rot = part?.rotation || { x: 0, y: 0, z: 0 };
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((rot.x * Math.PI) / 180, (rot.y * Math.PI) / 180, (rot.z * Math.PI) / 180, 'XYZ'));
      const n = new THREE.Vector3(...frame.n).applyQuaternion(q);
      const an = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
      const faceView = an[1] >= an[0] && an[1] >= an[2] ? 'top' : an[2] >= an[0] ? 'front' : 'right';
      if (faceView !== viewType) continue;
      const w = new THREE.Vector3(...frame.at(f.x, f.y))
        .multiply(new THREE.Vector3(part?.scale?.x ?? 1, part?.scale?.y ?? 1, part?.scale?.z ?? 1))
        .applyQuaternion(q)
        .add(new THREE.Vector3(part?.position.x ?? centerX, part?.position.y ?? centerY, part?.position.z ?? centerZ));
      const dx = w.x - centerX, dy = w.y - centerY, dz = w.z - centerZ;
      if (viewType === 'top') placed.push({ f, px: dx * viewScale, py: dz * viewScale });
      else if (viewType === 'front') placed.push({ f, px: dx * viewScale, py: -dy * viewScale });
      else placed.push({ f, px: (sideView === 'right' ? -dz : dz) * viewScale, py: -dy * viewScale });
    }

    if (placed.length === 0) return '';

    for (const { f, px, py } of placed) {

      const nomDia = f.diameter || 6;
      const rPx = Math.max(2.5, (nomDia / 2) * viewScale);
      const tagColor = f.kind === 'cut' ? '#fb7185' : '#38bdf8';

      svgElements.push(`
        <g transform="translate(${px.toFixed(1)}, ${py.toFixed(1)})">
          <line x1="${(-rPx - 3).toFixed(1)}" y1="0" x2="${(rPx + 3).toFixed(1)}" y2="0" stroke="${centerlineColor}" stroke-width="0.7" />
          <line x1="0" y1="${(-rPx - 3).toFixed(1)}" x2="0" y2="${(rPx + 3).toFixed(1)}" stroke="${centerlineColor}" stroke-width="0.7" />
          <circle cx="0" cy="0" r="${rPx.toFixed(1)}" fill="none" stroke="${tagColor}" stroke-width="1.1" />
          <line x1="${(rPx * 0.7).toFixed(1)}" y1="${(-rPx * 0.7).toFixed(1)}" x2="${(rPx + 10).toFixed(1)}" y2="${(-rPx - 10).toFixed(1)}" stroke="${secondaryStroke}" stroke-width="0.7" />
          <rect x="${(rPx + 10).toFixed(1)}" y="${(-rPx - 17).toFixed(1)}" width="18" height="12" rx="3" fill="${antetBg}" stroke="${tagColor}" stroke-width="0.9" />
          <text x="${(rPx + 19).toFixed(1)}" y="${(-rPx - 8).toFixed(1)}" text-anchor="middle" font-size="7.5" font-weight="900" fill="${tagColor}">${f.tag}</text>
        </g>
      `);
    }

    return svgElements.join('\n');
  }

  function generateViewGearAnnotations(viewType: 'top' | 'front' | 'right' | 'section-a'): string {
    const gearParts = partsToDraw.filter(p => p.visible && p.kind === 'gear-blank');
    if (gearParts.length === 0) return '';

    const svgElements: string[] = [];

    for (const part of gearParts) {
      const p = part.params || {};
      const m = Number(p.module) || 2;
      const z = Number(p.teeth) || 20;
      const beta = Number(p.helixAngle) || 0;
      const x = Number(p.profileShift) || 0;
      const bore = Number(p.bore || p.boreDiameter || 0);
      const faceW = Number(p.depth) || 40;
      const cosBeta = Math.max(0.01, Math.cos((beta * Math.PI) / 180));
      const mt = m / cosBeta;
      const d = z * mt;
      const da = Number(p.tipDiameter) || (d + 2 * m * (1 + x));
      const df = Number(p.rootDiameter) || (d - 2 * m * (1.25 - x));
      const hasKeyway = p.hasKeyway !== false;
      const conicalLock = p.conicalLock;

      const px = part.position.x;
      const py = part.position.y;
      const pz = part.position.z;
      // The gear blank is modelled around its local Y axis (finishAxialSolid); rotate it into world space and
      // classify each view (face view = axis along the line of sight, elevation = axis in the
      // drawing plane). Previously only rotation.x ∈ {0, 90} was handled, so gears turned about
      // Y got a pitch circle drawn over their side elevation.
      const rot = part.rotation || { x: 0, y: 0, z: 0 };
      const axisW = new THREE.Vector3(0, 1, 0).applyEuler(
        new THREE.Euler((rot.x * Math.PI) / 180, (rot.y * Math.PI) / 180, (rot.z * Math.PI) / 180, 'XYZ'),
      );
      const screenOf = (wx: number, wy: number, wz: number): [number, number] => {
        if (viewType === 'front') return [wx, -wy];
        if (viewType === 'top') return [wx, wz];
        if (viewType === 'right' && sideView === 'right') return [-wz, -wy];
        return [wz, -wy]; // left side view and the A-A section look towards +X
      };
      const lineOfSight = viewType === 'front' ? new THREE.Vector3(0, 0, 1)
        : viewType === 'top' ? new THREE.Vector3(0, 1, 0)
          : new THREE.Vector3(1, 0, 0);
      const axialDot = Math.abs(axisW.dot(lineOfSight));
      const isAxialFaceView = axialDot > 0.9;
      const isSideElevationView = axialDot < 0.1;
      const [centerSx, centerSy] = screenOf(px - centerX, py - centerY, pz - centerZ);
      const [axisSx, axisSy] = screenOf(axisW.x, axisW.y, axisW.z);

      if (isAxialFaceView) {
        const cx = centerSx * viewScale;
        const cy = centerSy * viewScale;

        const rp = (d / 2) * viewScale;
        const rf = (df / 2) * viewScale;
        const ra = (da / 2) * viewScale;

        // 1. ISO 2203 Pitch Circle (Dash-dot centerline style)
        svgElements.push(`
          <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rp.toFixed(1)}" fill="none" stroke="${centerlineColor}" stroke-width="0.95" stroke-dasharray="10,3,2,3" />
        `);

        // 2. ISO 2203 Root Circle (Thin reference circle)
        svgElements.push(`
          <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rf.toFixed(1)}" fill="none" stroke="${secondaryStroke}" stroke-width="0.6" stroke-dasharray="4,4" />
        `);

        // 3. Center Cross-hairs extending beyond tip circle
        const cExt = ra + 14;
        svgElements.push(`
          <line x1="${(cx - cExt).toFixed(1)}" y1="${cy.toFixed(1)}" x2="${(cx + cExt).toFixed(1)}" y2="${cy.toFixed(1)}" stroke="${centerlineColor}" stroke-width="0.8" stroke-dasharray="12,3,2,3" />
          <line x1="${cx.toFixed(1)}" y1="${(cy - cExt).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(cy + cExt).toFixed(1)}" stroke="${centerlineColor}" stroke-width="0.8" stroke-dasharray="12,3,2,3" />
        `);

        // 4. Conical Lock detail if present
        if (conicalLock) {
          const rShaft = (conicalLock.d / 2) * viewScale;
          const rBore = (conicalLock.D / 2) * viewScale;
          const rScrewCircle = ((conicalLock.d + conicalLock.D) / 4) * viewScale;
          svgElements.push(`
            <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rShaft.toFixed(1)}" fill="none" stroke="${secondaryStroke}" stroke-width="1.0" />
            <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rBore.toFixed(1)}" fill="none" stroke="${primaryStroke}" stroke-width="1.2" />
            <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rScrewCircle.toFixed(1)}" fill="none" stroke="${centerlineColor}" stroke-width="0.65" stroke-dasharray="6,2,1,2" />
          `);
        }

        // 5. ISO 2203 Gear Callout — part drawings only; on assembly sheets the BOM carries the
        // gear data and the callouts were printed across neighbouring components.
        if (!isAssembly) svgElements.push(`
          <text x="${cx.toFixed(1)}" y="${(cy - ra - 7).toFixed(1)}" text-anchor="middle" font-size="8.5" font-weight="900" fill="${primaryStroke}">
            mn=${m} z=${z} d=Ø${d.toFixed(1)} da=Ø${da.toFixed(1)}${conicalLock ? ` [KTR CLAMPEX® ${conicalLock.model}]` : (hasKeyway ? ' [DIN 6885-1]' : '')}
          </text>
        `);
      } else if (isSideElevationView) {
        // Elevation view: draw ISO 2203 pitch cylinder lines (two dash-dot lines)
        const cx = centerSx * viewScale;
        const cy = centerSy * viewScale;
        const axisIsHorizontal = Math.abs(axisSx) >= Math.abs(axisSy);

        const rp = (d / 2) * viewScale;
        const rf = (df / 2) * viewScale;
        const halfW = (faceW / 2) * viewScale;

        if (axisIsHorizontal) {
          svgElements.push(`
            <line x1="${(cx - halfW - 4).toFixed(1)}" y1="${(cy - rp).toFixed(1)}" x2="${(cx + halfW + 4).toFixed(1)}" y2="${(cy - rp).toFixed(1)}" stroke="${centerlineColor}" stroke-width="0.8" stroke-dasharray="10,3,2,3" />
            <line x1="${(cx - halfW - 4).toFixed(1)}" y1="${(cy + rp).toFixed(1)}" x2="${(cx + halfW + 4).toFixed(1)}" y2="${(cy + rp).toFixed(1)}" stroke="${centerlineColor}" stroke-width="0.8" stroke-dasharray="10,3,2,3" />
            <line x1="${(cx - halfW - 4).toFixed(1)}" y1="${(cy - rf).toFixed(1)}" x2="${(cx + halfW + 4).toFixed(1)}" y2="${(cy - rf).toFixed(1)}" stroke="${secondaryStroke}" stroke-width="0.6" stroke-dasharray="4,4" />
            <line x1="${(cx - halfW - 4).toFixed(1)}" y1="${(cy + rf).toFixed(1)}" x2="${(cx + halfW + 4).toFixed(1)}" y2="${(cy + rf).toFixed(1)}" stroke="${secondaryStroke}" stroke-width="0.6" stroke-dasharray="4,4" />
          `);
        } else {
          svgElements.push(`
            <line x1="${(cx - rp).toFixed(1)}" y1="${(cy - halfW - 4).toFixed(1)}" x2="${(cx - rp).toFixed(1)}" y2="${(cy + halfW + 4).toFixed(1)}" stroke="${centerlineColor}" stroke-width="0.8" stroke-dasharray="10,3,2,3" />
            <line x1="${(cx + rp).toFixed(1)}" y1="${(cy - halfW - 4).toFixed(1)}" x2="${(cx + rp).toFixed(1)}" y2="${(cy + halfW + 4).toFixed(1)}" stroke="${centerlineColor}" stroke-width="0.8" stroke-dasharray="10,3,2,3" />
            <line x1="${(cx - rf).toFixed(1)}" y1="${(cy - halfW - 4).toFixed(1)}" x2="${(cx - rf).toFixed(1)}" y2="${(cy + halfW + 4).toFixed(1)}" stroke="${secondaryStroke}" stroke-width="0.6" stroke-dasharray="4,4" />
            <line x1="${(cx + rf).toFixed(1)}" y1="${(cy - halfW - 4).toFixed(1)}" x2="${(cx + rf).toFixed(1)}" y2="${(cy + halfW + 4).toFixed(1)}" stroke="${secondaryStroke}" stroke-width="0.6" stroke-dasharray="4,4" />
          `);
        }
      }
    }

    return svgElements.join('\n');
  }

  // ── Centre lines and centre marks from the feature tree (ISO 128-2 type 04.1, long-dash-dot narrow;
  // ISO 128-24 / ISO 129-1: every hole, boss and shaft axis, pitch circles of circular patterns).
  // They replace the old bounding-box crosses, which marked symmetry the part did not have. ──
  type CenterView = 'front' | 'top' | 'side' | 'section';
  const axisGroupsWorld: AxisGroup[] = partsToDraw.filter((p) => p.visible !== false).flatMap((p) => worldAxisGroups(p));
  const hasFeatureAxes = axisGroupsWorld.length > 0;
  const centerLinesSvg = (view: CenterView): string => {
    if (!hasFeatureAxes) return '';
    const los: V3 = view === 'front' ? [0, 0, 1] : view === 'top' ? [0, 1, 0] : [1, 0, 0];
    const scr = (w: V3): [number, number] => {
      const dx = w[0] - centerX, dy = w[1] - centerY, dz = w[2] - centerZ;
      if (view === 'front') return [dx * viewScale, -dy * viewScale];
      if (view === 'top') return [dx * viewScale, dz * viewScale];
      if (view === 'side' && sideView === 'right') return [-dz * viewScale, -dy * viewScale];
      return [dz * viewScale, -dy * viewScale];
    };
    const ext = LINE.centreOvershoot;
    const out: string[] = [];
    const seen = new Set<string>();
    const seg = (a: [number, number], b: [number, number]) => {
      const k = [a, b].map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).sort().join('|');
      if (seen.has(k)) return;
      seen.add(k);
      out.push(`<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${centerlineColor}" stroke-width="${LINE.narrow}" stroke-dasharray="${LINE.chain}" />`);
    };
    // part extent along an axis through a point (world mm), for revolve / shaft axes without a length
    const spanAlong = (s: V3, a: V3): [number, number] => {
      let t0 = Infinity, t1 = -Infinity;
      for (const x of [minX, maxX]) for (const y of [minY, maxY]) for (const z of [minZ, maxZ]) {
        const t = (x - s[0]) * a[0] + (y - s[1]) * a[1] + (z - s[2]) * a[2];
        t0 = Math.min(t0, t); t1 = Math.max(t1, t);
      }
      return [t0, t1];
    };
    for (const g of axisGroupsWorld) {
      for (const inst of g.instances) {
        const a = inst.axis;
        const d = Math.abs(a[0] * los[0] + a[1] * los[1] + a[2] * los[2]);
        // section A-A shows only what lies behind the cutting plane
        if (view === 'section' && Math.max(inst.start[0], inst.start[0] + a[0] * inst.length) + inst.r < sectionX - 0.01) continue;
        if (d > 0.99) {
          const [x, y] = scr(inst.start);
          const e = (inst.r > 0 ? inst.r * viewScale : 2.5 * unitsPerMm) + ext;
          seg([x - e, y], [x + e, y]);
          seg([x, y - e], [x, y + e]);
        } else if (d < 0.01) {
          const [t0, t1] = inst.length > 0 ? [0, inst.length] : spanAlong(inst.start, a);
          const pA = scr([inst.start[0] + a[0] * t0, inst.start[1] + a[1] * t0, inst.start[2] + a[2] * t0]);
          const pB = scr([inst.start[0] + a[0] * t1, inst.start[1] + a[1] * t1, inst.start[2] + a[2] * t1]);
          const L = Math.hypot(pB[0] - pA[0], pB[1] - pA[1]) || 1;
          const ux = (pB[0] - pA[0]) / L, uy = (pB[1] - pA[1]) / L;
          seg([pA[0] - ux * ext, pA[1] - uy * ext], [pB[0] + ux * ext, pB[1] + uy * ext]);
        }
      }
      if (g.pcd && view !== 'section') {
        const k = g.pcd.axis;
        if (Math.abs(k[0] * los[0] + k[1] * los[1] + k[2] * los[2]) > 0.99) {
          const [x, y] = scr(g.pcd.centre);
          const key = `pcd|${x.toFixed(1)},${y.toFixed(1)},${g.pcd.d.toFixed(2)}`;
          if (!seen.has(key)) {
            seen.add(key);
            out.push(`<circle class="pcd" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${((g.pcd.d / 2) * viewScale).toFixed(1)}" fill="none" stroke="${centerlineColor}" stroke-width="${LINE.narrow}" stroke-dasharray="${LINE.chain}" />`);
          }
        }
      }
    }
    // ISO 2203: pitch circle / pitch lines as chain lines, root circle thin continuous (end view only)
    const thin: string[] = [];
    for (const p of partsToDraw) {
      const gInfo = p.visible === false ? null : revolvedInfoOf(p);
      if (!gInfo?.gear) continue;
      const gw = worldAxisGroups(p).find((x) => x.featureId === 'rev-axis');
      if (!gw) continue;
      const ins = gw.instances[0];
      const s0 = Math.abs(p.scale?.x ?? 1);
      const rp = (gInfo.gear.module * gInfo.gear.z) / 2 * s0, rf = gInfo.gear.rootR * s0;
      const a = ins.axis;
      const d = Math.abs(a[0] * los[0] + a[1] * los[1] + a[2] * los[2]);
      const tm = (gInfo.gear.t0 + gInfo.gear.t1) / 2 - gInfo.tMin;
      const cW: V3 = [ins.start[0] + a[0] * tm * s0, ins.start[1] + a[1] * tm * s0, ins.start[2] + a[2] * tm * s0];
      const [cx, cy] = scr(cW);
      if (d > 0.99) {
        out.push(`<circle class="pitch-circle" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(rp * viewScale).toFixed(1)}" fill="none" stroke="${centerlineColor}" stroke-width="${LINE.narrow}" stroke-dasharray="${LINE.chain}" />`);
        thin.push(`<circle class="root-circle" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(rf * viewScale).toFixed(1)}" fill="none" stroke="${primaryStroke}" stroke-width="${LINE.narrow}" />`);
      } else if (d < 0.01 && view !== 'section') {
        const hw = (gInfo.gear.faceWidth / 2) * s0;
        const ax2 = scr([cW[0] + a[0], cW[1] + a[1], cW[2] + a[2]]);
        const ux = ax2[0] - cx, uy = ax2[1] - cy, ul = Math.hypot(ux, uy) || 1;
        const ex = ux / ul, ey = uy / ul, nx = -ey, ny = ex;
        for (const sgn of [-1, 1]) {
          const ox = cx + nx * rp * viewScale * sgn, oy = cy + ny * rp * viewScale * sgn;
          const L = hw * viewScale + ext;
          out.push(`<line class="pitch-line" x1="${(ox - ex * L).toFixed(1)}" y1="${(oy - ey * L).toFixed(1)}" x2="${(ox + ex * L).toFixed(1)}" y2="${(oy + ey * L).toFixed(1)}" stroke="${centerlineColor}" stroke-width="${LINE.narrow}" stroke-dasharray="${LINE.chain}" />`);
        }
      }
    }
    return (out.length ? `<g class="centre-lines" data-layer="CENTER">${out.join('')}</g>` : '') + (thin.length ? `<g class="gear-root" data-layer="TANGENT">${thin.join('')}</g>` : '');
  };
  // Primitives of revolution without a feature tree keep the symmetry cross through their centre.
  const legacyCross = !hasFeatureAxes && !isAssembly && /cylinder|tube|pulley|gear|shaft|bearing|disc|flange|ring|sphere|spacer|bush/i.test(partsToDraw[0]?.kind || '');
  const legacyCrossSvg = (w: number, h: number) => {
    const e = LINE.centreOvershoot;
    return `<line x1="${(-w / 2 - e).toFixed(1)}" y1="0" x2="${(w / 2 + e).toFixed(1)}" y2="0" stroke="${centerlineColor}" stroke-width="${LINE.narrow}" stroke-dasharray="${LINE.chain}" /><line x1="0" y1="${(-h / 2 - e).toFixed(1)}" x2="0" y2="${(h / 2 + e).toFixed(1)}" stroke="${centerlineColor}" stroke-width="${LINE.narrow}" stroke-dasharray="${LINE.chain}" />`;
  };
  const frontCentreSvg = centerLinesSvg('front');
  const topCentreSvg = centerLinesSvg('top');
  const sideCentreSvg = centerLinesSvg('side');
  const secCentreSvg = showSectionView ? centerLinesSvg('section') + (ov?.section?.half
    // ISO 128-44: the section half and the view half meet at a centre line (type 04.1), not a visible line
    ? `<g class="half-section-axis" data-layer="CENTER"><line x1="0" y1="${(-sh / 2 - LINE.centreOvershoot).toFixed(1)}" x2="0" y2="${(sh / 2 + LINE.centreOvershoot).toFixed(1)}" stroke="${centerlineColor}" stroke-width="${LINE.narrow}" stroke-dasharray="${LINE.chain}" /></g>` : '') : '';

  const topViewHolesSvg = generateViewHoleAnnotations('top');
  const frontViewHolesSvg = generateViewHoleAnnotations('front');
  const rightViewHolesSvg = generateViewHoleAnnotations('right');

  const topViewGearsSvg = generateViewGearAnnotations('top');
  const frontViewGearsSvg = generateViewGearAnnotations('front');
  const rightViewGearsSvg = generateViewGearAnnotations('right');
  const secViewGearsSvg = generateViewGearAnnotations('section-a');

  // ── ISO 129-1 feature dimensions: pick, for every dimension, the view in which it is seen
  // true-length and a free side of that view, then stack it in tiers outside the silhouette. ──
  type ViewKey = 'front' | 'top' | 'side';
  type Side = 'up' | 'down' | 'left' | 'right';
  const mfgViewSvg: Record<ViewKey, string[]> = { front: [], top: [], side: [] };
  // Overall sizes that a feature dimension already states (ISO 129-1: dimension each feature once).
  const coveredOverall = { x: false, y: false, z: false };
  // Smallest feature too small to read at sheet scale → detail view (ISO 128-3 §6.6).
  let detailTarget: { view: ViewKey; x: number; y: number; r: number } | null = null;
  let detailSvg = '';
  // ISO 6410-1 internal threads cut by section A-A: thin lines at the major diameter.
  let secThreadSvg = '';
  if (mfgSpec && mfgPart) {
    const rot = mfgPart.rotation || { x: 0, y: 0, z: 0 };
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((rot.x * Math.PI) / 180, (rot.y * Math.PI) / 180, (rot.z * Math.PI) / 180, 'XYZ'));
    const scl = new THREE.Vector3(mfgPart.scale?.x ?? 1, mfgPart.scale?.y ?? 1, mfgPart.scale?.z ?? 1);
    const pos = new THREE.Vector3(mfgPart.position.x, mfgPart.position.y, mfgPart.position.z);
    const toWorld = (v: V3) => new THREE.Vector3(...v).multiply(scl).applyQuaternion(q).add(pos);
    const dirWorld = (v: V3) => new THREE.Vector3(...v).multiply(scl).applyQuaternion(q);
    const VIEWS: Array<{ key: ViewKey; hw: number; hh: number; scr: (w: THREE.Vector3) => [number, number]; dir: (w: THREE.Vector3) => [number, number] }> = [
      { key: 'front', hw: sw / 2, hh: sh / 2, scr: (w) => [(w.x - centerX) * viewScale, -(w.y - centerY) * viewScale], dir: (w) => [w.x, -w.y] },
      { key: 'top', hw: sw / 2, hh: sd / 2, scr: (w) => [(w.x - centerX) * viewScale, (w.z - centerZ) * viewScale], dir: (w) => [w.x, w.z] },
      {
        key: 'side', hw: sd / 2, hh: sh / 2,
        scr: (w) => [(sideView === 'right' ? -1 : 1) * (w.z - centerZ) * viewScale, -(w.y - centerY) * viewScale],
        dir: (w) => [(sideView === 'right' ? -1 : 1) * w.z, -w.y],
      },
    ];
    // Free sides per view: view titles sit below every view, neighbouring views share the gaps.
    const maxTiers: Record<ViewKey, Record<Side, number>> = isFirstAngle
      ? { front: { up: 2, down: 0, left: 2, right: 2 }, top: { up: 2, down: 0, left: 2, right: 2 }, side: { up: 2, down: 0, left: 1, right: 2 } }
      : { front: { up: 1, down: 0, left: 2, right: 2 }, top: { up: 0, down: 1, left: 2, right: 2 }, side: { up: 2, down: 0, left: 1, right: 2 } };
    const used: Record<string, number> = {};
    // STEP leaves room for an ISO 1302 symbol above a dimension text.
    const BASE = 30, STEP = 24;
    const sideOf = (s: [number, number]): Side => (Math.abs(s[0]) > Math.abs(s[1]) ? (s[0] > 0 ? 'right' : 'left') : (s[1] > 0 ? 'down' : 'up'));
    // The A-A cutting-plane arrows and letters sit 10–28 units above / below the front view.
    const cutLineClear = (v: (typeof VIEWS)[number], side: Side) => (showSectionView && v.key === 'front' && (side === 'up' || side === 'down') ? 16 : 0);
    // The overall height (front, left) and depth (top, right) dimensions sit 16–32 units out.
    const overallClear = (v: (typeof VIEWS)[number], side: Side) => ((v.key === 'front' && side === 'left') || (v.key === 'top' && side === 'right') ? 14 : 0);
    const lineOffset = (v: (typeof VIEWS)[number], side: Side, tier: number) =>
      (side === 'left' || side === 'right' ? v.hw : v.hh) + BASE + cutLineClear(v, side) + overallClear(v, side) + tier * STEP;
    const len2 = (a: [number, number]) => Math.hypot(a[0], a[1]);
    const f1 = (n: number) => n.toFixed(1);

    const roughness = (x: number, y: number, ra: string) => `
      <g transform="translate(${f1(x)}, ${f1(y)})" stroke="${primaryStroke}" stroke-width="0.7" fill="none">
        <polyline points="-3,-5 0,0 6,-10 16,-10" /><line x1="-3" y1="-5" x2="3" y2="-5" />
        <text x="7" y="-11.5" font-size="6" font-weight="700" fill="${textPrimary}" stroke="none">${escapeXml(ra)}</text>
      </g>`;

    // Running dimensions for feature positions first; their values stand outside the line, so they take two lanes.
    for (const ord of mfgSpec.ordinates) {
      if (isHidden(ord.id)) continue;
      // a running dimension whose last value is the overall size states that size (ISO 129-1: once)
      {
        const dW = dirWorld(ord.dir).normalize();
        const far = Math.max(...ord.points.map((pt) => Math.abs((pt.p[0] - ord.datum[0]) * ord.dir[0] + (pt.p[1] - ord.datum[1]) * ord.dir[1] + (pt.p[2] - ord.datum[2]) * ord.dir[2])));
        if (Math.abs(dW.x) > 0.99 && Math.abs(far - dimW) < 0.6) coveredOverall.x = true;
        if (Math.abs(dW.y) > 0.99 && Math.abs(far - dimH) < 0.6) coveredOverall.y = true;
        if (Math.abs(dW.z) > 0.99 && Math.abs(far - dimD) < 0.6) coveredOverall.z = true;
      }
      for (const view of VIEWS) {
        if (len2(view.dir(dirWorld(ord.normal).normalize())) > 0.1) continue;
        const D = view.dir(dirWorld(ord.dir).normalize());
        const S0 = view.dir(dirWorld(ord.side).normalize());
        if (len2(D) < 0.95 || len2(S0) < 0.95) continue;
        // datum side first, the opposite edge when that side of the view is not free
        const side = [sideOf(S0), sideOf([-S0[0], -S0[1]])].find((sd) => (used[`${view.key}:${sd}`] ?? 0) < maxTiers[view.key][sd]);
        if (!side) continue;
        const key = `${view.key}:${side}`;
        const tier = used[key] ?? 0;
        used[key] = tier + 2;
        const off = lineOffset(view, side, tier);
        const horizontal = side === 'up' || side === 'down';
        const sgn = side === 'down' || side === 'right' ? 1 : -1;
        const L = sgn * off;
        const datumW = toWorld(ord.datum);
        const O = view.scr(datumW);
        const foot = (P: [number, number]): [number, number] => (horizontal ? [P[0], L] : [L, P[1]]);
        const O2 = foot(O);
        const pts = ord.points.map((pt) => {
          const P = view.scr(toWorld(pt.p));
          const v = new THREE.Vector3(...pt.p).sub(new THREE.Vector3(...ord.datum));
          const along = Math.abs(v.x * ord.dir[0] + v.y * ord.dir[1] + v.z * ord.dir[2]);
          return { P, F: foot(P), along };
        });
        const last = pts.reduce((m, p) => (len2([p.F[0] - O2[0], p.F[1] - O2[1]]) > len2([m[0] - O2[0], m[1] - O2[1]]) ? p.F : m), O2);
        const parts: string[] = [
          `<line x1="${f1(O2[0])}" y1="${f1(O2[1])}" x2="${f1(last[0])}" y2="${f1(last[1])}" stroke="${primaryStroke}" stroke-width="0.9" />`,
          `<circle cx="${f1(O2[0])}" cy="${f1(O2[1])}" r="2.6" fill="none" stroke="${primaryStroke}" stroke-width="0.9" />`,
          `<line x1="${f1(O[0])}" y1="${f1(O[1])}" x2="${f1(O2[0] + (horizontal ? 0 : sgn * 3))}" y2="${f1(O2[1] + (horizontal ? sgn * 3 : 0))}" stroke="${primaryStroke}" stroke-width="0.6" />`,
        ];
        // values closer than one text height alternate outwards so they never overprint
        let lastAlong = -Infinity, bump = 0;
        const byScreen = [...pts].sort((a, b) => (horizontal ? a.F[0] - b.F[0] : a.F[1] - b.F[1]));
        for (const { P, F, along } of byScreen) {
          if (along < 0.05) continue;
          const at = horizontal ? F[0] : F[1];
          bump = at - lastAlong < 9 ? (bump ? 0 : 24) : 0;
          if (bump) used[key] = tier + 3;
          lastAlong = at;
          const tipBack: [number, number] = horizontal
            ? [F[0] + (F[0] > O2[0] ? -5 : 5), F[1]]
            : [F[0], F[1] + (F[1] > O2[1] ? -5 : 5)];
          const tx = horizontal ? F[0] - 2 : F[0] + sgn * (6 + bump);
          const ty = horizontal ? F[1] + sgn * (6 + bump) : F[1] - 2;
          parts.push(
            `<line x1="${f1(P[0])}" y1="${f1(P[1])}" x2="${f1(F[0] + (horizontal ? 0 : sgn * 3))}" y2="${f1(F[1] + (horizontal ? sgn * 3 : 0))}" stroke="${primaryStroke}" stroke-width="0.5" stroke-dasharray="1,0" />`,
            `<line x1="${f1(tipBack[0])}" y1="${f1(tipBack[1])}" x2="${f1(F[0])}" y2="${f1(F[1])}" stroke="${primaryStroke}" stroke-width="0.9" marker-end="url(#arrow)" />`,
            horizontal
              ? `<text x="${f1(tx)}" y="${f1(ty)}" font-size="7" font-weight="800" fill="${textPrimary}" text-anchor="${sgn > 0 ? 'end' : 'start'}" transform="rotate(-90 ${f1(tx)} ${f1(ty)})">${fmtMm(Math.round(along * 10) / 10)}</text>`
              : `<text x="${f1(tx)}" y="${f1(ty)}" font-size="7" font-weight="800" fill="${textPrimary}" text-anchor="${sgn > 0 ? 'start' : 'end'}">${fmtMm(Math.round(along * 10) / 10)}</text>`,
          );
        }
        mfgViewSvg[view.key].push(`<g class="mfg-ordinate" data-dim="${ord.id}"${dragAttr(ord.id)}>${parts.join('')}</g>`);
        break;
      }
    }

    // Linear dimensions
    const unplaced = new Map<string, string[]>();
    for (const dim0 of mfgSpec.dims) {
      if (isHidden(dim0.id)) continue;
      // Dimension plan (AI or rules) may set an ISO 286 class; limits always come from ISO 286-2.
      const planned = planById.get(dim0.id);
      const fitted = planned?.fit ? labelWithFit(dim0.label, dim0.value, planned.fit) : null;
      const shown = applyDimOverride(fitted?.label ?? dim0.label, fitted ? fitted.tol : dim0.tol, dimOv(dim0.id), L12);
      const dim = { ...dim0, label: shown.label, tol: shown.tol };
      const mark = ovMark(shown.overridden);
      // Pocket / slot sizes go inside the outline when it is large enough on the sheet (ISO 129-1 §5).
      if (dim.inside && dim.variants.length >= 2) {
        let placedInside = false;
        for (const view of VIEWS) {
          const [v0, v1] = dim.variants;
          const aW = toWorld(v0.a), bW = toWorld(v0.b);
          const A = view.scr(aW), B = view.scr(bW), A2 = view.scr(toWorld(v1.a));
          const ab: [number, number] = [B[0] - A[0], B[1] - A[1]];
          if (len2(ab) < 0.97 * aW.distanceTo(bW) * viewScale) continue;
          const across: [number, number] = [A2[0] - A[0], A2[1] - A[1]];
          const acrossLen = len2(across);
          const textW = dim.label.length * 4.6;
          if (acrossLen < 12 || len2(ab) < textW + 14) continue;
          // narrow features (slots): dimension on the centre line
          const o = acrossLen < 26 ? acrossLen / 2 : Math.min(12, acrossLen / 3);
          const inward: [number, number] = [(across[0] / acrossLen) * o, (across[1] / acrossLen) * o];
          const p1: [number, number] = [A[0] + inward[0], A[1] + inward[1]];
          const p2: [number, number] = [B[0] + inward[0], B[1] + inward[1]];
          const horizontal = Math.abs(ab[0]) >= Math.abs(ab[1]);
          const mid: [number, number] = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
          const tx = horizontal ? mid[0] : mid[0] - 3;
          const ty = horizontal ? mid[1] - 3 : mid[1];
          mfgViewSvg[view.key].push(`
      <g class="mfg-dim" data-dim="${dim.id}" data-inside="1"${dragAttr(dim.id)}>
        <line x1="${f1(p1[0])}" y1="${f1(p1[1])}" x2="${f1(p2[0])}" y2="${f1(p2[1])}" stroke="${primaryStroke}" stroke-width="0.8" marker-start="url(#arrow)" marker-end="url(#arrow)" />
        ${horizontal
          ? `<text x="${f1(tx)}" y="${f1(ty)}" text-anchor="middle" font-size="7.5" font-weight="800" fill="${textPrimary}"${mark}>${escapeXml(dim.label)}${dim.tol ? ` <tspan font-size="6" font-weight="600" fill="${textSecondary}">${escapeXml(dim.tol)}</tspan>` : ''}</text>`
          : `<text x="${f1(tx)}" y="${f1(ty)}" text-anchor="middle" transform="rotate(-90 ${f1(tx)} ${f1(ty)})" font-size="7.5" font-weight="800" fill="${textPrimary}"${mark}>${escapeXml(dim.label)}${dim.tol ? ` <tspan font-size="6" font-weight="600" fill="${textSecondary}">${escapeXml(dim.tol)}</tspan>` : ''}</text>`}
      </g>`);
          placedInside = true;
          // a diameter drawn on the segment still states the overall size across its axis
          if (dim.label.startsWith('Ø') && dim.hint) {
            const ax = dirWorld(dim.hint).normalize();
            if (Math.abs(ax.x) < 0.01 && Math.abs(dim.value - dimW) < 0.6) coveredOverall.x = true;
            if (Math.abs(ax.y) < 0.01 && Math.abs(dim.value - dimH) < 0.6) coveredOverall.y = true;
            if (Math.abs(ax.z) < 0.01 && Math.abs(dim.value - dimD) < 0.6) coveredOverall.z = true;
          }
          break;
        }
        if (placedInside) continue;
      }
      let best: { score: number; view: (typeof VIEWS)[number]; A: [number, number]; B: [number, number]; side: Side; vi: number; aW: THREE.Vector3; bW: THREE.Vector3 } | null = null;
      for (let viewIdx = 0; viewIdx < VIEWS.length; viewIdx++) {
        const view = VIEWS[viewIdx];
        for (let vi = 0; vi < dim.variants.length; vi++) {
          const variant = dim.variants[vi];
          const aW = toWorld(variant.a), bW = toWorld(variant.b);
          const true3 = aW.distanceTo(bW) * viewScale;
          if (true3 < 1) continue;
          const A = view.scr(aW), B = view.scr(bW);
          const ab: [number, number] = [B[0] - A[0], B[1] - A[1]];
          if (len2(ab) < 0.97 * true3) continue;
          const S = view.dir(dirWorld(variant.side).normalize());
          if (len2(S) < 0.95) continue;
          if (Math.abs((ab[0] * S[0] + ab[1] * S[1]) / len2(ab)) > 0.1) continue;
          const side = sideOf(S);
          const tier = used[`${view.key}:${side}`] ?? 0;
          if (tier >= maxTiers[view.key][side]) continue;
          const hintOk = !dim.hint || len2(view.dir(dirWorld(dim.hint).normalize())) > 0.9;
          const planBonus = (planned?.view === view.key ? 6 : 0) + (planned?.side === side ? 3 : 0);
          const score = (hintOk ? 0 : 20) + viewIdx + tier * 2 + vi * 0.1 - planBonus;
          if (!best || score < best.score) best = { score, view, A, B, side, vi, aW, bW };
        }
      }
      if (!best) {
        if (dim.fallbackCallout) unplaced.set(dim.fallbackCallout, [...(unplaced.get(dim.fallbackCallout) || []), dim.label]);
        continue;
      }
      const { view, A, B, side, aW, bW } = best;
      const key = `${view.key}:${side}`;
      const tier = used[key] ?? 0;
      used[key] = tier + 1;
      const off = lineOffset(view, side, tier);
      const horizontal = side === 'up' || side === 'down';
      const sgn = side === 'down' || side === 'right' ? 1 : -1;
      // a dragged dimension slides its line across (extension lines stay on the feature) and its text along
      const drag = dimOv(dim.id);
      const L = sgn * off + (horizontal ? (drag?.dy || 0) : (drag?.dx || 0));
      const along = horizontal ? (drag?.dx || 0) : (drag?.dy || 0);
      // endpoints of the dimension line and the extension lines
      const p1: [number, number] = horizontal ? [A[0], L] : [L, A[1]];
      const p2: [number, number] = horizontal ? [B[0], L] : [L, B[1]];
      const ext = (P: [number, number], E: [number, number]) => {
        const start: [number, number] = horizontal ? [P[0], P[1] + sgn * 2] : [P[0] + sgn * 2, P[1]];
        const end: [number, number] = horizontal ? [E[0], E[1] + sgn * 3] : [E[0] + sgn * 3, E[1]];
        return `<line x1="${f1(start[0])}" y1="${f1(start[1])}" x2="${f1(end[0])}" y2="${f1(end[1])}" stroke="${primaryStroke}" stroke-width="0.6" />`;
      };
      const mid: [number, number] = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
      const text = `${escapeXml(dim.label)}${dim.tol ? ` <tspan font-size="6.4" font-weight="600" fill="${textSecondary}">${escapeXml(dim.tol)}</tspan>` : ''}`;
      const textW = (dim.label.length + (dim.tol ? dim.tol.length * 0.8 + 1 : 0)) * 4.6;
      const span = len2([p2[0] - p1[0], p2[1] - p1[1]]);
      // ISO 129-1 method 1: text above (horizontal) / left of (vertical) the line, readable from
      // bottom / right. That side faces the part on down / right lanes; when the text is wider
      // than the dimension there, it moves to the outer side and takes the next lane too.
      const outerFlip = span < textW + 8 && sgn > 0;
      if (outerFlip) used[key] = tier + 2;
      const tx = (horizontal ? mid[0] : (outerFlip ? mid[0] + 11 : mid[0] - 3)) + (horizontal ? along : 0);
      const ty = (horizontal ? (outerFlip ? mid[1] + 11 : mid[1] - 3) : mid[1]) + (horizontal ? 0 : along);
      const textSvg = horizontal
        ? `<text x="${f1(tx)}" y="${f1(ty)}" text-anchor="middle" font-size="8" font-weight="800" fill="${textPrimary}"${mark}>${text}</text>`
        : `<text x="${f1(tx)}" y="${f1(ty)}" text-anchor="middle" transform="rotate(-90 ${f1(tx)} ${f1(ty)})" font-size="8" font-weight="800" fill="${textPrimary}"${mark}>${text}</text>`;
      const raSvg = dim.ra
        ? (horizontal ? roughness(tx + textW / 2 + 6, ty + 1, dim.ra) : `<g transform="rotate(-90 ${f1(tx)} ${f1(ty)})">${roughness(tx + textW / 2 + 6, ty + 1, dim.ra)}</g>`)
        : '';
      mfgViewSvg[view.key].push(`
      <g class="mfg-dim" data-dim="${dim.id}">
        ${ext(A, p1)}${ext(B, p2)}
        <line x1="${f1(p1[0])}" y1="${f1(p1[1])}" x2="${f1(p2[0])}" y2="${f1(p2[1])}" stroke="${primaryStroke}" stroke-width="0.9" marker-start="url(#arrow)" marker-end="url(#arrow)" />
        ${textSvg}${raSvg}
      </g>`);
      const w = bW.clone().sub(aW).normalize();
      if (Math.abs(w.x) > 0.99 && Math.abs(dim.value - dimW) < 0.6) coveredOverall.x = true;
      if (Math.abs(w.y) > 0.99 && Math.abs(dim.value - dimH) < 0.6) coveredOverall.y = true;
      if (Math.abs(w.z) > 0.99 && Math.abs(dim.value - dimD) < 0.6) coveredOverall.z = true;
      // A diameter states the size across every radial direction of its axis.
      if (dim.label.startsWith('Ø') && dim.hint) {
        const ax = dirWorld(dim.hint).normalize();
        if (Math.abs(ax.x) < 0.01 && Math.abs(dim.value - dimW) < 0.6) coveredOverall.x = true;
        if (Math.abs(ax.y) < 0.01 && Math.abs(dim.value - dimH) < 0.6) coveredOverall.y = true;
        if (Math.abs(ax.z) < 0.01 && Math.abs(dim.value - dimD) < 0.6) coveredOverall.z = true;
      }
    }


    // ── Associative manual dimensions (drawing/modelDims.ts): model references resolved against the
    // regenerated part on every sheet, ISO 129-1 layout (extension lines 1 mm off the feature, 2 mm past
    // the dimension line — common practice, from memory), ISO 286 limits from the normative tables. ──
    if (ov?.modelDims?.length && mfgPart) {
      const localGroups = axisFeaturesOf(mfgPart.partDoc as { features?: unknown[] } | undefined, (s0, a) => {
        if (!mfgBox) return 0;
        let t = Infinity;
        for (let k = 0; k < 3; k++) if (Math.abs(a[k]) > 1e-9) t = Math.min(t, ((a[k] > 0 ? mfgBox.max[k] : mfgBox.min[k]) - s0[k]) / a[k]);
        return Number.isFinite(t) && t > 0 ? t : 0;
      });
      const ctx = { groups: localGroups, box: mfgBox ?? null };
      const HV: Record<ViewKey, [V3, V3]> = { front: [[1, 0, 0], [0, 1, 0]], top: [[1, 0, 0], [0, 0, 1]], side: [[0, 0, 1], [0, 1, 0]] };
      const U = unitsPerMm;
      for (const md of ov.modelDims) {
        const view = VIEWS.find((x) => x.key === md.view);
        if (!view) continue;
        const res = measureModelDim(md, ctx, (p) => toWorld(p).toArray() as V3, HV[md.view][0], HV[md.view][1]);
        if (!res.ok) {
          mfgViewSvg[md.view].push(`<text class="model-dim-dangling" data-dim="${escapeXml(md.id)}" x="${f1(-view.hw)}" y="${f1(-view.hh - 6)}" font-size="7" fill="${textSecondary}">${escapeXml(`⚠ ${md.id}: ${res.reason}`)}</text>`);
          continue;
        }
        const lbl = modelDimLabel(md, res.value);
        const text = `${escapeXml(lbl.text)}${lbl.tol ? ` <tspan font-size="6.4" font-weight="600" fill="${textSecondary}">${escapeXml(lbl.tol)}</tspan>` : ''}`;
        const A = view.scr(toWorld(res.a)), B = view.scr(toWorld(res.b));
        const arrowLine = (x1: number, y1: number, x2: number, y2: number) => `<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${primaryStroke}" stroke-width="${LINE.narrow}" marker-start="url(#arrow)" marker-end="url(#arrow)" />`;
        const thin = (x1: number, y1: number, x2: number, y2: number) => `<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${primaryStroke}" stroke-width="${LINE.narrow}" />`;
        let body = '';
        if (md.kind === 'linear') {
          const off = md.offset ?? -8;
          if ((md.measure ?? 'h') === 'h') {
            const ly = off >= 0 ? view.hh + (6 + off) * U : -view.hh - (6 - off) * U;
            const s = Math.sign(ly - A[1]) || 1;
            body = thin(A[0], A[1] + s * U, A[0], ly + s * 2 * U) + thin(B[0], B[1] + s * U, B[0], ly + s * 2 * U) + arrowLine(A[0], ly, B[0], ly)
              + `<text x="${f1((A[0] + B[0]) / 2)}" y="${f1(ly - 3)}" text-anchor="middle" font-size="8" font-weight="700" fill="${textPrimary}"${ovMark(lbl.overridden)}>${text}</text>`;
          } else {
            const lx = off >= 0 ? view.hw + (6 + off) * U : -view.hw - (6 - off) * U;
            const s = Math.sign(lx - A[0]) || 1;
            body = thin(A[0] + s * U, A[1], lx + s * 2 * U, A[1]) + thin(B[0] + s * U, B[1], lx + s * 2 * U, B[1]) + arrowLine(lx, A[1], lx, B[1])
              + `<text x="${f1(lx - 3)}" y="${f1((A[1] + B[1]) / 2)}" text-anchor="middle" transform="rotate(-90 ${f1(lx - 3)} ${f1((A[1] + B[1]) / 2)})" font-size="8" font-weight="700" fill="${textPrimary}"${ovMark(lbl.overridden)}>${text}</text>`;
          }
        } else {
          // Ø / R: leader from the circle at 45° (ISO 129-1), in the view along the axis; else across the axis
          const g = localGroups.find((x) => md.a.kind === 'axis' && x.featureId === md.a.featureId);
          const inst = g?.instances[(md.a as { instance: number }).instance];
          const axS = inst ? view.dir(dirWorld(inst.axis).normalize()) : [0, 0];
          const r = (md.kind === 'diameter' ? res.value / 2 : res.value) * viewScale;
          if (Math.hypot(axS[0], axS[1]) < 0.1) {
            const ex = A[0] + r * Math.SQRT1_2, ey = A[1] - r * Math.SQRT1_2;
            const kx = ex + 10 * U * Math.SQRT1_2, ky = ey - 10 * U * Math.SQRT1_2;
            body = `<line x1="${f1(md.kind === 'diameter' ? A[0] - r * Math.SQRT1_2 : A[0])}" y1="${f1(md.kind === 'diameter' ? A[1] + r * Math.SQRT1_2 : A[1])}" x2="${f1(kx)}" y2="${f1(ky)}" stroke="${primaryStroke}" stroke-width="${LINE.narrow}" marker-end="url(#arrow)" />`
              + thin(kx, ky, kx + 22, ky) + `<text x="${f1(kx + 2)}" y="${f1(ky - 2.5)}" font-size="8" font-weight="700" fill="${textPrimary}"${ovMark(lbl.overridden)}>${text}</text>`;
          } else {
            const L = Math.hypot(axS[0], axS[1]);
            const nx = -axS[1] / L, ny = axS[0] / L;
            body = arrowLine(A[0] - nx * r, A[1] - ny * r, A[0] + nx * r, A[1] + ny * r)
              + `<text x="${f1(A[0] + nx * r + 3)}" y="${f1(A[1] + ny * r - 3)}" font-size="8" font-weight="700" fill="${textPrimary}"${ovMark(lbl.overridden)}>${text}</text>`;
          }
        }
        mfgViewSvg[md.view].push(`<g class="model-dim" data-layer="DIM" data-dim="${escapeXml(md.id)}" data-value="${Math.round(res.value * 1000) / 1000}">${body}</g>`);
      }
    }

    // ── Feature callouts (holes, bores, pockets) with leaders, placed where nothing else is.
    type Rect = { x0: number; y0: number; x1: number; y1: number };
    const viewOrigin: Record<ViewKey, [number, number]> = { front: [frontX, frontY], top: [topX, topY], side: [rightX, rightY] };
    const occupied: Rect[] = [
      { x0: frontX - sw / 2, y0: frontY - sh / 2, x1: frontX + sw / 2, y1: frontY + sh / 2 + 44 },
      { x0: topX - sw / 2, y0: topY - sd / 2, x1: topX + sw / 2, y1: topY + sd / 2 + 36 },
      { x0: rightX - sd / 2, y0: rightY - sh / 2, x1: rightX + sd / 2, y1: rightY + sh / 2 + 44 },
      { x0: sheetW - margin - 380, y0: sheetH - margin - titleStackH, x1: sheetW - margin, y1: sheetH - margin },
      { x0: sheetW - margin - 460, y0: sheetH - margin - titleStackH - holeTblBlockH - formulaTblBlockH - dataTblBlockH - bendTblBlockH - 10, x1: sheetW - margin, y1: sheetH - margin - titleStackH },
      { x0: isoBox.x0, y0: isoBox.y0, x1: isoBox.x1, y1: isoBox.y1 },
      { x0: margin + 10, y0: notesTopY, x1: orthoX1, y1: notesTopY + 85 },
      ...(flatBox ? [flatBox] : []),
    ];
    if (showSectionView) occupied.push({ x0: secX - sd / 2, y0: secY - sh / 2, x1: secX + sd / 2, y1: secY + sh / 2 + 44 });
    if (bomBlockH > 0) occupied.push({ x0: sheetW - margin - rightColW, y0: margin + 14, x1: sheetW - margin, y1: margin + 26 + bomBlockH });
    // overall size dimensions (drawn later, same positions as in the sheet template below)
    if (!coveredOverall.x && !isHidden('overall-x')) occupied.push({ x0: frontX - sw / 2 - 2, y0: frontY + sh / 2 + 2, x1: frontX + sw / 2 + 2, y1: frontY + sh / 2 + 24 });
    if (!coveredOverall.y && !isHidden('overall-y')) occupied.push({ x0: frontX - sw / 2 - 30, y0: frontY - sh / 2 - 2, x1: frontX - sw / 2 - 2, y1: frontY + sh / 2 + 2 });
    if (!coveredOverall.z && !isHidden('overall-z')) occupied.push({ x0: topX + sw / 2 + 2, y0: topY - sd / 2 - 2, x1: topX + sw / 2 + 32, y1: topY + sd / 2 + 2 });
    // Everything already drawn by the dimension passes (approximate envelopes in sheet units).
    for (const key of Object.keys(mfgViewSvg) as ViewKey[]) {
      const [ox, oy] = viewOrigin[key];
      for (const m of mfgViewSvg[key].join('').matchAll(/<(?:line|text)[^>]*?\bx1?="(-?[\d.]+)"[^>]*?\by1?="(-?[\d.]+)"(?:[^>]*?\bx2="(-?[\d.]+)"[^>]*?\by2="(-?[\d.]+)")?/g)) {
        const xs = [+m[1], m[3] !== undefined ? +m[3] : +m[1]], ys = [+m[2], m[4] !== undefined ? +m[4] : +m[2]];
        occupied.push({ x0: ox + Math.min(...xs) - 4, y0: oy + Math.min(...ys) - 9, x1: ox + Math.max(...xs) + 4, y1: oy + Math.max(...ys) + 3 });
      }
    }
    const frame: Rect = { x0: margin + 8, y0: margin + 8, x1: sheetW - margin - 8, y1: sheetH - margin - 8 };
    const hits = (r: Rect, list: Rect[]) => list.some((o) => r.x0 < o.x1 && o.x0 < r.x1 && r.y0 < o.y1 && o.y0 < r.y1);
    const inFrame = (r: Rect) => r.x0 >= frame.x0 && r.y0 >= frame.y0 && r.x1 <= frame.x1 && r.y1 <= frame.y1;

    for (const co0 of mfgSpec.callouts) {
      if (isHidden(co0.id)) continue;
      const sizes = unplaced.get(co0.id);
      const coOv = dimOv(co0.id);
      const co1 = sizes ? { ...co0, lines: [sizes.join(' × '), ...co0.lines] } : co0;
      const firstLine = applyDimOverride(co1.lines[0], undefined, coOv, L12);
      const co = { ...co1, lines: [firstLine.label, ...co1.lines.slice(1)] };
      const coMark = ovMark(firstLine.overridden);
      const thread = threadOfCallout(co0);
      const view = VIEWS.find((v) => len2(v.dir(dirWorld(co.normal).normalize())) < 0.1);
      if (!view) continue;
      const [ox, oy] = viewOrigin[view.key];
      const pts = co.at.map((a) => view.scr(toWorld(a)));
      const rPx = co.r * viewScale;
      // centre marks (ISO 128-2 type 04 centre lines) on every instance
      const marks = co.r > 0 ? pts.map(([x, y]) => {
        const e = Math.max(4, rPx + 3);
        // ISO 6410-1: internal thread in end view — thin 3/4 circle at the major diameter
        const threadArc = thread ? `<path class="thread-arc" d="${threadEndViewArc(x, y, (thread.major / 2) * viewScale)}" fill="none" stroke="${primaryStroke}" stroke-width="0.5" />` : '';
        if (hasFeatureAxes && !co0.id.startsWith('mesh-')) return threadArc;
        return `${threadArc}<line x1="${f1(x - e)}" y1="${f1(y)}" x2="${f1(x + e)}" y2="${f1(y)}" stroke="${centerlineColor}" stroke-width="0.6" stroke-dasharray="6,2,1,2" /><line x1="${f1(x)}" y1="${f1(y - e)}" x2="${f1(x)}" y2="${f1(y + e)}" stroke="${centerlineColor}" stroke-width="0.6" stroke-dasharray="6,2,1,2" />`;
      }).join('') : '';
      if (co.r > 0 && rPx < 3.5 && !detailTarget) detailTarget = { view: view.key, x: pts[0][0], y: pts[0][1], r: rPx };
      const P = pts[0];
      const lineH = 9.5;
      const textW = Math.max(...co.lines.map((l) => l.length)) * 4.3 + 4;
      const boxH = co.lines.length * lineH + 4;
      const ownView = occupied[view.key === 'front' ? 0 : view.key === 'top' ? 1 : 2];
      let chosen: { K: [number, number]; sx: number; rect: Rect } | null = null;
      for (const allowOwn of [false, true]) {
        for (let dist = rPx + 16; dist < rPx + 220 && !chosen; dist += 14) {
          for (const [dx, dy] of [[1, -1], [-1, -1], [1, 1], [-1, 1], [1, 0], [-1, 0]] as Array<[number, number]>) {
            const n = Math.hypot(dx, dy);
            const K: [number, number] = [P[0] + (dx / n) * dist, P[1] + (dy / n) * dist];
            const sx = dx >= 0 ? 1 : -1;
            const kx = ox + K[0], ky = oy + K[1];
            const rect: Rect = sx > 0
              ? { x0: kx + 4, y0: ky - boxH / 2, x1: kx + 10 + textW, y1: ky + boxH / 2 }
              : { x0: kx - 10 - textW, y0: ky - boxH / 2, x1: kx - 4, y1: ky + boxH / 2 };
            if (!inFrame(rect)) continue;
            const others = allowOwn ? occupied.filter((o) => o !== ownView) : occupied;
            if (hits(rect, others)) continue;
            chosen = { K, sx, rect };
            break;
          }
        }
        if (chosen) break;
      }
      if (!chosen) {
        if (marks) mfgViewSvg[view.key].push(`<g class="mfg-centre-marks">${marks}</g>`);
        continue;
      }
      const { sx, rect } = chosen;
      occupied.push(rect);
      // a dragged callout moves its text and knee; the arrow stays on the feature
      const K: [number, number] = [chosen.K[0] + (coOv?.dx || 0), chosen.K[1] + (coOv?.dy || 0)];
      if (marks) mfgViewSvg[view.key].push(`<g class="mfg-centre-marks">${marks}</g>`);
      const dirK = [K[0] - P[0], K[1] - P[1]], dk = Math.hypot(dirK[0], dirK[1]) || 1;
      const start: [number, number] = co.r > 0 ? [P[0] + (dirK[0] / dk) * rPx, P[1] + (dirK[1] / dk) * rPx] : P;
      const textX = K[0] + sx * 9;
      const text = co.lines.map((l, i) =>
        `<text x="${f1(textX)}" y="${f1(K[1] + 3 + (i - (co.lines.length - 1) / 2) * lineH)}" text-anchor="${sx > 0 ? 'start' : 'end'}" font-size="7.5" font-weight="${i === 0 ? 800 : 600}" fill="${i === 0 ? textPrimary : textSecondary}"${i === 0 ? coMark : ''}>${escapeXml(l)}</text>`).join('');
      mfgViewSvg[view.key].push(`
      <g class="mfg-callout" data-dim="${escapeXml(co.id)}">
        <line x1="${f1(start[0])}" y1="${f1(start[1])}" x2="${f1(K[0])}" y2="${f1(K[1])}" stroke="${primaryStroke}" stroke-width="0.7" ${co.r > 0 ? 'marker-start="url(#arrow)"' : ''} />
        ${co.r > 0 ? '' : `<circle cx="${f1(P[0])}" cy="${f1(P[1])}" r="1.4" fill="${primaryStroke}" />`}
        <line x1="${f1(K[0])}" y1="${f1(K[1])}" x2="${f1(K[0] + sx * 7)}" y2="${f1(K[1])}" stroke="${primaryStroke}" stroke-width="0.7" />
        ${text}
      </g>`);
    }

    // Threads cut lengthwise by section A-A (hole axis along Y, plane through the hole).
    if (showSectionView && mfgBox && unrotated) {
      const localPlaneX = (mfgBox.min[0] + mfgBox.max[0]) / 2 + sectionOffset;
      const lines: string[] = [];
      for (const co of mfgSpec.callouts) {
        const th = threadOfCallout(co);
        if (!th || Math.abs(co.normal[1]) < 0.9) continue;
        const top = co.normal[1] > 0 ? mfgBox.max[1] : mfgBox.min[1];
        const len = th.through ? mfgBox.max[1] - mfgBox.min[1] : th.depth;
        const y0 = top, y1 = top - Math.sign(co.normal[1]) * len;
        for (const a of co.at) {
          if (Math.abs(a[0] - localPlaneX) > th.minor / 2) continue;
          for (const s of [-1, 1]) {
            const p0 = toWorld([a[0], y0, a[2] + (s * th.major) / 2]);
            const p1 = toWorld([a[0], y1, a[2] + (s * th.major) / 2]);
            const sx0 = (p0.z - centerZ) * viewScale, sy0 = -(p0.y - centerY) * viewScale;
            const sx1 = (p1.z - centerZ) * viewScale, sy1 = -(p1.y - centerY) * viewScale;
            lines.push(`<line x1="${f1(sx0)}" y1="${f1(sy0)}" x2="${f1(sx1)}" y2="${f1(sy1)}" stroke="${primaryStroke}" stroke-width="0.5" />`);
          }
        }
      }
      secThreadSvg = lines.length ? `<g class="section-threads">${lines.join('')}</g>` : '';
    }

    // Detail view: the feature region enlarged by an ISO 5455 factor, placed in free space.
    if (detailTarget) {
      const dt = detailTarget;
      const R = Math.max(10, dt.r * 5);
      const k = [2, 4, 5, 10].find((f) => R * f >= 36) ?? 10;
      const RR = R * k;
      const viewSvgOf: Record<ViewKey, string> = { front: frontSvg, top: topSvg, side: rightSvg };
      const [ox, oy] = viewOrigin[dt.view];
      let spot: [number, number] | null = null;
      for (let y = frame.y0 + RR + 20; y < frame.y1 - RR - 10 && !spot; y += 20) {
        for (let x = frame.x0 + RR + 10; x < frame.x1 - RR - 10; x += 20) {
          const r: Rect = { x0: x - RR - 4, y0: y - RR - 18, x1: x + RR + 4, y1: y + RR + 4 };
          if (!hits(r, occupied)) { spot = [x, y]; occupied.push(r); break; }
        }
      }
      if (spot) {
        const [px, py] = spot;
        detailSvg = `
  <g class="detail-view" data-detail="B">
    <defs><clipPath id="detail-b-clip"><circle cx="${f1(dt.x)}" cy="${f1(dt.y)}" r="${f1(R)}" /></clipPath></defs>
    <circle cx="${f1(ox + dt.x)}" cy="${f1(oy + dt.y)}" r="${f1(R)}" fill="none" stroke="${primaryStroke}" stroke-width="0.6" />
    <text x="${f1(ox + dt.x + R * 0.75)}" y="${f1(oy + dt.y - R * 0.75)}" font-size="10" font-weight="900" fill="${primaryStroke}">B</text>
    <g transform="translate(${f1(px)} ${f1(py)}) scale(${k}) translate(${f1(-dt.x)} ${f1(-dt.y)})"><g clip-path="url(#detail-b-clip)">${viewSvgOf[dt.view]}</g></g>
    <circle cx="${f1(px)}" cy="${f1(py)}" r="${f1(RR)}" fill="none" stroke="${primaryStroke}" stroke-width="0.9" />
    <text x="${f1(px)}" y="${f1(py - RR - 6)}" text-anchor="middle" font-size="10" font-weight="800" fill="${textPrimary}">${escapeXml(L12('DETAIL', 'DETAY'))} B (${formatDrawingScale(drawingScale * k)})</text>
  </g>`;
      }
    }
  }

  // ── Manufacturing annotations (ISO 1302 / ISO 2553 + ISO 4063) and manual items, sheet level ──
  const annotationsSvg = (() => {
    const out: string[] = [];
    const f1 = (n: number) => n.toFixed(1);
    const ann = ov?.annotations;
    // ISO 1302 basic symbol; process: removal required (closed bar) / prohibited (circle) / any
    const surfaceSymbol = (x: number, y: number, s: SurfaceTexture) => `
      <g transform="translate(${f1(x)} ${f1(y)})" stroke="${primaryStroke}" stroke-width="0.8" fill="none">
        <polyline points="-5,-8 0,0 10,-17 26,-17" />
        ${s.process === 'removal-required' ? '<line x1="-5" y1="-8" x2="5" y2="-8" />' : ''}
        ${s.process === 'removal-prohibited' ? '<circle cx="0" cy="-5.5" r="3" />' : ''}
        <text x="11" y="-19.5" font-size="7.5" font-weight="800" fill="${textPrimary}" stroke="none">${escapeXml(s.value)}</text>
        ${s.method ? `<text x="11" y="-28" font-size="6.5" font-weight="600" fill="${textSecondary}" stroke="none">${escapeXml(s.method)}</text>` : ''}
      </g>`;
    // ISO 1101 feature control frames and ISO 5459 datum features (drawing/gdt.ts), sheet coordinates
    const gdtPal = { stroke: primaryStroke, text: textPrimary, bg: bgColor };
    const gdtLw = { wide: LINE.wide, narrow: LINE.narrow };
    for (const fr of ann?.gdt || []) out.push(renderGdtFrameSvg(fr, gdtPal, gdtLw).svg);
    for (const d of ann?.datums || []) out.push(renderDatumSvg(d, gdtPal, gdtLw));
    const surfaces = ann?.surfaces || [];
    const general = surfaces.find((s) => s.general);
    if (general) {
      // general indication: symbol followed by the basic symbol in brackets (ISO 1302 §8.2)
      const gx = orthoX1 - 110, gy = sheetH - margin - 48;
      out.push(`<g class="surface-general" data-dim="surf:${general.id}"${dragAttr(`surf:${general.id}`)}>${surfaceSymbol(gx, gy, general)}
        <text x="${f1(gx + 34)}" y="${f1(gy - 6)}" font-size="13" fill="${textPrimary}">(</text>
        <g transform="translate(${f1(gx + 46)} ${f1(gy - 2)}) scale(0.6)" stroke="${primaryStroke}" stroke-width="1.2" fill="none"><polyline points="-5,-8 0,0 10,-17" /></g>
        <text x="${f1(gx + 56)}" y="${f1(gy - 6)}" font-size="13" fill="${textPrimary}">)</text></g>`);
    }
    surfaces.filter((s) => !s.general).forEach((s, i) => {
      const x = s.x ?? frontX + sw / 2 - 20, y = s.y ?? frontY - sh / 2 - 8 - i * 26;
      out.push(`<g class="surface-mark" data-dim="surf:${s.id}"${dragAttr(`surf:${s.id}`)}>${surfaceSymbol(x, y, s)}</g>`);
    });
    // ISO 2553 weld symbols: arrow line, reference line (+ dashed identification line), symbol, size, tail with ISO 4063 process
    (ann?.welds || []).forEach((w, i) => {
      const wo = dimOv(`weld:${w.id}`);
      const x = (w.x ?? frontX - sw / 2 - 20) + (wo?.dx || 0), y = (w.y ?? frontY - sh / 2 - 34 - i * 42) + (wo?.dy || 0);
      if (wo?.hidden) return;
      const t = weldSymbolText(w);
      const sym = w.type === 'fillet'
        ? '<polygon points="22,0 22,-9 31,0" />'
        : w.type === 'butt-v' ? '<polyline points="21,-9 26.5,0 32,-9" />'
          : w.type === 'butt-square' ? '<line x1="24" y1="0" x2="24" y2="-8" /><line x1="29" y1="0" x2="29" y2="-8" />'
            : '<circle cx="26.5" cy="-4.5" r="4" />';
      out.push(`
      <g class="weld-symbol" data-dim="weld:${w.id}" transform="translate(${f1(x)} ${f1(y)})" stroke="${primaryStroke}" stroke-width="0.8" fill="none">
        <line x1="0" y1="0" x2="-14" y2="16" marker-end="url(#arrow)" />
        <line x1="0" y1="0" x2="62" y2="0" />
        <line x1="0" y1="3" x2="62" y2="3" stroke-dasharray="3,2" />
        ${sym}
        ${w.bothSides ? sym.replace(/-(\d)/g, '$1') : ''}
        ${w.allAround ? '<circle cx="0" cy="0" r="3.2" />' : ''}
        ${w.fieldWeld ? '<line x1="0" y1="0" x2="0" y2="-12" /><polygon points="0,-12 7,-10 0,-8" fill="${primaryStroke}" />' : ''}
        <polyline points="66,-5 62,0 66,5" />
        <text x="18" y="-3" text-anchor="end" font-size="7.5" font-weight="800" fill="${textPrimary}" stroke="none">${escapeXml(t.left)}</text>
        ${t.right ? `<text x="35" y="-3" font-size="7.5" font-weight="800" fill="${textPrimary}" stroke="none">${escapeXml(t.right)}</text>` : ''}
        <text x="69" y="3" font-size="7.5" font-weight="800" fill="${textPrimary}" stroke="none">${escapeXml(t.tail)}</text>
      </g>`);
    });
    // manual dimensions between two picked points (aligned, ISO 129-1)
    for (const m of ov?.added || []) {
      if (dimOv(`manual:${m.id}`)?.hidden) continue;
      const [ax, ay] = m.a, [bx, by] = m.b;
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const nx = -(by - ay) / len, ny = (bx - ax) / len;
      const o = m.offset;
      const p1 = [ax + nx * o, ay + ny * o], p2 = [bx + nx * o, by + ny * o];
      let ang = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
      if (ang > 90) ang -= 180;
      if (ang < -90) ang += 180;
      const mx = (p1[0] + p2[0]) / 2 + nx * 3, my = (p1[1] + p2[1]) / 2 + ny * 3;
      const label = m.text?.trim() || fmtMm(Math.round(m.value * 10) / 10);
      out.push(`
      <g class="manual-dim" data-dim="manual:${m.id}"${dragAttr(`manual:${m.id}`)}>
        <line x1="${f1(ax)}" y1="${f1(ay)}" x2="${f1(p1[0] + nx * 3)}" y2="${f1(p1[1] + ny * 3)}" stroke="${primaryStroke}" stroke-width="0.6" />
        <line x1="${f1(bx)}" y1="${f1(by)}" x2="${f1(p2[0] + nx * 3)}" y2="${f1(p2[1] + ny * 3)}" stroke="${primaryStroke}" stroke-width="0.6" />
        <line x1="${f1(p1[0])}" y1="${f1(p1[1])}" x2="${f1(p2[0])}" y2="${f1(p2[1])}" stroke="${primaryStroke}" stroke-width="0.9" marker-start="url(#arrow)" marker-end="url(#arrow)" />
        <text x="${f1(mx)}" y="${f1(my)}" text-anchor="middle" transform="rotate(${ang.toFixed(1)} ${f1(mx)} ${f1(my)})" font-size="8" font-weight="800" fill="${textPrimary}"${ovMark(!!m.text?.trim())}>${escapeXml(label)}${m.tol ? ` <tspan font-size="6.4" fill="${textSecondary}">${escapeXml(m.tol)}</tspan>` : ''}</text>
      </g>`);
    }
    // fastener / taper-thread notes: built from the stored snapshot, never recomputed (lib/fastener/fastenerSheetNotes)
    const fastenerNotes = ov?.fastener ? fastenerSheetNotes(ov.fastener, config.lang || 'en', { x: margin + 14, y: margin + 26 }) : [];
    // free notes
    for (const n of [...fastenerNotes, ...(ov?.notes || [])]) {
      if (dimOv(`note:${n.id}`)?.hidden) continue;
      const lines = n.text.split('\n').slice(0, 6);
      out.push(`<g class="free-note" data-dim="note:${n.id}"${dragAttr(`note:${n.id}`)}>${lines.map((l, i) =>
        `<text x="${f1(n.x)}" y="${f1(n.y + i * 10)}" font-size="8" font-weight="${i === 0 ? 800 : 600}" fill="${textPrimary}">${escapeXml(l)}</text>`).join('')}</g>`);
    }
    return out.join('\n');
  })();

  function renderMfgDataTableSvg(): string {
    if (!mfgSpec?.table || dataTblRows === 0) return '';
    const tblW = 460;
    const rowH = 13;
    const headerH = 18;
    const rows = mfgSpec.table.rows.slice(0, dataTblRows);
    const tblH = headerH + rows.length * rowH;
    const tblX = sheetW - margin - tblW;
    const tblY = sheetH - margin - titleStackH - holeTblBlockH - formulaTblBlockH - tblH - 12;
    const colX = [0, 230, 300, tblW];
    const headerBg = isThemeBlueprint ? '#0284c7' : isThemeDark ? '#1e293b' : '#0f172a';
    const rowBgEven = isThemeBlueprint ? 'rgba(11, 33, 68, 0.95)' : isThemeDark ? 'rgba(15, 23, 42, 0.95)' : '#ffffff';
    const rowBgOdd = isThemeBlueprint ? 'rgba(14, 43, 85, 0.85)' : isThemeDark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc';
    const body = rows.map(([label, sym, value], i) => {
      const ry = headerH + i * rowH;
      return `
        <rect x="0" y="${ry}" width="${tblW}" height="${rowH}" fill="${i % 2 === 0 ? rowBgEven : rowBgOdd}" />
        <line x1="0" y1="${ry + rowH}" x2="${tblW}" y2="${ry + rowH}" stroke="${secondaryStroke}" stroke-width="0.5" />
        <text x="6" y="${ry + 9.3}" font-size="7.3" font-weight="700" fill="${textPrimary}">${escapeXml(label)}</text>
        <text x="${colX[1] + 6}" y="${ry + 9.3}" font-size="7.3" font-family="monospace" font-weight="700" fill="${textSecondary}">${escapeXml(sym)}</text>
        <text x="${colX[2] + 6}" y="${ry + 9.3}" font-size="7.3" font-family="monospace" font-weight="800" fill="${textPrimary}">${escapeXml(value)}</text>`;
    }).join('');
    const colLines = colX.slice(1, -1).map((x) => `<line x1="${x}" y1="0" x2="${x}" y2="${tblH}" stroke="${secondaryStroke}" stroke-width="0.6" />`).join('');
    return `
      <g class="mfg-data-table" transform="translate(${tblX}, ${tblY})">
        <rect x="0" y="0" width="${tblW}" height="${tblH}" fill="${antetBg}" stroke="${primaryStroke}" stroke-width="1.2" rx="3" />
        <rect x="0" y="0" width="${tblW}" height="${headerH}" fill="${headerBg}" />
        <text x="6" y="12" font-size="7.5" font-weight="800" fill="#ffffff">${escapeXml(t12(i18n.lang, 'PARAMETER', 'PARAMETRE'))}</text>
        <text x="${colX[1] + 6}" y="12" font-size="7.5" font-weight="800" fill="#ffffff">${escapeXml(t12(i18n.lang, 'SYMBOL', 'SEMBOL'))}</text>
        <text x="${colX[2] + 6}" y="12" font-size="7.5" font-weight="800" fill="#ffffff">${escapeXml(t12(i18n.lang, 'VALUE', 'DEĞER'))}</text>
        ${body}
        ${colLines}
        <text x="0" y="-5" font-size="8.5" font-weight="900" fill="${primaryStroke}" letter-spacing="0.5">${escapeXml(mfgSpec.table.title)}</text>
      </g>`;
  }

  function renderHoleScheduleTableSvg(): string {
    if (featureSchedule.length === 0) return '';

    const tblW = 460;
    const rowH = 15;
    const headerH = 20;
    const totalRows = Math.min(featureSchedule.length, holeRowsMax);
    const tblH = headerH + totalRows * rowH;
    const tblX = sheetW - margin - tblW;
    const tblY = sheetH - margin - titleStackH - tblH - 12;

    const colX = [0, 32, 86, 136, 186, 350, tblW];
    const headerBg = isThemeBlueprint ? '#0284c7' : isThemeDark ? '#1e293b' : '#0f172a';
    const rowBgEven = isThemeBlueprint ? 'rgba(11, 33, 68, 0.95)' : isThemeDark ? 'rgba(15, 23, 42, 0.95)' : '#ffffff';
    const rowBgOdd = isThemeBlueprint ? 'rgba(14, 43, 85, 0.85)' : isThemeDark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc';

    let rowsSvg = '';
    for (let i = 0; i < totalRows; i++) {
      const f = featureSchedule[i];
      const ry = headerH + i * rowH;
      const bg = i % 2 === 0 ? rowBgEven : rowBgOdd;
      const tagColor = f.kind === 'cut' ? '#fb7185' : '#38bdf8';
      const faceLabel = i18n.holeSchedule.faces[f.face] || f.face;

      rowsSvg += `
        <rect x="0" y="${ry}" width="${tblW}" height="${rowH}" fill="${bg}" />
        <line x1="0" y1="${ry + rowH}" x2="${tblW}" y2="${ry + rowH}" stroke="${secondaryStroke}" stroke-width="0.5" />
        
        <rect x="3" y="${ry + 2}" width="25" height="${rowH - 4}" rx="3" fill="${tagColor}" fill-opacity="0.18" stroke="${tagColor}" stroke-width="0.7" />
        <text x="15.5" y="${ry + 10.5}" text-anchor="middle" font-size="7.5" font-weight="900" fill="${tagColor}">${f.tag}</text>

        <text x="${colX[1] + 4}" y="${ry + 10.5}" font-size="7.5" font-weight="700" fill="${textSecondary}">${faceLabel}</text>
        <text x="${colX[2] + 24}" y="${ry + 10.5}" text-anchor="middle" font-size="8" font-family="monospace" font-weight="700" fill="${textPrimary}">${f.x > 0 ? '+' + f.x : f.x}</text>
        <text x="${colX[3] + 24}" y="${ry + 10.5}" text-anchor="middle" font-size="8" font-family="monospace" font-weight="700" fill="${textPrimary}">${f.y > 0 ? '+' + f.y : f.y}</text>
        <text x="${colX[4] + 4}" y="${ry + 10.5}" font-size="7.5" font-weight="600" fill="${textPrimary}">${escapeXml(f.spec)}</text>
        <text x="${colX[5] + 4}" y="${ry + 10.5}" font-size="7.5" font-weight="700" fill="${textSecondary}">${escapeXml(f.depth)}</text>
      `;
    }

    let colLines = '';
    for (let c = 1; c < colX.length - 1; c++) {
      colLines += `<line x1="${colX[c]}" y1="0" x2="${colX[c]}" y2="${tblH}" stroke="${secondaryStroke}" stroke-width="0.6" />`;
    }

    return `
      <g transform="translate(${tblX}, ${tblY})">
        <rect x="0" y="0" width="${tblW}" height="${tblH}" fill="${antetBg}" stroke="${primaryStroke}" stroke-width="1.2" rx="3" />
        <rect x="0" y="0" width="${tblW}" height="${headerH}" fill="${headerBg}" />
        <text x="15.5" y="13" text-anchor="middle" font-size="7.5" font-weight="900" fill="#ffffff">${i18n.holeSchedule.no}</text>
        <text x="${colX[1] + 4}" y="13" font-size="7.5" font-weight="800" fill="#ffffff">${i18n.holeSchedule.face}</text>
        <text x="${colX[2] + 24}" y="13" text-anchor="middle" font-size="7.5" font-weight="800" fill="#ffffff">${i18n.holeSchedule.x}</text>
        <text x="${colX[3] + 24}" y="13" text-anchor="middle" font-size="7.5" font-weight="800" fill="#ffffff">${i18n.holeSchedule.y}</text>
        <text x="${colX[4] + 4}" y="13" font-size="7.5" font-weight="800" fill="#ffffff">${i18n.holeSchedule.spec}</text>
        <text x="${colX[5] + 4}" y="13" font-size="7.5" font-weight="800" fill="#ffffff">${i18n.holeSchedule.depth}</text>

        ${rowsSvg}
        ${colLines}

        <text x="0" y="-5" font-size="8.5" font-weight="900" fill="${primaryStroke}" letter-spacing="0.5">
          ${escapeXml(i18n.holeSchedule.title(featureSchedule.length))}
        </text>
      </g>
    `;
  }

  function renderManufacturingFormulasTableSvg(): string {
    const rawFormulas = extractManufacturingFormulas(partsToDraw, lang);
    if (rawFormulas.length === 0) return '';

    const uniqueFormulas: ExtractedFormulaItem[] = [];
    const seen = new Set<string>();
    for (const f of rawFormulas) {
      const key = `${f.partName}-${f.label}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueFormulas.push(f);
      }
      if (uniqueFormulas.length >= 6) break;
    }

    const tblW = 460;
    const rowH = 15;
    const headerH = 20;
    const tblH = headerH + uniqueFormulas.length * rowH;

    const hasHoles = featureSchedule.length > 0;
    const holeTblHeight = hasHoles ? (20 + Math.min(featureSchedule.length, holeRowsMax) * 15 + 16) : 0;
    const tblX = sheetW - margin - tblW;
    const tblY = sheetH - margin - titleStackH - holeTblHeight - tblH - 12;

    const colX = [0, 140, 270, 375, tblW];
    const headerBg = isThemeBlueprint ? '#0284c7' : isThemeDark ? '#1e293b' : '#0f172a';
    const rowBgEven = isThemeBlueprint ? 'rgba(11, 33, 68, 0.95)' : isThemeDark ? 'rgba(15, 23, 42, 0.95)' : '#ffffff';
    const rowBgOdd = isThemeBlueprint ? 'rgba(14, 43, 85, 0.85)' : isThemeDark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc';

    let rowsSvg = '';
    for (let i = 0; i < uniqueFormulas.length; i++) {
      const item = uniqueFormulas[i];
      const ry = headerH + i * rowH;
      const bg = i % 2 === 0 ? rowBgEven : rowBgOdd;
      const cleanFormula = item.formula.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const cleanLabel = item.label.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const cleanResult = item.result.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

      rowsSvg += `
        <rect x="0" y="${ry}" width="${tblW}" height="${rowH}" fill="${bg}" />
        <line x1="0" y1="${ry + rowH}" x2="${tblW}" y2="${ry + rowH}" stroke="${secondaryStroke}" stroke-width="0.5" />
        
        <text x="6" y="${ry + 10.5}" font-size="7.5" font-weight="700" fill="${textPrimary}">${cleanLabel}</text>
        <text x="${colX[1] + 6}" y="${ry + 10.5}" font-size="7.5" font-family="monospace" font-weight="600" fill="${textSecondary}">${cleanFormula}</text>
        <text x="${colX[2] + 6}" y="${ry + 10.5}" font-size="7.5" font-family="monospace" font-weight="800" fill="${isThemeBlueprint ? '#38bdf8' : '#0284c7'}">${cleanResult}</text>
        <text x="${colX[3] + 6}" y="${ry + 10.5}" font-size="7" font-weight="700" fill="${textSecondary}">${item.standard || 'ISO'}</text>
      `;
    }

    let colLines = '';
    for (let c = 1; c < colX.length - 1; c++) {
      colLines += `<line x1="${colX[c]}" y1="0" x2="${colX[c]}" y2="${tblH}" stroke="${secondaryStroke}" stroke-width="0.6" />`;
    }

    return `
      <g transform="translate(${tblX}, ${tblY})">
        <rect x="0" y="0" width="${tblW}" height="${tblH}" fill="${antetBg}" stroke="${primaryStroke}" stroke-width="1.2" rx="3" />
        <rect x="0" y="0" width="${tblW}" height="${headerH}" fill="${headerBg}" />
        <text x="6" y="13" font-size="7.5" font-weight="800" fill="#ffffff">${i18n.mfgTable.param}</text>
        <text x="${colX[1] + 6}" y="13" font-size="7.5" font-weight="800" fill="#ffffff">${i18n.mfgTable.formula}</text>
        <text x="${colX[2] + 6}" y="13" font-size="7.5" font-weight="800" fill="#ffffff">${i18n.mfgTable.value}</text>
        <text x="${colX[3] + 6}" y="13" font-size="7.5" font-weight="800" fill="#ffffff">${i18n.mfgTable.standard}</text>

        ${rowsSvg}
        ${colLines}

        <text x="0" y="-5" font-size="8.5" font-weight="900" fill="${primaryStroke}" letter-spacing="0.5">
          ${escapeXml(i18n.mfgTable.title(uniqueFormulas.length))}
        </text>
      </g>
    `;
  }

  function renderBomTableSvg(): string {
    if (!showBomTable || bomRows.length === 0) return '';

    const tblW = isA2 ? 580 : 490;
    const rowH = 17;
    const headerH = 22;
    const maxDisplayRows = isA2 ? 24 : isA3 ? 16 : 10;
    const hasMore = bomRows.length > maxDisplayRows;
    const totalRows = hasMore ? maxDisplayRows - 1 : Math.min(bomRows.length, maxDisplayRows);
    const tblH = headerH + (hasMore ? totalRows + 1 : totalRows) * rowH;

    // Top right position on sheet
    const tblX = sheetW - margin - tblW;
    const tblY = margin + 26;

    const colX = isA2
      ? [0, 42, 200, 246, 376, 496, tblW]
      : [0, 36, 160, 200, 310, 418, tblW];

    const headerBg = isThemeBlueprint ? '#0284c7' : isThemeDark ? '#1e293b' : '#0f172a';
    const rowBgEven = isThemeBlueprint ? 'rgba(11, 33, 68, 0.95)' : isThemeDark ? 'rgba(15, 23, 42, 0.95)' : '#ffffff';
    const rowBgOdd = isThemeBlueprint ? 'rgba(14, 43, 85, 0.85)' : isThemeDark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc';

    let rowsSvg = '';
    for (let idx = 0; idx < totalRows; idx++) {
      const row = bomRows[idx];
      const ry = headerH + idx * rowH;
      const bg = idx % 2 === 0 ? rowBgEven : rowBgOdd;
      const fName = fitSvgText(row.name || '', colX[2] - colX[1] - 10, 8, 6.2);
      const fMat = fitSvgText(row.material || '', colX[4] - colX[3] - 10, 7.5, 6);
      const fDim = fitSvgText(row.dimensions || '', colX[5] - colX[4] - 10, 7.5, 6);

      rowsSvg += `
        <rect x="0" y="${ry}" width="${tblW}" height="${rowH}" fill="${bg}" />
        <line x1="0" y1="${ry + rowH}" x2="${tblW}" y2="${ry + rowH}" stroke="${secondaryStroke}" stroke-width="0.5" />
        
        <!-- Poz badge -->
        <circle cx="${colX[0] + (colX[1] - colX[0]) / 2}" cy="${ry + rowH / 2}" r="7" fill="${isThemeBlueprint ? '#38bdf8' : '#0284c7'}" fill-opacity="0.2" stroke="${isThemeBlueprint ? '#38bdf8' : '#0284c7'}" stroke-width="0.8" />
        <text x="${colX[0] + (colX[1] - colX[0]) / 2}" y="${ry + rowH / 2 + 3}" text-anchor="middle" font-size="8" font-weight="900" fill="${isThemeBlueprint ? '#38bdf8' : '#0284c7'}">${row.poz}</text>

        <!-- Description / Name -->
        <text x="${colX[1] + 6}" y="${ry + rowH / 2 + 3}" font-size="${fName.size}" font-weight="700" fill="${textPrimary}">${fName.text}</text>

        <!-- Qty -->
        <text x="${colX[2] + (colX[3] - colX[2]) / 2}" y="${ry + rowH / 2 + 3}" text-anchor="middle" font-size="8" font-weight="800" fill="${textPrimary}">${row.qty}</text>

        <!-- Material -->
        <text x="${colX[3] + 6}" y="${ry + rowH / 2 + 3}" font-size="${fMat.size}" font-weight="600" fill="${textSecondary}">${fMat.text}</text>

        <!-- Dimensions -->
        <text x="${colX[4] + 6}" y="${ry + rowH / 2 + 3}" font-size="${fDim.size}" font-family="monospace" font-weight="600" fill="${textSecondary}">${fDim.text}</text>

        <!-- Mass -->
        <text x="${colX[5] + 6}" y="${ry + rowH / 2 + 3}" font-size="7.5" font-family="monospace" font-weight="700" fill="${textPrimary}">${row.totalMassKg} kg</text>
      `;
    }

    if (hasMore) {
      const ry = headerH + totalRows * rowH;
      const bg = totalRows % 2 === 0 ? rowBgEven : rowBgOdd;
      const remainingCount = bomRows.length - totalRows;
      const moreMsg = t12f(i18n.lang, '+ {remainingCount} more items (see Engineering Passport)', '+ {remainingCount} diğer parça (Mühendislik Pasaportuna bakınız)', { remainingCount });
      rowsSvg += `
        <rect x="0" y="${ry}" width="${tblW}" height="${rowH}" fill="${bg}" />
        <line x1="0" y1="${ry + rowH}" x2="${tblW}" y2="${ry + rowH}" stroke="${secondaryStroke}" stroke-width="0.5" />
        <text x="${colX[1] + 6}" y="${ry + rowH / 2 + 3}" font-size="7.5" font-style="italic" font-weight="600" fill="${textSecondary}">${moreMsg}</text>
      `;
    }

    let colLines = '';
    for (let c = 1; c < colX.length - 1; c++) {
      colLines += `<line x1="${colX[c]}" y1="0" x2="${colX[c]}" y2="${tblH}" stroke="${secondaryStroke}" stroke-width="0.6" />`;
    }

    const titleStr = t12(
      i18n.lang,
      '📋 BILL OF MATERIALS (BOM / ISO 7573)',
      '📋 MALZEME LİSTESİ / PARÇA ÇİZELGESİ (BOM - ISO 7573)'
    );

    return `
      <!-- BOM TABLE -->
      <g transform="translate(${tblX}, ${tblY})">
        <rect x="0" y="0" width="${tblW}" height="${tblH}" fill="${antetBg}" stroke="${primaryStroke}" stroke-width="1.3" rx="3" />
        <rect x="0" y="0" width="${tblW}" height="${headerH}" fill="${headerBg}" />

        <text x="${colX[0] + (colX[1] - colX[0]) / 2}" y="14" text-anchor="middle" font-size="7.5" font-weight="900" fill="#ffffff">${t12(i18n.lang, 'ITEM', 'POZ')}</text>
        <text x="${colX[1] + 6}" y="14" font-size="7.5" font-weight="800" fill="#ffffff">${t12(i18n.lang, 'DESCRIPTION', 'PARÇA TANIMI')}</text>
        <text x="${colX[2] + (colX[3] - colX[2]) / 2}" y="14" text-anchor="middle" font-size="7.5" font-weight="800" fill="#ffffff">${t12(i18n.lang, 'QTY', 'ADET')}</text>
        <text x="${colX[3] + 6}" y="14" font-size="7.5" font-weight="800" fill="#ffffff">${t12(i18n.lang, 'MATERIAL', 'MALZEME')}</text>
        <text x="${colX[4] + 6}" y="14" font-size="7.5" font-weight="800" fill="#ffffff">${t12(i18n.lang, 'DIMENSIONS (mm)', 'BOYUT (mm)')}</text>
        <text x="${colX[5] + 6}" y="14" font-size="7.5" font-weight="800" fill="#ffffff">${t12(i18n.lang, 'MASS', 'KÜTLE')}</text>

        ${rowsSvg}
        ${colLines}

        <text x="0" y="-6" font-size="9" font-weight="900" fill="${primaryStroke}" letter-spacing="0.5">
          ${escapeXml(titleStr)}
        </text>
      </g>
    `;
  }

  function renderBalloonsSvg(): string {
    if (!showBalloons || !isAssembly || bomRows.length === 0) return '';

    const balloonElements: string[] = [];
    const maxBalloons = isA2 ? 14 : 10;
    const rowsToAnnotate = bomRows.slice(0, maxBalloons);

    // 1. Gather representative visible parts and their 2D projected coordinates
    interface BalloonCandidate {
      row: DrawingBomRow;
      vX: number;
      vY: number;
      vZ: number;
      angle: number;
    }

    const candidates: BalloonCandidate[] = [];

    for (const row of rowsToAnnotate) {
      // Find all parts belonging to this BOM item
      const matchingParts = partsToDraw.filter(p => {
        if (!p.visible) return false;
        if (p.id === row.partId) return true;
        const cleanName = normalizeBomPartName(p.name || p.kind);
        return cleanName === row.name;
      });

      if (matchingParts.length === 0) continue;

      // Select the part instance that is most visible / furthest from center
      let bestScore = -Infinity;
      let bestVX = 0, bestVY = 0, bestVZ = 0;

      // A dozen instances are enough to pick a well-exposed leader anchor (a 240-needle row used to tessellate every needle).
      for (const part of matchingParts.slice(0, 12)) {
        const off = (showExplodedView && partExplodedOffsets.get(part.id)) || new THREE.Vector3(0, 0, 0);
        const partPos = [part.position.x / 10, part.position.y / 10, part.position.z / 10];
        const partRot = [
          (part.rotation.x * Math.PI) / 180,
          (part.rotation.y * Math.PI) / 180,
          (part.rotation.z * Math.PI) / 180,
        ];
        const sx = part.scale?.x ?? 1;
        const sy = part.scale?.y ?? 1;
        const sz = part.scale?.z ?? 1;
        const euler = new THREE.Euler(partRot[0], partRot[1], partRot[2], 'XYZ');
        const matrix = new THREE.Matrix4().compose(
          new THREE.Vector3(partPos[0], partPos[1], partPos[2]),
          new THREE.Quaternion().setFromEuler(euler),
          new THREE.Vector3(sx, sy, sz)
        );

        const geom = geomFor(part);
        if (!geom.boundingBox) geom.computeBoundingBox();
        const bbox = geom.boundingBox;
        const localPt = bbox ? bbox.getCenter(new THREE.Vector3()) : new THREE.Vector3();
        if (bbox) {
          localPt.x += (bbox.max.x - bbox.min.x) * 0.2;
          localPt.y += (bbox.max.y - bbox.min.y) * 0.2;
        }
        localPt.applyMatrix4(matrix).multiplyScalar(10);
        localPt.add(off);

        const rx = localPt.x - centerX;
        const ry = localPt.y - centerY;
        const rz = localPt.z - centerZ;
        const x_y = rx * cosY + rz * sinY;
        const z_y = -rx * sinY + rz * cosY;
        const y_x = ry * cosX - z_y * sinX;
        const z_x = ry * sinX + z_y * cosX;

        const vX = x_y * isoViewScale;
        const vY = -y_x * isoViewScale;
        const vZ = z_x;

        // Favor parts further from assembly center and in foreground (higher vZ)
        const distFromCenter = Math.hypot(vX, vY);
        const score = distFromCenter + vZ * 0.15;

        if (score > bestScore) {
          bestScore = score;
          bestVX = vX;
          bestVY = vY;
          bestVZ = vZ;
        }
      }

      const angle = Math.atan2(bestVY, bestVX);
      candidates.push({
        row,
        vX: bestVX,
        vY: bestVY,
        vZ: bestVZ,
        angle,
      });
    }

    if (candidates.length === 0) return '';

    // 2. Sort candidates by angle around view center to guarantee non-crossing leaders
    candidates.sort((a, b) => a.angle - b.angle);

    // 3. Compute bounding radius for perimeter orbit
    let maxProjectedRadius = 60;
    for (const c of candidates) {
      const r = Math.hypot(c.vX, c.vY);
      if (r > maxProjectedRadius) maxProjectedRadius = r;
    }

    const orbitRadius = Math.max(maxProjectedRadius + (isA2 ? 55 : 45), isA2 ? 160 : 120);
    // Wider than tall for drawing sheets, clamped to the iso box so balloons stay clear of the
    // BOM, the schedules and the view title.
    const Rx = Math.max(maxProjectedRadius + 18, Math.min(orbitRadius * 1.22, isoBoxW / 2 - 16));
    const Ry = Math.max(maxProjectedRadius * 0.7 + 14, Math.min(orbitRadius * 0.92, isoBoxH / 2 - 16));
    const totalCount = candidates.length;

    // 4. Distribute balloon positions monotonically along the elliptical perimeter
    candidates.forEach((cand, idx) => {
      // Blend candidate's actual angle with uniform angular slot around the ellipse
      const uniformAngle = -Math.PI + (idx + 0.5) * ((2 * Math.PI) / totalCount);
      // Angular interpolation: preserves topological order (no crossing!) while keeping close to part
      const blendedAngle = cand.angle * 0.4 + uniformAngle * 0.6;

      const bx = Math.cos(blendedAngle) * Rx;
      const by = Math.sin(blendedAngle) * Ry;

      // Horizontal leader dogleg landing shelf (14px)
      const isRight = bx >= cand.vX;
      const kneeX = isRight ? bx - 14 : bx + 14;
      const kneeY = by;
      const balloonRadius = 11;

      balloonElements.push(`
        <!-- Balloon Item ${cand.row.poz} -->
        <g class="cad-balloon" data-poz="${cand.row.poz}">
          <!-- Origin dot on visible part surface -->
          <circle cx="${cand.vX.toFixed(1)}" cy="${cand.vY.toFixed(1)}" r="2.5" fill="${primaryStroke}" />
          <!-- Non-crossing dogleg leader line -->
          <polyline points="${cand.vX.toFixed(1)},${cand.vY.toFixed(1)} ${kneeX.toFixed(1)},${kneeY.toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)}" fill="none" stroke="${primaryStroke}" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" />
          <!-- Circular Item Find Badge -->
          <circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="${balloonRadius}" fill="${antetBg}" stroke="${primaryStroke}" stroke-width="1.6" />
          <!-- Poz Number (Item ID) -->
          <text x="${bx.toFixed(1)}" y="${(by + 3.8).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="900" fill="${textPrimary}">${cand.row.poz}</text>
        </g>
      `);
    });

    return balloonElements.join('\n');
  }

  const holeScheduleTableSvg = renderHoleScheduleTableSvg();
  const formulasTableSvg = renderManufacturingFormulasTableSvg();
  const bomTableSvg = renderBomTableSvg();

  // Flat pattern view and bend table (movable / hideable like every annotation)
  const flatStyle = {
    primary: primaryStroke, secondary: secondaryStroke, text: textPrimary, text2: textSecondary, centre: centerlineColor, bg: antetBg,
    headerBg: isThemeBlueprint ? '#0284c7' : isThemeDark ? '#1e293b' : '#0f172a',
    rowEven: isThemeBlueprint ? 'rgba(11, 33, 68, 0.95)' : isThemeDark ? 'rgba(15, 23, 42, 0.95)' : '#ffffff',
    rowOdd: isThemeBlueprint ? 'rgba(14, 43, 85, 0.85)' : isThemeDark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc',
  };
  const flatViewSvg = flatShown && flatFp && flatBox ? (() => {
    // sheet 2/2 may enlarge the developed view up to 1:1 (ISO 5455); sheet 1 never exceeds the sheet scale
    const maxFlat = sheetRole === 'flat' ? Math.max(drawingScale, 1) : drawingScale;
    const fs = flatViewScale(flatFp, flatBox.x1 - flatBox.x0, flatBox.y1 - flatBox.y0, unitsPerMm, maxFlat, STANDARD_SCALES);
    return renderFlatView(flatFp, flatBox, fs, unitsPerMm, formatDrawingScale(fs), flatStyle, L12, dragAttr('flat-view')).svg;
  })() : '';
  const bendTableSvg = bendShown && flatFp
    ? renderBendTable(flatFp, sheetW - margin - BEND_TABLE_W, sheetH - margin - titleStackH - holeTblBlockH - formulaTblBlockH - dataTblBlockH - bendTableHeight(flatFp) - 12, flatStyle, L12, dragAttr('bend-table'))
    : '';

  const mfgNotes = (mfgSpec?.notes || []).slice(0, 2);
  // ISO 15787 heat treatment + operations before it, ISO 2768 general tolerance (user-editable)
  const annNotes = [
    ...(flatFp ? [flatBlankNote(flatFp, L12)] : []),
    ...(flatOnSecond ? [L12('Flat pattern and bend table: sheet 2/2', 'Açınım ve büküm tablosu: pafta 2/2')] : []),
    ...heatTreatmentLines(ov?.annotations?.heatTreatment, L12),
    generalToleranceNote(ov?.annotations?.generalTolerance, L12),
  ].filter(Boolean).slice(0, 4);
  const sheetNotes = [...(cfg.notes || []).slice(0, 7 - mfgNotes.length - annNotes.length), ...annNotes, ...mfgNotes];
  const notesW = (isPortrait ? sheetW - sheetFrame.x0 - margin - 24 : orthoX1 - margin - 20) - (ov?.annotations?.surfaces?.some((s) => s.general) ? 120 : 0);
  const notesSvg = sheetNotes.length > 0 ? `
    <g transform="translate(${(sheetFrame.x0 + 12).toFixed(1)}, ${(notesTopY + 10).toFixed(1)})">
      <text x="0" y="0" font-size="8.5" font-weight="800" fill="${textPrimary}">${i18n.notes.title}</text>
      ${sheetNotes.map((n, idx) => {
        const f = fitSvgText(n, notesW, 7.5, 6.2);
        return `<text x="5" y="${13 + idx * 10}" font-size="${f.size}" fill="${textSecondary}">${f.text}</text>`;
      }).join('\n')}
    </g>` : '';

  // overall sizes are editable like any other dimension
  const overallLbl = (k: 'x' | 'y' | 'z') => applyDimOverride(`${k === 'x' ? dimW : k === 'y' ? dimH : dimD}`, undefined, dimOv(`overall-${k}`), L12);

  const revisionSvg = revTable.svg;

  return `
<svg data-paper-mm="${sheetGeo.paperW}x${sheetGeo.paperH}" data-sheet-size="${cfg.sheetSize}" data-orientation="${sheetW > sheetH ? 'landscape' : 'portrait'}" data-drawing-scale="${drawingScale}" data-view-scale="${viewScale}" data-sheet-role="${sheetRole}" data-flat-sheet="${flatFp ? (flatOnSecond || sheetRole === 'flat' ? 2 : 1) : 0}" data-section-half="${mfgBox ? ((mfgBox.max[0] - mfgBox.min[0]) / 2).toFixed(1) : 0}" data-sheet="drawing" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sheetW} ${sheetH}" width="100%" height="100%" style="background:${bgColor}; font-family:'Segoe UI', -apple-system, monospace;">
  <rect x="0" y="0" width="${sheetW}" height="${sheetH}" fill="${bgColor}" />

  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="${primaryStroke}" />
    </marker>
    <!-- ISO 128 standard 45° section hatching pattern -->
    <pattern id="isoHatch45" width="8" height="8" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
      <line x1="0" y1="0" x2="0" y2="8" stroke="${primaryStroke}" stroke-width="0.75" />
    </pattern>
  </defs>

  ${renderSheetFrameSvg(sheetGeo, { primary: primaryStroke, secondary: secondaryStroke, text: textPrimary, text2: textSecondary, bg: antetBg })}
  ${revisionSvg}
  ${renderTitleBlock()}
  ${bomTableSvg}
  ${formulasTableSvg}
  ${holeScheduleTableSvg}
  ${renderMfgDataTableSvg()}
  ${notesSvg}
  ${sheetRole === 'flat' ? '' : annotationsSvg}
  ${flatViewSvg}
  ${bendTableSvg}
  ${sheetRole === 'flat' ? '' : detailSvg}
  ${flatFp && (flatOnSecond || sheetRole === 'flat') ? `<text class="sheet-number" x="${sheetW - margin - 10}" y="${margin + 16}" text-anchor="end" font-size="10" font-weight="800" fill="${textPrimary}">${escapeXml(L12('SHEET', 'PAFTA'))} ${sheetRole === 'flat' ? `2/2 — ${escapeXml(L12('FLAT PATTERN', 'AÇINIM'))}` : '1/2'}</text>` : ''}

  ${sheetRole === 'flat' ? '' : `
  <!-- 1. FRONT VIEW -->
  <g transform="translate(${frontX}, ${frontY})">
    <text x="0" y="${sh / 2 + 38}" text-anchor="middle" font-size="10.5" font-weight="800" fill="${textPrimary}">${i18n.views.front}</text>
    ${frontSvg}
    ${frontViewGearsSvg}

    <!-- Cutting Line A-A on Front View -->
    ${showSectionView ? `
    <g class="section-plane" data-section-offset="${sectionOffset}" transform="translate(${(sectionOffset * viewScale).toFixed(1)} 0)">
      <!-- ISO 128-44: long-dash-dot cutting line, thick ends, arrows in the viewing direction -->
      <line x1="0" y1="${-sh / 2 - 14}" x2="0" y2="${sh / 2 + 14}" stroke="${primaryStroke}" stroke-width="0.8" stroke-dasharray="14,3,3,3" />
      <line x1="0" y1="${-sh / 2 - 24}" x2="0" y2="${-sh / 2 - 10}" stroke="${primaryStroke}" stroke-width="2.2" />
      <line x1="0" y1="${sh / 2 + 10}" x2="0" y2="${sh / 2 + 24}" stroke="${primaryStroke}" stroke-width="2.2" />
      <line x1="0" y1="${-sh / 2 - 24}" x2="16" y2="${-sh / 2 - 24}" stroke="${primaryStroke}" stroke-width="1.6" marker-end="url(#arrow)" />
      <line x1="0" y1="${sh / 2 + 24}" x2="16" y2="${sh / 2 + 24}" stroke="${primaryStroke}" stroke-width="1.6" marker-end="url(#arrow)" />
      <text x="22" y="${-sh / 2 - 20}" font-size="12" font-weight="900" fill="${primaryStroke}">A</text>
      <text x="22" y="${sh / 2 + 28}" font-size="12" font-weight="900" fill="${primaryStroke}">A</text>
    </g>
    ` : ''}

    <!-- Centerlines -->
    ${legacyCross ? `<g data-layer="CENTER">${legacyCrossSvg(sw, sh)}</g>` : frontCentreSvg}

    ${frontViewHolesSvg}
    ${mfgViewSvg.front.join("")}

    <!-- Width Dimension -->
    ${coveredOverall.x || isHidden('overall-x') ? '' : `<g class="overall-dim" data-dim="overall-x"${dragAttr('overall-x')}>
    <line x1="${-sw / 2}" y1="${sh / 2 + 16}" x2="${sw / 2}" y2="${sh / 2 + 16}" stroke="${primaryStroke}" stroke-width="1.2" marker-start="url(#arrow)" marker-end="url(#arrow)" />
    <line x1="${-sw / 2}" y1="${sh / 2 + 4}" x2="${-sw / 2}" y2="${sh / 2 + 22}" stroke="${primaryStroke}" stroke-width="0.8" />
    <line x1="${sw / 2}" y1="${sh / 2 + 4}" x2="${sw / 2}" y2="${sh / 2 + 22}" stroke="${primaryStroke}" stroke-width="0.8" />
    <text x="0" y="${sh / 2 + 13}" text-anchor="middle" font-size="8.5" font-weight="700" fill="${textPrimary}"${ovMark(overallLbl('x').overridden)}>${escapeXml(overallLbl('x').label)}</text></g>`}

    <!-- Height Dimension -->
    ${coveredOverall.y || isHidden('overall-y') ? '' : `<g class="overall-dim" data-dim="overall-y"${dragAttr('overall-y')}>
    <line x1="${-sw / 2 - 16}" y1="${-sh / 2}" x2="${-sw / 2 - 16}" y2="${sh / 2}" stroke="${primaryStroke}" stroke-width="1.2" marker-start="url(#arrow)" marker-end="url(#arrow)" />
    <line x1="${-sw / 2 - 22}" y1="${-sh / 2}" x2="${-sw / 2 - 4}" y2="${-sh / 2}" stroke="${primaryStroke}" stroke-width="0.8" />
    <line x1="${-sw / 2 - 22}" y1="${sh / 2}" x2="${-sw / 2 - 4}" y2="${sh / 2}" stroke="${primaryStroke}" stroke-width="0.8" />
    <text x="${-sw / 2 - 20}" y="3" text-anchor="middle" transform="rotate(-90 ${-sw / 2 - 20} 0)" font-size="8.5" font-weight="700" fill="${textPrimary}"${ovMark(overallLbl('y').overridden)}>${escapeXml(overallLbl('y').label)}</text></g>`}
  </g>

  <!-- 2. TOP VIEW -->
  <g transform="translate(${topX}, ${topY})">
    <text x="0" y="${isFirstAngle ? sd / 2 + 30 : -sd / 2 - 22}" text-anchor="middle" font-size="10.5" font-weight="800" fill="${textPrimary}">${i18n.views.top}</text>
    ${topSvg}
    ${topViewGearsSvg}

    ${legacyCross ? `<g data-layer="CENTER">${legacyCrossSvg(sw, sd)}</g>` : topCentreSvg}

    ${topViewHolesSvg}
    ${mfgViewSvg.top.join("")}

    <!-- Depth Dimension -->
    ${coveredOverall.z || isHidden('overall-z') ? '' : `<g class="overall-dim" data-dim="overall-z"${dragAttr('overall-z')}>
    <line x1="${sw / 2 + 16}" y1="${-sd / 2}" x2="${sw / 2 + 16}" y2="${sd / 2}" stroke="${primaryStroke}" stroke-width="1.2" marker-start="url(#arrow)" marker-end="url(#arrow)" />
    <line x1="${sw / 2 + 4}" y1="${-sd / 2}" x2="${sw / 2 + 22}" y2="${-sd / 2}" stroke="${primaryStroke}" stroke-width="0.8" />
    <line x1="${sw / 2 + 4}" y1="${sd / 2}" x2="${sw / 2 + 22}" y2="${sd / 2}" stroke="${primaryStroke}" stroke-width="0.8" />
    <text x="${sw / 2 + 24}" y="3" text-anchor="middle" transform="rotate(90 ${sw / 2 + 24} 0)" font-size="8.5" font-weight="700" fill="${textPrimary}"${ovMark(overallLbl('z').overridden)}>${escapeXml(overallLbl('z').label)}</text></g>`}
  </g>

  <!-- 3. RIGHT SIDE VIEW -->
  <g transform="translate(${rightX}, ${rightY})">
    <text x="0" y="${sh / 2 + 38}" text-anchor="middle" font-size="10.5" font-weight="800" fill="${textPrimary}">${sideView === 'left' ? i18n.views.sideLeft : i18n.views.side}</text>
    ${rightSvg}
    ${rightViewGearsSvg}

    ${legacyCross ? `<g data-layer="CENTER">${legacyCrossSvg(sd, sh)}</g>` : sideCentreSvg}

    ${rightViewHolesSvg}
    ${mfgViewSvg.side.join("")}
  </g>

  <!-- 4. SECTION VIEW A-A -->
  ${showSectionView ? `
  <g transform="translate(${secX}, ${secY})">
    <text x="0" y="${sh / 2 + 38}" text-anchor="middle" font-size="10.5" font-weight="800" fill="${primaryStroke}">
      ${t12f(i18n.lang, 'SECTION VIEW A-A ({scale})', 'A-A KESİT GÖRÜNÜŞÜ ({scale})', { scale: formatDrawingScale(drawingScale) })}
    </text>
    ${secSvg}
    ${secThreadSvg}
    ${secViewGearsSvg}

    ${legacyCross ? `<g data-layer="CENTER">${legacyCrossSvg(sd, sh)}</g>` : secCentreSvg}
  </g>
  ` : ''}

  <!-- 5. 3D ISOMETRIC / EXPLODED PROJECTION WITH BALLOONS -->
  ${isoRoom ? `<g transform="translate(${isoX}, ${isoY})">
    <text x="0" y="${isoTitleY.toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="800" fill="${textPrimary}">
      ${showExplodedView
        ? escapeXml(t12(i18n.lang, 'EXPLODED ASSEMBLY VIEW & ITEM BALLOONS', 'PATLATILMIŞ MONTAJ GÖRÜNÜMÜ & PARÇA POZLARI'))
        : i18n.views.isometric}
    </text>
    ${isoSvg}
    ${renderBalloonsSvg()}
  </g>` : ''}`}
</svg>
  `.trim();
}

/**
 * Generates an appendix sheet with full engineering calculation matrix and manufacturing passport
 */
export function generateEngineeringPassportSVG(
  target: DesignPart | DesignPart[],
  massProps: MassProperties,
  config: Partial<DrawingSheetConfig> = {}
): string {
  const partsToDraw: DesignPart[] = Array.isArray(target) ? target : [target];
  const lang = config.lang || 'en';
  const i18n = getDrawingI18n(lang);

  const sheetW = config.sheetSize === 'A4' ? 842 : config.sheetSize === 'A2' ? 1684 : 1188;
  const sheetH = config.sheetSize === 'A4' ? 595 : config.sheetSize === 'A2' ? 1188 : 842;
  const margin = 20;

  const isThemeBlueprint = config.colorTheme === 'blueprint';
  const isThemeDark = config.colorTheme === 'dark';

  const bgColor = isThemeBlueprint ? '#091833' : isThemeDark ? '#080c14' : '#ffffff';
  const primaryStroke = isThemeBlueprint ? '#38bdf8' : isThemeDark ? '#38bdf8' : '#0f172a';
  const secondaryStroke = isThemeBlueprint ? '#0284c7' : isThemeDark ? '#1e293b' : '#cbd5e1';
  const textPrimary = isThemeBlueprint ? '#f0f9ff' : isThemeDark ? '#f8fafc' : '#0f172a';
  const textSecondary = isThemeBlueprint ? '#7dd3fc' : isThemeDark ? '#94a3b8' : '#64748b';
  const antetBg = isThemeBlueprint ? '#040d1a' : isThemeDark ? '#020617' : '#ffffff';
  const headerBg = isThemeBlueprint ? '#0284c7' : isThemeDark ? '#1e293b' : '#0f172a';

  const formulas = extractManufacturingFormulas(partsToDraw, lang);

  const tblW = sheetW - margin * 2 - 40;
  const colX = [0, 240, 520, 740, tblW];
  const rowH = 22;
  const headerH = 28;

  let formulaRowsSvg = '';
  formulas.forEach((item, idx) => {
    const ry = headerH + idx * rowH;
    const bg = idx % 2 === 0
      ? (isThemeBlueprint ? 'rgba(11, 33, 68, 0.95)' : isThemeDark ? 'rgba(15, 23, 42, 0.95)' : '#ffffff')
      : (isThemeBlueprint ? 'rgba(14, 43, 85, 0.85)' : isThemeDark ? 'rgba(30, 41, 59, 0.7)' : '#f8fafc');

    const cleanFormula = item.formula.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const cleanLabel = item.label.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const cleanResult = item.result.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    formulaRowsSvg += `
      <rect x="0" y="${ry}" width="${tblW}" height="${rowH}" fill="${bg}" />
      <line x1="0" y1="${ry + rowH}" x2="${tblW}" y2="${ry + rowH}" stroke="${secondaryStroke}" stroke-width="0.5" />
      <text x="12" y="${ry + 15}" font-size="9" font-weight="700" fill="${textPrimary}">${item.partName} · ${cleanLabel}</text>
      <text x="${colX[1] + 12}" y="${ry + 15}" font-size="9" font-family="monospace" font-weight="600" fill="${textSecondary}">${cleanFormula}</text>
      <text x="${colX[2] + 12}" y="${ry + 15}" font-size="9.5" font-family="monospace" font-weight="800" fill="${isThemeBlueprint ? '#38bdf8' : '#0284c7'}">${cleanResult}</text>
      <text x="${colX[3] + 12}" y="${ry + 15}" font-size="8.5" font-weight="700" fill="${textSecondary}">${item.standard || 'ISO / DIN'}</text>
    `;
  });

  const tblH = headerH + formulas.length * rowH;

  const allNotes: string[] = [];
  partsToDraw.forEach(p => {
    if (p.manufacturingNotes) {
      p.manufacturingNotes.forEach(n => {
        let cleanNote = n;
        if (lang !== 'tr') {
          if (cleanNote.includes('Standart:')) cleanNote = cleanNote.replace('Standart:', 'Standard:').replace('Kalite Sınıfı:', 'Quality Class:');
          if (cleanNote.includes('Profil:')) cleanNote = cleanNote.replace('Profil:', 'Profile:').replace('Kavrama Açısı', 'Pressure Angle').replace('Helis Açısı', 'Helix Angle');
          if (cleanNote.includes('Malzeme & Isıl İşlem:')) cleanNote = cleanNote.replace('Malzeme & Isıl İşlem:', 'Material & Heat Treatment:').replace('Sementasyon Çeliği', 'Case Hardening Steel').replace('Sertlik:', 'Hardness:');
        }
        if (!allNotes.includes(cleanNote)) allNotes.push(cleanNote);
      });
    }
  });

  return `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sheetW} ${sheetH}" width="100%" height="100%" style="background:${bgColor}; font-family:'Segoe UI', -apple-system, monospace;">
  <rect x="0" y="0" width="${sheetW}" height="${sheetH}" fill="${bgColor}" />

  <rect x="${margin}" y="${margin}" width="${sheetW - margin * 2}" height="${sheetH - margin * 2}" fill="none" stroke="${primaryStroke}" stroke-width="2" />
  <rect x="${margin + 4}" y="${margin + 4}" width="${sheetW - margin * 2 - 8}" height="${sheetH - margin * 2 - 8}" fill="none" stroke="${secondaryStroke}" stroke-width="0.7" />

  <!-- Header Banner -->
  <g transform="translate(${margin + 20}, ${margin + 40})">
    <text x="0" y="0" font-size="16" font-weight="900" fill="${primaryStroke}" letter-spacing="0.5">
      📐 ${i18n.mfgTable.appendixTitle}
    </text>
    <text x="0" y="20" font-size="9.5" font-weight="600" fill="${textSecondary}">
      ${i18n.mfgTable.appendixSubtitle} · ${config.projectName || 'ALU-CAD'} · ${config.date || new Date().toISOString().split('T')[0]}
    </text>
  </g>

  <!-- Formula Matrix Table -->
  <g transform="translate(${margin + 20}, ${margin + 80})">
    <rect x="0" y="0" width="${tblW}" height="${tblH}" fill="${antetBg}" stroke="${primaryStroke}" stroke-width="1.4" rx="4" />
    <rect x="0" y="0" width="${tblW}" height="${headerH}" fill="${headerBg}" />

    <text x="12" y="18" font-size="9" font-weight="800" fill="#ffffff">${i18n.mfgTable.param}</text>
    <text x="${colX[1] + 12}" y="18" font-size="9" font-weight="800" fill="#ffffff">${i18n.mfgTable.formula}</text>
    <text x="${colX[2] + 12}" y="18" font-size="9" font-weight="800" fill="#ffffff">${i18n.mfgTable.value}</text>
    <text x="${colX[3] + 12}" y="18" font-size="9" font-weight="800" fill="#ffffff">${i18n.mfgTable.standard}</text>

    ${formulaRowsSvg}
  </g>

  <!-- Notes & Quality Directives -->
  ${allNotes.length > 0 ? `
  <g transform="translate(${margin + 20}, ${margin + 100 + tblH})">
    <text x="0" y="0" font-size="11" font-weight="800" fill="${textPrimary}">🛡️ ${i18n.mfgTable.notesTitle}:</text>
    ${allNotes.map((n, i) => `<text x="12" y="${20 + i * 16}" font-size="9" fill="${textSecondary}">• ${n}</text>`).join('\n')}
  </g>` : ''}
</svg>
  `.trim();
}

/**
 * Generates a clean, multi-page printable HTML document containing technical drawings
 */
export function generateBatchDrawingsHTML(
  sheets: Array<{ target: DesignPart | DesignPart[]; massProps: MassProperties; config: Partial<DrawingSheetConfig> }>,
  globalTitle: string = 'ALUCALCULATOR CAD Portfolio'
): string {
  const firstSheetConfig = sheets[0]?.config || {};
  const lang = firstSheetConfig.lang || 'en';
  const i18n = getDrawingI18n(lang);

  const theme = firstSheetConfig.colorTheme || 'classic';
  const isThemeBlueprint = theme === 'blueprint';
  const isThemeDark = theme === 'dark';
  const pageBg = isThemeBlueprint ? '#091833' : isThemeDark ? '#080c14' : '#ffffff';
  const bodyBg = isThemeBlueprint ? '#040b17' : isThemeDark ? '#030712' : '#0f172a';
  const textColor = isThemeBlueprint ? '#f0f9ff' : isThemeDark ? '#f8fafc' : '#f8fafc';

  const htmlPages: string[] = [];

  sheets.forEach((item, idx) => {
    const itemConfig = { ...item.config, lang };
    const svg = generateTechnicalDrawingSVG(item.target, item.massProps, itemConfig);
    htmlPages.push(`
    <div class="drawing-page" id="page-${htmlPages.length + 1}">
      ${svg}
    </div>`);

    const targetParts = Array.isArray(item.target) ? item.target : [item.target];
    const formulas = extractManufacturingFormulas(targetParts, lang);
    if (formulas.length > 0) {
      const passportSvg = generateEngineeringPassportSVG(item.target, item.massProps, itemConfig);
      htmlPages.push(`
      <div class="drawing-page" id="page-${htmlPages.length + 1}">
        ${passportSvg}
      </div>`);
    }
  });

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="UTF-8">
  <title>${globalTitle}</title>
  <style>
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html {
      background: ${bodyBg};
      -webkit-print-color-adjust: exact !important;
    }
    body {
      background: ${bodyBg};
      color: ${textColor};
      font-family: 'Segoe UI', -apple-system, sans-serif;
      padding: 24px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 32px;
    }
    .toolbar {
      position: sticky;
      top: 12px;
      z-index: 100;
      background: rgba(15, 23, 42, 0.95);
      backdrop-filter: blur(12px);
      border: 1px solid rgba(255, 255, 255, 0.15);
      border-radius: 16px;
      padding: 10px 24px;
      display: flex;
      align-items: center;
      gap: 16px;
      box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.5);
    }
    .toolbar button {
      background: linear-gradient(135deg, #0284c7, #38bdf8);
      color: #040812;
      border: none;
      font-weight: 800;
      font-size: 13px;
      padding: 8px 18px;
      border-radius: 10px;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 6px;
      transition: all 0.2s;
    }
    .toolbar button:hover {
      filter: brightness(1.15);
      transform: translateY(-1px);
    }
    .toolbar span {
      font-size: 13px;
      color: #94a3b8;
      font-weight: 600;
    }
    .drawing-page {
      width: 100%;
      max-width: 1188px;
      background: ${pageBg} !important;
      border-radius: 12px;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.7);
      overflow: hidden;
      page-break-after: always;
      page-break-inside: avoid;
    }
    .drawing-page svg {
      width: 100%;
      height: auto;
      display: block;
      background: ${pageBg} !important;
    }

    @media print {
      @page {
        size: A3 landscape;
        margin: 0;
      }
      html, body {
        background: ${pageBg} !important;
        padding: 0 !important;
        margin: 0 !important;
        gap: 0 !important;
      }
      .toolbar {
        display: none !important;
      }
      .drawing-page {
        border-radius: 0 !important;
        box-shadow: none !important;
        max-width: none !important;
        width: 100vw !important;
        height: 100vh !important;
        page-break-after: always !important;
        page-break-inside: avoid !important;
      }
      .drawing-page svg {
        width: 100vw !important;
        height: 100vh !important;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span>${i18n.pdf.toolbarTitle(htmlPages.length)}</span>
    <button onclick="window.print()">${i18n.pdf.printButton}</button>
  </div>
  ${htmlPages.join('\n')}
</body>
</html>`;
}


