'use client';

/**
 * Lazily loaded 3D preview of an exact gear / pulley outline (loaded via next/dynamic, ssr:false).
 * The solid is the kernel's watertight sweep (true helicoid for helical gears); this file only
 * builds Three.js buffers from it — geometry lives in useMemo and is disposed on change.
 */

import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { GearOutline } from '@/engines/gears';
import { sweepOutline, meshToGeometry, meshToStl } from '@/engines/gears/mesh';

interface Props {
    outline: GearOutline;
    faceWidth: number;
    twistPerMm: number;
    flange?: { diameter: number; thickness: number };
    name: string;
}

/** Three.js material colours (allowed exception to the token rule): machined steel / anodised alu. */
const METAL = '#b9c1ca';
const FLANGE = '#8d97a3';

export default function ExactGeometry3D({ outline, faceWidth, twistPerMm, flange, name }: Props) {
    const mesh = useMemo(
        () => sweepOutline(outline, { length: faceWidth, twistPerMm, maxStep: 0.03 }),
        [outline, faceWidth, twistPerMm],
    );
    const body = useMemo(() => meshToGeometry(mesh), [mesh]);

    const R = useMemo(() => Math.max(...outline.outer.map((p) => Math.hypot(p.x, p.y))), [outline]);
    const boreR = useMemo(() => {
        const inner = outline.holes.map((h) => Math.max(...h.map((p) => Math.hypot(p.x, p.y))));
        const centred = inner.filter((r, i) => {
            const h = outline.holes[i];
            const cx = h.reduce((s, p) => s + p.x, 0) / h.length;
            const cy = h.reduce((s, p) => s + p.y, 0) / h.length;
            return Math.hypot(cx, cy) < r * 0.05;
        });
        return centred.length ? Math.min(...centred) : 0;
    }, [outline]);

    const flangeGeo = useMemo(() => {
        if (!flange) return null;
        const shape = new THREE.Shape();
        shape.absarc(0, 0, flange.diameter / 2, 0, Math.PI * 2, false);
        if (boreR > 0) {
            const hole = new THREE.Path();
            hole.absarc(0, 0, boreR, 0, Math.PI * 2, true);
            shape.holes.push(hole);
        }
        return new THREE.ExtrudeGeometry(shape, { depth: flange.thickness, bevelEnabled: false, curveSegments: 96 });
    }, [flange, boreR]);

    useEffect(() => () => body.dispose(), [body]);
    useEffect(() => () => flangeGeo?.dispose(), [flangeGeo]);

    const stl = () => {
        const url = URL.createObjectURL(new Blob([meshToStl(mesh, name)], { type: 'model/stl' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `${name}.stl`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    // Camera on the bounding sphere (radius rb) so gears, wide rings and long pinions all fit.
    const rb = Math.hypot(Math.max(R, (flange?.diameter ?? 0) / 2), faceWidth / 2 + (flange?.thickness ?? 0));
    const span = rb * 3.2; // ≥ rb / sin(fov/2) keeps the whole bounding sphere in view
    return (
        <div className="relative rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-3)]">
            <div className="h-[340px]" data-testid="exact-geometry-3d">
                {/* Re-fit the camera when the part size changes noticeably (log-bucketed so typing does not churn contexts). */}
                <Canvas key={Math.round(Math.log2(rb) * 4)} camera={{ position: [span * 0.5, span * 0.62, span * 0.6], fov: 40, near: rb * 0.01, far: rb * 40 }} dpr={[1, 2]}>
                    <ambientLight intensity={0.6} />
                    <directionalLight position={[rb * 2, rb * 3, rb * 2]} intensity={1.1} />
                    <directionalLight position={[-rb * 2, -rb, -rb * 2]} intensity={0.35} />
                    <group rotation={[-Math.PI / 2, 0, 0]}>
                        <mesh geometry={body}>
                            <meshStandardMaterial color={METAL} metalness={0.25} roughness={0.45} />
                        </mesh>
                        {flangeGeo && flange && (
                            <>
                                <mesh geometry={flangeGeo} position={[0, 0, faceWidth / 2]}>
                                    <meshStandardMaterial color={FLANGE} metalness={0.2} roughness={0.55} />
                                </mesh>
                                <mesh geometry={flangeGeo} position={[0, 0, -faceWidth / 2 - flange.thickness]}>
                                    <meshStandardMaterial color={FLANGE} metalness={0.2} roughness={0.55} />
                                </mesh>
                            </>
                        )}
                    </group>
                    <OrbitControls makeDefault enableDamping={false} />
                </Canvas>
            </div>
            <div className="absolute right-1.5 top-1.5 flex gap-1">
                <span className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--muted)]">
                    {(mesh.indices.length / 3).toLocaleString()} tri
                </span>
                <button type="button" onClick={stl} className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-0.5 text-[10px] text-[var(--alu)] hover:bg-[var(--hover)] focus-visible:[box-shadow:var(--focus-ring)]">
                    STL
                </button>
            </div>
        </div>
    );
}
