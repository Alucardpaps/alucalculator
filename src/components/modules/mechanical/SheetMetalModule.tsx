'use client';

/**
 * SheetMetalModule — v6.0 "Clear Vision"
 * Büyük, net, anlaşılır SVG görselleştirme.
 * Sol panel: input + sonuçlar. Sağ panel: büyük SVG çizim.
 */

import React, { useState, useMemo, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { Plus, Trash2, RotateCcw, AlertTriangle, CheckCircle2, Info, ChevronRight, Box, Download, ExternalLink, SplitSquareVertical } from 'lucide-react';
import { profileTurnRad, includedFromBend, din6935KFactor } from '@/lib/calculations/sheetMetalBend';
import { useSheetMetalCalculator } from '@/hooks/useSheetMetalCalculator';
import { useI18nStore } from '@/store/i18nStore';
import { useOSStore } from '@/store/osStore';
import { getSheetMetalModuleStrings } from '@/locales/sheetMetalModuleTranslations';
import { useGlobalPrecision, formatEngineeringValue } from '@/components/calculator-kit/precisionUtils';
import {
  SHEET_METAL_PRESETS,
  SheetMetalSpec,
  SheetMetalCutout,
  analyzeAllCutoutsDeformation,
  exportSheetMetalFlatPatternDXF,
  savePendingSheetMetalForStudio,
  consumePendingSheetMetalForCalculator,
} from '@/design-studio/sheetMetalEngine';
import { usePageAdapter } from '@/lib/ai/pageAdapter';
import { sheetReading } from '@/lib/ai/pageAdapters';

const SheetMetal3DPreview = dynamic(() => import('./SheetMetal3DPreview'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full min-h-[260px] flex items-center justify-center bg-[var(--bg-0)] text-xs font-mono text-cyan-400">
      3B Sac Levha Motoru Yükleniyor...
    </div>
  ),
});

interface BendRow { id: string; angle: number; radius: number; flange: number; direction: 'up' | 'down'; }
interface KTableRow { rtMin: number; rtMax: number; k: number; }

const t12 = (lang: string, en: string, tr: string) => lang === 'tr' ? tr : en;

/* ─── K-Factor Table (Heuristic rule-of-thumb steps, user-editable) ──────────
 * NOT the DIN 6935 formula: DIN 6935 uses the correction factor k = 0.65 + 0.5·lg(r/s)
 * (r/s < 5; k = 1 above), i.e. K = k/2 = 0.325 + 0.25·lg(r/s). These steps deviate from it by
 * up to ~0.075 (e.g. r/s = 1: 0.40 vs 0.325). Relabelled in the solver audit (AUDIT_SOLVERS.md). */
const DEFAULT_K_TABLE: KTableRow[] = [
  { rtMin: 0,  rtMax: 1,        k: 0.33 },
  { rtMin: 1,  rtMax: 3,        k: 0.40 },
  { rtMin: 3,  rtMax: 5,        k: 0.45 },
  { rtMin: 5,  rtMax: Infinity, k: 0.50 },
];

/* ─── Formulas ───────────────────────────────────────────────────────────── */
function getK(rt: number, table: KTableRow[]): number {
  return table.find(r => rt >= r.rtMin && rt < r.rtMax)?.k ?? 0.50;
}
function calcBA(angle: number, R: number, k: number, t: number) {
  return (Math.PI / 180) * angle * (R + k * t);
}
function calcOSSB(angle: number, R: number, t: number) {
  const isHemming = angle >= 179.5;
  if (isHemming) return R + t;
  const safeAngle = Math.min(179.5, Math.max(0.1, angle));
  return (R + t) * Math.tan((safeAngle * Math.PI / 180) / 2);
}
function calcBD(angle: number, R: number, k: number, t: number) {
  return 2 * calcOSSB(angle, R, t) - calcBA(angle, R, k, t);
}
function calcForceTon(t: number, L: number, V: number, Rm: number) {
  if (V <= 0 || L <= 0) return 0;
  return (1.42 * Rm * t * t * L) / (V * 1000) * 0.10197;
}

/* ─── Multi Bend Geometry SVG (dynamic folding profile) ─────────────────── */
interface DrawSegment {
  type: 'line' | 'arc';
  x1?: number; y1?: number;
  x2?: number; y2?: number;
  cx?: number; cy?: number;
  r?: number;
  startAngle?: number;
  endAngle?: number;
  sweepFlag?: number;
  label?: string;
  angle?: number;
  isBend?: boolean;
}

function generateProfileSegments(
  firstFlange: number,
  bends: BendRow[],
  thickness: number,
  kTable: KTableRow[],
  mode: 'midline' | 'neutral'
): DrawSegment[] {
  const segments: DrawSegment[] = [];
  let currentPos = { x: 0, y: 0 };
  let currentAngle = 0; // 0 = right, pi/2 = up, -pi/2 = down
  
  // Calculate OSSB for all bends first
  const ossbs = bends.map(b => calcOSSB(b.angle, b.radius, thickness));
  
  // 1. First Flange Flat Length
  const ossb0 = ossbs.length > 0 ? ossbs[0] : 0;
  const len0 = Math.max(0.1, firstFlange - ossb0);
  const pStart0 = { ...currentPos };
  currentPos.x += len0 * Math.cos(currentAngle);
  currentPos.y += len0 * Math.sin(currentAngle);
  const pEnd0 = { ...currentPos };
  
  segments.push({
    type: 'line',
    x1: pStart0.x, y1: pStart0.y,
    x2: pEnd0.x, y2: pEnd0.y,
    label: `F₀`,
    angle: 0,
    isBend: false
  });
  
  // 2. Bends and subsequent flanges
  bends.forEach((bend, idx) => {
    const rBend = bend.radius;
    const rt = rBend / thickness;
    const k = getK(rt, kTable);
    
    const rCurv = mode === 'neutral' 
      ? (rBend + k * thickness) 
      : (rBend + thickness / 2);
      
    // θ is the bend angle (deviation from flat), the same angle the flat-pattern maths use.
    const devAngleRad = profileTurnRad(bend.angle);
    
    const isUp = bend.direction !== 'down';
    const sweepDir = isUp ? 1 : -1;
    
    const nx = -sweepDir * Math.sin(currentAngle);
    const ny = sweepDir * Math.cos(currentAngle);
    
    const cx = currentPos.x + rCurv * nx;
    const cy = currentPos.y + rCurv * ny;
    
    const startArcAngle = Math.atan2(currentPos.y - cy, currentPos.x - cx);
    const endArcAngle = startArcAngle + sweepDir * devAngleRad;
    
    segments.push({
      type: 'arc',
      cx, cy, r: rCurv,
      startAngle: startArcAngle,
      endAngle: endArcAngle,
      sweepFlag: isUp ? 1 : 0,
      label: `BA${idx+1}`,
      isBend: true
    });
    
    // Update position and direction angle
    currentAngle += sweepDir * devAngleRad;
    currentPos.x = cx + rCurv * Math.cos(endArcAngle);
    currentPos.y = cy + rCurv * Math.sin(endArcAngle);
    
    // Next straight flange flat length (subtract start setback and next bend's setback if it exists)
    const startOSSB = ossbs[idx];
    const endOSSB = idx + 1 < ossbs.length ? ossbs[idx + 1] : 0;
    const lenF = Math.max(0.1, bend.flange - startOSSB - endOSSB);
    
    const pStartF = { ...currentPos };
    currentPos.x += lenF * Math.cos(currentAngle);
    currentPos.y += lenF * Math.sin(currentAngle);
    const pEndF = { ...currentPos };
    
    segments.push({
      type: 'line',
      x1: pStartF.x, y1: pStartF.y,
      x2: pEndF.x, y2: pEndF.y,
      label: `F${idx+1}`,
      angle: Math.round(currentAngle * 180 / Math.PI),
      isBend: false
    });
  });
  
  return segments;
}

function getProfileBounds(segments: DrawSegment[]): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const addPoint = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  segments.forEach(seg => {
    if (seg.type === 'line') {
      addPoint(seg.x1!, seg.y1!);
      addPoint(seg.x2!, seg.y2!);
    } else if (seg.type === 'arc') {
      const cx = seg.cx!, cy = seg.cy!, r = seg.r!;
      const start = seg.startAngle!, end = seg.endAngle!;
      const steps = 8;
      for (let i = 0; i <= steps; i++) {
        const theta = start + (end - start) * (i / steps);
        addPoint(cx + r * Math.cos(theta), cy + r * Math.sin(theta));
      }
    }
  });
  if (minX === Infinity) {
    return { minX: -50, maxX: 150, minY: -50, maxY: 100 };
  }
  return { minX, maxX, minY, maxY };
}

function drawDimensionLine(
  x1: number, y1: number,
  x2: number, y2: number,
  angle: number,
  label: string,
  offsetDistance: number,
  projectX: (x: number) => number,
  projectY: (y: number) => number,
  thicknessPx: number
) {
  const dx = projectX(x2) - projectX(x1);
  const dy = projectY(y2) - projectY(y1);
  const len = Math.sqrt(dx*dx + dy*dy);
  if (len === 0) return null;
  
  const fillText = label;
  const ux = dx / len;
  const uy = dy / len;
  
  const nx = -uy;
  const ny = ux;
  
  const ox1 = projectX(x1) + offsetDistance * nx;
  const oy1 = projectY(y1) + offsetDistance * ny;
  const ox2 = projectX(x2) + offsetDistance * nx;
  const oy2 = projectY(y2) + offsetDistance * ny;
  
  const gap = 3;
  const ext = 4;
  const startShift = thicknessPx / 2 + gap;
  
  const ex1_start = projectX(x1) + startShift * (offsetDistance > 0 ? nx : -nx);
  const ey1_start = projectY(y1) + startShift * (offsetDistance > 0 ? ny : -ny);
  const ex1_end = ox1 + ext * (offsetDistance > 0 ? nx : -nx);
  const ey1_end = oy1 + ext * (offsetDistance > 0 ? ny : -ny);
  
  const ex2_start = projectX(x2) + startShift * (offsetDistance > 0 ? nx : -nx);
  const ey2_start = projectY(y2) + startShift * (offsetDistance > 0 ? ny : -ny);
  const ex2_end = ox2 + ext * (offsetDistance > 0 ? nx : -nx);
  const ey2_end = oy2 + ext * (offsetDistance > 0 ? ny : -ny);
  
  let textAngle = angle;
  if (textAngle > 90) textAngle -= 180;
  if (textAngle < -90) textAngle += 180;
  
  return (
    <g className="select-none font-mono">
      <line x1={ex1_start} y1={ey1_start} x2={ex1_end} y2={ey1_end} stroke="rgba(255,255,255,0.2)" strokeWidth="1" />
      <line x1={ex2_start} y1={ey2_start} x2={ex2_end} y2={ey2_end} stroke="rgba(255,255,255,0.2)" strokeWidth="1" />
      <line x1={ox1} y1={oy1} x2={ox2} y2={oy2} stroke="#38bdf8" strokeWidth="1" markerStart="url(#dimArrow)" markerEnd="url(#dimArrow)" />
      <g transform={`translate(${(ox1+ox2)/2}, ${(oy1+oy2)/2}) rotate(${textAngle})`}>
        <rect x={-label.length * 3.4 - 4} y="-8" width={label.length * 6.8 + 8} height="16" fill="#030710" rx="2" />
        <text x="0" y="3.5" fontSize="11" fill="#38bdf8" fontWeight="black" textAnchor="middle">{label}</text>
      </g>
    </g>
  );
}

function MultiBendGeometrySVG({
  firstFlange,
  bends,
  thickness,
  kTable
}: {
  firstFlange: number;
  bends: BendRow[];
  thickness: number;
  kTable: KTableRow[];
}) {
  const precision = useGlobalPrecision();
  const midlineSegments = useMemo(() => {
    return generateProfileSegments(firstFlange, bends, thickness, kTable, 'midline');
  }, [firstFlange, bends, thickness, kTable]);
  
  const neutralSegments = useMemo(() => {
    return generateProfileSegments(firstFlange, bends, thickness, kTable, 'neutral');
  }, [firstFlange, bends, thickness, kTable]);
  
  const apexPoints = useMemo(() => {
    const points = [{ x: 0, y: 0 }];
    let currentAngle = 0;
    let currentPos = { x: 0, y: 0 };
    
    currentPos.x += firstFlange * Math.cos(currentAngle);
    currentPos.y += firstFlange * Math.sin(currentAngle);
    points.push({ ...currentPos });
    
    bends.forEach(b => {
      const isUp = b.direction !== 'down';
      const sweepDir = isUp ? 1 : -1;
      const devAngleRad = profileTurnRad(b.angle);
      currentAngle += sweepDir * devAngleRad;
      
      currentPos.x += b.flange * Math.cos(currentAngle);
      currentPos.y += b.flange * Math.sin(currentAngle);
      points.push({ ...currentPos });
    });
    
    return points;
  }, [firstFlange, bends]);
  
  const bounds = useMemo(() => {
    return getProfileBounds(midlineSegments);
  }, [midlineSegments]);
  
  const W = 500, H = 400;
  const paddingTop = 70;
  const paddingBottom = 45;
  const paddingX = 50;
  
  const boundsWidth = Math.max(bounds.maxX - bounds.minX, 1);
  const boundsHeight = Math.max(bounds.maxY - bounds.minY, 1);
  
  const scale = Math.min(
    (W - 2 * paddingX) / boundsWidth,
    (H - paddingTop - paddingBottom) / boundsHeight
  );
  
  const offsetX = paddingX + (W - 2 * paddingX - boundsWidth * scale) / 2 - bounds.minX * scale;
  const offsetY = paddingTop + (H - paddingTop - paddingBottom - boundsHeight * scale) / 2 + bounds.maxY * scale;
  
  const projectX = (x: number) => offsetX + x * scale;
  const projectY = (y: number) => offsetY - y * scale;
  
  let midlinePathD = '';
  midlineSegments.forEach((seg, idx) => {
    if (seg.type === 'line') {
      const sx = projectX(seg.x1!);
      const sy = projectY(seg.y1!);
      const ex = projectX(seg.x2!);
      const ey = projectY(seg.y2!);
      if (idx === 0) {
        midlinePathD += `M ${sx} ${sy} L ${ex} ${ey}`;
      } else {
        midlinePathD += ` L ${ex} ${ey}`;
      }
    } else if (seg.type === 'arc') {
      const ex = projectX(seg.cx! + seg.r! * Math.cos(seg.endAngle!));
      const ey = projectY(seg.cy! + seg.r! * Math.sin(seg.endAngle!));
      const rScreen = seg.r! * scale;
      midlinePathD += ` A ${rScreen} ${rScreen} 0 0 ${seg.sweepFlag === 1 ? 0 : 1} ${ex} ${ey}`;
    }
  });
  
  let neutralPathD = '';
  neutralSegments.forEach((seg, idx) => {
    if (seg.type === 'line') {
      const sx = projectX(seg.x1!);
      const sy = projectY(seg.y1!);
      const ex = projectX(seg.x2!);
      const ey = projectY(seg.y2!);
      if (idx === 0) {
        neutralPathD += `M ${sx} ${sy} L ${ex} ${ey}`;
      } else {
        neutralPathD += ` L ${ex} ${ey}`;
      }
    } else if (seg.type === 'arc') {
      const ex = projectX(seg.cx! + seg.r! * Math.cos(seg.endAngle!));
      const ey = projectY(seg.cy! + seg.r! * Math.sin(seg.endAngle!));
      const rScreen = seg.r! * scale;
      neutralPathD += ` A ${rScreen} ${rScreen} 0 0 ${seg.sweepFlag === 1 ? 0 : 1} ${ex} ${ey}`;
    }
  });
  
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" style={{ display: 'block' }}>
      <defs>
        <linearGradient id="multiMetalGlow" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.25" />
          <stop offset="50%" stopColor="#38bdf8" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#0284c7" stopOpacity="0.20" />
        </linearGradient>
        <filter id="dimGlow">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        <marker id="dimArrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#38bdf8" />
        </marker>
        <marker id="dimArrowRad" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#a78bfa" />
        </marker>
      </defs>
      
      <pattern id="multiGrid" width="25" height="25" patternUnits="userSpaceOnUse">
        <path d="M 25 0 L 0 0 0 25" fill="none" stroke="rgba(255,255,255,0.03)" strokeWidth="0.8" />
      </pattern>
      <rect width={W} height={H} fill="url(#multiGrid)" />
      
      <path
        d={midlinePathD}
        fill="none"
        stroke="url(#multiMetalGlow)"
        strokeWidth={thickness * scale}
        strokeLinecap="butt"
        strokeLinejoin="round"
      />
      <path
        d={midlinePathD}
        fill="none"
        stroke="#0ea5e9"
        strokeWidth="1.5"
        strokeLinecap="butt"
        strokeLinejoin="round"
        opacity="0.8"
      />
      <path
        d={neutralPathD}
        fill="none"
        stroke="#f59e0b"
        strokeWidth="1.5"
        strokeDasharray="6 4"
        opacity="0.85"
        filter="url(#dimGlow)"
      />
      
      {/* ── Dimension: thickness arrow on Multi-Bend ── */}
      {(() => {
        const txVal = Math.min(12, firstFlange / 2);
        const tyVal = 0;
        const sx = projectX(txVal);
        const sy = projectY(tyVal);
        const thicknessPx = thickness * scale;
        
        return (
          <g className="select-none font-mono">
            <line x1={sx - 8} y1={sy - thicknessPx / 2} x2={sx + 8} y2={sy - thicknessPx / 2} stroke="rgba(255,255,255,0.2)" strokeWidth="1" />
            <line x1={sx - 8} y1={sy + thicknessPx / 2} x2={sx + 8} y2={sy + thicknessPx / 2} stroke="rgba(255,255,255,0.2)" strokeWidth="1" />
            <line x1={sx} y1={sy - thicknessPx / 2 - 12} x2={sx} y2={sy - thicknessPx / 2} stroke="#38bdf8" strokeWidth="1" markerEnd="url(#dimArrow)" />
            <line x1={sx} y1={sy + thicknessPx / 2 + 12} x2={sx} y2={sy + thicknessPx / 2} stroke="#38bdf8" strokeWidth="1" markerEnd="url(#dimArrow)" />
            <text x={sx - 12} y={sy + 3.5} fontSize="11" fill="#38bdf8" textAnchor="end" fontFamily="monospace" fontWeight="bold" stroke="#030710" strokeWidth="4" paintOrder="stroke fill">
              t = {formatEngineeringValue(thickness, precision, true)} mm
            </text>
          </g>
        );
      })()}
      
      {(() => {
        return apexPoints.slice(0, -1).map((pStart, i) => {
          const pEnd = apexPoints[i + 1];
          const label = i === 0 ? `F₀` : `F${i}`;
          const val = i === 0 ? firstFlange : bends[i - 1].flange;
          const labelText = `${label} = ${val} mm`;
          
          const dx = pEnd.x - pStart.x;
          const dy = pEnd.y - pStart.y;
          const angleRad = Math.atan2(dy, dx);
          const angleDeg = Math.round(angleRad * 180 / Math.PI);
          
          let offsetDistance = -35;
          if (i === 1) {
            offsetDistance = -40;
          } else if (i === 2) {
            offsetDistance = 35;
          }
          
          return (
            <React.Fragment key={i}>
              {drawDimensionLine(pStart.x, pStart.y, pEnd.x, pEnd.y, angleDeg, labelText, offsetDistance, projectX, projectY, thickness * scale)}
            </React.Fragment>
          );
        });
      })()}
      
      {midlineSegments.map((seg, i) => {
        if (seg.type !== 'arc') return null;
        const cx = seg.cx!;
        const cy = seg.cy!;
        const start = seg.startAngle!;
        const end = seg.endAngle!;
        const arcRadius = 25;
        const cxS = projectX(cx);
        const cyS = projectY(cy);
        const bendVal = bends[Math.floor(i / 2)]?.angle ?? 90;
        const R = bends[Math.floor(i / 2)]?.radius ?? 3;
        const Rs = R * scale;
        
        const sX = cxS + arcRadius * Math.cos(-start);
        const sY = cyS + arcRadius * Math.sin(-start);
        const eX = cxS + arcRadius * Math.cos(-end);
        const eY = cyS + arcRadius * Math.sin(-end);
        
        const midAngle = (start + end) / 2;
        const labelRadius = 38;
        const lxS = cxS + labelRadius * Math.cos(-midAngle);
        const lyS = cyS + labelRadius * Math.sin(-midAngle);
        
        // Inner arc target point for radial dimension
        const ax = cxS + Rs * Math.cos(-midAngle);
        const ay = cyS + Rs * Math.sin(-midAngle);
        
        // Text position for radius
        const tx = cxS - 14 * Math.cos(-midAngle);
        const ty = cyS - 14 * Math.sin(-midAngle);
        
        return (
          <g key={i} className="select-none font-mono">
            <circle cx={cxS} cy={cyS} r="2" fill="rgba(255,255,255,0.4)" />
            <path
              d={`M ${sX} ${sY} A ${arcRadius} ${arcRadius} 0 0 ${seg.sweepFlag === 1 ? 0 : 1} ${eX} ${eY}`}
              fill="none"
              stroke="#fbbf24"
              strokeWidth="1.2"
              strokeDasharray="3 2"
              opacity="0.8"
            />
            <rect x={lxS - 18} y={lyS - 8} width="36" height="16" fill="#030710" rx="2" />
            <text x={lxS} y={lyS + 3.5} fontSize="11" fill="#fbbf24" fontWeight="bold" textAnchor="middle">
              {bendVal}°
            </text>
            
            {/* Radial dimension line */}
            <line x1={cxS} y1={cyS} x2={ax} y2={ay} stroke="#a78bfa" strokeWidth="1" markerEnd="url(#dimArrowRad)" />
            <g transform={`translate(${tx}, ${ty})`}>
              <rect x="-18" y="-8" width="36" height="16" fill="#030710" rx="2" />
              <text x="0" y="3.5" fontSize="11" fill="#a78bfa" fontWeight="bold" textAnchor="middle">R{R}</text>
            </g>
          </g>
        );
      })}
      
      <text x="14" y="20" fontSize="11" fill="#94a3b8" fontFamily="monospace" fontWeight="bold" letterSpacing="2">
        AEGIS — MULTI-BEND PROFILE FOLDING VIEW
      </text>
    </svg>
  );
}

/* ─── Flat Pattern SVG (big & readable) ─────────────────────────────────── */
function FlatPatternSVG({
  bends,
  thickness,
  kTable,
  firstFlange,
  unit
}: {
  bends: BendRow[];
  thickness: number;
  kTable: KTableRow[];
  firstFlange: number;
  unit: 'metric' | 'imperial';
}) {
  const precision = useGlobalPrecision();
  const { language } = useI18nStore();

  if (bends.length === 0) return null;

  const isImp = unit === 'imperial';
  const toImp = (mm: number) => mm / 25.4;
  const fmtVal = (mm: number) => formatEngineeringValue(isImp ? toImp(mm) : mm, precision, true);

  // Build segments
  interface FlatSegment {
    label: string;
    width: number;
    start: number;
    end: number;
    isBend: boolean;
    color: string;
    direction?: 'up' | 'down';
    angle?: number;
    idx?: number;
    bendLine?: number;
  }

  const segs: FlatSegment[] = [];
  let currentDist = 0;
  const ossbs = bends.map(b => calcOSSB(b.angle, b.radius, thickness));
  const f0Flat = Math.max(0.5, firstFlange - (ossbs.length > 0 ? ossbs[0] : 0));

  // F0 segment
  segs.push({
    label: 'F₀',
    width: f0Flat,
    start: 0,
    end: f0Flat,
    isBend: false,
    color: '#38bdf8'
  });
  currentDist = f0Flat;

  bends.forEach((b, i) => {
    const rt = b.radius / thickness;
    const k = getK(rt, kTable);
    const ba = calcBA(b.angle, b.radius, k, thickness);
    const startOssb = ossbs[i];
    const endOssb = i + 1 < ossbs.length ? ossbs[i + 1] : 0;
    const fiFlat = Math.max(0.5, b.flange - startOssb - endOssb);

    // Bend segment
    segs.push({
      label: `BA${i + 1}`,
      width: ba,
      start: currentDist,
      end: currentDist + ba,
      isBend: true,
      color: b.direction === 'up' ? '#10b981' : '#f59e0b',
      direction: b.direction,
      angle: b.angle,
      idx: i + 1,
      bendLine: currentDist + ba / 2
    });
    currentDist += ba;

    // Flange segment
    segs.push({
      label: `F${i + 1}`,
      width: fiFlat,
      start: currentDist,
      end: currentDist + fiFlat,
      isBend: false,
      color: '#38bdf8'
    });
    currentDist += fiFlat;
  });

  const totalFlat = currentDist;
  const canvasW = 600;
  const canvasH = 160;
  const paddingX = 40;
  const drawW = canvasW - 2 * paddingX;
  const scale = drawW / totalFlat;

  return (
    <svg viewBox={`0 0 ${canvasW} ${canvasH}`} width="100%" style={{ display: 'block' }}>
      <defs>
        <linearGradient id="sheetMetalGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1e293b" />
          <stop offset="50%" stopColor="#334155" />
          <stop offset="100%" stopColor="#0f172a" />
        </linearGradient>
        <filter id="lineGlow">
          <feGaussianBlur stdDeviation="2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Sheet metal blank body (Sleek thin strip) */}
      <rect
        x={paddingX}
        y={70}
        width={totalFlat * scale}
        height={14}
        rx={3}
        fill="url(#sheetMetalGrad)"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="1.5"
      />

      {segs.map((seg, i) => {
        const sx = paddingX + seg.start * scale;
        const ex = paddingX + seg.end * scale;
        const cx = (sx + ex) / 2;

        if (seg.isBend) {
          return (
            <g key={i}>
              {/* Shaded bend allowance area */}
              <rect
                x={sx}
                y={70.5}
                width={ex - sx}
                height={13}
                fill={seg.color}
                opacity="0.15"
              />
              {/* Bend axis dashed line */}
              <line
                x1={cx}
                y1={70}
                x2={cx}
                y2={84}
                stroke={seg.color}
                strokeWidth="1.5"
                strokeDasharray="4 3"
                filter="url(#lineGlow)"
              />
              {/* Vertical extension lines for baseline dimensioning */}
              <line
                x1={cx}
                y1={84}
                x2={cx}
                y2={115}
                stroke="rgba(255,255,255,0.18)"
                strokeWidth="0.8"
                strokeDasharray="2 2"
              />
              {/* Bend axis label above the sheet */}
              <text
                x={cx}
                y={56}
                fontSize="11"
                fill={seg.color}
                fontWeight="black"
                fontFamily="monospace"
                textAnchor="middle"
              >
                {`B${seg.idx} (${seg.angle}° ${seg.direction === 'up' ? '↑' : '↓'})`}
              </text>
            </g>
          );
        } else {
          return (
            <g key={i}>
              {/* Thin boundary line at flange edges */}
              {i > 0 && (
                <line
                  x1={sx}
                  y1={70}
                  x2={sx}
                  y2={84}
                  stroke="rgba(255,255,255,0.12)"
                  strokeWidth="1"
                />
              )}
            </g>
          );
        }
      })}

      {/* Top dimension chain */}
      {segs.map((seg, i) => {
        const sx = paddingX + seg.start * scale;
        const ex = paddingX + seg.end * scale;
        const cx = (sx + ex) / 2;

        return (
          <g key={`dim-${i}`} className="select-none font-mono">
            {/* Dimension line segment */}
            <line
              x1={sx}
              y1={32}
              x2={ex}
              y2={32}
              stroke={seg.isBend ? 'rgba(245,158,11,0.45)' : 'rgba(56,189,248,0.45)'}
              strokeWidth="1"
            />
            {/* Slash tick at start */}
            <line
              x1={sx - 3}
              y1={35}
              x2={sx + 3}
              y2={29}
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="1"
            />
            {/* Slash tick at end (draw for the last segment) */}
            {i === segs.length - 1 && (
              <line
                x1={ex - 3}
                y1={35}
                x2={ex + 3}
                y2={29}
                stroke="rgba(255,255,255,0.45)"
                strokeWidth="1"
              />
            )}
            {/* Label */}
            <text
              x={cx}
              y={22}
              fontSize="11"
              fill={seg.isBend ? '#fbbf24' : '#38bdf8'}
              fontWeight="black"
              textAnchor="middle"
            >
              {`${seg.label}: ${fmtVal(seg.width)}`}
            </text>
          </g>
        );
      })}

      {/* Bottom baseline dimensioning */}
      <g className="select-none font-mono">
        {/* Baseline line */}
        <line
          x1={paddingX}
          y1={115}
          x2={paddingX + totalFlat * scale}
          y2={115}
          stroke="rgba(255,255,255,0.3)"
          strokeWidth="1"
        />
        {/* Origin tick (0) */}
        <line
          x1={paddingX - 3}
          y1={118}
          x2={paddingX + 3}
          y2={112}
          stroke="rgba(255,255,255,0.5)"
          strokeWidth="1.2"
        />
        <text
          x={paddingX}
          y={128}
          fontSize="11"
          fill="rgba(255,255,255,0.6)"
          fontWeight="bold"
          textAnchor="middle"
        >
          0.00
        </text>
        {/* Left edge extension line down to baseline */}
        <line
          x1={paddingX}
          y1={84}
          x2={paddingX}
          y2={115}
          stroke="rgba(255,255,255,0.18)"
          strokeWidth="0.8"
          strokeDasharray="2 2"
        />

        {/* Right edge tick (Total Blank) */}
        <line
          x1={paddingX + totalFlat * scale - 3}
          y1={118}
          x2={paddingX + totalFlat * scale + 3}
          y2={112}
          stroke="rgba(56,189,248,0.6)"
          strokeWidth="1.2"
        />
        <text
          x={paddingX + totalFlat * scale}
          y={128}
          fontSize="11"
          fill="#38bdf8"
          fontWeight="black"
          textAnchor="middle"
        >
          {fmtVal(totalFlat)}
        </text>
        {/* Right edge extension line down to baseline */}
        <line
          x1={paddingX + totalFlat * scale}
          y1={84}
          x2={paddingX + totalFlat * scale}
          y2={115}
          stroke="rgba(255,255,255,0.18)"
          strokeWidth="0.8"
          strokeDasharray="2 2"
        />

        {/* Bend lines baseline ticks and values */}
        {segs
          .filter((seg) => seg.isBend)
          .map((seg, idx) => {
            const cx = paddingX + (seg.bendLine || 0) * scale;
            return (
              <g key={`baseline-tick-${idx}`}>
                <line
                  x1={cx - 3}
                  y1={118}
                  x2={cx + 3}
                  y2={112}
                  stroke={seg.color}
                  strokeWidth="1.2"
                />
                <text
                  x={cx}
                  y={128}
                  fontSize="11"
                  fill={seg.color}
                  fontWeight="black"
                  textAnchor="middle"
                >
                  {fmtVal(seg.bendLine || 0)}
                </text>
              </g>
            );
          })}

        {/* Caption */}
        <text
          x={paddingX}
          y={150}
          fontSize="11"
          fill="rgba(255,255,255,0.35)"
          fontFamily="sans-serif"
        >
          {t12(language, '* Dimensions below denote distances from left edge to bend axis lines (bend lines).', '* Alt çizgideki ölçüler, sol kenardan büküm ekseni çizgilerine olan mesafeyi belirtir (büküm çizgileri).')}
        </text>
      </g>
    </svg>
  );
}

/* ─── Detailed Bend Table Component ──────────────────────────────────────── */
function BendTable({
  bends,
  thickness,
  kTable,
  firstFlange,
  unit,
  dict
}: {
  bends: BendRow[];
  thickness: number;
  kTable: KTableRow[];
  firstFlange: number;
  unit: 'metric' | 'imperial';
  dict: any;
}) {
  const precision = useGlobalPrecision();
  const { language } = useI18nStore();
  const isImp = unit === 'imperial';
  const toImp = (mm: number) => mm / 25.4;
  const fmt = (mm: number, dec = 2) => isImp ? `${formatEngineeringValue(toImp(mm), precision, false)} in` : `${formatEngineeringValue(mm, precision, false)} mm`;
  
  const ossbs = bends.map(b => calcOSSB(b.angle, b.radius, thickness));
  let accum = Math.max(0.5, firstFlange - (ossbs.length > 0 ? ossbs[0] : 0));
  const rows = bends.map((b, i) => {
    const rt = b.radius / thickness;
    const k = getK(rt, kTable);
    const ba = calcBA(b.angle, b.radius, k, thickness);
    const bd = calcBD(b.angle, b.radius, k, thickness);
    const ossb = ossbs[i];
    const nextOssb = i + 1 < ossbs.length ? ossbs[i + 1] : 0;
    const flatFlange = Math.max(0.5, b.flange - ossb - nextOssb);
    const bendLine = accum + ba / 2;
    accum += ba + flatFlange;
    return {
      ...b,
      ba,
      bd,
      ossb,
      k,
      rt,
      bendLine,
      isCracking: b.radius < thickness
    };
  });

  return (
    <div className="w-full mt-4 rounded-xl border border-white/5 bg-[var(--bg-0)] overflow-hidden">
      <div className="px-4 py-2.5 border-b border-white/5 bg-white/[0.02] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" />
          <span className="text-[12px] font-black uppercase tracking-wider text-slate-300">{t12(language, 'AEGIS — DETAILED BEND TABLE', 'AEGIS — DETAYLI BÜKÜM TABLOSU')}</span>
        </div>
        <span className="text-[10px] font-mono text-slate-500">{t12(language, 'Empirical K-factor table', 'Ampirik K-faktör tablosu')}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-left border-collapse font-mono text-[11px]">
          <thead>
            <tr className="border-b border-white/5 bg-[var(--bg-1)] text-slate-400 font-sans text-[10px] uppercase tracking-wider">
              <th className="py-2.5 px-3">No</th>
              <th className="py-2.5 px-2">{t12(language, 'Dir', 'Yön')}</th>
              <th className="py-2.5 px-2 text-right">{t12(language, 'Angle', 'Açı')}</th>
              <th className="py-2.5 px-2 text-right">{t12(language, 'Radius (R)', 'Yarıçap (R)')}</th>
              <th className="py-2.5 px-2 text-right">{t12(language, 'Flange (F)', 'Kanat (F)')}</th>
              <th className="py-2.5 px-2 text-right">R/t</th>
              <th className="py-2.5 px-2 text-right">{t12(language, 'K-Factor', 'K-Faktörü')}</th>
              <th className="py-2.5 px-2 text-right text-violet-400">{t12(language, 'BA (Bend Allowance)', 'BA (Büküm Payı)')}</th>
              <th className="py-2.5 px-2 text-right text-sky-400">{t12(language, 'BD (Bend Deduction)', 'BD (Büküm Kaybı)')}</th>
              <th className="py-2.5 px-2 text-right text-amber-400">Setback (OSSB)</th>
              <th className="py-2.5 px-3 text-right text-emerald-400">{t12(language, 'Bend Line (x_c)', 'Büküm Çizgisi (x_c)')}</th>
              <th className="py-2.5 px-3 text-center">{t12(language, 'Status', 'Durum')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.03]">
            {rows.map((row, i) => (
              <tr key={row.id} className="hover:bg-white/[0.02] transition-colors">
                <td className="py-2 px-3 font-sans font-bold text-slate-500">#{i + 1}</td>
                <td className="py-2 px-2">
                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold font-sans uppercase ${
                    row.direction === 'up' 
                      ? 'bg-emerald-500/10 text-emerald-400' 
                      : 'bg-amber-500/10 text-amber-400'
                  }`}>
                    {row.direction === 'up' ? 'UP (↑)' : 'DOWN (↓)'}
                  </span>
                </td>
                <td className="py-2 px-2 text-right font-black text-white">{row.angle}°</td>
                <td className="py-2 px-2 text-right text-slate-300">{fmt(row.radius, 1)}</td>
                <td className="py-2 px-2 text-right text-slate-300">{fmt(row.flange, 1)}</td>
                <td className="py-2 px-2 text-right text-slate-400">{formatEngineeringValue(row.rt, precision, false)}</td>
                <td className="py-2 px-2 text-right text-slate-300 font-bold">{formatEngineeringValue(row.k, precision, false)}</td>
                <td className="py-2 px-2 text-right text-violet-300 font-black">{fmt(row.ba, 2)}</td>
                <td className="py-2 px-2 text-right text-sky-300 font-black">{fmt(row.bd, 2)}</td>
                <td className="py-2 px-2 text-right text-amber-300">{fmt(row.ossb, 2)}</td>
                <td className="py-2 px-3 text-right text-emerald-300 font-black">{fmt(row.bendLine, 2)}</td>
                <td className="py-2 px-3 text-center">
                  {row.isCracking ? (
                    <span className="inline-block w-2.5 h-2.5 rounded-full bg-red-500 " title={t12(language, 'Risk of cracking (R < t)', 'Çatlama Riski var (R < t)')} />
                  ) : (
                    <span className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-500 " title={t12(language, 'Safe bend radius', 'Güvenli büküm yarıçapı')} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="px-4 py-2 border-t border-white/5 bg-[var(--bg-0)]/60 text-[10px] text-slate-600 font-sans flex flex-wrap justify-between gap-2">
        <span>{t12(language, '* BA: Bend Allowance. Added to flat blank length.', '* BA: Büküm payı. Düz plaka boyuna eklenir.')}</span>
        <span>{t12(language, '* BD: Bend Deduction. Subtracted from outside flange sum (L1 + L2).', '* BD: Büküm kaybı. L1 + L2 dış ölçü toplamından çıkarılır.')}</span>
        <span>{t12(language, '* x_c (Bend Line): Distance from left edge of flat blank to bend axis line.', '* x_c (Büküm Çizgisi): Plakanın sol kenarından büküm ekseni çizgisine olan mesafe.')}</span>
      </div>
    </div>
  );
}

/* ─── Main Component ─────────────────────────────────────────────────────── */
export function SheetMetalModule({ lang: propLang, dict: propDict }: { lang?: string; dict?: any }) {
  const router = useRouter();
  const precision = useGlobalPrecision();
  const { language: storeLang } = useI18nStore();
  const { dictionary: storeDict } = useOSStore();
  const lang = propLang || storeLang;
  const dict = propDict || storeDict;
  const s = getSheetMetalModuleStrings(lang);
  const { materialIdx, setMaterialIdx, thickness, setThickness, length, setLength, materials } = useSheetMetalCalculator();

  const [unit, setUnit] = useState<'metric' | 'imperial'>('metric');
  const [activeTab, setActiveTab] = useState<'multi' | 'cutouts' | 'ktable'>('multi');
  const [viewMode, setViewMode] = useState<'split' | '3d' | '2d'>('split');
  const [partName, setPartName] = useState<string>('Sac Z-Profil 40x50x30');
  const [firstFlange, setFirstFlange] = useState(40);
  const [kTable, setKTable] = useState<KTableRow[]>(DEFAULT_K_TABLE);
  const [bends, setBends] = useState<BendRow[]>([
    { id: 'b1', angle: 90, radius: 3, flange: 50, direction: 'down' },
    { id: 'b2', angle: 90, radius: 3, flange: 30, direction: 'up' },
  ]);
  const [cutouts, setCutouts] = useState<SheetMetalCutout[]>([
    { id: 'c1', name: 'Montaj Deliği Ø8.5', type: 'round_hole', flangeIndex: 0, posU: 20, posV: 60, diameter: 8.5 },
    { id: 'c2', name: 'Slot Delik 10x24', type: 'slot', flangeIndex: 1, posU: 25, posV: 70, width: 10, length: 24 },
  ]);

  // Receive pending sheet metal spec sent back from /design-studio/
  useEffect(() => {
    const incoming = consumePendingSheetMetalForCalculator();
    if (incoming) {
      if (incoming.name) setPartName(incoming.name);
      if (incoming.thickness > 0) setThickness(incoming.thickness);
      if (incoming.length > 0) setLength(incoming.length);
      if (incoming.firstFlange > 0) setFirstFlange(incoming.firstFlange);
      if (Array.isArray(incoming.bends) && incoming.bends.length > 0) {
        setBends(incoming.bends.map((b, idx) => ({
          id: b.id || `b_${idx + 1}`,
          angle: b.angle,
          radius: b.radius,
          flange: b.flange,
          direction: b.direction,
        })));
      }
      if (Array.isArray(incoming.cutouts)) {
        setCutouts(incoming.cutouts);
      }
    }
  }, [setThickness, setLength]);

  const isImp = unit === 'imperial';
  const toImp = (mm: number) => mm / 25.4;
  const toMet = (inch: number) => inch * 25.4;
  const dp = (mm: number, dec = 3) => isImp ? `${formatEngineeringValue(toImp(mm), precision, false)} in` : `${formatEngineeringValue(mm, precision, false)} mm`;

  const mat = materials[materialIdx];
  const Rm = Math.round((mat?.yield ?? 250) * 1.35);

  const currentSpec: SheetMetalSpec = useMemo(() => ({
    name: partName || 'Sac Levha Parçası',
    materialName: mat?.name || 'EN AW-5052 H32',
    yieldStrengthMpa: mat?.yield ?? 195,
    densityGcm3: (mat as any)?.density ?? 2.68,
    thickness,
    length,
    firstFlange,
    bends,
    cutouts,
    kTable,
    color: '#38bdf8',
  }), [partName, mat, thickness, length, firstFlange, bends, cutouts, kTable]);

  // live values → parameter bus, AeGiS page context and the Bağla bar (first bend → Flow, K from the page's K table)
  const liveReading = useMemo(() => {
    const b0 = bends[0];
    const rt = b0 && thickness > 0 ? b0.radius / thickness : 0;
    const kRow = kTable.find((k) => rt >= k.rtMin && rt < k.rtMax);
    return sheetReading({ thickness, length, firstFlange, bends, kFactor: kRow?.k });
  }, [thickness, length, firstFlange, bends, kTable]);
  usePageAdapter(liveReading);

  const applyPreset = (presetId: string) => {
    const preset = SHEET_METAL_PRESETS.find(p => p.id === presetId);
    if (!preset) return;
    setPartName(preset.spec.name);
    setThickness(preset.spec.thickness);
    setLength(preset.spec.length);
    setFirstFlange(preset.spec.firstFlange);
    setBends(preset.spec.bends.map(b => ({ ...b })));
    setCutouts(preset.spec.cutouts ? preset.spec.cutouts.map(c => ({ ...c })) : []);
  };

  const addCutout = (type: 'round_hole' | 'slot' | 'rect_cutout') => {
    const id = `c_${Date.now()}`;
    const newCutout: SheetMetalCutout = {
      id,
      name: type === 'round_hole' ? 'Delik Ø8' : type === 'slot' ? 'Slot 8x20' : 'Kesik 20x20',
      type,
      flangeIndex: 0,
      posU: 20,
      posV: Math.min(60, length / 2),
      ...(type === 'round_hole' ? { diameter: 8 } : {}),
      ...(type === 'slot' ? { width: 8, length: 20 } : {}),
      ...(type === 'rect_cutout' ? { width: 20, length: 20 } : {}),
    };
    setCutouts((prev) => [...prev, newCutout]);
  };

  const removeCutout = (id: string) => {
    setCutouts((prev) => prev.filter((c) => c.id !== id));
  };

  const updateCutout = (id: string, patch: Partial<SheetMetalCutout>) => {
    setCutouts((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const cutoutDeformations = useMemo(() => {
    return analyzeAllCutoutsDeformation(currentSpec);
  }, [currentSpec]);

  const handleSendTo3DStudio = () => {
    savePendingSheetMetalForStudio(currentSpec);
    router.push('/design-studio/?sheetMetal=import');
  };

  const handleDownloadFlatDXF = () => {
    const dxfContent = exportSheetMetalFlatPatternDXF(currentSpec);
    const blob = new Blob([dxfContent], { type: 'application/dxf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(partName || 'sheet_metal_flat').replace(/\s+/g, '_').toLowerCase()}_din6935_flat.dxf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Multi bend
  const multiBends = useMemo(() => {
    let totalBD = 0;
    const rows = bends.map(b => {
      const rt = b.radius / thickness;
      const k  = getK(rt, kTable);
      const ba = calcBA(b.angle, b.radius, k, thickness);
      const bd = calcBD(b.angle, b.radius, k, thickness);
      totalBD += bd;
      return { ba, bd, k, rt };
    });
    const sumOutside = firstFlange + bends.reduce((acc, b) => acc + b.flange, 0);
    const total = sumOutside - totalBD;
    return { rows, total };
  }, [bends, thickness, kTable, firstFlange]);

  const totalBD = useMemo(() => multiBends.rows.reduce((acc, r) => acc + r.bd, 0), [multiBends]);

  const maxTon = useMemo(() => {
    if (bends.length === 0) return 0;
    return Math.max(...bends.map(b => {
      const vOpening = b.radius * 6;
      return calcForceTon(thickness, length, vOpening, Rm);
    }));
  }, [bends, thickness, length, Rm]);

  const hasCrackingRisk = useMemo(() => {
    return bends.some(b => b.radius < thickness);
  }, [bends, thickness]);

  const addBend = () => setBends(p => [...p, { id: `b${Date.now()}`, angle: 90, radius: thickness || 3, flange: 40, direction: 'up' }]);
  const removeBend = (id: string) => setBends(p => p.filter(b => b.id !== id));
  const updateBend = (id: string, patch: Partial<BendRow>) => setBends(p => p.map(b => b.id === id ? { ...b, ...patch } : b));
  const updateK = (i: number, k: number) => setKTable(p => p.map((r, idx) => idx === i ? { ...r, k } : r));

  return (
    <div className="flex flex-col lg:flex-row h-full w-full bg-[var(--bg-0)] text-white font-sans overflow-y-auto lg:overflow-hidden">

      {/* ══════════════ LEFT PANEL ══════════════ */}
      <div className="w-full lg:w-[340px] shrink-0 flex flex-col h-auto lg:h-full bg-[var(--bg-0)]/95 border-b lg:border-b-0 lg:border-r border-white/5 overflow-hidden">

        {/* Header */}
        <div className="flex-none px-4 pt-4 pb-3 border-b border-white/5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <p className="text-[12px] font-black uppercase tracking-[0.25em] text-violet-400">{dict.sheetMetal?.title || 'Sheet Metal'}</p>
              <p className="text-[10px] font-mono text-slate-600 mt-0.5">{s.kSourceSubtitle}</p>
            </div>
            <div className="flex bg-[var(--bg-1)] p-0.5 rounded-lg border border-white/5">
              {(['metric','imperial'] as const).map(u => (
                <button key={u} onClick={() => setUnit(u)}
                  className={`px-2 py-1 text-[10px] font-black uppercase rounded-md transition-all ${unit===u ? 'bg-violet-500/25 text-violet-400' : 'text-slate-700'}`}>
                  {u === 'metric' ? 'MM' : 'IN'}
                </button>
              ))}
            </div>
          </div>

          {/* Direct 3D CAD Studio Launch CTA */}
          <button
            type="button"
            onClick={handleSendTo3DStudio}
            className="w-full mb-2.5 py-2 px-3 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-cyan-200 text-[11px] font-mono font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-all "
          >
            <Box size={13} className="text-cyan-400" />
            {t12(lang, 'Open Part in 3D CAD Studio (/design-studio)', "3B Tasarım Stüdyosu'na Gönder (/design-studio)")}
            <ExternalLink size={11} className="text-cyan-400" />
          </button>

          {/* Tab switcher */}
          <div className="grid grid-cols-3 gap-0.5 bg-[var(--bg-0)] rounded-xl p-0.5 border border-white/5">
            {([['multi', s.bendingProfile], ['cutouts', t12(lang, 'Holes & Slots', 'Delik & Kesik')], ['ktable', s.kTable]] as const).map(([t, label]) => (
              <button key={t} onClick={() => setActiveTab(t)}
                className={`py-1.5 text-[10px] font-black uppercase tracking-wider rounded-lg transition-all ${activeTab===t ? 'bg-violet-500/25 text-violet-300' : 'text-slate-600 hover:text-slate-400'}`}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">

          {/* Quick Industrial Sheet Metal Templates */}
          <Section title={t12(lang, '3D Sheet Metal Templates', 'Hazır 3B Sac Levha Kalıpları')}>
            <div className="grid grid-cols-2 gap-1.5">
              {SHEET_METAL_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.id)}
                  className="text-left px-2.5 py-1.5 rounded-lg bg-[var(--bg-1)] hover:bg-cyan-950/30 border border-white/8 hover:border-cyan-500/40 transition-all group"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono font-black text-cyan-400 group-hover:text-cyan-300">
                      {preset.badge}
                    </span>
                    <span className="text-[9px] font-mono text-slate-600">
                      t={preset.spec.thickness}mm
                    </span>
                  </div>
                  <div className="text-[10px] font-semibold text-slate-300 truncate mt-0.5">
                    {lang === 'tr' ? preset.labelTr : preset.labelEn}
                  </div>
                </button>
              ))}
            </div>
          </Section>

          {/* Global params */}
          <Section title={s.materialGeneral}>
            <Field label={dict.sheetMetal?.inputs?.material || 'Material'}>
              <select value={materialIdx} onChange={e => setMaterialIdx(+e.target.value)}
                className="w-full bg-[var(--bg-1)] border border-white/8 rounded-lg px-3 py-2 text-[11px] text-white font-mono outline-none focus:border-violet-500/40 appearance-none">
                {materials.map((m, i) => <option key={i} value={i} className="bg-[var(--bg-0)]">{m.name}</option>)}
              </select>
            </Field>
            <div className="flex gap-2 text-[11px] font-mono bg-violet-950/10 border border-violet-500/10 rounded-lg px-3 py-2">
              <span className="text-slate-600">Ry = {mat?.yield ?? 0} MPa</span>
              <span className="text-slate-700 mx-1">|</span>
              <span className="text-slate-600">Rm ≈ {Rm} MPa</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <NumInput label={dict.sheetMetal?.inputs?.thickness || 'Thickness (t)'} unit={isImp?'in':'mm'} value={isImp?toImp(thickness):thickness} onChange={v=>setThickness(isImp?toMet(v):v)} />
              <NumInput label={dict.sheetMetal?.inputs?.length || 'Bend Length (L)'} unit={isImp?'in':'mm'} value={isImp?toImp(length):length} onChange={v=>setLength(isImp?toMet(v):v)} />
            </div>
          </Section>

          {/* MULTI TAB */}
          {activeTab === 'multi' && (<>
            <Section title={s.firstFlange}>
              <NumInput label={s.firstFlangeLength} unit="mm" value={firstFlange} onChange={setFirstFlange} />
            </Section>

            <div className="flex items-center justify-between px-1">
              <p className="text-[11px] font-black uppercase tracking-widest text-slate-500">{s.bendSequence}</p>
              <button onClick={addBend}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-500/15 border border-violet-500/25 text-violet-400 text-[10px] font-black uppercase hover:bg-violet-500/25 transition-all">
                <Plus size={9} /> {s.add}
              </button>
            </div>

            {bends.map((b, i) => {
              const r = multiBends.rows[i];
              return (
                <div key={b.id} className="rounded-xl border border-white/5 bg-[var(--bg-1)]/60 p-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-black text-violet-400 uppercase tracking-widest">{s.bend} {i + 1}</span>
                    <button onClick={() => removeBend(b.id)} className="text-slate-700 hover:text-red-400 transition-colors p-0.5">
                      <Trash2 size={10} />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 mb-2">
                    <div>
                      <NumInput label={s.angleTheta} unit="°" value={b.angle} onChange={v=>updateBend(b.id,{angle:v})} min={1} max={179} />
                      <p className="mt-0.5 text-[9px] text-[var(--muted)] leading-tight">
                        {t12(storeLang, 'Bend angle from flat (90° = right angle) · included', 'Düzden büküm açısı (90° = dik açı) · iç açı')} {formatEngineeringValue(includedFromBend(b.angle), 1, false)}°
                      </p>
                    </div>
                    <NumInput label={s.radiusR} unit="mm" value={b.radius} onChange={v=>updateBend(b.id,{radius:v})} />
                    <NumInput label={s.flangeLength} unit="mm" value={b.flange} onChange={v=>updateBend(b.id,{flange:v})} />
                    <div className="group">
                      <p className="text-[10px] font-bold text-slate-600 uppercase tracking-widest mb-1 truncate">{s.direction}</p>
                      <button
                        onClick={() => updateBend(b.id, { direction: b.direction === 'up' ? 'down' : 'up' })}
                        className={`w-full py-2 text-[11px] font-black uppercase rounded-lg border transition-all ${
                          b.direction === 'up'
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
                            : 'bg-amber-500/10 border-amber-500/25 text-amber-400'
                        }`}
                      >
                        {b.direction === 'up' ? 'UP' : 'DOWN'}
                      </button>
                    </div>
                  </div>
                  {r && (
                    <div className="grid grid-cols-3 gap-1 bg-black/20 rounded-lg p-2">
                      <MiniKV label="BA" value={`${formatEngineeringValue(r.ba, precision, false)}mm`} color="#a78bfa" />
                      <MiniKV label="BD" value={`${formatEngineeringValue(r.bd, precision, false)}mm`} color="#38bdf8" />
                      <MiniKV label={`K=${formatEngineeringValue(r.k, precision, false)}`} value={`R/t=${formatEngineeringValue(r.rt, precision, false)}`} color="#f59e0b" />
                    </div>
                  )}
                </div>
              );
            })}

            <div className="rounded-xl border border-violet-500/20 p-4">
              <p className="text-[12px] font-black uppercase tracking-widest text-violet-400/50 mb-1">{s.totalFlatPattern}</p>
              <motion.p key={multiBends.total} initial={{opacity:0.5}} animate={{opacity:1}}
                className="text-3xl font-black font-mono text-white">
                {formatEngineeringValue(multiBends.total, precision, false)} <span className="text-sm text-slate-500">mm</span>
              </motion.p>
              <p className="text-[10px] font-mono text-slate-700 mt-1">F₀ + Σ(BAᵢ + Fᵢ) — {s.flatPatternMethod}</p>
            </div>
          </>)}

          {/* CUTOUTS & HOLE DISTORTION ("SÜNME") TAB */}
          {activeTab === 'cutouts' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <div>
                  <p className="text-[11px] font-black uppercase tracking-widest text-cyan-400">
                    {t12(lang, 'Flange Holes & Cutouts', 'Flanş Delikleri & Kesikler')}
                  </p>
                  <p className="text-[10px] font-mono text-slate-500 mt-0.5">
                    {t12(lang, 'With live plastic strain & hole distortion analysis', 'Canlı plastik sünme / çekme simülasyonlu')}
                  </p>
                </div>
              </div>

              {/* Add cutout buttons */}
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => addCutout('round_hole')}
                  className="py-1.5 px-2 rounded-lg bg-cyan-950/40 hover:bg-cyan-900/50 border border-cyan-500/30 text-cyan-300 text-[10px] font-mono font-bold flex items-center justify-center gap-1 transition-all"
                >
                  <Plus size={10} /> {t12(lang, '+ Round Hole', '+ Delik')}
                </button>
                <button
                  type="button"
                  onClick={() => addCutout('slot')}
                  className="py-1.5 px-2 rounded-lg bg-sky-950/40 hover:bg-sky-900/50 border border-sky-500/30 text-sky-300 text-[10px] font-mono font-bold flex items-center justify-center gap-1 transition-all"
                >
                  <Plus size={10} /> {t12(lang, '+ Slot', '+ Slot')}
                </button>
                <button
                  type="button"
                  onClick={() => addCutout('rect_cutout')}
                  className="py-1.5 px-2 rounded-lg bg-indigo-950/40 hover:bg-indigo-900/50 border border-indigo-500/30 text-indigo-300 text-[10px] font-mono font-bold flex items-center justify-center gap-1 transition-all"
                >
                  <Plus size={10} /> {t12(lang, '+ Rect', '+ Kesik')}
                </button>
              </div>

              {cutouts.length === 0 ? (
                <div className="py-6 text-center rounded-xl border border-dashed border-white/10 bg-[var(--bg-1)]/40">
                  <p className="text-xs text-slate-500 font-mono">
                    {t12(lang, 'No holes or cutouts defined yet.', 'Henüz delik veya kesik eklenmedi.')}
                  </p>
                  <p className="text-[10px] text-slate-600 font-mono mt-1">
                    {t12(lang, 'Add a hole to test bend distortion ("sünme").', 'Büküm sünmesini test etmek için delik ekleyin.')}
                  </p>
                </div>
              ) : (
                cutouts.map((cutout, idx) => {
                  const def = cutoutDeformations[idx];
                  const isSevere = def && def.riskLevel === 'SEVERE_TEARING';
                  const isModerate = def && def.riskLevel === 'MODERATE_DISTORTION';

                  return (
                    <div
                      key={cutout.id}
                      className={`rounded-xl border p-3 transition-all ${
                        isSevere
                          ? 'border-red-500/40 bg-red-950/20 '
                          : isModerate
                          ? 'border-amber-500/40 bg-amber-950/20'
                          : 'border-white/8 bg-[var(--bg-1)]/70'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-mono font-black text-cyan-400">
                            #{idx + 1}
                          </span>
                          <input
                            type="text"
                            value={cutout.name}
                            onChange={(e) => updateCutout(cutout.id, { name: e.target.value })}
                            className="bg-transparent text-xs font-mono font-bold text-white outline-none border-b border-transparent focus:border-cyan-400/50"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => removeCutout(cutout.id)}
                          className="text-slate-600 hover:text-red-400 p-0.5 transition-colors"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>

                      {/* Controls */}
                      <div className="grid grid-cols-2 gap-2 mb-2 text-[11px] font-mono">
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                            {t12(lang, 'Flange', 'Flanş')}
                          </label>
                          <select
                            value={cutout.flangeIndex}
                            onChange={(e) => updateCutout(cutout.id, { flangeIndex: +e.target.value })}
                            className="w-full bg-[var(--bg-0)] border border-white/10 rounded px-2 py-1 text-xs text-white outline-none"
                          >
                            <option value={0}>F0 (İlk Flanş: {firstFlange}mm)</option>
                            {bends.map((b, bIdx) => (
                              <option key={b.id} value={bIdx + 1}>
                                F{bIdx + 1} (Büküm #{bIdx + 1}: {b.flange}mm)
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <NumInput
                            label={t12(lang, 'U-Pos (mm)', 'U-Konum (mm)')}
                            unit="mm"
                            value={cutout.posU}
                            onChange={(v) => updateCutout(cutout.id, { posU: v })}
                          />
                        </div>

                        <div>
                          <NumInput
                            label={t12(lang, 'V-Pos (Width)', 'V-Genişlik (mm)')}
                            unit="mm"
                            value={cutout.posV}
                            onChange={(v) => updateCutout(cutout.id, { posV: v })}
                          />
                        </div>

                        {cutout.type === 'round_hole' && (
                          <div>
                            <NumInput
                              label={t12(lang, 'Diameter Ø', 'Çap Ø')}
                              unit="mm"
                              value={cutout.diameter || 8}
                              onChange={(v) => updateCutout(cutout.id, { diameter: v })}
                            />
                          </div>
                        )}

                        {cutout.type === 'slot' && (
                          <>
                            <div>
                              <NumInput
                                label={t12(lang, 'Slot Width', 'Slot Eni')}
                                unit="mm"
                                value={cutout.width || 8}
                                onChange={(v) => updateCutout(cutout.id, { width: v })}
                              />
                            </div>
                            <div className="col-span-2">
                              <NumInput
                                label={t12(lang, 'Slot Length', 'Slot Boyu')}
                                unit="mm"
                                value={cutout.length || 20}
                                onChange={(v) => updateCutout(cutout.id, { length: v })}
                              />
                            </div>
                          </>
                        )}

                        {cutout.type === 'rect_cutout' && (
                          <>
                            <div>
                              <NumInput
                                label={t12(lang, 'Rect Width', 'Kesik Eni')}
                                unit="mm"
                                value={cutout.width || 20}
                                onChange={(v) => updateCutout(cutout.id, { width: v })}
                              />
                            </div>
                            <div>
                              <NumInput
                                label={t12(lang, 'Rect Length', 'Kesik Boyu')}
                                unit="mm"
                                value={cutout.length || 20}
                                onChange={(v) => updateCutout(cutout.id, { length: v })}
                              />
                            </div>
                          </>
                        )}
                      </div>

                      {/* Sünme (Hole Distortion) Analysis Card */}
                      {def && (
                        <div
                          className={`mt-2 p-2 rounded-lg border text-[10px] font-mono ${
                            isSevere
                              ? 'bg-red-950/30 border-red-500/30 text-red-200'
                              : isModerate
                              ? 'bg-amber-950/30 border-amber-500/30 text-amber-200'
                              : 'bg-emerald-950/20 border-emerald-500/30 text-emerald-300'
                          }`}
                        >
                          <div className="flex items-center justify-between font-bold mb-1">
                            <span>
                              {isSevere
                                ? '🚨 KRİTİK SÜNME / YIRTILMA!'
                                : isModerate
                                ? '⚠️ SÜNME / OVALLEŞME RİSKİ'
                                : '✅ GÜVENLİ (Sünme Yok)'}
                            </span>
                            <span className="font-mono">
                              {def.distanceToNearestBendMm}mm büküme
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-1 text-[10px] opacity-90 mb-1">
                            <span>Güvenli Sınır: <b>{def.safeDistanceMm}mm</b></span>
                            <span>Uzama: <b>+%{def.elongationPercent}</b></span>
                            {cutout.type === 'round_hole' && (
                              <span className="col-span-2">
                                Deforme: <b>{def.deformedMajorMm} x {def.deformedMinorMm} mm</b>
                              </span>
                            )}
                          </div>

                          <p className="text-[9px] opacity-80 leading-relaxed font-sans">
                            {lang === 'tr' ? def.dfmAdviceTr : def.dfmAdviceEn}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* K-TABLE TAB */}
          {activeTab === 'ktable' && (<>
            <div className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-amber-950/20 border border-amber-500/20">
              <Info size={11} className="text-amber-400 shrink-0 mt-0.5" />
              <p className="text-[11px] text-amber-400/80 font-mono">{s.kFactorHint}</p>
            </div>

            <div className="rounded-xl border border-white/5 overflow-hidden bg-[var(--bg-1)]/60">
              <div className="grid grid-cols-3 px-3 py-2 border-b border-white/5">
                {[s.rtMin, s.rtMax, 'K'].map(h => (
                  <span key={h} className="text-[10px] font-black uppercase tracking-widest text-slate-600">{h}</span>
                ))}
              </div>
              {kTable.map((row, i) => (
                <div key={i} className="grid grid-cols-3 px-3 py-2 border-b border-white/[0.03] items-center hover:bg-white/[0.01]">
                  <span className="text-[12px] font-mono text-slate-500">{row.rtMin}</span>
                  <span className="text-[12px] font-mono text-slate-500">{row.rtMax === Infinity ? '∞' : row.rtMax}</span>
                  <input type="number" value={row.k} step="0.01" min="0.01" max="0.99"
                    onChange={e => updateK(i, +e.target.value)}
                    className="bg-transparent text-[12px] font-black font-mono text-violet-400 outline-none w-16 focus:text-violet-200" />
                </div>
              ))}
            </div>

            <button onClick={() => setKTable(DEFAULT_K_TABLE)}
              className="flex items-center gap-1.5 px-3 py-1.5 w-full justify-center rounded-lg border border-white/8 text-slate-600 text-[10px] font-black uppercase hover:text-slate-300 transition-all">
              <RotateCcw size={9} /> {s.resetDefaultEmpirical}
            </button>

            <Section title={s.rtKPreview}>
              <div className="grid grid-cols-3 gap-2">
                {[0.5, 1, 2, 3, 5, 8].map(rt => (
                  <div key={rt} className="text-center bg-[var(--bg-1)] rounded-lg p-2 border border-white/5">
                    <div className="text-[10px] text-slate-600 font-mono mb-0.5">R/t = {rt}</div>
                    <div className="text-sm font-black font-mono text-violet-400">{formatEngineeringValue(getK(rt, kTable), precision, false)}</div>
                    <div className="text-[9px] font-mono text-[var(--muted)]" title="DIN 6935: k = 0.65 + 0.5·lg(r/s), K = k/2">DIN 6935: {formatEngineeringValue(din6935KFactor(rt, 1), precision, false)}</div>
                  </div>
                ))}
              </div>
            </Section>
          </>)}
        </div>
      </div>

      {/* ══════════════ RIGHT PANEL ══════════════ */}
      <div className="flex-1 flex flex-col h-auto lg:h-full overflow-hidden">

        {/* KPI & 3D Bridge Strip */}
        <div className="flex-none flex items-center gap-4 px-5 py-2.5 border-b border-white/5 bg-[var(--bg-0)]/95 flex-wrap">
          <KPI label={s.totalFlatLength} value={dp(multiBends.total, 3)} color="#a78bfa" />
          <KPI label={s.totalDeduction} value={dp(totalBD, 3)} color="#38bdf8" />
          <KPI label={s.bendCount} value={bends.length.toString()} color="#f59e0b" />
          <KPI label={s.maxTonnage} value={`${formatEngineeringValue(maxTon, precision, false)} ton`} color="#fb7185" />

          {/* View Mode Switcher (Split 2D+3D / 3D Only / 2D Only) */}
          <div className="flex items-center gap-1 bg-[var(--bg-1)] p-1 rounded-lg border border-slate-800 ml-auto">
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`px-2.5 py-1 rounded text-[10px] font-mono font-bold flex items-center gap-1 transition-all ${
                viewMode === 'split'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <SplitSquareVertical size={11} />
              {t12(lang, '2D + 3D Split', '2B + 3B Birlikte')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('3d')}
              className={`px-2.5 py-1 rounded text-[10px] font-mono font-bold flex items-center gap-1 transition-all ${
                viewMode === '3d'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Box size={11} />
              {t12(lang, '3D Fold Simulator', '3B Katı & Açınım')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('2d')}
              className={`px-2.5 py-1 rounded text-[10px] font-mono font-bold transition-all ${
                viewMode === '2d'
                  ? 'bg-violet-500/20 text-violet-300 border border-violet-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {t12(lang, '2D Blueprint', '2B Teknik Kesit')}
            </button>
          </div>

          <button
            type="button"
            onClick={handleDownloadFlatDXF}
            className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-[10px] font-mono font-black uppercase flex items-center gap-1.5 transition-all"
          >
            <Download size={12} />
            {t12(lang, 'Flat DXF', 'Açınım DXF İndir')}
          </button>

          <button
            type="button"
            onClick={handleSendTo3DStudio}
            className="px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/50 text-cyan-200 text-[10px] font-mono font-black uppercase flex items-center gap-1.5 transition-all"
          >
            <Box size={12} className="text-cyan-300" />
            {t12(lang, 'Send to 3D Studio', "3B CAD Stüdyosu'na Aktar")}
          </button>

          <div>
            {hasCrackingRisk
              ? <Badge color="red" text={s.crackingRisk} />
              : <Badge color="green" text={s.safe} />}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto 2xl:overflow-hidden bg-[var(--bg-0)] flex flex-col 2xl:flex-row min-h-0">

          {/* ─── LEFT/CENTER VISUALIZATION COLUMN (2D SVG + 3D INTERACTIVE VIEWPORT) ─── */}
          <div className="relative flex-1 shrink-0 bg-[var(--bg-0)] flex flex-col border-b 2xl:border-b-0 2xl:border-r border-white/5 overflow-hidden p-3 gap-3 min-h-[460px]">
            {/* 3D Interactive Fold/Unfold Simulator */}
            {(viewMode === 'split' || viewMode === '3d') && (
              <div className={viewMode === '3d' ? 'w-full h-full flex-1 min-h-[380px]' : 'w-full h-[300px] lg:h-[320px] shrink-0'}>
                <SheetMetal3DPreview
                  spec={currentSpec}
                  lang={lang}
                  onSendToStudio={handleSendTo3DStudio}
                  onDownloadDXF={handleDownloadFlatDXF}
                />
              </div>
            )}

            {/* 2D Cross-Section Blueprint SVG */}
            {(viewMode === 'split' || viewMode === '2d') && (
              <div className="relative flex-1 min-h-[240px] rounded-lg border border-slate-800/80 bg-[var(--bg-0)] flex items-center justify-center overflow-hidden p-3">
                <div className="absolute inset-0 pointer-events-none"
                  style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,0.025) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.025) 1px, transparent 1px)', backgroundSize: '32px 32px' }} />

                <div className="relative w-full h-full max-w-2xl flex items-center justify-center">
                  <MultiBendGeometrySVG
                    firstFlange={firstFlange}
                    bends={bends}
                    thickness={thickness}
                    kTable={kTable}
                  />
                </div>
              </div>
            )}
          </div>

          {/* ─── Right column (Flat Pattern, Bend Table, Formulas) ─── */}
          <div className="flex-1 flex flex-col 2xl:w-[650px] 2xl:shrink-0 2xl:h-full 2xl:overflow-y-auto">
            {/* ─── Flat Pattern strip (multi tab only) ─── */}
            {activeTab === 'multi' && bends.length > 0 && (
              <div className="flex-none border-t border-white/5 bg-[var(--bg-0)]/90 px-6 py-4">
                <div className="flex items-center gap-2 mb-3">
                  <span className="text-[11px] font-black uppercase tracking-widest text-slate-400">{t12(lang, 'Flat Pattern Layout', 'Açılım (Sac Düz Boyu)')}</span>
                  <div className="flex-1 h-px bg-white/5" />
                  <span className="text-[12px] font-mono text-violet-400 font-black">{dp(multiBends.total, 2)} {t12(lang, 'total', 'toplam')}</span>
                </div>
                <div className="w-full overflow-x-auto custom-scrollbar">
                  <div className="min-w-[600px]">
                    <FlatPatternSVG bends={bends} thickness={thickness} kTable={kTable} firstFlange={firstFlange} unit={unit} />
                  </div>
                </div>
              </div>
            )}

            {/* ─── Bend Table (multi tab only) ─── */}
            {activeTab === 'multi' && bends.length > 0 && (
              <div className="flex-none border-t border-white/5 bg-[var(--bg-0)]/40 px-6 pb-6 pt-3">
                <BendTable bends={bends} thickness={thickness} kTable={kTable} firstFlange={firstFlange} unit={unit} dict={dict} />
              </div>
            )}

            {/* ─── Formula reference bar ─── */}
            <div className="mt-auto flex-none border-t border-white/5 bg-[var(--bg-0)]/95 px-6 py-3 flex gap-6 overflow-x-auto">
              {[
                { f: 'BA = (π·θ/180) × (R + K·t)', c: '#a78bfa' },
                { f: 'BD = 2·OSSB − BA', c: '#38bdf8' },
                { f: 'OSSB = (R+t)·tan(θ/2)', c: '#f59e0b' },
                { f: 'F = 1.42·Rm·t²·L / V', c: '#fb7185' },
              ].map((item, i) => (
                <div key={i} className="shrink-0 flex items-center gap-2">
                  <div className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: item.c }} />
                  <code className="text-[10px] font-mono whitespace-nowrap" style={{ color: item.c }}>{item.f}</code>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Micro-components ───────────────────────────────────────────────────── */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-white/5 bg-[var(--bg-0)]/60 p-3 space-y-2">
      <p className="text-[10px] font-black uppercase tracking-[0.25em] text-slate-600 mb-2">{title}</p>
      {children}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-widest text-slate-700 mb-1">{label}</p>
      {children}
    </div>
  );
}

function NumInput({ label, unit, value, onChange, min, max }: {
  label: string; unit: string; value: number; onChange: (v: number) => void; min?: number; max?: number;
}) {
  return (
    <div className="group">
      <p className="text-[10px] font-bold text-slate-600 uppercase tracking-widest mb-1 truncate">{label}</p>
      <div className="flex items-center bg-[var(--bg-0)] border border-white/8 rounded-lg overflow-hidden focus-within:border-violet-500/40 transition-colors">
        <input type="number" value={value} step="any" min={min} max={max}
          onChange={e => onChange(+e.target.value)}
          className="w-full bg-transparent text-[13px] font-black font-mono px-2.5 py-2 text-white outline-none appearance-none" />
        <span className="px-2 text-[10px] font-bold text-violet-500 border-l border-white/5 bg-white/[0.01] shrink-0">{unit}</span>
      </div>
    </div>
  );
}

function ResultItem({ label, value, sub, color }: { label: string; value: string; sub: string; color: string }) {
  return (
    <div className="flex items-center justify-between py-1.5 border-b border-white/[0.04] last:border-0">
      <div className="min-w-0">
        <p className="text-[11px] font-black text-slate-400 uppercase tracking-wide truncate">{label}</p>
        <p className="text-[10px] font-mono text-slate-700 truncate">{sub}</p>
      </div>
      <motion.p key={value} initial={{ opacity: 0.4, x: 4 }} animate={{ opacity: 1, x: 0 }}
        className="font-mono font-black text-sm ml-3 shrink-0" style={{ color }}>
        {value}
      </motion.p>
    </div>
  );
}

function MiniKV({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="text-center">
      <p className="text-[9px] font-mono shrink-0 font-bold" style={{ color }}>{label}</p>
      <p className="text-[10px] font-mono text-slate-500">{value}</p>
    </div>
  );
}

function KPI({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div>
      <p className="text-[10px] font-black uppercase tracking-widest text-slate-600">{label}</p>
      <motion.p key={value} initial={{ opacity: 0.5, y: -3 }} animate={{ opacity: 1, y: 0 }}
        className="text-lg font-black font-mono" style={{ color }}>
        {value}
      </motion.p>
    </div>
  );
}

function Badge({ color, text }: { color: 'red' | 'green'; text: string }) {
  const styles = {
    red: 'bg-red-950/40 border-red-500/30 text-red-400',
    green: 'bg-emerald-950/30 border-emerald-500/25 text-emerald-400',
  };
  return (
    <span className={`px-3 py-1.5 rounded-full border text-[10px] font-black uppercase ${styles[color]}`}>
      {text}
    </span>
  );
}

export default SheetMetalModule;
