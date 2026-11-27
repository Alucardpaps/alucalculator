/**
 * AluCAD OS — Flow host adapter
 *
 * `src/flow/core` and `src/flow/nodes` are headless: they must not import UI
 * stores (Zustand), React or touch `window`. Anything a node or a module link
 * needs from the host application goes through this interface, which the UI
 * layer installs once at startup (see `src/components/flow/installFlowHost.ts`).
 *
 * Without a host (unit tests, workers, SSR) every call degrades to a safe
 * no-op / `undefined`, so the engine stays runnable on its own.
 *
 * Layer: flow/core. No React, no DOM, no UI store.
 */

/**
 * Type-only view of the UI-side CrossModuleBridge. `import type` is erased at
 * build time, so flow/core carries no runtime dependency on stores.
 */
export type FlowModuleBridge = typeof import('@/system/crossModuleBridge').CrossModuleBridge;

export interface FlowHostAdapter {
    /** Cross-module export actions (3D studio, 2D CAD blocks, cutting, FEA). */
    moduleBridge?: FlowModuleBridge;
    /** Read a named numeric parameter from the host CAD document (mm unless the name says otherwise). */
    readCadParameter?: (name: string) => number | undefined;
    /** Navigate the host to another route (e.g. '/fea/'). */
    navigate?: (href: string) => void;
}

let host: FlowHostAdapter = {};

/** Install (or replace) the host adapter. Returns a function that restores the previous one. */
export function setFlowHostAdapter(next: FlowHostAdapter): () => void {
    const prev = host;
    host = { ...next };
    return () => {
        host = prev;
    };
}

export function getFlowHostAdapter(): Readonly<FlowHostAdapter> {
    return host;
}

/** Navigate through the host; a no-op when no host is installed. */
export function hostNavigate(href: string): void {
    host.navigate?.(href);
}
