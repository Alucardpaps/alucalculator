/**
 * Bounded undo/redo stack of immutable snapshots.
 * Layer: flow/core (no UI).
 */

export interface History<T> {
    past: T[];
    future: T[];
    limit: number;
}

export function createHistory<T>(limit = 60): History<T> {
    return { past: [], future: [], limit };
}

/** Records `present` before a change. Clears the redo branch. */
export function pushHistory<T>(h: History<T>, present: T): History<T> {
    const past = [...h.past, present];
    if (past.length > h.limit) past.splice(0, past.length - h.limit);
    return { ...h, past, future: [] };
}

export function undoHistory<T>(h: History<T>, present: T): { history: History<T>; state: T } | null {
    if (!h.past.length) return null;
    const state = h.past[h.past.length - 1];
    return { history: { ...h, past: h.past.slice(0, -1), future: [present, ...h.future] }, state };
}

export function redoHistory<T>(h: History<T>, present: T): { history: History<T>; state: T } | null {
    if (!h.future.length) return null;
    const [state, ...rest] = h.future;
    return { history: { ...h, past: [...h.past, present], future: rest }, state };
}
