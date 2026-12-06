/**
 * VR legend icons, drawn with Canvas 2D paths (no icon font, no image files: nothing is fetched).
 *
 * One set, one rule book — like legends engraved on a control panel:
 * - 24-unit grid, live area 3…21 (a 3-unit margin all round), key lines on whole or half units;
 * - one stroke width (XR_ICON_STROKE grid units), round caps and round joins everywhere;
 * - outlines only (no fills), no perspective tricks beyond a plain isometric cube.
 */

export type XrIcon =
  | 'modules' | 'tools' | 'undo' | 'redo' | 'hub' | 'studio' | 'ai' | 'project' | 'settings' | 'mr' | 'vr' | 'exit'
  | 'help' | 'grab' | 'measure' | 'angle' | 'section' | 'explode' | 'add' | 'material' | 'delete' | 'deselect'
  | 'snap' | 'scale' | 'save' | 'open' | 'camera' | 'back' | 'calc' | 'draft' | 'teleport' | 'palette' | 'pinch' | 'poke'
  | 'stick' | 'trigger' | 'grip' | 'button'
  | 'desktop' | 'check' | 'cross' | 'minus' | 'prev' | 'next' | 'backspace';

/** Stroke width of every icon, in grid units (1.75 / 24 of the icon size). */
export const XR_ICON_STROKE = 1.75;

type G = CanvasRenderingContext2D;
const TAU = Math.PI * 2;

/** Circle as its own sub-path (moveTo first, so it never joins the previous segment). */
function circle(g: G, cx: number, cy: number, r: number) {
  g.moveTo(cx + r, cy);
  g.arc(cx, cy, r, 0, TAU);
}

function poly(g: G, pts: number[], close = false) {
  g.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
  if (close) g.closePath();
}

const P: Record<XrIcon, (g: G) => void> = {
  modules: (g) => {
    for (const [x, y] of [[3.5, 3.5], [13, 3.5], [3.5, 13], [13, 13]]) g.rect(x, y, 7.5, 7.5);
  },
  tools: (g) => {
    // open-ended spanner: head ring with a square jaw facing up-right, handle down-left
    const d2r = Math.PI / 180;
    const at = (r: number, deg: number): [number, number] => [15 + Math.cos(deg * d2r) * r, 9 + Math.sin(deg * d2r) * r];
    const [sx, sy] = at(5, 340);
    g.moveTo(sx, sy);
    g.arc(15, 9, 5, 340 * d2r, 650 * d2r);
    poly(g, [...at(5, 290), ...at(2, 290), ...at(2, 340), sx, sy]);
    poly(g, [4.5, 19.5, ...at(5, 135)]);
  },
  undo: (g) => {
    poly(g, [8.5, 4.5, 4, 9, 8.5, 13.5]);
    g.moveTo(4, 9);
    g.lineTo(14.5, 9);
    g.arc(14.5, 14.25, 5.25, -Math.PI / 2, Math.PI / 2);
    g.lineTo(8, 19.5);
  },
  redo: (g) => {
    poly(g, [15.5, 4.5, 20, 9, 15.5, 13.5]);
    g.moveTo(20, 9);
    g.lineTo(9.5, 9);
    g.arc(9.5, 14.25, 5.25, -Math.PI / 2, Math.PI / 2, true);
    g.lineTo(16, 19.5);
  },
  hub: (g) => {
    poly(g, [3, 11.5, 12, 4, 21, 11.5]);
    poly(g, [5.5, 9.5, 5.5, 20, 18.5, 20, 18.5, 9.5]);
    poly(g, [10, 20, 10, 14.5, 14, 14.5, 14, 20]);
  },
  studio: (g) => {
    poly(g, [12, 3, 20, 7.5, 20, 16.5, 12, 21, 4, 16.5, 4, 7.5], true);
    poly(g, [4, 7.5, 12, 12, 20, 7.5]);
    poly(g, [12, 12, 12, 21]);
  },
  ai: (g) => {
    // processor: die, core and pins (an engineered legend, not a sparkle)
    g.rect(7, 7, 10, 10);
    g.rect(10, 10, 4, 4);
    for (const i of [9.5, 12, 14.5]) {
      poly(g, [i, 7, i, 4]);
      poly(g, [i, 17, i, 20]);
      poly(g, [7, i, 4, i]);
      poly(g, [17, i, 20, i]);
    }
  },
  project: (g) => {
    poly(g, [3, 6, 9.5, 6, 11.5, 8, 21, 8, 21, 19, 3, 19], true);
    poly(g, [3, 11, 21, 11]);
  },
  settings: (g) => {
    // 8-tooth gear outline + bore
    const n = 8;
    const step = TAU / n;
    const ro = 9;
    const ri = 6.8;
    for (let k = 0; k < n; k++) {
      const a = k * step - Math.PI / 2;
      const pts: [number, number][] = [
        [ri, a - 0.32 * step],
        [ro, a - 0.17 * step],
        [ro, a + 0.17 * step],
        [ri, a + 0.32 * step],
      ];
      pts.forEach(([r, t], i) => {
        const x = 12 + Math.cos(t) * r;
        const y = 12 + Math.sin(t) * r;
        if (k === 0 && i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
    }
    g.closePath();
    circle(g, 12, 12, 2.75);
  },
  mr: (g) => {
    g.moveTo(3, 12);
    g.quadraticCurveTo(12, 3, 21, 12);
    g.quadraticCurveTo(12, 21, 3, 12);
    circle(g, 12, 12, 3);
  },
  vr: (g) => {
    poly(g, [3, 8, 21, 8, 21, 17, 15, 17, 12, 14, 9, 17, 3, 17], true);
  },
  exit: (g) => {
    poly(g, [13.5, 3.5, 4.5, 3.5, 4.5, 20.5, 13.5, 20.5]);
    poly(g, [10, 12, 20.5, 12]);
    poly(g, [16.5, 8, 20.5, 12, 16.5, 16]);
  },
  help: (g) => {
    circle(g, 12, 12, 9);
    g.moveTo(9, 9.75);
    g.arc(12, 9.75, 3, Math.PI, TAU + 0.65);
    g.lineTo(12, 14);
    g.moveTo(12, 17.25);
    g.lineTo(12, 17.3);
  },
  grab: (g) => {
    for (const [x, top] of [[6.5, 8], [10, 4.5], [13.5, 5], [17, 8]] as const) poly(g, [x, 13, x, top]);
    g.moveTo(6.5, 13);
    g.quadraticCurveTo(6.5, 20.5, 12, 20.5);
    g.quadraticCurveTo(17, 20.5, 17, 13);
  },
  measure: (g) => {
    g.rect(3, 8, 18, 8);
    for (const [x, len] of [[6.5, 3], [10, 4.5], [13.5, 3], [17, 4.5]] as const) poly(g, [x, 8, x, 8 + len]);
  },
  angle: (g) => {
    poly(g, [3.5, 20, 20.5, 20]);
    poly(g, [3.5, 20, 16.5, 5]);
    g.moveTo(11.5, 20);
    g.arc(3.5, 20, 8, 0, -0.856, true);
  },
  section: (g) => {
    g.rect(3.5, 7, 11, 11);
    poly(g, [9, 3.5, 20.5, 9, 20.5, 20.5, 9, 15], true);
  },
  explode: (g) => {
    g.rect(9, 9, 6, 6);
    for (const [x, y, dx, dy] of [[3.5, 3.5, 1, 1], [20.5, 3.5, -1, 1], [3.5, 20.5, 1, -1], [20.5, 20.5, -1, -1]]) {
      poly(g, [x, y, x + dx * 3.5, y + dy * 3.5]);
      poly(g, [x, y, x + dx * 2, y]);
      poly(g, [x, y, x, y + dy * 2]);
    }
  },
  add: (g) => {
    poly(g, [12, 4.5, 12, 19.5]);
    poly(g, [4.5, 12, 19.5, 12]);
  },
  material: (g) => {
    circle(g, 12, 12, 8.5);
    g.moveTo(12, 3.5);
    g.quadraticCurveTo(5, 12, 12, 20.5);
    poly(g, [3.5, 12, 20.5, 12]);
  },
  delete: (g) => {
    poly(g, [3.5, 6.5, 20.5, 6.5]);
    poly(g, [9, 6.5, 9, 3.5, 15, 3.5, 15, 6.5]);
    poly(g, [5.5, 6.5, 6.5, 20.5, 17.5, 20.5, 18.5, 6.5]);
    poly(g, [10, 10.5, 10, 16.5]);
    poly(g, [14, 10.5, 14, 16.5]);
  },
  deselect: (g) => {
    g.rect(3.5, 3.5, 17, 17);
    poly(g, [8.5, 8.5, 15.5, 15.5]);
    poly(g, [15.5, 8.5, 8.5, 15.5]);
  },
  snap: (g) => {
    poly(g, [4, 4, 4, 20, 20, 20]);
    for (const v of [8, 12, 16]) {
      poly(g, [v, 20, v, 17]);
      poly(g, [4, v, 7, v]);
    }
    circle(g, 14, 10, 1.5);
  },
  scale: (g) => {
    g.rect(3.5, 13, 7.5, 7.5);
    g.rect(9, 3.5, 11.5, 11.5);
  },
  save: (g) => {
    poly(g, [3.5, 3.5, 17.5, 3.5, 20.5, 6.5, 20.5, 20.5, 3.5, 20.5], true);
    g.rect(7.5, 3.5, 8, 5);
    g.rect(7, 13, 10, 7.5);
  },
  open: (g) => {
    poly(g, [3, 19.5, 3, 5, 9, 5, 11, 7, 18.5, 7, 18.5, 10]);
    poly(g, [3, 19.5, 6.5, 10, 21.5, 10, 18, 19.5], true);
  },
  camera: (g) => {
    poly(g, [3, 7.5, 7.5, 7.5, 9.5, 4.5, 14.5, 4.5, 16.5, 7.5, 21, 7.5, 21, 19.5, 3, 19.5], true);
    circle(g, 12, 13.25, 3.75);
  },
  back: (g) => {
    poly(g, [14.5, 4.5, 7, 12, 14.5, 19.5]);
  },
  calc: (g) => {
    g.rect(5.5, 3, 13, 18);
    g.rect(8.5, 6, 7, 3.5);
    for (const y of [13, 16.5]) for (const x of [9, 12, 15]) poly(g, [x, y, x + 0.05, y]);
  },
  draft: (g) => {
    poly(g, [3.5, 20.5, 6, 14, 16.5, 3.5, 20.5, 7.5, 10, 18], true);
    poly(g, [6, 14, 10, 18]);
    poly(g, [14, 6, 18, 10]);
  },
  teleport: (g) => {
    g.moveTo(4, 18.5);
    g.quadraticCurveTo(9.5, 2.5, 18, 15);
    g.moveTo(22, 18.5);
    g.ellipse(18, 18.5, 4, 1.75, 0, 0, TAU);
  },
  palette: (g) => {
    circle(g, 12, 12, 9);
    circle(g, 12, 12, 3);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 - Math.PI / 2;
      poly(g, [12 + Math.cos(a) * 3, 12 + Math.sin(a) * 3, 12 + Math.cos(a) * 9, 12 + Math.sin(a) * 9]);
    }
  },
  pinch: (g) => {
    g.moveTo(6.5, 20.5);
    g.quadraticCurveTo(4.5, 12.5, 10, 8.5);
    g.lineTo(13, 11.5);
    g.moveTo(10, 8.5);
    g.quadraticCurveTo(14, 3, 18, 6.5);
    g.lineTo(13, 11.5);
    g.moveTo(18, 6.5);
    g.lineTo(19.5, 14);
    g.quadraticCurveTo(19, 20.5, 12.5, 20.5);
  },
  poke: (g) => {
    poly(g, [10, 3.5, 10, 14]);
    poly(g, [10, 3.5, 13, 3.5, 13, 12]);
    poly(g, [13, 9, 19, 10, 19, 16.5]);
    g.quadraticCurveTo(18.5, 20.5, 12.5, 20.5);
    g.quadraticCurveTo(6.5, 20.5, 5.5, 14);
    g.lineTo(10, 14);
  },
  stick: (g) => {
    circle(g, 12, 12, 4.5);
    poly(g, [12, 3.5, 10.5, 5, 13.5, 5], true);
    poly(g, [12, 20.5, 10.5, 19, 13.5, 19], true);
    poly(g, [3.5, 12, 5, 10.5, 5, 13.5], true);
    poly(g, [20.5, 12, 19, 10.5, 19, 13.5], true);
  },
  trigger: (g) => {
    poly(g, [8, 4, 15.5, 4]);
    g.quadraticCurveTo(19.5, 4, 18, 11.5);
    poly(g, [18, 11.5, 14.5, 20, 10, 20, 8, 11.5], false);
    g.lineTo(8, 4);
    poly(g, [9, 8.5, 15.5, 8.5]);
  },
  grip: (g) => {
    g.rect(7, 3.5, 10, 17);
    poly(g, [7, 9.5, 17, 9.5]);
    poly(g, [7, 14.5, 17, 14.5]);
  },
  button: (g) => {
    circle(g, 12, 12, 8);
    circle(g, 12, 12, 3);
  },
  desktop: (g) => {
    g.rect(3.5, 4.5, 17, 11.5);
    poly(g, [12, 16, 12, 19.5]);
    poly(g, [8, 19.5, 16, 19.5]);
  },
  check: (g) => {
    poly(g, [4.5, 12.5, 9.5, 17.5, 19.5, 6.5]);
  },
  cross: (g) => {
    poly(g, [6, 6, 18, 18]);
    poly(g, [18, 6, 6, 18]);
  },
  minus: (g) => {
    poly(g, [4.5, 12, 19.5, 12]);
  },
  prev: (g) => {
    poly(g, [15, 4.5, 7.5, 12, 15, 19.5]);
  },
  next: (g) => {
    poly(g, [9, 4.5, 16.5, 12, 9, 19.5]);
  },
  backspace: (g) => {
    poly(g, [8.5, 5.5, 20.5, 5.5, 20.5, 18.5, 8.5, 18.5, 3, 12], true);
    poly(g, [11.5, 9, 17, 15]);
    poly(g, [17, 9, 11.5, 15]);
  },
};

/** All icon ids (for tests and pickers). */
export const XR_ICONS = Object.keys(P) as XrIcon[];

/**
 * Draws icon `id` centred at (cx, cy), `size` px square, in `color`. The stroke is always
 * XR_ICON_STROKE grid units (never thinner than 2 texture px); the old `lineWidth` argument is
 * accepted for compatibility and ignored, so every legend in the room has the same weight.
 */
export function drawIcon(g: G, id: XrIcon, cx: number, cy: number, size: number, color: string, _lineWidth?: number) {
  void _lineWidth;
  const s = size / 24;
  g.save();
  g.translate(cx - size / 2, cy - size / 2);
  g.scale(s, s);
  g.beginPath();
  P[id](g);
  g.strokeStyle = color;
  g.lineWidth = Math.max(XR_ICON_STROKE, 2 / s);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.stroke();
  g.restore();
}
