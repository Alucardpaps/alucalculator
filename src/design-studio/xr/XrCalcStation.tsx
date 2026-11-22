'use client';

/**
 * Calculator station: the module list of one registry group, and a generic VR form for the schema-driven
 * (CalculatorSchemaV2) calculators. One form for every calculator, built from the schema:
 *  - each input is a block: label + unit and a readout (tap → keypad), then a detent slider between the
 *    range ends with fine −/+ keys (ranged inputs), ±1× / ±10× steppers (open ranges), one row of keys
 *    (≤ 4 options) or ◀ value ▶, an LED toggle (booleans); the schema's warning rules and the engine's
 *    field warnings show under the input as you change it;
 *  - actions: undo / redo of input changes, presets (the schema example + your saved results), save the
 *    result to the project, send the part to the 3D studio (where the studio has a generator);
 *  - the result card (xrCalcVisuals) with big key numbers, pass / fail checks with utilisation bars, the
 *    governing check and the cited standards; a parametric desk model built from the engine's numbers.
 * Entries without a renderable schema say so and point to the desktop — no fake panel.
 */

import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import type { CalculatorSchemaV2, SchemaInputField } from '@/types/calculator-schema-v2';
import { t12, t12f } from '@/locales/t12';
import { useProjectStore } from '@/store/projectStore';
import { useXrUiStore } from './xrUiStore';
import { goBackToRoom } from './xrActions';
import { XrPanel, type XrPanelButton, type XrPanelLine } from './XrCanvasUi';
import type { Station } from './xrStations';
import { clampToField, defaultValues, engineResult, evaluateForm, fieldKind, renderability, schemaFromModule, stepFor, visibleInputs, type Renderability } from './xrCalcForm';
import { flattenRows, groupTitle, keypadPress, parseKeypadValue, type InputRow, type KeypadKey } from './xrKeypad';
import { CalcVisual, XrCalcResultPanel } from './xrCalcVisuals';
import { controlKind, detentValues, emptyHistory, fieldMessages, nearestDetent, numText, optionLegend, presetsFor, rangeOf, rangeText, recordChange, redoValues, savedName, segmentable, undoValues, type History, type Values } from './xrCalcInputs';
import { calcChecks } from './xrCalcChecks';
import { studioPlan } from './xrCalcSend';
import { saveResultToProject, sendPlanToStudio } from './xrCalcActions';
import { detectFamily, outputNumbers } from './xrCalcVisualGeo';

const PER_PAGE = 8;
/** Grid-row budget of one inputs page (rows of the 12-column grid). */
const INPUT_ROWS_PER_PAGE = 12;
const COLS = 12;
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
  const [vrOnly, setVrOnly] = useState(true);
  const [desktopPick, setDesktopPick] = useState<string | null>(null);
  const vrCount = station.entries.filter((e) => e.vr).length;
  const entries = vrOnly && vrCount > 0 ? station.entries.filter((e) => e.vr) : station.entries;
  const pages = Math.max(1, Math.ceil(entries.length / PER_PAGE));
  const pg = Math.min(page, pages - 1);
  const slice = entries.slice(pg * PER_PAGE, pg * PER_PAGE + PER_PAGE);
  const picked = station.entries.find((e) => e.key === desktopPick);
  // A desk whose tools all need the desktop: say so plainly instead of a page of keys that cannot open anything
  if (vrCount === 0) {
    const names = station.entries.map((e) => e.title);
    const shown = names.slice(0, 8);
    return (
      <XrPanel
        name="xr-calc-list"
        widthM={0.62}
        rowHeightM={0.042}
        cols={1}
        title={t12(language, station.label)}
        lines={[
          { text: t12(language, 'No tool on this desk runs in VR yet.'), tone: 'warn', bold: true },
          { text: t12(language, 'Open these on the desktop site:'), tone: 'muted' },
          ...shown.map((n) => ({ text: `🖥 ${n}`, tone: 'ink' as const })),
          ...(names.length > shown.length ? [{ text: t12f(language, '+{n} more', undefined, { n: names.length - shown.length }), tone: 'muted' as const }] : []),
        ]}
        buttons={[{ label: t12(language, 'Back to room'), icon: 'hub', onSelect: goBackToRoom }]}
      />
    );
  }
  const lines: XrPanelLine[] = [
    { text: t12f(language, '{vr} of {n} tools run in VR here; the rest open on the desktop', undefined, { vr: vrCount, n: station.entries.length }), tone: 'muted' },
    ...(picked ? [{ text: t12f(language, 'Open on the desktop: {title}', undefined, { title: picked.title }), tone: 'warn' as const }] : []),
  ];
  const buttons: XrPanelButton[] = [
    { label: t12(language, 'VR tools only'), kind: 'toggle', active: vrOnly, span: 3, onSelect: () => (setVrOnly(!vrOnly), setPage(0)) },
    ...slice.map((e) => ({
      label: `${e.vr ? 'VR · ' : '🖥 '}${e.title}`,
      span: 3,
      onSelect: () => {
        if (e.vr) {
          setDesktopPick(null);
          useXrUiStore.getState().setCalcSelection(station.id, e.key);
        } else setDesktopPick(e.key);
      },
    })),
    ...(pages > 1
      ? [
          { label: '◀', disabled: pg === 0, onSelect: () => setPage(pg - 1) },
          { label: `${pg + 1}/${pages}`, info: true, tone: 'muted' as const },
          { label: '▶', disabled: pg >= pages - 1, onSelect: () => setPage(pg + 1) },
        ]
      : []),
    { label: t12(language, 'Back to room'), span: 3, onSelect: goBackToRoom },
  ];
  return <XrPanel name="xr-calc-list" widthM={0.62} rowHeightM={0.042} cols={3} title={t12(language, station.label)} lines={lines} buttons={buttons} />;
}

type Block = { rows: number; cells: XrPanelButton[] };

function CalcForm({ stationId, calcKey, language }: { stationId: string; calcKey: string; language: string }) {
  const [schema, setSchema] = useState<CalculatorSchemaV2 | null>(null);
  const [verdict, setVerdict] = useState<Renderability | null>(null);
  const [values, setValues] = useState<Values>({});
  const [history, setHistory] = useState<History>(emptyHistory);
  const [presetIdx, setPresetIdx] = useState(0);
  const [page, setPage] = useState(0);
  const [pad, setPad] = useState<{ key: string; buffer: string } | null>(null);
  const [status, setStatus] = useState<XrPanelLine | null>(null);
  const savedItems = useProjectStore((s) => s.items);
  useEffect(() => {
    let alive = true;
    setPad(null);
    setHistory(emptyHistory());
    setStatus(null);
    const entry = CALCULATOR_REGISTRY_V2[calcKey];
    if (!entry) {
      setVerdict({ ok: false, reason: 'not-v2' });
      return;
    }
    entry
      .loader()
      .then((m) => {
        if (!alive) return;
        const s = schemaFromModule(m) as CalculatorSchemaV2;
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
  const checks = useMemo(() => (schema ? calcChecks(schema, raw) : null), [schema, raw]);
  const presets = useMemo(() => (schema ? presetsFor(schema, defaultValues(schema), savedItems) : []), [schema, savedItems]);
  const back = () => useXrUiStore.getState().setCalcSelection(stationId, null);
  // the wall screen shows the latest result
  useEffect(() => {
    if (!schema || !result) return;
    useXrUiStore.getState().setLastCalc({
      title: schema.metadata.title,
      standards: schema.metadata.verifiedStandards?.slice(0, 3),
      lines: result.outputs
        .filter((o) => o.text !== '—')
        .slice(0, 5)
        .map((o) => ({ text: `${o.label}: ${o.text}${o.unit && o.unit !== '-' ? ` ${o.unit}` : ''}`, warn: !!o.warn })),
    });
  }, [schema, result]);

  if (!verdict) return <XrPanel widthM={0.62} lines={[{ text: t12(language, 'Loading…'), tone: 'muted' }]} />;
  if (!verdict.ok || !schema || !result) {
    return (
      <XrPanel
        widthM={0.62}
        rowHeightM={0.04}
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

  // every input change is one undo step
  const change = (next: Values) => {
    setHistory((h) => recordChange(h, values, next));
    setValues(next);
    setStatus(null);
  };
  const set = (k: string, v: number | string | boolean) => change({ ...values, [k]: v });
  const T = (s: string) => t12(language, s);
  const family = detectFamily(calcKey, schema.id, schema.metadata.category, schema.metadata.title);
  const plan = studioPlan(family, values, outputNumbers(result.outputs));
  const meta = { title: schema.metadata.title, standards: schema.metadata.verifiedStandards ?? [], outputs: result.outputs.filter((o) => o.text !== '—') };

  // ---- one block of grid rows per input
  const inputs = visibleInputs(schema, values);
  const engineWarnings = raw?.warnings ?? [];
  const blockOf = (f: SchemaInputField): Block => {
    const kind = fieldKind(f);
    const unit = f.unit && f.unit !== '-' ? String(f.unit) : '';
    const cells: XrPanelButton[] = [];
    let rows = 2;
    if (kind === 'option') {
      const opts = f.options!;
      const i = Math.max(0, opts.findIndex((o) => o.value === values[f.key]));
      cells.push({ label: T(f.label), info: true, span: COLS });
      if (controlKind(f) === 'segmented') {
        const span = COLS / opts.length;
        opts.forEach((o, j) => cells.push({ label: optionLegend(T(String(o.label))), kind: 'toggle', span, active: j === i, onSelect: () => set(f.key, o.value) }));
      } else {
        cells.push({ label: '◀', span: 2, onSelect: () => set(f.key, opts[(i - 1 + opts.length) % opts.length].value) });
        cells.push({ label: optionLegend(T(String(opts[i]?.label ?? values[f.key]))), info: true, tone: 'cyan', kind: 'readout', span: 8 });
        cells.push({ label: '▶', span: 2, onSelect: () => set(f.key, opts[(i + 1) % opts.length].value) });
      }
    } else if (kind === 'boolean') {
      rows = 1;
      cells.push({ label: T(f.label), info: true, span: 8 });
      cells.push({ label: values[f.key] ? T('On') : T('Off'), kind: 'toggle', span: 4, active: !!values[f.key], onSelect: () => set(f.key, !values[f.key]) });
    } else {
      const v = Number(values[f.key] ?? 0);
      const st = stepFor(f, v);
      const range = rangeOf(f);
      const rt = rangeText(f);
      cells.push({ label: T(f.label), info: true, span: 8, unit: range ? unit : [unit, rt].filter(Boolean).join(' · ') || undefined });
      // the readout opens the keypad
      cells.push({ label: numText(v), kind: 'readout', unit: unit || undefined, span: 4, active: pad?.key === f.key, onSelect: () => setPad({ key: f.key, buffer: '' }) });
      const det = detentValues(f);
      if (controlKind(f) === 'slider' && range && det) {
        cells.push({ label: '−', onSelect: () => set(f.key, clampToField(f, v - st)) });
        cells.push({ label: numText(range.min), info: true, tone: 'muted', kind: 'text' });
        cells.push({
          label: numText(v),
          kind: 'slider',
          span: 8,
          detents: { count: det.length, index: nearestDetent(det, v) },
          onSelectIndex: (i) => set(f.key, det[i]),
          onSelect: () => set(f.key, det[Math.min(det.length - 1, nearestDetent(det, v) + 1)]),
        });
        cells.push({ label: numText(range.max), info: true, tone: 'muted', kind: 'text' });
        cells.push({ label: '+', onSelect: () => set(f.key, clampToField(f, v + st)) });
      } else {
        cells.push({ label: '−10×', span: 3, onSelect: () => set(f.key, clampToField(f, v - st * 10)) });
        cells.push({ label: '−', span: 3, onSelect: () => set(f.key, clampToField(f, v - st)) });
        cells.push({ label: '+', span: 3, onSelect: () => set(f.key, clampToField(f, v + st)) });
        cells.push({ label: '+10×', span: 3, onSelect: () => set(f.key, clampToField(f, v + st * 10)) });
      }
    }
    for (const m of fieldMessages(f, values, engineWarnings).slice(0, 2)) {
      cells.push({ label: `⚠ ${m.text}${m.standard ? ` (${m.standard})` : ''}`, info: true, kind: 'label', tone: m.severity === 'critical' ? 'bad' : 'warn', span: COLS });
      rows++;
    }
    return { rows, cells };
  };

  // ---- pages: whole blocks, a group heading never ends a page
  const flat: InputRow<SchemaInputField>[] = flattenRows(inputs);
  const pages: XrPanelButton[][] = [];
  let cur: XrPanelButton[] = [];
  let used = 0;
  for (let i = 0; i < flat.length; i++) {
    const r = flat[i];
    const block: Block = r.kind === 'header' ? { rows: 1, cells: [{ label: T(groupTitle(r.group)), info: true, span: COLS, tone: 'muted' }] } : blockOf(r.field!);
    const lead = r.kind === 'header' && flat[i + 1] ? block.rows + 2 : block.rows;
    if (used + lead > INPUT_ROWS_PER_PAGE && cur.length) {
      pages.push(cur);
      cur = [];
      used = 0;
    }
    cur.push(...block.cells);
    used += block.rows;
  }
  if (cur.length || !pages.length) pages.push(cur);
  const pg = Math.min(page, pages.length - 1);

  // ---- actions
  const preset = presets[presetIdx % Math.max(1, presets.length)];
  const applyPreset = () => {
    const i = (presetIdx + 1) % presets.length;
    const p = presets[presetIdx % presets.length];
    if (!p) return;
    change({ ...p.values });
    setPresetIdx(i);
    setStatus({ text: t12f(language, 'Preset loaded: {name}', undefined, { name: p.label === 'Example' ? T('Example values') : p.label }), tone: 'ok' });
  };
  const doUndo = () => {
    const r = undoValues(history, values);
    if (r) (setHistory(r.h), setValues(r.values));
  };
  const doRedo = () => {
    const r = redoValues(history, values);
    if (r) (setHistory(r.h), setValues(r.values));
  };
  const doSave = () => {
    const first = meta.outputs[0];
    const name = savedName(schema.metadata.title, first && { label: first.label, text: first.text, unit: first.unit });
    saveResultToProject(schema, name, values, result, checks?.pass ?? true);
    setStatus({ text: t12f(language, 'Saved to the project: {name}', undefined, { name }), tone: 'ok' });
  };
  const doSend = () => {
    if (!plan) return;
    const ids = sendPlanToStudio(plan, meta);
    setStatus({ text: t12f(language, 'Sent {n} part(s) to the 3D studio', undefined, { n: ids.length }), tone: 'ok' });
  };

  const top: XrPanelButton[] = [
    { label: T('Undo'), icon: 'undo', span: 3, disabled: history.past.length === 0, onSelect: doUndo },
    { label: T('Redo'), icon: 'redo', span: 3, disabled: history.future.length === 0, onSelect: doRedo },
    { label: `${T('Preset')}: ${preset ? (preset.label === 'Example' ? T('Example values') : preset.label) : '—'}`, span: 6, onSelect: applyPreset, disabled: !presets.length },
  ];
  const bottom: XrPanelButton[] = [
    { label: T('Save result'), span: 6, onSelect: doSave },
    { label: plan ? T('Send to 3D studio') : T('No 3D part for this tool'), span: 6, disabled: !plan, onSelect: doSend },
    { label: T('Back'), span: 3, onSelect: back },
    ...(pages.length > 1
      ? [
          { label: '◀', span: 2, disabled: pg === 0, onSelect: () => setPage(pg - 1) },
          { label: `${pg + 1}/${pages.length}`, info: true, tone: 'muted' as const, span: 2 },
          { label: '▶', span: 2, disabled: pg >= pages.length - 1, onSelect: () => setPage(pg + 1) },
        ]
      : [{ label: '', info: true, span: 6 }]),
    { label: T('Back to room'), span: 3, onSelect: goBackToRoom },
  ];
  const formLines: XrPanelLine[] = status ? [status] : [{ text: T('Tap a value to type it, tap the scale to jump, − / + for fine steps.'), tone: 'muted' }];

  // ---- numeric keypad, shown in place of the inputs panel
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
  let keypad: ReactElement | null = null;
  if (pad && padField) {
    const typed = parseKeypadValue(pad.buffer);
    const clamped = parseKeypadValue(pad.buffer, padRange);
    const rt = rangeText(padField);
    const r = rangeOf(padField);
    const unit = padField.unit && padField.unit !== '-' ? ` ${padField.unit}` : '';
    keypad = (
      <XrPanel
        name="xr-calc-keypad"
        widthM={0.42}
        rowHeightM={0.058}
        cols={4}
        title={`${T(padField.label)}${unit ? ` [${unit.trim()}]` : ''}`}
        lines={[
          { text: pad.buffer === '' ? `${numText(Number(values[pad.key] ?? 0))}${unit}` : `${pad.buffer}${unit}`, tone: 'cyan', bold: true },
          typed !== null && clamped !== null && clamped !== typed
            ? { text: t12f(language, 'Outside the valid range: will be set to {v}', undefined, { v: `${numText(clamped)}${unit}` }), tone: 'warn' }
            : { text: rt ? `${T('Valid range')}: ${rt}${unit}` : T('No limits'), tone: 'muted' },
        ]}
        buttons={[
          ...KEY_ROWS.flat().map((k) => ({ label: k, onSelect: () => press(k) })),
          { label: '0', span: 2, onSelect: () => press('0') },
          { label: '.', onSelect: () => press('.') },
          { label: '', info: true },
          ...(r
            ? [
                { label: `${T('Min')} ${numText(r.min)}`, span: 2, onSelect: () => setPad({ key: pad.key, buffer: String(r.min) }) },
                { label: `${T('Max')} ${numText(r.max)}`, span: 2, onSelect: () => setPad({ key: pad.key, buffer: String(r.max) }) },
              ]
            : []),
          { label: T('Cancel'), span: 2, onSelect: () => setPad(null) },
          { label: 'OK', span: 2, active: true, disabled: typed === null, onSelect: confirmPad },
        ]}
        position={[-0.35, 0.08, 0.01]}
      />
    );
  }

  // The desk model stands level on the desk top, in front of the panels: counter-rotate the tilted station group
  const wz = VISUAL_FRONT;
  const wy = -DESK_BELOW;
  const c = Math.cos(STATION_TILT);
  const sn = Math.sin(STATION_TILT);
  const deskPos: [number, number, number] = [0, wy * c - wz * sn, wy * sn + wz * c];
  return (
    <group>
      {keypad ?? (
        <XrPanel name="xr-calc-form" widthM={0.62} rowHeightM={0.04} cols={COLS} title={schema.metadata.title} lines={formLines} buttons={[...top, ...pages[pg], ...bottom]} position={[-0.35, 0.08, 0]} />
      )}
      <XrCalcResultPanel schema={schema} result={result} raw={raw} checks={checks} language={language} calcKey={calcKey} values={values} widthM={0.54} position={[0.36, 0.1, 0.01]} />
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
