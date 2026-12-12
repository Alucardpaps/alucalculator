'use client';
/**
 * Studio toolbar preferences: the icon size the user picked (small / medium / large), kept
 * across visits, and the one icon button every studio toolbar uses (icon first, the name in
 * the tooltip, the label shown only when asked for or when the button is the active one).
 */
import React, { useState } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { ZoomIn } from 'lucide-react';
import { t12 } from '@/locales/t12';

export type ToolbarIconSize = 'sm' | 'md' | 'lg';
export const ICON_PX: Record<ToolbarIconSize, number> = { sm: 14, md: 17, lg: 21 };
const BTN_PX: Record<ToolbarIconSize, number> = { sm: 26, md: 30, lg: 36 };

export const useToolbarPrefs = create<{ iconSize: ToolbarIconSize; setIconSize: (s: ToolbarIconSize) => void }>()(
  persist((set) => ({ iconSize: 'md', setIconSize: (iconSize) => set({ iconSize }) }), { name: 'alucalc-studio-toolbar-v1' }),
);

type IconCmp = React.ComponentType<{ size?: number; className?: string }>;

export function ToolIcon({
  icon: Icon,
  label,
  onClick,
  active,
  disabled,
  showLabel,
  kbd,
  tone,
  testId,
}: {
  icon: IconCmp;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  /** show the name next to the icon (active workbench, primary action) */
  showLabel?: boolean;
  kbd?: string;
  tone?: 'accent' | 'warn' | 'bad';
  testId?: string;
}) {
  const size = useToolbarPrefs((s) => s.iconSize);
  const toneCls = active
    ? 'bg-[var(--cyan)] text-[var(--accent-ink)] border-[var(--cyan)]'
    : tone === 'warn'
      ? 'text-[var(--warn)] border-transparent hover:border-[var(--warn)]/50 hover:bg-[var(--warn)]/10'
      : tone === 'bad'
        ? 'text-[var(--bad)] border-transparent hover:border-[var(--bad)]/50 hover:bg-[var(--bad)]/10'
        : tone === 'accent'
          ? 'text-[var(--cyan)] border-transparent hover:border-[var(--cyan)]/50 hover:bg-[var(--cyan)]/10'
          : 'text-[var(--alu)] border-transparent hover:text-[var(--ink)] hover:bg-[var(--hover)]';
  const title = kbd ? `${label} (${kbd})` : label;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      aria-pressed={active}
      data-testid={testId}
      style={{ minWidth: BTN_PX[size], height: BTN_PX[size] }}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[var(--radius-s)] border px-1 font-bold text-[10.5px] transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-default focus-visible:[box-shadow:var(--focus-ring)] ${toneCls} ${showLabel ? 'px-2' : ''}`}
    >
      <Icon size={ICON_PX[size]} />
      {showLabel && <span className="whitespace-nowrap">{label}</span>}
    </button>
  );
}

/** Thin divider between icon groups. */
export const ToolSep = () => <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-[var(--line)]" />;

/** Icon-size picker: one icon, three sizes in a small popover. */
export function IconSizePicker({ language }: { language: string }) {
  const [open, setOpen] = useState(false);
  const size = useToolbarPrefs((s) => s.iconSize);
  const setSize = useToolbarPrefs((s) => s.setIconSize);
  const opts: [ToolbarIconSize, string, string][] = [['sm', 'Small', 'Küçük'], ['md', 'Medium', 'Orta'], ['lg', 'Large', 'Büyük']];
  return (
    <div className="relative">
      <ToolIcon icon={ZoomIn} label={t12(language, 'Toolbar icon size', 'Simge boyutu')} onClick={() => setOpen((v) => !v)} testId="toolbar-icon-size" />
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div role="radiogroup" aria-label={t12(language, 'Toolbar icon size', 'Simge boyutu')} className="absolute right-0 top-full z-50 mt-1 flex gap-1 rounded-[var(--radius-m)] border border-[var(--line-strong)] bg-[var(--bg-1)] p-1.5 shadow-[var(--shadow-2)]">
            {opts.map(([k, en, tr]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={size === k}
                onClick={() => { setSize(k); setOpen(false); }}
                className={`flex flex-col items-center gap-0.5 rounded-[var(--radius-s)] border px-2 py-1 text-[10px] font-bold cursor-pointer ${size === k ? 'border-[var(--cyan)] text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:text-[var(--ink)]'}`}
              >
                <ZoomIn size={ICON_PX[k]} />
                {t12(language, en, tr)}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
