'use client';

/**
 * Site contours for the building brief ("Arsa sınırlarını seç"): none, typed (parcel width ×
 * depth + setbacks) or drawn — three closed polylines / rectangles of the 2D drawing picked as
 * a (parcel), b (max. footprint incl. balconies) and c (max. footprint without balconies).
 * Draw them in the drafter first, then pick them here; nested contours are guessed.
 */

import { useMemo } from 'react';
import { MapPinned } from 'lucide-react';
import { useCadStore } from '@/cad/store/cadStore';
import {
  closedOutlines, guessContours, siteFromDims, SITE_LIMITS, SITE_TYPED_DEFAULT,
  type SiteInput, type SiteTyped,
} from '@/engines/cad/archPlan';
import { t12 } from '@/locales/t12';

const fieldClass = 'w-full px-2 py-1 rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] text-[var(--ink)] tabular-nums focus:outline-none focus-visible:[box-shadow:var(--focus-ring)] focus:border-[var(--cyan)]';

const TYPED_FIELDS: Array<{ key: keyof SiteTyped; en: string; tr: string; step: number }> = [
  { key: 'widthM', en: 'Parcel width m', tr: 'Arsa eni m', step: 0.5 },
  { key: 'depthM', en: 'Parcel depth m', tr: 'Arsa derinliği m', step: 0.5 },
  { key: 'frontM', en: 'Front setback m', tr: 'Ön bahçe mesafesi m', step: 0.5 },
  { key: 'sideM', en: 'Side setback m', tr: 'Yan bahçe mesafesi m', step: 0.5 },
  { key: 'rearM', en: 'Rear setback m', tr: 'Arka bahçe mesafesi m', step: 0.5 },
  { key: 'balconyM', en: 'Balcony projection m', tr: 'Balkon çıkması m', step: 0.1 },
];

export function ArchSitePanel({ site, onChange, language }: { site?: SiteInput; onChange: (s: SiteInput | undefined) => void; language: string }) {
  const T = (en: string, tr: string) => t12(language, en, tr);
  const entities = useCadStore((s) => s.entities);
  const outlines = useMemo(() => closedOutlines(entities), [entities]);
  const mode: 'none' | 'typed' | 'drawn' = site ? site.source : 'none';
  const typed = site?.typed ?? SITE_TYPED_DEFAULT;
  // which outline is a / b / c (by matching points)
  const idOf = (pts?: SiteInput['parcel']) => (pts ? outlines.find((o) => o.pts.length === pts.length && o.pts.every((p, i) => Math.abs(p.x - pts[i].x) < 1 && Math.abs(p.y - pts[i].y) < 1))?.id ?? '' : '');
  const picked = { a: idOf(site?.parcel), b: idOf(site?.withBalconies), c: idOf(site?.noBalconies) };

  const setMode = (m: string) => {
    if (m === 'none') return onChange(undefined);
    if (m === 'typed') return onChange(siteFromDims(typed));
    const g = guessContours(outlines);
    const pts = (id?: string) => outlines.find((o) => o.id === id)?.pts;
    if (!g.a) return onChange({ source: 'drawn', parcel: [] });
    onChange({ source: 'drawn', parcel: pts(g.a)!, withBalconies: pts(g.b), noBalconies: pts(g.c) });
  };
  const pick = (k: 'a' | 'b' | 'c', id: string) => {
    const pts = outlines.find((o) => o.id === id)?.pts;
    const cur: SiteInput = site?.source === 'drawn' ? site : { source: 'drawn', parcel: [] };
    if (k === 'a') onChange({ ...cur, parcel: pts ?? [] });
    if (k === 'b') onChange({ ...cur, withBalconies: pts });
    if (k === 'c') onChange({ ...cur, noBalconies: pts });
  };
  const setTyped = (key: keyof SiteTyped, raw: string) => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    const [lo, hi] = SITE_LIMITS[key];
    onChange(siteFromDims({ ...typed, [key]: Math.min(hi, Math.max(lo, n)) }));
  };
  const label = (o: (typeof outlines)[number], i: number) => `#${i + 1} · ${((o.box.x1 - o.box.x0) / 1000).toFixed(1)} × ${((o.box.y1 - o.box.y0) / 1000).toFixed(1)} m · ${o.areaM2.toFixed(0)} m²`;

  return (
    <div className="space-y-2 pt-2 border-t border-[var(--line)]" data-testid="aegis-site">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[10.5px] font-bold text-[var(--ink)]"><MapPinned size={13} className="text-[var(--cyan)]" />{T('Site boundaries', 'Arsa sınırları')}</span>
        <select aria-label={T('Site boundaries', 'Arsa sınırları')} className={`${fieldClass} w-auto`} value={mode} onChange={(e) => setMode(e.target.value)} data-testid="aegis-site-mode">
          <option value="none">{T('not defined', 'tanımlanmadı')}</option>
          <option value="typed">{T('typed: width × depth + setbacks', 'ölçü gir: en × derinlik + çekme')}</option>
          <option value="drawn">{T('pick closed polylines (a, b, c)', 'kapalı polyline seç (a, b, c)')}</option>
        </select>
      </div>
      {mode === 'none' && <p className="text-[10px] text-[var(--muted)]">{T('No site: the plan is drawn without placement, setback or TAKS / KAKS checks.', 'Arsa yok: plan yerleşim, çekme mesafesi ve TAKS / KAKS kontrolü olmadan çizilir.')}</p>}
      {mode === 'typed' && (
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {TYPED_FIELDS.map((f) => (
            <label key={f.key} className="space-y-1">
              <span className="text-[10px] text-[var(--alu-dim)]">{T(f.en, f.tr)}</span>
              <input type="number" step={f.step} min={SITE_LIMITS[f.key][0]} max={SITE_LIMITS[f.key][1]} className={fieldClass} value={typed[f.key]} onChange={(e) => setTyped(f.key, e.target.value)} />
            </label>
          ))}
        </div>
      )}
      {mode === 'drawn' && (
        outlines.length === 0
          ? <p className="text-[10px] text-[var(--warn)]">{T('No closed polyline in the drawing — draw the contours first (polyline or rectangle), then pick them here.', 'Çizimde kapalı polyline yok — önce konturları çizin (polyline veya dikdörtgen), sonra burada seçin.')}</p>
          : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {([['a', 'a · parcel', 'a · arsa'], ['b', 'b · max. footprint incl. balconies', 'b · balkon dahil en büyük oturum'], ['c', 'c · max. footprint without balconies', 'c · balkonsuz en büyük oturum']] as const).map(([k, en, tr]) => (
                <label key={k} className="space-y-1">
                  <span className="text-[10px] text-[var(--alu-dim)]">{T(en, tr)}</span>
                  <select className={fieldClass} value={picked[k]} onChange={(e) => pick(k, e.target.value)} data-testid={`aegis-site-${k}`}>
                    <option value="">{T('— none —', '— yok —')}</option>
                    {outlines.map((o, i) => <option key={o.id} value={o.id}>{label(o, i)}</option>)}
                  </select>
                </label>
              ))}
            </div>
          )
      )}
    </div>
  );
}
