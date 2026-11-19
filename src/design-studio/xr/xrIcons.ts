/**
 * Line icons drawn with Canvas 2D paths (no icon font, no image files: nothing is fetched).
 * Drawn on a 24-unit grid, scaled to `size` px, stroked in the given colour.
 */

export type XrIcon =
  | 'modules' | 'tools' | 'undo' | 'redo' | 'hub' | 'studio' | 'ai' | 'project' | 'settings' | 'mr' | 'vr' | 'exit'
  | 'help' | 'grab' | 'measure' | 'angle' | 'section' | 'explode' | 'add' | 'material' | 'delete' | 'deselect'
  | 'snap' | 'scale' | 'save' | 'open' | 'camera' | 'back' | 'calc' | 'draft' | 'teleport' | 'palette' | 'pinch' | 'poke'
  | 'stick' | 'trigger' | 'grip' | 'button';

type G = CanvasRenderingContext2D;

const P: Record<XrIcon, (g: G) => void> = {
  modules: (g) => { for (const [x, y] of [[3, 3], [13, 3], [3, 13], [13, 13]]) g.rect(x, y, 8, 8); },
  tools: (g) => { g.moveTo(4, 20); g.lineTo(13, 11); g.arc(16, 8, 4.5, 2.4, 0.9 + Math.PI * 2 - 0.2); g.moveTo(14, 4); g.lineTo(19, 9); },
  undo: (g) => { g.moveTo(8, 5); g.lineTo(3, 10); g.lineTo(8, 15); g.moveTo(3, 10); g.lineTo(14, 10); g.arc(14, 15, 5, -Math.PI / 2, Math.PI / 2); g.lineTo(9, 20); },
  redo: (g) => { g.moveTo(16, 5); g.lineTo(21, 10); g.lineTo(16, 15); g.moveTo(21, 10); g.lineTo(10, 10); g.arc(10, 15, 5, -Math.PI / 2, Math.PI / 2, true); g.lineTo(15, 20); },
  hub: (g) => { g.moveTo(3, 11); g.lineTo(12, 3); g.lineTo(21, 11); g.moveTo(5, 9); g.lineTo(5, 21); g.lineTo(19, 21); g.lineTo(19, 9); g.moveTo(10, 21); g.lineTo(10, 14); g.lineTo(14, 14); g.lineTo(14, 21); },
  studio: (g) => { g.moveTo(12, 2); g.lineTo(21, 7); g.lineTo(21, 17); g.lineTo(12, 22); g.lineTo(3, 17); g.lineTo(3, 7); g.closePath(); g.moveTo(3, 7); g.lineTo(12, 12); g.lineTo(21, 7); g.moveTo(12, 12); g.lineTo(12, 22); },
  ai: (g) => { g.moveTo(12, 2); g.lineTo(14, 10); g.lineTo(22, 12); g.lineTo(14, 14); g.lineTo(12, 22); g.lineTo(10, 14); g.lineTo(2, 12); g.lineTo(10, 10); g.closePath(); },
  project: (g) => { g.moveTo(2, 6); g.lineTo(9, 6); g.lineTo(11, 8); g.lineTo(22, 8); g.lineTo(22, 20); g.lineTo(2, 20); g.closePath(); },
  settings: (g) => {
    g.moveTo(17, 12); g.arc(12, 12, 5, 0, Math.PI * 2);
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; g.moveTo(12 + Math.cos(a) * 7, 12 + Math.sin(a) * 7); g.lineTo(12 + Math.cos(a) * 10, 12 + Math.sin(a) * 10); }
  },
  mr: (g) => { g.moveTo(2, 12); g.quadraticCurveTo(12, 2, 22, 12); g.quadraticCurveTo(12, 22, 2, 12); g.moveTo(15, 12); g.arc(12, 12, 3, 0, Math.PI * 2); },
  vr: (g) => { g.moveTo(2, 8); g.lineTo(22, 8); g.lineTo(22, 17); g.lineTo(15, 17); g.lineTo(12, 14); g.lineTo(9, 17); g.lineTo(2, 17); g.closePath(); },
  exit: (g) => { g.moveTo(14, 3); g.lineTo(4, 3); g.lineTo(4, 21); g.lineTo(14, 21); g.moveTo(10, 12); g.lineTo(21, 12); g.moveTo(17, 8); g.lineTo(21, 12); g.lineTo(17, 16); },
  help: (g) => { g.moveTo(22, 12); g.arc(12, 12, 10, 0, Math.PI * 2); g.moveTo(8.5, 9); g.arc(12, 9, 3.5, Math.PI, Math.PI * 2.4); g.lineTo(12, 15); g.moveTo(12, 18); g.lineTo(12, 18.5); },
  grab: (g) => { g.moveTo(6, 13); g.lineTo(6, 6); g.moveTo(10, 12); g.lineTo(10, 4); g.moveTo(14, 12); g.lineTo(14, 5); g.moveTo(18, 13); g.lineTo(18, 8); g.moveTo(6, 13); g.quadraticCurveTo(6, 22, 12, 22); g.quadraticCurveTo(18, 22, 18, 13); },
  measure: (g) => { g.rect(2, 8, 20, 8); for (const x of [6, 10, 14, 18]) { g.moveTo(x, 8); g.lineTo(x, x % 8 === 2 ? 13 : 11); } },
  angle: (g) => { g.moveTo(3, 20); g.lineTo(21, 20); g.moveTo(3, 20); g.lineTo(17, 5); g.moveTo(11, 20); g.arc(3, 20, 8, 0, -0.82, true); },
  section: (g) => { g.rect(3, 6, 12, 12); g.moveTo(9, 3); g.lineTo(21, 9); g.lineTo(21, 21); g.lineTo(9, 15); g.closePath(); },
  explode: (g) => { g.rect(9, 9, 6, 6); for (const [x, y, dx, dy] of [[3, 3, 1, 1], [21, 3, -1, 1], [3, 21, 1, -1], [21, 21, -1, -1]]) { g.moveTo(x, y); g.lineTo(x + dx * 4, y + dy * 4); } },
  add: (g) => { g.moveTo(12, 4); g.lineTo(12, 20); g.moveTo(4, 12); g.lineTo(20, 12); },
  material: (g) => { g.moveTo(21, 12); g.arc(12, 12, 9, 0, Math.PI * 2); g.moveTo(12, 3); g.quadraticCurveTo(4, 12, 12, 21); },
  delete: (g) => { g.moveTo(3, 6); g.lineTo(21, 6); g.moveTo(9, 6); g.lineTo(9, 3); g.lineTo(15, 3); g.lineTo(15, 6); g.moveTo(5, 6); g.lineTo(6, 21); g.lineTo(18, 21); g.lineTo(19, 6); },
  deselect: (g) => { g.rect(3, 3, 18, 18); g.moveTo(8, 8); g.lineTo(16, 16); g.moveTo(16, 8); g.lineTo(8, 16); },
  snap: (g) => { g.moveTo(4, 4); g.lineTo(4, 20); g.lineTo(20, 20); for (const v of [8, 12, 16]) { g.moveTo(v, 20); g.lineTo(v, 17); g.moveTo(4, v); g.lineTo(7, v); } },
  scale: (g) => { g.rect(3, 13, 8, 8); g.rect(9, 3, 12, 12); },
  save: (g) => { g.moveTo(3, 3); g.lineTo(18, 3); g.lineTo(21, 6); g.lineTo(21, 21); g.lineTo(3, 21); g.closePath(); g.rect(7, 3, 9, 6); g.rect(7, 13, 10, 8); },
  open: (g) => { g.moveTo(2, 20); g.lineTo(2, 5); g.lineTo(9, 5); g.lineTo(11, 7); g.lineTo(19, 7); g.lineTo(19, 10); g.moveTo(2, 20); g.lineTo(6, 10); g.lineTo(22, 10); g.lineTo(18, 20); g.closePath(); },
  camera: (g) => { g.moveTo(2, 7); g.lineTo(7, 7); g.lineTo(9, 4); g.lineTo(15, 4); g.lineTo(17, 7); g.lineTo(22, 7); g.lineTo(22, 20); g.lineTo(2, 20); g.closePath(); g.moveTo(16, 13); g.arc(12, 13, 4, 0, Math.PI * 2); },
  back: (g) => { g.moveTo(14, 4); g.lineTo(6, 12); g.lineTo(14, 20); },
  calc: (g) => { g.rect(5, 2, 14, 20); g.rect(8, 5, 8, 4); for (const y of [12, 15, 18]) for (const x of [9, 12, 15]) { g.moveTo(x, y); g.lineTo(x + 0.5, y); } },
  draft: (g) => { g.moveTo(3, 21); g.lineTo(6, 14); g.lineTo(17, 3); g.lineTo(21, 7); g.lineTo(10, 18); g.closePath(); g.moveTo(6, 14); g.lineTo(10, 18); },
  teleport: (g) => { g.moveTo(4, 18); g.quadraticCurveTo(10, 2, 18, 15); g.moveTo(14, 18); g.ellipse(18, 18, 4, 2, 0, 0, Math.PI * 2); },
  palette: (g) => { g.moveTo(21, 12); g.arc(12, 12, 9, 0, Math.PI * 2); g.moveTo(15, 12); g.arc(12, 12, 3, 0, Math.PI * 2); for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3; g.moveTo(12 + Math.cos(a) * 3, 12 + Math.sin(a) * 3); g.lineTo(12 + Math.cos(a) * 9, 12 + Math.sin(a) * 9); } },
  pinch: (g) => { g.moveTo(6, 21); g.quadraticCurveTo(4, 12, 10, 8); g.lineTo(13, 11); g.moveTo(10, 8); g.quadraticCurveTo(14, 2, 18, 6); g.lineTo(13, 11); g.moveTo(18, 6); g.lineTo(20, 14); g.quadraticCurveTo(19, 21, 12, 21); },
  poke: (g) => { g.moveTo(10, 3); g.lineTo(10, 14); g.moveTo(10, 3); g.lineTo(13, 3); g.lineTo(13, 12); g.moveTo(13, 9); g.lineTo(19, 10); g.lineTo(19, 17); g.quadraticCurveTo(18, 22, 12, 22); g.quadraticCurveTo(6, 21, 5, 14); g.lineTo(10, 14); },
  stick: (g) => { g.moveTo(17, 12); g.arc(12, 12, 5, 0, Math.PI * 2); for (const [x, y] of [[12, 2], [12, 22], [2, 12], [22, 12]]) { g.moveTo(12, 12); g.moveTo(x, y); g.lineTo(x + (12 - x) * 0.25, y + (12 - y) * 0.25); } },
  trigger: (g) => { g.moveTo(8, 4); g.lineTo(16, 4); g.quadraticCurveTo(20, 4, 18, 12); g.lineTo(14, 20); g.lineTo(10, 20); g.lineTo(8, 12); g.closePath(); g.moveTo(9, 9); g.lineTo(15, 9); },
  grip: (g) => { g.rect(7, 3, 10, 18); g.moveTo(7, 9); g.lineTo(17, 9); g.moveTo(7, 13); g.lineTo(17, 13); },
  button: (g) => { g.moveTo(20, 12); g.arc(12, 12, 8, 0, Math.PI * 2); g.moveTo(15, 12); g.arc(12, 12, 3, 0, Math.PI * 2); },
};

/** Draws icon `id` centred at (cx, cy), `size` px tall. */
export function drawIcon(g: G, id: XrIcon, cx: number, cy: number, size: number, color: string, lineWidth = 2) {
  const s = size / 24;
  g.save();
  g.translate(cx - size / 2, cy - size / 2);
  g.scale(s, s);
  g.beginPath();
  P[id](g);
  g.strokeStyle = color;
  g.lineWidth = lineWidth;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.stroke();
  g.restore();
}
