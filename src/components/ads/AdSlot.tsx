'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { ADSENSE_CLIENT, AD_LIMITS, getAdSlots, resolveAdSlots, type AdPlacement } from '@/config/ads';
import { loadAdSense, requestAdFill } from '@/lib/ads/adsenseLoader';
import { useConsentStore } from '@/store/consentStore';
import { useAdsStore } from '@/store/adsStore';
import { useLicenseStore } from '@/store/licenseStore';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

type Phase = 'waiting' | 'ready' | 'loading' | 'filled' | 'collapsed';

const IS_DEV = process.env.NODE_ENV === 'development';

/** Nearest vertically scrolling ancestor (the OS layout scrolls inside <main>, not the window). */
function scrollParent(el: HTMLElement): HTMLElement | null {
  let p = el.parentElement;
  while (p) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
    p = p.parentElement;
  }
  return null;
}

/** Content above the slot, in px, measured from the top of the scrolling area. */
function contentAbove(el: HTMLElement): number {
  const sp = scrollParent(el);
  const top = el.getBoundingClientRect().top;
  if (!sp) return top + window.scrollY;
  return top - sp.getBoundingClientRect().top + sp.scrollTop;
}

/**
 * Quiet AdSense unit. Renders nothing unless: an AdSense client id is configured, the route is on the
 * allow-list, the visitor accepted ads/cookies, the plan is free and focus mode is off. Reserves its
 * height up front, loads ~200px before view, and collapses to zero height when not filled.
 */
export function AdSlot({ placement = 'content-end' }: { placement?: AdPlacement }) {
  const pathname = usePathname();
  const language = useI18nStore((s) => s.language);
  const plan = useLicenseStore((s) => s.plan);
  const focusMode = useAdsStore((s) => s.focusMode);
  const consent = useConsentStore((s) => s.choice);
  const hydrated = useConsentStore((s) => s.hydrated);

  const devPlaceholder = IS_DEV && !ADSENSE_CLIENT && getAdSlots(pathname).some((s) => s.placement === placement);
  const def = hydrated
    ? resolveAdSlots({ pathname, clientId: ADSENSE_CLIENT, plan, focusMode, consent }).find((s) => s.placement === placement)
    : undefined;
  const active = Boolean(def) || (devPlaceholder && !focusMode && plan === 'free');

  const wrapRef = useRef<HTMLDivElement>(null);
  const insRef = useRef<HTMLModElement>(null);
  const [phase, setPhase] = useState<Phase>('waiting');
  const started = useRef(false);

  // Reset when the route changes so a new page is evaluated afresh.
  useEffect(() => {
    started.current = false;
    setPhase('waiting');
  }, [pathname, active]);

  // Eligibility: at least one viewport of content above the slot (so never in the first viewport).
  const check = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    setPhase((p) => {
      if (p !== 'waiting') return p;
      if (devPlaceholder) return 'ready'; // dev only: always show the frame so layout can be checked
      return contentAbove(el) >= window.innerHeight * AD_LIMITS.minViewportsAbove ? 'ready' : p;
    });
  }, [devPlaceholder]);

  useEffect(() => {
    if (!active) return;
    check();
    const timers = [setTimeout(check, 800), setTimeout(check, 2500), setTimeout(check, 6000)];
    window.addEventListener('resize', check);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener('resize', check);
    };
  }, [active, check, pathname]);

  // Some page roots are flex items that shrink below their content (`min-h-screen` + flex-shrink), so the
  // content overflows past them and a following sibling would land mid-page. Push the slot below the real end.
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    if (!active) return;
    const el = wrapRef.current;
    const prev = el?.previousElementSibling as HTMLElement | null;
    if (!el || !prev) return;
    const measure = () => {
      const extra = Math.max(0, Math.round(prev.scrollHeight - prev.getBoundingClientRect().height));
      setOffset((o) => (o === extra ? o : extra));
      check();
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(prev);
    Array.from(prev.children).forEach((c) => ro.observe(c));
    const timers = [setTimeout(measure, 800), setTimeout(measure, 2500)];
    return () => {
      ro.disconnect();
      timers.forEach(clearTimeout);
    };
  }, [active, pathname, check]);

  // Lazy load: ~200px before the frame enters view.
  useEffect(() => {
    if (!active || phase !== 'ready' || !def || devPlaceholder || started.current) return;
    const el = wrapRef.current;
    if (!el) return;
    const sp = scrollParent(el);
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting) || started.current) return;
        started.current = true;
        io.disconnect();
        setPhase('loading');
        loadAdSense(ADSENSE_CLIENT)
          .then(() => requestAdFill())
          .catch(() => setPhase('collapsed'));
      },
      { root: sp, rootMargin: `${AD_LIMITS.lazyMarginPx}px 0px` },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [active, phase, def, devPlaceholder]);

  // Fill status → collapse when unfilled.
  useEffect(() => {
    if (phase !== 'loading') return;
    const ins = insRef.current;
    if (!ins) return;
    const read = () => {
      const st = ins.getAttribute('data-ad-status');
      if (st === 'filled') setPhase('filled');
      else if (st === 'unfilled') setPhase('collapsed');
    };
    const mo = new MutationObserver(read);
    mo.observe(ins, { attributes: true, attributeFilter: ['data-ad-status'] });
    const timer = setTimeout(() => {
      if (ins.getAttribute('data-ad-status') !== 'filled') setPhase('collapsed');
    }, AD_LIMITS.unfilledTimeoutMs);
    read();
    return () => {
      mo.disconnect();
      clearTimeout(timer);
    };
  }, [phase]);

  if (!active) return null;

  // Not (yet) eligible, or collapsed: occupy no space at all.
  const hidden = phase === 'waiting' || phase === 'collapsed';
  const minHeight = def?.minHeight ?? 280;
  const label = t12(language, 'Advertisement', 'Reklam');

  return (
    <aside
      ref={wrapRef}
      data-ad-slot={placement}
      data-ad-phase={phase}
      aria-label={label}
      style={offset ? { marginTop: offset } : undefined}
      className={hidden ? 'h-0 overflow-hidden' : 'mx-auto my-10 w-full max-w-[970px] px-3 sm:px-6 shrink-0'}
    >
      {!hidden && (
        <div
          className={`rounded-[var(--radius-s)] border bg-[var(--bg-1)] px-3 pb-3 pt-2 ${
            devPlaceholder ? 'border-dashed border-[var(--alu-dim)]' : 'border-[var(--line)]'
          }`}
          style={{ minHeight }}
        >
          <div className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[var(--muted)]">
            {label}
            {devPlaceholder && <span className="ml-2 normal-case">· dev placeholder · {placement} · {minHeight}px</span>}
          </div>
          {!devPlaceholder && def && (
            <ins
              ref={insRef}
              className="adsbygoogle"
              style={{ display: 'block', minHeight: minHeight - 40 }}
              data-ad-client={ADSENSE_CLIENT}
              data-ad-slot={def.slotId}
              data-ad-format="auto"
              data-full-width-responsive="true"
            />
          )}
        </div>
      )}
    </aside>
  );
}

export default AdSlot;
