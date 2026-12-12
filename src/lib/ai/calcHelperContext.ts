/**
 * Builds the AeGiS calculator-helper note (docs/assets/aegis/PLAN.md §3.3.3) from what the
 * calculator engine itself returned: its formula trace, its warnings and a safety-factor
 * output when it has one. Nothing is invented: no threshold the engine did not apply, no
 * formula it did not trace. Pure (no React / DOM).
 */

import type { CalcContextData } from '@/store/aegisMascotStore';

export interface CalcHelperInput {
  calculatorId: string;
  calculatorName: string;
  standard?: string;
  outputs: { key: string; label: string; unit?: string; value: number | null | undefined }[];
  warnings: { message: string; messageTr?: string; severity: 'info' | 'warning' | 'critical' }[];
  formulaTrace?: Record<string, string>;
  /** formula strings declared on the schema outputs (legacy schemas) */
  outputFormulas?: Record<string, string>;
  language: string;
  /** false: the page shares no live result (legacy module); only its method is shown */
  live?: boolean;
}

const SAFETY = /(safety|^s_?f$|^s_?0$|^sf_|_sf$|^nu$|fos|factor[_\s]?of[_\s]?safety|emniyet|g[uü]venlik)/i;

/** The output that is a safety factor (by key or label), if any. */
export function findSafetyOutput(outputs: CalcHelperInput['outputs']) {
  return outputs.find((o) => typeof o.value === 'number' && Number.isFinite(o.value) && (SAFETY.test(o.key) || SAFETY.test(o.label)));
}

const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));

export function buildCalcHelperContext(input: CalcHelperInput): CalcContextData {
  const tr = input.language === 'tr';
  const sf = findSafetyOutput(input.outputs);
  const crit = input.warnings.filter((w) => w.severity === 'critical');
  const warn = input.warnings.filter((w) => w.severity === 'warning');
  // the formula of the safety factor when traced, else the first traced one, else a schema formula
  const trace = input.formulaTrace ?? {};
  const formulaHint =
    (sf && trace[sf.key]) ||
    Object.values(trace)[0] ||
    (sf && input.outputFormulas?.[sf.key]) ||
    Object.values(input.outputFormulas ?? {})[0] ||
    '';
  // status only from what the engine said: its warnings decide, a bare SF < 1 is a failure by definition
  const status: CalcContextData['status'] = crit.length || (sf && (sf.value as number) < 1)
    ? 'critical'
    : warn.length
      ? 'warning'
      : sf
        ? 'safe'
        : 'neutral';
  const sfText = sf ? `${sf.label} = ${fmt(sf.value as number)}` : '';
  const std = input.standard ? ` (${input.standard})` : '';
  const summary: Record<CalcContextData['status'], { tr: string; en: string }> = {
    safe: {
      tr: `Hesap tamam. ${sfText}${std}; motor uyarı vermedi.`,
      en: `Calculation complete. ${sfText}${std}; the engine raised no warning.`,
    },
    warning: {
      tr: `Hesap tamam ama ${warn.length} uyarı var${sfText ? `; ${sfText}` : ''}${std}. Aşağıdakilere bak.`,
      en: `Calculation complete with ${warn.length} warning(s)${sfText ? `; ${sfText}` : ''}${std}. See below.`,
    },
    critical: {
      tr: `Dikkat: tasarım sınırı aşılıyor${sfText ? ` (${sfText})` : ''}${std}. Girdileri gözden geçir.`,
      en: `Attention: a design limit is exceeded${sfText ? ` (${sfText})` : ''}${std}. Review the inputs.`,
    },
    neutral: input.live === false
      ? {
          tr: `Bu hesabın yöntemi${std}. Sonucu birlikte yorumlamak için değerlerini sohbete yaz.`,
          en: `This calculator's method${std}. To read your result together, give me its values in the chat.`,
        }
      : {
          tr: `Hesap tamam${std}. Bu hesap bir emniyet katsayısı vermiyor; sonuçları sınır değerlerinle karşılaştır.`,
          en: `Calculation complete${std}. This calculator gives no safety factor; compare the results with your limits.`,
        },
  };
  return {
    calculatorId: input.calculatorId,
    calculatorName: input.calculatorName,
    formulaHint,
    standard: input.standard,
    safetyFactor: sf ? (sf.value as number) : undefined,
    safetyLabel: sf?.label,
    status,
    summaryMessage: summary[status],
    warnings: [...crit, ...warn].map((w) => (tr && w.messageTr ? w.messageTr : w.message)).slice(0, 4),
  };
}
