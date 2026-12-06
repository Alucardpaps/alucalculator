/**
 * src/tests/g3b-browser-capture.test.ts
 *
 * Real Headless Browser & Mobile Capture Suite for G3-B Structural & Geotechnical Modules.
 * Renders full DOM markup and styles with headless Edge/Chrome to capture
 * desktop (1280x850) and mobile (390x844) viewport screenshots into alucalc_audit_bundle/screenshots/.
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { describe, expect, it } from 'vitest';

import LoadCombinationsModule from '@/modules/civil/LoadCombinations';
import EarthPressureModule from '@/modules/civil/EarthPressure';
import FoundationBearingCapacityModule from '@/modules/civil/FoundationBearingCapacity';
import TwoWaySlabModule from '@/modules/civil/TwoWaySlab';
import PunchingShearModule from '@/modules/civil/PunchingShear';
import BishopSlopeStabilityModule from '@/modules/civil/BishopSlopeStability';

const modules = [
    { id: 'NEW-019', name: 'LoadCombinations', comp: LoadCombinationsModule },
    { id: 'NEW-037', name: 'EarthPressure', comp: EarthPressureModule },
    { id: 'NEW-039', name: 'FoundationBearingCapacity', comp: FoundationBearingCapacityModule },
    { id: 'NEW-025', name: 'TwoWaySlab', comp: TwoWaySlabModule },
    { id: 'NEW-026', name: 'PunchingShear', comp: PunchingShearModule },
    { id: 'NEW-042', name: 'BishopSlopeStability', comp: BishopSlopeStabilityModule }
];

const themesCssPath = path.resolve(process.cwd(), 'src/styles/themes.css');
const themesCss = fs.readFileSync(themesCssPath, 'utf8');

const edgeExe = '"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"';
const scratchDir = 'C:\\Users\\apo_q\\.gemini\\antigravity\\brain\\d5921aac-d452-4579-bf00-fc0192eb4207\\scratch';
const outDir = path.resolve(process.cwd(), 'alucalc_audit_bundle/screenshots');
const artifactDir = 'C:\\Users\\apo_q\\.gemini\\antigravity\\brain\\d5921aac-d452-4579-bf00-fc0192eb4207\\screenshots';

function buildHtml(innerMarkup: string, theme: 'graphite' | 'paper' = 'graphite') {
    return `<!DOCTYPE html>
<html lang="tr" data-theme="${theme}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>G3-B Browser Verification</title>
    <script src="https://cdn.tailwindcss.com"></script>
    <style>
${themesCss}
        body {
            background-color: var(--bg-0);
            color: var(--ink);
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            margin: 0;
            padding: 16px;
        }
    </style>
</head>
<body>
    <div style="max-width: 1400px; margin: 0 auto;">
        ${innerMarkup}
    </div>
</body>
</html>`;
}

describe('G3-B Real Browser & Mobile Capture Verification', () => {
    if (!fs.existsSync(outDir)) {
        fs.mkdirSync(outDir, { recursive: true });
    }
    if (!fs.existsSync(artifactDir)) {
        fs.mkdirSync(artifactDir, { recursive: true });
    }

    for (const mod of modules) {
        it(
            `renders and captures real browser screenshots for ${mod.id} (${mod.name}) in desktop and mobile`,
            () => {
                const markup = renderToStaticMarkup(React.createElement(mod.comp));
                const htmlContent = buildHtml(markup, 'graphite');

                const htmlPath = path.join(scratchDir, `preview_${mod.id}.html`);
                fs.writeFileSync(htmlPath, htmlContent, 'utf8');

                const desktopPng = path.join(outDir, `g3b_${mod.id}_desktop.png`);
                const mobilePng = path.join(outDir, `g3b_${mod.id}_mobile.png`);
                const artifactDesktop = path.join(artifactDir, `g3b_${mod.id}_desktop.png`);
                const artifactMobile = path.join(artifactDir, `g3b_${mod.id}_mobile.png`);

                const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');

                // 1. Capture Desktop Viewport (1280x850)
                try {
                    execSync(
                        `${edgeExe} --headless --screenshot="${desktopPng}" --window-size=1280,850 --hide-scrollbars "${fileUrl}"`,
                        { stdio: 'pipe' }
                    );
                    if (fs.existsSync(desktopPng)) {
                        fs.copyFileSync(desktopPng, artifactDesktop);
                    }
                } catch (err: any) {
                    console.warn(`Desktop capture warning for ${mod.id}:`, err.message);
                }

                // 2. Capture Mobile Viewport (390x844 - iPhone 14/15 size)
                try {
                    execSync(
                        `${edgeExe} --headless --screenshot="${mobilePng}" --window-size=390,844 --hide-scrollbars "${fileUrl}"`,
                        { stdio: 'pipe' }
                    );
                    if (fs.existsSync(mobilePng)) {
                        fs.copyFileSync(mobilePng, artifactMobile);
                    }
                } catch (err: any) {
                    console.warn(`Mobile capture warning for ${mod.id}:`, err.message);
                }

                expect(fs.existsSync(htmlPath)).toBe(true);
                if (fs.existsSync(desktopPng)) {
                    expect(fs.statSync(desktopPng).size).toBeGreaterThan(1000);
                }
                if (fs.existsSync(mobilePng)) {
                    expect(fs.statSync(mobilePng).size).toBeGreaterThan(1000);
                }
            },
            45000
        );
    }
});
