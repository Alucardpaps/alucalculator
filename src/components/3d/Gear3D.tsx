'use client';

import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { generateInvoluteGear, gearOutline as kernelGearOutline, helixTwistRate, type InvoluteGearInput } from '@/engines/gears';
import { meshToGeometry, sweepOutline } from '@/engines/gears/mesh';

interface Gear3DProps {
    gearModule: number;
    teeth: number;
    faceWidth: number;
    helixAngle?: number;
    pressureAngle?: number;
    profileShift?: number; // x
    color?: string;
    position?: [number, number, number];
    rotation?: [number, number, number]; // Additional rotation
    speed?: number; // For animation
}

export function Gear3D({
    gearModule,
    teeth,
    faceWidth,
    helixAngle = 0,
    pressureAngle = 20,
    profileShift = 0,
    color = '#6366f1',
    position = [0, 0, 0],
    rotation = [0, 0, 0]
}: Gear3DProps) {

    // Exact teeth from the shared kernel (src/engines/gears): involute flanks, trochoidal root,
    // true helicoid sweep for helical gears (ISO 21771 / ISO 53, generating-cutter envelope).
    const { geometry, boreRadius, pitchRadius } = useMemo(() => {
        const input: InvoluteGearInput = {
            module: gearModule,
            z: teeth,
            alphaDeg: pressureAngle,
            x: profileShift,
            betaDeg: Math.abs(helixAngle),
            hand: helixAngle < 0 ? 'left' : 'right',
            faceWidth,
        };
        const tol = Math.max(0.002, gearModule * 0.01);
        const g = generateInvoluteGear(input, tol);
        const rf = g.data.df / 2;
        const boreRadius = Math.min(Math.max(gearModule * 1.2, rf * 0.25), rf * 0.65);
        const outline = kernelGearOutline({ ...input, boreDiameter: 2 * boreRadius }, tol);
        const mesh = sweepOutline(outline, { length: faceWidth, twistPerMm: helixTwistRate(g.data), z0: 0 });
        return { geometry: meshToGeometry(mesh), boreRadius, pitchRadius: g.data.d / 2 };
    }, [gearModule, teeth, pressureAngle, profileShift, faceWidth, helixAngle]);

    useEffect(() => () => geometry.dispose(), [geometry]);

    const ringInner = boreRadius * 1.25;
    const ringOuter = Math.max(ringInner + gearModule * 0.8, pitchRadius * 0.75);
    const showMachinedRings = ringOuter > ringInner && ringOuter < pitchRadius * 0.9;

    return (
        <group position={position} rotation={rotation}>
            {/* Perfectly center the visual mass of the extruded gear along the Z axis */}
            <group position={[0, 0, -faceWidth / 2]}>
                
                {/* Main Forged/Machined Gear Body */}
                <mesh geometry={geometry} castShadow receiveShadow>
                    <meshStandardMaterial
                        color={color}
                        metalness={0.88}
                        roughness={0.15}
                        envMapIntensity={1.3}
                    />
                </mesh>

                {/* Polished Surface Relief Accents (Web Faces) */}
                {showMachinedRings && (
                    <>
                        {/* Front Recessed Relief Ring */}
                        <mesh position={[0, 0, faceWidth + 0.01]}>
                            <ringGeometry args={[ringInner, ringOuter, 64]} />
                            <meshStandardMaterial color={color} metalness={0.6} roughness={0.4} side={THREE.DoubleSide} />
                        </mesh>
                        {/* Back Recessed Relief Ring */}
                        <mesh position={[0, 0, -0.01]} rotation={[0, Math.PI, 0]}>
                            <ringGeometry args={[ringInner, ringOuter, 64]} />
                            <meshStandardMaterial color={color} metalness={0.6} roughness={0.4} side={THREE.DoubleSide} />
                        </mesh>
                    </>
                )}

                {/* Internal Inner Keyway Bore Surface Highlight */}
                <mesh position={[0, 0, faceWidth / 2]} rotation={[Math.PI / 2, 0, 0]}>
                    <cylinderGeometry args={[boreRadius * 0.99, boreRadius * 0.99, faceWidth * 1.02, 48]} />
                    <meshStandardMaterial color="#030712" metalness={0.3} roughness={0.7} side={THREE.BackSide} />
                </mesh>

            </group>
        </group>
    );
}

