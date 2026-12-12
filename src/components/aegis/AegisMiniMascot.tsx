'use client';

/**
 * AeGiS Mini: chibi wolf-fox robot (docs/assets/aegis/aegis_chibi_master_concept.png).
 * Brushed-aluminium shell, amber optics, ear sensor pods, segmented tail; quadruped and
 * bipedal forms. Pure SVG + CSS animation, colours from theme tokens (--ag-*, --warn),
 * so it costs nothing on first paint and follows every theme. Motion stops for
 * prefers-reduced-motion (AegisMiniMascot.module.css).
 */

import React, { useId } from 'react';
import styles from './AegisMiniMascot.module.css';
import type { LocomotionForm, MascotActivity } from '@/store/aegisMascotStore';

export interface AegisMiniMascotProps {
  /** 'head' = face only, for small icons (chat avatar, menus) */
  form?: LocomotionForm | 'head';
  activity?: MascotActivity;
  /** px; the figure keeps its aspect ratio */
  size?: number;
  className?: string;
  title?: string;
  onClick?: () => void;
}

const SHELL = 'var(--agm-shell)';
const SHELL_HI = 'var(--agm-shell-hi)';
const SHELL_LO = 'var(--agm-shell-lo)';
const LINE = 'var(--agm-outline)';
const JOINT = 'var(--agm-joint)';

function Head({ g }: { g: string }) {
  return (
    <g className={styles.head}>
      {/* ears with sensor grilles */}
      <g className={styles.earL}>
        <path d="M58 62 L50 14 Q52 8 58 12 L86 40 Z" fill={`url(#${g}-shell)`} stroke={LINE} strokeWidth="2.2" strokeLinejoin="round" />
        <path d="M60 52 L56 24 L78 42 Z" fill={SHELL_LO} />
        <path d="M61 46 l8 -4 M60 40 l7 -3 M59 34 l5 -2" stroke={LINE} strokeWidth="1.4" strokeLinecap="round" />
      </g>
      <g className={styles.earR}>
        <path d="M142 62 L150 14 Q148 8 142 12 L114 40 Z" fill={`url(#${g}-shell)`} stroke={LINE} strokeWidth="2.2" strokeLinejoin="round" />
        <path d="M140 52 L144 24 L122 42 Z" fill={SHELL_LO} />
        <path d="M139 46 l-8 -4 M140 40 l-7 -3 M141 34 l-5 -2" stroke={LINE} strokeWidth="1.4" strokeLinecap="round" />
      </g>
      {/* skull */}
      <path d="M100 30 C138 30 152 52 152 76 C152 106 130 122 100 122 C70 122 48 106 48 76 C48 52 62 30 100 30 Z" fill={`url(#${g}-shell)`} stroke={LINE} strokeWidth="2.4" />
      <path d="M72 40 Q100 30 128 40" stroke={SHELL_HI} strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.8" />
      <path d="M100 32 V52" stroke={LINE} strokeWidth="1.2" opacity="0.5" />
      <circle cx="90" cy="44" r="1.6" fill={LINE} opacity="0.6" />
      <circle cx="110" cy="44" r="1.6" fill={LINE} opacity="0.6" />
      {/* ear sensor pods (amber rings) */}
      <g>
        <circle cx="47" cy="84" r="9" fill={SHELL_LO} stroke={LINE} strokeWidth="2" />
        <circle cx="45" cy="84" r="5" fill="var(--warn)" className={styles.pod} />
        <circle cx="153" cy="84" r="9" fill={SHELL_LO} stroke={LINE} strokeWidth="2" />
        <circle cx="155" cy="84" r="5" fill="var(--warn)" className={styles.pod} />
      </g>
      {/* eyes: amber optical lenses */}
      <g className={styles.eyes}>
        {[80, 120].map((cx) => (
          <g key={cx}>
            <ellipse cx={cx} cy="78" rx="14" ry="15" fill="var(--ag-visor)" stroke={LINE} strokeWidth="2" />
            <ellipse cx={cx} cy="79" rx="11" ry="12" fill={`url(#${g}-iris)`} />
            <circle className={styles.pupil} cx={cx} cy="80" r="5.2" fill="var(--ag-visor)" />
            <circle cx={cx - 4} cy="74" r="3.2" fill="var(--ag-spec)" />
            <circle cx={cx + 4} cy="85" r="1.4" fill="var(--ag-spec)" />
          </g>
        ))}
      </g>
      {/* muzzle */}
      <path d="M84 98 Q100 88 116 98 Q118 112 100 114 Q82 112 84 98 Z" fill={SHELL_HI} stroke={LINE} strokeWidth="1.8" />
      <path d="M95 97 Q100 94 105 97 Q103 102 100 103 Q97 102 95 97 Z" fill="var(--ag-visor)" />
      <path className={styles.mouth} d="M92 106 Q100 112 108 106" stroke={LINE} strokeWidth="2" fill="none" strokeLinecap="round" />
    </g>
  );
}

function Tail({ g, x, y, angle }: { g: string; x: number; y: number; angle: number }) {
  // segmented tail: plates getting larger, then a white-ish tip
  const segs = [0, 1, 2, 3, 4];
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`}>
      <g className={styles.tail}>
        {segs.map((i) => (
          <g key={i} transform={`rotate(${-i * 14}) translate(${8 + i * 13} 0)`}>
            <rect x="-7" y={-6 - i} width="14" height={12 + 2 * i} rx="5" fill={`url(#${g}-shell)`} stroke={LINE} strokeWidth="1.8" />
            <rect x="-7" y={-2} width="14" height="3" fill={JOINT} />
          </g>
        ))}
        <path d="M70 -46 Q84 -70 76 -84 Q66 -64 58 -52 Z" fill={SHELL_HI} stroke={LINE} strokeWidth="1.8" strokeLinejoin="round" />
      </g>
    </g>
  );
}

function Limb({ g, x, y, len, w, cls, angle = 0 }: { g: string; x: number; y: number; len: number; w: number; cls?: string; angle?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`}>
      <g className={cls}>
        <circle r={w * 0.55} fill={JOINT} stroke={LINE} strokeWidth="1.8" />
        <rect x={-w / 2} y="2" width={w} height={len * 0.48} rx={w / 2.4} fill={`url(#${g}-shell)`} stroke={LINE} strokeWidth="1.8" />
        <circle cy={len * 0.52} r={w * 0.42} fill={JOINT} stroke={LINE} strokeWidth="1.5" />
        <rect x={-w / 2.2} y={len * 0.55} width={w / 1.1} height={len * 0.4} rx={w / 2.6} fill={`url(#${g}-shell)`} stroke={LINE} strokeWidth="1.8" />
        <ellipse cy={len} rx={w * 0.75} ry={w * 0.42} fill={SHELL_LO} stroke={LINE} strokeWidth="1.8" />
      </g>
    </g>
  );
}

export function AegisMiniMascot({ form = 'quadruped', activity = 'idle', size = 160, className, title = 'AeGiS Mini', onClick }: AegisMiniMascotProps) {
  const g = useId().replace(/[:]/g, '');
  const biped = form === 'bipedal';
  const head = form === 'head';
  return (
    <svg
      viewBox={head ? '34 4 132 124' : biped ? '20 0 180 250' : '0 0 230 200'}
      width={size}
      height={size * (head ? 124 / 132 : biped ? 250 / 180 : 200 / 230)}
      role="img"
      aria-label={title}
      data-testid="aegis-mini-mascot"
      data-form={form}
      data-activity={activity}
      className={`${styles.root} ${styles[activity] ?? ''} ${className ?? ''}`}
      onClick={onClick}
      style={onClick ? { cursor: 'pointer' } : undefined}
    >
      <defs>
        <linearGradient id={`${g}-shell`} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor={SHELL_HI} />
          <stop offset="0.55" stopColor={SHELL} />
          <stop offset="1" stopColor={SHELL_LO} />
        </linearGradient>
        <radialGradient id={`${g}-iris`} cx="0.45" cy="0.4" r="0.7">
          <stop offset="0" stopColor="var(--ag-brass-hi)" />
          <stop offset="0.6" stopColor="var(--warn)" />
          <stop offset="1" stopColor="color-mix(in oklab, var(--warn) 55%, black)" />
        </radialGradient>
      </defs>
      {!head && <ellipse cx={biped ? 110 : 115} cy={biped ? 242 : 192} rx={biped ? 46 : 80} ry="6" fill="var(--ag-ao)" className={styles.shadow} />}

      {head ? (
        <g className={styles.body}><Head g={g} /></g>
      ) : biped ? (
        <g className={styles.body}>
          <Tail g={g} x={136} y={190} angle={-10} />
          <Limb g={g} x={94} y={180} len={56} w={20} cls={styles.legL} />
          <Limb g={g} x={126} y={180} len={56} w={20} cls={styles.legR} />
          {/* torso */}
          <path d="M80 132 Q110 122 140 132 L136 186 Q110 196 84 186 Z" fill={`url(#${g}-shell)`} stroke={LINE} strokeWidth="2.2" />
          <path d="M94 146 Q110 140 126 146 L124 170 Q110 176 96 170 Z" fill={SHELL_HI} stroke={LINE} strokeWidth="1.5" />
          <circle cx="110" cy="158" r="4" fill="var(--warn)" className={styles.core} />
          <Limb g={g} x={80} y={140} len={42} w={15} cls={styles.armL} angle={38} />
          <Limb g={g} x={140} y={140} len={42} w={15} cls={styles.armR} angle={-60} />
          {/* collar */}
          <rect x="88" y="122" width="44" height="12" rx="5" fill={SHELL_LO} stroke={LINE} strokeWidth="1.8" />
          <g transform="translate(10 4)"><Head g={g} /></g>
        </g>
      ) : (
        <g className={styles.body}>
          <Tail g={g} x={168} y={110} angle={-35} />
          <Limb g={g} x={150} y={128} len={52} w={18} cls={styles.legR} />
          <Limb g={g} x={82} y={128} len={52} w={18} cls={styles.legL} />
          <path d="M66 104 Q118 88 172 104 Q182 124 168 140 Q118 150 70 140 Q56 124 66 104 Z" fill={`url(#${g}-shell)`} stroke={LINE} strokeWidth="2.2" />
          <path d="M92 104 Q118 98 144 104" stroke={SHELL_HI} strokeWidth="3" fill="none" strokeLinecap="round" />
          <circle cx="118" cy="122" r="7" fill={JOINT} stroke={LINE} strokeWidth="1.5" />
          <circle cx="118" cy="122" r="3" fill="var(--warn)" className={styles.core} />
          <Limb g={g} x={160} y={130} len={50} w={18} cls={styles.legL} />
          <Limb g={g} x={92} y={130} len={50} w={18} cls={styles.legR} />
          <g transform="translate(-6 6) scale(0.92)"><Head g={g} /></g>
        </g>
      )}

      {activity === 'thinking' && !head && (
        <g className={styles.think}>
          <circle cx={biped ? 170 : 186} cy="30" r="4" fill="var(--cyan)" />
          <circle cx={biped ? 182 : 198} cy="18" r="6" fill="var(--cyan)" />
          <circle cx={biped ? 194 : 212} cy="6" r="3" fill="var(--cyan)" />
        </g>
      )}
    </svg>
  );
}

export default AegisMiniMascot;
