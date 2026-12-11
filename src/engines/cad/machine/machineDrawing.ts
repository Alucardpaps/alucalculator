/**
 * General arrangement drawing of a machine project: three views from the real
 * part meshes, functional dimensions, item balloons, part list, calculation
 * sheet and revision table. Tier: heuristic layout, ISO 128 views, first angle.
 */

import { bodiesOf } from '../local/localDrawing';
import { type Sheet, threeViews } from '../local/draftSheet';
import type { MachineDesign } from './machineTypes';
import { drawMachineParts } from './machinePartDrawings';
import { calcStatus } from './machineProject';

/** Ruled table with its top left corner at (x, y); returns its size. */
export function drawTable(s: Sheet, x: number, y: number, fs: number, title: string, head: string[], rows: string[][]): { w: number; h: number } {
  const pad = fs * 0.6;
  const line = fs * 1.9;
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)) * fs * 0.62 + 2 * pad);
  const w = widths.reduce((a, b) => a + b, 0);
  // AluCAD anchors text at its top left corner
  s.text(x, y + pad + fs * 1.15, title, fs * 1.15, true);
  const all = [head, ...rows];
  const h = all.length * line;
  all.forEach((r, i) => {
    let cx = x;
    const ty = y - i * line - (line - fs) / 2;
    r.forEach((cell, k) => {
      if (cell) s.text(cx + pad, ty, cell, fs, i === 0);
      cx += widths[k];
    });
    s.line(x, y - i * line, x + w, y - i * line);
  });
  s.line(x, y - h, x + w, y - h);
  let cx = x;
  for (const q of [0, ...widths]) {
    cx += q;
    s.line(cx, y, cx, y - h);
  }
  return { w, h };
}

export function drawMachineSheet(s: Sheet, d: MachineDesign): void {
  const v = threeViews(s, bodiesOf(d.parts));
  const { lo, hi, gap, sideX, fs } = v;
  const front = (p: readonly number[]) => ({ x: p[0] - lo[0], y: p[1] - lo[1] });
  const maps = {
    front,
    plan: (p: readonly number[]) => ({ x: p[0] - lo[0], y: -gap - v.Z + (hi[2] - p[2]) }),
    side: (p: readonly number[]) => ({ x: sideX + p[2] - lo[2], y: p[1] - lo[1] }),
  };
  for (const q of d.dims) {
    const [a, b] = [maps[q.view](q.a), maps[q.view](q.b)];
    if (Math.hypot(a.x - b.x, a.y - b.y) > 1) s.dim(a, b, q.row * gap * 0.22 || fs * 1.2, q.text);
  }

  // Balloons above the front view, in the order of their parts from left to right
  // Of several equal parts the one farthest from the other leaders gets the balloon.
  const places = d.bom.filter((l) => l.partId).map((l) => ({ n: l.item, at: d.parts.filter((q) => q.name === l.name).map((p) => front([p.position.x, p.position.y, p.position.z])) })).sort((a, b) => a.at.length - b.at.length);
  const taken: number[] = [];
  const tags = places.map(({ n, at }) => {
    const room = (x: number) => Math.min(Infinity, ...taken.map((q) => Math.abs(q - x)));
    const best = at.reduce((a, b) => (room(b.x) > room(a.x) ? b : a));
    taken.push(best.x);
    return { n, at: best };
  }).sort((a, b) => a.at.x - b.at.x || b.at.y - a.at.y);
  const r = fs * 1.15;
  // Long lists: parts of the upper half above the view, the others below it
  const high = tags.length > 12 ? tags.filter((t) => t.at.y >= v.Y / 2) : tags;
  let right = 0;
  for (const [list, row, k] of [[high, v.Y + gap * 0.85, -1], [tags.filter((t) => !high.includes(t)), -gap * 0.74, 1]] as const) {
    const step = Math.max(v.X / Math.max(1, list.length - 1), 2.4 * r);
    const start = v.X / 2 - (step * (list.length - 1)) / 2;
    list.forEach((t, i) => {
      const x = start + i * step;
      s.circle(x, row, 2 * r);
      s.text(x - String(t.n).length * fs * 0.31, row + fs * 0.5, String(t.n), fs);
      s.hidden(x, row + k * r, t.at.x, t.at.y);
      right = Math.max(right, x + r);
    });
  }
  const viewsRight = Math.max(sideX + v.Z, right);

  // Tables right of the views
  const tx = viewsRight + gap * 0.8;
  const top = v.Y + gap * 0.5;
  s.text(tx, top + fs * 7, d.title.tr, fs * 1.8, true);
  s.text(tx, top + fs * 4.4, d.summary.tr, fs);
  const bom = drawTable(s, tx, top, fs, 'PARÇA LİSTESİ', ['No', 'Ad.', 'Parça', 'Ölçü', 'Malzeme', 'kg'],
    d.bom.map((l) => [String(l.item), String(l.qty), l.name, l.size, l.material, l.massKg == null ? '–' : String(l.massKg)]));
  const noteY = top - bom.h - fs * 2.4;
  s.text(tx, noteY, `İmalat parçaları toplamı ${d.massKg} kg (satın alınan parçalar hariç)`, fs, true);
  const cx = tx + bom.w + gap * 0.4;
  const calc = drawTable(s, cx, top, fs, 'HESAP ÖZETİ', ['Büyüklük', 'Değer', 'Sınır', 'Durum', 'Kaynak'],
    d.calc.map((q) => [`${q.tr} ${q.symbol}`, `${q.value} ${q.unit}`, q.limit == null ? '' : `${q.limit} ${q.unit}`, calcStatus(q), q.source]));
  let y = top - calc.h - fs * 2.4;
  const notes = [`Varsayımlar: ${d.assumed.map((a) => a.tr).join('; ') || 'yok'}`, `Hesaplanmadı: ${d.notChecked.tr}`];
  for (const n of notes) {
    for (const part of wrap(n, Math.max(60, Math.floor(calc.w / (fs * 0.62))))) {
      s.text(cx, y, part, fs);
      y -= fs * 1.7;
    }
    y -= fs * 0.6;
  }
  if (d.log.length) {
    y -= fs * 2.5;
    y -= drawTable(s, cx, y, fs, 'REVİZYONLAR', ['Rev', 'Açıklama'], d.log.map((t, i) => [String.fromCharCode(65 + (i % 26)), t.length > 90 ? `${t.slice(0, 87)}...` : t])).h + fs;
  }
  y -= fs * 2.5;
  y -= drawTable(s, cx, y, fs, 'ANTET', ['Alan', 'Değer'], [
    ['Durum', 'ÖN TASARIM, mühendis onayı olmadan imalata verilmez'],
    ['Ölçü / izdüşüm', 'mm, birinci açı (ISO 128)'],
    ['Genel tolerans', 'kaynaklı ölçüler ISO 13920-B, işlenmiş ölçüler ISO 2768-m'],
    ['Çizen / Kontrol / Onay', ''],
  ]).h;
  drawMachineParts(s, d, tx, Math.min(noteY, y) - fs * 6, fs, cx + calc.w - tx);
}

function wrap(text: string, width: number): string[] {
  const out: string[] = [''];
  for (const w of text.split(' ')) {
    if (out[out.length - 1].length + w.length + 1 > width && out[out.length - 1]) out.push('');
    out[out.length - 1] += (out[out.length - 1] ? ' ' : '') + w;
  }
  return out;
}
