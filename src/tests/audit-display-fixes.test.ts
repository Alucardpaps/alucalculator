/**
 * Audit (calculator honesty pass, item 7) — display fixes.
 * Power screw: Shigley eqs. (8-7)/(8-9) carry a minus sign for compression (needed for von Mises), but a
 * bearing pressure is a magnitude and the jack screw is always in compression — the UI showed −10.39 /
 * −12.9 MPa. The engine keeps the signed values; the UI shows magnitudes with the word "compressive".
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const src = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('power screw display', () => {
    it('axial stress and bearing pressure are shown as magnitudes', () => {
        const s = src('modules/mechanical/LinearMotion/index.tsx');
        expect(s).toMatch(/fmt\(Math\.abs\(r\.axialStress_mpa\)\)/);
        expect(s).toMatch(/fmt\(Math\.abs\(r\.threadBearingStress_mpa\), 1\)/);
        expect(s).not.toMatch(/− = compressive/);
    });
});

describe('ModulePageSeoShell follows the UI language', () => {
    it('h1 fallback, related-tool labels and the English SEO description are language-aware', () => {
        const s = src('components/seo/ModulePageSeoShell.tsx');
        // Fallback title (no inventory entry) goes through t12 and is marked English when untranslated.
        expect(s).toMatch(/const displayTitle = inv \? t12\(language, inv\.titleEn, inv\.titleTr\) : t12\(language, title\)/);
        expect(s).toMatch(/relatedLabel\(r\)/);
        expect(s).toMatch(/<p className="sr-only" lang="en">\{seo\.description\}<\/p>/);
    });
});

describe('headless calculator h1 strips the SEO suffix before translating', () => {
    it('regex is intact (backslashes) and handles both suffixes', () => {
        const s = src('components/os/HeadlessCalculatorWindow.tsx');
        const start = s.indexOf(String.raw`/\s*Calculator`);
        expect(start).toBeGreaterThan(0);
        const end = s.indexOf('/i', start) + 2;
        const re = eval(s.slice(start, end)) as RegExp;
        expect("Hooke's Law (Spring Force) Calculator & Engineering Guide".replace(re, '').trim()).toBe("Hooke's Law (Spring Force)");
        expect('Thread Stripping Area Calculator & Guide'.replace(re, '').trim()).toBe('Thread Stripping Area');
    });
});
