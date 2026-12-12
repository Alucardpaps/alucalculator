'use client';

/**
 * Studio shell primitives shared by the 2D and 3D studios ("AluCalc Instrument" v6).
 *
 * The 3D studio (src/design-studio/Unified3DStudioV2.tsx + v2/ModeSwitchBar.tsx) defines the
 * regions: top bar (h-11, --bg-1) › breadcrumb bar (min-h 34px, --bg-1, mono 11px) › one ribbon
 * (min-h 38px, --bg-0, 2px accent underline) › tree left | canvas | properties right › status line.
 * These components reproduce those sizes and tokens so 2D CAD lines up region for region, and so
 * either studio can switch to them without a visual change. Tokens only.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, MoreHorizontal } from 'lucide-react';

export interface StudioCrumb {
  label: string;
  onClick?: () => void;
}

/** Breadcrumb bar (same metrics as the 3D ModeSwitchBar). `right` sits at the right end. */
export function StudioCrumbBar({ crumbs, ariaLabel, right, testId }: { crumbs: StudioCrumb[]; ariaLabel: string; right?: React.ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} className="flex shrink-0 items-center gap-x-4 gap-y-1 px-3 py-1 border-b border-[var(--line)] bg-[var(--bg-1)] font-mono text-[11px] select-none min-h-[40px] overflow-x-auto no-scrollbar">
      {/* phones: the mode buttons need the row; a squeezed crumb trail only showed a stray chevron */}
      <nav aria-label={ariaLabel} className={`${right ? 'hidden sm:flex' : 'flex'} items-center gap-1 min-w-0 shrink text-[var(--alu-dim)]`}>
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <React.Fragment key={`${i}-${c.label}`}>
              {i > 0 && <ChevronRight size={10} className="shrink-0 text-[var(--muted)]" />}
              {c.onClick && !last ? (
                <button type="button" onClick={c.onClick} className="truncate max-w-[140px] hover:text-[var(--ink)] hover:underline cursor-pointer focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]">{c.label}</button>
              ) : (
                <span className={`truncate max-w-[180px] ${last ? 'font-bold text-[var(--ink)]' : ''}`}>{c.label}</span>
              )}
            </React.Fragment>
          );
        })}
      </nav>
      {right && <div className="flex items-center gap-x-3 sm:ml-auto shrink-0">{right}</div>}
    </div>
  );
}

/** The one ribbon: mode identity cell, tool groups, and a right slot for global actions. */
export function StudioRibbon({
  icon,
  title,
  accent = 'var(--cyan)',
  children,
  right,
  testId,
  innerRef,
  dataMode,
}: {
  icon: React.ReactNode;
  title: string;
  accent?: string;
  children: React.ReactNode;
  right?: React.ReactNode;
  testId?: string;
  innerRef?: React.Ref<HTMLDivElement>;
  dataMode?: string;
}) {
  return (
    <div
      ref={innerRef}
      data-mode={dataMode}
      data-testid={testId}
      style={{ borderBottomColor: accent }}
      className="relative flex items-center justify-between gap-x-3 px-3 py-1 min-h-[38px] border-b-2 bg-[var(--bg-0)] z-30 shrink-0 text-[10px] select-none whitespace-nowrap"
    >
      <div className="flex items-center gap-x-3 min-w-0">
        <div className="flex items-center gap-1.5 pr-3 border-r border-[var(--line)] font-bold text-[11px] shrink-0" style={{ color: accent }}>
          {icon}
          <span className="hidden lg:inline">{title}</span>
        </div>
        <div className="flex items-center gap-x-2 min-w-0">{children}</div>
      </div>
      {right && <div className="flex items-center gap-1.5 shrink-0">{right}</div>}
    </div>
  );
}

/** A labelled group of ribbon buttons ("Draw", "Modify" …), separated by a hairline. */
export function RibbonGroup({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div role="group" aria-label={label} className={`flex items-center gap-1 pr-2 border-r border-[var(--line-faint)] last:border-r-0 ${className}`}>
      <span className="hidden min-[1960px]:inline text-[9px] font-bold text-[var(--alu-dim)] mr-0.5">{label}</span>
      <div className="flex items-center gap-0.5">{children}</div>
    </div>
  );
}

export const ribbonButtonClass = (active: boolean) =>
  `relative h-7 min-w-7 px-1.5 rounded-[var(--radius-s)] flex items-center justify-center gap-1 cursor-pointer transition-colors focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] ${
    active ? 'bg-[var(--cyan)] text-[var(--accent-ink)]' : 'text-[var(--alu)] hover:text-[var(--ink)] hover:bg-[var(--hover)]'
  }`;

/** Icon button with a short label (label shown from 1960px up; always in the tooltip and aria-label). */
export function RibbonButton({
  icon,
  label,
  title,
  active = false,
  onClick,
  testId,
  showLabel = false,
}: {
  icon: React.ReactNode;
  label: string;
  title?: string;
  active?: boolean;
  onClick: () => void;
  testId?: string;
  showLabel?: boolean;
}) {
  return (
    <button type="button" data-testid={testId} aria-pressed={active} aria-label={label} title={title ?? label} onClick={onClick} className={ribbonButtonClass(active)}>
      {icon}
      {showLabel && <span className="hidden min-[1960px]:inline text-[10px] font-semibold whitespace-nowrap">{label}</span>}
    </button>
  );
}

/** "More" overflow menu for ribbon groups that do not fit at the current width. */
export function RibbonOverflow({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`relative ${className}`}>
      <button type="button" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen((v) => !v)} className={ribbonButtonClass(open)}>
        <MoreHorizontal size={15} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            data-testid="ribbon-overflow-panel"
            onClick={() => setOpen(false)}
            className="absolute right-0 top-full mt-1 z-50 w-[300px] max-h-[70vh] overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line-strong)] bg-[var(--bg-1)] shadow-[var(--shadow-2)] p-2 text-[11px] space-y-2"
          >
            {children}
          </div>
        </>
      )}
    </div>
  );
}

/** Overflow menu section: heading + icon/label rows. */
export function OverflowSection({ label, items, className = '' }: { label: string; className?: string; items: { id: string; icon: React.ReactNode; label: string; active?: boolean; onClick: () => void }[] }) {
  return (
    <div className={className}>
      <div className="px-1 pb-1 text-[9px] font-bold text-[var(--alu-dim)]">{label}</div>
      <div className="grid grid-cols-2 gap-1">
        {items.map((it) => (
          <button
            key={it.id}
            type="button"
            onClick={it.onClick}
            className={`px-2 py-1 rounded-[var(--radius-s)] border flex items-center gap-1.5 text-left cursor-pointer focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] ${
              it.active ? 'border-[var(--cyan)] bg-[var(--accent-soft)] text-[var(--ink)]' : 'border-[var(--line)] bg-[var(--bg-2)] text-[var(--ink)] hover:bg-[var(--hover)]'
            }`}
          >
            <span className="shrink-0 text-[var(--alu)]">{it.icon}</span>
            <span className="truncate font-semibold">{it.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Bottom status line (same metrics as the 3D status line, h-6 → here a taller row hosts the command line). */
export const statusToggleClass = (on: boolean) =>
  `px-1.5 py-0.5 rounded-[var(--radius-s)] border font-mono text-[10px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] ${
    on ? 'bg-[var(--accent-soft)] text-[var(--cyan)] border-[var(--accent-line)]' : 'text-[var(--muted)] border-transparent hover:text-[var(--alu)]'
  }`;

/**
 * Open/closed + width of a side panel, persisted in localStorage (per key). Width is clamped.
 * Reads storage after mount so server and first client render match. `wideWidth` is the default
 * from 1280px up when nothing is stored (3D studio: left 250 → 270, right 290 → 320 at xl).
 */
export function usePersistentPanel(key: string, defaults: { open: boolean; width: number; min: number; max: number; wideWidth?: number }) {
  const [open, setOpenState] = useState(defaults.open);
  const [width, setWidthState] = useState(defaults.width);
  useEffect(() => {
    try {
      const o = window.localStorage.getItem(`${key}-open`);
      const w = Number(window.localStorage.getItem(`${key}-width`));
      if (o === '0' || o === '1') setOpenState(o === '1');
      if (Number.isFinite(w) && w > 0) setWidthState(Math.min(defaults.max, Math.max(defaults.min, w)));
      // no stored width: from 1280px use the wide default (the 3D studio's xl panel widths)
      else if (defaults.wideWidth && window.innerWidth >= 1280) setWidthState(defaults.wideWidth);
    } catch {
      /* storage unavailable */
    }
    // defaults are constants at the call site
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const setOpen = useCallback((v: boolean | ((p: boolean) => boolean)) => {
    setOpenState((prev) => {
      const next = typeof v === 'function' ? v(prev) : v;
      try { window.localStorage.setItem(`${key}-open`, next ? '1' : '0'); } catch { /* storage unavailable */ }
      return next;
    });
  }, [key]);
  const setWidth = useCallback((w: number) => {
    const c = Math.round(Math.min(defaults.max, Math.max(defaults.min, w)));
    setWidthState(c);
    try { window.localStorage.setItem(`${key}-width`, String(c)); } catch { /* storage unavailable */ }
  }, [key, defaults.min, defaults.max]);
  return { open, setOpen, width, setWidth, min: defaults.min, max: defaults.max };
}

/** Side panel with a drag handle on its inner edge (left panel → right edge, right panel → left edge). */
export function StudioSidePanel({
  side,
  width,
  onResize,
  children,
  ariaLabel,
  testId,
}: {
  side: 'left' | 'right';
  width: number;
  onResize: (w: number) => void;
  children: React.ReactNode;
  ariaLabel: string;
  testId?: string;
}) {
  const drag = useRef<{ x: number; w: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    drag.current = { x: e.clientX, w: width };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const dx = e.clientX - drag.current.x;
    onResize(drag.current.w + (side === 'left' ? dx : -dx));
  };
  const onPointerUp = () => { drag.current = null; };
  return (
    <aside
      data-testid={testId}
      aria-label={ariaLabel}
      style={{ width }}
      className={`relative shrink-0 h-full flex flex-col bg-[var(--bg-1)] z-20 ${side === 'left' ? 'border-r' : 'border-l'} border-[var(--line)]`}
    >
      {children}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={ariaLabel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={() => onResize(side === 'left' ? 250 : 290)}
        className={`absolute top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[var(--accent-line)] active:bg-[var(--cyan)] ${side === 'left' ? '-right-0.5' : '-left-0.5'}`}
      />
    </aside>
  );
}

/** Tab strip used inside side panels. */
export function PanelTabs<T extends string>({ tabs, active, onSelect }: { tabs: { id: T; label: string; icon?: React.ReactNode }[]; active: T; onSelect: (id: T) => void }) {
  return (
    <div role="tablist" className="flex shrink-0 border-b border-[var(--line)] bg-[var(--bg-0)] text-[10px] font-mono">
      {tabs.map((t) => {
        const on = t.id === active;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onSelect(t.id)}
            className={`flex-1 py-2 flex items-center justify-center gap-1 border-b-2 -mb-px cursor-pointer transition-colors focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] ${
              on ? 'border-[var(--cyan)] text-[var(--ink)] font-bold' : 'border-transparent text-[var(--alu-dim)] hover:text-[var(--ink)]'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        );
      })}
    </div>
  );
}
