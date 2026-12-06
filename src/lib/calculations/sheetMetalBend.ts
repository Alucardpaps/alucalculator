/**
 * Sheet-metal bend geometry with ONE angle convention.
 *
 *   θ = bend angle = deviation from flat: 0° flat, 90° right angle, 180° hem.
 *   β = included (opening) angle between the flanges = 180° − θ (DIN 6935 "β").
 *
 * BA = θ·(ri + K·s);  OSSB = (ri + s)·tan(θ/2);  BD = 2·OSSB − BA.
 * Tier: Normative geometry (arc length of the neutral fibre, virtual-sharp setback; e.g. DIN 6935 v-formula).
 */
const RAD = Math.PI / 180;

export function includedFromBend(bendDeg: number): number {
    return 180 - bendDeg;
}

export function bendFromIncluded(includedDeg: number): number {
    return 180 - includedDeg;
}

/** Direction change of the profile at a bend (radians) — the bend angle θ itself. */
export function profileTurnRad(bendDeg: number): number {
    return bendDeg * RAD;
}

export function bendAllowance(bendDeg: number, ri: number, K: number, s: number): number {
    return bendDeg * RAD * (ri + K * s);
}

/** Outside setback to the virtual sharp; a hem (θ ≥ 179.5°) uses ri + s. */
export function outsideSetback(bendDeg: number, ri: number, s: number): number {
    if (bendDeg >= 179.5) return ri + s;
    const a = Math.min(179.5, Math.max(0, bendDeg));
    return (ri + s) * Math.tan((a * RAD) / 2);
}

export function bendDeduction(bendDeg: number, ri: number, K: number, s: number): number {
    return 2 * outsideSetback(bendDeg, ri, s) - bendAllowance(bendDeg, ri, K, s);
}

/**
 * DIN 6935 correction factor expressed as K (neutral-fibre position / s):
 * k = 0.65 + 0.5·lg(ri/s) for ri/s ≤ 5, k = 1 above (K = k/2 → 0.5).
 * Tier: Normative (DIN 6935:2011 §, Beiblatt; relation recalled, not proof-read against the printed standard).
 */
export function din6935KFactor(ri: number, s: number): number {
    if (!(s > 0) || !(ri > 0)) return Number.NaN;
    const rs = ri / s;
    if (rs > 5) return 0.5;
    const k = 0.65 + 0.5 * Math.log10(rs);
    return Math.max(0, Math.min(1, k)) / 2;
}

/**
 * DIN 6935 compensation value v (mm) for an included angle β (flat length L = Σ legs + Σ v):
 *   0° ≤ β < 90°:    v = π(180 − β)/180·(ri + s·k/2) − 2(ri + s)   (legs measured to the outer tangent)
 *   90° ≤ β ≤ 165°:  v = π(180 − β)/180·(ri + s·k/2) − 2(ri + s)·tan((180 − β)/2)
 *   165° < β ≤ 180°: v ≈ 0
 */
export function din6935Compensation(includedDeg: number, ri: number, s: number): number {
    const k2 = din6935KFactor(ri, s); // = k/2
    const theta = 180 - includedDeg;
    if (includedDeg > 165) return 0;
    const arc = Math.PI * theta / 180 * (ri + s * k2);
    if (includedDeg < 90) return arc - 2 * (ri + s);
    return arc - 2 * (ri + s) * Math.tan((theta * RAD) / 2);
}
