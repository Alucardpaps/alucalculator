'use client';

/**
 * Desk visuals for the VR calculator station:
 *  - CalcVisual: a small parametric 3D model (gear, shaft, bolt, spring, beam) that follows the inputs;
 *    unknown families show the desktop schema's own SVG diagram on a canvas texture when it has one.
 *  - XrCalcResultPanel: the result card — big key numbers, engine-reported pass / warn colour, rows,
 *    warnings, an optional line chart for array outputs, and the cited standards.
 * Geometry is built in xrCalcVisualGeo.ts (pure), memoised on the relevant dimensions and disposed on change.
 * All numbers shown come from the schema's own engine; nothing is computed here.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { createRoot } from 'react-dom/client';
import { createValidatedValue } from '@/types/engineering';
import type { CalculatorSchemaV2 } from '@/types/calculator-schema-v2';
import { t12, t12f } from '@/locales/t12';
import { XR_UI } from './XrCanvasUi';
import { drawFrame, drawHeading, drawLed, wrapToWidth } from './xrPanelStyle';
import { BAR_MAX, barFill, hasValue, utilText, type CheckSummary } from './xrCalcChecks';
import type { FormOutput, FormResult } from './xrCalcForm';
import { buildFamily, detectFamily, extractSeries, outputNumbers, resultVerdict, visualKey, type Built, type Verdict, beamExaggeration, beamParams } from './xrCalcVisualGeo';

type Values = Record<string, number | string | boolean>;

// ----------------------------------------------------------------------------- 3D model

/** The value after it has not changed for `ms` (first value immediately). */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Metal model of the calculator's subject on the desk; null for families without a model and diagram. */
export function CalcVisual({ calcKey, schema, values, outputs }: { calcKey: string; schema: CalculatorSchemaV2; values: Values; outputs?: FormOutput[] }) {
  const family = useMemo(() => detectFamily(calcKey, schema.id, schema.metadata.category, schema.metadata.title), [calcKey, schema]);
  const nums = useMemo(() => outputNumbers(outputs ?? []), [outputs]);
  // memo key: only the dimensions the model uses (and the engine deflection / required diameter)
  // debounced: a run of stepper presses rebuilds the model once
  const settled = useDebounced(values, 150);
  const key = visualKey(family, settled, nums);
  const built = useMemo<Built | null>(
    () => buildFamily(family, settled, nums),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [family, key],
  );
  useEffect(
    () => () => {
      built?.body.dispose();
      built?.accent?.dispose();
    },
    [built],
  );
  const noRaycast = useRef(() => null).current;
  if (family === 'none' || !built) return <SchemaDiagramPlane schema={schema} values={settled} />;
  // display only: the model never takes the controller ray from the panels behind it
  return (
    <group name="xr-calc-visual" userData={{ family }}>
      <mesh geometry={built.body} raycast={noRaycast}>
        <meshStandardMaterial color={family === 'rcSection' ? '#8d8f8a' : '#9aa2ab'} metalness={family === 'rcSection' ? 0.05 : 0.8} roughness={family === 'rcSection' ? 0.9 : 0.4} emissive="#161b21" />
      </mesh>
      {built.accent && (
        <mesh geometry={built.accent} raycast={noRaycast}>
          <meshBasicMaterial color={XR_UI.cyan} side={THREE.DoubleSide} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

/** Note line for the beam model: the deflection curve is drawn exaggerated by this factor (1 = true scale). */
export function visualNote(calcKey: string, schema: CalculatorSchemaV2, values: Values, outputs: FormOutput[]): { exaggeration: number } | null {
  if (detectFamily(calcKey, schema.id, schema.metadata.category, schema.metadata.title) !== 'beam') return null;
  const p = beamParams(values, outputNumbers(outputs));
  if (!(p.deflection > 0)) return null;
  const k = beamExaggeration(p.deflection, p.length);
  return k > 1 ? { exaggeration: k } : null;
}

// ----------------------------------------------------------------------------- desktop SVG diagram fallback

/** Lean of the diagram sheet back from vertical (rad). */
const DIAGRAM_LEAN = 1.15;

/** Renders the schema's own visualization.render() off-screen, takes its <svg> and draws it on a canvas texture. */
function SchemaDiagramPlane({ schema, values }: { schema: CalculatorSchemaV2; values: Values }) {
  const [tex, setTex] = useState<{ texture: THREE.CanvasTexture; aspect: number } | null>(null);
  const render = schema.visualization?.render;
  const key = JSON.stringify(values);
  useEffect(() => {
    if (!render) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const host = document.createElement('div');
    const root = createRoot(host);
    try {
      const validated: Record<string, ReturnType<typeof createValidatedValue>> = {};
      for (const f of schema.inputs) validated[f.key] = createValidatedValue(values[f.key] as number, f.unit, 'user');
      const result = schema.calculationEngine(validated);
      root.render(render(result, values) as React.ReactElement);
      // React renders asynchronously into the detached node: read it back shortly after
      timer = setTimeout(() => {
        const svg = host.querySelector('svg');
        if (!alive || !svg) return;
        const vb = svg.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
        const w = vb && vb.length === 4 ? vb[2] : Number(svg.getAttribute('width')) || 400;
        const h = vb && vb.length === 4 ? vb[3] : Number(svg.getAttribute('height')) || 300;
        if (!(w > 0 && h > 0)) return;
        svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        svg.setAttribute('width', String(w));
        svg.setAttribute('height', String(h));
        const xml = new XMLSerializer().serializeToString(svg).replace(/currentColor/g, XR_UI.ink);
        const img = new Image();
        img.onload = () => {
          if (!alive) return;
          const canvas = document.createElement('canvas');
          canvas.width = 640;
          canvas.height = Math.max(64, Math.round((640 * h) / w));
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.fillStyle = XR_UI.bg;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const texture = new THREE.CanvasTexture(canvas);
          texture.colorSpace = THREE.SRGBColorSpace;
          setTex((old) => {
            old?.texture.dispose();
            return { texture, aspect: canvas.height / canvas.width };
          });
        };
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
      }, 80);
    } catch {
      /* a diagram that cannot render off-screen is simply not shown */
    }
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      setTimeout(() => root.unmount(), 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [render, key]);
  useEffect(() => () => tex?.texture.dispose(), [tex]);
  const geometry = useMemo(() => new THREE.PlaneGeometry(0.3, 0.3 * (tex?.aspect ?? 0.7)), [tex?.aspect]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const noRaycast = useRef(() => null).current;
  if (!tex) return null;
  // laid back like a sheet on a lectern (24° above the desk), so it neither stands through the desk
  // console behind it nor hides it; lower edge just above the desk top
  const h = 0.3 * tex.aspect;
  return (
    <mesh name="xr-calc-diagram" geometry={geometry} position={[0, (h / 2) * Math.cos(DIAGRAM_LEAN) + 0.006, 0.02]} rotation={[-DIAGRAM_LEAN, 0, 0]} raycast={noRaycast}>
      <meshBasicMaterial map={tex.texture} toneMapped={false} />
    </mesh>
  );
}

// ----------------------------------------------------------------------------- result panel

const TONE: Record<Verdict, string> = { ok: XR_UI.ok, warn: XR_UI.warn, bad: XR_UI.bad };
const PX_PER_M = 2600;
const MAX_ROWS = 7;
const MAX_CHECKS = 4;

function fit(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, size: number, weight: string, align: CanvasTextAlign, family: string = XR_UI.font) {
  let s = size;
  ctx.textAlign = align;
  ctx.font = `${weight} ${s}px ${family}`;
  while (ctx.measureText(text).width > maxW && s > size * 0.5) {
    s -= 1;
    ctx.font = `${weight} ${s}px ${family}`;
  }
  let t = text;
  if (ctx.measureText(t).width > maxW) {
    while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
    t += '…';
  }
  ctx.fillText(t, x, y);
}

const unitOf = (o: { unit: string }) => (o.unit && o.unit !== '-' ? o.unit : '');

/** Standards cited by the schema: verified list, then documented codes with their section (deduplicated). */
export function citedStandards(schema: CalculatorSchemaV2, max = 4): string[] {
  const out: string[] = [];
  for (const s of schema.metadata.verifiedStandards ?? []) if (s && !out.includes(s)) out.push(s);
  for (const s of schema.documentation?.standards ?? []) {
    const t = s.section ? `${s.code} ${s.section}` : s.code;
    if (s.code && !out.some((x) => x.startsWith(s.code))) out.push(t);
  }
  return out.slice(0, max);
}

/** One canvas texture, one draw call. Not interactive (the ray passes through it). */
export function XrCalcResultPanel({ schema, result, raw, checks, language, widthM = 0.5, position, calcKey, values }: {
  schema: CalculatorSchemaV2;
  result: FormResult;
  raw: { outputs?: Record<string, { value?: unknown }>; warnings?: { severity?: string }[] } | null;
  checks?: CheckSummary | null;
  language: string;
  widthM?: number;
  position?: [number, number, number];
  calcKey: string;
  values: Values;
}) {
  const shown = result.outputs.filter((o) => hasValue(o.text));
  const hidden = result.outputs.length - shown.length;
  const base = resultVerdict(shown, raw?.warnings ?? result.warnings.map(() => ({ severity: 'warning' })));
  const summary = checks ?? { checks: [], governing: -1, pass: true };
  const verdict: Verdict = !summary.pass ? 'bad' : base;
  const series = useMemo(() => extractSeries(raw), [raw]);
  const note = visualNote(calcKey, schema, values, result.outputs);
  const checkKeys = new Set(summary.checks.map((c) => c.key));
  const nonCheck = shown.filter((o) => !checkKeys.has(o.key));
  const big = nonCheck.slice(0, 3);
  const rest = nonCheck.slice(3);
  const rows = rest.slice(0, MAX_ROWS);
  const more = rest.length - rows.length;
  // governing check first, then the others by utilisation
  const order = summary.checks
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (a.i === summary.governing ? -1 : b.i === summary.governing ? 1 : b.c.util - a.c.util))
    .slice(0, MAX_CHECKS);
  const warnings = result.warnings.slice(0, 3);
  const standards = citedStandards(schema);
  const gov = summary.governing >= 0 ? summary.checks[summary.governing] : null;
  const verdictText = gov
    ? summary.pass
      ? t12f(language, 'PASS · governing: {check} at {u}', undefined, { check: t12(language, gov.label), u: utilText(gov.util) })
      : t12f(language, 'FAIL · {check} at {u} of its limit', undefined, { check: t12(language, gov.label), u: utilText(gov.util) })
    : verdict === 'ok'
      ? t12(language, 'No engine warnings')
      : verdict === 'warn'
        ? t12(language, 'Engine warning')
        : t12(language, 'Critical engine warning');

  const W = Math.round(widthM * PX_PER_M);
  const pad = Math.round(W * 0.035);
  const inner = W - pad * 2;
  const H_TITLE = 60;
  const H_BADGE = 66;
  const H_STD = 50;
  const H_BIG = big.length ? 176 : 0;
  const H_CHECK = 74;
  const H_CHECKS = order.length ? 40 + order.length * H_CHECK : 0;
  const H_ROW = 44;
  const H_WARN = 70;
  const H_CHART = series ? 230 : 0;
  const H_FOOT = 38 + (note ? 38 : 0) + (hidden > 0 ? 38 : 0);
  const H = pad + H_TITLE + H_BADGE + H_STD + H_BIG + H_CHECKS + rows.length * H_ROW + (more > 0 ? H_ROW : 0) + warnings.length * H_WARN + H_CHART + H_FOOT + pad + 10;

  const draw = (ctx: CanvasRenderingContext2D) => {
    drawFrame(ctx, W, H, false, 0.012);
    ctx.textBaseline = 'middle';
    let y = pad;
    ctx.fillStyle = XR_UI.ink;
    fit(ctx, schema.metadata.title, pad, y + H_TITLE / 2, inner, 40, '700', 'left');
    y += H_TITLE;
    // verdict badge: lamp + text, tinted plate on fail
    ctx.fillStyle = verdict === 'bad' ? 'rgba(239,91,91,0.16)' : XR_UI.bg0;
    ctx.beginPath();
    ctx.roundRect(pad, y + 4, inner, H_BADGE - 10, 10);
    ctx.fill();
    ctx.strokeStyle = TONE[verdict];
    ctx.lineWidth = 3;
    ctx.stroke();
    drawLed(ctx, pad + 30, y + H_BADGE / 2, 13, true, TONE[verdict]);
    ctx.fillStyle = TONE[verdict];
    fit(ctx, verdictText, pad + 58, y + H_BADGE / 2, inner - 76, 32, '650', 'left');
    y += H_BADGE;
    // cited standards: always visible, right under the verdict
    ctx.fillStyle = XR_UI.alu;
    fit(ctx, `${t12(language, 'Standards')}: ${standards.join(' · ') || '—'}`, pad + 8, y + H_STD / 2, inner - 16, 28, '600', 'left');
    y += H_STD;
    // big key numbers
    const cw = inner / Math.max(1, big.length);
    big.forEach((o, i) => {
      const x = pad + i * cw;
      ctx.fillStyle = XR_UI.muted;
      fit(ctx, t12(language, o.label), x + 8, y + 26, cw - 20, 26, '500', 'left');
      ctx.fillStyle = o.warn ? XR_UI.warn : XR_UI.ink;
      fit(ctx, o.text, x + 8, y + 90, cw - 20, 70, '600', 'left', XR_UI.mono);
      ctx.fillStyle = XR_UI.cyan;
      fit(ctx, unitOf(o), x + 8, y + 146, cw - 20, 30, '600', 'left', XR_UI.mono);
    });
    y += H_BIG;
    // checks: value, limit, utilisation bar (limit mark at 100 %), governing one outlined
    if (order.length) {
      drawHeading(ctx, t12(language, 'Checks'), pad + 4, y + 22, inner, 24, language);
      y += 40;
      for (const { c, i } of order) {
        const isGov = i === summary.governing;
        const tone = c.pass ? (c.util > 0.9 ? XR_UI.warn : XR_UI.ok) : XR_UI.bad;
        if (isGov) {
          ctx.strokeStyle = tone;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.roundRect(pad, y + 2, inner, H_CHECK - 6, 8);
          ctx.stroke();
        }
        ctx.fillStyle = isGov ? XR_UI.ink : XR_UI.alu;
        fit(ctx, `${isGov ? '▶ ' : ''}${t12(language, c.label)}`, pad + 12, y + 22, inner * 0.5, 27, isGov ? '650' : '500', 'left');
        ctx.fillStyle = XR_UI.muted;
        fit(ctx, `${numTextShort(c.value)}${c.unit ? ` ${c.unit}` : ''}  ${t12(language, 'limit')} ${c.limitText}`, W - pad - 12, y + 22, inner * 0.46, 25, '500', 'right', XR_UI.mono);
        const bx = pad + 12;
        const bw = inner - 24 - 110;
        const by = y + 44;
        const bh = 16;
        ctx.fillStyle = XR_UI.bg0;
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = tone;
        ctx.fillRect(bx, by, bw * barFill(c.util), bh);
        // limit mark (100 %)
        ctx.fillStyle = XR_UI.ink;
        ctx.fillRect(bx + bw / BAR_MAX - 1, by - 6, 3, bh + 12);
        ctx.fillStyle = tone;
        fit(ctx, utilText(c.util), W - pad - 12, by + bh / 2, 100, 26, '650', 'right', XR_UI.mono);
        y += H_CHECK;
      }
    }
    // remaining outputs
    for (const o of rows) {
      ctx.fillStyle = XR_UI.muted;
      fit(ctx, t12(language, o.label), pad + 8, y + H_ROW / 2, inner * 0.55, 27, '500', 'left');
      ctx.fillStyle = o.warn ? XR_UI.warn : XR_UI.ink;
      fit(ctx, `${o.text}${unitOf(o) ? ` ${unitOf(o)}` : ''}`, W - pad - 8, y + H_ROW / 2, inner * 0.42, 29, '500', 'right', XR_UI.mono);
      y += H_ROW;
    }
    if (more > 0) {
      ctx.fillStyle = XR_UI.muted;
      fit(ctx, t12f(language, '+{n} more outputs', undefined, { n: more }), pad + 8, y + H_ROW / 2, inner, 26, '500', 'left');
      y += H_ROW;
    }
    // engine warnings, wrapped to two lines
    for (const w of warnings) {
      ctx.fillStyle = XR_UI.warn;
      const font = `500 26px ${XR_UI.font}`;
      const lines = wrapToWidth(ctx, `⚠ ${w}`, inner - 16, font, 2);
      ctx.font = font;
      ctx.textAlign = 'left';
      lines.forEach((ln, k) => ctx.fillText(ln, pad + 8, y + 18 + k * 32));
      y += H_WARN;
    }
    if (series) {
      const cx = pad + 8;
      const cy = y + 14;
      const cwid = inner - 16;
      const chh = H_CHART - 40;
      ctx.strokeStyle = XR_UI.line;
      ctx.lineWidth = 2;
      ctx.strokeRect(cx, cy, cwid, chh);
      const lo = Math.min(...series.points);
      const hi = Math.max(...series.points);
      const span = hi - lo || 1;
      ctx.strokeStyle = XR_UI.cyan;
      ctx.lineWidth = 4;
      ctx.beginPath();
      series.points.forEach((p, i) => {
        const px = cx + (i / (series.points.length - 1)) * cwid;
        const py = cy + chh - ((p - lo) / span) * (chh - 16) - 8;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.fillStyle = XR_UI.muted;
      fit(ctx, `${series.key}: ${lo.toPrecision(3)} … ${hi.toPrecision(3)}`, cx + 10, cy + chh + 22, cwid - 20, 24, '500', 'left');
      y += H_CHART;
    }
    ctx.fillStyle = XR_UI.muted;
    if (note) {
      fit(ctx, t12f(language, 'Deflection curve drawn exaggerated ×{k}', undefined, { k: note.exaggeration }), pad + 8, y + 19, inner - 16, 25, '500', 'left');
      y += 38;
    }
    if (hidden > 0) {
      fit(ctx, t12f(language, '{n} outputs not used in this mode', undefined, { n: hidden }), pad + 8, y + 19, inner - 16, 25, '500', 'left');
      y += 38;
    }
    fit(ctx, `${t12(language, 'engine')}: ${schema.id} v${schema.metadata.version}`, pad + 8, y + 19, inner - 16, 24, '500', 'left');
  };

  const canvas = useMemo(() => document.createElement('canvas'), []);
  const texture = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [canvas]);
  useEffect(() => () => texture.dispose(), [texture]);
  const drawKey = JSON.stringify([schema.id, result, summary, verdict, series?.points.length, series?.points[0], series?.points.at(-1), note, language, W, H]);
  useMemo(() => {
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    draw(ctx);
    texture.needsUpdate = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawKey]);
  const heightM = H / PX_PER_M;
  const geometry = useMemo(() => new THREE.PlaneGeometry(widthM, heightM), [widthM, heightM]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const noRaycast = useRef(() => null).current;
  return (
    <mesh name="xr-calc-result" geometry={geometry} position={position} raycast={noRaycast}>
      <meshBasicMaterial map={texture} toneMapped={false} transparent />
    </mesh>
  );
}

function numTextShort(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  return a !== 0 && (a >= 1e6 || a < 1e-3) ? v.toExponential(2) : Number(v.toPrecision(4)).toString();
}
