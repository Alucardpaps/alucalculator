import { describe, it, expect } from 'vitest';
import {
  XR_UI,
  XR_TYPE,
  detentAt,
  detentX,
  keyTravel,
  legendCase,
  splitLabelUnit,
  splitValueUnit,
  trackFraction,
} from '@/design-studio/xr/xrPanelStyle';
import { inferCellKind, isInteractive, layoutPanel, lineKind, parseLegend, type XrPanelButton } from '@/design-studio/xr/xrPanelLayout';
import { XR_ICONS, XR_ICON_STROKE } from '@/design-studio/xr/xrIcons';

describe('readout text parsing', () => {
  it('splits value and unit', () => {
    expect(splitValueUnit('40.0 mm')).toEqual({ value: '40.0', unit: 'mm', numeric: true });
    expect(splitValueUnit('120 %')).toEqual({ value: '120', unit: '%', numeric: true });
    expect(splitValueUnit('-3.5e-4 m/s')).toEqual({ value: '-3.5e-4', unit: 'm/s', numeric: true });
    expect(splitValueUnit('72')).toEqual({ value: '72', unit: '', numeric: true });
  });
  it('keeps text values whole', () => {
    expect(splitValueUnit('Steel').numeric).toBe(false);
    expect(splitValueUnit('1 / 3').numeric).toBe(false);
    expect(splitValueUnit('2 bolts in a row').numeric).toBe(false);
  });
  it('splits a bracketed unit from a field label', () => {
    expect(splitLabelUnit('Shaft diameter [mm]')).toEqual({ label: 'Shaft diameter', unit: 'mm' });
    expect(splitLabelUnit('Torque')).toEqual({ label: 'Torque', unit: '' });
  });
  it('upper-cases legends with the language rules (Turkish dotted İ)', () => {
    expect(legendCase('Dönüş biçimi', 'tr')).toBe('DÖNÜŞ BİÇİMİ');
    expect(legendCase('Turn style', 'en')).toBe('TURN STYLE');
  });
});

describe('cell kinds inferred from v1 props', () => {
  const k = (b: XrPanelButton, cols = 8) => inferCellKind(b, cols);
  it('classifies the shapes existing panels use', () => {
    expect(k({ label: 'Load case', info: true, span: 8, tone: 'muted' })).toBe('heading');
    expect(k({ label: '40.0 mm', info: true, tone: 'cyan', span: 2 })).toBe('readout');
    expect(k({ label: '1 / 3', info: true, tone: 'muted', span: 3 })).toBe('text');
    expect(k({ label: 'Shaft diameter [mm]', info: true, span: 8 })).toBe('label');
    expect(k({ label: '25', span: 4, onSelect: () => {} })).toBe('readout');
    expect(k({ label: '7', onSelect: () => {} })).toBe('key');
    expect(k({ label: 'Close', span: 4 })).toBe('key');
    expect(k({ label: 'x', kind: 'toggle' })).toBe('toggle');
  });
  it('only keys, toggles, readout keys and sliders react to the pointer', () => {
    expect(isInteractive({ label: 'a', info: true }, 'label')).toBe(false);
    expect(isInteractive({ label: 'a', disabled: true }, 'key')).toBe(false);
    expect(isInteractive({ label: 'a' }, 'slider')).toBe(true);
  });
  it('line kinds', () => {
    expect(lineKind({ text: 'Feature tree', tone: 'muted', bold: true })).toBe('heading');
    expect(lineKind({ text: '12.5', tone: 'cyan', bold: true })).toBe('readout');
    expect(lineKind({ text: 'hint', tone: 'muted' })).toBe('text');
  });
});

describe('legend glyphs become drawn icons', () => {
  it('maps font glyphs to icons', () => {
    expect(parseLegend('◀').icons).toEqual(['prev']);
    expect(parseLegend('++').icons).toEqual(['add', 'add']);
    expect(parseLegend('⌫').icons).toEqual(['backspace']);
    expect(parseLegend('◀ 2/5')).toEqual({ icons: ['prev'], text: '2/5', iconAfter: false });
    expect(parseLegend('🖥 Beam calculator')).toEqual({ icons: ['desktop'], text: 'Beam calculator', iconAfter: false });
    expect(parseLegend('Close')).toEqual({ icons: [], text: 'Close', iconAfter: false });
  });
  it('every icon id is drawable with one stroke width', () => {
    expect(XR_ICONS.length).toBeGreaterThan(40);
    expect(XR_ICON_STROKE).toBeGreaterThan(1);
  });
});

describe('layout', () => {
  const buttons: XrPanelButton[] = [
    { label: 'Comfort', info: true, kind: 'heading', span: 2 },
    { label: 'Hand', info: true },
    { label: 'Right' },
  ];
  const L = layoutPanel(0.6, 3200, 2, buttons, [{ text: 'a' }, { text: '12', tone: 'cyan', bold: true }], true, 0.034);
  it('heading rows are slim, control rows full height', () => {
    expect(L.rows).toBe(2);
    expect(L.rowH[0]).toBeLessThan(L.rowH[1]);
    expect(L.cells[1].y).toBe(L.cells[2].y);
    expect(L.cells[2].y).toBeGreaterThan(L.cells[0].y + L.cells[0].h);
  });
  it('a readout line is taller than a text line', () => {
    expect(L.lineBoxes[1].h).toBeGreaterThan(L.lineBoxes[0].h);
    expect(L.gridTop).toBeGreaterThan(L.lineBoxes[1].y + L.lineBoxes[1].h - 1);
  });
  it('the panel ends below the last row', () => {
    const last = L.cells[L.cells.length - 1];
    expect(L.hPx).toBeGreaterThan(last.y + last.h);
  });
  it('legibility: labels stay ≥ 1.1° at 0.8 m with the default 120 % menu size', () => {
    const labelPx = L.cellH * XR_TYPE.label;
    const mm = (labelPx / 3200) * 1000 * 1.2;
    const deg = (2 * Math.atan(mm / 2 / 800) * 180) / Math.PI;
    expect(deg).toBeGreaterThanOrEqual(1.1);
  });
});

describe('slider detents', () => {
  const r = { x: 100, y: 0, w: 800, h: 100 };
  it('round-trips detent ↔ track position', () => {
    for (let i = 0; i < 4; i++) expect(detentAt(trackFraction(r, detentX(r, i, 4)), 4)).toBe(i);
  });
  it('clamps taps beyond the ends', () => {
    expect(detentAt(trackFraction(r, 0), 3)).toBe(0);
    expect(detentAt(trackFraction(r, 2000), 3)).toBe(2);
  });
});

describe('style tokens', () => {
  it('keys travel visibly and colours are hex texture colours', () => {
    expect(keyTravel(109)).toBeGreaterThanOrEqual(8);
    for (const v of [XR_UI.bg, XR_UI.bg2, XR_UI.bg3, XR_UI.line, XR_UI.ink, XR_UI.cyan, XR_UI.muted]) expect(v).toMatch(/^#[0-9a-f]{6}$/);
  });
});
