import type { Point } from '../kernel/types';
import { useCadStore } from '../store/cadStore';

/**
 * ORTHO (F8) and polar tracking shared by the point-to-point drawing tools (LINE, PLINE):
 * ORTHO locks the rubber band to the dominant axis; polar tracking snaps its angle to the
 * nearest multiple of the polar increment when within ±6°.
 */
export function constrainOrthoPolar(from: Point, to: Point): Point {
    const state = useCadStore.getState();
    if (state.orthoEnabled) {
        const dx = Math.abs(to.x - from.x);
        const dy = Math.abs(to.y - from.y);
        return dx > dy ? { x: to.x, y: from.y } : { x: from.x, y: to.y };
    }
    if (state.polarTrackingEnabled) {
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 1e-4) return to;

        let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (angleDeg < 0) angleDeg += 360;

        const increment = state.polarAngleIncrement || 45;
        const snapAngleDeg = Math.round(angleDeg / increment) * increment;
        const snapAngleRad = (snapAngleDeg * Math.PI) / 180;

        const diff = Math.abs(angleDeg - snapAngleDeg);
        if (diff <= 6 || Math.abs(diff - 360) <= 6) {
            return { x: from.x + dist * Math.cos(snapAngleRad), y: from.y + dist * Math.sin(snapAngleRad) };
        }
    }
    return to;
}
