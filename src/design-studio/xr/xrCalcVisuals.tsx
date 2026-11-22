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
import { drawFrame } from './xrPanelStyle';
import type { FormOutput, FormResult } from './xrCalcForm';
import { buildFamily, detectFamily, extractSeries, outputNumbers, resultVerdict, visualKey, type Built, type Verdict, beamExaggeration, beamParams } from './xrCalcVisualGeo';

type Values = Record<string, number | string | boolean>;

// ----------------------------------------------------------------------------- 3D model

/** Metal model of the calculator's subject on the desk; null for families without a model and diagram. */
export function CalcVisual({ calcKey, schema, values, outputs }: { calcKey: string; schema: CalculatorSchemaV2; values: Values; outputs?: FormOutput[] }) {
  const family = useMemo(() => detectFamily(calcKey, schema.id, schema.metadata.category, schema.metadata.title), [calcKey, schema]);
  const nums = useMemo(() => outputNumbers(outputs ?? []), [outputs]);
  // memo key: only the dimensions the model uses (and the engine deflection / required diameter)
  const key = visualKey(family, values, nums);
  const built = useMemo<Built | null>(
    () => buildFamily(family, values, nums),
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
  if (family === 'none' || !built) return <SchemaDiagramPlane schema={schema} values={values} />;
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
const MAX_ROWS = 8;

function fit(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, size: number, weight: string, align: CanvasTextAlign) {
  let s = size;
  ctx.textAlign = align;
  ctx.font = `${weight} ${s}px ${XR_UI.font}`;
  while (ctx.measureText(text).width > maxW && s > size * 0.5) {
    s -= 1;
    ctx.font = `${weight} ${s}px ${XR_UI.font}`;
  }
  let t = text;
  if (ctx.measureText(t).width > maxW) {
    while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
    t += '…';
  }
  ctx.fillText(t, x, y);
}

const unitOf = (o: { unit: string }) => (o.unit && o.unit !== '-' ? o.unit : '');

/** One canvas texture, one draw call. Not interactive (the ray passes through it). */
export function XrCalcResultPanel({ schema, result, raw, language, widthM = 0.5, position, calcKey, values }: {
  schema: CalculatorSchemaV2;
  result: FormResult;
  raw: { outputs?: Record<string, { value?: unknown }>; warnings?: { severity?: string }[] } | null;
  language: string;
  widthM?: number;
  position?: [number, number, number];
  calcKey: string;
  values: Values;
}) {
  const verdict = resultVerdict(result.outputs, raw?.warnings ?? result.warnings.map(() => ({ severity: 'warning' })));
  const series = useMemo(() => extractSeries(raw), [raw]);
  const note = visualNote(calcKey, schema, values, result.outputs);
  const big = result.outputs.slice(0, 3);
  const rest = result.outputs.slice(3);
  const rows = rest.slice(0, MAX_ROWS);
  const more = rest.length - rows.length;
  const warnings = result.warnings.slice(0, 4);
  const standards = schema.metadata.verifiedStandards.join(', ') || '—';
  const verdictText = verdict === 'ok' ? t12(language, 'No engine warnings') : verdict === 'warn' ? t12(language, 'Engine warning') : t12(language, 'Critical engine warning');

  const W = Math.round(widthM * PX_PER_M);
  const pad = Math.round(W * 0.035);
  const H_TITLE = 58;
  const H_BADGE = 54;
  const H_BIG = 190;
  const H_ROW = 44;
  const H_WARN = 38;
  const H_CHART = series ? 250 : 0;
  const H_FOOT = 40 * 2 + (note ? 38 : 0);
  const H = pad + H_TITLE + H_BADGE + H_BIG + rows.length * H_ROW + (more > 0 ? H_ROW : 0) + warnings.length * H_WARN + H_CHART + H_FOOT + pad + 16;

  const draw = (ctx: CanvasRenderingContext2D) => {
    drawFrame(ctx, W, H, false, 0.012);
    ctx.textBaseline = 'middle';
    let y = pad;
    ctx.fillStyle = XR_UI.cyan;
    fit(ctx, schema.metadata.title, pad, y + H_TITLE / 2, W - pad * 2, 38, '700', 'left');
    y += H_TITLE;
    // verdict badge
    ctx.fillStyle = XR_UI.bg2;
    ctx.beginPath();
    ctx.roundRect(pad, y + 4, W - pad * 2, H_BADGE - 10, 12);
    ctx.fill();
    ctx.fillStyle = TONE[verdict];
    ctx.beginPath();
    ctx.arc(pad + 26, y + H_BADGE / 2, 11, 0, Math.PI * 2);
    ctx.fill();
    fit(ctx, verdictText, pad + 52, y + H_BADGE / 2, W - pad * 2 - 70, 30, '600', 'left');
    y += H_BADGE;
    // big key numbers
    const cw = (W - pad * 2) / Math.max(1, big.length);
    big.forEach((o, i) => {
      const x = pad + i * cw;
      ctx.fillStyle = XR_UI.muted;
      fit(ctx, t12(language, o.label), x + 8, y + 26, cw - 20, 26, '500', 'left');
      ctx.fillStyle = o.warn ? XR_UI.warn : XR_UI.ink;
      fit(ctx, o.text, x + 8, y + 92, cw - 20, 74, '700', 'left');
      ctx.fillStyle = XR_UI.cyan;
      fit(ctx, unitOf(o), x + 8, y + 152, cw - 20, 32, '600', 'left');
    });
    y += H_BIG;
    // remaining outputs
    for (const o of rows) {
      ctx.fillStyle = XR_UI.muted;
      fit(ctx, t12(language, o.label), pad + 8, y + H_ROW / 2, (W - pad * 2) * 0.55, 28, '500', 'left');
      ctx.fillStyle = o.warn ? XR_UI.warn : XR_UI.ink;
      fit(ctx, `${o.text}${unitOf(o) ? ` ${unitOf(o)}` : ''}`, W - pad - 8, y + H_ROW / 2, (W - pad * 2) * 0.4, 30, '600', 'right');
      y += H_ROW;
    }
    if (more > 0) {
      ctx.fillStyle = XR_UI.muted;
      fit(ctx, t12f(language, '+{n} more outputs', undefined, { n: more }), pad + 8, y + H_ROW / 2, W - pad * 2, 26, '500', 'left');
      y += H_ROW;
    }
    for (const w of warnings) {
      ctx.fillStyle = XR_UI.warn;
      fit(ctx, `⚠ ${w}`, pad + 8, y + H_WARN / 2, W - pad * 2 - 16, 27, '500', 'left');
      y += H_WARN;
    }
    if (series) {
      const cx = pad + 8;
      const cy = y + 14;
      const cwid = W - pad * 2 - 16;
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
    if (note) {
      ctx.fillStyle = XR_UI.muted;
      fit(ctx, t12f(language, 'Deflection curve drawn exaggerated ×{k}', undefined, { k: note.exaggeration }), pad + 8, y + 19, W - pad * 2 - 16, 26, '500', 'left');
      y += 38;
    }
    ctx.fillStyle = XR_UI.muted;
    fit(ctx, `${t12(language, 'Standards')}: ${standards}`, pad + 8, y + 20, W - pad * 2 - 16, 26, '500', 'left');
    y += 40;
    fit(ctx, `${t12(language, 'engine')}: ${schema.id} v${schema.metadata.version}`, pad + 8, y + 20, W - pad * 2 - 16, 24, '500', 'left');
  };

  const canvas = useMemo(() => document.createElement('canvas'), []);
  const texture = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [canvas]);
  useEffect(() => () => texture.dispose(), [texture]);
  const drawKey = JSON.stringify([schema.id, result, verdict, series?.points.length, series?.points[0], series?.points.at(-1), note, language, W, H]);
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
