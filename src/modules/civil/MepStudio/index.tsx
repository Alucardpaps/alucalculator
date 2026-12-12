'use client';
/**
 * MEP Studio — building-services design desk.
 * Five discipline solvers + a coordination checker (engine.ts), fed by a typed or
 * AeGiS-routed brief. UI only: no engineering maths in this file.
 */
import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Building2, Wind, Flame, Droplets, Zap, ShieldAlert, ScanSearch, RotateCcw, Sparkles, Download, CheckCircle2, AlertTriangle, Bot,
} from 'lucide-react';
import { useMepStore } from './store';
import { summarizeForAi, CONVENTIONS, type MepRunResult } from './engine';
import type { BuildingSpec, Discipline, SizedElement } from './engine/types';
import { DISCIPLINE_TOKEN } from './disciplineTokens';
import { MepProjectLink } from './MepProjectLink';
import { useI18nStore } from '@/store/i18nStore';
import { registerPageContext } from '@/lib/ai/copilotEngine';
import { useAegisCadHost, openAegis } from '@/store/aegisStore';

const MepRiser3D = dynamic(() => import('./MepRiser3D'), {
  ssr: false,
  loading: () => <div className="h-full w-full grid place-items-center text-[var(--muted)] text-xs font-mono">3D…</div>,
});

type Lang = 'tr' | 'en';
const T = {
  title: { tr: 'MEP Studio', en: 'MEP Studio' },
  subtitle: {
    tr: 'Bina tesisat tasarımı · 5 disiplin çözücüsü + deterministik koordinasyon denetçisi',
    en: 'Building-services design · 5 discipline solvers + deterministic coordination checker',
  },
  briefLabel: { tr: 'Proje brifi (AeGiS’ten /mep ile de gelir)', en: 'Project brief (AeGiS can send it with /mep)' },
  briefPh: {
    tr: 'Örn. 8 katlı ofis binası, kat başı 1200 m², kat yüksekliği 3,75 m, kış -5 °C, yaz 35 °C, şaft 12 m²',
    en: 'e.g. 8-storey office building, 1,200 m² per floor, floor-to-floor 3.75 m, winter -5 °C, summer 35 °C, shaft 12 m²',
  },
  read: { tr: 'Brifi oku ve tasarla', en: 'Read brief & design' },
  reading: { tr: 'Okunuyor…', en: 'Reading…' },
  viaAi: { tr: 'AI ile okundu, aralık kontrolünden geçti', en: 'Read with AI, range-checked' },
  offline: { tr: 'Çevrimdışı ayrıştırıcı', en: 'Offline parser' },
  recognized: { tr: 'Algılanan', en: 'Recognized' },
  rejected: { tr: 'Reddedilen (aralık dışı)', en: 'Rejected (out of range)' },
  reset: { tr: 'Sıfırla', en: 'Reset' },
  askAegis: { tr: 'AeGiS’e yorumlat', en: 'Ask AeGiS to review' },
  export: { tr: 'JSON rapor', en: 'JSON report' },
  inputs: { tr: 'Girdiler', en: 'Inputs' },
  building: { tr: 'Bina', en: 'Building' },
  envelope: { tr: 'Zarf', en: 'Envelope' },
  climate: { tr: 'İklim', en: 'Climate' },
  systems: { tr: 'Sistem', en: 'Systems' },
  agents: { tr: 'Tasarım ajanları', en: 'Design agents' },
  checker: { tr: 'Denetçi', en: 'Checker' },
  loop: { tr: 'Denetle → düzelt döngüsü', en: 'Check → resolve loop' },
  iteration: { tr: 'Tur', en: 'Pass' },
  found: { tr: 'bulunan', en: 'found' },
  fixedL: { tr: 'Uygulanan düzeltmeler', en: 'Resolutions applied' },
  clean: { tr: 'Temiz — tüm kurallar sağlandı', en: 'Clean — all rules satisfied' },
  open: { tr: 'Açık sorunlar (mühendis kararı gerekir)', en: 'Open issues (engineer decision required)' },
  noOpen: { tr: 'Açık sorun yok.', en: 'No open issues.' },
  schedule: { tr: 'Eleman listesi', en: 'Element schedule' },
  view3d: { tr: '3D koordinasyon görünümü', en: '3D coordination view' },
  method: { tr: 'Metodoloji ve izlenebilirlik', en: 'Methodology & traceability' },
  conventions: { tr: 'Tasarım kabulleri (heuristic)', en: 'Design conventions (heuristic)' },
  quantities: { tr: 'Metrajlar', en: 'Quantities' },
  cableNote: { tr: 'yalnız dağıtım besleyicileri', en: 'distribution feeders only' },
} satisfies Record<string, Record<Lang, string>>;

const DISC: Record<Discipline, { tr: string; en: string; icon: typeof Wind; std: string }> = {
  ventilation: { tr: 'Havalandırma', en: 'Ventilation', icon: Wind, std: 'EN 16798-1/-3' },
  thermal: { tr: 'Isıtma / soğutma', en: 'Heating / cooling', icon: Flame, std: 'EN 12831-1' },
  plumbing: { tr: 'Sıhhi tesisat', en: 'Plumbing', icon: Droplets, std: 'DIN 1988-300 · EN 12056-2' },
  electrical: { tr: 'Elektrik', en: 'Electrical', icon: Zap, std: 'IEC 60364-5-52' },
  fire: { tr: 'Sprinkler', en: 'Sprinklers', icon: ShieldAlert, std: 'EN 12845' },
  coordination: { tr: 'Koordinasyon', en: 'Coordination', icon: ScanSearch, std: 'shaft · ceiling' },
};
const DESIGN_DISCIPLINES: Discipline[] = ['ventilation', 'thermal', 'plumbing', 'electrical', 'fire'];

type Field = { key: keyof BuildingSpec; tr: string; en: string; unit: string; step: number };
const GROUPS: { id: keyof typeof T; fields: Field[] }[] = [
  {
    id: 'building',
    fields: [
      { key: 'floors', tr: 'Kat sayısı', en: 'Storeys', unit: '', step: 1 },
      { key: 'floorArea_m2', tr: 'Kat alanı (brüt)', en: 'Floor area (gross)', unit: 'm²', step: 50 },
      { key: 'planAspect', tr: 'Plan oranı U/G', en: 'Plan aspect L/W', unit: '', step: 0.1 },
      { key: 'floorHeight_m', tr: 'Kat yüksekliği', en: 'Floor-to-floor', unit: 'm', step: 0.05 },
      { key: 'clearHeight_m', tr: 'Net tavan yüksekliği', en: 'Clear height', unit: 'm', step: 0.05 },
      { key: 'slabThickness_m', tr: 'Döşeme kalınlığı', en: 'Slab thickness', unit: 'm', step: 0.01 },
      { key: 'netToGross', tr: 'Net/brüt oranı', en: 'Net/gross', unit: '', step: 0.01 },
    ],
  },
  {
    id: 'envelope',
    fields: [
      { key: 'glazingRatio', tr: 'Cam oranı', en: 'Glazing ratio', unit: '', step: 0.05 },
      { key: 'uWall_wm2k', tr: 'U duvar', en: 'U wall', unit: 'W/m²K', step: 0.05 },
      { key: 'uWindow_wm2k', tr: 'U pencere', en: 'U window', unit: 'W/m²K', step: 0.1 },
      { key: 'uRoof_wm2k', tr: 'U çatı', en: 'U roof', unit: 'W/m²K', step: 0.05 },
      { key: 'windowGValue', tr: 'g değeri', en: 'g-value', unit: '', step: 0.05 },
    ],
  },
  {
    id: 'climate',
    fields: [
      { key: 'winterOutdoor_c', tr: 'Kış dış', en: 'Winter outdoor', unit: '°C', step: 1 },
      { key: 'summerOutdoor_c', tr: 'Yaz dış', en: 'Summer outdoor', unit: '°C', step: 1 },
      { key: 'winterIndoor_c', tr: 'Kış iç', en: 'Winter indoor', unit: '°C', step: 1 },
      { key: 'summerIndoor_c', tr: 'Yaz iç', en: 'Summer indoor', unit: '°C', step: 1 },
    ],
  },
  {
    id: 'systems',
    fields: [
      { key: 'heatRecovery', tr: 'Isı geri kazanım', en: 'Heat recovery', unit: '', step: 0.05 },
      { key: 'shaftArea_m2', tr: 'Şaft alanı', en: 'Shaft area', unit: 'm²', step: 0.5 },
      { key: 'mainsPressure_bar', tr: 'Şebeke basıncı', en: 'Mains pressure', unit: 'bar', step: 0.1 },
      { key: 'sfpLimit_wPerM3s', tr: 'SFP sınırı', en: 'SFP limit', unit: 'W/(m³/s)', step: 50 },
      { key: 'voltageDropLimit_pct', tr: 'Gerilim düşümü sınırı', en: 'Voltage-drop limit', unit: '%', step: 0.5 },
      { key: 'cableGroupingFactor', tr: 'Gruplama faktörü', en: 'Grouping factor', unit: '', step: 0.05 },
    ],
  },
];

const localeOf = (lang: Lang) => (lang === 'tr' ? 'tr-TR' : 'en-US');
const fmtIn = (loc: string) => (x: number, d = 0) => x.toLocaleString(loc, { maximumFractionDigits: d, minimumFractionDigits: d });

function Panel({ title, children, className = '', right }: { title: string; children: React.ReactNode; className?: string; right?: React.ReactNode }) {
  return (
    <section className={`rounded-[var(--radius-l)] border border-[var(--line)] bg-[var(--bg-2)] ${className}`}>
      <header className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-3 py-2">
        <h2 className="text-xs font-semibold text-[var(--alu)]">{title}</h2>
        {right}
      </header>
      <div className="p-3">{children}</div>
    </section>
  );
}

function Kpi({ label, value, unit, sub }: { label: string; value: string; unit: string; sub?: string }) {
  return (
    <div className="rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-2)] px-3 py-2">
      <div className="text-[11px] text-[var(--alu-dim)]">{label}</div>
      <div className="font-mono tabular-nums text-lg text-[var(--ink)]">
        {value} <span className="text-xs text-[var(--muted)]">{unit}</span>
      </div>
      {sub && <div className="text-[10px] font-mono text-[var(--muted)]">{sub}</div>}
    </div>
  );
}

function elementsOf(r: MepRunResult, d: Discipline): SizedElement[] {
  const x = r.design;
  return d === 'ventilation' ? x.ventilation.elements
    : d === 'thermal' ? x.thermal.elements
      : d === 'plumbing' ? x.plumbing.elements
        : d === 'electrical' ? x.electrical.elements
          : d === 'fire' ? x.fire.elements : [];
}

function keyResult(r: MepRunResult, d: Discipline, lang: Lang): string {
  const x = r.design;
  const fmt = fmtIn(localeOf(lang));
  switch (d) {
    case 'ventilation': return `${fmt(x.ventilation.totalAirflow_ls)} l/s · SFP ${x.ventilation.sfp_wPerM3s}`;
    case 'thermal': return `${fmt(x.thermal.heatingTotal_kw)} / ${fmt(x.thermal.coolingTotal_kw)} kW`;
    case 'plumbing': return `${fmt(x.plumbing.coldPeakFlow_ls, 2)} l/s · ${x.plumbing.boosterHead_bar > 0 ? (lang === 'tr' ? 'hidrofor ' : 'booster ') + x.plumbing.boosterHead_bar + ' bar' : (lang === 'tr' ? 'hidrofor yok' : 'no booster')}`;
    case 'electrical': return `${fmt(x.electrical.totalDemand_kw)} kW · ${x.electrical.transformer_kva} kVA`;
    case 'fire': return `${x.fire.hazardClass} · ${fmt(x.fire.headsTotal)} · ${x.fire.pumpPressure_bar} bar`;
    default: return '';
  }
}

export default function MepStudioModule() {
  const language = useI18nStore((s) => s.language);
  const lang: Lang = language === 'tr' ? 'tr' : 'en';
  const t = (k: keyof typeof T) => T[k][lang];
  const fmt = fmtIn(localeOf(lang));
  const { spec, result, errors, brief, readingBrief, setSpec, run, reset, applyBrief } = useMepStore();
  const [briefText, setBriefText] = useState('');
  const [tab, setTab] = useState<Discipline>('ventilation');
  const [visible, setVisible] = useState<Record<Discipline, boolean>>({
    ventilation: true, thermal: true, plumbing: true, electrical: true, fire: true, coordination: true,
  });

  useEffect(() => {
    if (!result && !errors.length) run();
  }, [result, errors.length, run]);

  // AeGiS: "/mep 8 katlı ofis …" lands here and is designed at once.
  useAegisCadHost('mep', (prompt) => {
    setBriefText(prompt);
    void applyBrief(prompt);
  });
  // AeGiS chat sees the live design (inputs, results, open issues, hash).
  useEffect(() => {
    const off = registerPageContext(() => {
      const r = useMepStore.getState().result;
      return r ? summarizeForAi(r) : null;
    });
    return () => {
      off();
    };
  }, []);

  const issueCount = useMemo(() => {
    const m: Record<string, number> = {};
    if (!result) return m;
    for (const x of result.resolutions) m[x.discipline] = (m[x.discipline] ?? 0) + 1;
    for (const x of result.openIssues) m[x.discipline] = (m[x.discipline] ?? 0) + 1;
    return m;
  }, [result]);

  const exportJson = () => {
    if (!result) return;
    const blob = new Blob([JSON.stringify({ spec: result.spec, knobs: result.knobs, design: { ...result.design, layout: undefined }, iterations: result.iterations, resolutions: result.resolutions, openIssues: result.openIssues, metadata: result.metadata }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `mep-studio-${result.metadata.calculationHash.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const btn = 'inline-flex items-center gap-1.5 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-3)] px-2.5 py-1.5 text-xs text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] disabled:opacity-50';
  const primary = 'inline-flex items-center gap-1.5 rounded-[var(--radius-m)] bg-[var(--cyan)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-ink)] hover:opacity-90 focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] disabled:opacity-50';

  return (
    <div className="w-full h-full overflow-y-auto bg-[var(--bg-0)] text-[var(--ink)]">
      <div className="mx-auto max-w-[1600px] p-3 md:p-4 space-y-3">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center rounded-[var(--radius-m)] border border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--cyan)]">
              <Building2 size={18} aria-hidden />
            </div>
            <div>
              <h1 className="text-lg font-semibold leading-tight">{t('title')}</h1>
              <p className="text-xs text-[var(--alu-dim)]">{t('subtitle')}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} onClick={reset}><RotateCcw size={13} aria-hidden />{t('reset')}</button>
            <button type="button" className={btn} onClick={exportJson} disabled={!result}><Download size={13} aria-hidden />{t('export')}</button>
            <button
              type="button"
              className={btn}
              disabled={!result}
              onClick={() => openAegis(lang === 'tr'
                ? 'MEP Studio sonucunu yorumla: açık sorunlar, maliyet/enerji iyileştirme önerileri ve kontrol edilmesi gereken kabuller neler?'
                : 'Review the MEP Studio result: open issues, cost/energy improvements and assumptions to check.', true)}
            >
              <Bot size={13} aria-hidden />{t('askAegis')}
            </button>
          </div>
        </div>

        {/* Brief */}
        <Panel title={t('briefLabel')}>
          <form
            className="flex flex-col gap-2 md:flex-row"
            onSubmit={(e) => { e.preventDefault(); void applyBrief(briefText); }}
          >
            <textarea
              value={briefText}
              onChange={(e) => setBriefText(e.target.value)}
              placeholder={t('briefPh')}
              rows={2}
              aria-label={t('briefLabel')}
              className="min-h-[44px] flex-1 resize-y rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-3)] px-2.5 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--muted)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
            />
            <button type="submit" className={`${primary} self-start md:self-stretch`} disabled={readingBrief || !briefText.trim()}>
              <Sparkles size={13} aria-hidden />{readingBrief ? t('reading') : t('read')}
            </button>
          </form>
          {brief && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="rounded-[var(--radius-s)] border border-[var(--line)] px-1.5 py-0.5 text-[var(--alu)]">
                {brief.usedAi ? t('viaAi') : t('offline')}
              </span>
              <span className="text-[var(--alu-dim)]">{t('recognized')}:</span>
              {brief.recognized.length ? brief.recognized.map((k) => (
                <span key={k} className="rounded-[var(--radius-s)] bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[var(--cyan)]">
                  {k}={String(spec[k])}
                </span>
              )) : <span className="text-[var(--muted)]">—</span>}
              {brief.rejected.length > 0 && (
                <span className="text-[var(--warn)]">{t('rejected')}: {brief.rejected.join(', ')}</span>
              )}
            </div>
          )}
        </Panel>

        <Panel title={lang === 'tr' ? '2D inşaat projesi bağlantısı' : '2D building project link'}>
          <MepProjectLink lang={lang} btn={btn} />
        </Panel>

        {errors.length > 0 && (
          <div role="alert" className="rounded-[var(--radius-m)] border border-[var(--bad)] bg-[var(--bad-soft)] px-3 py-2 text-xs text-[var(--ink)]">
            {errors.join(' · ')}
          </div>
        )}

        <div className="grid gap-3 lg:grid-cols-[280px_minmax(0,1fr)]">
          {/* Inputs */}
          <Panel title={t('inputs')} className="self-start">
            <div className="space-y-4">
              <label className="block text-[11px] text-[var(--alu-dim)]">
                {lang === 'tr' ? 'Kullanım' : 'Use'}
                <select
                  value={spec.use}
                  onChange={(e) => setSpec({ use: e.target.value as BuildingSpec['use'], hazardClass: null, occupancyDensity_m2PerPerson: null })}
                  className="mt-1 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] px-2 py-1 text-xs text-[var(--ink)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                >
                  <option value="office">{lang === 'tr' ? 'Ofis' : 'Office'}</option>
                  <option value="hotel">{lang === 'tr' ? 'Otel' : 'Hotel'}</option>
                  <option value="retail">{lang === 'tr' ? 'Mağaza' : 'Retail'}</option>
                  <option value="residential">{lang === 'tr' ? 'Konut' : 'Residential'}</option>
                </select>
              </label>
              {GROUPS.map((g) => (
                <fieldset key={g.id} className="space-y-1.5">
                  <legend className="mb-1 text-[11px] font-semibold text-[var(--alu)]">{t(g.id)}</legend>
                  {g.fields.map((f) => (
                    <label key={f.key} className="grid grid-cols-[1fr_88px] items-center gap-2 text-[11px] text-[var(--alu-dim)]">
                      <span>{f[lang]}{f.unit && <span className="text-[var(--muted)]"> [{f.unit}]</span>}</span>
                      <input
                        type="number"
                        step={f.step}
                        value={spec[f.key] as number}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v)) setSpec({ [f.key]: v } as Partial<BuildingSpec>);
                        }}
                        className="w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] px-2 py-1 text-right font-mono tabular-nums text-xs text-[var(--ink)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                      />
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
          </Panel>

          {result && (
            <div className="min-w-0 space-y-3">
              {/* KPIs */}
              <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
                <Kpi label={lang === 'tr' ? 'Taze hava' : 'Fresh air'} value={fmt(result.design.ventilation.totalAirflow_ls)} unit="l/s" sub={`${result.design.ventilation.occupantsTotal} ${lang === 'tr' ? 'kişi' : 'people'}`} />
                <Kpi label={lang === 'tr' ? 'Isı kaybı' : 'Heat loss'} value={fmt(result.design.thermal.heatingTotal_kw)} unit="kW" sub="EN 12831-1" />
                <Kpi label={lang === 'tr' ? 'Soğutma yükü' : 'Cooling load'} value={fmt(result.design.thermal.coolingTotal_kw)} unit="kW" sub={lang === 'tr' ? 'duyulur + gizli' : 'sensible + latent'} />
                <Kpi label={lang === 'tr' ? 'Trafo' : 'Transformer'} value={fmt(result.design.electrical.transformer_kva)} unit="kVA" sub={`${fmt(result.design.electrical.totalDemand_kw)} kW`} />
                <Kpi label="Sprinkler" value={fmt(result.design.fire.headsTotal)} unit={lang === 'tr' ? 'adet' : 'heads'} sub={`${result.design.fire.tankVolume_m3} m³ · ${result.design.fire.durationMin} min`} />
                <Kpi
                  label={lang === 'tr' ? 'Denetçi' : 'Checker'}
                  value={`${result.totalIssuesFound}`}
                  unit={lang === 'tr' ? 'sorun' : 'issues'}
                  sub={`${result.resolutions.length} ${lang === 'tr' ? 'düzeltme' : 'fixes'} · ${result.openIssues.length} ${lang === 'tr' ? 'açık' : 'open'}`}
                />
              </div>

              {/* Agent pipeline */}
              <Panel title={t('agents')}>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
                  {[...DESIGN_DISCIPLINES, 'coordination' as Discipline].map((d) => {
                    const meta = DISC[d];
                    const Icon = meta.icon;
                    const n = issueCount[d] ?? 0;
                    const open = result.openIssues.filter((i) => i.discipline === d).length;
                    return (
                      <div key={d} className="rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-3)] p-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          <Icon size={13} style={{ color: `var(${DISCIPLINE_TOKEN[d]})` }} aria-hidden />
                          {d === 'coordination' ? t('checker') : meta[lang]}
                        </div>
                        <div className="mt-0.5 text-[10px] font-mono text-[var(--muted)]">{meta.std}</div>
                        <div className="mt-1 font-mono tabular-nums text-[11px] text-[var(--alu)]">
                          {d === 'coordination'
                            ? `${result.design.shaftRequired_m2}/${spec.shaftArea_m2} m² · ${result.design.ceilingRequired_m.toFixed(2)}/${result.design.geometry.ceilingVoid_m.toFixed(2)} m`
                            : keyResult(result, d, lang)}
                        </div>
                        <div className={`mt-1 text-[10px] ${open ? 'text-[var(--bad)]' : n ? 'text-[var(--warn)]' : 'text-[var(--ok)]'}`}>
                          {open ? `${open} ${lang === 'tr' ? 'açık' : 'open'}` : n ? `${n} ${lang === 'tr' ? 'düzeltildi' : 'resolved'}` : 'OK'}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Panel>

              <div className="grid gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <Panel
                  title={t('view3d')}
                  right={
                    <div className="flex flex-wrap gap-1">
                      {DESIGN_DISCIPLINES.filter((d) => d !== 'electrical').map((d) => (
                        <button
                          key={d}
                          type="button"
                          aria-pressed={visible[d]}
                          onClick={() => setVisible((v) => ({ ...v, [d]: !v[d] }))}
                          className={`inline-flex items-center gap-1 rounded-[var(--radius-s)] border px-1.5 py-0.5 text-[10px] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] ${visible[d] ? 'border-[var(--line-strong)] text-[var(--ink)]' : 'border-[var(--line)] text-[var(--muted)]'}`}
                        >
                          <span className="h-2 w-2 rounded-full" style={{ background: `var(${DISCIPLINE_TOKEN[d]})` }} aria-hidden />
                          {DISC[d][lang]}
                        </button>
                      ))}
                    </div>
                  }
                >
                  <div className="h-[420px] overflow-hidden rounded-[var(--radius-m)] border border-[var(--line)]">
                    <MepRiser3D
                      layout={result.design.layout}
                      length_m={result.design.geometry.length_m}
                      width_m={result.design.geometry.width_m}
                      floorHeight_m={spec.floorHeight_m}
                      visible={visible}
                    />
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] md:grid-cols-4">
                    <div><span className="text-[var(--alu-dim)]">{lang === 'tr' ? 'Kanal' : 'Ductwork'}</span> <span className="font-mono tabular-nums">{fmt(result.design.quantities.ductLength_m / 1000, 2)} km</span></div>
                    <div><span className="text-[var(--alu-dim)]">{lang === 'tr' ? 'Boru' : 'Pipework'}</span> <span className="font-mono tabular-nums">{fmt(result.design.quantities.pipeLength_m / 1000, 2)} km</span></div>
                    <div><span className="text-[var(--alu-dim)]">{lang === 'tr' ? 'Kablo' : 'Cable'}</span> <span className="font-mono tabular-nums">{fmt(result.design.quantities.cableLength_m)} m</span> <span className="text-[var(--muted)]">({t('cableNote')})</span></div>
                    <div><span className="text-[var(--alu-dim)]">{lang === 'tr' ? 'Difüzör' : 'Diffusers'}</span> <span className="font-mono tabular-nums">{fmt(result.design.quantities.diffusers)}</span></div>
                  </div>
                </Panel>

                <div className="space-y-3">
                  <Panel title={t('loop')}>
                    <ol className="space-y-2">
                      {result.iterations.map((it) => (
                        <li key={it.iteration} className="text-[11px]">
                          <div className="flex items-center gap-2 font-mono tabular-nums">
                            <span className="text-[var(--alu)]">{t('iteration')} {it.iteration}</span>
                            <span className="text-[var(--muted)]">{it.issuesFound} {t('found')}</span>
                            {it.issuesFound === 0 && <span className="inline-flex items-center gap-1 text-[var(--ok)]"><CheckCircle2 size={11} aria-hidden />{t('clean')}</span>}
                          </div>
                          {it.fixed.length > 0 && (
                            <ul className="mt-1 space-y-0.5 border-l border-[var(--line)] pl-2 text-[var(--alu-dim)]">
                              {it.fixed.map((f) => <li key={f}>→ {f}</li>)}
                            </ul>
                          )}
                        </li>
                      ))}
                    </ol>
                  </Panel>
                  <Panel title={t('open')}>
                    {result.openIssues.length === 0 ? (
                      <p className="inline-flex items-center gap-1.5 text-xs text-[var(--ok)]"><CheckCircle2 size={13} aria-hidden />{t('noOpen')}</p>
                    ) : (
                      <ul className="space-y-2">
                        {result.openIssues.map((i) => (
                          <li key={i.id} className="rounded-[var(--radius-s)] border border-[var(--bad)] bg-[var(--bad-soft)] p-2 text-[11px]">
                            <div className="flex items-center gap-1.5 font-semibold"><AlertTriangle size={12} className="text-[var(--bad)]" aria-hidden />{i.rule}</div>
                            <div className="mt-0.5 text-[var(--alu)]">{i.message}</div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Panel>
                </div>
              </div>

              {/* Schedule */}
              <Panel
                title={t('schedule')}
                right={
                  <div role="tablist" className="flex flex-wrap gap-1">
                    {DESIGN_DISCIPLINES.map((d) => (
                      <button
                        key={d}
                        role="tab"
                        type="button"
                        aria-selected={tab === d}
                        onClick={() => setTab(d)}
                        className={`rounded-[var(--radius-s)] px-2 py-0.5 text-[11px] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] ${tab === d ? 'bg-[var(--accent-soft)] text-[var(--cyan)]' : 'text-[var(--alu-dim)] hover:text-[var(--ink)]'}`}
                      >
                        {DISC[d][lang]}
                      </button>
                    ))}
                  </div>
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[11px]">
                    <thead className="text-[var(--alu-dim)]">
                      <tr className="border-b border-[var(--line)]">
                        <th className="py-1 pr-3 font-medium">ID</th>
                        <th className="py-1 pr-3 font-medium">{lang === 'tr' ? 'Eleman' : 'Element'}</th>
                        <th className="py-1 pr-3 font-medium">{lang === 'tr' ? 'Boyut' : 'Size'}</th>
                        <th className="py-1 pr-3 text-right font-medium">{lang === 'tr' ? 'Debi/Akım' : 'Flow/Current'}</th>
                        <th className="py-1 pr-3 text-right font-medium">v [m/s]</th>
                        <th className="py-1 pr-3 text-right font-medium">R [Pa/m]</th>
                        <th className="py-1 pr-3 text-right font-medium">{lang === 'tr' ? 'Uzunluk' : 'Length'} [m]</th>
                        <th className="py-1 font-medium">{lang === 'tr' ? 'Not' : 'Note'}</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono tabular-nums">
                      {elementsOf(result, tab).map((e) => (
                        <tr key={e.id} className="border-b border-[var(--line-faint)]">
                          <td className="py-1 pr-3 text-[var(--muted)]">{e.id}</td>
                          <td className="py-1 pr-3 font-sans text-[var(--alu)]">{e.label}</td>
                          <td className="py-1 pr-3 text-[var(--ink)]">{e.size}</td>
                          <td className="py-1 pr-3 text-right">{e.flow ? `${fmt(e.flow, e.flowUnit === 'A' ? 0 : 2)} ${e.flowUnit}` : '—'}</td>
                          <td className="py-1 pr-3 text-right">{e.velocity_ms !== undefined ? fmt(e.velocity_ms, 2) : '—'}</td>
                          <td className="py-1 pr-3 text-right">{e.friction_paPerM !== undefined ? fmt(e.friction_paPerM, e.friction_paPerM < 10 ? 2 : 0) : '—'}</td>
                          <td className="py-1 pr-3 text-right">{fmt(e.length_m, 1)}</td>
                          <td className="py-1 text-[var(--muted)]">
                            {e.extra ? Object.entries(e.extra).filter(([k]) => k !== 'parallel').map(([k, v]) => `${k}=${v}`).join(' ') : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>

              {/* Methodology */}
              <Panel title={t('method')}>
                <div className="space-y-2 text-[11px] text-[var(--alu)]">
                  <p><span className="text-[var(--alu-dim)]">{lang === 'tr' ? 'Standartlar' : 'Standards'}:</span> <span className="font-mono">{result.metadata.standardReference}</span></p>
                  <p className="text-[var(--alu-dim)]">{result.metadata.methodologyCitation}</p>
                  <details>
                    <summary className="cursor-pointer text-[var(--alu-dim)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]">{t('conventions')}</summary>
                    <ul className="mt-1 grid gap-x-4 font-mono text-[10px] text-[var(--muted)] md:grid-cols-2 xl:grid-cols-3">
                      {Object.entries(CONVENTIONS).map(([k, v]) => <li key={k}>{k} = {String(v)}</li>)}
                    </ul>
                  </details>
                  <p className="font-mono text-[10px] text-[var(--muted)] break-all">
                    {result.metadata.calculationId} · v{result.metadata.engineVersion} · SHA-256 {result.metadata.calculationHash}
                  </p>
                </div>
              </Panel>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
