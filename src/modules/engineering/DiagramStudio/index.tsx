'use client';

/**
 * Diagram Studio — engineering diagrams that calculate.
 * Canvas + template gallery + properties + results + AeGiS ("describe it → diagram").
 * All numbers come from the deterministic template solvers in src/engines/diagram/.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle, Check, CircleHelp, Download, FileText, LayoutGrid, Link2, Lock, Eye, Maximize2, MousePointer2, Network, RefreshCw, Sparkles, Table2, Trash2, Undo2,
} from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { registerPageContext } from '@/lib/ai/copilotEngine';
import { useAIReady } from '@/lib/ai/aiSettingsStore';
import {
  CATEGORY_LABEL, DIAGRAM_TEMPLATES, PENDING_TEMPLATES, apartmentSingleLine, autoLayout, diagramToCad, docBounds, edgeRoute, generateDiagramWithAI, getTemplate, routeMidpoint, solveDiagram,
} from './engine';
import type { DiagramDoc, DiagramEdge, DiagramNode, DiagramSolution, DiagramTemplate, I18nText, ParamDef, ParamValue, PlanUnderlay, ResultRow, ShapePrim, TemplateCategory } from './engine';
import { UNIT_LABEL } from '@/engines/diagram/schema';
import { useDiagramStudio } from './store';
import { ProjectLinkPanel } from './ProjectLinkPanel';

type Lang = 'en' | 'tr';
const L = (t: I18nText, lang: Lang) => (lang === 'tr' ? t.tr : t.en);

export function fmt(v: number | string, digits = 3): string {
  if (typeof v === 'string') return v;
  if (!Number.isFinite(v)) return v > 0 ? '∞' : '—';
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e7)) return v.toExponential(3);
  return v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

// ───────────────────────── symbol rendering ─────────────────────────

function Prim({ p, stroke }: { p: ShapePrim; stroke: string }) {
  const common = { stroke, strokeWidth: 1.4, vectorEffect: 'non-scaling-stroke' as const };
  switch (p.k) {
    case 'rect':
      return <rect x={p.x} y={p.y} width={p.w} height={p.h} fill={p.fill ? stroke : 'var(--bg-2)'} {...common} />;
    case 'circle':
      return <circle cx={p.cx} cy={p.cy} r={p.r} fill={p.fill ? stroke : 'var(--bg-2)'} {...common} />;
    case 'line':
      return <line x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} strokeDasharray={p.dash ? '4 3' : undefined} {...common} />;
    case 'poly':
      return p.closed ? (
        <polygon points={p.pts.map((q) => q.join(',')).join(' ')} fill={p.fill ? stroke : 'var(--bg-2)'} {...common} />
      ) : (
        <polyline points={p.pts.map((q) => q.join(',')).join(' ')} fill="none" {...common} />
      );
    case 'text':
      return (
        <text x={p.x} y={p.y} fontSize={p.size ?? 8} textAnchor="middle" dominantBaseline="central" fill="var(--ink)" style={{ fontFamily: 'var(--font-mono)' }}>
          {p.s}
        </text>
      );
  }
}

// ───────────────────────── canvas ─────────────────────────

interface View {
  x: number;
  y: number;
  k: number;
}

/** read-only architectural background (archPlan flat / imported plan) */
function Underlay({ u, lang }: { u: PlanUnderlay; lang: Lang }) {
  return (
    <g pointerEvents="none" data-testid="plan-underlay">
      {u.rooms.map((r) => {
        const xs = r.poly.map((q) => q[0]);
        const ys = r.poly.map((q) => q[1]);
        const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
        const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
        return (
          <g key={r.id}>
            <polygon points={r.poly.map((q) => q.join(',')).join(' ')} fill={r.kind === 'balcony' ? 'var(--bg-1)' : 'var(--bg-2)'} stroke="var(--line)" strokeWidth={1} />
            <text x={cx} y={cy + 52} fontSize={13} textAnchor="middle" fill="var(--muted)" style={{ fontFamily: 'var(--font-ui)', fontWeight: 600, letterSpacing: 1 }}>
              {L(r.name, lang)}
            </text>
            <text x={cx} y={cy + 66} fontSize={10} textAnchor="middle" fill="var(--muted)" style={{ fontFamily: 'var(--font-mono)' }}>
              {r.areaM2.toFixed(2)} m²
            </text>
          </g>
        );
      })}
      {u.walls.map((w, i) => (
        <rect key={i} x={w.x0} y={w.y0} width={w.x1 - w.x0} height={w.y1 - w.y0} fill={w.exterior ? 'var(--alu-dim)' : 'var(--line)'} />
      ))}
      {u.openings.map((o) => {
        const h = o.width / 2;
        const [x1, y1, x2, y2] = o.axis === 'v' ? [o.x, o.y - h, o.x, o.y + h] : [o.x - h, o.y, o.x + h, o.y];
        return (
          <g key={o.id}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--bg-2)" strokeWidth={26} />
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={o.kind === 'window' ? 'var(--cyan)' : 'var(--muted)'} strokeWidth={o.kind === 'window' ? 2 : 1} strokeDasharray={o.kind === 'window' ? undefined : '4 3'} />
          </g>
        );
      })}
    </g>
  );
}

function DiagramCanvas({
  doc, tpl, sol, lang, showResults, tool, onToolDone,
}: {
  doc: DiagramDoc;
  tpl: DiagramTemplate;
  sol: DiagramSolution | null;
  lang: Lang;
  showResults: boolean;
  tool: 'select' | 'connect';
  onToolDone: () => void;
}) {
  const { selection, select, update } = useDiagramStudio();
  const svgRef = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; x: number; y: number; moved: boolean } | null>(null);
  const [pan, setPan] = useState<{ sx: number; sy: number; vx: number; vy: number } | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [pointer, setPointer] = useState<[number, number] | null>(null);

  const world = useCallback(
    (e: { clientX: number; clientY: number }): [number, number] => {
      const r = svgRef.current!.getBoundingClientRect();
      return [(e.clientX - r.left - view.x) / view.k, (e.clientY - r.top - view.y) / view.k];
    },
    [view],
  );

  const fit = useCallback(() => {
    const el = svgRef.current;
    if (!el) return;
    const b = docBounds(doc, tpl);
    const r = el.getBoundingClientRect();
    const k = Math.min(1.4, Math.max(0.2, Math.min((r.width - 60) / (b.maxX - b.minX || 1), (r.height - 60) / (b.maxY - b.minY || 1))));
    setView({ k, x: (r.width - (b.maxX - b.minX) * k) / 2 - b.minX * k, y: (r.height - (b.maxY - b.minY) * k) / 2 - b.minY * k });
  }, [doc, tpl]);

  // fit when the template or node count changes (new diagram, AI result)
  const fitKey = `${doc.templateId}:${doc.nodes.length}:${doc.title}`;
  useEffect(() => {
    const t = setTimeout(fit, 30);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);
  useEffect(() => {
    const h = () => fit();
    window.addEventListener('diagram-studio:fit', h);
    return () => window.removeEventListener('diagram-studio:fit', h);
  }, [fit]);
  // refit when the canvas itself is resized (window resize, panels, OS window)
  const fitRef = useRef(fit);
  fitRef.current = fit;
  useEffect(() => {
    const el = svgRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let last = '';
    const ro = new ResizeObserver(([entry]) => {
      const key = `${Math.round(entry.contentRect.width)}x${Math.round(entry.contentRect.height)}`;
      if (key !== last) {
        last = key;
        fitRef.current();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      setView((v) => {
        const k = Math.min(4, Math.max(0.15, v.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
        return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const nodes = useMemo(() => (drag ? doc.nodes.map((n) => (n.id === drag.id ? { ...n, x: drag.x, y: drag.y } : n)) : doc.nodes), [doc.nodes, drag]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const hl = useMemo(() => new Set(sol?.highlight ?? []), [sol]);
  const failed = useMemo(() => new Set((sol?.checks ?? []).filter((c) => c.ok === false && c.target).map((c) => c.target!)), [sol]);

  const onNodeDown = (e: React.PointerEvent, n: DiagramNode) => {
    e.stopPropagation();
    if (tool === 'connect') {
      if (!connectFrom) {
        setConnectFrom(n.id);
        setPointer(world(e));
      } else if (connectFrom !== n.id) {
        const kind = tpl.edgeKinds[0];
        update((d) => {
          let i = d.edges.length + 1;
          while (d.edges.some((x) => x.id === `e${i}`)) i++;
          return { ...d, edges: [...d.edges, { id: `e${i}`, from: connectFrom, to: n.id, kind: kind.id, params: {} }] };
        });
        setConnectFrom(null);
        onToolDone();
      }
      return;
    }
    select({ type: 'node', id: n.id });
    const [wx, wy] = world(e);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ id: n.id, dx: wx - n.x, dy: wy - n.y, x: n.x, y: n.y, moved: false });
  };

  const onMove = (e: React.PointerEvent) => {
    if (drag) {
      const [wx, wy] = world(e);
      const snap = (v: number) => Math.round(v / 10) * 10;
      setDrag({ ...drag, x: snap(wx - drag.dx), y: snap(wy - drag.dy), moved: true });
    } else if (pan) {
      setView((v) => ({ ...v, x: pan.vx + e.clientX - pan.sx, y: pan.vy + e.clientY - pan.sy }));
    } else if (connectFrom) setPointer(world(e));
  };

  const onUp = () => {
    if (drag?.moved) {
      const { id, x, y } = drag;
      update((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)) }));
    }
    setDrag(null);
    setPan(null);
  };

  return (
    <svg
      ref={svgRef}
      className="w-full h-full block touch-none select-none"
      style={{ background: 'var(--bg-0)', cursor: tool === 'connect' ? 'crosshair' : pan ? 'grabbing' : 'default' }}
      onPointerDown={(e) => {
        select(null);
        setConnectFrom(null);
        setPan({ sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y });
      }}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerLeave={onUp}
      data-testid="diagram-canvas"
    >
      <defs>
        <pattern id="dg-grid" width={20 * view.k} height={20 * view.k} patternUnits="userSpaceOnUse" x={view.x} y={view.y}>
          <circle cx={1} cy={1} r={0.8} fill="var(--line)" />
        </pattern>
        {(['alu', 'cyan', 'bad'] as const).map((c) => (
          <marker key={c} id={`dg-arrow-${c}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill={`var(--${c})`} />
          </marker>
        ))}
      </defs>
      <rect x={0} y={0} width="100%" height="100%" fill="url(#dg-grid)" />
      <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
        {doc.underlay && <Underlay u={doc.underlay} lang={lang} />}
        {doc.edges.map((e) => {
          const a = byId.get(e.from);
          const b = byId.get(e.to);
          if (!a || !b) return null;
          const kind = tpl.edgeKinds.find((k) => k.id === e.kind) ?? tpl.edgeKinds[0];
          const pts = edgeRoute(tpl, a, b);
          const sel = selection?.type === 'edge' && selection.id === e.id;
          const color = failed.has(e.id) ? 'bad' : hl.has(e.id) || sel ? 'cyan' : 'alu';
          const d = pts.map((p) => p.join(',')).join(' ');
          const [mx, my] = routeMidpoint(pts);
          const res = sol?.edgeResults[e.id]?.[0];
          const w = kind.style === 'thick' ? 2.6 : kind.style === 'double' ? 4 : 1.5;
          return (
            <g
              key={e.id}
              onPointerDown={(ev) => {
                ev.stopPropagation();
                if (tool === 'select') select({ type: 'edge', id: e.id });
              }}
              style={{ cursor: 'pointer' }}
            >
              <polyline points={d} fill="none" stroke="transparent" strokeWidth={12} />
              <polyline
                points={d}
                fill="none"
                stroke={`var(--${color})`}
                strokeWidth={w}
                strokeDasharray={kind.style === 'dashed' ? '6 4' : undefined}
                markerEnd={kind.arrow ? `url(#dg-arrow-${color})` : undefined}
              />
              {kind.style === 'double' && <polyline points={d} fill="none" stroke="var(--bg-0)" strokeWidth={1.2} />}
              {e.label && (
                <text x={mx + 4} y={my - 16} fontSize={9} fill="var(--alu)" style={{ fontFamily: 'var(--font-ui)' }}>
                  {e.label}
                </text>
              )}
              {showResults && res && (
                <text x={mx} y={my - 5} fontSize={8} textAnchor="middle" fill="var(--warn)" style={{ fontFamily: 'var(--font-mono)' }}>
                  {fmt(res.value, res.digits)} {res.unit}
                </text>
              )}
            </g>
          );
        })}
        {connectFrom && pointer && byId.get(connectFrom) && (
          <line x1={byId.get(connectFrom)!.x} y1={byId.get(connectFrom)!.y} x2={pointer[0]} y2={pointer[1]} stroke="var(--cyan)" strokeDasharray="4 3" />
        )}
        {nodes.map((n) => {
          const s = tpl.symbols.find((x) => x.id === n.symbol);
          if (!s) return null;
          const sel = selection?.type === 'node' && selection.id === n.id;
          const color = failed.has(n.id) ? 'var(--bad)' : hl.has(n.id) ? 'var(--cyan)' : 'var(--alu)';
          const rows = showResults ? (sol?.nodeResults[n.id] ?? []).slice(0, 2) : [];
          const plan = tpl.layout === 'plan';
          return (
            <g key={n.id} transform={`translate(${n.x},${n.y})`} onPointerDown={(e) => onNodeDown(e, n)} style={{ cursor: tool === 'connect' ? 'crosshair' : 'move' }} data-node={n.id}>
              <rect x={-s.w / 2 - 4} y={-s.h / 2 - 4} width={s.w + 8} height={s.h + 8} fill="transparent" stroke={sel || connectFrom === n.id ? 'var(--cyan)' : 'none'} strokeDasharray="3 3" />
              {s.shape.map((p, i) => (
                <Prim key={i} p={p} stroke={color} />
              ))}
              <text y={-s.h / 2 - (plan ? 3 : 7)} fontSize={plan ? 8 : 10} textAnchor="middle" fill="var(--ink)" style={{ fontFamily: 'var(--font-ui)', fontWeight: 600 }}>
                {n.label}
              </text>
              {rows.map((r, i) => (
                <text key={r.key} y={s.h / 2 + (plan ? 8 + i * 7 : 12 + i * 10)} fontSize={plan ? 6 : 8} textAnchor="middle" fill="var(--warn)" style={{ fontFamily: 'var(--font-mono)' }}>
                  {plan ? `${fmt(r.value, r.digits)}${r.unit ? ' ' + r.unit : ''}` : `${L(r.label, lang)}: ${fmt(r.value, r.digits)} ${r.unit}`}
                </text>
              ))}
            </g>
          );
        })}
      </g>
    </svg>
  );
}

// ───────────────────────── forms ─────────────────────────

function ParamInput({ def, value, lang, onChange }: { def: ParamDef; value: ParamValue | undefined; lang: Lang; onChange: (v: ParamValue) => void }) {
  const v = value ?? def.default;
  const unit = UNIT_LABEL[def.kind];
  const cls = 'w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-[var(--radius-s)] px-2 py-1 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--cyan)]';
  return (
    <label className="block" title={def.help ? L(def.help, lang) : undefined}>
      <span className="flex justify-between text-[11px] text-[var(--alu-dim)] mb-0.5">
        <span>{L(def.label, lang)}</span>
        {unit && <span className="font-mono">{unit}</span>}
      </span>
      {def.kind === 'choice' ? (
        <select className={cls} value={String(v)} onChange={(e) => onChange(e.target.value)}>
          {def.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {L(o.label, lang)}
            </option>
          ))}
        </select>
      ) : def.kind === 'text' ? (
        <input className={cls} value={String(v)} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input
          className={`${cls} font-mono tabular-nums`}
          type="number"
          step="any"
          min={def.min}
          max={def.max}
          value={v === '' || (typeof v === 'number' && !Number.isFinite(v)) ? '' : String(v)}
          placeholder={def.optional ? t12(lang, 'optional', 'opsiyonel') : undefined}
          onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        />
      )}
    </label>
  );
}

function ResultTable({ rows, lang }: { rows: ResultRow[]; lang: Lang }) {
  return (
    <table className="w-full text-xs">
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-b border-[var(--line-faint)]">
            <td className="py-1 pr-2 text-[var(--alu)]">{L(r.label, lang)}</td>
            <td className="py-1 text-right font-mono tabular-nums text-[var(--ink)] whitespace-nowrap">
              {fmt(r.value, r.digits)} <span className="text-[var(--muted)]">{r.unit}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const Section = ({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) => (
  <section className="border-b border-[var(--line)] px-3 py-3">
    <div className="flex items-center justify-between mb-2">
      <h3 className="text-[11px] font-semibold text-[var(--alu-dim)] uppercase tracking-wide">{title}</h3>
      {right}
    </div>
    {children}
  </section>
);

// ───────────────────────── main ─────────────────────────

/** bilingual table cells are written "tr | en" */
function cellText(v: string | number, lang: Lang): string {
  if (typeof v === 'number') return fmt(v, 2);
  const parts = v.split(' | ');
  return parts.length === 2 ? (lang === 'tr' ? parts[0] : parts[1]) : v;
}

function download(content: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function DiagramStudio() {
  const { language } = useI18nStore();
  const lang: Lang = language === 'tr' ? 'tr' : 'en';
  const { doc, selection, setDoc, update, select, undo, past } = useDiagramStudio();
  const tpl = getTemplate(doc.templateId) ?? DIAGRAM_TEMPLATES[0];
  const sol = useMemo(() => solveDiagram(doc), [doc]);
  const [tab, setTab] = useState<'props' | 'results' | 'ai'>('results');
  const [tool, setTool] = useState<'select' | 'connect'>('select');
  const [showResults, setShowResults] = useState(true);
  // phones: one column at a time (gallery / canvas / inspector) instead of three squeezed ones
  const [mobilePane, setMobilePane] = useState<'gallery' | 'canvas' | 'inspect'>('canvas');
  const aiReady = useAIReady();
  const [prompt, setPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiChars, setAiChars] = useState(0);
  const [aiMsg, setAiMsg] = useState<{ ok: boolean; text: string; warnings?: string[] } | null>(null);
  const [aiTarget, setAiTarget] = useState<string>('auto');
  const [paper, setPaper] = useState<'A3' | 'A1' | 'ROLL_A1'>('A3');
  const [tableTab, setTableTab] = useState<string | null>(null);
  const isPlan = tpl.layout === 'plan';
  const tables = sol?.tables ?? [];
  const activeTable = tables.find((t) => t.id === tableTab) ?? null;
  const abortRef = useRef<AbortController | null>(null);

  // AeGiS chat sees the live diagram and its results
  useEffect(() => {
    const off = registerPageContext(() => {
        const s = sol;
        const lines = [
          `Diagram Studio — ${tpl.title.en} "${doc.title}" (${doc.nodes.length} nodes, ${doc.edges.length} connections).`,
          ...(s?.summary ?? []).map((r) => `${r.label.en}: ${fmt(r.value, r.digits)} ${r.unit}`),
          ...(s?.checks ?? []).map((c) => `${c.ok === null ? '?' : c.ok ? 'OK' : 'FAIL'} ${c.message.en}`),
          `Method: ${tpl.standardReference}.`,
        ];
        return lines.join('\n');
      });
    return () => {
      off();
    };
  }, [sol, tpl, doc.title, doc.nodes.length, doc.edges.length]);

  // keyboard: delete, undo, escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selection) {
        e.preventDefault();
        removeSelection();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undo();
      } else if (e.key === 'Escape') {
        setTool('select');
        select(null);
      } else if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey) setTool((t2) => (t2 === 'connect' ? 'select' : 'connect'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const removeSelection = () => {
    if (!selection) return;
    if (selection.type === 'node') update((d) => ({ ...d, nodes: d.nodes.filter((n) => n.id !== selection.id), edges: d.edges.filter((e) => e.from !== selection.id && e.to !== selection.id) }));
    else update((d) => ({ ...d, edges: d.edges.filter((e) => e.id !== selection.id) }));
    select(null);
  };

  const addSymbol = (symbolId: string) => {
    const s = tpl.symbols.find((x) => x.id === symbolId)!;
    const b = docBounds(doc, tpl);
    const prefix = s.tag ?? 'N';
    let i = 1;
    while (doc.nodes.some((n) => n.id === `${prefix.toLowerCase()}${i}`)) i++;
    const id = `${prefix.toLowerCase()}${i}`;
    const x = isPlan ? (b.minX + b.maxX) / 2 : b.maxX + 80;
    update((d) => ({ ...d, nodes: [...d.nodes, { id, symbol: s.id, label: isPlan ? `${prefix}${i}` : `${prefix}-${100 + i}`, x: Math.round(x / 10) * 10, y: Math.round(((b.minY + b.maxY) / 2) / 10) * 10, params: isPlan ? { auto: 0 } : {} }] }));
    select({ type: 'node', id });
    setTab('props');
  };

  const loadTemplate = (t: DiagramTemplate, blank: boolean) => {
    const ex = t.example();
    setDoc(blank ? { ...ex, title: L(t.title, lang), nodes: [], edges: [] } : ex);
    setAiMsg(null);
  };

  const runAI = async (mode: 'new' | 'edit') => {
    if (!prompt.trim()) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setAiBusy(true);
    setAiChars(0);
    setAiMsg(null);
    try {
      let n = 0;
      const res = await generateDiagramWithAI({
        prompt,
        lang,
        templateId: mode === 'edit' ? doc.templateId : aiTarget === 'auto' ? undefined : aiTarget,
        current: mode === 'edit' ? doc : null,
        signal: ctrl.signal,
        onDelta: (c) => {
          n += c.length;
          setAiChars(n);
        },
      });
      setDoc(res.doc);
      setAiMsg({ ok: true, text: t12(lang, `Diagram ready: ${res.doc.nodes.length} symbols, ${res.doc.edges.length} connections. Results are computed by the engine.`, `Diyagram hazır: ${res.doc.nodes.length} sembol, ${res.doc.edges.length} bağlantı. Sonuçları motor hesapladı.`), warnings: res.warnings });
      setTab('results');
    } catch (err) {
      const m = (err as Error).message;
      setAiMsg({
        ok: false,
        text:
          m === 'not_connected'
            ? t12(lang, 'Connect an AI provider first.', 'Önce bir AI sağlayıcısı bağlayın.')
            : m || t12(lang, 'The AI request was cancelled or failed (sign-in to the AI provider may be needed).', 'AI isteği iptal edildi ya da başarısız oldu (AI sağlayıcısında oturum açmak gerekebilir).'),
      });
    } finally {
      setAiBusy(false);
    }
  };

  const exportAs = async (kind: 'svg' | 'dxf' | 'pdf' | 'json') => {
    const name = (doc.title || tpl.id).replace(/[^\w.-]+/g, '_');
    if (kind === 'json') return download(JSON.stringify({ doc, metadata: sol?.metadata }, null, 2), `${name}.diagram.json`, 'application/json');
    const { entities, layers } = diagramToCad(doc, tpl, sol, lang, { showResults });
    if (kind === 'svg') {
      const { generateSVG } = await import('@/cad/export/SvgGenerator');
      download(generateSVG(entities, layers, { theme: 'light', includeTitleBlock: false }), `${name}.svg`, 'image/svg+xml');
    } else if (kind === 'dxf') {
      const { generateDXF } = await import('@/cad/dxf/DxfGenerator');
      download(generateDXF(entities, layers), `${name}.dxf`, 'application/dxf');
    } else {
      const { generatePDF } = await import('@/cad/export/PdfGenerator');
      const bytes = await generatePDF(entities, layers, null, {
        paperSize: paper,
        orientation: 'LANDSCAPE',
        scale: 'FIT',
        showTitleBlock: true,
        colorMode: 'MONOCHROME',
        titleBlockData: { partName: doc.title, drawingNumber: sol?.metadata.calculationHash.slice(0, 12), material: tpl.drawingStandard, company: 'AluCAD OS' },
      });
      download(bytes as BlobPart, `${name}.pdf`, 'application/pdf');
    }
  };

  const selNode = selection?.type === 'node' ? doc.nodes.find((n) => n.id === selection.id) : undefined;
  const selEdge = selection?.type === 'edge' ? doc.edges.find((e) => e.id === selection.id) : undefined;
  useEffect(() => {
    if (selection) setTab('props');
  }, [selection]);

  const categories = Object.keys(CATEGORY_LABEL) as TemplateCategory[];
  const failedCount = sol?.checks.filter((c) => c.ok === false).length ?? 0;
  const btn = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-2)] text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-40';
  const btnOn = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-[var(--radius-m)] border border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--cyan)]';

  return (
    <div className="w-full h-full flex flex-col bg-[var(--bg-0)] text-[var(--ink)]" style={{ fontFamily: 'var(--font-ui)' }}>
      {/* toolbar */}
      <header className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-[var(--line)] bg-[var(--bg-1)]">
        <h1 className="text-sm font-semibold mr-2">{t12(lang, 'Diagram Studio', 'Diyagram Stüdyosu')}</h1>
        <input
          aria-label={t12(lang, 'Diagram title', 'Diyagram başlığı')}
          className="bg-[var(--bg-3)] border border-[var(--line)] rounded-[var(--radius-s)] px-2 py-1 text-xs w-56"
          value={doc.title}
          onChange={(e) => update((d) => ({ ...d, title: e.target.value }))}
        />
        <span className="text-[11px] font-mono text-[var(--muted)]">{tpl.drawingStandard}</span>
        <div className="flex-1" />
        <button className={tool === 'select' ? btnOn : btn} onClick={() => setTool('select')} title="Esc">
          <MousePointer2 size={13} /> {t12(lang, 'Select', 'Seç')}
        </button>
        <button className={tool === 'connect' ? btnOn : btn} onClick={() => setTool(tool === 'connect' ? 'select' : 'connect')} title="C">
          <Link2 size={13} /> {t12(lang, 'Connect', 'Bağla')}
        </button>
        <button className={btn} onClick={undo} disabled={!past.length} title="Ctrl+Z">
          <Undo2 size={13} />
        </button>
        <button className={btn} onClick={removeSelection} disabled={!selection} title="Delete">
          <Trash2 size={13} />
        </button>
        <button
          className={btn}
          onClick={() => update((d) => autoLayout(d, tpl, ['fault-tree', 'org-chart', 'flowchart', 'electrical-single-line'].includes(tpl.id) ? 'TB' : 'LR'))}
          title={t12(lang, 'Auto layout', 'Otomatik yerleşim')}
        >
          <LayoutGrid size={13} />
        </button>
        <button className={btn} onClick={() => window.dispatchEvent(new Event('diagram-studio:fit'))} title={t12(lang, 'Fit', 'Sığdır')}>
          <Maximize2 size={13} />
        </button>
        {isPlan && (
          <>
            <button
              className={btn}
              onClick={() => tpl.prepare && setDoc(tpl.prepare({ ...doc, nodes: doc.nodes.filter((n) => Number(n.params.auto ?? 0) !== 1) }))}
              title={t12(lang, 'Re-place the standard points from the design data', 'Standart noktaları tasarım verilerinden yeniden yerleştir')}
            >
              <RefreshCw size={13} /> {t12(lang, 'Re-place', 'Yeniden yerleştir')}
            </button>
            {tpl.id === 'apartment-electrical' && <button
              className={btn}
              onClick={() => {
                const sld = apartmentSingleLine(doc);
                if (sld) setDoc(sld);
              }}
              title={t12(lang, 'Open the single-line diagram generated from this plan', 'Bu plandan üretilen tek hat şemasını aç')}
            >
              <Network size={13} /> {t12(lang, 'Single-line', 'Tek hat')}
            </button>}
          </>
        )}
        {tables.length > 0 && (
          <button className={tableTab ? btnOn : btn} onClick={() => setTableTab(tableTab ? null : tables[0].id)}>
            <Table2 size={13} /> {t12(lang, 'Schedules', 'Çizelgeler')}
          </button>
        )}
        <button className={showResults ? btnOn : btn} onClick={() => setShowResults(!showResults)}>
          <Eye size={13} /> {t12(lang, 'Results on canvas', 'Tuvalde sonuçlar')}
        </button>
        <div className="flex gap-1">
          <select
            aria-label={t12(lang, 'PDF paper', 'PDF kâğıdı')}
            className="bg-[var(--bg-2)] border border-[var(--line)] rounded-[var(--radius-m)] px-1.5 text-xs"
            value={paper}
            onChange={(e) => setPaper(e.target.value as typeof paper)}
          >
            <option value="A3">A3</option>
            <option value="A1">A1</option>
            <option value="ROLL_A1">{t12(lang, 'A1 roll', 'A1 rulo')}</option>
          </select>
          {(['pdf', 'svg', 'dxf', 'json'] as const).map((k) => (
            <button key={k} className={btn} onClick={() => exportAs(k)}>
              <Download size={12} /> {k.toUpperCase()}
            </button>
          ))}
        </div>
      </header>

      <div role="tablist" className="md:hidden flex shrink-0 border-b border-[var(--line)] bg-[var(--bg-1)] text-xs">
        {([
          ['gallery', t12(lang, 'Templates', 'Şablonlar')],
          ['canvas', t12(lang, 'Canvas', 'Tuval')],
          ['inspect', t12(lang, 'Results', 'Sonuçlar') + (failedCount ? ` (${failedCount})` : '')],
        ] as const).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={mobilePane === k}
            onClick={() => setMobilePane(k)}
            className={`flex-1 py-2 font-bold border-b-2 ${mobilePane === k ? 'border-[var(--cyan)] text-[var(--ink)]' : 'border-transparent text-[var(--alu-dim)]'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 flex min-h-0">
        {/* gallery + palette */}
        <aside className={`${mobilePane === 'gallery' ? 'flex-1' : 'hidden'} md:block md:flex-none md:w-60 shrink-0 border-r border-[var(--line)] bg-[var(--bg-1)] overflow-y-auto`}>
          {isPlan && (
            <Section title={t12(lang, 'Architecture project', 'Mimari proje')}>
              <ProjectLinkPanel doc={doc} tpl={tpl} lang={lang} setDoc={setDoc} btn={btn} />
            </Section>
          )}
          <Section title={t12(lang, 'Templates', 'Şablonlar')}>
            <div className="space-y-3">
              {categories.map((c) => {
                const list = DIAGRAM_TEMPLATES.filter((t) => t.category === c);
                if (!list.length) return null;
                return (
                  <div key={c}>
                    <div className="text-[10px] text-[var(--muted)] mb-1">{L(CATEGORY_LABEL[c], lang)}</div>
                    {list.map((t) => (
                      <div
                        key={t.id}
                        className={`group rounded-[var(--radius-m)] border px-2 py-1.5 mb-1 ${t.id === tpl.id ? 'border-[var(--accent-line)] bg-[var(--accent-soft)]' : 'border-[var(--line)] bg-[var(--bg-2)]'}`}
                      >
                        <button className="text-left w-full text-xs font-medium" onClick={() => loadTemplate(t, false)} title={L(t.description, lang)}>
                          {L(t.title, lang)}
                        </button>
                        <div className="flex items-center justify-between mt-0.5">
                          <span className="text-[10px] font-mono text-[var(--muted)] truncate">{t.drawingStandard}</span>
                          <button className="text-[10px] text-[var(--cyan)] opacity-70 hover:opacity-100" onClick={() => loadTemplate(t, true)}>
                            {t12(lang, 'blank', 'boş')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
              <div>
                <div className="text-[10px] text-[var(--muted)] mb-1">{t12(lang, 'Waiting for standard data', 'Standart verisi bekleniyor')}</div>
                {PENDING_TEMPLATES.map((t) => (
                  <div key={t.id} className="rounded-[var(--radius-m)] border border-dashed border-[var(--line)] px-2 py-1.5 mb-1 opacity-70" title={L(t.needs, lang)}>
                    <div className="text-xs flex items-center gap-1">
                      <Lock size={11} /> {L(t.title, lang)}
                    </div>
                    <div className="text-[10px] text-[var(--muted)]">{L(t.needs, lang)}</div>
                  </div>
                ))}
              </div>
            </div>
          </Section>
          <Section title={t12(lang, 'Symbols', 'Semboller')}>
            <div className="grid grid-cols-2 gap-1">
              {tpl.symbols.map((s) => (
                <button key={s.id} onClick={() => addSymbol(s.id)} className="flex flex-col items-center gap-1 p-1.5 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-2)] hover:border-[var(--accent-line)]" title={L(s.title, lang)}>
                  <svg viewBox={`${-s.w / 2 - 4} ${-s.h / 2 - 4} ${s.w + 8} ${s.h + 8}`} className="w-full h-8">
                    {s.shape.map((p, i) => (
                      <Prim key={i} p={p} stroke="var(--alu)" />
                    ))}
                  </svg>
                  <span className="text-[10px] leading-tight text-center text-[var(--alu)]">{L(s.title, lang)}</span>
                </button>
              ))}
            </div>
          </Section>
        </aside>

        {/* canvas */}
        <main className={`${mobilePane === 'canvas' ? '' : 'max-md:hidden'} flex-1 min-w-0 relative`}>
          <DiagramCanvas doc={doc} tpl={tpl} sol={sol} lang={lang} showResults={showResults} tool={tool} onToolDone={() => setTool('select')} />
          {tool === 'connect' && (
            <div className="absolute top-2 left-1/2 -translate-x-1/2 text-xs px-3 py-1 rounded-[var(--radius-m)] bg-[var(--bg-2)] border border-[var(--accent-line)] text-[var(--cyan)]">
              {t12(lang, 'Click the source symbol, then the target symbol', 'Önce kaynak sembole, sonra hedef sembole tıklayın')}
            </div>
          )}
          {activeTable && (
            <div className="absolute left-0 right-0 bottom-0 max-h-[48%] flex flex-col border-t border-[var(--line)] bg-[var(--bg-1)]" data-testid="schedule-drawer">
              <div className="flex flex-wrap gap-1 px-2 py-1.5 border-b border-[var(--line)]">
                {tables.map((t) => (
                  <button key={t.id} className={t.id === activeTable.id ? btnOn : btn} onClick={() => setTableTab(t.id)}>
                    {L(t.title, lang)} <span className="text-[var(--muted)]">{t.rows.length}</span>
                  </button>
                ))}
              </div>
              <div className="overflow-auto">
                <table className="w-full text-[11px]">
                  <thead className="sticky top-0 bg-[var(--bg-2)]">
                    <tr>
                      {activeTable.columns.map((c, i) => (
                        <th key={i} className="text-left font-semibold text-[var(--alu-dim)] px-2 py-1 whitespace-nowrap">{L(c, lang)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {activeTable.rows.map((r, i) => (
                      <tr key={i} className="border-b border-[var(--line-faint)]">
                        {r.map((v, j) => (
                          <td key={j} className={`px-2 py-0.5 ${typeof v === 'number' ? 'text-right font-mono tabular-nums' : ''}`}>{cellText(v, lang)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {!doc.nodes.length && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <p className="text-sm text-[var(--muted)] max-w-sm text-center">
                {t12(lang, 'Add symbols from the left palette, or describe the system to AeGiS on the right.', 'Soldaki paletten sembol ekleyin ya da sistemi sağda AeGiS’e anlatın.')}
              </p>
            </div>
          )}
        </main>

        {/* inspector */}
        <aside className={`${mobilePane === 'inspect' ? 'flex flex-1' : 'hidden'} md:flex md:flex-none md:w-80 shrink-0 border-l border-[var(--line)] bg-[var(--bg-1)] flex-col min-h-0`}>
          <div className="flex border-b border-[var(--line)]">
            {([
              ['results', t12(lang, 'Results', 'Sonuçlar') + (failedCount ? ` (${failedCount})` : '')],
              ['props', t12(lang, 'Properties', 'Özellikler')],
              ['ai', 'AeGiS'],
            ] as const).map(([k, label]) => (
              <button key={k} onClick={() => setTab(k)} className={`flex-1 py-2 text-xs ${tab === k ? 'text-[var(--cyan)] border-b-2 border-[var(--cyan)]' : 'text-[var(--alu)]'}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="flex-1 overflow-y-auto">
            {tab === 'results' && sol && (
              <>
                <Section title={t12(lang, 'Checks', 'Kontroller')}>
                  {sol.checks.length === 0 && <p className="text-xs text-[var(--muted)]">{t12(lang, 'No checks for this diagram.', 'Bu diyagram için kontrol yok.')}</p>}
                  <ul className="space-y-1">
                    {sol.checks.map((c) => (
                      <li
                        key={c.id}
                        className="flex gap-1.5 text-xs cursor-pointer"
                        onClick={() => c.target && select({ type: doc.nodes.some((n) => n.id === c.target) ? 'node' : 'edge', id: c.target })}
                      >
                        {c.ok === true ? <Check size={13} className="text-[var(--ok)] shrink-0 mt-0.5" /> : c.ok === false ? <AlertTriangle size={13} className="text-[var(--bad)] shrink-0 mt-0.5" /> : <CircleHelp size={13} className="text-[var(--warn)] shrink-0 mt-0.5" />}
                        <span className="font-mono tabular-nums">{L(c.message, lang)}</span>
                      </li>
                    ))}
                  </ul>
                </Section>
                <Section title={t12(lang, 'Summary', 'Özet')}>
                  <ResultTable rows={sol.summary} lang={lang} />
                </Section>
                {sol.needsData.length > 0 && (
                  <Section title={t12(lang, 'Standard data needed', 'Gerekli standart verisi')}>
                    {sol.needsData.map((n, i) => (
                      <p key={i} className="text-xs text-[var(--warn)] mb-1 flex gap-1.5">
                        <FileText size={13} className="shrink-0 mt-0.5" /> {L(n, lang)}
                      </p>
                    ))}
                    <p className="text-[11px] text-[var(--muted)] mt-1">
                      {t12(lang, 'Values from these tables are never invented. Supply the document (PDF) or enter the value from your datasheet.', 'Bu tabloların değerleri asla uydurulmaz. Belgeyi (PDF) sağlayın ya da değeri kataloğunuzdan girin.')}
                    </p>
                  </Section>
                )}
                <Section title={t12(lang, 'Method & traceability', 'Yöntem & izlenebilirlik')}>
                  <dl className="text-[11px] space-y-1">
                    <div><dt className="text-[var(--muted)]">{t12(lang, 'Tier', 'Kademe')}</dt><dd className="font-mono">{sol.metadata.methodologyType}</dd></div>
                    <div><dt className="text-[var(--muted)]">{t12(lang, 'Standard', 'Standart')}</dt><dd>{sol.metadata.standardReference}</dd></div>
                    <div><dt className="text-[var(--muted)]">{t12(lang, 'Source', 'Kaynak')}</dt><dd>{sol.metadata.methodologyCitation}</dd></div>
                    {!!sol.metadata.assumptions?.length && (
                      <div><dt className="text-[var(--muted)]">{t12(lang, 'Assumptions', 'Varsayımlar')}</dt><dd><ul className="list-disc pl-4">{sol.metadata.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></dd></div>
                    )}
                    {!!sol.metadata.warnings?.length && (
                      <div><dt className="text-[var(--muted)]">{t12(lang, 'Warnings', 'Uyarılar')}</dt><dd className="text-[var(--warn)]">{sol.metadata.warnings.join('; ')}</dd></div>
                    )}
                    <div><dt className="text-[var(--muted)]">SHA-256</dt><dd className="font-mono break-all">{sol.metadata.calculationHash}</dd></div>
                  </dl>
                  {tpl.related && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {tpl.related.map((r) => (
                        <Link key={r.href} href={r.href} className="text-[11px] text-[var(--cyan)] underline">
                          {L(r.label, lang)}
                        </Link>
                      ))}
                    </div>
                  )}
                </Section>
              </>
            )}

            {tab === 'props' && (
              <>
                {selNode && (() => {
                  const s = tpl.symbols.find((x) => x.id === selNode.symbol)!;
                  return (
                    <>
                      <Section title={L(s.title, lang)}>
                        <label className="block mb-2">
                          <span className="text-[11px] text-[var(--alu-dim)]">{t12(lang, 'Tag / label', 'Etiket')}</span>
                          <input
                            className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-[var(--radius-s)] px-2 py-1 text-xs"
                            value={selNode.label}
                            onChange={(e) => update((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === selNode.id ? { ...n, label: e.target.value } : n)) }))}
                          />
                        </label>
                        <div className="space-y-2">
                          {s.params.map((p) => (
                            <ParamInput key={p.key} def={p} value={selNode.params[p.key]} lang={lang} onChange={(v) => update((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === selNode.id ? { ...n, params: { ...n.params, [p.key]: v } } : n)) }))} />
                          ))}
                          {!s.params.length && <p className="text-xs text-[var(--muted)]">{t12(lang, 'No parameters.', 'Parametre yok.')}</p>}
                        </div>
                      </Section>
                      {sol?.nodeResults[selNode.id] && (
                        <Section title={t12(lang, 'Results', 'Sonuçlar')}>
                          <ResultTable rows={sol.nodeResults[selNode.id]} lang={lang} />
                        </Section>
                      )}
                    </>
                  );
                })()}
                {selEdge && (() => {
                  const kind = tpl.edgeKinds.find((k) => k.id === selEdge.kind) ?? tpl.edgeKinds[0];
                  const edgeId = selEdge.id;
                  const setEdge = (fn: (e: DiagramEdge) => DiagramEdge) => update((d) => ({ ...d, edges: d.edges.map((e) => (e.id === edgeId ? fn(e) : e)) }));
                  return (
                    <>
                      <Section title={`${doc.nodes.find((n) => n.id === selEdge.from)?.label} → ${doc.nodes.find((n) => n.id === selEdge.to)?.label}`}>
                        <div className="space-y-2">
                          <label className="block">
                            <span className="text-[11px] text-[var(--alu-dim)]">{t12(lang, 'Connection type', 'Bağlantı tipi')}</span>
                            <select className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-[var(--radius-s)] px-2 py-1 text-xs" value={kind.id} onChange={(e) => setEdge((x) => ({ ...x, kind: e.target.value }))}>
                              {tpl.edgeKinds.map((k) => (
                                <option key={k.id} value={k.id}>{L(k.title, lang)}</option>
                              ))}
                            </select>
                          </label>
                          <label className="block">
                            <span className="text-[11px] text-[var(--alu-dim)]">{t12(lang, 'Label', 'Etiket')}</span>
                            <input className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-[var(--radius-s)] px-2 py-1 text-xs" value={selEdge.label ?? ''} onChange={(e) => setEdge((x) => ({ ...x, label: e.target.value || undefined }))} />
                          </label>
                          {kind.params.map((p) => (
                            <ParamInput key={p.key} def={p} value={selEdge.params[p.key]} lang={lang} onChange={(v) => setEdge((x) => ({ ...x, params: { ...x.params, [p.key]: v } }))} />
                          ))}
                        </div>
                      </Section>
                      {sol?.edgeResults[selEdge.id] && (
                        <Section title={t12(lang, 'Results', 'Sonuçlar')}>
                          <ResultTable rows={sol.edgeResults[selEdge.id]} lang={lang} />
                        </Section>
                      )}
                    </>
                  );
                })()}
                {!selNode && !selEdge && (
                  <Section title={t12(lang, 'Design data', 'Tasarım verileri')}>
                    <p className="text-[11px] text-[var(--muted)] mb-2">{L(tpl.description, lang)}</p>
                    <div className="space-y-2">
                      {tpl.globals.map((p) => (
                        <ParamInput
                          key={p.key}
                          def={p}
                          value={doc.globals[p.key]}
                          lang={lang}
                          onChange={(v) =>
                            update((d) => {
                              const next = { ...d, globals: { ...d.globals, [p.key]: v } };
                              // plan templates re-place their standard points when a design choice changes
                              return tpl.prepare ? tpl.prepare(next, d) : next;
                            })
                          }
                        />
                      ))}
                      {!tpl.globals.length && <p className="text-xs text-[var(--muted)]">{t12(lang, 'Select a symbol or connection to edit it.', 'Düzenlemek için bir sembol ya da bağlantı seçin.')}</p>}
                    </div>
                  </Section>
                )}
              </>
            )}

            {tab === 'ai' && (
              <Section title={t12(lang, 'Describe it → diagram + calculations', 'Anlat → diyagram + hesap')}>
                {!aiReady && (
                  <p className="text-xs text-[var(--warn)] mb-2">
                    {t12(lang, 'No AI connection.', 'AI bağlantısı yok.')}{' '}
                    <Link href="/ai-connect" className="underline text-[var(--cyan)]">{t12(lang, 'Connect (free option available)', 'Bağlan (ücretsiz seçenek var)')}</Link>
                  </p>
                )}
                <label className="block mb-2">
                  <span className="text-[11px] text-[var(--alu-dim)]">{t12(lang, 'Diagram type for a new diagram', 'Yeni diyagram tipi')}</span>
                  <select className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-[var(--radius-s)] px-2 py-1 text-xs" value={aiTarget} onChange={(e) => setAiTarget(e.target.value)}>
                    <option value="auto">{t12(lang, 'Let AeGiS choose', 'AeGiS seçsin')}</option>
                    {DIAGRAM_TEMPLATES.map((t) => (
                      <option key={t.id} value={t.id}>{L(t.title, lang)}</option>
                    ))}
                  </select>
                </label>
                <textarea
                  className="w-full h-36 bg-[var(--bg-3)] border border-[var(--line)] rounded-[var(--radius-s)] p-2 text-xs"
                  placeholder={t12(
                    lang,
                    'e.g. "Pump 45 m³/h water from a ground tank to a roof tank 22 m higher through 60 m of DN80 steel pipe with 6 elbows, a strainer and a check valve."',
                    'örn. "45 m³/h suyu yer tankından 22 m yukarıdaki çatı tankına 60 m DN80 çelik boruyla pompala; 6 dirsek, süzgeç ve çekvalf var."',
                  )}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
                <div className="flex gap-2 mt-2">
                  <button className={btnOn} disabled={aiBusy || !prompt.trim()} onClick={() => runAI('new')}>
                    <Sparkles size={13} /> {t12(lang, 'New diagram', 'Yeni diyagram')}
                  </button>
                  <button className={btn} disabled={aiBusy || !prompt.trim() || !doc.nodes.length} onClick={() => runAI('edit')}>
                    {t12(lang, 'Edit current', 'Mevcutu düzenle')}
                  </button>
                  {aiBusy && (
                    <button className={btn} onClick={() => abortRef.current?.abort()}>
                      {t12(lang, 'Stop', 'Durdur')}
                    </button>
                  )}
                </div>
                {aiBusy && <p className="text-[11px] text-[var(--muted)] mt-2 font-mono">{t12(lang, 'Receiving schema…', 'Şema alınıyor…')} {aiChars} chars</p>}
                {aiMsg && (
                  <div className={`mt-2 text-xs ${aiMsg.ok ? 'text-[var(--ok)]' : 'text-[var(--bad)]'}`}>
                    {aiMsg.text}
                    {!!aiMsg.warnings?.length && (
                      <ul className="mt-1 text-[11px] text-[var(--warn)] list-disc pl-4">
                        {aiMsg.warnings.slice(0, 8).map((w) => <li key={w}>{w}</li>)}
                      </ul>
                    )}
                  </div>
                )}
                <p className="text-[11px] text-[var(--muted)] mt-3">
                  {t12(
                    lang,
                    'AeGiS only writes the typed diagram (symbols, parameters, connections). Every number shown is computed by the deterministic engine and traced with a SHA-256 hash.',
                    'AeGiS yalnızca tipli diyagramı (sembol, parametre, bağlantı) yazar. Gösterilen her sayı deterministik motor tarafından hesaplanır ve SHA-256 ile izlenir.',
                  )}
                </p>
              </Section>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
