import { describe, it, expect } from 'vitest';
import { traceBinary, traceImage, rotateBinary, estimateSkew, fitCircle, type BinaryImage, type TracedLine } from '@/engines/cad/trace/lineTracer';
import { traceToEntities } from '@/engines/cad/trace/traceToEntities';

/** Synthetic floor-plan raster: walls (filled rects), a thin line, a hole circle, a door swing arc. */
function synthPlan(): BinaryImage {
  const w = 420, h = 320;
  const data = new Uint8Array(w * h);
  const fill = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[y * w + x] = 1;
  };
  // outer walls 8 px thick: outline 40..380 × 40..280
  fill(40, 40, 380, 48);
  fill(40, 272, 380, 280);
  fill(40, 40, 48, 280);
  fill(372, 40, 380, 280);
  // interior wall 5 px at x = 200..205 with a door gap y = 150..190
  fill(200, 48, 205, 150);
  fill(200, 190, 205, 272);
  // thin 1 px line (furniture / dimension) y = 230, x = 70..170
  fill(70, 230, 170, 231);
  // circle r = 22 at (290, 120), ~1.5 px stroke
  for (let a = 0; a < 2 * Math.PI; a += 0.002) {
    const x = Math.round(290 + 22 * Math.cos(a)), y = Math.round(120 + 22 * Math.sin(a));
    data[y * w + x] = 1;
  }
  // door swing: quarter arc centre (205, 190) radius 40, from the leaf (down? up) — angles −90°…0° image space
  for (let a = -Math.PI / 2 + 0.05; a < -0.05; a += 0.002) {
    const x = Math.round(205 + 40 * Math.cos(a)), y = Math.round(190 + 40 * Math.sin(a));
    data[y * w + x] = 1;
  }
  return { width: w, height: h, data };
}

const near = (lines: TracedLine[], x1: number, y1: number, x2: number, y2: number, tol: number) =>
  lines.some((l) => {
    const d1 = Math.hypot(l.x1 - x1, l.y1 - y1) + Math.hypot(l.x2 - x2, l.y2 - y2);
    const d2 = Math.hypot(l.x1 - x2, l.y1 - y2) + Math.hypot(l.x2 - x1, l.y2 - y1);
    return Math.min(d1, d2) <= 2 * tol;
  });

describe('raster line tracer', () => {
  it('traces wall faces as double lines and keeps the door gap open', () => {
    const r = traceBinary(synthPlan(), { deskew: false });
    // outer faces of the outer wall
    expect(near(r.lines, 40, 40, 380, 40, 2)).toBe(true);
    expect(near(r.lines, 40, 280, 380, 280, 2)).toBe(true);
    expect(near(r.lines, 40, 40, 40, 280, 2)).toBe(true);
    // inner face of the top wall runs between the inner faces of the side walls
    expect(near(r.lines, 48, 48, 200, 48, 2)).toBe(true); // inner face stops at the T-junction
    expect(near(r.lines, 205, 48, 372, 48, 2)).toBe(true);
    // interior wall faces stop at the door gap (y = 150 … 190)
    expect(near(r.lines, 200, 48, 200, 150, 3)).toBe(true);
    expect(near(r.lines, 205, 190, 205, 272, 3)).toBe(true);
    const crossingGap = r.lines.some((l) => l.x1 === l.x2 && Math.abs(l.x1 - 200) <= 1 && Math.min(l.y1, l.y2) < 160 && Math.max(l.y1, l.y2) > 180);
    expect(crossingGap).toBe(false);
    // thin line → single centre line
    expect(near(r.lines, 70, 230.5, 170, 230.5, 2)).toBe(true);
  });

  it('fits the hole as a circle and the door swing as an arc', () => {
    const r = traceBinary(synthPlan(), { deskew: false });
    const c = r.circles.find((k) => Math.hypot(k.cx - 290, k.cy - 120) < 2);
    expect(c).toBeDefined();
    expect(Math.abs(c!.r - 22)).toBeLessThan(1.5);
    const a = r.arcs.find((k) => Math.hypot(k.cx - 205, k.cy - 190) < 3);
    expect(a).toBeDefined();
    expect(Math.abs(a!.r - 40)).toBeLessThan(2);
    const sweep = a!.a1 - a!.a0;
    expect(sweep).toBeGreaterThan(Math.PI / 2 - 0.3);
    expect(sweep).toBeLessThan(Math.PI / 2 + 0.3);
  });

  it('deskews a rotated scan and round-trips the walls within 8 px', () => {
    const src = synthPlan();
    const rotated = rotateBinary(src, -3); // scan tilted by 3°
    const skew = estimateSkew(rotated);
    expect(Math.abs(Math.abs(skew) - 3)).toBeLessThan(0.3);
    const r = traceBinary(rotated);
    expect(near(r.lines, 40, 40, 380, 40, 8)).toBe(true);
    expect(near(r.lines, 40, 40, 40, 280, 8)).toBe(true);
    expect(near(r.lines, 372, 48, 372, 272, 8)).toBe(true);
    // all traced wall lines are orthogonal after deskew
    const long = r.lines.filter((l) => Math.hypot(l.x2 - l.x1, l.y2 - l.y1) > 60);
    expect(long.every((l) => l.x1 === l.x2 || l.y1 === l.y2)).toBe(true);
  });

  it('handles an RGBA image with dark background (auto invert)', () => {
    const b = synthPlan();
    const rgba = new Uint8ClampedArray(b.width * b.height * 4);
    for (let i = 0; i < b.data.length; i++) {
      const v = b.data[i] ? 230 : 20; // light lines on dark paper
      rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }
    const r = traceImage(rgba, b.width, b.height, { deskew: false });
    expect(r.inverted).toBe(true);
    expect(near(r.lines, 40, 40, 380, 40, 2)).toBe(true);
  });

  it('fits an exact circle', () => {
    const xs: number[] = [], ys: number[] = [];
    for (let i = 0; i < 50; i++) {
      xs.push(10 + 5 * Math.cos(i / 8));
      ys.push(-3 + 5 * Math.sin(i / 8));
    }
    const f = fitCircle(xs, ys)!;
    expect(f.cx).toBeCloseTo(10, 6);
    expect(f.cy).toBeCloseTo(-3, 6);
    expect(f.r).toBeCloseTo(5, 6);
  });

  it('converts to mm with Y up and a known overall width', () => {
    const r = traceBinary(synthPlan(), { deskew: false });
    const ents = traceToEntities(r, { mode: 'overallWidth', mm: 17000 });
    const lines = ents.filter((e) => e.geometry.type === 'LINE');
    let x0 = Infinity, x1 = -Infinity;
    for (const e of lines) {
      const g = e.geometry as any;
      x0 = Math.min(x0, g.start.x, g.end.x);
      x1 = Math.max(x1, g.start.x, g.end.x);
    }
    expect(x1 - x0).toBeCloseTo(17000, 0);
    // the image's top wall (y = 40 px) is above its bottom wall (y = 280 px) in drawing space
    const s = 17000 / 340;
    const top = lines.find((e) => Math.abs((e.geometry as any).start.y - (320 - 40) * s) < 1);
    expect(top).toBeDefined();
    expect(ents.some((e) => e.geometry.type === 'ARC')).toBe(true);
  });
});
