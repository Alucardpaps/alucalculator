'use client';
/**
 * Part Studio 3D viewport (react-three-fiber, orthographic like Inventor/SolidWorks).
 *
 * Model mode: bodies + edges, origin planes, visible sketches.
 * Pick-plane mode: click an origin plane or a planar body face to start a sketch.
 * Sketch mode: drawing tools, snapping (points / midpoints / grid / H-V inference),
 *   drag-to-edit with live constraint solving, dimensions edited in place.
 * Feature mode: profile regions shown on the sketch plane (click to pick), live
 *   preview of the extrude / revolve tool body.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls, Line, Html } from '@react-three/drei';
import { usePartStore, activeSketchFeature, type SketchTool } from './partStore';
import {
  type PartDoc, type RegenResult, type SketchFeature, type PlaneFrame,
  ORIGIN_PLANES, type OriginPlaneId, planeBasis, worldToSketch, planeFromFace, sketchToWorld, featureEdges, regenerate, v3,
} from './features';
import { chainFromPick, sameChain } from './dressFeatures';
import { classifyAt, PLANE_CONSTRAINTS, type RefEntity } from './refGeometry';
import { massProperties } from './inspect';
import { buildTemplate } from './templates';
import {
  type Sketch, type SkEntity, type SkConstraint, sampleEntity, distanceToEntity, addPoint, addPointEntity, addLine, addRectangle,
  addCircle, arcFrom3Points, skId, solveSketch, sketchBounds, ORIGIN_ID, arcSweep, mergePoints,
  trimEntity, filletCorner, chamferCorner, filletBetweenLines, chamferBetweenLines,
} from './sketch';
import { detectProfiles, regionAt, type ProfileRegion } from './profiles';
import { usePartColors, type PartColors } from './theme';
import { create } from 'zustand';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

// ───────────────────────────── HUD (cursor readout, shared with the shell) ─────────────────────────────

export interface HudState {
  cursor: { x: number; y: number } | null;
  readout: string | null;
  snap: string | null;
  set: (p: Partial<Omit<HudState, 'set'>>) => void;
}
export const usePartHud = create<HudState>((set) => ({ cursor: null, readout: null, snap: null, set: (p) => set(p) }));

// ───────────────────────────── helpers ─────────────────────────────

const Z = { grid: -0.02, region: 0.01, entity: 0.03, point: 0.05, dim: 0.06 };
type P2 = { x: number; y: number };

function tri(points: P2[]): [number, number, number][] {
  return points.map((p) => [p.x, p.y, Z.entity] as [number, number, number]);
}

function regionShapeGeometry(r: ProfileRegion) {
  const shape = new THREE.Shape(r.outer.map((p) => new THREE.Vector2(p.x, p.y)));
  for (const h of r.holes) shape.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p.x, p.y))));
  return new THREE.ShapeGeometry(shape);
}

/** Group placed on a sketch plane (local XY = sketch u,v). */
function OnPlane({ plane, children }: { plane: PlaneFrame; children: React.ReactNode }) {
  const m = useMemo(() => planeBasis(plane).matrix, [plane]);
  const ref = useRef<THREE.Group>(null);
  useEffect(() => {
    if (!ref.current) return;
    ref.current.matrix.copy(m);
    ref.current.matrixWorldNeedsUpdate = true;
  }, [m]);
  return (
    <group ref={ref} matrixAutoUpdate={false}>
      {children}
    </group>
  );
}

// ───────────────────────────── camera rig ─────────────────────────────

function CameraRig({ regen, sketchPlane }: { regen: RegenResult; sketchPlane: PlaneFrame | null }) {
  const { camera, size, controls } = useThree() as unknown as { camera: THREE.OrthographicCamera; size: { width: number; height: number }; controls: { target: THREE.Vector3; update: () => void } | null };
  const req = usePartStore((s) => s.viewRequest);
  const draft = usePartStore((s) => s.draft);
  const anim = useRef<{ t: number; fromPos: THREE.Vector3; toPos: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3; fromUp: THREE.Vector3; toUp: THREE.Vector3; fromZ: number; toZ: number } | null>(null);

  useEffect(() => {
    const box = new THREE.Box3();
    regen.bodies.forEach((b) => { b.geometry.computeBoundingBox(); box.union(b.geometry.boundingBox!); });
    let dir = new THREE.Vector3(1, 0.8, 1).normalize();
    let up = new THREE.Vector3(0, 1, 0);
    let target = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    let extent = box.isEmpty() ? 150 : Math.max(40, box.getSize(new THREE.Vector3()).length());
    switch (req.preset) {
      case 'front': dir = new THREE.Vector3(0, 0, 1); break;
      case 'top': dir = new THREE.Vector3(0, 1, 0); up = new THREE.Vector3(0, 0, -1); break;
      case 'right': dir = new THREE.Vector3(1, 0, 0); break;
      case 'normal': {
        if (!sketchPlane) break;
        const b = planeBasis(sketchPlane);
        dir = b.n.clone();
        up = b.y.clone();
        if (draft && draft.entities.length) {
          const bb = sketchBounds(draft);
          target = sketchToWorld(sketchPlane, (bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2);
          extent = Math.max(60, Math.hypot(bb.maxX - bb.minX, bb.maxY - bb.minY) * 1.4);
        } else {
          target = b.o.clone();
          extent = Math.max(extent, 150);
        }
        break;
      }
      default: break;
    }
    const zoom = Math.min(size.width, size.height) / (extent * 1.15);
    anim.current = {
      t: 0,
      fromPos: camera.position.clone(), toPos: target.clone().addScaledVector(dir, 2000),
      fromT: controls?.target.clone() ?? new THREE.Vector3(), toT: target,
      fromUp: camera.up.clone(), toUp: up,
      fromZ: camera.zoom, toZ: zoom,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req.n, regen.bodies.length]);

  useFrame((_, dt) => {
    const a = anim.current;
    if (!a) return;
    a.t = Math.min(1, a.t + dt / 0.35);
    const k = 1 - Math.pow(1 - a.t, 3);
    camera.position.lerpVectors(a.fromPos, a.toPos, k);
    camera.up.lerpVectors(a.fromUp, a.toUp, k).normalize();
    camera.zoom = a.fromZ + (a.toZ - a.fromZ) * k;
    camera.updateProjectionMatrix();
    if (controls) { controls.target.lerpVectors(a.fromT, a.toT, k); controls.update(); }
    camera.lookAt(controls?.target ?? a.toT);
    if (a.t >= 1) anim.current = null;
  });
  return null;
}

// ───────────────────────────── bodies ─────────────────────────────

function Bodies({ regen, colors, ghost, pickable, onPickFace, onHover, clip }: { regen: RegenResult; colors: PartColors; ghost: boolean; pickable: boolean; onPickFace: (p: THREE.Vector3, n: THREE.Vector3, ray: THREE.Ray) => void; onHover?: (ray: THREE.Ray | null) => void; clip?: THREE.Plane | null }) {
  const [hover, setHover] = useState<string | null>(null);
  const planes = clip ? [clip] : [];
  return (
    <>
      {regen.bodies.map((b) => (
        <group key={b.id}>
          <mesh
            geometry={b.geometry}
            userData={{ isBody: true }}
            onPointerMove={pickable ? (e) => { e.stopPropagation(); if (onHover) onHover(e.ray.clone()); else setHover(b.id); } : undefined}
            onPointerOut={pickable ? () => { setHover(null); onHover?.(null); } : undefined}
            onClick={pickable ? (e) => {
              e.stopPropagation();
              if (!e.face) return;
              onPickFace(e.point.clone(), e.face.normal.clone(), e.ray.clone());
            } : undefined}
          >
            <meshStandardMaterial
              color={pickable && hover === b.id ? colors.accent : colors.body}
              metalness={0.25}
              roughness={0.55}
              transparent={ghost}
              opacity={ghost ? 0.28 : 1}
              depthWrite={!ghost}
              polygonOffset
              polygonOffsetFactor={1}
              polygonOffsetUnits={1}
              side={clip ? THREE.FrontSide : THREE.DoubleSide}
              clippingPlanes={planes}
            />
          </mesh>
          {/* section view: the inside seen through the cut reads as a solid cap */}
          {clip && (
            <mesh geometry={b.geometry} renderOrder={-1}>
              <meshBasicMaterial color={colors.warn} side={THREE.BackSide} clippingPlanes={planes} />
            </mesh>
          )}
          <BodyEdges geometry={b.geometry} color={ghost ? colors.muted : colors.ink} clip={clip} />
        </group>
      ))}
    </>
  );
}

/** Surface bodies: double-sided, translucent so solids behind stay readable. */
function Surfaces({ regen, colors }: { regen: RegenResult; colors: PartColors }) {
  return (
    <>
      {(regen.surfaces || []).map((s) => (
        <group key={s.id}>
          <mesh geometry={s.geometry} renderOrder={1}>
            <meshStandardMaterial color={colors.cyan} metalness={0.1} roughness={0.6} transparent opacity={0.45} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
          <BodyEdges geometry={s.geometry} color={colors.cyan} />
        </group>
      ))}
    </>
  );
}

function BodyEdges({ geometry, color, clip }: { geometry: THREE.BufferGeometry; color: string; clip?: THREE.Plane | null }) {
  const edges = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(featureEdges(geometry, 25), 3));
    return g;
  }, [geometry]);
  return (
    <lineSegments geometry={edges}>
      <lineBasicMaterial color={color} clippingPlanes={clip ? [clip] : []} />
    </lineSegments>
  );
}

// ───────────────────────────── origin planes ─────────────────────────────

function OriginPlanes({ colors, pickable, isTr }: { colors: PartColors; pickable: boolean; isTr: boolean }) {
  const language = useI18nStore((s) => s.language);
  const startSketch = usePartStore((s) => s.startSketch);
  const [hover, setHover] = useState<OriginPlaneId | null>(null);
  const S = 60;
  return (
    <>
      {(Object.keys(ORIGIN_PLANES) as OriginPlaneId[]).map((id) => {
        const pl = ORIGIN_PLANES[id];
        const active = hover === id;
        return (
          <OnPlane key={id} plane={pl}>
            <mesh
              position={[0, 0, 0]}
              onPointerMove={pickable ? (e) => {
                // a solid face under the cursor wins over the (transparent) datum plane
                if (e.intersections.some((i) => i.object.userData?.isBody)) { setHover((h) => (h === id ? null : h)); return; }
                e.stopPropagation(); setHover(id);
              } : undefined}
              onPointerOut={pickable ? () => setHover((h) => (h === id ? null : h)) : undefined}
              onClick={pickable ? (e) => {
                if (e.intersections.some((i) => i.object.userData?.isBody)) return;
                e.stopPropagation(); startSketch(pl, id);
              } : undefined}
            >
              <planeGeometry args={[S * 2, S * 2]} />
              <meshBasicMaterial color={colors.accent} transparent opacity={active ? 0.22 : pickable ? 0.08 : 0.035} side={THREE.DoubleSide} depthWrite={false} />
            </mesh>
            <Line points={[[-S, -S, 0], [S, -S, 0], [S, S, 0], [-S, S, 0], [-S, -S, 0]]} color={colors.accent} lineWidth={active ? 2 : 1} transparent opacity={pickable ? 0.9 : 0.35} />
            {(pickable || active) && (
              <Html position={[-S + 2, S - 2, 0]} style={{ pointerEvents: 'none' }}>
                <div className="whitespace-nowrap rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink)]">
                  {t12(language, pl.label.en, pl.label.tr)}
                </div>
              </Html>
            )}
          </OnPlane>
        );
      })}
      {/* origin triad */}
      <Line points={[[0, 0, 0], [25, 0, 0]]} color={colors.bad} lineWidth={2} />
      <Line points={[[0, 0, 0], [0, 25, 0]]} color={colors.ok} lineWidth={2} />
      <Line points={[[0, 0, 0], [0, 0, 25]]} color={colors.accent} lineWidth={2} />
    </>
  );
}

// ───────────────────────────── reference geometry ─────────────────────────────

/** Reference planes (pickable for a new sketch), axes and points. */
function RefLayer({ doc, regen, colors, pickable }: { doc: PartDoc; regen: RegenResult; colors: PartColors; pickable: boolean }) {
  const startSketch = usePartStore((s) => s.startSketch);
  const [hover, setHover] = useState<string | null>(null);
  const S = useMemo(() => {
    const box = new THREE.Box3();
    for (const b of regen.bodies) { b.geometry.computeBoundingBox(); box.union(b.geometry.boundingBox!); }
    return box.isEmpty() ? 40 : Math.max(20, box.getSize(new THREE.Vector3()).length() * 0.45);
  }, [regen.bodies]);
  const draft = usePartStore((s) => s.featureDraft);
  const name = (id: string) => (draft?.feature.id === id ? draft.feature.name : doc.features.find((x) => x.id === id)?.name ?? id);
  return (
    <>
      {Object.entries(regen.refs || {}).map(([id, r]) => {
        const on = hover === id;
        if (r.kind === 'plane') return (
          <OnPlane key={id} plane={r.frame}>
            <mesh
              onPointerMove={pickable ? (e) => { if (e.intersections.some((i) => i.object.userData?.isBody)) return; e.stopPropagation(); setHover(id); } : undefined}
              onPointerOut={pickable ? () => setHover((h) => (h === id ? null : h)) : undefined}
              onClick={pickable ? (e) => { if (e.intersections.some((i) => i.object.userData?.isBody)) return; e.stopPropagation(); startSketch(r.frame, name(id), id); } : undefined}
            >
              <planeGeometry args={[S * 2, S * 2]} />
              <meshBasicMaterial color={colors.cyan} transparent opacity={on ? 0.22 : pickable ? 0.1 : 0.05} side={THREE.DoubleSide} depthWrite={false} />
            </mesh>
            <Line points={[[-S, -S, 0], [S, -S, 0], [S, S, 0], [-S, S, 0], [-S, -S, 0]]} color={colors.cyan} lineWidth={on ? 2 : 1} dashed dashSize={4} gapSize={3} />
            <Html position={[-S + 2, S - 2, 0]} style={{ pointerEvents: 'none' }}>
              <div className="whitespace-nowrap rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cyan)]">{name(id)}</div>
            </Html>
          </OnPlane>
        );
        if (r.kind === 'axis') {
          const p = v3(r.p), d = v3(r.d).normalize();
          const a = p.clone().addScaledVector(d, -S), b = p.clone().addScaledVector(d, S);
          return (
            <group key={id}>
              <Line points={[a.toArray() as [number, number, number], b.toArray() as [number, number, number]]} color={colors.cyan} lineWidth={1.5} dashed dashSize={6} gapSize={2} />
              <Html position={b.toArray() as [number, number, number]} style={{ pointerEvents: 'none' }}>
                <div className="whitespace-nowrap font-mono text-[10px] text-[var(--cyan)]">{name(id)}</div>
              </Html>
            </group>
          );
        }
        return (
          <group key={id} position={r.p}>
            <mesh><sphereGeometry args={[Math.max(0.6, S * 0.012), 12, 8]} /><meshBasicMaterial color={colors.cyan} /></mesh>
            <Html position={[1.5, 1.5, 0]} style={{ pointerEvents: 'none' }}>
              <div className="whitespace-nowrap font-mono text-[10px] text-[var(--cyan)]">{name(id)}</div>
            </Html>
          </group>
        );
      })}
    </>
  );
}

/** Hover glow of the reference under the cursor, and markers of the picked references. */
function RefPickLayer({ hover, picked, colors }: { hover: { ent: RefEntity; glow: number[] } | null; picked: RefEntity[]; colors: PartColors }) {
  const glowGeom = useMemo(() => {
    if (!hover || hover.ent.pick?.as !== 'face' || !hover.glow.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(hover.glow, 3));
    return g;
  }, [hover]);
  const marker = (e: RefEntity, key: string, color: string) => {
    if (e.kind === 'point') return <mesh key={key} position={e.p}><sphereGeometry args={[1.2, 12, 8]} /><meshBasicMaterial color={color} depthTest={false} /></mesh>;
    if (e.kind === 'line' || e.kind === 'cylinder') {
      const p = new THREE.Vector3(...e.p), d = new THREE.Vector3(...e.d).normalize();
      const a = e.kind === 'line' && e.a ? e.a : p.clone().addScaledVector(d, -40).toArray() as [number, number, number];
      const b = e.kind === 'line' && e.b ? e.b : p.clone().addScaledVector(d, 40).toArray() as [number, number, number];
      return <Line key={key} points={[a, b]} color={color} lineWidth={3} depthTest={false} renderOrder={4} dashed={e.kind === 'cylinder'} dashSize={4} gapSize={2} />;
    }
    if (e.kind === 'circle') {
      const c = new THREE.Vector3(...e.c), n = new THREE.Vector3(...e.n).normalize();
      const x = new THREE.Vector3(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0); x.addScaledVector(n, -x.dot(n)).normalize();
      const y = new THREE.Vector3().crossVectors(n, x);
      const pts = Array.from({ length: 65 }, (_, i) => { const t = (i / 64) * Math.PI * 2; return c.clone().addScaledVector(x, e.r * Math.cos(t)).addScaledVector(y, e.r * Math.sin(t)).toArray() as [number, number, number]; });
      return <Line key={key} points={pts} color={color} lineWidth={3} depthTest={false} renderOrder={4} />;
    }
    if (e.kind === 'curve') return <Line key={key} points={(e.closed ? [...e.pts, e.pts[0]] : e.pts) as [number, number, number][]} color={color} lineWidth={3} depthTest={false} renderOrder={4} />;
    const o = e.centroid ?? e.frame.origin;
    return <mesh key={key} position={o}><sphereGeometry args={[1.4, 12, 8]} /><meshBasicMaterial color={color} depthTest={false} /></mesh>;
  };
  return (
    <>
      {picked.map((e, i) => marker(e, `p${i}`, colors.warn))}
      {glowGeom && (
        <mesh geometry={glowGeom} renderOrder={3}>
          <meshBasicMaterial color={colors.cyan} transparent opacity={0.55} depthTest={false} side={THREE.DoubleSide} />
        </mesh>
      )}
      {hover && hover.ent.pick?.as !== 'face' && marker(hover.ent, 'h', colors.cyan)}
    </>
  );
}

// ───────────────────────────── passive sketch display ─────────────────────────────

function SketchWire({ sk, colors, dim }: { sk: Sketch; colors: PartColors; dim?: boolean }) {
  return (
    <>
      {sk.entities.map((e) => (
        <Line key={e.id} points={tri(sampleEntity(sk, e, 96))} color={e.construction ? colors.warn : dim ? colors.muted : colors.accent} lineWidth={1.2} dashed={!!e.construction} dashSize={3} gapSize={2} />
      ))}
    </>
  );
}

// ───────────────────────────── feature mode: regions + preview ─────────────────────────────

function FeatureLayer({ doc, previewTool, colors }: { doc: PartDoc; previewTool: THREE.BufferGeometry | null; colors: PartColors }) {
  const fd = usePartStore((s) => s.featureDraft);
  const toggle = usePartStore((s) => s.toggleDraftRegion);
  // Hooks run before every early return: the draft switches between tools (fillet, shell,
  // extrude, …) and a changing hook count crashes React (#310).
  const feat = fd?.feature;
  const sketchId = feat && 'sketchId' in feat ? feat.sketchId : undefined;
  const sf = sketchId ? (doc.features.find((f) => f.id === sketchId) as SketchFeature | undefined) : undefined;
  const prof = useMemo(() => (sf ? detectProfiles(sf.sketch) : null), [sf]);
  const regionGeoms = useMemo(() => (prof ? prof.regions.map((r) => ({ r, g: regionShapeGeometry(r) })) : []), [prof]);
  const autoGeoms = useMemo(() => (prof ? prof.auto.map((r) => ({ r, g: regionShapeGeometry(r) })) : []), [prof]);
  if (!fd || !feat) return null;
  const directTypes = ['hole', 'thread', 'linearPattern', 'circularPattern', 'mirror', 'shell', 'loft', 'coil', 'sheetMetal', 'sweep', 'surface', 'thicken', 'draft', 'rib', 'refPlane', 'refAxis', 'refPoint'];
  const isDirectTool = directTypes.includes(fd.feature.type);
  if (fd.feature.type === 'fillet') {
    return (
      <>
        {fd.feature.edges.map((e, i) => (
          <Line key={i} points={(e.closed ? [...e.pts, e.pts[0]] : e.pts) as [number, number, number][]} color={colors.warn} lineWidth={3} depthTest={false} renderOrder={3} />
        ))}
      </>
    );
  }
  if (isDirectTool) {
    // material-adding tools preview green, removing ones (holes, cuts, shell cavity) red
    const adds = fd.feature.type === 'rib' || ('operation' in fd.feature && fd.feature.operation !== 'cut');
    return previewTool ? (
      <mesh geometry={previewTool} renderOrder={2}>
        <meshStandardMaterial color={adds ? colors.ok : colors.bad} transparent opacity={0.55} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
    ) : null;
  }
  if (!sf || !prof) return null;
  const keys = 'regionKeys' in feat ? feat.regionKeys : [];
  const isCut = 'operation' in feat && feat.operation === 'cut';
  const fill = isCut ? colors.bad : colors.ok;
  return (
    <>
      <OnPlane plane={sf.plane}>
        <SketchWire sk={sf.sketch} colors={colors} />
        {keys.length === 0
          ? autoGeoms.map(({ r, g }) => (
              <mesh key={r.key} geometry={g} position={[0, 0, Z.region]}>
                <meshBasicMaterial color={fill} transparent opacity={0.28} side={THREE.DoubleSide} depthWrite={false} />
              </mesh>
            ))
          : regionGeoms.map(({ r, g }) => (
              <mesh key={r.key} geometry={g} position={[0, 0, Z.region]}>
                <meshBasicMaterial color={keys.includes(r.key) ? fill : colors.muted} transparent opacity={keys.includes(r.key) ? 0.35 : 0.08} side={THREE.DoubleSide} depthWrite={false} />
              </mesh>
            ))}
        {/* region picking surface */}
        <mesh
          position={[0, 0, Z.region + 0.001]}
          onClick={(e) => {
            e.stopPropagation();
            const q = worldToSketch(sf.plane, e.point);
            const r = regionAt(prof, q);
            if (r) toggle(r.key);
          }}
        >
          <planeGeometry args={[100000, 100000]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      </OnPlane>
      {previewTool && (
        <mesh geometry={previewTool} renderOrder={2}>
          <meshStandardMaterial color={fill} transparent opacity={0.45} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      )}
    </>
  );
}

// ───────────────────────────── sketch editor ─────────────────────────────

interface DragState {
  kind: 'point' | 'entity';
  id: string;
  start: P2;
  base: Sketch;
}

function entityPointIds(e: SkEntity): string[] {
  return e.type === 'line' ? [e.p1, e.p2] : e.type === 'circle' ? [e.c] : e.type === 'point' ? [e.p] : [e.c, e.p1, e.p2];
}

function SketchEditor({ colors, isTr, plane }: { colors: PartColors; isTr: boolean; plane: PlaneFrame }) {
  const language = useI18nStore((s) => s.language);
  const { camera, gl } = useThree() as unknown as { camera: THREE.OrthographicCamera; gl: THREE.WebGLRenderer };
  const draft = usePartStore((s) => s.draft)!;
  const tool = usePartStore((s) => s.tool);
  const construction = usePartStore((s) => s.construction);
  const gridStep = usePartStore((s) => s.gridStep);
  const filletRadius = usePartStore((s) => s.filletRadius);
  const chamferDistance = usePartStore((s) => s.chamferDistance);
  const selection = usePartStore((s) => s.selection);
  const { commitDraft, previewDraft, beginDrag, setSelection } = usePartStore.getState();
  const hudSet = usePartHud((s) => s.set);

  const [cursor, setCursor] = useState<P2 | null>(null);
  const [snapInfo, setSnapInfo] = useState<{ kind: 'point' | 'mid' | 'grid' | 'none'; pointId?: string; hv?: 'H' | 'V' } | null>(null);
  const [clicks, setClicks] = useState<{ p: P2; id?: string }[]>([]);
  const [chainFrom, setChainFrom] = useState<{ p: P2; id?: string } | null>(null);
  const [dimPick, setDimPick] = useState<string | null>(null); // first point id for point-point dims
  const [dimCenterlinePick, setDimCenterlinePick] = useState<string | null>(null); // centerline line id for diametric dims
  const [twoLinePick, setTwoLinePick] = useState<string | null>(null); // first line for fillet/chamfer
  const [editingDim, setEditingDim] = useState<string | null>(null);
  const drag = useRef<DragState | null>(null);
  const [zoom, setZoom] = useState(camera.zoom);

  useFrame(() => { if (Math.abs(camera.zoom - zoom) / zoom > 0.02) setZoom(camera.zoom); });
  const tol = 9 / zoom; // ~9 px in mm

  // reset transient state when tool changes
  useEffect(() => { setClicks([]); setChainFrom(null); setDimPick(null); setDimCenterlinePick(null); setTwoLinePick(null); }, [tool]);

  // keyboard: Esc aborts current operation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input,textarea,select')) return;
      if (e.key === 'Escape') {
        if (clicks.length || chainFrom || dimPick || dimCenterlinePick || twoLinePick) {
          setClicks([]); setChainFrom(null); setDimPick(null); setDimCenterlinePick(null); setTwoLinePick(null); e.stopPropagation();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [clicks.length, chainFrom, dimPick]);

  const anchor: P2 | null = useMemo(() => {
    if (tool === 'line' && chainFrom) return chainFrom.id && draft.points[chainFrom.id] ? draft.points[chainFrom.id] : chainFrom.p;
    if (clicks.length) return clicks[0].p;
    return null;
  }, [tool, chainFrom, clicks, draft.points]);

  const snap = (raw: P2, exclude?: Set<string>) => {
    let best: { d: number; p: P2; id?: string; kind: 'point' | 'mid' } | null = null;
    for (const p of Object.values(draft.points)) {
      if (exclude?.has(p.id)) continue;
      const d = Math.hypot(p.x - raw.x, p.y - raw.y);
      if (d < tol && (!best || d < best.d)) best = { d, p: { x: p.x, y: p.y }, id: p.id, kind: 'point' };
    }
    if (!best) {
      for (const e of draft.entities) {
        if (e.type !== 'line') continue;
        const a = draft.points[e.p1], b = draft.points[e.p2];
        if (exclude?.has(e.p1) || exclude?.has(e.p2)) continue;
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const d = Math.hypot(m.x - raw.x, m.y - raw.y);
        if (d < tol && (!best || d < best.d)) best = { d, p: m, kind: 'mid' };
      }
    }
    if (best) return { p: best.p, id: best.id, kind: best.kind as 'point' | 'mid', hv: undefined as 'H' | 'V' | undefined };
    let p = gridStep > 0 ? { x: Math.round(raw.x / gridStep) * gridStep, y: Math.round(raw.y / gridStep) * gridStep } : { ...raw };
    let hv: 'H' | 'V' | undefined;
    if (anchor && (tool === 'line')) {
      if (Math.abs(raw.y - anchor.y) < tol * 0.8) { p = { x: p.x, y: anchor.y }; hv = 'H'; }
      else if (Math.abs(raw.x - anchor.x) < tol * 0.8) { p = { x: anchor.x, y: p.y }; hv = 'V'; }
    }
    return { p, id: undefined, kind: gridStep > 0 ? ('grid' as const) : ('none' as const), hv };
  };

  const hitPoint = (q: P2) => {
    let best: { id: string; d: number } | null = null;
    for (const p of Object.values(draft.points)) {
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d < tol && (!best || d < best.d)) best = { id: p.id, d };
    }
    return best?.id ?? null;
  };
  const hitEntity = (q: P2) => {
    let best: { id: string; d: number } | null = null;
    for (const e of draft.entities) {
      const d = distanceToEntity(draft, e, q);
      if (d < tol && (!best || d < best.d)) best = { id: e.id, d };
    }
    return best?.id ?? null;
  };

  const toSketch = (e: ThreeEvent<PointerEvent>): P2 => worldToSketch(plane, e.point);

  const ensurePoint = (s: Sketch, p: P2, id?: string) => {
    if (id && s.points[id]) return { sketch: s, id };
    const r = addPoint(s, p.x, p.y);
    return { sketch: r.sketch, id: r.id };
  };

  const onMove = (e: ThreeEvent<PointerEvent>) => {
    const raw = toSketch(e);
    const d = drag.current;
    if (d) {
      e.stopPropagation();
      const dx = raw.x - d.start.x, dy = raw.y - d.start.y;
      const s = JSON.parse(JSON.stringify(d.base)) as Sketch;
      let locked: Set<string>;

      // Check if dragging an un-deformable dynamic block
      const blkId = d.kind === 'point'
        ? d.base.points[d.id]?.blockInstanceId
        : d.base.entities.find((x) => x.id === d.id)?.blockInstanceId;

      if (blkId) {
        // Move ALL points belonging to this dynamic block rigidly together
        const blockPointIds = Object.keys(d.base.points).filter(
          (k) => d.base.points[k]?.blockInstanceId === blkId
        );
        for (const pid of blockPointIds) {
          s.points[pid].x = d.base.points[pid].x + dx;
          s.points[pid].y = d.base.points[pid].y + dy;
        }
        locked = new Set(blockPointIds);
      } else if (d.kind === 'point') {
        const sn = snap(raw, new Set([d.id]));
        s.points[d.id].x = sn.p.x; s.points[d.id].y = sn.p.y;
        locked = new Set([d.id]);
      } else {
        const ent = s.entities.find((x) => x.id === d.id)!;
        const ids = entityPointIds(ent);
        for (const pid of ids) if (!s.points[pid].fixed) { s.points[pid].x = d.base.points[pid].x + dx; s.points[pid].y = d.base.points[pid].y + dy; }
        locked = new Set(ids);
      }
      previewDraft(solveSketch(s, { locked, iterations: 80 }).sketch);
      hudSet({ cursor: raw });
      return;
    }
    const sn = snap(raw);
    setCursor(sn.p);
    setSnapInfo({ kind: sn.kind, pointId: sn.id, hv: sn.hv });
    let readout: string | null = null;
    if (anchor && (tool === 'line')) {
      const L = Math.hypot(sn.p.x - anchor.x, sn.p.y - anchor.y);
      const a = (Math.atan2(sn.p.y - anchor.y, sn.p.x - anchor.x) * 180) / Math.PI;
      readout = `L ${L.toFixed(2)} mm · ∠ ${a.toFixed(1)}°`;
    } else if (anchor && tool === 'rect') readout = `${Math.abs(sn.p.x - anchor.x).toFixed(2)} × ${Math.abs(sn.p.y - anchor.y).toFixed(2)} mm`;
    else if (anchor && tool === 'circle') readout = `Ø ${(2 * Math.hypot(sn.p.x - anchor.x, sn.p.y - anchor.y)).toFixed(2)} mm`;
    hudSet({ cursor: sn.p, readout, snap: sn.kind === 'point' ? (sn.id === ORIGIN_ID ? 'origin' : 'point') : sn.kind === 'mid' ? 'mid' : sn.hv ?? null });
  };

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const raw = toSketch(e);
    const sn = snap(raw);
    const s0 = draft;

    if (tool === 'select') {
      const pid = hitPoint(raw);
      const eid = pid ? null : hitEntity(raw);
      if (pid && pid !== ORIGIN_ID) {
        const pt = s0.points[pid];
        const blkId = pt?.blockInstanceId;
        if (blkId) {
          const blockEntIds = s0.entities.filter((x) => x.blockInstanceId === blkId).map((x) => x.id);
          setSelection(blockEntIds);
        } else {
          setSelection([`pt:${pid}`]);
        }
        beginDrag();
        drag.current = { kind: 'point', id: pid, start: raw, base: s0 };
        (gl.domElement as HTMLElement).setPointerCapture?.(e.pointerId);
      } else if (eid) {
        const ent = s0.entities.find((x) => x.id === eid);
        const blkId = ent?.blockInstanceId;
        const add = e.shiftKey || e.ctrlKey || e.metaKey;
        if (blkId) {
          const blockEntIds = s0.entities.filter((x) => x.blockInstanceId === blkId).map((x) => x.id);
          setSelection(add ? [...new Set([...selection, ...blockEntIds])] : blockEntIds);
        } else {
          setSelection(add ? (selection.includes(eid) ? selection.filter((x) => x !== eid) : [...selection, eid]) : [eid]);
        }
        beginDrag();
        drag.current = { kind: 'entity', id: eid, start: raw, base: s0 };
      } else setSelection([]);
      return;
    }

    if (tool === 'point') {
      const res = addPointEntity(s0, sn.p.x, sn.p.y, construction);
      commitDraft(res.sketch, { solve: false });
      return;
    }

    if (tool === 'trim') {
      const eid = hitEntity(raw);
      if (eid) {
        const res = trimEntity(s0, eid, raw);
        if (res.success) {
          commitDraft(res.sketch, { solve: false });
        }
      }
      return;
    }

    if (tool === 'fillet') {
      const pid = hitPoint(raw);
      if (pid) {
        const res = filletCorner(s0, pid, filletRadius);
        if (res.success) {
          commitDraft(res.sketch);
        }
        return;
      }
      const eid = hitEntity(raw);
      if (eid) {
        if (!twoLinePick) {
          setTwoLinePick(eid);
        } else if (twoLinePick !== eid) {
          const res = filletBetweenLines(s0, twoLinePick, eid, filletRadius);
          setTwoLinePick(null);
          if (res.success) {
            commitDraft(res.sketch);
          }
        }
      }
      return;
    }

    if (tool === 'chamfer') {
      const pid = hitPoint(raw);
      if (pid) {
        const res = chamferCorner(s0, pid, chamferDistance);
        if (res.success) {
          commitDraft(res.sketch);
        }
        return;
      }
      const eid = hitEntity(raw);
      if (eid) {
        if (!twoLinePick) {
          setTwoLinePick(eid);
        } else if (twoLinePick !== eid) {
          const res = chamferBetweenLines(s0, twoLinePick, eid, chamferDistance);
          setTwoLinePick(null);
          if (res.success) {
            commitDraft(res.sketch);
          }
        }
      }
      return;
    }

    if (tool === 'dimension') {
      const eid = hitEntity(raw);
      const pid = hitPoint(raw);

      // Check if user clicked a Centerline line
      const hitCenterline = eid ? s0.entities.find((x) => x.id === eid && x.type === 'line' && (x as any).centerline) : null;

      // 1. If dimPick is active (user previously picked a point) and now clicks a Centerline:
      if (dimPick && hitCenterline) {
        const l = hitCenterline as Extract<SkEntity, { type: 'line' }>;
        const a = s0.points[l.p1], b = s0.points[l.p2];
        const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const pt = s0.points[dimPick];
        if (pt) {
          const perpDist = Math.abs((b.x - a.x) * (a.y - pt.y) - (a.x - pt.x) * (b.y - pt.y)) / L;
          const c: SkConstraint = {
            id: skId('D'),
            type: 'diameter_dim',
            centerline: l.id,
            point: dimPick,
            value: Math.round(perpDist * 2000) / 1000,
          };
          commitDraft({ ...s0, constraints: [...s0.constraints, c] });
          setDimPick(null);
          setEditingDim(c.id);
          return;
        }
      }

      // 2. If dimCenterlinePick is active (user clicked Centerline first):
      if (dimCenterlinePick) {
        const l = s0.entities.find((x) => x.id === dimCenterlinePick && x.type === 'line') as Extract<SkEntity, { type: 'line' }> | undefined;
        if (l) {
          const a = s0.points[l.p1], b = s0.points[l.p2];
          const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          const targetPtId = pid || (eid ? (s0.entities.find((x) => x.id === eid)?.type === 'line' ? (s0.entities.find((x) => x.id === eid) as any).p1 : null) : null);
          const pt = targetPtId ? s0.points[targetPtId] : null;
          if (pt && targetPtId !== l.p1 && targetPtId !== l.p2) {
            const perpDist = Math.abs((b.x - a.x) * (a.y - pt.y) - (a.x - pt.x) * (b.y - pt.y)) / L;
            const c: SkConstraint = {
              id: skId('D'),
              type: 'diameter_dim',
              centerline: l.id,
              point: targetPtId!,
              value: Math.round(perpDist * 2000) / 1000,
            };
            commitDraft({ ...s0, constraints: [...s0.constraints, c] });
            setDimCenterlinePick(null);
            setEditingDim(c.id);
            return;
          }
        }
        if (hitCenterline && hitCenterline.id === dimCenterlinePick) {
          setDimCenterlinePick(null);
          return;
        }
      }

      // 3. User clicks Centerline line (first pick for diametric dimension):
      if (hitCenterline && !dimPick) {
        setDimCenterlinePick(hitCenterline.id);
        hudSet({ readout: t12(language, 'Centerline selected — click a point or edge for diametric dimension (Ø)', 'Eksen seçildi — Çap ölçüsü (Ø) için bir noktaya veya kenara tıklayın') });
        return;
      }

      if (pid) {
        if (!dimPick) { setDimPick(pid); return; }
        if (dimPick === pid) { setDimPick(null); return; }
        const a = s0.points[dimPick], b = s0.points[pid];
        if (a?.blockInstanceId && b?.blockInstanceId && a.blockInstanceId === b.blockInstanceId) {
          hudSet({ readout: t12(language, 'Block internal shape is fixed (dimension to external points/origin)', 'Bloğun iç ölçüleri sabittir (blok ile dış noktalar/orijin arasına ölçü verin)') });
          setDimPick(null);
          return;
        }
        const horiz = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
        const c: SkConstraint = { id: skId('D'), type: horiz ? 'dx' : 'dy', a: dimPick, b: pid, value: Math.round((horiz ? b.x - a.x : b.y - a.y) * 1000) / 1000 };
        commitDraft({ ...s0, constraints: [...s0.constraints, c] });
        setDimPick(null);
        setEditingDim(c.id);
        return;
      }
      if (eid) {
        const ent = s0.entities.find((x) => x.id === eid)!;
        if (ent.blockInstanceId) {
          hudSet({ readout: t12(language, 'Dimension block vertices to origin or external geometry', 'Bloğun elemanlarına nokta-nokta (orijine veya dış çizgilere) ölçü verin') });
          return;
        }
        let c: SkConstraint;
        if (ent.type === 'line') {
          const a = s0.points[ent.p1], b = s0.points[ent.p2];
          c = { id: skId('D'), type: 'length', line: eid, value: Math.round(Math.hypot(b.x - a.x, b.y - a.y) * 1000) / 1000 };
        } else if (ent.type === 'circle') c = { id: skId('D'), type: 'diameter', entity: eid, value: Math.round(ent.r * 2000) / 1000 };
        else if (ent.type === 'arc') c = { id: skId('D'), type: 'radius', entity: eid, value: Math.round(arcSweep(s0, ent).r * 1000) / 1000 };
        else return;
        const existing = s0.constraints.find((k) => (k.type === 'length' && c.type === 'length' && k.line === eid) || ((k.type === 'diameter' || k.type === 'radius') && (c.type === 'diameter' || c.type === 'radius') && k.entity === eid));
        if (existing) { setEditingDim(existing.id); return; }
        commitDraft({ ...s0, constraints: [...s0.constraints, c] });
        setEditingDim(c.id);
      }
      return;
    }

    if (tool === 'line') {
      if (!chainFrom) { setChainFrom({ p: sn.p, id: sn.id }); return; }
      const st = ensurePoint(s0, chainFrom.p, chainFrom.id);
      const startId = st.id;
      const r = ensurePoint(st.sketch, sn.p, sn.id);
      if (r.id === startId || Math.hypot(sn.p.x - (st.sketch.points[startId]?.x ?? 0), sn.p.y - (st.sketch.points[startId]?.y ?? 0)) < 1e-9) return;
      let s = r.sketch;
      const isCl = usePartStore.getState().centerline;
      const l = addLine(s, startId, r.id, construction, isCl);
      s = l.sketch;
      // relation inferred while drawing, or exact alignment when snapping onto an existing point
      let hv = sn.hv;
      if (!hv && l.ids[0]) {
        const pa = s.points[startId], pb = s.points[r.id];
        if (Math.abs(pa.y - pb.y) < 1e-6) hv = 'H';
        else if (Math.abs(pa.x - pb.x) < 1e-6) hv = 'V';
      }
      if (hv && l.ids[0]) s = { ...s, constraints: [...s.constraints, { id: skId(hv), type: hv === 'H' ? 'horizontal' : 'vertical', line: l.ids[0] }] };
      commitDraft(s, { solve: !!hv });
      // hitting an existing point closes / ends the chain
      setChainFrom(sn.id && sn.id !== startId ? null : { p: s.points[r.id], id: r.id });
      return;
    }

    if (tool === 'rect') {
      if (!clicks.length) { setClicks([{ p: sn.p, id: sn.id }]); return; }
      const a = clicks[0].p;
      if (Math.abs(sn.p.x - a.x) < 1e-6 || Math.abs(sn.p.y - a.y) < 1e-6) return;
      commitDraft(addRectangle(s0, a, sn.p, construction).sketch);
      setClicks([]);
      return;
    }

    if (tool === 'circle') {
      if (!clicks.length) { setClicks([{ p: sn.p, id: sn.id }]); return; }
      const c = clicks[0];
      const r = Math.hypot(sn.p.x - c.p.x, sn.p.y - c.p.y);
      if (r < 1e-6) return;
      commitDraft(addCircle(s0, c.p, r, construction, c.id && s0.points[c.id] ? c.id : undefined).sketch, { solve: false });
      setClicks([]);
      return;
    }

    if (tool === 'arc') {
      if (clicks.length < 2) { setClicks([...clicks, { p: sn.p, id: sn.id }]); return; }
      const [A, B] = clicks;
      const arc = arcFrom3Points(A.p, B.p, sn.p);
      if (!arc) return;
      let s = s0;
      const ra = ensurePoint(s, A.p, A.id); s = ra.sketch;
      const rb = ensurePoint(s, B.p, B.id); s = rb.sketch;
      const rc = addPoint(s, arc.cx, arc.cy); s = rc.sketch;
      const id = skId('A');
      const ent: SkEntity = arc.ccw ? { id, type: 'arc', c: rc.id, p1: ra.id, p2: rb.id, construction } : { id, type: 'arc', c: rc.id, p1: rb.id, p2: ra.id, construction };
      commitDraft({ ...s, entities: [...s.entities, ent] });
      setClicks([]);
    }
  };

  const onUp = (e: ThreeEvent<PointerEvent>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    (gl.domElement as HTMLElement).releasePointerCapture?.(e.pointerId);
    const cur = usePartStore.getState().draft!;
    const moved = JSON.stringify(cur.points) !== JSON.stringify(d.base.points);
    if (!moved) { usePartStore.setState({ draft: d.base }); return; }
    // merge onto an existing point when a dragged point lands on one (coincident)
    if (d.kind === 'point') {
      const p = cur.points[d.id];
      const other = Object.values(cur.points).find((q) => q.id !== d.id && Math.hypot(q.x - p.x, q.y - p.y) < 1e-6);
      if (other) {
        commitDraft(mergePoints(cur, d.id, other.id));
        return;
      }
    }
    commitDraft(cur);
  };

  // double-click with line tool ends the chain
  const onDouble = (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); setChainFrom(null); setClicks([]); };

  const selected = new Set(selection);
  const selPoints = new Set(selection.filter((s) => s.startsWith('pt:')).map((s) => s.slice(3)));

  // rubber band preview
  let preview: React.ReactNode = null;
  if (cursor && anchor) {
    const col = construction ? colors.warn : colors.accent;
    if (tool === 'line') preview = <Line points={tri([anchor, cursor])} color={col} lineWidth={1.5} dashed dashSize={2} gapSize={1.5} />;
    if (tool === 'rect') preview = <Line points={tri([anchor, { x: cursor.x, y: anchor.y }, cursor, { x: anchor.x, y: cursor.y }, anchor])} color={col} lineWidth={1.5} dashed dashSize={2} gapSize={1.5} />;
    if (tool === 'circle') {
      const r = Math.hypot(cursor.x - anchor.x, cursor.y - anchor.y);
      preview = <Line points={tri(Array.from({ length: 97 }, (_, i) => ({ x: anchor.x + r * Math.cos((i / 96) * 2 * Math.PI), y: anchor.y + r * Math.sin((i / 96) * 2 * Math.PI) })))} color={col} lineWidth={1.5} dashed dashSize={2} gapSize={1.5} />;
    }
    if (tool === 'arc') {
      if (clicks.length === 1) preview = <Line points={tri([clicks[0].p, cursor])} color={col} lineWidth={1} dashed dashSize={2} gapSize={1.5} />;
      if (clicks.length === 2) {
        const arc = arcFrom3Points(clicks[0].p, clicks[1].p, cursor);
        if (arc) {
          const a1 = Math.atan2(clicks[0].p.y - arc.cy, clicks[0].p.x - arc.cx);
          const a2 = Math.atan2(clicks[1].p.y - arc.cy, clicks[1].p.x - arc.cx);
          const r = Math.hypot(clicks[0].p.x - arc.cx, clicks[0].p.y - arc.cy);
          let s = arc.ccw ? a1 : a2, t = arc.ccw ? a2 : a1;
          while (t <= s) t += 2 * Math.PI;
          preview = <Line points={tri(Array.from({ length: 49 }, (_, i) => { const u = s + ((t - s) * i) / 48; return { x: arc.cx + r * Math.cos(u), y: arc.cy + r * Math.sin(u) }; }))} color={col} lineWidth={1.5} dashed dashSize={2} gapSize={1.5} />;
        }
      }
    }
  }

  const pointsGeom = useMemo(() => {
    const ids = Object.keys(draft.points);
    const arr = new Float32Array(ids.length * 3);
    ids.forEach((id, i) => { arr[i * 3] = draft.points[id].x; arr[i * 3 + 1] = draft.points[id].y; arr[i * 3 + 2] = Z.point; });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    return g;
  }, [draft.points]);

  const bounds = sketchBounds(draft);
  const ext = Math.max(500, Math.abs(bounds.minX), Math.abs(bounds.maxX), Math.abs(bounds.minY), Math.abs(bounds.maxY)) * 4;

  return (
    <OnPlane plane={plane}>
      <GridLines step={gridStep > 0 ? gridStep : 5} zoom={zoom} center={{ x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 }} colors={colors} />
      <Line points={[[-ext, 0, Z.grid / 2], [ext, 0, Z.grid / 2]]} color={colors.bad} lineWidth={1} transparent opacity={0.6} />
      <Line points={[[0, -ext, Z.grid / 2], [0, ext, Z.grid / 2]]} color={colors.ok} lineWidth={1} transparent opacity={0.6} />

      {/* event catcher */}
      <mesh onPointerMove={onMove} onPointerDown={onDown} onPointerUp={onUp} onDoubleClick={onDouble} onPointerLeave={() => { setCursor(null); hudSet({ cursor: null, readout: null, snap: null }); }}>
        <planeGeometry args={[ext * 4, ext * 4]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>

      {/* entities */}
      {draft.entities.map((e) => {
        const sel = selected.has(e.id);
        const isCl = e.type === 'line' && !!(e as any).centerline;
        const isClPicked = dimCenterlinePick === e.id;
        const col = sel ? colors.warn : isClPicked ? colors.accent : isCl ? colors.cyan : e.construction ? colors.warn : colors.ink;
        const lw = sel || isClPicked ? 2.8 : isCl ? 2 : 1.8;
        const dashed = isCl || !!e.construction;
        const dashSize = isCl ? 6 : 3;
        const gapSize = isCl ? 2.5 : 2;
        return <Line key={e.id} points={tri(sampleEntity(draft, e, 96))} color={sel ? colors.accent : col} lineWidth={lw} dashed={dashed} dashSize={dashSize} gapSize={gapSize} />;
      })}

      {/* points (constant pixel size) */}
      <points geometry={pointsGeom}>
        <pointsMaterial color={colors.accent} size={7} sizeAttenuation={false} />
      </points>
      {[...selPoints].map((pid) => draft.points[pid] && (
        <mesh key={pid} position={[draft.points[pid].x, draft.points[pid].y, Z.point + 0.001]}>
          <circleGeometry args={[6 / zoom, 16]} />
          <meshBasicMaterial color={colors.warn} />
        </mesh>
      ))}

      {/* dimensions + relations */}
      <Dimensions sk={draft} colors={colors} zoom={zoom} editingId={editingDim} setEditingId={setEditingDim} isTr={isTr} />

      {preview}

      {/* snap marker */}
      {cursor && (tool !== 'select') && (
        <group position={[cursor.x, cursor.y, Z.dim]}>
          <mesh>
            <ringGeometry args={[4 / zoom, 6 / zoom, 20]} />
            <meshBasicMaterial color={snapInfo?.kind === 'point' || snapInfo?.kind === 'mid' ? colors.ok : colors.accent} />
          </mesh>
          {snapInfo?.hv && (
            <Html position={[10 / zoom, 10 / zoom, 0]} style={{ pointerEvents: 'none' }}>
              <span className="rounded-[var(--radius-s)] bg-[var(--bg-1)] px-1 font-mono text-[10px] font-bold text-[var(--ok)] border border-[var(--line)]">{snapInfo.hv}</span>
            </Html>
          )}
        </group>
      )}
      {dimPick && draft.points[dimPick] && (
        <mesh position={[draft.points[dimPick].x, draft.points[dimPick].y, Z.dim]}>
          <ringGeometry args={[5 / zoom, 8 / zoom, 20]} />
          <meshBasicMaterial color={colors.warn} />
        </mesh>
      )}
    </OnPlane>
  );
}

/** Sketch grid: minor lines adapt so they are never denser than ~8 px; every 10th is a major line. */
function GridLines({ step, zoom, center, colors }: { step: number; zoom: number; center: P2; colors: PartColors }) {
  const geoms = useMemo(() => {
    const seq = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
    const s = seq.find((v) => v >= step && v * zoom >= 8) ?? 1000;
    const major = s * 10;
    const half = Math.max(400, 1400 / zoom);
    const cx = Math.round(center.x / major) * major, cy = Math.round(center.y / major) * major;
    const minor: number[] = [], maj: number[] = [];
    const n = Math.ceil(half / s);
    for (let i = -n; i <= n; i++) {
      const x = cx + i * s, y = cy + i * s;
      const isMajX = Math.abs(Math.round(x / major) * major - x) < 1e-6;
      const isMajY = Math.abs(Math.round(y / major) * major - y) < 1e-6;
      (isMajX ? maj : minor).push(x, cy - half, Z.grid, x, cy + half, Z.grid);
      (isMajY ? maj : minor).push(cx - half, y, Z.grid, cx + half, y, Z.grid);
    }
    const mk = (arr: number[]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); return g; };
    return { minor: mk(minor), major: mk(maj) };
    // re-grid only on meaningful zoom changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, Math.round(Math.log2(zoom) * 4), Math.round(center.x / 100), Math.round(center.y / 100)]);
  return (
    <>
      <lineSegments geometry={geoms.minor}><lineBasicMaterial color={colors.line} transparent opacity={0.55} depthWrite={false} /></lineSegments>
      <lineSegments geometry={geoms.major}><lineBasicMaterial color={colors.muted} transparent opacity={0.45} depthWrite={false} /></lineSegments>
    </>
  );
}

function Dimensions({ sk, colors, zoom, editingId, setEditingId, isTr }: { sk: Sketch; colors: PartColors; zoom: number; editingId: string | null; setEditingId: (id: string | null) => void; isTr: boolean }) {
  const language = useI18nStore((s) => s.language);
  const commitDraft = usePartStore((s) => s.commitDraft);
  const off = 18 / zoom;
  const items: React.ReactNode[] = [];
  const label = (c: SkConstraint, pos: P2, text: string) => (
    <Html key={`lbl-${c.id}`} position={[pos.x, pos.y, Z.dim]} center zIndexRange={[20, 0]}>
      {editingId === c.id ? (
        <DimInput
          initial={'value' in c ? c.value : 0}
          allowNegative={c.type === 'dx' || c.type === 'dy'}
          onDone={(v) => {
            setEditingId(null);
            if (v === null || !('value' in c)) return;
            const next = { ...sk, constraints: sk.constraints.map((k) => (k.id === c.id ? ({ ...k, value: v } as SkConstraint) : k)) };
            commitDraft(next);
          }}
        />
      ) : (
        <button
          type="button"
          onDoubleClick={(e) => { e.stopPropagation(); setEditingId(c.id); }}
          onClick={(e) => { e.stopPropagation(); setEditingId(c.id); }}
          onContextMenu={(e) => { e.preventDefault(); commitDraft({ ...sk, constraints: sk.constraints.filter((k) => k.id !== c.id) }); }}
          title={t12(language, 'Click: edit value · Right-click: delete dimension', 'Tıkla: değeri düzenle · Sağ tık: ölçüyü sil')}
          className="whitespace-nowrap rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-1 font-mono text-[11px] text-[var(--ink)] hover:border-[var(--cyan)]"
        >
          {text}
        </button>
      )}
    </Html>
  );
  for (const c of sk.constraints) {
    if (c.type === 'length') {
      const l = sk.entities.find((e) => e.id === c.line);
      if (!l || l.type !== 'line') continue;
      const a = sk.points[l.p1], b = sk.points[l.p2];
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const nx = -(b.y - a.y) / L, ny = (b.x - a.x) / L;
      const a2 = { x: a.x + nx * off, y: a.y + ny * off }, b2 = { x: b.x + nx * off, y: b.y + ny * off };
      items.push(<Line key={c.id} points={[[a.x, a.y, Z.dim], [a2.x, a2.y, Z.dim], [b2.x, b2.y, Z.dim], [b.x, b.y, Z.dim]]} color={colors.muted} lineWidth={1} />);
      items.push(label(c, { x: (a2.x + b2.x) / 2, y: (a2.y + b2.y) / 2 }, fmt(c.value)));
    } else if (c.type === 'dx' || c.type === 'dy') {
      const a = sk.points[c.a], b = sk.points[c.b];
      if (!a || !b) continue;
      if (c.type === 'dx') {
        const y = Math.min(a.y, b.y) - off;
        items.push(<Line key={c.id} points={[[a.x, a.y, Z.dim], [a.x, y, Z.dim], [b.x, y, Z.dim], [b.x, b.y, Z.dim]]} color={colors.muted} lineWidth={1} />);
        items.push(label(c, { x: (a.x + b.x) / 2, y }, fmt(c.value)));
      } else {
        const x = Math.max(a.x, b.x) + off;
        items.push(<Line key={c.id} points={[[a.x, a.y, Z.dim], [x, a.y, Z.dim], [x, b.y, Z.dim], [b.x, b.y, Z.dim]]} color={colors.muted} lineWidth={1} />);
        items.push(label(c, { x, y: (a.y + b.y) / 2 }, fmt(c.value)));
      }
    } else if (c.type === 'diameter' || c.type === 'radius') {
      const e = sk.entities.find((x) => x.id === c.entity);
      if (!e || e.type === 'line' || e.type === 'point') continue;
      const ctr = sk.points[e.c];
      const r = e.type === 'circle' ? e.r : arcSweep(sk, e).r;
      const p = { x: ctr.x + r * Math.SQRT1_2, y: ctr.y + r * Math.SQRT1_2 };
      const q = { x: p.x + off, y: p.y + off };
      items.push(<Line key={c.id} points={[[ctr.x, ctr.y, Z.dim], [q.x, q.y, Z.dim]]} color={colors.muted} lineWidth={1} />);
      items.push(label(c, q, `${c.type === 'diameter' ? 'Ø' : 'R'}${fmt(c.value)}`));
    } else if (c.type === 'diameter_dim') {
      const l = sk.entities.find((e) => e.id === c.centerline);
      const pt = sk.points[c.point];
      if (!l || l.type !== 'line' || !pt) continue;
      const a = sk.points[l.p1], b = sk.points[l.p2];
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const dx = (b.x - a.x) / L, dy = (b.y - a.y) / L;
      const t = (pt.x - a.x) * dx + (pt.y - a.y) * dy;
      const proj = { x: a.x + t * dx, y: a.y + t * dy };
      const mirror = { x: 2 * proj.x - pt.x, y: 2 * proj.y - pt.y };
      const nx = -dy, ny = dx;
      const tick = 4 / zoom;
      items.push(<Line key={`ext-${c.id}`} points={[[mirror.x, mirror.y, Z.dim], [pt.x, pt.y, Z.dim]]} color={colors.cyan} lineWidth={1.2} dashed dashSize={2} gapSize={1.5} />);
      items.push(<Line key={`t1-${c.id}`} points={[[pt.x - nx * tick, pt.y - ny * tick, Z.dim], [pt.x + nx * tick, pt.y + ny * tick, Z.dim]]} color={colors.cyan} lineWidth={1.2} />);
      items.push(<Line key={`t2-${c.id}`} points={[[mirror.x - nx * tick, mirror.y - ny * tick, Z.dim], [mirror.x + nx * tick, mirror.y + ny * tick, Z.dim]]} color={colors.cyan} lineWidth={1.2} />);
      items.push(label(c, { x: (mirror.x + pt.x) / 2, y: (mirror.y + pt.y) / 2 }, `Ø${fmt(c.value)}`));
    } else if (c.type === 'horizontal' || c.type === 'vertical' || c.type === 'perpendicular' || c.type === 'parallel' || c.type === 'equal') {
      const lid = 'line' in c ? c.line : c.b;
      const l = sk.entities.find((e) => e.id === lid);
      if (!l || l.type !== 'line') continue;
      const a = sk.points[l.p1], b = sk.points[l.p2];
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const m = { x: (a.x + b.x) / 2 - ((b.y - a.y) / L) * (off * 0.55), y: (a.y + b.y) / 2 + ((b.x - a.x) / L) * (off * 0.55) };
      const g = { horizontal: '—', vertical: '|', perpendicular: '⊥', parallel: '∥', equal: '=' }[c.type];
      items.push(
        <Html key={`rel-${c.id}`} position={[m.x, m.y, Z.dim]} center zIndexRange={[10, 0]}>
          <button
            type="button"
            onContextMenu={(ev) => { ev.preventDefault(); commitDraft({ ...sk, constraints: sk.constraints.filter((k) => k.id !== c.id) }, { solve: false }); }}
            title={t12(language, 'Right-click: delete relation', 'Sağ tık: ilişkiyi sil')}
            className="rounded-[var(--radius-s)] bg-[var(--bg-2)] px-0.5 font-mono text-[9px] leading-none text-[var(--ok)] opacity-80 hover:opacity-100"
          >
            {g}
          </button>
        </Html>,
      );
    }
  }
  return <>{items}</>;
}

const fmt = (v: number) => (Math.round(v * 100) / 100).toString();

function DimInput({ initial, onDone, allowNegative = false }: { initial: number; onDone: (v: number | null) => void; allowNegative?: boolean }) {
  const [v, setV] = useState(String(Math.round(initial * 1000) / 1000));
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const finish = (ok: boolean) => {
    if (!ok) return onDone(null);
    const sanitized = v.trim().replace(',', '.');
    let n: number;
    try {
      // allow simple arithmetic like "40+2.5", "-20", "- 20", or "100/2"
      n = /^[-+\d\s.*/()]+$/.test(sanitized) ? Number(Function(`"use strict";return (${sanitized})`)()) : Number(sanitized);
    } catch { n = NaN; }
    const valid = isFinite(n) && (allowNegative ? true : n > 0);
    onDone(valid ? n : null);
  };
  return (
    <input
      ref={ref}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); }}
      onBlur={() => finish(true)}
      onPointerDown={(e) => e.stopPropagation()}
      className="w-20 rounded-[var(--radius-s)] border border-[var(--cyan)] bg-[var(--bg-1)] px-1 py-0.5 font-mono text-[12px] text-[var(--ink)] outline-none shadow-md"
    />
  );
}

// ───────────────────────────── root ─────────────────────────────

export interface PartViewportProps {
  doc: PartDoc;
  regen: RegenResult;
  previewTool: THREE.BufferGeometry | null;
  isTr: boolean;
}

export function PartViewport({ doc, regen, previewTool, isTr }: PartViewportProps) {
  const language = useI18nStore((s) => s.language);
  const colors = usePartColors();
  const mode = usePartStore((s) => s.mode);
  const tool = usePartStore((s) => s.tool);
  const sketchFeature = usePartStore(activeSketchFeature);
  const startSketch = usePartStore((s) => s.startSketch);
  const fd = usePartStore((s) => s.featureDraft);
  const patchFeatureDraft = usePartStore((s) => s.patchFeatureDraft);
  const isHoleOrThread = fd ? (fd.feature.type === 'hole' || fd.feature.type === 'thread') : false;
  const isShell = fd?.feature.type === 'shell';
  const isRefFeat = fd?.feature.type === 'refPlane' || fd?.feature.type === 'refAxis' || fd?.feature.type === 'refPoint';
  const refsPick = !!fd && isRefFeat && (fd.feature as { mode?: string }).mode === 'refs';
  const pickOnBase = fd?.feature.type === 'fillet' || fd?.feature.type === 'draft' || isRefFeat;
  const [hoverRef, setHoverRef] = useState<{ ent: RefEntity; glow: number[] } | null>(null);
  const hoverAt = useRef(0);
  useEffect(() => { if (!refsPick && !(mode === 'model' && usePartStore.getState().inspect === 'measure')) setHoverRef(null); }, [refsPick, mode]);
  const facePick = mode === 'feature' && (isHoleOrThread || isShell || pickOnBase);
  const baseGeometry = usePartStore((s) => s.baseGeometry);
  const editingId = fd?.editingId ?? null;
  // fillet edges / draft faces are picked on the bodies as they were before this feature
  const pickBase = useMemo(() => {
    if (mode !== 'feature' || !pickOnBase) return null;
    const idx = editingId ? doc.features.findIndex((x) => x.id === editingId) : -1;
    const r = regenerate(doc, idx >= 0 ? idx - 1 : undefined, baseGeometry);
    return r.bodies.map((b) => ({ geometry: b.geometry, mesh: new THREE.Mesh(b.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })), edges: featureEdges(b.geometry, 25) }));
  }, [mode, pickOnBase, editingId, doc, baseGeometry]);
  const inspect = usePartStore((s) => s.inspect);
  const measurePicks = usePartStore((s) => s.measurePicks);
  const addMeasurePick = usePartStore((s) => s.addMeasurePick);
  const section = usePartStore((s) => s.section);
  const templateFace = usePartStore((s) => s.templateFace);
  const facePickTpl = mode === 'model' && !!templateFace;
  const measuring = (mode === 'model' && inspect === 'measure') || facePickTpl;
  // current bodies for measuring (no feature in progress)
  const liveBodies = useMemo(() => (measuring ? regen.bodies.map((b) => ({ geometry: b.geometry, mesh: new THREE.Mesh(b.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })), edges: featureEdges(b.geometry, 25) })) : []), [measuring, regen.bodies]);
  const castLive = (ray: THREE.Ray) => {
    const rc = new THREE.Raycaster(ray.origin, ray.direction);
    const hits = rc.intersectObjects(liveBodies.map((b) => b.mesh), false);
    if (!hits.length) return null;
    const b = liveBodies.find((x) => x.mesh === hits[0].object)!;
    return classifyAt(b.geometry, b.edges, hits[0].point);
  };
  const cg = useMemo(() => (mode === 'model' && inspect === 'mass' && regen.bodies.length ? massProperties(regen.bodies.map((b) => b.geometry)).cg : null), [mode, inspect, regen.bodies]);
  const clip = useMemo(() => {
    if (!section.on) return null;
    const pl = section.plane in ORIGIN_PLANES ? ORIGIN_PLANES[section.plane as OriginPlaneId] : (() => { const r = regen.refs?.[section.plane]; return r && r.kind === 'plane' ? r.frame : null; })();
    if (!pl) return null;
    const n = new THREE.Vector3(...pl.normal).normalize();
    const d = n.dot(new THREE.Vector3(...pl.origin)) + section.offset;
    // keep the side behind the plane (n·p ≤ d); flip keeps the front
    return section.flip ? new THREE.Plane(n, -d) : new THREE.Plane(n.clone().negate(), d);
  }, [section, regen.refs]);
  const castBase = (ray: THREE.Ray) => {
    if (!pickBase) return null;
    const rc = new THREE.Raycaster(ray.origin, ray.direction);
    const hits = rc.intersectObjects(pickBase.map((b) => b.mesh), false);
    if (!hits.length || !hits[0].face) return null;
    const i = pickBase.findIndex((b) => b.mesh === hits[0].object);
    return { geometry: pickBase[i].geometry, point: hits[0].point, normal: hits[0].face.normal.clone(), edges: pickBase[i].edges, size: (() => { const g = pickBase[i].geometry; g.computeBoundingBox(); return g.boundingBox!.getSize(new THREE.Vector3()).length(); })() };
  };
  const planePick = (n0: THREE.Vector3, p: THREE.Vector3) => {
    const nn = n0.clone().normalize();
    for (const k of ['x', 'y', 'z'] as const) if (Math.abs(nn[k]) < 1e-5) nn[k] = 0;
    nn.normalize();
    return { n: [nn.x, nn.y, nn.z] as [number, number, number], d: nn.dot(p) };
  };
  const showPlanes = mode === 'pickPlane' || (mode === 'model' && regen.bodies.length === 0);

  const mouseButtons = mode === 'sketch'
    ? { LEFT: undefined as unknown as THREE.MOUSE, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN }
    : { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };

  return (
    <Canvas
      orthographic
      camera={{ position: [1200, 1000, 1200], zoom: 2.5, near: 1, far: 8000 }}
      dpr={[1, 2]}
      onContextMenu={(e) => e.preventDefault()}
      style={{ background: colors.bg, cursor: mode === 'sketch' && tool !== 'select' ? 'crosshair' : (mode === 'pickPlane' || facePick) ? 'pointer' : 'default' }}
      gl={{ antialias: true, preserveDrawingBuffer: true }}
      onCreated={({ gl }) => { gl.localClippingEnabled = true; }}
    >
      <ambientLight intensity={0.55} />
      <hemisphereLight args={['#ffffff', '#444444', 0.5]} />
      <directionalLight position={[300, 500, 400]} intensity={1.1} />
      <directionalLight position={[-400, -200, -300]} intensity={0.35} />

      <OrbitControls makeDefault enableDamping={false} mouseButtons={mouseButtons} zoomToCursor />
      <CameraRig regen={regen} sketchPlane={sketchFeature?.plane ?? null} />

      {showPlanes && <OriginPlanes colors={colors} pickable={mode === 'pickPlane'} isTr={isTr} />}
      {!showPlanes && mode !== 'sketch' && (
        <>
          <Line points={[[0, 0, 0], [20, 0, 0]]} color={colors.bad} lineWidth={2} />
          <Line points={[[0, 0, 0], [0, 20, 0]]} color={colors.ok} lineWidth={2} />
          <Line points={[[0, 0, 0], [0, 0, 20]]} color={colors.accent} lineWidth={2} />
        </>
      )}

      <Surfaces regen={regen} colors={colors} />
      <Bodies
        regen={regen}
        colors={colors}
        ghost={mode === 'sketch' || mode === 'feature'}
        pickable={mode === 'pickPlane' || facePick || measuring}
        clip={clip}
        onHover={measuring ? (ray) => {
          if (!ray) { setHoverRef(null); return; }
          const now = performance.now();
          if (now - hoverAt.current < 60) return;
          hoverAt.current = now;
          setHoverRef(castLive(ray));
        } : refsPick ? (ray) => {
          if (!ray) { setHoverRef(null); return; }
          const now = performance.now();
          if (now - hoverAt.current < 60) return;
          hoverAt.current = now;
          const hit = castBase(ray);
          setHoverRef(hit ? classifyAt(hit.geometry, hit.edges, hit.point) : null);
        } : undefined}
        onPickFace={(p, n, ray) => {
          if (facePickTpl && templateFace) {
            const found = castLive(ray);
            if (!found || found.ent.kind !== 'plane') return;
            // sketch frame on the face; the face's extent in it gives the template its defaults
            const pl = planeFromFace(new THREE.Vector3(...(found.ent.centroid ?? found.ent.frame.origin)), new THREE.Vector3(...found.ent.frame.normal));
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (let i = 0; i < found.glow.length; i += 3) {
              const q = worldToSketch(pl, new THREE.Vector3(found.glow[i], found.glow[i + 1], found.glow[i + 2]));
              x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y);
            }
            const st = usePartStore.getState();
            const feats = buildTemplate(st.doc, templateFace.id, templateFace.values, { plane: pl, label: t12(language, 'Face', 'Yüz'), bounds: { x0, y0, x1, y1 } });
            if (feats) st.setDoc({ ...st.doc, features: [...st.doc.features, ...feats] });
            st.setTemplateFace(null);
            return;
          }
          if (measuring) {
            const found = castLive(ray);
            if (found) addMeasurePick(found);
            return;
          }
          if (mode === 'feature' && fd && pickOnBase) {
            const hit = castBase(ray);
            if (!hit) return;
            if (refsPick && (fd.feature.type === 'refPlane' || fd.feature.type === 'refAxis' || fd.feature.type === 'refPoint')) {
              const found = classifyAt(hit.geometry, hit.edges, hit.point);
              if (!found) return;
              const ent = found.ent;
              // the same vertex / edge / face twice adds nothing
              const sig = (e: RefEntity) => JSON.stringify({ ...e, pick: undefined, label: undefined });
              const have = fd.feature.type === 'refPlane' ? (fd.feature.refs || []).map((r) => r.ent) : fd.feature.refs || [];
              if (have.some((e) => sig(e) === sig(ent))) return;
              if (fd.feature.type === 'refPlane') {
                const cur = fd.feature.refs || [];
                if (cur.length >= 3) return;
                // a point added to an offset plane makes it "parallel through the point" (SolidWorks)
                const next = cur.map((r) => (ent.kind === 'point' && r.c === 'offset' ? { ...r, c: 'parallel' as const } : r));
                // a second face picked next to an offset face → mid-plane between them
                const both = ent.kind === 'plane' && next.length === 1 && next[0].ent.kind === 'plane' && next[0].c === 'offset';
                patchFeatureDraft({ refs: both ? [{ ...next[0], c: 'mid' }, { ent, c: 'mid' }] : [...next, { ent, c: PLANE_CONSTRAINTS[ent.kind][0] }] });
              } else {
                const cur = fd.feature.refs || [];
                if (cur.length >= 2) return;
                patchFeatureDraft({ refs: [...cur, ent] });
              }
              return;
            }
            if (fd.feature.type === 'fillet') {
              // nearest feature edge to the click, grown along tangent neighbours
              const chain = chainFromPick(hit.edges, hit.point, Math.max(1.5, fd.feature.radius, hit.size * 0.04));
              if (!chain) return;
              const cur = fd.feature.edges;
              const same = cur.findIndex((c) => sameChain(c, chain));
              patchFeatureDraft({ edges: same >= 0 ? cur.filter((_, i) => i !== same) : [...cur, chain] });
            } else if (fd.feature.type === 'draft') {
              const pk = planePick(hit.normal, hit.point);
              const cur = fd.feature.faces;
              const same = cur.findIndex((q) => new THREE.Vector3(...q.n).dot(new THREE.Vector3(...pk.n)) > 0.999 && Math.abs(q.d - pk.d) < 0.05);
              patchFeatureDraft({ faces: same >= 0 ? cur.filter((_, i) => i !== same) : [...cur, pk] });
            } else if (fd.feature.type === 'refPlane') {
              patchFeatureDraft({ base: 'face', baseFrame: planeFromFace(hit.point, hit.normal) });
            }
            return;
          }
          if (mode === 'pickPlane') {
            startSketch(planeFromFace(p, n), t12(language, 'Face', 'Yüzey'));
          } else if (mode === 'feature' && isHoleOrThread) {
            const pl = planeFromFace(p, n);
            const center = worldToSketch(pl, p);
            patchFeatureDraft({ plane: pl, planeLabel: t12(language, 'Selected Face', 'Seçili Yüzey'), center });
          } else if (mode === 'feature' && fd?.feature.type === 'shell') {
            // toggle the picked planar face in the shell's "faces to remove"
            const nn = n.clone().normalize();
            for (const k of ['x', 'y', 'z'] as const) if (Math.abs(nn[k]) < 1e-5) nn[k] = 0;
            nn.normalize();
            const d = nn.dot(p);
            const picks = fd.feature.openPicks || [];
            const same = picks.findIndex((q) => new THREE.Vector3(...q.n).dot(nn) > 0.999 && Math.abs(q.d - d) < 0.05);
            const next = same >= 0 ? picks.filter((_, i) => i !== same) : [...picks, { n: [nn.x, nn.y, nn.z] as [number, number, number], d }];
            patchFeatureDraft({ openPicks: next });
          }
        }}
      />

      {mode !== 'sketch' && <RefLayer doc={doc} regen={regen} colors={colors} pickable={mode === 'pickPlane'} />}
      {measuring && <RefPickLayer hover={facePickTpl && hoverRef?.ent.kind !== 'plane' ? null : hoverRef} colors={colors} picked={facePickTpl ? [] : measurePicks.map((m) => m.ent)} />}
      {cg && (
        <group position={cg}>
          <mesh><sphereGeometry args={[1.6, 16, 12]} /><meshBasicMaterial color={colors.bad} depthTest={false} /></mesh>
          <Html position={[2, 2, 0]} style={{ pointerEvents: 'none' }}>
            <div className="whitespace-nowrap rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink)]">CG</div>
          </Html>
        </group>
      )}
      {refsPick && fd && <RefPickLayer hover={hoverRef} colors={colors}
        picked={fd.feature.type === 'refPlane' ? (fd.feature.refs || []).map((r) => r.ent) : (fd.feature.type === 'refAxis' || fd.feature.type === 'refPoint') ? fd.feature.refs || [] : []} />}
      {mode === 'model' && doc.features.map((f) => (f.type === 'sketch' && f.visible ? (
        <OnPlane key={f.id} plane={f.plane}><SketchWire sk={f.sketch} colors={colors} dim /></OnPlane>
      ) : null))}

      {mode === 'feature' && <FeatureLayer doc={doc} previewTool={previewTool} colors={colors} />}
      {mode === 'sketch' && sketchFeature && <SketchEditor colors={colors} isTr={isTr} plane={sketchFeature.plane} />}
    </Canvas>
  );
}

export type { SketchTool };
