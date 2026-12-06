/**
 * Oil-port passage layout for the cylinder end caps, shared by the 2D section, the part sheets and the
 * 3D export so the three always agree.
 *
 * Port A sits on the rear cap and port B on the front head (gland). Each port is reached by a radial
 * drill from the port bottom and an axial drill from the inner face of the cap, which opens into the
 * chamber (chamber A = full bore, chamber B = annulus between bore and rod).
 *
 * Tier: Heuristic layout. The passage Ø is the port bore from the sizing engine (ISO 6149-1 /
 * ISO 1179-1 port size), limited so the axial drill keeps ≥ 3.5 mm off the rod; that clears the
 * guide-ring grooves (Slydring radial depth ≤ 2.5 mm, ISO 10766). Port B sits near the inner face of the
 * head, so its drills end before the rod seal groove.
 */

/** Passage Ø, mm. */
export function portPassageDia(boreD: number, rodD: number, portBore?: number): number {
    return Number(Math.max(4, Math.min(portBore ?? 14, (boreD - rodD) / 2 - 3.5)).toFixed(1));
}

/**
 * Axial distance of port B's radial drill from the inner face of the front head, mm: as close to the
 * inner face as the drill allows (2 mm web), so both drills end before the rod seal groove. glandLen is
 * kept in the signature for callers; the position does not grow with the head length.
 */
export function portBAxialPos(_glandLen: number, dp: number): number {
    return Number((dp / 2 + 2).toFixed(1));
}
