import jsPDF from 'jspdf';
import autoTable, { UserOptions } from 'jspdf-autotable';
import { getReportBranding, nextDocumentNumber } from '@/lib/report/reportBranding';
import { companyLines, drawApprovalBlock, drawLogo, pdfSafe } from '@/lib/report/pdfBranding';

function currentLang(): string {
    try {
        const { useI18nStore } = require('@/store/i18nStore');
        return useI18nStore.getState().language || 'en';
    } catch {
        return 'en';
    }
}

export interface ReportMetadata {
    title: string;
    clientName?: string;
    projectName?: string;
    preparedBy?: string;
    referenceNo?: string;
    notes?: string;
}

export class PDFReportEngine {
    private doc: jsPDF;
    private metadata: ReportMetadata;
    private primaryColor: [number, number, number] = [220, 38, 38]; // Red-600
    private secondaryColor: [number, number, number] = [15, 20, 25]; // Dark slate
    private approvalAdded = false;

    constructor(metadata: ReportMetadata) {
        this.doc = new jsPDF();
        this.metadata = metadata;
        this.doc.setFont("helvetica");

        // Setup base document structure
        this.drawHeader();
        this.drawFooter();
    }

    private drawHeader() {
        const d = this.doc;
        const br = getReportBranding();
        const co = companyLines(br);

        // light header band so customer logos (usually dark-on-transparent) stay legible
        d.setFillColor(255, 255, 255);
        d.rect(0, 0, 210, 38, 'F');
        d.setFillColor(...this.primaryColor);
        d.rect(14, 35.5, 182, 0.8, 'F');

        const logoW = drawLogo(d, 14, 8, 44, 22, br);
        const tx = logoW > 0 ? 14 + logoW + 5 : 14;

        d.setTextColor(...this.secondaryColor);
        d.setFont("helvetica", "bold");
        const avail = 118 - (tx - 14);
        const fit = (text: string, size: number, min: number) => {
            let fs = size;
            d.setFontSize(fs);
            while (fs > min && d.getTextWidth(text) > avail) { fs -= 0.5; d.setFontSize(fs); }
            let t = text;
            while (t.length > 3 && d.getTextWidth(t) > avail) t = t.slice(0, -2);
            return t === text ? t : `${t.trimEnd()}…`;
        };
        d.text(fit(co.name || "AluCAD OS", co.name ? 15 : 20, 9), tx, 18);
        d.setFont("helvetica", "normal");
        d.setTextColor(110, 110, 110);
        d.text(fit(co.line || "Engineering calculation report", 9, 7), tx, 25);

        // Document Info
        d.setTextColor(...this.secondaryColor);
        d.setFontSize(12);
        d.setFont("helvetica", "bold");
        d.text(pdfSafe(this.metadata.title).toUpperCase(), 196, 16, { align: "right", maxWidth: 80 });

        d.setFontSize(8.5);
        d.setFont("helvetica", "normal");
        d.setTextColor(90, 90, 90);
        const dateStr = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
        d.text(`Date: ${pdfSafe(dateStr)}`, 196, 24, { align: "right" });
        if (this.metadata.referenceNo) {
            d.text(`Ref: ${pdfSafe(this.metadata.referenceNo)}`, 196, 29, { align: "right" });
        }
    }

    private drawFooter() {
        const d = this.doc;
        const pageCount = d.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            d.setPage(i);

            // Footer Line
            d.setDrawColor(200, 200, 200);
            d.setLineWidth(0.5);
            d.line(14, 285, 196, 285);

            d.setFontSize(8);
            d.setTextColor(100, 100, 100);
            d.setFont("helvetica", "normal");

            const co = companyLines();
            d.text(co.name ? `${co.name} - generated with AluCAD OS (alucalculator.com)` : "AluCAD OS - engineering report (alucalculator.com)", 14, 290);

            d.text(`Page ${i} of ${pageCount}`, 196, 290, { align: "right" });
        }
    }

    public addMetadataSection(startY: number = 50): number {
        const d = this.doc;
        d.setFontSize(12);
        d.setTextColor(40, 40, 40);
        d.setFont("helvetica", "bold");
        d.text("PROJECT DETAILS", 14, startY);

        const m = this.metadata;
        const metadataMap: string[][] = [
            ["Client", pdfSafe(m.clientName || "N/A"), "Prepared By", pdfSafe(m.preparedBy || getReportBranding().designedBy || "-")],
            ["Project", pdfSafe(m.projectName || "-"), "Document ID", pdfSafe(m.referenceNo || nextDocumentNumber())]
        ];

        autoTable(d, {
            startY: startY + 5,
            body: metadataMap,
            theme: 'plain',
            styles: { fontSize: 9, cellPadding: 2, textColor: [80, 80, 80] },
            columnStyles: {
                0: { fontStyle: 'bold', textColor: [40, 40, 40], cellWidth: 30 },
                1: { cellWidth: 61 },
                2: { fontStyle: 'bold', textColor: [40, 40, 40], cellWidth: 30 },
                3: { cellWidth: 61 }
            },
            margin: { left: 14, right: 14 }
        });

        // @ts-ignore - jspdf-autotable adds lastAutoTable to doc
        let finalY = d.lastAutoTable.finalY;

        if (m.notes) {
            d.setFontSize(10);
            d.setFont("helvetica", "bold");
            d.text("Notes:", 14, finalY + 10);
            d.setFont("helvetica", "normal");
            d.setFontSize(9);
            d.setTextColor(100, 100, 100);
            const splitNotes = d.splitTextToSize(m.notes, 180);
            d.text(splitNotes, 14, finalY + 15);
            finalY = finalY + 15 + (splitNotes.length * 4);
        }

        return finalY + 10;
    }

    public addSectionTitle(title: string, yPos: number): number {
        const d = this.doc;

        // Page break logic if needed
        if (yPos > 260) {
            d.addPage();
            yPos = 50;
        }

        d.setFillColor(245, 245, 245);
        d.rect(14, yPos - 5, 182, 8, 'F');

        d.setFontSize(10);
        d.setTextColor(...this.primaryColor);
        d.setFont("helvetica", "bold");
        d.text(title.toUpperCase(), 16, yPos);

        return yPos + 10;
    }

    public addTable(options: UserOptions): number {
        const defaultOptions: UserOptions = {
            theme: 'grid',
            styles: { fontSize: 8, cellPadding: 3, font: "helvetica" },
            headStyles: { fillColor: this.secondaryColor, textColor: 255, fontStyle: 'bold' },
            alternateRowStyles: { fillColor: [250, 250, 250] },
            margin: { left: 14, right: 14 }
        };

        autoTable(this.doc, { ...defaultOptions, ...options });

        // @ts-ignore
        return this.doc.lastAutoTable.finalY + 10;
    }

    public async addImageFromCanvas(canvasId: string, yPos: number, title?: string, format: string = 'PNG'): Promise<number> {
        return new Promise((resolve) => {
            const canvas = document.getElementById(canvasId) as HTMLCanvasElement;
            if (!canvas) {
                console.warn(`Canvas with id ${canvasId} not found.`);
                resolve(yPos);
                return;
            }

            if (title) {
                yPos = this.addSectionTitle(title, yPos);
            }

            try {
                const imgData = canvas.toDataURL(`image/${format}`, 1.0);

                // Calculate scale to fit width (182mm available)
                const pdfWidth = 182;
                const ratio = canvas.height / canvas.width;
                const pdfHeight = pdfWidth * ratio;

                // Page break logic
                if (yPos + pdfHeight > 260) {
                    this.doc.addPage();
                    yPos = 50;
                }

                this.doc.addImage(imgData, format, 14, yPos, pdfWidth, pdfHeight);
                resolve(yPos + pdfHeight + 10);
            } catch (err) {
                console.error("Error capturing canvas:", err);
                resolve(yPos);
            }
        });
    }

    // Helper for adding SVG element directly (requires converting to canvas first)
    public async addImageFromSVG(svgElement: SVGSVGElement, yPos: number, title?: string): Promise<number> {
        return new Promise((resolve) => {
            if (!svgElement) {
                resolve(yPos);
                return;
            }

            if (title) {
                yPos = this.addSectionTitle(title, yPos);
            }

            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            const data = (new XMLSerializer()).serializeToString(svgElement);
            const DOMURL = window.URL || window.webkitURL || window;

            const img = new Image();
            const svgBlob = new Blob([data], { type: 'image/svg+xml;charset=utf-8' });
            const url = DOMURL.createObjectURL(svgBlob);

            img.onload = () => {
                // Background color for SVG
                canvas.width = svgElement.clientWidth * 2 || 800;
                canvas.height = svgElement.clientHeight * 2 || 400;

                if (ctx) {
                    // Set white background (PDFs are white)
                    ctx.fillStyle = "#ffffff";
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                }

                DOMURL.revokeObjectURL(url);

                const imgData = canvas.toDataURL('image/PNG');

                const pdfWidth = 182;
                const ratio = canvas.height / canvas.width;
                const pdfHeight = pdfWidth * ratio;

                if (yPos + pdfHeight > 260) {
                    this.doc.addPage();
                    yPos = 50;
                }

                this.doc.addImage(imgData, 'PNG', 14, yPos, pdfWidth, pdfHeight);
                resolve(yPos + pdfHeight + 10);
            };

            img.onerror = () => {
                console.error("SVG to Canvas conversion failed");
                resolve(yPos);
            }

            img.src = url;
        });
    }

    public addKPIs(kpis: { label: string, value: string }[], yPos: number): number {
        const d = this.doc;

        if (yPos > 240) {
            d.addPage();
            yPos = 50;
        }

        const boxWidth = 182 / kpis.length - 2;

        kpis.forEach((kpi, idx) => {
            const x = 14 + (idx * (boxWidth + 2));

            // Box logic
            d.setDrawColor(220, 220, 220);
            d.setFillColor(250, 250, 250);
            d.rect(x, yPos, boxWidth, 18, 'FD');

            // Label
            d.setFontSize(8);
            d.setTextColor(150, 150, 150);
            d.text(kpi.label.toUpperCase(), x + 2, yPos + 6);

            // Value
            d.setFontSize(12);
            d.setTextColor(40, 40, 40);
            d.setFont("helvetica", "bold");
            d.text(kpi.value, x + 2, yPos + 14);
        });

        return yPos + 25;
    }

    /**
     * Adds a dedicated technical certificate page for an engineering calculation snapshot.
     * (Phase 5B: Technical Dossier Engine)
     */
    public addCalculationDossier(item: any) {
        if (!item.snapshot) return;
        const d = this.doc;
        
        d.addPage();
        this.drawHeader();
        
        const { snapshot, status, name, timestamp } = item;
        
        // 1. Certificate Title & Status Badge
        this.addSectionTitle(`Technical Certificate: ${name}`, 50);
        
        // Status Badge Logic
        const statusColors: Record<string, [number, number, number]> = {
            success: [5, 150, 105],  // Emerald-600
            warning: [217, 119, 6], // Amber-600
            critical: [220, 38, 38] // Red-600
        };
        const color = statusColors[status || 'success'];
        
        d.setFillColor(...color);
        d.roundedRect(160, 44, 36, 6, 1, 1, 'F');
        d.setTextColor(255, 255, 255);
        d.setFontSize(7);
        d.setFont("helvetica", "bold");
        d.text((status || 'PASSED').toUpperCase(), 178, 48.5, { align: 'center' });

        // 2. Snapshot Metadata Table
        autoTable(d, {
            startY: 60,
            body: [
                ["Module ID", snapshot.schemaId, "Analysis Tool", snapshot.title],
                ["Snapshot Date", new Date(timestamp).toLocaleString(), "Integrity Status", (status || 'Verified').toUpperCase()]
            ],
            theme: 'plain',
            styles: { fontSize: 8, cellPadding: 2 },
            columnStyles: { 
                0: { fontStyle: 'bold', cellWidth: 30 }, 
                1: { cellWidth: 65 },
                2: { fontStyle: 'bold', cellWidth: 30 },
                3: { cellWidth: 65 }
            }
        });

        let currentY = (d as any).lastAutoTable.finalY + 10;

        // 3. Input Parameter Mapping
        currentY = this.addSectionTitle("Applied Design Parameters (Inputs)", currentY);
        this.addTable({
            startY: currentY,
            head: [['Parameter Key', 'Design Value']],
            body: Object.entries(snapshot.inputs).map(([k, v]) => [k, String(v)]),
            headStyles: { fillColor: [51, 65, 85] }
        });

        currentY = (d as any).lastAutoTable.finalY + 10;

        // 4. Mathematical Results (Outputs)
        currentY = this.addSectionTitle("Calculated Engineering Outputs", currentY);
        this.addTable({
            startY: currentY,
            head: [['Result Attribute', 'Calculated Magnitude']],
            body: Object.entries(snapshot.outputs).map(([k, v]) => [
                k, 
                typeof v === 'number' ? v.toFixed(4) : String(v)
            ]),
            headStyles: { fillColor: color }
        });

        // 5. Digital Seal
        currentY = (d as any).lastAutoTable.finalY + 15;
        d.setDrawColor(230, 230, 230);
        d.setLineWidth(0.1);
        d.line(14, currentY, 196, currentY);
        d.setFontSize(7);
        d.setTextColor(150, 150, 150);
        d.text("CALCULATED WITH THE ALUCAD OS DETERMINISTIC ENGINE - STANDARD-REFERENCED METHODOLOGY", 14, currentY + 5);
    }

    /** Designed / Checked / Approved block with the names from Settings → Reports. */
    public addApprovalBlock(yPos: number): number {
        this.approvalAdded = true;
        return drawApprovalBlock(this.doc, yPos, currentLang());
    }

    public save(filename?: string) {
        if (!this.approvalAdded && getReportBranding().showApprovalBlock) {
            // @ts-ignore jspdf-autotable
            const last = this.doc.lastAutoTable?.finalY;
            this.addApprovalBlock((typeof last === 'number' ? last : 240) + 12);
        }

        // Apply Free Tier Watermark across all pages if not on a paid plan
        try {
            const { useLicenseStore } = require('@/store/licenseStore');
            const plan = useLicenseStore.getState().plan;
            if (plan === 'free') {
                const totalPages = this.doc.getNumberOfPages();
                for (let i = 1; i <= totalPages; i++) {
                    this.doc.setPage(i);
                    this.doc.setTextColor(215, 220, 228);
                    this.doc.setFontSize(22);
                    this.doc.setFont("helvetica", "bold");
                    this.doc.text("ALUCAD OS - FREE TIER (WATERMARKED)", 105, 160, {
                        align: "center",
                        angle: 45
                    });
                }
            }
        } catch {
            // Gracefully ignore in non-browser environments
        }

        // Redraw footer at the very end to ensure accurate page counts
        this.drawFooter();
        const fname = filename || `AluCAD_OS_Report_${new Date().toISOString().slice(0, 10)}.pdf`;
        this.doc.save(fname);
    }
}
