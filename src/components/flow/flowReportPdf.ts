/**
 * Flow calculation report → PDF (jsPDF, loaded on demand).
 * Content: per node inputs, results, formula, standard + tier, warnings, and the
 * EngineMetadata block with the SHA-256 calculation hash.
 */

import type { FlowReport } from '@/flow/core/nodeInsight';

/** jsPDF core fonts are WinAnsi: map symbols they lack to readable ASCII. */
export function pdfText(t: string): string {
    const map: Record<string, string> = {
        'σ': 'sigma', 'τ': 'tau', 'π': 'pi', 'α': 'alpha', 'β': 'beta', 'κ': 'kappa', 'ν': 'nu', 'μ': 'µ', 'ε': 'eps', 'η': 'eta', 'ω': 'omega',
        'Δ': 'Delta', 'ζ': 'zeta', '√': 'sqrt', '≥': '>=', '≤': '<=', '⇔': '<=>', '→': '->', '−': '-', '…': '...', '⁴': '^4', '⁶': '^6', '⁄': '/',
        'ğ': 'g', 'Ğ': 'G', 'ş': 's', 'Ş': 'S', 'ı': 'i', 'İ': 'I', '✓': 'OK', '✕': 'X', '⁻': '-', '₀': '0', '₁': '1', '₂': '2',
    };
    return (t ?? '').replace(/[σταπκνμεηωΔζ√≥≤⇔→−…⁴⁶⁄ğĞşŞıİ✓✕⁻₀₁₂αβ]/g, (c) => map[c] ?? c).replace(/[^\x00-\xFF]/g, '?');
}

export interface ReportLabels {
    title: string;
    summary: string;
    inputs: string;
    results: string;
    formula: string;
    method: string;
    warnings: string;
    metadata: string;
    wired: string;
    pass: string;
    warn: string;
    fail: string;
}

export async function downloadFlowReportPdf(report: FlowReport, labels: ReportLabels, fileName = 'flow-report.pdf'): Promise<void> {
    const { jsPDF } = await import('jspdf');
    const { drawBrandedHeader, drawBrandedFooters } = await import('@/lib/report/pdfBranding');
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const pw = doc.internal.pageSize.getWidth();
    const ph = doc.internal.pageSize.getHeight();
    const left = 14;
    const right = pw - 14;
    let y = drawBrandedHeader(doc, pdfText(labels.title), new Date(report.generatedAt).toLocaleString());

    const ensure = (h: number) => {
        if (y + h > ph - 18) {
            doc.addPage();
            y = 18;
        }
    };
    const text = (s: string, x: number, size = 8.5, style: 'normal' | 'bold' = 'normal', color: [number, number, number] = [30, 30, 30]) => {
        doc.setFont('helvetica', style);
        doc.setFontSize(size);
        doc.setTextColor(...color);
        doc.text(pdfText(s), x, y);
    };
    const wrap = (s: string, x: number, width: number, size = 8, color: [number, number, number] = [60, 60, 60]) => {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(size);
        doc.setTextColor(...color);
        const lines = doc.splitTextToSize(pdfText(s), width) as string[];
        for (const line of lines) {
            ensure(4);
            doc.text(line, x, y);
            y += size * 0.42;
        }
    };

    // Summary
    text(labels.summary, left, 10, 'bold');
    y += 5;
    wrap(`${report.title}  ·  ${report.entries.length} nodes  ·  ${labels.pass}: ${report.passCount}  ${labels.warn}: ${report.warnCount}  ${labels.fail}: ${report.failCount}`, left, right - left, 8.5, [40, 40, 40]);
    y += 3;

    const toneColor = (state?: string): [number, number, number] => (state === 'pass' ? [20, 120, 60] : state === 'warn' ? [170, 110, 0] : state === 'fail' ? [180, 30, 30] : [30, 30, 30]);

    for (const e of report.entries) {
        ensure(22);
        doc.setDrawColor(190, 190, 190);
        doc.setLineWidth(0.2);
        doc.line(left, y, right, y);
        y += 5;
        text(e.title, left, 10, 'bold');
        if (e.check) {
            const label = e.check.state === 'pass' ? labels.pass : e.check.state === 'warn' ? labels.warn : labels.fail;
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.setTextColor(...toneColor(e.check.state));
            doc.text(pdfText(`${label}  (${e.check.outputId} = ${Number(e.check.value.toPrecision(4))} / ${e.check.limit})`), right, y, { align: 'right' });
        }
        y += 4.5;
        const method = [e.standard, e.tier ? `${e.tier} tier` : '', e.source].filter(Boolean).join('  ·  ');
        if (method) wrap(`${labels.method}: ${method}`, left, right - left, 7.5, [90, 90, 90]);
        if (e.formula) wrap(`${labels.formula}: ${e.formula}`, left, right - left, 7.5, [90, 90, 90]);
        y += 1.5;

        // Two-column table: inputs | results
        const colW = (right - left - 6) / 2;
        const rows = Math.max(e.inputs.length, e.outputs.length);
        ensure(6 + Math.min(rows, 8) * 4);
        text(labels.inputs, left, 8, 'bold', [70, 70, 70]);
        text(labels.results, left + colW + 6, 8, 'bold', [70, 70, 70]);
        y += 4;
        for (let i = 0; i < rows; i++) {
            ensure(4);
            const a = e.inputs[i];
            const b = e.outputs[i];
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.8);
            if (a) {
                doc.setTextColor(60, 60, 60);
                doc.text(pdfText(a.label), left, y, { maxWidth: colW * 0.6 });
                doc.setTextColor(20, 20, 20);
                doc.text(pdfText(a.wired ? labels.wired : `${a.value} ${a.unit}`), left + colW, y, { align: 'right' });
            }
            if (b) {
                const isCheck = e.check?.outputId === b.id;
                doc.setTextColor(60, 60, 60);
                doc.text(pdfText(b.label), left + colW + 6, y, { maxWidth: colW * 0.6 });
                doc.setTextColor(...(isCheck ? toneColor(e.check?.state) : ([20, 20, 20] as [number, number, number])));
                doc.text(pdfText(`${b.value} ${b.unit}`), right, y, { align: 'right' });
            }
            y += 3.8;
        }
        if (e.errors.length || e.warnings.length) {
            y += 1;
            wrap(`${labels.warnings}: ${[...e.errors, ...e.warnings].join(' | ')}`, left, right - left, 7.5, e.errors.length ? [180, 30, 30] : [150, 95, 0]);
        }
        y += 2;
    }

    // EngineMetadata
    ensure(34);
    doc.setDrawColor(60, 60, 60);
    doc.setLineWidth(0.4);
    doc.line(left, y, right, y);
    y += 5;
    text(labels.metadata, left, 9.5, 'bold');
    y += 4.5;
    const m = report.metadata;
    const metaRows: [string, string][] = [
        ['calculationId', m.calculationId],
        ['engineVersion', m.engineVersion],
        ['moduleName', m.moduleName],
        ['timestamp', new Date(m.timestamp).toISOString()],
        ['methodologyType', m.methodologyType ?? '—'],
        ['standardReference', m.standardReference ?? '—'],
        ['validationStatus', m.validationStatus],
        ['calculationHash (SHA-256)', m.calculationHash],
    ];
    for (const [k, v] of metaRows) {
        ensure(4);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(90, 90, 90);
        doc.text(k, left, y);
        doc.setFont('courier', 'normal');
        doc.setTextColor(20, 20, 20);
        const lines = doc.splitTextToSize(pdfText(v), right - left - 52) as string[];
        doc.text(lines, left + 52, y);
        y += 3.6 * lines.length;
    }

    drawBrandedFooters(doc, 'AluCAD OS Flow · verify before manufacturing');
    doc.save(fileName);
}
