/**
 * AluCAD — camera image preparation helpers (pure, no DOM).
 *
 * Phone cameras write 12–50 MP JPEGs whose pixels are stored sideways with an EXIF
 * Orientation tag, and iPhones default to HEIC. Before an image is traced or sent to a
 * vision model it is decoded upright (EXIF applied), downscaled and re-encoded as JPEG; the
 * decisions are made here so they can be unit-tested, the decoding itself runs in the browser
 * (Aegis2DCadModal.prepareImageAttachment).
 *
 * Methodology — Heuristic tier: EXIF 2.32 / TIFF 6.0 tag 0x0112 (Orientation), ISO/IEC
 * 23008-12 (HEIF) 'ftyp' brands; size limit chosen so a vision request stays well under the
 * providers' image limits (≈ 5 MB / 2048 px long side).
 */

/** Long side (px) images are reduced to before tracing / vision. */
export const MAX_IMAGE_SIDE = 2048;
/** Files above this are always re-encoded (bytes). */
export const MAX_IMAGE_BYTES = 3_500_000;

/** EXIF Orientation (1 … 8) of a JPEG, 1 when absent or unreadable. */
export function readJpegOrientation(bytes: Uint8Array): number {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  let p = 2;
  while (p + 4 <= bytes.length) {
    if (bytes[p] !== 0xff) return 1;
    const marker = bytes[p + 1];
    if (marker === 0xda || marker === 0xd9) return 1; // image data / end: no EXIF before it
    const len = (bytes[p + 2] << 8) | bytes[p + 3];
    if (len < 2) return 1;
    if (marker === 0xe1 && p + 10 <= bytes.length && String.fromCharCode(...bytes.subarray(p + 4, p + 8)) === 'Exif') {
      const t = p + 10; // TIFF header
      if (t + 8 > bytes.length) return 1;
      const le = bytes[t] === 0x49 && bytes[t + 1] === 0x49;
      const u16 = (o: number) => (le ? bytes[o] | (bytes[o + 1] << 8) : (bytes[o] << 8) | bytes[o + 1]);
      const u32 = (o: number) => (le ? (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16)) + bytes[o + 3] * 0x1000000 : bytes[o] * 0x1000000 + ((bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]));
      const ifd = t + u32(t + 4);
      if (ifd + 2 > bytes.length) return 1;
      const n = u16(ifd);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 12 > bytes.length) return 1;
        if (u16(e) === 0x0112) {
          const v = u16(e + 8);
          return v >= 1 && v <= 8 ? v : 1;
        }
      }
      return 1;
    }
    p += 2 + len;
  }
  return 1;
}

/** Orientations 5–8 swap width and height. */
export const orientationSwapsAxes = (o: number) => o >= 5 && o <= 8;

/** HEIC / HEIF by MIME type, file name or the ISO-BMFF 'ftyp' brand. */
export function isHeic(mimeType: string, name: string, bytes?: Uint8Array): boolean {
  if (/image\/hei[cf]/i.test(mimeType) || /\.(heic|heif)$/i.test(name)) return true;
  if (!bytes || bytes.length < 12) return false;
  const box = String.fromCharCode(...bytes.subarray(4, 8));
  const brand = String.fromCharCode(...bytes.subarray(8, 12));
  return box === 'ftyp' && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand);
}

/** Size that fits within `max` on the long side (never upscales). */
export function fitWithin(width: number, height: number, max = MAX_IMAGE_SIDE): { width: number; height: number; scale: number } {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale };
}

/**
 * Whether an image must be decoded and re-encoded: rotated by EXIF, too large in pixels or
 * bytes, or in a format vision providers do not accept (HEIC).
 */
export function needsReencode(o: { mimeType: string; orientation: number; width: number; height: number; bytes: number; heic: boolean }, max = MAX_IMAGE_SIDE): boolean {
  return o.heic || o.orientation !== 1 || Math.max(o.width, o.height) > max || o.bytes > MAX_IMAGE_BYTES || !/image\/(png|jpeg|webp)/i.test(o.mimeType);
}
