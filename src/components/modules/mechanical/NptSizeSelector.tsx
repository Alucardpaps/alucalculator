'use client';
/**
 * "Best NPT for my pipe / shaft / port" panel. All numbers come from lib/fastener/nptSelector
 * (ASME B1.20.1 geometry, Normative; wall rule Heuristic) — this component only formats them.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { t12 } from '@/locales/t12';
import { selectNpt, type Candidate, type SelectorInput } from '@/lib/fastener/nptSelector';
import { registerPageContext } from '@/lib/ai/copilotEngine';

type Mode = 'pipe' | 'shaft' | 'port';

const FIELD = 'w-24 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-2 py-1 text-[var(--ink)]';

function reasonText(c: Candidate, lang: string): string {
  const d = c.detail;
  const f = (v: number) => v.toFixed(2);
  switch (c.reason) {
    case 'pipeMatch': return t12(lang, `OD ${f(d.od)} mm matches (Δ ${f(d.deviation)} mm)`, `OD ${f(d.od)} mm uyuyor (Δ ${f(d.deviation)} mm)`);
    case 'pipeMismatch': return t12(lang, `pipe OD ${f(d.od)} mm differs by ${f(d.deviation)} mm`, `boru OD ${f(d.od)} mm, fark ${f(d.deviation)} mm`);
    case 'largestThatFits': return t12(lang, 'largest thread that fits', 'sığan en büyük diş');
    case 'fits': return t12(lang, 'fits, smaller than the best', 'sığıyor, en iyiden küçük');
    case 'stockTooSmall': return t12(lang, `cone Ø${f(d.majorAtL4)} at L₄ exceeds stock Ø${f(d.stock)}`, `L₄'te koni Ø${f(d.majorAtL4)}, ham Ø${f(d.stock)}'i aşıyor`);
    case 'boreTooLarge': return t12(lang, `bore Ø${f(d.bore)} ≥ minor Ø${f(d.minorSmall)} at the small end`, `delik Ø${f(d.bore)} ≥ küçük uçta minör Ø${f(d.minorSmall)}`);
    case 'wallTooThin': return t12(lang, `wall ${f(c.wall ?? 0)} mm < required ${f(c.wallRequired ?? 0)} mm`, `et ${f(c.wall ?? 0)} mm < gerekli ${f(c.wallRequired ?? 0)} mm`);
    default: return '';
  }
}

export function NptSizeSelector({ lang }: { lang: string }) {
  const [mode, setMode] = useState<Mode>('pipe');
  const [od, setOd] = useState(21.3);
  const [stock, setStock] = useState(25);
  const [bore, setBore] = useState(0);
  const [boss, setBoss] = useState(40);
  const [minWall, setMinWall] = useState(0);
  const [pressure, setPressure] = useState(0);
  const [yieldMpa, setYieldMpa] = useState(250);

  const input: SelectorInput = mode === 'pipe' ? { kind: 'pipe', od } : mode === 'shaft' ? { kind: 'shaft', stockDia: stock, bore: bore || undefined } : { kind: 'port', bossOd: boss, minWall: minWall || undefined };
  const rows = useMemo(
    () => selectNpt(input, { pressure: pressure || undefined, yieldStrength: pressure ? yieldMpa : undefined }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, od, stock, bore, boss, minWall, pressure, yieldMpa],
  );
  const ok = rows.filter((r) => r.ok);

  // feed the live inputs and the ranking to the AeGiS copilot
  useEffect(() => { const off = registerPageContext(() => {
    const top = ok.slice(0, 3).map((r) => `${r.spec.size} NPT`).join(', ') || 'none';
    return `NPT size selector (ASME B1.20.1): mode=${mode}, input=${JSON.stringify(input)}, pressure=${pressure} MPa, yield=${yieldMpa} MPa. Best candidates: ${top}.`;
  }); return () => { off(); }; }, [ok, mode, input, pressure, yieldMpa]);

  const num = (v: number, set: (n: number) => void, step = 0.1) => (
    <input type="number" step={step} value={v} onChange={(e) => set(Number(e.target.value))} className={FIELD} />
  );
  const lbl = 'flex flex-col gap-0.5 text-[var(--muted)]';
  return (
    <div className="border-t border-[var(--line)] px-3 py-2 font-mono text-[11px]" data-testid="npt-selector">
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <span className="font-bold text-[var(--cyan)]">{t12(lang, 'Best NPT size', 'En uygun NPT boyutu')}</span>
        {(['pipe', 'shaft', 'port'] as const).map((m) => (
          <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}
            className={`rounded-[var(--radius-s)] border px-2 py-0.5 cursor-pointer ${mode === m ? 'border-[var(--alu)] text-[var(--alu)]' : 'border-[var(--line)] text-[var(--alu-dim)]'}`}>
            {m === 'pipe' ? t12(lang, 'Pipe OD', 'Boru OD') : m === 'shaft' ? t12(lang, 'Solid shaft', 'Dolu mil') : t12(lang, 'Female boss', 'Dişi gövde')}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {mode === 'pipe' && <label className={lbl}>{t12(lang, 'Pipe OD (mm)', 'Boru OD (mm)')}{num(od, setOd)}</label>}
        {mode === 'shaft' && <>
          <label className={lbl}>{t12(lang, 'Stock Ø (mm)', 'Ham Ø (mm)')}{num(stock, setStock)}</label>
          <label className={lbl}>{t12(lang, 'Through bore Ø (0 = none)', 'Geçen delik Ø (0 = yok)')}{num(bore, setBore)}</label>
        </>}
        {mode === 'port' && <>
          <label className={lbl}>{t12(lang, 'Boss OD (mm)', 'Gövde OD (mm)')}{num(boss, setBoss)}</label>
          <label className={lbl}>{t12(lang, 'Min wall (mm, 0 = auto)', 'Min et (mm, 0 = otomatik)')}{num(minWall, setMinWall)}</label>
        </>}
        {mode !== 'pipe' && <>
          <label className={lbl}>{t12(lang, 'Pressure (MPa, optional)', 'Basınç (MPa, isteğe bağlı)')}{num(pressure, setPressure, 1)}</label>
          {pressure > 0 && <label className={lbl}>{t12(lang, 'Yield Re (MPa)', 'Akma Re (MPa)')}{num(yieldMpa, setYieldMpa, 10)}</label>}
        </>}
      </div>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left">
          <thead className="text-[var(--muted)]">
            <tr>
              <th className="pr-2">#</th><th className="pr-2">NPT</th><th className="pr-2">TPI</th>
              <th className="pr-2">{t12(lang, 'tap Ø', 'tap Ø')}</th><th className="pr-2">L₂</th><th className="pr-2">L₄</th>
              {mode === 'shaft' && <th className="pr-2">{t12(lang, 'blank Ø small → large', 'ham Ø küçük → büyük')}</th>}
              <th>{t12(lang, 'reason', 'neden')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.spec.key} className={r.ok ? 'text-[var(--ink)]' : 'text-[var(--muted)]'}>
                <td className="pr-2">{r.ok ? ok.indexOf(r) + 1 : '–'}</td>
                <td className="pr-2 font-bold">{r.spec.size}</td>
                <td className="pr-2">{r.spec.tpi}</td>
                <td className="pr-2">{r.spec.tapDrill.toFixed(2)}</td>
                <td className="pr-2">{r.spec.L2.toFixed(2)}</td>
                <td className="pr-2">{r.spec.L4.toFixed(2)}</td>
                {mode === 'shaft' && <td className="pr-2">{r.blank ? `${r.blank.small.toFixed(2)} → ${r.blank.large.toFixed(2)}` : ''}</td>}
                <td className={r.ok ? (i === 0 ? 'text-[var(--ok)]' : '') : 'text-[var(--bad)]'}>{reasonText(r, lang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-[10px] text-[var(--muted)]">
        {t12(lang, 'Geometry: ASME B1.20.1 (Normative). Wall rule: Barlow form of ASME B31.3 eq. 3a with Re/1.5 and a 1.5 mm floor — Heuristic when applied to a drilled boss; tap Ø: handbook drill series, informative.',
          'Geometri: ASME B1.20.1 (Normatif). Et kuralı: ASME B31.3 denk. 3a Barlow biçimi, Re/1,5 ve 1,5 mm taban — delikli gövdeye uygulanınca Sezgisel; tap Ø: el kitabı matkap serisi, bilgi amaçlı.')}
      </p>
    </div>
  );
}
