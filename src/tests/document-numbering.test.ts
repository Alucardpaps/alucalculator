import { describe, it, expect, beforeEach } from 'vitest';
import {
  formatDocNumber, peekDocumentNumber, claimDocumentNumber, setSeriesNext, assignDocumentNumber,
  assignedDocumentNumber, resetReportBranding, setReportBranding, getReportBranding, nextDocumentNumber,
} from '@/lib/report/reportBranding';

const D = new Date(2026, 10, 4);

describe('document numbering templates', () => {
  beforeEach(() => resetReportBranding());

  it('expands the shop conventions', () => {
    expect(formatDocNumber('{PROJ}.{DEPT}.{SEQ:3}', { proj: 'bag', dept: 'hz', seq: 1 })).toBe('bag.hz.001');
    expect(formatDocNumber('{PROJ}.{DEPT}.{SEQ:3}', { proj: '195', dept: '153', seq: 154 })).toBe('195.153.154');
    expect(formatDocNumber('{PROJ}-{DEPT}-{SEQ}', { proj: '49', dept: 'HP', seq: 46 })).toBe('49-HP-46');
    expect(formatDocNumber('{YY}{PROJ}-{DEPT}-{SEQ:6}', { proj: '2516', dept: 'MAK', seq: 155615, date: D })).toBe('262516-MAK-155615');
    expect(formatDocNumber('DWG-{YYYY}{MM}{DD}-{REV}', { rev: 'B', date: D })).toBe('DWG-20261104-B');
    expect(formatDocNumber('{FOO}-{SEQ:2}', { seq: 7 })).toBe('{FOO}-07');
  });

  it('counts each department and year on its own', () => {
    setReportBranding({ docTemplate: '{YY}{PROJ}-{DEPT}-{SEQ}', projectCode: '2516', defaultDept: 'MAK', seqStart: 1 });
    expect(claimDocumentNumber({ date: D })).toBe('262516-MAK-1');
    expect(claimDocumentNumber({ date: D })).toBe('262516-MAK-2');
    expect(claimDocumentNumber({ date: D, dept: 'P' })).toBe('262516-P-1');
    expect(claimDocumentNumber({ date: new Date(2027, 0, 2) })).toBe('272516-MAK-1');
    expect(peekDocumentNumber(getReportBranding(), { date: D })).toBe('262516-MAK-3');
  });

  it('continues an existing series and remembers numbers given to drawings', () => {
    setReportBranding({ docTemplate: '{YY}{PROJ}-{DEPT}-{SEQ:6}', projectCode: '2516', defaultDept: 'M' });
    setSeriesNext(15156, { date: D });
    const n = assignDocumentNumber('proj::part-1', { date: D });
    expect(n).toBe('262516-M-015156');
    expect(assignedDocumentNumber('proj::part-1')).toBe(n);
    expect(peekDocumentNumber(getReportBranding(), { date: D })).toBe('262516-M-015157');
  });

  it('falls back to prefix + date when no template is set', () => {
    setReportBranding({ documentPrefix: 'HLS-' });
    expect(nextDocumentNumber()).toMatch(/^HLS-\d{6}-\d{4}$/);
  });
});
