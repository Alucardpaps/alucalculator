/**
 * Shared dimensioning geometry for SVG technical drawings (ISO 128-2 / ISO 129-1 look).
 *
 * Pure functions only — no React, no DOM — so layouts can be unit-tested for overlaps.
 * Every function returns a `DimGeom`: plain segments, terminators and placed texts in
 * drawing (viewBox) units. `Dims.tsx` renders them.
 *
 * Conventions (Heuristic tier — drafting practice per ISO 129-1:2018 §5–§9):
 *  - dimension and extension lines are thin continuous lines;
 *  - extension lines start a small gap away from the feature and overrun the dimension line;
 *  - closed filled arrowheads (~15° included half-angle) or oblique ticks terminate dimension lines;
 *  - text sits above (horizontal) or left of / reading from the right (vertical) the dimension line,
 *    one size and weight for all values; tolerance / fit codes are set smaller;
 *  - when the span is too short, arrows flip outside and the text moves beyond the end.
 */

export interface Pt { x: number; y: number }
export interface Seg { x1: number; y1: number; x2: number; y2: number }
/** Axis-aligned box in drawing coordinates. */
export interface Box { x: number; y: number; w: number; h: number }

export interface DimLabel {
    /** Symbol shown dimmed before the value, e.g. "b" → "b = 12". */
    name?: string;
    /** Main value, e.g. "12", "Ø40", "R6". */
    value: string;
    /** Fit / tolerance code set in smaller type after the value, e.g. "P9", "h9", "P9/h9". */
    tol?: string;
    /** Limit deviations stacked after the value: [upper, lower], e.g. ["0", "−0.2"]. */
    dev?: [string, string];
    /** Auxiliary (reference) dimension: shown in parentheses (ISO 129-1 §9.4). */
    aux?: boolean;
}

export type Tone = 'dim' | 'force' | 'torque' | 'note';

export type Term =
    | { kind: 'arrow'; tip: Pt; dir: Pt; size?: number }
    | { kind: 'tick'; at: Pt }
    | { kind: 'dot'; at: Pt };

export interface PlacedText {
    /** Origin of the text run = left end of the baseline, before rotation. */
    ox: number;
    oy: number;
    /** 0 = horizontal, -90 = vertical reading from the right. */
    rot: 0 | -90;
    label: DimLabel;
    /** Axis-aligned bounding box in drawing coordinates (used for overlap checks). */
    box: Box;
    /** Knock the background out behind the text (only where it crosses hatching). */
    halo?: boolean;
}

export interface DimGeom {
    tone: Tone;
    ext: Seg[];
    lines: Seg[];
    /** Free SVG path strings (arcs) drawn with the line style. */
    paths: string[];
    terms: Term[];
    texts: PlacedText[];
}

export const DIM_STYLE = {
    font: 9,
    tolFont: 6.6,
    /** Advance width of a monospace glyph in em. */
    charW: 0.6,
    capH: 0.72,
    descent: 0.18,
    lineW: 0.7,
    extW: 0.55,
    arrowLen: 5.5,
    arrowHalfW: 1.45,
    tick: 3.2,
    /** Gap between feature and extension line. */
    gap: 2,
    /** Extension line overrun beyond the dimension line. */
    overrun: 2.5,
    /** Gap between dimension line and text. */
    textGap: 3.5,
    /** Spacing between stacked parallel dimensions. */
    stackStep: 20,
    /** Distance of the first dimension line from the part outline. */
    firstOffset: 18,
} as const;

const S = DIM_STYLE;

// ── text metrics ──────────────────────────────────────────────────────────

export function namePart(l: DimLabel): string {
    return l.name ? `${l.name} = ` : '';
}

export function mainPart(l: DimLabel): string {
    return l.aux ? `(${l.value}` : l.value;
}

/** Split a symbol into runs; `_x` sets the next character as a subscript ("t_1" → t₁, "F_t" → Fₜ). */
export function symbolRuns(sym: string): { t: string; sub: boolean }[] {
    const runs: { t: string; sub: boolean }[] = [];
    for (let i = 0; i < sym.length; i++) {
        const sub = sym[i] === '_' && i + 1 < sym.length;
        const ch = sub ? sym[++i] : sym[i];
        const last = runs[runs.length - 1];
        if (last && last.sub === sub) last.t += ch; else runs.push({ t: ch, sub });
    }
    return runs;
}

/** Layout of the dimmed "name = " prefix: runs with x offsets, and its total advance. */
export function nameLayout(l: DimLabel): { runs: { t: string; sub: boolean; x: number }[]; width: number } {
    if (!l.name) return { runs: [], width: 0 };
    const cw = S.font * S.charW;
    const sw = S.tolFont * S.charW;
    let x = 0;
    const runs = symbolRuns(l.name).map((r) => { const o = { ...r, x }; x += r.t.length * (r.sub ? sw : cw); return o; });
    runs.push({ t: '=', sub: false, x: x + cw });
    return { runs, width: x + 3 * cw };
}

/** Width of a label in drawing units (monospace estimate). */
export function labelWidth(l: DimLabel): number {
    const cw = S.font * S.charW;
    const tw = S.tolFont * S.charW;
    let w = nameLayout(l).width + mainPart(l).length * cw;
    if (l.tol) w += 1.5 + l.tol.length * tw;
    if (l.dev) w += 1.5 + Math.max(l.dev[0].length, l.dev[1].length) * tw;
    if (l.aux) w += cw;
    return w;
}

/** Height of a label box (cap height + descent; stacked deviations are taller). */
export function labelHeight(l: DimLabel): number {
    return l.dev ? S.font * 1.15 : S.font * (S.capH + S.descent);
}

/** Place a text run. (cx, cy) is the box centre; rot -90 = vertical text reading from the right. */
export function placeText(label: DimLabel, cx: number, cy: number, rot: 0 | -90 = 0, halo?: boolean): PlacedText {
    const w = labelWidth(label);
    const h = labelHeight(label);
    // baseline sits `descent` above the bottom of the box
    const below = l2(label);
    if (rot === 0) {
        return {
            ox: cx - w / 2, oy: cy + h / 2 - below, rot, label, halo,
            box: { x: cx - w / 2, y: cy - h / 2, w, h },
        };
    }
    // rotated -90: the run goes upward, glyphs extend toward -x from the baseline
    return {
        ox: cx + h / 2 - below, oy: cy + w / 2, rot, label, halo,
        box: { x: cx - h / 2, y: cy - w / 2, w: h, h: w },
    };
}

function l2(label: DimLabel): number {
    return label.dev ? S.font * 0.3 : S.font * S.descent;
}

// ── small vector helpers ──────────────────────────────────────────────────

const seg = (x1: number, y1: number, x2: number, y2: number): Seg => ({ x1, y1, x2, y2 });
const unit = (x: number, y: number): Pt => { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; };
export const polar = (c: Pt, r: number, deg: number): Pt => ({ x: c.x + r * Math.cos(deg * Math.PI / 180), y: c.y + r * Math.sin(deg * Math.PI / 180) });

function empty(tone: Tone = 'dim'): DimGeom {
    return { tone, ext: [], lines: [], paths: [], terms: [], texts: [] };
}

export function mergeGeoms(tone: Tone, ...gs: DimGeom[]): DimGeom {
    const out = empty(tone);
    for (const g of gs) {
        out.ext.push(...g.ext); out.lines.push(...g.lines); out.paths.push(...g.paths);
        out.terms.push(...g.terms); out.texts.push(...g.texts);
    }
    return out;
}

// ── linear dimensions ─────────────────────────────────────────────────────

export interface LinearDimSpec {
    /** 'h' measures the x-distance (horizontal dimension line), 'v' the y-distance. */
    axis: 'h' | 'v';
    /** Feature points (extension lines start here). */
    a: Pt;
    b: Pt;
    /** Coordinate of the dimension line (y for 'h', x for 'v'). */
    at: number;
    label: DimLabel;
    /** 'aligned' (default): text along the line; 'beside': horizontal text next to a vertical line. */
    text?: 'aligned' | 'beside';
    /** Text side: -1 = above / left (default), 1 = below / right. */
    side?: -1 | 1;
    /** Arrow placement. 'auto' flips arrows outside when the span is short. */
    terms?: 'auto' | 'in' | 'out' | 'tick';
    /** Draw extension lines from a / b (default both). */
    ext?: [boolean, boolean];
    /** When the text does not fit, move it beyond this end. */
    outside?: 'start' | 'end';
    halo?: boolean;
}

export function minInsideSpan(): number {
    return 2 * S.arrowLen + 3;
}

export function linearDim(spec: LinearDimSpec): DimGeom {
    const g = empty('dim');
    const { axis, a, b, at, label } = spec;
    const side = spec.side ?? -1;
    const [extA, extB] = spec.ext ?? [true, true];
    const h = axis === 'h';
    // coordinates along the line
    const u1 = h ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const u2 = h ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const span = u2 - u1;

    // extension lines: from feature (with gap) across the dimension line (+overrun)
    const addExt = (p: Pt) => {
        if (h) {
            const dir = Math.sign(at - p.y) || -1;
            if (Math.abs(at - p.y) <= S.gap) { g.ext.push(seg(p.x, at - dir * S.overrun, p.x, at + dir * S.overrun)); return; }
            g.ext.push(seg(p.x, p.y + dir * S.gap, p.x, at + dir * S.overrun));
        } else {
            const dir = Math.sign(at - p.x) || -1;
            if (Math.abs(at - p.x) <= S.gap) { g.ext.push(seg(at - dir * S.overrun, p.y, at + dir * S.overrun, p.y)); return; }
            g.ext.push(seg(p.x + dir * S.gap, p.y, at + dir * S.overrun, p.y));
        }
    };
    if (extA) addExt(a);
    if (extB) addExt(b);

    const P = (u: number): Pt => (h ? { x: u, y: at } : { x: at, y: u });
    const mode = spec.terms ?? 'auto';
    const inside = mode === 'in' || (mode === 'auto' && span >= minInsideSpan());
    let lineLo = u1, lineHi = u2;
    if (mode === 'tick') {
        g.terms.push({ kind: 'tick', at: P(u1) }, { kind: 'tick', at: P(u2) });
    } else if (inside) {
        g.terms.push({ kind: 'arrow', tip: P(u1), dir: h ? { x: -1, y: 0 } : { x: 0, y: -1 } });
        g.terms.push({ kind: 'arrow', tip: P(u2), dir: h ? { x: 1, y: 0 } : { x: 0, y: 1 } });
    } else {
        const tail = S.arrowLen + 4;
        g.terms.push({ kind: 'arrow', tip: P(u1), dir: h ? { x: 1, y: 0 } : { x: 0, y: 1 } });
        g.terms.push({ kind: 'arrow', tip: P(u2), dir: h ? { x: -1, y: 0 } : { x: 0, y: -1 } });
        lineLo = u1 - tail; lineHi = u2 + tail;
    }

    // text
    const w = labelWidth(label);
    const th = labelHeight(label);
    const mid = (u1 + u2) / 2;
    if (spec.text === 'beside' && !h) {
        const cx = at + side * (S.textGap + 1.5 + w / 2);
        g.texts.push(placeText(label, cx, mid, 0, spec.halo));
    } else {
        const fits = w + 4 <= span || (h && w <= span + 2 * S.arrowLen);
        let c = mid;
        if (!fits) {
            const dirOut = spec.outside === 'start' ? -1 : 1;
            const endU = dirOut > 0 ? u2 : u1;
            const off = (inside ? 3 : S.arrowLen + 6) + w / 2;
            c = endU + dirOut * off;
            const reach = c + dirOut * (w / 2 + 1);
            lineLo = Math.min(lineLo, reach); lineHi = Math.max(lineHi, reach);
        }
        const n = S.textGap + th / 2;
        if (h) g.texts.push(placeText(label, c, at + side * n, 0, spec.halo));
        else g.texts.push(placeText(label, at + side * n, c, -90, spec.halo));
    }

    const p1 = P(lineLo), p2 = P(lineHi);
    g.lines.push(seg(p1.x, p1.y, p2.x, p2.y));
    return g;
}

export interface ChainDimSpec {
    axis: 'h' | 'v';
    /** Feature points in order along the axis. */
    pts: Pt[];
    at: number;
    labels: DimLabel[];
    side?: -1 | 1;
    halo?: boolean;
}

/**
 * Chain dimension (ISO 129-1 §8.2): consecutive dimensions on one line sharing extension lines.
 * Uses arrows when every segment can hold two, otherwise oblique ticks throughout.
 * Texts sit beside a vertical chain (horizontal text) and are nudged apart when they would touch.
 */
export function chainDim(spec: ChainDimSpec): DimGeom {
    const { axis, pts, at, labels } = spec;
    const side = spec.side ?? -1;
    const h = axis === 'h';
    const coord = (p: Pt) => (h ? p.x : p.y);
    const sorted = [...pts].sort((p, q) => coord(p) - coord(q));
    const spans = sorted.slice(1).map((p, i) => coord(p) - coord(sorted[i]));
    const useTicks = spans.some((s) => s < minInsideSpan());
    const parts: DimGeom[] = [];
    for (let i = 0; i < sorted.length - 1; i++) {
        parts.push(linearDim({
            axis, a: sorted[i], b: sorted[i + 1], at, label: labels[i],
            text: h ? 'aligned' : 'beside', side, terms: useTicks ? 'tick' : 'in',
            ext: [i === 0, true], halo: spec.halo,
        }));
    }
    const g = mergeGeoms('dim', ...parts);
    // de-duplicate ticks at shared points
    const seen = new Set<string>();
    g.terms = g.terms.filter((t) => {
        if (t.kind !== 'tick') return true;
        const k = `${t.at.x.toFixed(2)},${t.at.y.toFixed(2)}`;
        if (seen.has(k)) return false; seen.add(k); return true;
    });
    // nudge texts apart along the chain axis
    spreadTexts(g.texts, h ? 'x' : 'y', 2);
    return g;
}

/** Push texts apart along one axis so their boxes keep `pad` clearance (keeps their mean position). */
export function spreadTexts(texts: PlacedText[], along: 'x' | 'y', pad = 2): void {
    const key = along === 'x' ? 'x' : 'y';
    const size = along === 'x' ? 'w' : 'h';
    const order = [...texts].sort((p, q) => p.box[key] - q.box[key]);
    for (let iter = 0; iter < 8; iter++) {
        let moved = false;
        for (let i = 1; i < order.length; i++) {
            const A = order[i - 1], B = order[i];
            const overlap = A.box[key] + A.box[size] + pad - B.box[key];
            if (overlap > 0) {
                shiftText(A, along, -overlap / 2);
                shiftText(B, along, overlap / 2);
                moved = true;
            }
        }
        if (!moved) break;
    }
}

export function shiftText(t: PlacedText, along: 'x' | 'y', d: number): void {
    if (along === 'x') { t.ox += d; t.box.x += d; } else { t.oy += d; t.box.y += d; }
}

/** Assign dimension-line coordinates for parallel dimensions stacked away from the part. */
export function stackPositions(start: number, count: number, dir: 1 | -1, step: number = S.stackStep): number[] {
    return Array.from({ length: count }, (_, i) => start + dir * (S.firstOffset + i * step));
}

// ── leaders, diameters, radii ─────────────────────────────────────────────

export interface LeaderSpec {
    from: Pt;
    knee: Pt;
    label: DimLabel;
    /** Shoulder direction (default: away from `from`). */
    dir?: 1 | -1;
    end?: 'arrow' | 'dot' | 'none';
    halo?: boolean;
    tone?: Tone;
}

/** Leader line with a horizontal shoulder; text sits on the shoulder (ISO 128-22). */
export function leader(spec: LeaderSpec): DimGeom {
    const g = empty(spec.tone ?? 'dim');
    const { from, knee, label } = spec;
    const dir = spec.dir ?? (knee.x >= from.x ? 1 : -1);
    const w = labelWidth(label);
    const shoulderEnd = { x: knee.x + dir * (w + 3), y: knee.y };
    g.lines.push(seg(from.x, from.y, knee.x, knee.y), seg(knee.x, knee.y, shoulderEnd.x, shoulderEnd.y));
    const end = spec.end ?? 'arrow';
    if (end === 'arrow') g.terms.push({ kind: 'arrow', tip: from, dir: unit(from.x - knee.x, from.y - knee.y) });
    else if (end === 'dot') g.terms.push({ kind: 'dot', at: from });
    const th = labelHeight(label);
    g.texts.push(placeText(label, knee.x + dir * (1.5 + w / 2), knee.y - S.textGap - th / 2, 0, spec.halo));
    return g;
}

export interface DiameterDimSpec {
    c: Pt;
    r: number;
    /** Screen angle (deg, y down) of the end that carries the leader. */
    angle: number;
    label: DimLabel;
    /** Leader length beyond the circle before the shoulder. */
    leaderLen?: number;
    /** Extra radius the leader must clear (e.g. a surrounding hub). */
    clearR?: number;
    halo?: boolean;
}

/** Diameter dimension: line through the centre with arrows on the circle, then leader + shoulder. */
export function diameterDim(spec: DiameterDimSpec): DimGeom {
    const g = empty('dim');
    const { c, r, angle, label } = spec;
    const p1 = polar(c, r, angle);
    const p0 = polar(c, r, angle + 180);
    const outR = Math.max(r, spec.clearR ?? r) + (spec.leaderLen ?? 12);
    const knee = polar(c, outR, angle);
    g.lines.push(seg(p0.x, p0.y, knee.x, knee.y));
    const d = unit(p1.x - c.x, p1.y - c.y);
    g.terms.push({ kind: 'arrow', tip: p1, dir: d }, { kind: 'arrow', tip: p0, dir: { x: -d.x, y: -d.y } });
    const lead = leader({ from: knee, knee, label, end: 'none', dir: Math.cos(angle * Math.PI / 180) >= 0 ? 1 : -1, halo: spec.halo });
    return mergeGeoms('dim', g, { ...lead, lines: lead.lines.slice(1) });
}

export interface RadiusDimSpec {
    c: Pt;
    r: number;
    angle: number;
    label: DimLabel;
    leaderLen?: number;
    halo?: boolean;
}

/** Radius dimension: from the centre to the arc (arrow on the arc), continued as a leader. */
export function radiusDim(spec: RadiusDimSpec): DimGeom {
    const g = empty('dim');
    const { c, r, angle, label } = spec;
    const p = polar(c, r, angle);
    const knee = polar(c, r + (spec.leaderLen ?? 14), angle);
    g.lines.push(seg(c.x, c.y, knee.x, knee.y));
    g.terms.push({ kind: 'arrow', tip: p, dir: unit(p.x - c.x, p.y - c.y) }, { kind: 'dot', at: c });
    const lead = leader({ from: knee, knee, label, end: 'none', dir: Math.cos(angle * Math.PI / 180) >= 0 ? 1 : -1, halo: spec.halo });
    return mergeGeoms('dim', g, { ...lead, lines: lead.lines.slice(1) });
}

// ── load annotations (separate style from dimensions) ────────────────────

export interface ForceArrowSpec {
    tip: Pt;
    /** Unit direction the force acts in (points toward the tip). */
    dir: Pt;
    len: number;
    label: DimLabel;
    halo?: boolean;
}

/** Force vector with the label at its tail. */
export function forceArrow(spec: ForceArrowSpec): DimGeom {
    const g = empty('force');
    const d = unit(spec.dir.x, spec.dir.y);
    const tail = { x: spec.tip.x - d.x * spec.len, y: spec.tip.y - d.y * spec.len };
    const head = 8;
    g.lines.push(seg(tail.x, tail.y, spec.tip.x - d.x * head * 0.8, spec.tip.y - d.y * head * 0.8));
    g.terms.push({ kind: 'arrow', tip: spec.tip, dir: d, size: head });
    const w = labelWidth(spec.label);
    const th = labelHeight(spec.label);
    const gap = 4;
    let cx = tail.x, cy = tail.y;
    if (Math.abs(d.x) >= Math.abs(d.y)) cx = tail.x - Math.sign(d.x) * (gap + w / 2);
    else cy = tail.y - Math.sign(d.y) * (gap + th / 2);
    g.texts.push(placeText(spec.label, cx, cy, 0, spec.halo));
    return g;
}

export interface TorqueArcSpec {
    c: Pt;
    r: number;
    /** Start / end screen angles (deg); the arrowhead sits at `a1`. */
    a0: number;
    a1: number;
    label: DimLabel;
    /** Where the label box centre goes. */
    labelAt: Pt;
    halo?: boolean;
}

export function torqueArc(spec: TorqueArcSpec): DimGeom {
    const g = empty('torque');
    const { c, r, a0, a1 } = spec;
    const head = 7;
    const sweep = a1 > a0 ? 1 : 0;
    const aEnd = a1 - Math.sign(a1 - a0) * (head * 0.8 / r) * 180 / Math.PI;
    const p0 = polar(c, r, a0), pe = polar(c, r, aEnd), p1 = polar(c, r, a1);
    const large = Math.abs(aEnd - a0) > 180 ? 1 : 0;
    g.paths.push(`M ${p0.x} ${p0.y} A ${r} ${r} 0 ${large} ${sweep} ${pe.x} ${pe.y}`);
    const tangent = unit(p1.x - pe.x, p1.y - pe.y);
    g.terms.push({ kind: 'arrow', tip: p1, dir: tangent, size: head });
    g.texts.push(placeText(spec.label, spec.labelAt.x, spec.labelAt.y, 0, spec.halo));
    return g;
}

// ── collision helpers (used by layouts and tests) ─────────────────────────

export function boxesOverlap(a: Box, b: Box, pad = 0): boolean {
    return a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
}

export function inflate(b: Box, p: number): Box {
    return { x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p };
}

/** Does the circle outline (not the disc) pass through the box? */
export function circleCrossesBox(c: Pt, r: number, b: Box): boolean {
    const nx = Math.max(b.x, Math.min(c.x, b.x + b.w));
    const ny = Math.max(b.y, Math.min(c.y, b.y + b.h));
    const dMin = Math.hypot(nx - c.x, ny - c.y);
    const dMax = Math.max(
        Math.hypot(b.x - c.x, b.y - c.y), Math.hypot(b.x + b.w - c.x, b.y - c.y),
        Math.hypot(b.x - c.x, b.y + b.h - c.y), Math.hypot(b.x + b.w - c.x, b.y + b.h - c.y),
    );
    return dMin <= r && r <= dMax;
}

export function segmentCrossesBox(s: Seg, b: Box): boolean {
    // Liang–Barsky clip
    let t0 = 0, t1 = 1;
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
    const p = [-dx, dx, -dy, dy];
    const q = [s.x1 - b.x, b.x + b.w - s.x1, s.y1 - b.y, b.y + b.h - s.y1];
    for (let i = 0; i < 4; i++) {
        if (p[i] === 0) { if (q[i] < 0) return false; continue; }
        const t = q[i] / p[i];
        if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
        else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return t0 <= t1;
}

/** Every segment a geometry draws (lines + extension lines), for overlap tests. */
export function geomSegments(g: DimGeom): Seg[] {
    return [...g.lines, ...g.ext];
}

/** Rough bounding box of a whole geometry (texts + segments + terminators). */
export function geomBounds(g: DimGeom): Box {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
    for (const s of geomSegments(g)) { add(s.x1, s.y1); add(s.x2, s.y2); }
    for (const t of g.texts) { add(t.box.x, t.box.y); add(t.box.x + t.box.w, t.box.y + t.box.h); }
    for (const t of g.terms) { const p = t.kind === 'arrow' ? t.tip : t.at; add(p.x, p.y); }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Turn a free-text label from older drawings into a DimLabel:
 * "b = 12 P9" → {name:"b", value:"12", tol:"P9"}; "t1 = 5 mm" → {name:"t_1", value:"5"}.
 */
export function parseDimLabel(text: string): DimLabel {
    let name: string | undefined;
    let rest = text.trim();
    const eq = rest.match(/^(.{1,12}?)\s*=\s*(.+)$/);
    if (eq) { name = eq[1].trim().replace(/^([A-Za-z])(\d)$/, '$1_$2'); rest = eq[2].trim(); }
    rest = rest.replace(/\s*\bmm\b/gi, '');
    // ISO 286 fit codes used on drawings carry IT grades 5…13 ("h9", "H13", "P9/h9"); "d3" is a symbol
    const isFit = (s: string) => /^[A-Za-z]{1,2}([5-9]|1[0-3])(\/[A-Za-z]{1,2}([5-9]|1[0-3]))?$/.test(s);
    let tol: string | undefined;
    // trailing "(…)": fit codes become the tolerance suffix, a bare symbol becomes the name
    const paren = rest.match(/^(.*?)\s*\(([^)]*)\)$/);
    if (paren) {
        const inner = paren[2].trim().split(/\s+/);
        const fits = inner.filter(isFit);
        const others = inner.filter((s) => !isFit(s));
        const symbolOnly = others.length === 1 && /^[A-Za-z][\p{No}\w]{0,2}$/u.test(others[0]) && !/^\d/.test(others[0]);
        if (fits.length && (others.length === 0 || (symbolOnly && !name))) {
            tol = fits.join(' ');
            if (others.length) name = others[0];
            rest = paren[1];
        } else if (symbolOnly && !name && !fits.length) {
            name = others[0];
            rest = paren[1];
        }
    }
    const parts = rest.split(/\s+/);
    if (!tol && parts.length > 1 && isFit(parts[parts.length - 1])) tol = parts.pop();
    const value = parts.join(' ');
    // "d₁" / "d1" → "d_1" so the kit sets a real subscript with a known width
    if (name) name = name.replace(/[₀-₉]/g, (c) => `_${c.charCodeAt(0) - 0x2080}`).replace(/^([A-Za-z])(\d)$/, '$1_$2');
    return { name, value, tol };
}

/** Parse "12 P9 (-0.018 / -0.054)" or "P9" → fit code "P9". */
export function fitCode(s: string | undefined, fallback: string): string {
    const m = s?.match(/\b([A-Za-z]{1,2}\d{1,2})\b/);
    return m ? m[1] : fallback;
}

/** Format a number for a drawing: drops trailing zeros, uses a real minus sign. */
export function fmt(v: number, maxDp = 2): string {
    const s = (+v.toFixed(maxDp)).toString();
    return s.replace('-', '−');
}
