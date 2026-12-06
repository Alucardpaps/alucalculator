/**
 * Company identity for printed / exported reports (PDF, print view).
 * Stored per browser in localStorage — nothing leaves the device.
 */
import { useSyncExternalStore } from 'react';

export interface ReportBranding {
  companyName: string;
  companyLine: string;      // division, address or web site (second header line)
  logoDataUrl: string;      // PNG data URL (normalised on upload)
  logoAspect: number;       // width / height of the logo
  designedBy: string;
  checkedBy: string;
  approvedBy: string;
  documentPrefix: string;   // e.g. "ENG-" → ENG-240611-1234 (used when docTemplate is empty)
  showApprovalBlock: boolean;
  /** Numbering pattern, e.g. "{YY}{PROJ}-{DEPT}-{SEQ:6}". Empty = legacy prefix + date/time. */
  docTemplate: string;
  projectCode: string;
  departments: DocDepartment[];
  defaultDept: string;
  /** First sequence number of a new series. */
  seqStart: number;
  /** Last issued sequence number per series (series = number with {SEQ} blanked). */
  counters: Record<string, number>;
  /** Numbers already issued to a drawing, keyed by project + part id. */
  assigned: Record<string, string>;
}

export interface DocDepartment {
  code: string;
  name: string;
}

export const EMPTY_BRANDING: ReportBranding = {
  companyName: '',
  companyLine: '',
  logoDataUrl: '',
  logoAspect: 1,
  designedBy: '',
  checkedBy: '',
  approvedBy: '',
  documentPrefix: 'RPT-',
  showApprovalBlock: true,
  docTemplate: '',
  projectCode: '',
  departments: [],
  defaultDept: '',
  seqStart: 1,
  counters: {},
  assigned: {},
};

const KEY = 'alu-report-branding';
const listeners = new Set<() => void>();
let cache: ReportBranding | null = null;

function read(): ReportBranding {
  if (cache) return cache;
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(KEY) : null;
    cache = raw ? { ...EMPTY_BRANDING, ...JSON.parse(raw) } : { ...EMPTY_BRANDING };
  } catch {
    cache = { ...EMPTY_BRANDING };
  }
  return cache!;
}

export function getReportBranding(): ReportBranding {
  return read();
}

export function setReportBranding(patch: Partial<ReportBranding>) {
  cache = { ...read(), ...patch };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* quota / private mode — keep in memory */
  }
  listeners.forEach((l) => l());
}

export function resetReportBranding() {
  setReportBranding({ ...EMPTY_BRANDING });
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) { cache = null; l(); }
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(l);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

export function useReportBranding(): ReportBranding {
  return useSyncExternalStore(subscribe, read, () => EMPTY_BRANDING);
}

/* ── Document numbering ─────────────────────────────────────────────────────────────────────── */

/** Tokens understood by formatDocNumber — shown as help in Settings. */
export const DOC_TOKENS: { token: string; en: string; tr: string }[] = [
  { token: '{YYYY}', en: 'year, 4 digits', tr: 'yıl, 4 hane' },
  { token: '{YY}', en: 'year, 2 digits', tr: 'yıl, 2 hane' },
  { token: '{MM}', en: 'month', tr: 'ay' },
  { token: '{DD}', en: 'day', tr: 'gün' },
  { token: '{PROJ}', en: 'project / customer code', tr: 'proje / müşteri kodu' },
  { token: '{DEPT}', en: 'department / part group code', tr: 'bölüm / parça grubu kodu' },
  { token: '{SEQ}', en: 'running number ({SEQ:4} = 0001)', tr: 'sıra numarası ({SEQ:4} = 0001)' },
  { token: '{REV}', en: 'revision', tr: 'revizyon' },
];

/** Ready-made schemes matching common shop conventions. */
export const DOC_PRESETS: { id: string; template: string; example: string; en: string; tr: string; departments?: DocDepartment[] }[] = [
  { id: 'dotted', template: '{PROJ}.{DEPT}.{SEQ:3}', example: 'bag.hz.001', en: 'Project . group . number', tr: 'Proje . grup . numara' },
  { id: 'dash', template: '{PROJ}-{DEPT}-{SEQ}', example: '49-HP-46', en: 'Project - group - number', tr: 'Proje - grup - numara' },
  {
    id: 'year-dept', template: '{YY}{PROJ}-{DEPT}-{SEQ:6}', example: '262516-MAK-155615', en: 'Year+project - department - number', tr: 'Yıl+proje - bölüm - numara',
    departments: [{ code: 'MAK', name: 'Makine' }, { code: 'M', name: 'Mekanik' }, { code: 'P', name: 'Parça' }],
  },
  { id: 'dated', template: 'DWG-{YYYY}-{SEQ:4}', example: 'DWG-2026-0001', en: 'Prefix - year - number', tr: 'Önek - yıl - numara' },
];

export interface DocNumberContext {
  date?: Date;
  dept?: string;
  rev?: string;
  seq?: number;
}

const pad = (n: number, w: number) => String(n).padStart(w, '0');

/** Expand a numbering template. Unknown tokens stay literal so a typo is visible in the preview. */
export function formatDocNumber(template: string, ctx: DocNumberContext & { proj?: string }, seqPlaceholder?: string): string {
  const d = ctx.date ?? new Date();
  return template.replace(/\{(YYYY|YY|MM|DD|PROJ|DEPT|SEQ|REV)(?::(\d{1,2}))?\}/g, (_m, tok: string, w?: string) => {
    switch (tok) {
      case 'YYYY': return String(d.getFullYear());
      case 'YY': return String(d.getFullYear()).slice(2);
      case 'MM': return pad(d.getMonth() + 1, 2);
      case 'DD': return pad(d.getDate(), 2);
      case 'PROJ': return ctx.proj ?? '';
      case 'DEPT': return ctx.dept ?? '';
      case 'REV': return ctx.rev ?? '';
      default: return seqPlaceholder ?? pad(ctx.seq ?? 1, w ? Number(w) : 1);
    }
  });
}

/** Series key: everything except the running number — each department / year counts on its own. */
export function docSeriesKey(b: ReportBranding, ctx: DocNumberContext = {}) {
  return formatDocNumber(b.docTemplate, { ...ctx, dept: ctx.dept ?? b.defaultDept, proj: b.projectCode }, '#');
}

export function nextSeq(b: ReportBranding, ctx: DocNumberContext = {}) {
  const last = b.counters[docSeriesKey(b, ctx)];
  return last != null ? last + 1 : Math.max(0, Math.floor(b.seqStart || 1));
}

/** Next number of a series without reserving it. */
export function peekDocumentNumber(b: ReportBranding = read(), ctx: DocNumberContext = {}) {
  if (!b.docTemplate.trim()) return legacyDocumentNumber(b);
  return formatDocNumber(b.docTemplate, { ...ctx, dept: ctx.dept ?? b.defaultDept, proj: b.projectCode, seq: ctx.seq ?? nextSeq(b, ctx) });
}

/** Reserve the next number of a series (counter is stored, so the same number is never issued twice). */
export function claimDocumentNumber(ctx: DocNumberContext = {}) {
  const b = read();
  if (!b.docTemplate.trim()) return legacyDocumentNumber(b);
  const seq = nextSeq(b, ctx);
  setReportBranding({ counters: { ...b.counters, [docSeriesKey(b, ctx)]: seq } });
  return peekDocumentNumber(b, { ...ctx, seq });
}

/** Set where a series continues, e.g. to carry on an existing numbering at 155615. */
export function setSeriesNext(next: number, ctx: DocNumberContext = {}) {
  const b = read();
  setReportBranding({ counters: { ...b.counters, [docSeriesKey(b, ctx)]: Math.max(0, Math.floor(next)) - 1 } });
}

/** Number already issued to a drawing (project + part), if any. */
export function assignedDocumentNumber(key: string, b: ReportBranding = read()): string | undefined {
  return b.assigned[key];
}

/** Issue (or re-issue) a number to a drawing and remember it. */
export function assignDocumentNumber(key: string, ctx: DocNumberContext = {}) {
  const num = claimDocumentNumber(ctx);
  setReportBranding({ assigned: { ...read().assigned, [key]: num } });
  return num;
}

export function setAssignedDocumentNumber(key: string, num: string) {
  const assigned = { ...read().assigned };
  if (num.trim()) assigned[key] = num; else delete assigned[key];
  setReportBranding({ assigned });
}

export function nextDocumentNumber(b: ReportBranding = read()) {
  return peekDocumentNumber(b);
}

function legacyDocumentNumber(b: ReportBranding) {
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `${b.documentPrefix || 'RPT-'}${ymd}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Normalise an uploaded logo (PNG/JPG/SVG/WebP) to a PNG data URL, max 600 px on the long side.
 * jsPDF cannot embed SVG, so everything is rasterised once here.
 */
export function normaliseLogo(file: File, maxPx = 600): Promise<{ dataUrl: string; aspect: number }> {
  return new Promise((resolve, reject) => {
    if (file.size > 3 * 1024 * 1024) { reject(new Error('Logo must be smaller than 3 MB')); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const w0 = img.naturalWidth || 300, h0 = img.naturalHeight || 300;
        const k = Math.min(1, maxPx / Math.max(w0, h0));
        const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) { reject(new Error('Canvas unavailable')); return; }
        ctx.drawImage(img, 0, 0, w, h);
        resolve({ dataUrl: c.toDataURL('image/png'), aspect: w / h });
      };
      img.onerror = () => reject(new Error('Unsupported image'));
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
