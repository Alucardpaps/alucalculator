import { describe, it, expect } from 'vitest';
import { PDFDocument, rgb } from 'pdf-lib';
import { parseContentStream, pdfVectorSegments, extractEmbeddedJpeg } from '@/engines/cad/trace/pdfVector';
import { pdfSegmentsToDrawing } from '@/engines/cad/Aegis2DCadEngine';

const PT = 25.4 / 72;

describe('vector PDF reader (ISO 32000-1 path operators)', () => {
  it('parses m / l / re / h / S with q / cm / Q', () => {
    const segs = parseContentStream('q 2 0 0 2 10 20 cm 0 0 m 5 0 l S Q 0 0 10 4 re f 1 1 m 2 2 l h S (ignored 1 2 l) Tj');
    expect(segs[0]).toEqual({ x1: 10, y1: 20, x2: 20, y2: 20 });
    expect(segs.slice(1, 5)).toHaveLength(4); // rectangle
    expect(segs).toHaveLength(1 + 4 + 2);
  });

  it('reads the lines of a pdf-lib generated page in mm', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 300]);
    page.drawLine({ start: { x: 50, y: 50 }, end: { x: 350, y: 50 }, thickness: 1, color: rgb(0, 0, 0) });
    page.drawRectangle({ x: 100, y: 100, width: 72, height: 36, borderWidth: 1, borderColor: rgb(0, 0, 0) });
    const bytes = await doc.save();
    const res = await pdfVectorSegments(bytes);
    expect(res.widthMm).toBeCloseTo(400 * PT, 3);
    const long = res.segments.find((s) => Math.abs(s.y1 - 50 * PT) < 0.01 && Math.abs(s.y2 - 50 * PT) < 0.01);
    expect(long).toBeDefined();
    expect(Math.abs(long!.x2 - long!.x1)).toBeCloseTo(300 * PT, 2);
    // the 72 × 36 pt rectangle is 25.4 × 12.7 mm
    const xs = res.segments.filter((s) => s.y1 > 90 * PT).flatMap((s) => [s.x1, s.x2]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(25.4, 1);
    const d = pdfSegmentsToDrawing(res, { mode: 'factor', factor: 100 });
    expect(d.entities.every((e) => e.geometry.type === 'LINE')).toBe(true);
    expect(d.entities.length).toBe(res.segments.length);
  });

  it('finds an embedded JPEG stream', () => {
    const jpeg = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9];
    const enc = new TextEncoder();
    const bytes = new Uint8Array([...enc.encode('1 0 obj <</Filter /DCTDecode>> stream\n'), ...jpeg, ...enc.encode('\nendstream')]);
    expect(Array.from(extractEmbeddedJpeg(bytes)!)).toEqual(jpeg);
  });
});
