/**
 * Starter calculation chains for the Flow template gallery and the empty state.
 * Built only from registered nodes; each one is checked by
 * src/tests/flow-workbench.test.ts to compute without errors.
 */

import type { FlowEdge, FlowNode } from '@/store/flowStore';
import type { FlowTemplate } from './types';

type NodeSpec = [id: string, schemaId: string, x: number, y: number, data?: Record<string, unknown>];
type EdgeSpec = [source: string, sourceHandle: string, target: string, targetHandle: string];

function build(nodes: NodeSpec[], edges: EdgeSpec[]): { nodes: FlowNode[]; edges: FlowEdge[] } {
    return {
        nodes: nodes.map(([id, schemaId, x, y, data]) => ({
            id,
            type: 'engineering',
            position: { x, y },
            data: { type: 'engineering', schemaId, ...(data ?? {}) } as FlowNode['data'],
        })),
        edges: edges.map(([source, sourceHandle, target, targetHandle]) => ({
            id: `edge-${source}-${sourceHandle}-${target}-${targetHandle}`,
            source,
            sourceHandle,
            target,
            targetHandle,
        })),
    };
}

export const FLOW_STARTER_TEMPLATES: FlowTemplate[] = [
    {
        id: 'starter-bolt-preload-check',
        title: 'Bolt preload → stress check',
        titleTr: 'Cıvata ön yükü → gerilme kontrolü',
        category: 'fasteners',
        standard: 'VDI 2230-1:2015',
        description: 'M12 8.8 bolt: VDI 2230 preload FM and torque MA, assembly stress σred vs Rp0.2, safety and utilisation checks.',
        descriptionTr: 'M12 8.8 cıvata: VDI 2230 ön yükü FM ve sıkma momenti MA, montaj gerilmesi σred / Rp0.2, emniyet ve kullanım oranı kontrolü.',
        tags: ['VDI 2230', 'bolt', 'preload', 'torque'],
        featured: true,
        ...build(
            [
                ['bolt', 'mech-vdi2230-preload', 0, 0, { size: 'M12', grade: '8.8', mu_thread: 0.12, mu_head: 0.12, utilization: 0.8, alpha_A: 1.6 }],
                ['sf', 'val-safety-factor', 420, 0],
                ['util', 'val-utilisation', 420, 220, { limit: 0.9 }],
                ['check', 'val-sf-check', 780, 0, { required: 1.0 }],
            ],
            [
                ['bolt', 'sigma_red', 'sf', 'stress_mpa'],
                ['bolt', 'Rp02', 'sf', 'yield_strength_mpa'],
                ['bolt', 'sigma_red', 'util', 'stress'],
                ['bolt', 'Rp02', 'util', 'allow'],
                ['sf', 'safety_factor', 'check', 'sf'],
            ],
        ),
    },
    {
        id: 'starter-shaft-sizing',
        title: 'Shaft sizing (DIN 743)',
        titleTr: 'Mil boyutlandırma (DIN 743)',
        category: 'powertrain',
        standard: 'DIN 743:2012',
        description: 'Motor power and speed → torque → DIN 743 fatigue safety at a shoulder; use goal seek on Ø d for S_D = 2.',
        descriptionTr: 'Motor gücü ve devri → moment → omuzda DIN 743 yorulma emniyeti; S_D = 2 için Ø d üzerinde hedef arama kullanın.',
        tags: ['DIN 743', 'shaft', 'fatigue', 'goal seek'],
        featured: true,
        ...build(
            [
                ['P', 'input-constant-power', 0, 0, { value: 7.5 }],
                ['n', 'input-constant-rpm', 0, 160, { value: 1450 }],
                ['Mb', 'input-constant-torque', 0, 320, { value: 60 }],
                ['pt', 'mech-power-torque', 360, 40],
                ['shaft', 'mech-din743-shaft', 720, 40, { d: 28, Rm: 700, Re: 490, notch: 'shoulder', D_d: 1.25, r_notch: 1.2, S_min: 2 }],
                ['check', 'val-sf-check', 1100, 40, { required: 2 }],
            ],
            [
                ['P', 'value', 'pt', 'power_kw'],
                ['n', 'value', 'pt', 'rpm'],
                ['pt', 'torque_nm', 'shaft', 'T'],
                ['Mb', 'value', 'shaft', 'Mb'],
                ['shaft', 'S_D', 'check', 'sf'],
            ],
        ),
    },
    {
        id: 'starter-gear-bearing-life',
        title: 'Gear → bearing life',
        titleTr: 'Dişli → rulman ömrü',
        category: 'gears',
        standard: 'ISO 6336 / ISO 281',
        description: 'Spur-gear mesh forces → two-bearing shaft reactions → ISO 281 life of both bearings and DIN 743 safety at the gear seat.',
        descriptionTr: 'Düz dişli kuvvetleri → iki rulmanlı mil tepkileri → her iki rulmanın ISO 281 ömrü ve dişli oturmasında DIN 743 emniyeti.',
        tags: ['ISO 281', 'ISO 6336', 'bearing', 'gear', 'DIN 743'],
        featured: true,
        ...build(
            [
                ['P', 'input-constant-power', 0, 0, { value: 7.5 }],
                ['n', 'input-constant-rpm', 0, 160, { value: 480 }],
                ['pt', 'mech-power-torque', 340, 0],
                ['gear', 'mech-gear-spur', 680, 0, { module_mm: 2.5, pinion_teeth: 24, gear_teeth: 60, face_width_mm: 30 }],
                ['react', 'mech-shaft-reactions', 1060, 0, { a: 55, L: 110 }],
                ['bA', 'mech-iso281-bearing', 1420, -120, { code: '6207', L_req: 20000 }],
                ['bB', 'mech-iso281-bearing', 1420, 360, { code: '6207', L_req: 20000 }],
                ['shaft', 'mech-din743-shaft', 1420, 840, { d: 35, notch: 'keyway', S_min: 1.5 }],
            ],
            [
                ['P', 'value', 'pt', 'power_kw'],
                ['n', 'value', 'pt', 'rpm'],
                ['pt', 'torque_nm', 'gear', 'torque_nm'],
                ['n', 'value', 'gear', 'rpm'],
                ['gear', 'Ft', 'react', 'Ft'],
                ['gear', 'Fr', 'react', 'Fr'],
                ['gear', 'pitch_diameter_mm', 'react', 'd_gear'],
                ['react', 'R_A', 'bA', 'Fr'],
                ['react', 'Fa_A', 'bA', 'Fa'],
                ['react', 'R_B', 'bB', 'Fr'],
                ['n', 'value', 'bA', 'rpm'],
                ['n', 'value', 'bB', 'rpm'],
                ['react', 'M_gear', 'shaft', 'Mb'],
                ['pt', 'torque_nm', 'shaft', 'T'],
            ],
        ),
    },
    {
        id: 'starter-spring-check',
        title: 'Compression spring check',
        titleTr: 'Basma yayı kontrolü',
        category: 'structural',
        standard: 'EN 13906-1',
        description: 'Helical compression spring rate, working length and static shear safety against a required minimum.',
        descriptionTr: 'Helisel basma yayının direngenliği, çalışma boyu ve gerekli minimuma göre statik kayma emniyeti.',
        tags: ['EN 13906-1', 'spring'],
        ...build(
            [
                ['spring', 'mech-en13906-spring', 0, 0],
                ['check', 'val-sf-check', 380, 0, { required: 1.15 }],
            ],
            [['spring', 'SF_static', 'check', 'sf']],
        ),
    },
    {
        id: 'starter-bearing-seat-fit',
        title: 'Bearing seat fit + life',
        titleTr: 'Rulman yatağı geçmesi + ömür',
        category: 'powertrain',
        standard: 'ISO 286 / ISO 281',
        description: 'Shaft seat H7/k6 tolerance for a 6206 bearing bore plus the bearing life at the given load and speed.',
        descriptionTr: '6206 rulman deliği için H7/k6 mil yatağı toleransı ve verilen yük/devirde rulman ömrü.',
        tags: ['ISO 286', 'ISO 281', 'fit'],
        ...build(
            [
                ['d', 'input-constant-diameter', 0, 0, { value: 30 }],
                ['fit', 'mech-iso286-fit', 340, 0, { fit: 'H7/k6' }],
                ['F', 'input-constant-force', 0, 200, { value: 2500 }],
                ['b', 'mech-iso281-bearing', 340, 220, { code: '6206' }],
            ],
            [
                ['d', 'value', 'fit', 'nominal'],
                ['F', 'value', 'b', 'Fr'],
            ],
        ),
    },
    {
        id: 'starter-unit-chain',
        title: 'Explicit unit conversion',
        titleTr: 'Açık birim dönüşümü',
        category: 'physics_dynamics',
        standard: 'ISO 80000',
        description: 'Ports never convert implicitly: rpm → rad/s and length → diameter are visible nodes in the graph.',
        descriptionTr: 'Portlar örtük dönüşüm yapmaz: rpm → rad/s ve uzunluk → çap grafikte görünür düğümlerdir.',
        tags: ['units', 'ISO 80000'],
        ...build(
            [
                ['n', 'input-constant-rpm', 0, 0, { value: 1450 }],
                ['w', 'conv-rpm-to-rad-s', 340, 0],
                ['L', 'input-constant-length', 0, 180, { value: 40 }],
                ['ld', 'conv-length-to-diameter', 340, 180],
                ['fit', 'mech-iso286-fit', 680, 180, { fit: 'H7/g6' }],
            ],
            [
                ['n', 'value', 'w', 'value'],
                ['L', 'value', 'ld', 'value'],
                ['ld', 'value', 'fit', 'nominal'],
            ],
        ),
    },
];
