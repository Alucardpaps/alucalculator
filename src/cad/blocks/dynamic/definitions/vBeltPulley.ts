/**
 * ⚡ Dynamic V-Belt Pulley Suite (DIN 2211 / ISO 4183)
 * 
 * AutoCAD-Grade Dynamic V-Belt Pulley:
 * - Profiles:
 *    - SPZ (9.7 x 8 mm - Kompakt Yüksek Hız)
 *    - SPA (12.7 x 10 mm - Standart Endüstriyel)
 *    - SPB (16.3 x 13 mm - Güçlü Ağır Sanayi)
 *    - SPC (22.0 x 18 mm - Ekstra Ağır Güç)
 * - Number of Grooves: 1 to 6 channels (Dynamic array stretch)
 * - Datum Diameter (dd): 63 mm to 630 mm
 * - Shaft Connection: Taper-Lock / DIN 6885 Keyway
 * - Views:
 *    - Axial Section (Yan Kesit — V-Kanal trapez profilleri, göbek, faturalar, kama kanalı)
 *    - Front Radial View (Ön Dairesel Görünüş — Bölüm dairesi, kollar, delik)
 * - 3D Solids: True multi-groove V-pulley solid
 */

import { CadEntity, createLineEntity, createCircleEntity, createPolylineEntity } from '../../../kernel/types';
import { DynamicBlockDef, DynamicGrip, DynamicPart3DDef } from '../types';
import { ISO4183_GROOVES, vGrooveGeometry, vGrooveRimContour, type VGrooveSection } from '../../../../engines/belts/vGroove';
import { getDin6885Keyway } from '../../../../engines/math/gear-involute-factory';

export interface VPulleyProfileSpec {
    lp: number;   // Datum width wd (mm)
    b: number;    // Groove edge height above the datum line, b min (mm)
    h: number;    // Total groove depth b + h min (mm)
    e: number;    // Groove spacing (mm)
    f: number;    // Edge distance, f min (mm)
    minDd: number;
}

/**
 * Narrow V-belt grooves from ISO 4183:1995 Table 2 (exact kernel: src/engines/belts/vGroove.ts).
 * Previous values used the BELT top width as b (9.7 / 12.7 / 16.3 / 22) and DIN-catalogue f values;
 * outside diameter was dd + 0.45·b_top (SPA: dd + 5.7) instead of dd + 2·b min (SPA: dd + 5.5).
 */
export const V_PULLEY_SPECS: Record<string, VPulleyProfileSpec> = Object.fromEntries(
    (['SPZ', 'SPA', 'SPB', 'SPC'] as const).map((k) => {
        const r = ISO4183_GROOVES[k];
        return [k, { lp: r.wd, b: r.bMin, h: r.bMin + r.hMin, e: r.e, f: r.fMin, minDd: r.ddMin }];
    }),
);

export const DYN_V_BELT_PULLEY: DynamicBlockDef = {
    id: 'dyn_v_belt_pulley',
    name: 'Dynamic V-Belt Pulley (DIN 2211 / ISO 4183)',
    nameTr: 'Dinamik V-Kayış Kasnağı (DIN 2211)',
    category: 'Mechanical',
    subcategory: 'Gears & Power Transmission',
    subcategoryTr: 'Dişli ve Güç Aktarımı',
    description: 'Professional-grade dynamic narrow V-belt pulley: SPZ, SPA, SPB, SPC profiles with 1 to 6 grooves, axial section and front views.',
    descriptionTr: 'DIN 2211 ve ISO 4183 normunda 1-6 kanallı SPZ, SPA, SPB, SPC dar V-kayış kasnakları; eksenel kesit ve ön görünüş.',
    icon: '⚡',
    calculatorRoute: '/belt-drive/',
    calculatorModuleType: 'belt-drive',
    calculatorLabelTr: 'V-Kayış & Kasnak Hesabına Git (DIN 2211)',
    citation: {
        tier: 1,
        standard: 'DIN 2211 / ISO 4183 / BS 3790',
        clause: 'Grooved pulleys for narrow V-belts (Groove sections SPZ, SPA, SPB, SPC)',
        description: 'Standard groove geometry: angle 34°/38°, pitch spacing e, edge margin f, datum diameter dd.'
    },
    linearParams: [
        {
            id: 'grooves',
            name: 'grooves',
            label: 'Number of Grooves',
            labelTr: 'Kanal Sayısı',
            min: 1,
            max: 6,
            step: 1,
            default: 2,
            unit: 'adet',
            axis: 'x'
        },
        {
            id: 'datumDiameter',
            name: 'datumDiameter',
            label: 'Datum Diameter (dd)',
            labelTr: 'Hesap Çapı / Bölüm Çapı (dd)',
            min: 63,
            max: 630,
            step: 5,
            default: 160,
            unit: 'mm',
            axis: 'both'
        },
        {
            id: 'boreDiameter',
            name: 'boreDiameter',
            label: 'Shaft Bore Diameter (d)',
            labelTr: 'Mil / Göbek Delik Çapı (d)',
            min: 12,
            max: 90,
            step: 2,
            default: 28,
            unit: 'mm',
            axis: 'both'
        }
    ],
    visibilityParam: {
        id: 'viewMode',
        name: 'viewMode',
        label: 'Projection View Mode',
        labelTr: 'Görünüş / Kesit Tipi',
        states: [
            { id: 'axial_section', label: 'Axial Cross-Section (Mil Boyu Kesit)', labelTr: 'Mil Boyu Eksenel Kesit' },
            { id: 'radial_front', label: 'Radial Front View (Ön Dairesel Görünüş)', labelTr: 'Ön Dairesel Görünüş' }
        ],
        default: 'axial_section'
    },
    lookupParams: [
        {
            id: 'profileType',
            name: 'profileType',
            label: 'V-Belt Profile Standard',
            labelTr: 'V-Kayış Profil Standardı',
            options: [
                { id: 'SPZ', label: 'SPZ (9.7 x 8 mm — Min dd=63 mm)', values: { profileType: 'SPZ' } },
                { id: 'SPA', label: 'SPA (12.7 x 10 mm — Min dd=90 mm)', values: { profileType: 'SPA' } },
                { id: 'SPB', label: 'SPB (16.3 x 13 mm — Min dd=140 mm)', values: { profileType: 'SPB' } },
                { id: 'SPC', label: 'SPC (22.0 x 18 mm — Min dd=224 mm)', values: { profileType: 'SPC' } }
            ],
            default: 'SPA'
        }
    ],
    defaultValues: {
        profileType: 'SPA',
        grooves: 2,
        datumDiameter: 160,
        boreDiameter: 28,
        viewMode: 'axial_section'
    },
    generate2D: (params, basePoint = { x: 0, y: 0 }) => {
        const profKey = (String(params.profileType || 'SPA') in V_PULLEY_SPECS ? String(params.profileType || 'SPA') : 'SPA') as VGrooveSection;
        const spec = V_PULLEY_SPECS[profKey];
        const grooves = Math.max(1, Math.min(6, Math.round(Number(params.grooves) || 2)));
        const dd = Math.max(spec.minDd, Number(params.datumDiameter) || 160);
        const g = vGrooveGeometry({ section: profKey, dd, grooves });
        const bore = Math.max(10, Math.min(g.dr * 0.6, Number(params.boreDiameter) || 28));
        const viewMode = String(params.viewMode || 'axial_section');

        const faceW = g.faceWidth;
        const radOut = g.de / 2;
        const radBore = bore / 2;
        // Hub boss: drafting proportion (not standardised), kept inside the groove root.
        const radHub = Math.min(g.dr / 2 - 4, Math.max(bore * 0.85, bore / 2 + 15));
        const hubW = faceW + 10;
        const kw = getDin6885Keyway(bore);

        const entities: CadEntity[] = [];
        const layerRims = 'layer-mech';
        const layerGrooves = 'layer-accent';
        const layerRef = 'layer-ref';

        const colorBody = '#3ad0e6';
        const colorGroove = '#fb923c';
        const colorRef = '#64748b';
        const P = (z: number, r: number) => ({ x: basePoint.x + z, y: basePoint.y + r });

        if (viewMode === 'axial_section') {
            // Shaft centre line
            entities.push(createLineEntity(P(-hubW / 2 - 15, 0), P(hubW / 2 + 15, 0), layerRef, colorRef));
            for (const sgn of [1, -1]) {
                // Rim with the exact ISO 4183 grooves (trapezoid to h min, flat bottom), web, hub.
                const rim = vGrooveRimContour(g).map((p) => P(p.z, sgn * p.r));
                const web = Math.max(4, Math.min(faceW, 0.35 * faceW + 6));
                const rimInner = g.dr / 2 - Math.max(4, 0.45 * g.h);
                const outline = [
                    ...rim,
                    P(faceW / 2, sgn * rimInner),
                    P(web / 2, sgn * rimInner),
                    P(web / 2, sgn * radHub),
                    P(hubW / 2, sgn * radHub),
                    P(hubW / 2, sgn * radBore),
                    P(-hubW / 2, sgn * radBore),
                    P(-hubW / 2, sgn * radHub),
                    P(-web / 2, sgn * radHub),
                    P(-web / 2, sgn * rimInner),
                    P(-faceW / 2, sgn * rimInner),
                ];
                entities.push(createPolylineEntity(outline, true, layerRims, colorBody));
                // Datum line (dd) across the grooves
                entities.push(createLineEntity(P(-faceW / 2, sgn * g.dd / 2), P(faceW / 2, sgn * g.dd / 2), layerGrooves, colorGroove));
            }
            // Hub keyseat (DIN 6885-1, hub depth t2) in the upper half
            entities.push(createPolylineEntity([
                P(-hubW / 2, radBore), P(-hubW / 2, radBore + kw.depth), P(hubW / 2, radBore + kw.depth), P(hubW / 2, radBore),
            ], false, layerRims, colorBody));
        } else {
            // Front view: outside diameter de, datum diameter dd (reference), groove root, hub, bore
            entities.push(createCircleEntity(basePoint, radOut, layerRims, colorBody));
            entities.push(createCircleEntity(basePoint, dd / 2, layerRef, colorRef));
            entities.push(createCircleEntity(basePoint, g.dr / 2, layerGrooves, colorGroove));
            entities.push(createCircleEntity(basePoint, radHub, layerRims, colorBody));
            // Bore with DIN 6885-1 hub keyseat (width b, depth t2 from the bore)
            const halfB = kw.width / 2;
            const chord = Math.sqrt(Math.max(0, radBore * radBore - halfB * halfB));
            const a0 = Math.atan2(chord, halfB); // right edge of the keyseat opening
            const bore: { x: number; y: number }[] = [];
            const start = Math.PI - a0, end = a0 + 2 * Math.PI; // bore arc outside the keyseat only
            for (let i = 0; i <= 48; i++) {
                const a = start + ((end - start) * i) / 48;
                bore.push({ x: basePoint.x + radBore * Math.cos(a), y: basePoint.y + radBore * Math.sin(a) });
            }
            bore.push({ x: basePoint.x + halfB, y: basePoint.y + radBore + kw.depth });
            bore.push({ x: basePoint.x - halfB, y: basePoint.y + radBore + kw.depth });
            entities.push(createPolylineEntity(bore, true, layerRims, colorBody));
        }

        return entities;
    },
    generate3D: (params, basePos = { x: 0, y: 0, z: 0 }) => {
        const profKey = String(params.profileType || 'SPA');
        const spec = V_PULLEY_SPECS[profKey] || V_PULLEY_SPECS['SPA'];
        const grooves = Math.max(1, Math.min(6, Math.round(Number(params.grooves) || 2)));
        const dd = Math.max(spec.minDd, Number(params.datumDiameter) || 160);
        const bore = Math.max(10, Math.min(dd * 0.6, Number(params.boreDiameter) || 28));
        const faceW = (grooves - 1) * spec.e + 2 * spec.f;

        const parts: DynamicPart3DDef[] = [
            {
                id: `v_pulley_${Date.now()}`,
                name: `DIN 2211 V-Kasnak (${profKey}, ${grooves} Kanallı, dd=Ø${dd} mm, delik=Ø${bore} mm)`,
                kind: 'pulley',
                color: '#3ad0e6',
                position: { x: basePos.x, y: basePos.y, z: basePos.z },
                rotation: { x: 90, y: 0, z: 0 },
                params: {
                    form: 'v-belt',
                    beltProfile: profKey,
                    grooves,
                    diameter: dd + 2 * spec.b, // de = dd + 2·b min (ISO 4183)
                    pitchDiameter: dd,
                    bore,
                    depth: faceW
                },
                designStandard: 'DIN 2211 / ISO 4183'
            }
        ];

        return parts;
    },
    getGrips: (params, basePoint = { x: 0, y: 0 }) => {
        const profKey = String(params.profileType || 'SPA');
        const spec = V_PULLEY_SPECS[profKey] || V_PULLEY_SPECS['SPA'];
        const grooves = Math.max(1, Math.min(6, Math.round(Number(params.grooves) || 2)));
        const dd = Math.max(spec.minDd, Number(params.datumDiameter) || 160);
        const faceW = (grooves - 1) * spec.e + 2 * spec.f;

        const grips: DynamicGrip[] = [
            // Datum Diameter Stretch Grip
            {
                id: 'grip_pulley_dd',
                type: 'stretch',
                paramId: 'datumDiameter',
                position: { x: basePoint.x, y: basePoint.y + dd / 2 },
                direction: { x: 0, y: 1 },
                tooltip: `Grip: Bölüm Çapını Esnet (dd=Ø${dd} mm)`,
                tooltipTr: `Grip: Bölüm Çapını Esnet (dd=Ø${dd} mm)`
            },
            // Grooves Linear Count Grip
            {
                id: 'grip_pulley_grooves',
                type: 'stretch',
                paramId: 'grooves',
                position: { x: basePoint.x + faceW / 2, y: basePoint.y },
                direction: { x: 1, y: 0 },
                tooltip: `Grip: Kanal Sayısı (${grooves} Kanal — ${faceW} mm genişlik)`,
                tooltipTr: `Grip: Kanal Sayısı (${grooves} Kanal — ${faceW} mm genişlik)`
            },
            // View Mode Visibility Grip
            {
                id: 'grip_pulley_vis',
                type: 'visibility',
                paramId: 'viewMode',
                position: { x: basePoint.x - 30, y: basePoint.y - 30 },
                tooltip: 'Görünüş Tipi (Eksenel Kesit / Ön Radyal Görünüş)',
                tooltipTr: 'Görünüş Tipi (Eksenel Kesit / Ön Radyal Görünüş)'
            }
        ];

        return grips;
    }
};
