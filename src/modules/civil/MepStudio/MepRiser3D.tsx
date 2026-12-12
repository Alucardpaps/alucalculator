'use client';
/**
 * MEP Studio — 3D coordination view. Rendering only: every position comes from
 * MepLayout computed by engine.ts. Loaded with next/dynamic (ssr: false).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { Discipline, MepLayout } from './engine/types';
import { useTheme } from '@/lib/theme/themeStore';
import { DISCIPLINE_TOKEN } from './disciplineTokens';


interface Props {
  layout: MepLayout;
  length_m: number;
  width_m: number;
  floorHeight_m: number;
  visible: Record<Discipline, boolean>;
}

function readColors(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const cs = getComputedStyle(document.documentElement);
  const out: Record<string, string> = {};
  for (const v of ['--bg-0', '--bg-3', '--line', '--line-strong', '--alu-dim', ...Object.values(DISCIPLINE_TOKEN)]) {
    out[v] = cs.getPropertyValue(v).trim() || '#888888';
  }
  return out;
}

function Heads({ heads, floors, color }: { heads: MepLayout['heads']; floors: { z: number }[]; color: string }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const count = heads.length * floors.length;
  // display size, not to scale
  const geom = useMemo(() => new THREE.SphereGeometry(0.22, 8, 6), []);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const mat = new THREE.Matrix4();
    let i = 0;
    for (const f of floors) for (const h of heads) m.setMatrixAt(i++, mat.makeTranslation(h.x_m, f.z, h.y_m));
    m.instanceMatrix.needsUpdate = true;
  }, [heads, floors]);
  useEffect(() => () => geom.dispose(), [geom]);
  return (
    <instancedMesh ref={ref} args={[geom, undefined, count]} key={count}>
      <meshStandardMaterial color={color} />
    </instancedMesh>
  );
}

export default function MepRiser3D({ layout, length_m, width_m, floorHeight_m, visible }: Props) {
  const { theme } = useTheme();
  const [c, setC] = useState<Record<string, string>>(readColors);
  useEffect(() => {
    // tokens change with <html data-theme>; read after the attribute flips
    const id = window.requestAnimationFrame(() => setC(readColors()));
    return () => window.cancelAnimationFrame(id);
  }, [theme]);

  const slabGeom = useMemo(() => new THREE.BoxGeometry(length_m, 0.06, width_m), [length_m, width_m]);
  const slabEdges = useMemo(() => new THREE.EdgesGeometry(slabGeom), [slabGeom]);
  const shaftGeom = useMemo(
    () => new THREE.BoxGeometry(layout.shaft.w_m, layout.floors.length * floorHeight_m, layout.shaft.d_m),
    [layout.shaft.w_m, layout.shaft.d_m, layout.floors.length, floorHeight_m],
  );
  const shaftEdges = useMemo(() => new THREE.EdgesGeometry(shaftGeom), [shaftGeom]);
  const riserGeoms = useMemo(
    () => layout.risers.map((r) => new THREE.CylinderGeometry(r.d_m / 2, r.d_m / 2, r.z1_m - r.z0_m, 16)),
    [layout.risers],
  );
  const mainGeoms = useMemo(
    () => layout.mains.map((m) => new THREE.BoxGeometry(m.x1_m - m.x0_m, m.h_m, m.w_m)),
    [layout.mains],
  );
  useEffect(
    () => () => {
      slabGeom.dispose();
      slabEdges.dispose();
      shaftGeom.dispose();
      shaftEdges.dispose();
      riserGeoms.forEach((g) => g.dispose());
      mainGeoms.forEach((g) => g.dispose());
    },
    [slabGeom, slabEdges, shaftGeom, shaftEdges, riserGeoms, mainGeoms],
  );
  const headFloors = useMemo(
    () => layout.floors.map((f) => ({ z: f.z_m + floorHeight_m - 0.35 - 0.06 })),
    [layout.floors, floorHeight_m],
  );

  const H = layout.floors.length * floorHeight_m;
  const span = Math.max(length_m, width_m, H);
  const col = (d: Discipline) => c[DISCIPLINE_TOKEN[d]] ?? '#888888';

  return (
    <Canvas
      camera={{ position: [span * 0.9, span * 0.65, span * 1.15], fov: 38, near: 0.1, far: span * 20 }}
      dpr={[1, 2]}
      style={{ background: c['--bg-0'] }}
      aria-label="3D MEP coordination view"
    >
      <ambientLight intensity={0.75} />
      <directionalLight position={[span, span * 2, span]} intensity={0.8} />
      <group position={[-length_m / 2, -H / 2, -width_m / 2]}>
        {layout.floors.map((f) => (
          <group key={f.level} position={[length_m / 2, f.z_m, width_m / 2]}>
            <mesh geometry={slabGeom}>
              <meshStandardMaterial color={c['--bg-3']} transparent opacity={0.35} depthWrite={false} />
            </mesh>
            <lineSegments geometry={slabEdges}>
              <lineBasicMaterial color={c['--line-strong']} />
            </lineSegments>
          </group>
        ))}
        <lineSegments geometry={shaftEdges} position={[layout.shaft.x_m + layout.shaft.w_m / 2, H / 2, layout.shaft.y_m + layout.shaft.d_m / 2]}>
          <lineBasicMaterial color={c['--alu-dim']} />
        </lineSegments>
        {layout.risers.map((r, i) =>
          visible[r.discipline] ? (
            <mesh key={r.id} geometry={riserGeoms[i]} position={[r.x_m, (r.z0_m + r.z1_m) / 2, r.y_m]}>
              <meshStandardMaterial color={col(r.discipline)} />
            </mesh>
          ) : null,
        )}
        {layout.mains.map((m, i) =>
          visible[m.discipline] ? (
            <mesh key={m.id} geometry={mainGeoms[i]} position={[(m.x0_m + m.x1_m) / 2, m.z_m, m.y_m]}>
              <meshStandardMaterial color={col(m.discipline)} transparent opacity={0.85} />
            </mesh>
          ) : null,
        )}
        {visible.fire && <Heads heads={layout.heads} floors={headFloors} color={col('fire')} />}
      </group>
      <OrbitControls makeDefault enableDamping />
    </Canvas>
  );
}
