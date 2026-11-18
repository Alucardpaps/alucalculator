'use client';

/**
 * The VR workshop room: an original, procedurally built engineering workshop (no downloaded models or
 * textures). Dark panelled shell, soft floor light strips, a tool wall, holographic-style wall
 * displays, side workbenches and a central holo-table on which the current 3D model floats as a
 * hologram. Stations (drafting table, calculator consoles) stand on the arc as furniture.
 *
 * Draw-call budget: the shell, the wall seams, the benches and the tool wall are each ONE merged or
 * instanced mesh; every geometry is built once (useMemo) and disposed on unmount.
 * In mixed reality (passthrough) the shell is hidden and only furniture / devices stay.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { useDesignStore, type DesignPart } from '@/design-studio/designStore';
import { createCustomGeometry } from '@/design-studio/geometryFactory';
import { outOfScope } from '@/design-studio/subAssemblyScope';
import { roomLayout, type RoomLayout } from './xrMedia';

const noRaycast = () => null;
const COL = {
  shell: '#0d1015',
  panel: '#161b22',
  seam: '#1f8fb8',
  strip: '#38bdf8',
  bench: '#232a33',
  benchTop: '#2f3742',
  tool: '#8b95a3',
  holo: '#38bdf8',
};

function box(w: number, h: number, d: number, x: number, y: number, z: number, rotY = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  return g;
}

/** Built once per mount (the room layout is constant), disposed on unmount. */
function useDisposable<T extends { dispose: () => void }>(make: () => T): T {
  const [v] = useState(make);
  useEffect(() => () => v.dispose(), [v]);
  return v;
}

/** Walls, ceiling beams and wall panels: one merged mesh. Emissive panel seams: a second one. */
function Shell({ L }: { L: RoomLayout }) {
  const shell = useDisposable(() => {
    const W = L.maxX - L.minX;
    const D = L.maxZ - L.minZ;
    const cx = (L.minX + L.maxX) / 2;
    const cz = (L.minZ + L.maxZ) / 2;
    const t = 0.12;
    const parts: THREE.BufferGeometry[] = [
      box(W + 2 * t, L.height, t, cx, L.height / 2, L.minZ - t / 2), // back
      box(W + 2 * t, L.height, t, cx, L.height / 2, L.maxZ + t / 2), // front
      box(t, L.height, D, L.minX - t / 2, L.height / 2, cz), // left
      box(t, L.height, D, L.maxX + t / 2, L.height / 2, cz), // right
      box(W + 2 * t, t, D + 2 * t, cx, L.height + t / 2, cz), // ceiling
    ];
    // ceiling beams
    for (let x = L.minX + 1.5; x < L.maxX; x += 2) parts.push(box(0.18, 0.22, D, x, L.height - 0.11, cz));
    // wall panels (slightly proud of the wall) with a dado rail
    for (let x = L.minX + 0.75; x < L.maxX; x += 1.5) parts.push(box(1.42, 2.3, 0.04, x, 1.45, L.minZ + 0.02));
    for (let z = L.minZ + 0.75; z < L.maxZ; z += 1.5) {
      parts.push(box(0.04, 2.3, 1.42, L.minX + 0.02, 1.45, z));
      parts.push(box(0.04, 2.3, 1.42, L.maxX - 0.02, 1.45, z));
    }
    const g = mergeGeometries(parts.map((p) => p.toNonIndexed()));
    parts.forEach((p) => p.dispose());
    return g;
  });
  const seams = useDisposable(() => {
    const parts: THREE.BufferGeometry[] = [];
    // thin glowing lines under the wall panels and along the ceiling edges
    parts.push(box(L.maxX - L.minX, 0.025, 0.02, 0, 0.28, L.minZ + 0.05));
    parts.push(box(0.02, 0.025, L.maxZ - L.minZ, L.minX + 0.05, 0.28, (L.minZ + L.maxZ) / 2));
    parts.push(box(0.02, 0.025, L.maxZ - L.minZ, L.maxX - 0.05, 0.28, (L.minZ + L.maxZ) / 2));
    parts.push(box(L.maxX - L.minX, 0.02, 0.03, 0, L.height - 0.25, L.minZ + 0.05));
    for (let x = L.minX + 1.5; x < L.maxX; x += 2) parts.push(box(0.05, 0.02, L.maxZ - L.minZ - 0.4, x, L.height - 0.23, (L.minZ + L.maxZ) / 2));
    const g = mergeGeometries(parts.map((p) => p.toNonIndexed()));
    parts.forEach((p) => p.dispose());
    return g;
  });
  return (
    <group name="xr-room-shell">
      <mesh geometry={shell} raycast={noRaycast}>
        <meshStandardMaterial color={COL.panel} roughness={0.85} metalness={0.25} />
      </mesh>
      <mesh geometry={seams} raycast={noRaycast}>
        <meshBasicMaterial color={COL.seam} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** Soft floor light strips: a ring around the holo-table and lines toward the stations (instanced). */
function FloorStrips({ L }: { L: RoomLayout }) {
  const mesh = useDisposable(() => {
    const n = 40;
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.006, 0.035), new THREE.MeshBasicMaterial({ color: COL.strip, toneMapped: false, transparent: true, opacity: 0.55 }), n);
    const o = new THREE.Object3D();
    let i = 0;
    // ring segments around the table
    const R = L.holo.radius + 0.35;
    for (let k = 0; k < 24; k++, i++) {
      const a = (k / 24) * Math.PI * 2;
      o.position.set(L.holo.x + Math.cos(a) * R, 0.004, L.holo.z + Math.sin(a) * R);
      o.rotation.set(0, -a + Math.PI / 2, 0);
      o.scale.set((2 * Math.PI * R) / 24 - 0.04, 1, 1);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    }
    // radial lines from the ring outward (to the arc)
    for (let k = 0; k < 16; k++, i++) {
      const a = Math.PI + (k / 15) * Math.PI; // the half in front (−Z)
      const r0 = R + 0.3;
      const r1 = 2.7;
      o.position.set(L.holo.x + Math.cos(a) * (r0 + r1) / 2, 0.004, L.holo.z + Math.sin(a) * (r0 + r1) / 2);
      o.rotation.set(0, -a, 0);
      o.scale.set(r1 - r0, 1, 0.5);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    }
    m.count = i;
    m.raycast = noRaycast as never;
    return { dispose: () => { m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose(); }, m };
  });
  return <primitive object={mesh.m} />;
}

/** Tool wall on the back wall: perforated board + tool silhouettes (instanced). */
function ToolWall({ L }: { L: RoomLayout }) {
  const tools = useDisposable(() => {
    const n = 26;
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: COL.tool, roughness: 0.4, metalness: 0.8 }), n);
    const o = new THREE.Object3D();
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const col = i % 13;
      const row = Math.floor(i / 13);
      const long = rnd() > 0.5;
      o.position.set(-3 + col * 0.46 + 0.23, 1.25 + row * 0.62, L.minZ + 0.09);
      o.rotation.set(0, 0, long ? (rnd() - 0.5) * 0.4 : 0);
      o.scale.set(long ? 0.05 : 0.12, long ? 0.38 + rnd() * 0.12 : 0.1 + rnd() * 0.1, 0.03);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    }
    m.raycast = noRaycast as never;
    return { dispose: () => { m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose(); }, m };
  });
  return (
    <group name="xr-tool-wall">
      <mesh position={[0, 1.55, L.minZ + 0.06]} raycast={noRaycast}>
        <boxGeometry args={[6.2, 1.5, 0.03]} />
        <meshStandardMaterial color={COL.bench} roughness={0.9} metalness={0.1} />
      </mesh>
      <primitive object={tools.m} />
    </group>
  );
}

/** Holographic-style wall displays: one canvas texture (abstract plots / grid, drawn once). */
function WallDisplays({ L }: { L: RoomLayout }) {
  const tex = useDisposable(() => {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 512;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(8,30,44,0.55)';
    g.fillRect(0, 0, 1024, 512);
    g.strokeStyle = 'rgba(56,189,248,0.25)';
    g.lineWidth = 1;
    for (let x = 0; x <= 1024; x += 32) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, 512);
      g.stroke();
    }
    for (let y = 0; y <= 512; y += 32) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(1024, y);
      g.stroke();
    }
    g.strokeStyle = 'rgba(125,211,252,0.9)';
    g.lineWidth = 3;
    g.beginPath();
    for (let x = 0; x <= 1024; x += 8) {
      const y = 300 - Math.sin(x / 70) * 80 * Math.exp(-x / 900) - x * 0.08;
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.strokeStyle = 'rgba(34,211,238,0.6)';
    g.beginPath();
    g.arc(820, 180, 110, 0, Math.PI * 2);
    g.moveTo(820 - 140, 180);
    g.lineTo(820 + 140, 180);
    g.moveTo(820, 40);
    g.lineTo(820, 320);
    g.stroke();
    g.fillStyle = 'rgba(186,230,253,0.95)';
    g.font = '600 34px system-ui, sans-serif';
    g.fillText('AluCAD OS · σ = M·c / I', 32, 60);
    g.font = '24px system-ui, sans-serif';
    g.fillText('ISO · DIN · VDI', 32, 470);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
  const panels: [number, number, number, number][] = [
    [-3.6, 2.15, L.minZ + 0.15, 0],
    [3.6, 2.15, L.minZ + 0.15, 0],
  ];
  return (
    <group name="xr-wall-displays">
      {panels.map(([x, y, z, r], i) => (
        <mesh key={i} position={[x, y, z]} rotation={[0, r, 0]} raycast={noRaycast}>
          <planeGeometry args={[2.2, 1.1]} />
          <meshBasicMaterial map={tex} transparent toneMapped={false} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      ))}
    </group>
  );
}

/** Two side workbenches (one merged mesh): the radio and the laptop stand on them. */
function Benches({ L }: { L: RoomLayout }) {
  const g = useDisposable(() => {
    const parts: THREE.BufferGeometry[] = [];
    for (const b of L.benches) {
      const cos = Math.cos(b.rotY);
      const sin = Math.sin(b.rotY);
      const at = (lx: number, lz: number): [number, number] => [b.x + lx * cos + lz * sin, b.z - lx * sin + lz * cos];
      const [tx, tz] = at(0, 0);
      parts.push(box(b.width, 0.05, 0.7, tx, 0.82, tz, b.rotY));
      for (const sx of [-1, 1]) {
        const [lx, lz] = at((sx * (b.width - 0.1)) / 2, 0);
        parts.push(box(0.06, 0.8, 0.6, lx, 0.4, lz, b.rotY));
      }
      const [bx, bz] = at(0, -0.3);
      parts.push(box(b.width, 0.5, 0.03, bx, 1.1, bz, b.rotY)); // back panel
    }
    const m = mergeGeometries(parts.map((p) => p.toNonIndexed()));
    parts.forEach((p) => p.dispose());
    return m;
  });
  return (
    <mesh geometry={g} raycast={noRaycast} name="xr-benches">
      <meshStandardMaterial color={COL.benchTop} roughness={0.6} metalness={0.4} />
    </mesh>
  );
}

const HOLO_MAT = new THREE.MeshBasicMaterial({
  color: COL.holo,
  transparent: true,
  opacity: 0.32,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
  toneMapped: false,
});

function useHoloParts(): DesignPart[] {
  const parts = useDesignStore((s) => s.parts);
  const subAssemblies = useDesignStore((s) => s.subAssemblies);
  const openSubAssemblyId = useDesignStore((s) => s.openSubAssemblyId);
  return useMemo(() => {
    const scope = { openSubAssemblyId, isWeldStudioOpen: false, editingWeldmentId: null, subAssemblies };
    return parts.filter((p) => p.visible !== false && !outOfScope(scope, p)).slice(0, 400);
  }, [parts, subAssemblies, openSubAssemblyId]);
}

/** The current 3D model as a slowly turning hologram above the holo-table (view only). */
function Hologram({ L }: { L: RoomLayout }) {
  const parts = useHoloParts();
  const group = useRef<THREE.Group>(null);
  const items = useMemo(
    () =>
      parts.map((p) => {
        let g: THREE.BufferGeometry | null = null;
        try {
          g = createCustomGeometry(p, false, p.holes ?? [], p.cuts ?? []);
          if (!g.boundingBox) g.computeBoundingBox();
        } catch {
          g = null;
        }
        const m = new THREE.Matrix4().compose(
          new THREE.Vector3(p.position.x / 10, p.position.y / 10, p.position.z / 10),
          new THREE.Quaternion().setFromEuler(new THREE.Euler((p.rotation.x * Math.PI) / 180, (p.rotation.y * Math.PI) / 180, (p.rotation.z * Math.PI) / 180)),
          new THREE.Vector3(p.scale.x, p.scale.y, p.scale.z),
        );
        return { id: p.id, g, m };
      }),
    [parts],
  );
  // fit: largest extent → 1.3 × table radius, lowest point 6 cm above the table top
  const fit = useMemo(() => {
    const b = new THREE.Box3();
    const t = new THREE.Box3();
    for (const it of items) if (it.g?.boundingBox) b.union(t.copy(it.g.boundingBox).applyMatrix4(it.m));
    if (b.isEmpty()) return null;
    const size = b.getSize(new THREE.Vector3());
    const c = b.getCenter(new THREE.Vector3());
    const s = (L.holo.radius * 1.3) / Math.max(size.x, size.y, size.z, 1e-6);
    return { s, c, minY: b.min.y };
  }, [items, L.holo.radius]);
  useFrame((_, d) => {
    if (group.current) group.current.rotation.y += d * 0.25;
  });
  if (!fit) return null;
  return (
    <group position={[L.holo.x, L.holo.height + 0.06, L.holo.z]}>
      <group ref={group} name="xr-hologram">
        <group scale={fit.s} position={[-fit.c.x * fit.s, -fit.minY * fit.s, -fit.c.z * fit.s]}>
          {items.map((it) =>
            it.g ? <mesh key={it.id} geometry={it.g} matrix={it.m} matrixAutoUpdate={false} material={HOLO_MAT} raycast={noRaycast} /> : null,
          )}
        </group>
      </group>
    </group>
  );
}

/** Central holo-table (the 3D studio station): base, glowing rim, emitter disc, light cone, hologram. */
export function HoloTable({ L = roomLayout() }: { L?: RoomLayout }) {
  const cone = useRef<THREE.MeshBasicMaterial>(null);
  useFrame((s) => {
    if (cone.current) cone.current.opacity = 0.07 + 0.03 * Math.sin(s.clock.elapsedTime * 1.7);
  });
  const { x, z, radius: r, height: h } = L.holo;
  return (
    <group name="xr-holo-table">
      <mesh position={[x, h / 2, z]} raycast={noRaycast}>
        <cylinderGeometry args={[r * 0.82, r * 0.95, h, 40]} />
        <meshStandardMaterial color={COL.bench} roughness={0.5} metalness={0.6} />
      </mesh>
      <mesh position={[x, h + 0.005, z]} rotation={[Math.PI / 2, 0, 0]} raycast={noRaycast}>
        <torusGeometry args={[r * 0.86, 0.012, 8, 64]} />
        <meshBasicMaterial color={COL.strip} toneMapped={false} />
      </mesh>
      <mesh position={[x, h + 0.008, z]} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
        <circleGeometry args={[r * 0.8, 48]} />
        <meshBasicMaterial color="#0b3a52" transparent opacity={0.8} toneMapped={false} />
      </mesh>
      <mesh position={[x, h + 0.5, z]} raycast={noRaycast}>
        <cylinderGeometry args={[r * 0.75, r * 0.8, 1, 40, 1, true]} />
        <meshBasicMaterial ref={cone} color={COL.holo} transparent opacity={0.08} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} toneMapped={false} />
      </mesh>
      <Hologram L={L} />
    </group>
  );
}

/** The room. `shell` = walls / floor decor (hidden in passthrough MR); furniture is always shown. */
export function WorkshopRoom({ shell, hub }: { shell: boolean; hub: boolean }) {
  const L = useMemo(() => roomLayout(), []);
  return (
    <group name="xr-workshop">
      {shell && (
        <>
          <Shell L={L} />
          <FloorStrips L={L} />
          <ToolWall L={L} />
          <WallDisplays L={L} />
        </>
      )}
      <Benches L={L} />
      {hub && <HoloTable L={L} />}
    </group>
  );
}
