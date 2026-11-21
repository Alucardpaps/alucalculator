'use client';

/**
 * Small accessible popover used by the technical-drawing toolbar to fold
 * less-used controls into labelled buttons. Closes on outside pointer-down,
 * Escape (focus returns to the trigger) and on scroll/resize of the window.
 * The panel is position:fixed so no overflow-hidden ancestor can clip it.
 */
import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

interface Props {
  label: React.ReactNode;
  icon?: React.ReactNode;
  title?: string;
  ariaLabel: string;
  children: React.ReactNode;
  /** Close the panel when any button inside it is clicked (for action menus). */
  closeOnAction?: boolean;
  width?: number;
}

export function DrawingToolbarMenu({ label, icon, title, ariaLabel, children, closeOnAction = false, width = 260 }: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const id = useId();

  const place = useCallback(() => {
    const b = btnRef.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    const w = Math.min(width, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    setPos({ left, top: r.bottom + 4 });
  }, [width]);

  useLayoutEffect(() => { if (open) place(); }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); btnRef.current?.focus(); }
    };
    const onResize = () => place();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [open, place]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-controls={open ? id : undefined}
        aria-label={ariaLabel}
        title={title ?? ariaLabel}
        className={`flex cursor-pointer items-center gap-1 rounded-[var(--radius-s)] border px-2 py-1 text-[9.5px] font-bold focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] ${open ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--ink)]' : 'border-[var(--line)] bg-[var(--bg-2)] text-[var(--alu)] hover:bg-[var(--bg-3)]'}`}
      >
        {icon}
        <span>{label}</span>
        <span aria-hidden className="text-[8px] leading-none text-[var(--muted)]">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div
          ref={panelRef}
          id={id}
          role="group"
          aria-label={ariaLabel}
          onClick={closeOnAction ? (e) => { if ((e.target as HTMLElement).closest('button')) setOpen(false); } : undefined}
          style={{ position: 'fixed', left: pos.left, top: pos.top, width, maxWidth: 'calc(100vw - 16px)' }}
          className="z-50 flex max-h-[70vh] flex-col gap-2 overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-2.5 text-[10px] text-[var(--ink)] shadow-2xl"
        >
          {children}
        </div>
      )}
    </>
  );
}
