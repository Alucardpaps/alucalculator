'use client';

/**
 * Closed-form stress ESTIMATE HUD for the selected part (not finite elements).
 * Treats the part as a prismatic bar using its parameter dimensions.
 * Tier: Scientific closed forms (Roark Tables 8.1 and 10.1), Heuristic geometry mapping.
 */

import React from 'react';
import {
  Activity,
  ShieldCheck,
  AlertTriangle,
  Play,
  RotateCcw,
  Layers,
  ArrowDown,
  Lock,
  Maximize2,
  X,
} from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { useDesignStore } from '@/design-studio/designStore';

interface FeaOverlay3DProps {
  onClose?: () => void;
}

export function FeaOverlay3D({ onClose }: FeaOverlay3DProps) {
  const { language } = useI18nStore();
  const appliedLoadKn = useDesignStore((s) => s.feaAppliedLoadKn);
  const setAppliedLoadKn = useDesignStore((s) => s.setFeaAppliedLoadKn);
  const loadType = useDesignStore((s) => s.feaLoadType);
  const setLoadType = useDesignStore((s) => s.setFeaLoadType);
  const selected = useDesignStore((s) => s.getSelected());
  const selectedMaterialId = useDesignStore((s) => s.selectedMaterialId);

  // Material Yield Strength (ISO / EN Standards)
  const yieldStrengthMpa = selectedMaterialId?.includes('7075') ? 503 : selectedMaterialId?.includes('steel') ? 355 : 276;

  // Real-time Physics & Mechanics of Materials Calculation
  const p = selected?.params || {};
  const widthMm = Number(p.width || p.diameter || 40);
  const heightMm = Number(p.height || p.thickness || 20);
  const lengthMm = Number(p.length || p.extrudeDepth || p.depth || 80);

  // Section area (mm²)
  const areaMm2 = selected?.kind === 'cylinder' || selected?.kind === 'tube'
    ? Math.PI * Math.pow(widthMm / 2, 2)
    : widthMm * heightMm;

  // Section modulus W (mm³)
  const sectionModulusMm3 = selected?.kind === 'cylinder'
    ? (Math.PI * Math.pow(widthMm, 3)) / 32
    : (widthMm * Math.pow(heightMm, 2)) / 6;

  // Force in Newtons
  const forceN = appliedLoadKn * 1000;

  let computedStressMpa = 50;
  if (loadType === 'bending') {
    // Bending moment M = (F * L) / 4 (center point load on simply supported span)
    const momentNmm = (forceN * lengthMm) / 4;
    computedStressMpa = momentNmm / Math.max(sectionModulusMm3, 1);
  } else if (loadType === 'tension') {
    computedStressMpa = forceN / Math.max(areaMm2, 1);
  } else if (loadType === 'torsion') {
    // Torsion shear: tau = T / Wt, von Mises equivalent: sigma_v = sqrt(3) * tau.
    // Round bar: Wt = pi*d^3/16 = 2*W (Roark Table 10.1, case 1).
    // Rectangle a x b (a >= b): Wt ~ a*b^2 / (3 + 1.8*b/a) (Roark Table 10.1, case 4).
    const torqueNmm = forceN * (widthMm / 2);
    const a = Math.max(widthMm, heightMm);
    const b = Math.min(widthMm, heightMm);
    const torsionModulus = selected?.kind === 'cylinder'
      ? 2 * sectionModulusMm3
      : (a * b * b) / (3 + 1.8 * (b / Math.max(a, 1e-9)));
    computedStressMpa = Math.sqrt(3) * (torqueNmm / Math.max(torsionModulus, 1));
  }

  const maxStressMpa = Number(Math.max(computedStressMpa, 0.1).toFixed(1));
  const safetyFactor = Number((yieldStrengthMpa / maxStressMpa).toFixed(2));
  const isSafe = safetyFactor >= 1.5;
  const isMarginal = safetyFactor >= 1.0 && safetyFactor < 1.5;

  return (
    <div className="absolute top-3 left-4 z-30 w-84 max-w-[calc(100vw-2rem)] bg-[var(--bg-0)]/95 border border-[var(--line)] rounded-[var(--radius-m)] shadow-2xl font-mono text-[11px] text-[var(--ink)] animate-in slide-in-from-top-3 duration-200">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--line)] bg-[var(--bg-1)] rounded-t-[var(--radius-m)]">
        <div className="flex items-center gap-1.5">
          <Activity size={14} className="text-rose-400" />
          <span className="font-bold text-white text-[11px]">{t12(language, 'Stress estimate (closed form)', 'Gerilme tahmini (kapalı form)')}</span>
        </div>
        <div className="flex items-center gap-1">
          <span className="text-[8px] px-1 py-0.2 rounded bg-black/40 text-rose-400 font-bold border border-rose-500/30">
            {t12(language, 'not FEA', 'FEA değil')}
          </span>
          {onClose && (
            <button
              onClick={onClose}
              className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="p-3 space-y-2.5">
        {/* Load & Constraint Setup */}
        <div className="grid grid-cols-2 gap-2 text-[10px]">
          <div>
            <span className="text-[var(--alu-dim)] block mb-1">Applied Force (kN):</span>
            <input
              type="number"
              min={0.5}
              max={250}
              step={1}
              value={appliedLoadKn}
              onChange={(e) => setAppliedLoadKn(Math.max(0.1, Number(e.target.value) || 10))}
              className="w-full bg-[var(--bg-1)] border border-[var(--line)] rounded px-2 py-1 text-white font-bold"
            />
          </div>
          <div>
            <span className="text-[var(--alu-dim)] block mb-1">Load Type:</span>
            <select
              value={loadType}
              onChange={(e) => setLoadType(e.target.value as any)}
              className="w-full bg-[var(--bg-1)] border border-[var(--line)] rounded px-1.5 py-1 text-white font-bold text-[10px]"
            >
              <option value="bending">Bending Moment</option>
              <option value="tension">Direct Tension</option>
              <option value="torsion">Torsional Shear</option>
            </select>
          </div>
        </div>

        {/* von Mises Results Box */}
        <div className="p-2.5 rounded-[var(--radius-s)] bg-[var(--bg-1)] border border-rose-500/30 space-y-1.5">
          <div className="flex justify-between items-center text-[10px]">
            <span className="text-[var(--alu-dim)]">Max von Mises Stress:</span>
            <strong className="text-white text-xs">{maxStressMpa} MPa</strong>
          </div>
          <div className="flex justify-between items-center text-[10px]">
            <span className="text-[var(--alu-dim)]">Yield Strength (Re):</span>
            <span className="text-slate-300">{yieldStrengthMpa} MPa</span>
          </div>

          {/* Color Gradient Bar */}
          <div className="pt-1">
            <div className="h-2 w-full rounded bg-gradient-to-r from-blue-500 via-green-400 via-yellow-400 to-red-500 shadow-inner" />
            <div className="flex justify-between text-[8px] text-[var(--alu-dim)] pt-0.5 font-mono">
              <span>0 MPa</span>
              <span>138 MPa</span>
              <span>{yieldStrengthMpa} MPa</span>
            </div>
          </div>
        </div>

        {/* Safety Factor Output */}
        <div
          className={`p-2 rounded-[var(--radius-s)] border flex items-center justify-between text-[10px] ${
            isSafe
              ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300'
              : isMarginal
              ? 'bg-amber-950/30 border-amber-500/40 text-amber-300'
              : 'bg-rose-950/30 border-rose-500/40 text-rose-300'
          }`}
        >
          <div className="flex items-center gap-1.5">
            {isSafe ? <ShieldCheck size={14} /> : <AlertTriangle size={14} />}
            <span className="font-bold">Safety Factor (Sf):</span>
          </div>
          <strong className="text-sm font-extrabold">{safetyFactor}</strong>
        </div>

        <p className="text-[9px] leading-snug text-[var(--muted)]">
          {t12(language, 'Bar-theory estimate from the part dimensions. It ignores holes, fillets and the real shape.', 'Parça ölçülerinden çubuk teorisi tahmini. Delikleri, radyüsleri ve gerçek şekli hesaba katmaz.')}
        </p>
      </div>
    </div>
  );
}
