/**
 * 3D Assembly Mate Definitions & Feature Schema
 *
 * Provides typed parametric mate primitives for:
 * - Concentric (Hole ↔ Bolt, Hole ↔ Hole, Bore ↔ Shaft)
 * - Coincident (Planar Face ↔ Planar Face, End Face ↔ Bracket)
 * - End-to-Slot (Profile End Face ↔ T-Slot Channel Centerline)
 * - Distance (Planar Offset)
 */

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export type MateKind =
  // standard
  | 'concentric'
  | 'coincident'
  | 'distance'
  | 'angle'
  | 'parallel'
  | 'perpendicular'
  | 'tangent'
  | 'lock'
  // advanced
  | 'width'
  | 'end-to-slot'
  // mechanical (motion) mates
  | 'hinge'
  | 'slider'
  | 'screw'
  | 'gear'
  | 'rack-pinion';

/** Mate kinds that leave a degree of freedom that can be driven (motion study). */
export const DRIVABLE_MATES: MateKind[] = ['hinge', 'slider', 'screw'];
/** Mate kinds that need two selections on each part. */
export const FOUR_PICK_MATES: MateKind[] = ['width'];

/** Pose of one part expressed in another part's frame (lock mate). */
export interface RelativePose {
  position: Point3D;
  /** quaternion x, y, z, w */
  quaternion: [number, number, number, number];
}

export interface HoleAxisFeature {
  kind: 'hole-axis';
  id: string;
  name: string;
  center: Point3D; // World or part-local coordinate
  axis: Point3D;   // Direction unit vector (e.g. [0, 1, 0] or [0, 0, 1])
  radius: number;  // mm
  depth: number;   // mm
  /** 'local' = picked on the mesh and stored in the part's own frame (follows the part) */
  frame?: 'local';
}

export interface PlanarFaceFeature {
  kind: 'planar-face';
  id: string;
  name: string;
  origin: Point3D; // Point on the plane
  normal: Point3D; // Outward unit normal
  width?: number;
  height?: number;
  frame?: 'local';
}

export interface SlotChannelFeature {
  kind: 'slot-channel';
  id: string;
  name: string;
  center: Point3D;    // Point on the slot center line
  direction: Point3D; // Slot longitudinal direction (e.g. extrusion axis)
  normal: Point3D;    // Slot opening normal (pointing out of the profile)
  slotWidth: number;  // e.g. 6, 8, 10 mm
  slotDepth: number;  // mm
  frame?: 'local';
}

export type MateFeature = HoleAxisFeature | PlanarFaceFeature | SlotChannelFeature;

export interface MateConstraint {
  id: string;
  kind: MateKind;
  name?: string;
  partAId: string;
  featureA: MateFeature;
  partBId: string;
  featureB: MateFeature;
  offset?: number;     // mm offset along axis or normal
  flip?: boolean;      // Invert alignment direction
  active?: boolean;    // Enable/disable mate
  suppressed?: boolean;// SolidWorks Suppress/Unsuppress state
  /** second selections (width mate: the other wall of A / the other face of B) */
  featureA2?: MateFeature;
  featureB2?: MateFeature;
  /** angle mate target, degrees */
  angle?: number;
  /** motion value: hinge / screw rotation in degrees, slider travel in mm (undefined = free) */
  drive?: number;
  /** gear ratio (B turns per A turn, sign = direction) or rack-pinion pitch radius in mm */
  ratio?: number;
  /** screw lead, mm per revolution */
  pitch?: number;
  /** captured when the mate is created: reference directions (part-local) for twist angles */
  refA?: Point3D;
  refB?: Point3D;
  /** world reference directions captured at creation (gear / rack rotation zero) */
  wRefA?: Point3D;
  wRefB?: Point3D;
  /** captured when the mate is created: B pose in A's frame (lock) */
  lockPose?: RelativePose;
  /** limit mate: allowed range (distance / slider mm, angle / hinge / screw degrees); free inside, acts at the bound */
  limitMin?: number;
  limitMax?: number;
  /** captured when the mate is created: rack position along its travel direction, mm */
  travel0?: number;
}

export interface MateSolveResult {
  success: boolean;
  message: string;
  appliedMates: number;
  overconstrainedMates: string[];
}
