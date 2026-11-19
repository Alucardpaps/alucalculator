'use client';

/**
 * Calculator station: the module list of one registry group, and a generic 3D form for the
 * schema-driven (CalculatorSchemaV2) calculators: steppers / option cyclers for the inputs, the
 * schema engine's outputs with units, its warnings and its cited standards. No per-calculator 3D UI.
 * Entries without a renderable schema say so and point to the desktop — no fake panel.
 */

import { useEffect, useMemo, useState } from 'react';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import type { CalculatorSchemaV2 } from '@/types/calculator-schema-v2';
import { t12, t12f } from '@/locales/t12';
import { useXrUiStore } from './xrUiStore';
import { XrPanel, type XrPanelButton, type XrPanelLine } from './XrCanvasUi';
import type { Station } from './xrStations';
import { clampToField, defaultValues, evaluateForm, fieldKind, renderability, stepFor, visibleInputs, type Renderability } from './xrCalcForm';

const PER_PAGE = 8;
const INPUTS_PER_PAGE = 9;

function CalcList({ station, language }: { station: Station; language: string }) {
  const [page, setPage] = useState(0);
  const [desktopPick, setDesktopPick] = useState<string | null>(null);
  const pages = Math.max(1, Math.ceil(station.entries.length / PER_PAGE));
  const slice = station.entries.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE);
  const vrCount = station.entries.filter((e) => e.vr).length;
  const picked = station.entries.find((e) => e.key === desktopPick);
  const lines: XrPanelLine[] = [
    { text: t12f(language, '{vr} of {n} tools run in VR here; the rest open on the desktop', undefined, { vr: vrCount, n: station.entries.length }), tone: 'muted' },
    ...(picked ? [{ text: t12f(language, 'Open on the desktop: {title}', undefined, { title: picked.title }), tone: 'warn' as const }] : []),
  ];
  const buttons: XrPanelButton[] = [
    ...slice.map((e) => ({
      label: `${e.vr ? 'VR · ' : '🖥 '}${e.title}`,
      span: 2,
      onSelect: () => {
        if (e.vr) {
          setDesktopPick(null);
          useXrUiStore.getState().setCalcSelection(station.id, e.key);
        } else setDesktopPick(e.key);
      },
    })),
    ...(pages > 1
      ? [
          { label: '◀', disabled: page === 0, onSelect: () => setPage(page - 1) },
          { label: `${page + 1}/${pages}`, info: true, tone: 'muted' as const },
          { label: '▶', disabled: page >= pages - 1, onSelect: () => setPage(page + 1) },
        ]
      : []),
  ];
  return <XrPanel name="xr-calc-list" widthM={0.62} rowHeightM={0.034} cols={pages > 1 ? 3 : 2} title={t12(language, station.label)} lines={lines} buttons={pages > 1 ? buttons.map((b) => (b.span === 2 ? { ...b, span: 3 } : b)) : buttons} />;
}

function CalcForm({ stationId, calcKey, language }: { stationId: string; calcKey: string; language: string }) {
  const [schema, setSchema] = useState<CalculatorSchemaV2 | null>(null);
  const [verdict, setVerdict] = useState<Renderability | null>(null);
  const [values, setValues] = useState<Record<string, number | string | boolean>>({});
  const [page, setPage] = useState(0);
  useEffect(() => {
    let alive = true;
    const entry = CALCULATOR_REGISTRY_V2[calcKey];
    if (!entry) {
      setVerdict({ ok: false, reason: 'not-v2' });
      return;
    }
    entry
      .loader()
      .then((m) => {
        if (!alive) return;
        const s = ((m as { default?: unknown }).default ?? m) as CalculatorSchemaV2;
        const v = renderability(s);
        setVerdict(v);
        if (v.ok) {
          setSchema(s);
          setValues(defaultValues(s));
        }
      })
      .catch((err) => alive && setVerdict({ ok: false, reason: 'engine-error', detail: String(err) }));
    return () => {
      alive = false;
    };
  }, [calcKey]);

  const result = useMemo(() => (schema ? evaluateForm(schema, values) : null), [schema, values]);
  const back = () => useXrUiStore.getState().setCalcSelection(stationId, null);
  // the wall screen shows the latest result
  useEffect(() => {
    if (!schema || !result) return;
    useXrUiStore.getState().setLastCalc({
      title: schema.metadata.title,
      standards: (schema.metadata as { verifiedStandards?: string[] }).verifiedStandards?.slice(0, 3),
      lines: result.outputs.slice(0, 5).map((o) => ({ text: `${o.label}: ${o.text}${o.unit && o.unit !== '-' ? ` ${o.unit}` : ''}`, warn: !!o.warn })),
    });
  }, [schema, result]);

  if (!verdict) return <XrPanel widthM={0.62} lines={[{ text: t12(language, 'Loading…'), tone: 'muted' }]} />;
  if (!verdict.ok || !schema || !result) {
    return (
      <XrPanel
        widthM={0.62}
        rowHeightM={0.034}
        title={CALCULATOR_REGISTRY_V2[calcKey]?.metadata.title ?? calcKey}
        lines={[
          { text: t12(language, 'This calculator cannot be shown as a VR form. Open it on the desktop.'), tone: 'warn' },
          ...(verdict.detail ? [{ text: verdict.detail, tone: 'muted' as const }] : []),
        ]}
        buttons={[{ label: t12(language, 'Back'), span: 2, onSelect: back }]}
      />
    );
  }

  const inputs = visibleInputs(schema, values);
  const pages = Math.max(1, Math.ceil(inputs.length / INPUTS_PER_PAGE));
  const pg = Math.min(page, pages - 1);
  const set = (k: string, v: number | string | boolean) => setValues((s) => ({ ...s, [k]: v }));
  const rows: XrPanelButton[] = [];
  for (const f of inputs.slice(pg * INPUTS_PER_PAGE, pg * INPUTS_PER_PAGE + INPUTS_PER_PAGE)) {
    const kind = fieldKind(f);
    const label = `${t12(language, f.label)}${f.unit && f.unit !== '-' ? ` [${f.unit}]` : ''}`;
    rows.push({ label, info: true, span: 3 });
    if (kind === 'option') {
      const opts = f.options!;
      const i = Math.max(0, opts.findIndex((o) => o.value === values[f.key]));
      rows.push({ label: '◀', onSelect: () => set(f.key, opts[(i - 1 + opts.length) % opts.length].value) });
      rows.push({ label: String(opts[i]?.label ?? values[f.key]), info: true, tone: 'cyan' });
      rows.push({ label: '▶', onSelect: () => set(f.key, opts[(i + 1) % opts.length].value) });
    } else if (kind === 'boolean') {
      rows.push({ label: values[f.key] ? '✓' : '✗', span: 3, active: !!values[f.key], onSelect: () => set(f.key, !values[f.key]) });
    } else {
      const v = Number(values[f.key] ?? 0);
      const st = stepFor(f, v);
      rows.push({ label: '−', onSelect: () => set(f.key, clampToField(f, v - st)) });
      rows.push({ label: Number(v.toPrecision(6)).toString(), info: true, tone: 'cyan' });
      rows.push({ label: '+', onSelect: () => set(f.key, clampToField(f, v + st)) });
    }
  }
  rows.push({ label: t12(language, 'Back'), span: 2, onSelect: back });
  rows.push({ label: t12(language, 'Reset'), span: 2, onSelect: () => setValues(defaultValues(schema)) });
  if (pages > 1) {
    rows.push({ label: `◀ ${pg + 1}/${pages}`, disabled: pg === 0, onSelect: () => setPage(pg - 1) });
    rows.push({ label: '▶', disabled: pg >= pages - 1, onSelect: () => setPage(pg + 1) });
  } else rows.push({ label: '', info: true, span: 2 });

  const out: XrPanelLine[] = [
    ...result.outputs.map((o) => ({ text: `${t12(language, o.label)}: ${o.text}${o.unit && o.unit !== '-' ? ` ${o.unit}` : ''}`, tone: o.warn ? ('warn' as const) : ('ink' as const) })),
    ...result.warnings.slice(0, 4).map((w) => ({ text: `⚠ ${w}`, tone: 'warn' as const })),
    {
      text: `${t12(language, 'Standards')}: ${schema.metadata.verifiedStandards.join(', ') || '—'} · ${t12(language, 'engine')}: ${schema.id} v${schema.metadata.version}`,
      tone: 'muted',
    },
  ];
  return (
    <group>
      <XrPanel name="xr-calc-form" widthM={0.62} rowHeightM={0.032} cols={6} title={schema.metadata.title} buttons={rows} position={[-0.33, 0, 0]} />
      <XrPanel name="xr-calc-result" widthM={0.5} rowHeightM={0.03} title={t12(language, 'Results')} lines={out} position={[0.27, 0.05, 0.01]} />
    </group>
  );
}

export function XrCalcStation({ station, language }: { station: Station; language: string }) {
  const sel = useXrUiStore((s) => s.calcSelection[station.id] ?? null);
  return sel ? <CalcForm stationId={station.id} calcKey={sel} language={language} /> : <CalcList station={station} language={language} />;
}
