/**
 * Motion study: keyframe the drive value of one or more drivable mates (hinge, slider, screw)
 * over time, play it (optionally looping) and record the part positions of every frame.
 * With "collision stop" the run ends at the first frame in which a pair of parts that did not
 * overlap at the start begins to interfere. Each frame is solved by the mate solver, which
 * honours limit mates (limitMates.ts).
 */
import type { DesignPart } from '../../designStore';
import type { MateConstraint } from '../mateTypes';
import { DRIVABLE_MATES } from '../mateTypes';
import { solveAssemblyMates } from '../mateSolver';
import { checkAssemblyInterference } from './interference';

export interface MotionKey {
  /** seconds */
  t: number;
  /** drive value per mate id (degrees for hinge / screw, mm for slider) */
  values: Record<string, number>;
}

export interface MotionStudy {
  id: string;
  name: string;
  duration: number;
  keys: MotionKey[];
  loop: boolean;
  collisionStop: boolean;
  /** frames per second used when recording */
  fps: number;
}

export interface MotionFrame {
  t: number;
  drives: Record<string, number>;
  poses: Record<string, { position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number } }>;
}

export interface MotionRun {
  frames: MotionFrame[];
  /** time of the first collision when the run was stopped by it */
  stoppedAt?: number;
  collision?: { aId: string; bId: string; aName: string; bName: string; volumeMm3: number };
}

export const isDrivable = (m: MateConstraint) => DRIVABLE_MATES.includes(m.kind) && m.active !== false && !m.suppressed;

/** Wraps `t` into the study time: loops, or holds the last frame. */
export function studyTime(study: Pick<MotionStudy, 'duration' | 'loop'>, t: number): number {
  if (study.duration <= 0) return 0;
  if (study.loop) return ((t % study.duration) + study.duration) % study.duration;
  return Math.min(study.duration, Math.max(0, t));
}

/** Linear interpolation of every keyed mate; before the first / after the last key it holds. */
export function sampleDrives(study: Pick<MotionStudy, 'keys'>, t: number): Record<string, number> {
  const out: Record<string, number> = {};
  const ids = new Set(study.keys.flatMap((k) => Object.keys(k.values)));
  for (const id of ids) {
    const ks = study.keys.filter((k) => id in k.values).sort((a, b) => a.t - b.t);
    if (!ks.length) continue;
    if (t <= ks[0].t) { out[id] = ks[0].values[id]; continue; }
    const last = ks[ks.length - 1];
    if (t >= last.t) { out[id] = last.values[id]; continue; }
    for (let i = 0; i + 1 < ks.length; i++) {
      const a = ks[i], b = ks[i + 1];
      if (t >= a.t && t <= b.t) {
        const k = b.t === a.t ? 1 : (t - a.t) / (b.t - a.t);
        out[id] = a.values[id] + (b.values[id] - a.values[id]) * k;
        break;
      }
    }
  }
  return out;
}

export function applyDrives(mates: MateConstraint[], drives: Record<string, number>): MateConstraint[] {
  return mates.map((m) => (m.id in drives ? { ...m, drive: drives[m.id] } : m));
}

/** Parts with the mates solved at study time t. */
export function solveAtTime(parts: DesignPart[], mates: MateConstraint[], study: MotionStudy, t: number): { parts: DesignPart[]; drives: Record<string, number> } {
  const drives = sampleDrives(study, studyTime(study, t));
  return { parts: solveAssemblyMates(parts, applyDrives(mates, drives)).parts, drives };
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Records the whole study. The input parts are the start pose (not modified). */
export function runMotionStudy(parts: DesignPart[], mates: MateConstraint[], study: MotionStudy): MotionRun {
  const fps = Math.max(1, study.fps || 20);
  const n = Math.max(1, Math.round(study.duration * fps));
  const frames: MotionFrame[] = [];
  let baseline: Set<string> | null = null;
  for (let i = 0; i <= n; i++) {
    const t = (study.duration * i) / n;
    const { parts: solved, drives } = solveAtTime(parts, mates, study, t);
    if (study.collisionStop) {
      const hits = checkAssemblyInterference(solved, { grid: 14, minVolumeMm3: 0.5 });
      if (baseline === null) baseline = new Set(hits.map((h) => pairKey(h.aId, h.bId)));
      const fresh = hits.find((h) => !baseline!.has(pairKey(h.aId, h.bId)));
      if (fresh) return { frames, stoppedAt: t, collision: { aId: fresh.aId, bId: fresh.bId, aName: fresh.aName, bName: fresh.bName, volumeMm3: fresh.volumeMm3 } };
    }
    const poses: MotionFrame['poses'] = {};
    for (const p of solved) poses[p.id] = { position: { ...p.position }, rotation: { ...p.rotation } };
    frames.push({ t, drives, poses });
  }
  return { frames };
}

/** Frame values as CSV (one row per frame, position of every part), for the recorded positions. */
export function motionToCsv(run: MotionRun, parts: DesignPart[], sep = ';'): string {
  const names = new Map(parts.map((p) => [p.id, p.name]));
  const ids = run.frames.length ? Object.keys(run.frames[0].poses) : [];
  const head = ['t(s)', ...ids.flatMap((id) => ['x', 'y', 'z'].map((a) => `${names.get(id) ?? id}.${a}`))];
  const rows = run.frames.map((f) => [f.t.toFixed(3), ...ids.flatMap((id) => [f.poses[id].position.x, f.poses[id].position.y, f.poses[id].position.z].map((v) => v.toFixed(3)))]);
  return '﻿' + [head, ...rows].map((r) => r.join(sep)).join('\r\n');
}
