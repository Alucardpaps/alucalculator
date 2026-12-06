import { describe, it, expect } from 'vitest';
import { readJpegOrientation, orientationSwapsAxes, isHeic, fitWithin, needsReencode, MAX_IMAGE_SIDE } from '@/engines/cad/trace/imagePrep';
import { PHOTO_PROMPT } from '@/engines/cad/archPlan';

/** Minimal JPEG: SOI, optional APP0, APP1/Exif with one IFD0 entry (Orientation), then SOS. */
function jpeg(orientation: number | null, littleEndian = true, withApp0 = true): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  if (withApp0) out.push(0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0);
  if (orientation !== null) {
    const u16 = (v: number) => (littleEndian ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]);
    const u32 = (v: number) => (littleEndian ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24] : [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]);
    const tiff = [...(littleEndian ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0, ...u32(0)];
    const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const len = payload.length + 2;
    out.push(0xff, 0xe1, len >> 8, len & 0xff, ...payload);
  }
  out.push(0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9);
  return new Uint8Array(out);
}

describe('camera image preparation', () => {
  it('reads the EXIF orientation in both byte orders, after an APP0 segment', () => {
    expect(readJpegOrientation(jpeg(6))).toBe(6);
    expect(readJpegOrientation(jpeg(8, false))).toBe(8);
    expect(readJpegOrientation(jpeg(3, true, false))).toBe(3);
    expect(readJpegOrientation(jpeg(null))).toBe(1);
    expect(readJpegOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(1); // PNG
    expect(readJpegOrientation(jpeg(6).subarray(0, 30))).toBe(1); // truncated
    expect(orientationSwapsAxes(6)).toBe(true);
    expect(orientationSwapsAxes(3)).toBe(false);
  });

  it('recognises iPhone HEIC by type, name or ftyp brand', () => {
    const ftyp = (brand: string) => new Uint8Array([0, 0, 0, 24, ...[...'ftyp'].map((c) => c.charCodeAt(0)), ...[...brand].map((c) => c.charCodeAt(0)), 0, 0, 0, 0]);
    expect(isHeic('image/heic', 'a.jpg')).toBe(true);
    expect(isHeic('', 'IMG_0042.HEIC')).toBe(true);
    expect(isHeic('image/png', 'x', ftyp('heic'))).toBe(true);
    expect(isHeic('image/png', 'x', ftyp('mif1'))).toBe(true);
    expect(isHeic('image/jpeg', 'x.jpg', jpeg(1))).toBe(false);
    expect(isHeic('video/mp4', 'x', ftyp('isom'))).toBe(false);
  });

  it('reduces a 48 MP / 12 MP photo to ≤ 2048 px and leaves small upright images alone', () => {
    expect(fitWithin(8064, 6048)).toEqual({ width: 2048, height: 1536, scale: 2048 / 8064 });
    expect(fitWithin(3024, 4032)).toMatchObject({ width: 1536, height: 2048 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600, scale: 1 });
    const base = { mimeType: 'image/jpeg', orientation: 1, width: 1600, height: 1200, bytes: 400_000, heic: false };
    expect(needsReencode(base)).toBe(false);
    expect(needsReencode({ ...base, orientation: 6 })).toBe(true);
    expect(needsReencode({ ...base, width: 4032, height: 3024 })).toBe(true);
    expect(needsReencode({ ...base, bytes: 6_000_000 })).toBe(true);
    expect(needsReencode({ ...base, heic: true, mimeType: 'image/heic' })).toBe(true);
    expect(needsReencode({ ...base, mimeType: 'image/gif' })).toBe(true);
    expect(MAX_IMAGE_SIDE).toBe(2048);
  });

  it('tells the vision model to count storeys and bays on angled phone shots, not measure pixels', () => {
    expect(PHOTO_PROMPT).toMatch(/phone camera/);
    expect(PHOTO_PROMPT).toMatch(/Do NOT measure pixels/);
    expect(PHOTO_PROMPT).toMatch(/COUNT/);
  });
});
