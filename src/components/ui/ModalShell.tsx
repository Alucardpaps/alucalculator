/**
 * Shared modal chrome ("AluCalc Instrument" v6): one scrim, one panel, one header layout,
 * one footer and one icon-button style for every dialog. Exposed as class constants (like
 * `workbenchInputClass`) so existing dialogs can adopt the look without restructuring their
 * JSX, plus small components for new dialogs. Tokens only — see .agents/rules/design-system-instrument.md.
 */
import type { ReactNode } from 'react';

/** Full-screen backdrop that centres the panel. */
export const modalScrimClass = 'fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-[var(--scrim)]';
/** Dialog surface. Add size/height utilities (max-w-4xl, h-[90vh] …) at the call site. */
export const modalPanelClass =
  'flex flex-col overflow-hidden rounded-[var(--radius-l)] border border-[var(--line)] bg-[var(--bg-1)] text-[var(--ink)] shadow-[var(--shadow-2)]';
/** Header bar: icon tile + title block on the left, actions/close on the right. */
export const modalHeaderClass = 'flex shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--bg-2)] px-4 py-3 sm:px-5';
export const modalIconTileClass =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-s)] border border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--cyan)]';
export const modalTitleClass = 'flex items-center gap-2 text-sm font-semibold tracking-wide text-[var(--ink)]';
/** Standard / code badge next to a title (ISO 1302, DIN 2768 …). */
export const modalBadgeClass =
  'rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--cyan)]';
export const modalSubtitleClass = 'text-[11px] text-[var(--alu-dim)]';
/** Footer bar: secondary actions left, primary action right. */
export const modalFooterClass = 'flex shrink-0 items-center justify-between gap-3 border-t border-[var(--line)] bg-[var(--bg-2)] px-4 py-3 sm:px-5';
/** Square icon button (close, collapse …) with the shared focus ring. */
export const iconButtonClass =
  'inline-flex items-center justify-center rounded-[var(--radius-s)] p-1.5 text-[var(--alu-dim)] transition-colors hover:bg-[var(--bg-3)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]';

export function ModalHeader({
  icon,
  title,
  badge,
  subtitle,
  actions,
}: {
  icon?: ReactNode;
  title: ReactNode;
  badge?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className={modalHeaderClass}>
      <div className="flex min-w-0 items-center gap-3">
        {icon && <div className={modalIconTileClass}>{icon}</div>}
        <div className="min-w-0">
          <h2 className={modalTitleClass}>
            <span className="truncate">{title}</span>
            {badge && <span className={modalBadgeClass}>{badge}</span>}
          </h2>
          {subtitle && <p className={modalSubtitleClass}>{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
