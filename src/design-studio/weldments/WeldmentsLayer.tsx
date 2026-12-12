/**
 * 🧑‍🏭 WELDMENTS 3D LAYER (CUTTABLE ISO 2553 WELD BEADS & SYMBOLS)
 *
 * Renders physical solid weld beads in the 3D scene.
 * Each weld bead is cuttable via CSG subtraction and responds to click selection.
 */

'use client';

import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useDesignStore } from '../designStore';
import { createCuttableWeldGeometry, buildJointBeadGeometry } from './weldGeometryFactory';
import { liveJoint } from './weldJoint';
import { machinedWeldment, weldmentToWorldCm, WELD_SOLID_PREFIX } from './weldmentFeatures';
import { outOfScope } from '../subAssemblyScope';
import type { DesignPart } from '../designStore';
import type { WeldBead } from './weldmentTypes';

function SingleWeldBeadMesh({
  bead,
  isSelected,
  onSelect,
}: {
  bead: WeldBead;
  isSelected: boolean;
  onSelect: () => void;
}) {
  const globalCuts = useDesignStore((s) => s.cuts);
  const globalHoles = useDesignStore((s) => s.holes);

  // Generate 3D solid cuttable geometry (CSG subtracted)
  const geom = useMemo(() => {
    return createCuttableWeldGeometry(bead, globalCuts, globalHoles);
  }, [
    bead.type,
    bead.legSizeMm,
    bead.lengthMm,
    bead.grooveAngleDeg,
    bead.rootOpeningMm,
    bead.intermittent,
    bead.segmentLengthMm,
    bead.pitchMm,
    bead.cuts,
    bead.holes,
    globalCuts,
    globalHoles,
  ]);

  // Edges geometry for crisp technical CAD contour
  const edgesGeom = useMemo(() => {
    if (!geom) return null;
    return new THREE.EdgesGeometry(geom, 25);
  }, [geom]);

  const pos: [number, number, number] = [
    (bead.position?.x || 0) / 10,
    (bead.position?.y || 0) / 10,
    (bead.position?.z || 0) / 10,
  ];

  const rot: [number, number, number] = [
    ((bead.rotation?.x || 0) * Math.PI) / 180,
    ((bead.rotation?.y || 0) * Math.PI) / 180,
    ((bead.rotation?.z || 0) * Math.PI) / 180,
  ];

  // ISO 2553 §8 side: the other-side run is the arrow-side bead mirrored about the joint
  // root, which sits at the bead's local min-X after geom.center() (x = -leg/2).
  const leg = Math.max(0.1, (bead.legSizeMm || 5) / 10);
  const side = bead.side || 'arrow';

  return (
    <group position={pos} rotation={rot}>
      {side === 'arrow' || side === 'both' ? (
        <BeadBody geom={geom} edgesGeom={edgesGeom} isSelected={isSelected} color={bead.color} onSelect={onSelect} />
      ) : null}
      {side === 'other' || side === 'both' ? (
        <group position={[-leg, 0, 0]} scale={[-1, 1, 1]}>
          <BeadBody geom={geom} edgesGeom={edgesGeom} isSelected={isSelected} color={bead.color} onSelect={onSelect} mirrored />
        </group>
      ) : null}
    </group>
  );
}

function BeadBody({
  geom,
  edgesGeom,
  isSelected,
  color,
  onSelect,
  mirrored,
}: {
  geom: THREE.BufferGeometry;
  edgesGeom: THREE.EdgesGeometry | null;
  isSelected: boolean;
  color?: string;
  onSelect: () => void;
  mirrored?: boolean;
}) {
  const bead = { color };
  return (
    <group>
      {/* Physical 3D Weld Solid */}
      <mesh
        geometry={geom}
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          color={isSelected ? '#38bdf8' : bead.color || '#f59e0b'}
          metalness={0.75}
          roughness={0.35}
          emissive={isSelected ? '#0284c7' : '#000000'}
          emissiveIntensity={isSelected ? 0.35 : 0}
          side={mirrored ? THREE.DoubleSide : THREE.FrontSide}
        />
      </mesh>

      {/* CAD Characteristic Weld Contour Lines */}
      {edgesGeom && (
        <lineSegments geometry={edgesGeom}>
          <lineBasicMaterial
            color={isSelected ? '#38bdf8' : '#78350f'}
            linewidth={isSelected ? 2 : 1}
          />
        </lineSegments>
      )}
    </group>
  );
}

/**
 * Bead of a face-picked joint: rebuilt from the members' current poses, so it follows them.
 * Turns red when member B's face has moved off the joint line (the weld no longer fits).
 */
function JointBeadMesh({ bead, partA, partB, isSelected, onSelect }: {
  bead: WeldBead; partA: DesignPart; partB: DesignPart | undefined; isSelected: boolean; onSelect: () => void;
}) {
  const poseKey = (p?: DesignPart) => (p ? `${p.position.x},${p.position.y},${p.position.z},${p.rotation.x},${p.rotation.y},${p.rotation.z}` : '');
  const live = useMemo(
    () => liveJoint(bead.joint!, partA, partB),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bead.joint, poseKey(partA), poseKey(partB)],
  );
  const geom = useMemo(
    () => buildJointBeadGeometry(bead, live),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [live, bead.type, bead.legSizeMm, bead.lengthMm, bead.rootOpeningMm, bead.intermittent, bead.segmentLengthMm, bead.pitchMm],
  );
  // a weldment with post-weld features shows the machined bead (cuts go through the welds too)
  const mw = useDesignStore((s) => (partA.subAssemblyId ? machinedWeldment(s.parts, s.subAssemblies, s.weldBeads, partA.subAssemblyId) : null));
  const machined = useMemo(() => {
    if (!mw) return null;
    const b = mw.byOwner.get(`${WELD_SOLID_PREFIX}${bead.id}`);
    return b ? weldmentToWorldCm(b, mw.base) : new THREE.BufferGeometry();
  }, [mw, bead.id]);
  const shown = machined ?? geom;
  const edges = useMemo(() => new THREE.EdgesGeometry(shown, 25), [shown]);
  useEffect(() => () => { geom.dispose(); }, [geom]);
  useEffect(() => () => { edges.dispose(); machined?.dispose(); }, [edges, machined]);
  const color = !live.attached ? '#ef4444' : isSelected ? '#38bdf8' : bead.color || '#f59e0b';
  return (
    <group>
      <mesh
        geometry={shown}
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
        castShadow
      >
        <meshStandardMaterial
          color={color}
          metalness={0.75}
          roughness={0.35}
          side={THREE.DoubleSide}
          emissive={isSelected ? '#0284c7' : '#000000'}
          emissiveIntensity={isSelected ? 0.35 : 0}
        />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={isSelected ? '#38bdf8' : '#78350f'} />
      </lineSegments>
    </group>
  );
}

/** Bodies a weldment's post-weld features created on their own (e.g. an extruded gusset). */
function WeldmentExtraBodies({ wid }: { wid: string }) {
  const mw = useDesignStore((s) => machinedWeldment(s.parts, s.subAssemblies, s.weldBeads, wid));
  const geoms = useMemo(() => (mw ? mw.extra.map((g) => weldmentToWorldCm(g, mw.base)) : []), [mw]);
  useEffect(() => () => geoms.forEach((g) => g.dispose()), [geoms]);
  return (
    <>
      {geoms.map((g, i) => (
        <mesh key={i} geometry={g} castShadow>
          <meshStandardMaterial color="#94a3b8" metalness={0.5} roughness={0.4} side={THREE.DoubleSide} />
        </mesh>
      ))}
    </>
  );
}

export function WeldmentsLayer() {
  const weldBeads = useDesignStore((s) => s.weldBeads);
  const selectedWeldId = useDesignStore((s) => s.selectedWeldId);
  const selectWeldBead = useDesignStore((s) => s.selectWeldBead);
  const cadMode = useDesignStore((s) => s.cadMode);
  const parts = useDesignStore((s) => s.parts);
  const subAssemblies = useDesignStore((s) => s.subAssemblies);
  const openSubAssemblyId = useDesignStore((s) => s.openSubAssemblyId);
  const isWeldStudioOpen = useDesignStore((s) => s.isWeldStudioOpen);
  const editingWeldmentId = useDesignStore((s) => s.editingWeldmentId);
  const scope = { openSubAssemblyId, isWeldStudioOpen, editingWeldmentId };

  // Render weld beads in both weldment mode and assembly mode
  if ((!weldBeads || weldBeads.length === 0) && !subAssemblies.some((sa) => sa.weldment)) return null;

  return (
    <group name="WeldmentsLayer">
      {subAssemblies.filter((sa) => sa.weldment).map((sa) => <WeldmentExtraBodies key={sa.id} wid={sa.id} />)}
      {weldBeads.map((bead) => {
        const owner = parts.find((p) => p.id === bead.partAId);
        // a bead whose parts were deleted is not drawn (older saves may still hold it)
        if (!owner) return null;
        if (outOfScope({ ...scope, subAssemblies }, owner)) return null;
        const partA = bead.joint ? owner : undefined;
        if (bead.joint && partA) {
          return (
            <JointBeadMesh
              key={bead.id}
              bead={bead}
              partA={partA}
              partB={parts.find((p) => p.id === bead.partBId)}
              isSelected={selectedWeldId === bead.id && cadMode === 'weldment'}
              onSelect={() => selectWeldBead(bead.id)}
            />
          );
        }
        if (bead.joint) return null;
        return (
        <SingleWeldBeadMesh
          key={bead.id}
          bead={bead}
          isSelected={selectedWeldId === bead.id && cadMode === 'weldment'}
          onSelect={() => selectWeldBead(bead.id)}
        />
        );
      })}
    </group>
  );
}
