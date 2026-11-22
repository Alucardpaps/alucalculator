/**
 * AluCAD — OSNAP marker glyphs.
 *
 * Drawn in screen space at a constant pixel size, so markers look the same at any zoom.
 * The glyph language follows the usual drafting convention (square = endpoint,
 * triangle = midpoint, x = intersection, circle = center, diamond = quadrant,
 * hourglass = nearest) but the shapes are our own:
 *   start point  → filled square        end point → outline square
 *   midpoint     → outline triangle     on line   → hourglass
 */

import type { Point, SnapResult } from '../kernel/types';

/** Half size of a snap glyph in CSS pixels. */
export const SNAP_MARKER_HALF_PX = 6;

/** English label (t12 key) for a snap. */
export function snapLabelKey(snap: Pick<SnapResult, 'mode' | 'endpoint'>): string {
    switch (snap.mode) {
        case 'END': return snap.endpoint === 'start' ? 'Start point' : snap.endpoint === 'end' ? 'End point' : 'Endpoint';
        case 'MID': return 'Midpoint';
        case 'NEA': return 'On line';
        case 'INT': return 'Intersection';
        case 'CEN': return 'Center';
        case 'QUA': return 'Quadrant';
        case 'TAN': return 'Tangent';
        case 'PER': return 'Perpendicular';
    }
    return 'Snap';
}

/** Turkish inline fallback for `t12(lang, en, tr)`. */
export const SNAP_LABEL_TR: Record<string, string> = {
    'Start point': 'Başlangıç noktası',
    'End point': 'Bitiş noktası',
    'Endpoint': 'Uç nokta',
    'Midpoint': 'Orta nokta',
    'On line': 'Çizgi üzerinde',
    'Intersection': 'Kesişim',
    'Center': 'Merkez',
    'Quadrant': 'Çeyrek noktası',
    'Tangent': 'Teğet',
    'Perpendicular': 'Dik',
};

function glyphPath(ctx: CanvasRenderingContext2D, snap: SnapResult, x: number, y: number, s: number): void {
    ctx.beginPath();
    switch (snap.mode) {
        case 'END':
            ctx.rect(x - s, y - s, s * 2, s * 2);
            break;
        case 'MID':
            ctx.moveTo(x, y - s);
            ctx.lineTo(x + s, y + s * 0.8);
            ctx.lineTo(x - s, y + s * 0.8);
            ctx.closePath();
            break;
        case 'NEA':
            // hourglass: top bar, diagonal, bottom bar, diagonal back
            ctx.moveTo(x - s, y - s);
            ctx.lineTo(x + s, y - s);
            ctx.lineTo(x - s, y + s);
            ctx.lineTo(x + s, y + s);
            ctx.closePath();
            break;
        case 'INT':
            ctx.moveTo(x - s, y - s);
            ctx.lineTo(x + s, y + s);
            ctx.moveTo(x + s, y - s);
            ctx.lineTo(x - s, y + s);
            break;
        case 'CEN':
            ctx.arc(x, y, s, 0, Math.PI * 2);
            break;
        case 'TAN':
            ctx.arc(x, y + s * 0.25, s * 0.75, 0, Math.PI * 2);
            ctx.moveTo(x - s, y - s * 0.5);
            ctx.lineTo(x + s, y - s * 0.5);
            break;
        case 'PER':
            ctx.moveTo(x - s, y - s);
            ctx.lineTo(x - s, y + s);
            ctx.lineTo(x + s, y + s);
            ctx.moveTo(x - s, y);
            ctx.lineTo(x, y);
            ctx.lineTo(x, y + s);
            break;
        default: // QUA → diamond
            ctx.moveTo(x, y - s);
            ctx.lineTo(x + s, y);
            ctx.lineTo(x, y + s);
            ctx.lineTo(x - s, y);
            ctx.closePath();
    }
}

/**
 * Draw the marker for `snap` at screen point `sp` with a halo (`halo`) for contrast and an
 * optional label tooltip next to it.
 */
export function drawSnapMarker(
    ctx: CanvasRenderingContext2D,
    sp: Point,
    snap: SnapResult,
    color: string,
    halo: string,
    label?: string | null
): void {
    const s = SNAP_MARKER_HALF_PX;
    const x = Math.round(sp.x) + 0.5;
    const y = Math.round(sp.y) + 0.5;
    ctx.save();
    ctx.lineJoin = 'miter';

    glyphPath(ctx, snap, x, y, s);
    ctx.strokeStyle = halo;
    ctx.lineWidth = 4;
    ctx.stroke();
    if (snap.mode === 'END' && snap.endpoint === 'start') {
        ctx.fillStyle = color;
        ctx.fill();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.75;
    ctx.stroke();

    if (label) {
        ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const w = ctx.measureText(label).width;
        const bx = x + s + 8;
        const by = y + s + 6;
        ctx.fillStyle = halo;
        ctx.fillRect(bx, by - 8, w + 10, 16);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 0.5, by - 7.5, w + 9, 15);
        ctx.fillStyle = color;
        ctx.fillText(label, bx + 5, by + 0.5);
    }
    ctx.restore();
}
