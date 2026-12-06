'use client';

/**
 * Site contours for the building brief ("Arsa sınırlarını seç"): none, typed (parcel width ×
 * depth + setbacks) or drawn — three closed polylines / rectangles of the 2D drawing picked as
 * a (parcel), b (max. footprint incl. balconies) and c (max. footprint without balconies).
 * Draw them in the drafter first, then pick them here; nested contours are guessed.
 *
 * Estate mode ("Site: birden çok blok"): the zones are closed polylines on the zone layers
 * (parcel, building / balcony limit, road, sidewalk, garden, parking, playground, social) —
 * any number (1000+), read in one pass; the panel adds the layers, lets the user pick one as
 * the current layer to draw on, shows count and area per kind and the TAKS / KAKS / block
 * inputs. Colours come from the layer definitions (estate.ts ZONE_DEFS).
 */

import { useEffect, useMemo } from 'react';
import { Layers, MapPinned } from 'lucide-react';
import { useCadStore } from '@/cad/store/cadStore';
import {
  closedOutlines, guessContours, siteFromDims, SITE_LIMITS, SITE_TYPED_DEFAULT,
  ESTATE_DEFAULTS, ESTATE_LIMITS, slimZones, ZONE_DEFS, ZONE_KINDS, zoneLayerId, zoneLayers, zonesFromEntities, zoneTotals,
  type EstateInput, type SiteInput, type SiteTyped,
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

export function ArchSitePanel({ site, onChange, language, estate, onEstate }: {
  site?: SiteInput; onChange: (s: SiteInput | undefined) => void; language: string;
  estate?: EstateInput; onEstate?: (e: EstateInput | undefined) => void;
}) {
  const T = (en: string, tr: string) => t12(language, en, tr);
  const entities = useCadStore((s) => s.entities);
  const layers = useCadStore((s) => s.layers);
  const activeLayerId = useCadStore((s) => s.activeLayerId);
  const mode: 'none' | 'typed' | 'drawn' | 'estate' = estate ? 'estate' : site ? site.source : 'none';
  const outlines = useMemo(() => (mode === 'drawn' ? closedOutlines(entities) : []), [entities, mode]);
  // estate zones: one pass over the drawing, only when the entity list changes
  const zones = useMemo(() => (mode === 'estate' ? zonesFromEntities(entities) : []), [entities, mode]);
  const totals = useMemo(() => zoneTotals(zones), [zones]);
  const zoneSig = useMemo(() => zones.map((z) => `${z.id}:${z.kind}:${z.pts.length}:${Math.round(z.pts[0].x)},${Math.round(z.pts[0].y)}`).join('|'), [zones]);
  // keep the brief's zones in step with the drawing (only when they really changed).
  // estate.zones is a dependency too: re-parsing the text replaces the brief with an
  // empty zone list while the drawing (zoneSig) stays the same.
  const briefSig = useMemo(() => (estate?.zones ?? []).map((z) => `${z.id}:${z.kind}:${z.pts.length}:${Math.round(z.pts[0].x)},${Math.round(z.pts[0].y)}`).join('|'), [estate?.zones]);
  useEffect(() => {
    if (mode !== 'estate' || !estate || !onEstate) return;
    if (briefSig !== zoneSig) onEstate({ ...estate, zones: slimZones(zones) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoneSig, briefSig, mode]);
  const haveLayers = layers.some((l) => l.id === zoneLayerId('parcel'));
  const addZoneLayers = () => {
    const st = useCadStore.getState();
    const have = new Set(st.layers.map((l) => l.id));
    const missing = zoneLayers().filter((l) => !have.has(l.id));
    if (missing.length) useCadStore.setState({ layers: [...st.layers, ...missing] });
    st.setActiveLayer(zoneLayerId('parcel'));
  };
  const setEstateNum = (key: 'blocks' | 'taksMax' | 'kaksMax' | 'spacingM', raw: string) => {
    if (!estate || !onEstate) return;
    if (raw.trim() === '') return onEstate({ ...estate, [key]: undefined });
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    const [lo, hi] = ESTATE_LIMITS[key];
    onEstate({ ...estate, [key]: key === 'blocks' ? Math.round(Math.min(hi, Math.max(lo, n))) : Math.min(hi, Math.max(lo, n)) });
  };
  const typed = site?.typed ?? SITE_TYPED_DEFAULT;
  // which outline is a / b / c (by matching points)
  const idOf = (pts?: SiteInput['parcel']) => (pts ? outlines.find((o) => o.pts.length === pts.length && o.pts.every((p, i) => Math.abs(p.x - pts[i].x) < 1 && Math.abs(p.y - pts[i].y) < 1))?.id ?? '' : '');
  const picked = { a: idOf(site?.parcel), b: idOf(site?.withBalconies), c: idOf(site?.noBalconies) };

  const setMode = (m: string) => {
    if (m === 'estate') { onChange(undefined); onEstate?.({ zones: slimZones(zonesFromEntities(useCadStore.getState().entities)) }); return; }
    if (estate) onEstate?.(undefined);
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
          {onEstate && <option value="estate">{T('estate: several blocks, zones from the drawing', 'site: birden çok blok, bölgeler çizimden')}</option>}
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
      {mode === 'estate' && estate && (
        <div className="space-y-2" data-testid="aegis-estate">
          <p className="text-[10px] text-[var(--muted)]">{T('Draw each zone as a closed polyline or rectangle on its layer (pick it below, it becomes the current layer). Blocks go only inside the building / balcony limits, off roads, sidewalks and green areas.', 'Her bölgeyi kendi katmanında kapalı polyline veya dikdörtgen olarak çizin (aşağıdan seçin, aktif katman olur). Bloklar yalnız bina / balkon sınırları içine, yol, kaldırım ve yeşil alanlara değmeden yerleşir.')}</p>
          {!haveLayers && (
            <button type="button" onClick={addZoneLayers} data-testid="aegis-estate-layers"
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-2 py-1 text-[10.5px] text-[var(--ink)] hover:bg-[var(--bg-3)] focus-visible:[box-shadow:var(--focus-ring)]">
              <Layers size={12} />{T('Add zone layers', 'Bölge katmanlarını ekle')}
            </button>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1" data-testid="aegis-estate-zones">
            {ZONE_KINDS.map((k) => {
              const id = zoneLayerId(k);
              const layer = layers.find((l) => l.id === id);
              const active = activeLayerId === id;
              return (
                <button key={k} type="button" disabled={!layer} onClick={() => useCadStore.getState().setActiveLayer(id)} data-testid={`aegis-zone-${k}`}
                  className={`flex items-center gap-1.5 rounded-[var(--radius-s)] border px-1.5 py-1 text-left text-[10px] tabular-nums disabled:opacity-50 focus-visible:[box-shadow:var(--focus-ring)] ${active ? 'border-[var(--cyan)] bg-[var(--bg-3)]' : 'border-[var(--line)] bg-[var(--bg-1)] hover:bg-[var(--bg-2)]'}`}>
                  {/* swatch: the layer's own colour (CAD data, not a UI colour) */}
                  <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] border border-[var(--line)]" style={{ background: layer?.color ?? ZONE_DEFS[k].color }} />
                  <span className="flex-1 truncate text-[var(--ink)]">{language === 'tr' ? ZONE_DEFS[k].tr : ZONE_DEFS[k].en}</span>
                  <span className="text-[var(--muted)]">{totals[k].count} · {totals[k].areaM2.toFixed(0)} m²</span>
                </button>
              );
            })}
          </div>
          {!totals.parcel.count && <p className="text-[10px] text-[var(--warn)]">{T('No parcel zone yet — draw the parcel on the Parcel layer.', 'Henüz arsa bölgesi yok — arsayı Arsa katmanında çizin.')}</p>}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {([['blocks', 'Blocks (empty = max.)', 'Blok sayısı (boş = en çok)', 1], ['taksMax', 'TAKS max.', 'TAKS en çok', 0.01], ['kaksMax', 'KAKS max.', 'KAKS (emsal) en çok', 0.05], ['spacingM', 'Block spacing m (empty = PAİY)', 'Blok arası m (boş = PAİY)', 0.5]] as const).map(([key, en, tr, step]) => (
              <label key={key} className="space-y-1">
                <span className="text-[10px] text-[var(--alu-dim)]">{T(en, tr)}</span>
                <input type="number" step={step} min={ESTATE_LIMITS[key][0]} max={ESTATE_LIMITS[key][1]} className={fieldClass} data-testid={`aegis-estate-${key}`}
                  value={estate[key] ?? ''} placeholder={key === 'taksMax' ? String(ESTATE_DEFAULTS.taksMax) : key === 'kaksMax' ? String(ESTATE_DEFAULTS.kaksMax) : ''}
                  onChange={(e) => setEstateNum(key, e.target.value)} />
              </label>
            ))}
          </div>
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
