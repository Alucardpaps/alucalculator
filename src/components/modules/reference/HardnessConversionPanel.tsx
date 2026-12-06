'use client';

/**
 * Hardness conversion panel (ISO 18265:2013 Table A.1).
 * Hosted by the Engineering Handbook ("hardness" tool) and by the legacy
 * `hardness-converter` window type. All conversion logic is in
 * @/lib/calculations/hardnessConversion (Engine-Sharing Rule). Tokens only, no hex.
 */

import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { convertHardness, hardnessScaleRange, HARDNESS_SCALES, type HardnessScale } from '@/lib/calculations/hardnessConversion';

const SCALE_UNIT: Record<HardnessScale, string> = { HV: 'HV', HB: 'HBW', HRC: 'HRC', HRB: 'HRB', Rm: 'MPa' };

interface HardnessConversionPanelProps {
    /** Optional close / back control rendered in the header (e.g. "back to chapter"). */
    readonly onClose?: () => void;
    readonly closeLabel?: string;
}

export function HardnessConversionPanel({ onClose, closeLabel }: HardnessConversionPanelProps) {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [from, setFrom] = useState<HardnessScale>('HRC');
    const [value, setValue] = useState<number>(40.8);

    const scaleLabel: Record<HardnessScale, string> = {
        HV: tr('Vickers (HV)', 'Vickers (HV)'),
        HB: tr('Brinell (HBW)', 'Brinell (HBW)'),
        HRC: tr('Rockwell C (HRC)', 'Rockwell C (HRC)'),
        HRB: tr('Rockwell B (HRB)', 'Rockwell B (HRB)'),
        Rm: tr('Tensile strength Rm', 'Çekme dayanımı Rm'),
    };

    const range = hardnessScaleRange(from);
    const solved = useMemo(() => {
        if (!Number.isFinite(value)) return null;
        return convertHardness({ value, from });
    }, [value, from]);

    const outputs: Record<HardnessScale, number | null> = solved
        ? { HV: solved.result.HV, HB: solved.result.HB, HRC: solved.result.HRC, HRB: solved.result.HRB, Rm: solved.result.Rm_mpa }
        : { HV: null, HB: null, HRC: null, HRB: null, Rm: null };
    const digits: Record<HardnessScale, number> = { HV: 0, HB: 0, HRC: 1, HRB: 1, Rm: 0 };

    return (
        <div className="mx-auto w-full max-w-4xl rounded-lg border border-[var(--line)] bg-[var(--bg-1)] p-5 text-[var(--ink)]">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-3">
                <div>
                    <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--std)]">ISO 18265:2013 · Table A.1</div>
                    <h2 className="text-lg font-bold tracking-tight">{tr('Hardness conversion', 'Sertlik dönüşümü')}</h2>
                </div>
                {onClose && (
                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded border border-[var(--line)] bg-[var(--bg-2)] px-2 py-1 font-mono text-xs text-[var(--alu-dim)] hover:text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none"
                    >
                        ✕ {closeLabel ?? tr('Close', 'Kapat')}
                    </button>
                )}
            </div>

            <div className="mb-4 grid grid-cols-1 gap-3 rounded-md border border-[var(--line)] bg-[var(--bg-2)] p-4 sm:grid-cols-2">
                <div>
                    <label htmlFor="hardness-scale" className="mb-1 block text-[11px] text-[var(--alu-dim)]">{tr('Known scale', 'Bilinen ölçek')}</label>
                    <select
                        id="hardness-scale"
                        value={from}
                        onChange={(e) => setFrom(e.target.value as HardnessScale)}
                        className="w-full rounded-md border border-[var(--line)] bg-[var(--bg-3)] px-2.5 py-1.5 text-sm text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none"
                    >
                        {HARDNESS_SCALES.map((s) => (
                            <option key={s} value={s}>{scaleLabel[s]}</option>
                        ))}
                    </select>
                </div>
                <div>
                    <label htmlFor="hardness-value" className="mb-1 flex items-baseline justify-between gap-2 text-[11px] text-[var(--alu-dim)]">
                        <span>{tr('Value', 'Değer')}</span>
                        <span className="font-mono text-[var(--muted)]">{range.min}–{range.max} {SCALE_UNIT[from]}</span>
                    </label>
                    <input
                        id="hardness-value"
                        type="number"
                        inputMode="decimal"
                        step="any"
                        value={Number.isFinite(value) ? value : ''}
                        onChange={(e) => setValue(e.target.value === '' ? Number.NaN : Number(e.target.value))}
                        className="w-full rounded-md border border-[var(--line)] bg-[var(--bg-3)] px-2.5 py-1.5 font-mono text-sm tabular-nums text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none"
                    />
                </div>
            </div>

            <dl aria-live="polite" className="grid grid-cols-2 gap-3 md:grid-cols-5">
                {HARDNESS_SCALES.map((s) => (
                    <div key={s} className={`rounded-md border bg-[var(--bg-3)] p-3 ${s === from ? 'border-[var(--cyan)]' : 'border-[var(--line)]'}`}>
                        <dt className="text-[10px] text-[var(--alu-dim)]">{scaleLabel[s]}</dt>
                        <dd className="mt-1 font-mono text-lg font-bold tabular-nums">
                            {outputs[s] === null ? '—' : (outputs[s] as number).toFixed(digits[s])}
                            <span className="ml-1 text-[11px] font-normal text-[var(--muted)]">{SCALE_UNIT[s]}</span>
                        </dd>
                    </div>
                ))}
            </dl>

            {solved && !solved.result.inRange && (
                <p role="alert" className="mt-3 flex items-start gap-2 text-[11px] text-[var(--warn)]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{tr('Value is outside the range tabulated in ISO 18265 Table A.1; no conversion is given.', 'Değer ISO 18265 Tablo A.1 aralığının dışında; dönüşüm verilmez.')}</span>
                </p>
            )}
            <div className="mt-4 border-t border-[var(--line)] pt-3 text-[11px] leading-relaxed text-[var(--alu-dim)]">
                <p className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--std)]" />
                    <span>
                        {tr(
                            'Valid for unalloyed and low-alloy steels and cast steel. Values between table rows are interpolated linearly; “—” means the scale is not tabulated at this hardness.',
                            'Alaşımsız ve düşük alaşımlı çelikler ile çelik döküm için geçerlidir. Tablo satırları arasındaki değerler doğrusal enterpolasyonla bulunur; “—” o sertlikte ölçeğin tabloda olmadığını gösterir.',
                        )}
                    </span>
                </p>
                <p className="mt-1">
                    {tr(
                        'Converted values are approximate and do not replace a direct hardness or tensile test.',
                        'Dönüştürülen değerler yaklaşıktır; doğrudan sertlik veya çekme testinin yerini tutmaz.',
                    )}
                </p>
            </div>
        </div>
    );
}

export default HardnessConversionPanel;
