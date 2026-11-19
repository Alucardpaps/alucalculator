/**
 * Shared look for VR panels, drawn on Canvas 2D: dark glass-like gradient (opaque — no blur),
 * a thin bright edge and cyan corner brackets. Colours are texture colours (3D material exception).
 */

import { XR_UI } from './XrCanvasUi';

export function drawFrame(g: CanvasRenderingContext2D, w: number, h: number, lit = false, radiusFrac = 0.035) {
  const r = Math.min(w, h) * radiusFrac * 4;
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, lit ? '#16303a' : '#141c24');
  grad.addColorStop(1, lit ? '#0d1a21' : '#0c1117');
  g.beginPath();
  g.moveTo(r, 0);
  g.arcTo(w, 0, w, h, r);
  g.arcTo(w, h, 0, h, r);
  g.arcTo(0, h, 0, 0, r);
  g.arcTo(0, 0, w, 0, r);
  g.closePath();
  g.fillStyle = grad;
  g.fill();
  // thin bright edge
  const lw = Math.max(2, Math.min(w, h) * 0.008);
  g.lineWidth = lw;
  g.strokeStyle = lit ? 'rgba(34,211,238,0.9)' : 'rgba(120,200,220,0.35)';
  g.stroke();
  // top highlight line
  g.beginPath();
  g.moveTo(r, lw * 2);
  g.lineTo(w - r, lw * 2);
  g.strokeStyle = 'rgba(255,255,255,0.08)';
  g.lineWidth = lw;
  g.stroke();
  // corner brackets
  const L = Math.min(w, h) * 0.12;
  const m = lw * 2.5;
  g.strokeStyle = XR_UI.cyan;
  g.lineWidth = lw * 1.8;
  g.lineCap = 'square';
  g.beginPath();
  g.moveTo(m, m + L); g.lineTo(m, m); g.lineTo(m + L, m);
  g.moveTo(w - m - L, m); g.lineTo(w - m, m); g.lineTo(w - m, m + L);
  g.moveTo(m, h - m - L); g.lineTo(m, h - m); g.lineTo(m + L, h - m);
  g.moveTo(w - m - L, h - m); g.lineTo(w - m, h - m); g.lineTo(w - m, h - m - L);
  g.stroke();
}
