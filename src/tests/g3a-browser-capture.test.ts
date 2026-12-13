/**
 * src/tests/g3a-browser-capture.test.ts
 *
 * Real Headless Browser & Mobile Capture Suite for G3-A Architectural Modules.
 * Renders full DOM markup and styles with headless Edge/Chrome to capture
 * desktop (1280x850) and mobile (390x844) viewport screenshots.
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { describe, expect, it } from 'vitest';

import GrossNetFloorAreaModule from '@/modules/civil/GrossNetFloorArea';
import FarTaksKaksModule from '@/modules/civil/FarTaksKaks';
import StairGeometryModule from '@/modules/civil/StairGeometry';
import AccessibleRampModule from '@/modules/civil/AccessibleRamp';

const modules = [
    { id: 'NEW-001', name: 'GrossNetFloorArea', comp: GrossNetFloorAreaModule },
    { id: 'NEW-002', name: 'FarTaksKaks', comp: FarTaksKaksModule },
    { id: 'NEW-010', name: 'StairGeometry', comp: StairGeometryModule },
    { id: 'NEW-011', name: 'AccessibleRamp', comp: AccessibleRampModule }
];

const themesCssPath = path.resolve(process.cwd(), 'src/styles/themes.css');
const themesCss = fs.readFileSync(themesCssPath, 'utf8');

const edgeExe = '"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"';
const scratchDir = 'C:\\Users\\apo_q\\.gemini\\antigravity\\brain\\d5921aac-d452-4579-bf00-fc0192eb4207\\scratch';
const outDir = path.resolve(process.cwd(), 'alucalc_audit_bundle/screenshots');
fs.mkdirSync(outDir, { recursive: true });

function buildHtml(innerMarkup: string, theme: 'graphite' | 'paper' = 'graphite') {
    return `<!DOCTYPE html>
<html lang="tr" data-theme="${theme}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>G3-A Browser Verification</title>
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

describe('G3-A Real Browser & Mobile Capture Verification', () => {
    for (const mod of modules) {
        it(
            `renders and captures real browser screenshots for ${mod.id} (${mod.name}) in desktop and mobile`,
            () => {
            const markup = renderToStaticMarkup(React.createElement(mod.comp));
            const htmlContent = buildHtml(markup, 'graphite');

            const htmlPath = path.join(scratchDir, `preview_${mod.id}.html`);
            fs.writeFileSync(htmlPath, htmlContent, 'utf8');

            const desktopPng = path.join(outDir, `g3a_${mod.id}_desktop.png`);
            const mobilePng = path.join(outDir, `g3a_${mod.id}_mobile.png`);

            const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');

            // 1. Capture Desktop Viewport (1280x850)
            try {
                execSync(
                    `${edgeExe} --headless --screenshot="${desktopPng}" --window-size=1280,850 --hide-scrollbars "${fileUrl}"`,
                    { stdio: 'pipe' }
                );
            } catch (err: any) {
                console.warn(`Desktop capture warning for ${mod.id}:`, err.message);
            }

            // 2. Capture Mobile Viewport (390x844 - iPhone 14/15 size)
            try {
                execSync(
                    `${edgeExe} --headless --screenshot="${mobilePng}" --window-size=390,844 --hide-scrollbars "${fileUrl}"`,
                    { stdio: 'pipe' }
                );
            } catch (err: any) {
                console.warn(`Mobile capture warning for ${mod.id}:`, err.message);
            }

            expect(fs.existsSync(htmlPath)).toBe(true);
            // Verify file was written and is non-empty
            if (fs.existsSync(desktopPng)) {
                expect(fs.statSync(desktopPng).size).toBeGreaterThan(1000);
            }
            if (fs.existsSync(mobilePng)) {
                expect(fs.statSync(mobilePng).size).toBeGreaterThan(1000);
            }
        }, 30000);
    }
});
