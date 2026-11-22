'use client';

/**
 * Calculator station: the module list of one registry group, and a generic 3D form for the
 * schema-driven (CalculatorSchemaV2) calculators: grouped inputs with units, ±1× / ±10× steppers and a
 * numeric keypad, a result card (big key numbers, engine-reported pass / warn colour, warnings, cited
 * standards, optional chart) and a small parametric model of the subject on the desk. No per-calculator
 * 3D UI. Entries without a renderable schema say so and point to the desktop — no fake panel.
 */

import { useEffect, useMemo, useState } from 'react';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import type { CalculatorSchemaV2, SchemaInputField } from '@/types/calculator-schema-v2';
import { t12, t12f } from '@/locales/t12';
import { useXrUiStore } from './xrUiStore';
import { goBackToRoom } from './xrActions';
import { XrPanel, type XrPanelButton, type XrPanelLine } from './XrCanvasUi';
import type { Station } from './xrStations';
import { clampToField, defaultValues, engineResult, evaluateForm, fieldKind, renderability, stepFor, visibleInputs, type Renderability } from './xrCalcForm';
import { flattenRows, groupTitle, keypadPress, paginateRows, parseKeypadValue, type KeypadKey } from './xrKeypad';
import { CalcVisual, XrCalcResultPanel } from './xrCalcVisuals';

const PER_PAGE = 8;
/** Grid-row budget of one inputs page: a field costs 2 rows (label + controls), a group header 1. */
const INPUT_ROWS_PER_PAGE = 10;
/** The station content group is leaned back by this much (XrStationDesks) — the desk visual undoes it to stand level. */
const STATION_TILT = 0.3;
/** The desk top sits this far below the station group's origin (XrStationDesks: DESK_H + 0.4). */
const DESK_BELOW = 0.4;
/** How far in front of the panels (toward the user) the desk model stands. */
const VISUAL_FRONT = 0.18;
const KEY_ROWS: KeypadKey[][] = [
  ['7', '8', '9', '⌫'],
  ['4', '5', '6', 'C'],
  ['1', '2', '3', '±'],
];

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
    { label: t12(language, 'Back to room'), span: pages > 1 ? 3 : 2, onSelect: goBackToRoom },
  ];
  return <XrPanel name="xr-calc-list" widthM={0.62} rowHeightM={0.034} cols={pages > 1 ? 3 : 2} title={t12(language, station.label)} lines={lines} buttons={pages > 1 ? buttons.map((b) => (b.span === 2 ? { ...b, span: 3 } : b)) : buttons} />;
}

function CalcForm({ stationId, calcKey, language }: { stationId: string; calcKey: string; language: string }) {
  const [schema, setSchema] = useState<CalculatorSchemaV2 | null>(null);
  const [verdict, setVerdict] = useState<Renderability | null>(null);
  const [values, setValues] = useState<Record<string, number | string | boolean>>({});
  const [page, setPage] = useState(0);
  const [pad, setPad] = useState<{ key: string; buffer: string } | null>(null);
  useEffect(() => {
    let alive = true;
    setPad(null);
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
  const raw = useMemo(() => (schema ? engineResult(schema, values) : null), [schema, values]);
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
        buttons={[
          { label: t12(language, 'Back'), span: 1, onSelect: back },
          { label: t12(language, 'Back to room'), span: 1, onSelect: goBackToRoom },
        ]}
      />
    );
  }

  const inputs = visibleInputs(schema, values);
  const pages = paginateRows(flattenRows(inputs), INPUT_ROWS_PER_PAGE);
  const pg = Math.min(page, pages.length - 1);
  const set = (k: string, v: number | string | boolean) => setValues((st) => ({ ...st, [k]: v }));
  const unitText = (f: SchemaInputField) => (f.unit && f.unit !== '-' ? ` [${f.unit}]` : '');
  const rows: XrPanelButton[] = [];
  for (const r of pages[pg]) {
    if (r.kind === 'header') {
      rows.push({ label: t12(language, groupTitle(r.group)), info: true, span: 8, tone: 'muted' });
      continue;
    }
    const f = r.field!;
    const kind = fieldKind(f);
    rows.push({ label: `${t12(language, f.label)}${unitText(f)}`, info: true, span: 8 });
    if (kind === 'option') {
      const opts = f.options!;
      const i = Math.max(0, opts.findIndex((o) => o.value === values[f.key]));
      rows.push({ label: '◀', span: 2, onSelect: () => set(f.key, opts[(i - 1 + opts.length) % opts.length].value) });
      rows.push({ label: String(opts[i]?.label ?? values[f.key]), info: true, tone: 'cyan', span: 4 });
      rows.push({ label: '▶', span: 2, onSelect: () => set(f.key, opts[(i + 1) % opts.length].value) });
    } else if (kind === 'boolean') {
      rows.push({ label: values[f.key] ? '✓' : '✗', span: 8, active: !!values[f.key], onSelect: () => set(f.key, !values[f.key]) });
    } else {
      const v = Number(values[f.key] ?? 0);
      const st = stepFor(f, v);
      rows.push({ label: '−10×', onSelect: () => set(f.key, clampToField(f, v - st * 10)) });
      rows.push({ label: '−', onSelect: () => set(f.key, clampToField(f, v - st)) });
      // pressing the value opens the numeric keypad
      rows.push({ label: Number(v.toPrecision(6)).toString(), span: 4, active: pad?.key === f.key, onSelect: () => setPad({ key: f.key, buffer: '' }) });
      rows.push({ label: '+', onSelect: () => set(f.key, clampToField(f, v + st)) });
      rows.push({ label: '+10×', onSelect: () => set(f.key, clampToField(f, v + st * 10)) });
    }
  }
  rows.push({ label: t12(language, 'Back'), span: 2, onSelect: back });
  rows.push({ label: t12(language, 'Reset'), span: 2, onSelect: () => setValues(defaultValues(schema)) });
  rows.push({ label: t12(language, 'Back to room'), span: 4, onSelect: goBackToRoom });
  if (pages.length > 1) {
    rows.push({ label: `◀ ${pg + 1}/${pages.length}`, span: 2, disabled: pg === 0, onSelect: () => setPage(pg - 1) });
    rows.push({ label: '▶', span: 2, disabled: pg >= pages.length - 1, onSelect: () => setPage(pg + 1) });
  } else rows.push({ label: '', info: true, span: 4 });

  // numeric keypad, shown in place of the inputs panel
  const padField = pad ? inputs.find((f) => f.key === pad.key) : undefined;
  const padRange = { min: padField?.validation?.min, max: padField?.validation?.max };
  const confirmPad = () => {
    if (!pad || !padField) return;
    const n = parseKeypadValue(pad.buffer, padRange);
    if (n === null) return;
    set(pad.key, n);
    setPad(null);
  };
  const press = (k: KeypadKey) => pad && setPad({ key: pad.key, buffer: keypadPress(pad.buffer, k) });
  const keypad =
    pad && padField ? (
      <XrPanel
        name="xr-calc-keypad"
        widthM={0.34}
        rowHeightM={0.05}
        cols={4}
        title={`${t12(language, padField.label)}${unitText(padField)}`}
        lines={[
          { text: pad.buffer === '' ? t12(language, 'Type a value') : pad.buffer, tone: 'cyan', bold: true },
          {
            text: [padRange.min !== undefined ? `min ${padRange.min}` : '', padRange.max !== undefined ? `max ${padRange.max}` : ''].filter(Boolean).join(' · ') || t12(language, 'No limits'),
            tone: 'muted',
          },
        ]}
        buttons={[
          ...KEY_ROWS.flat().map((k) => ({ label: k, onSelect: () => press(k) })),
          { label: '0', span: 2, onSelect: () => press('0') },
          { label: '.', onSelect: () => press('.') },
          { label: '', info: true },
          { label: t12(language, 'Cancel'), span: 2, onSelect: () => setPad(null) },
          { label: 'OK', span: 2, active: true, disabled: parseKeypadValue(pad.buffer) === null, onSelect: confirmPad },
        ]}
        position={[-0.33, 0.08, 0.01]}
      />
    ) : null;

  // The desk model stands level on the desk top, in front of the panels: counter-rotate the tilted station group
  const wz = VISUAL_FRONT;
  const wy = -DESK_BELOW;
  const c = Math.cos(STATION_TILT);
  const sn = Math.sin(STATION_TILT);
  const deskPos: [number, number, number] = [0, wy * c - wz * sn, wy * sn + wz * c];
  return (
    <group>
      {keypad ?? <XrPanel name="xr-calc-form" widthM={0.56} rowHeightM={0.036} cols={8} title={schema.metadata.title} buttons={rows} position={[-0.33, 0.08, 0]} />}
      <XrCalcResultPanel schema={schema} result={result} raw={raw} language={language} calcKey={calcKey} values={values} widthM={0.5} position={[0.33, 0.1, 0.01]} />
      <group position={deskPos} rotation={[STATION_TILT, 0, 0]}>
        <CalcVisual calcKey={calcKey} schema={schema} values={values} outputs={result.outputs} />
      </group>
    </group>
  );
}

export function XrCalcStation({ station, language }: { station: Station; language: string }) {
  const sel = useXrUiStore((s) => s.calcSelection[station.id] ?? null);
  return sel ? <CalcForm stationId={station.id} calcKey={sel} language={language} /> : <CalcList station={station} language={language} />;
}
