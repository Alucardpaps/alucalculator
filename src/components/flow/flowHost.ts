/**
 * UI-side installer for the Flow host adapter (see `src/flow/core/hostAdapter.ts`).
 *
 * The headless flow layer never imports stores; this module wires the real
 * application in. It is a side-effect import used by the Flow UI entry points
 * (FlowCanvas, NodeInspector, EngineeringNode). Idempotent.
 */

import { setFlowHostAdapter } from '@/flow/core/hostAdapter';
import { CrossModuleBridge } from '@/system/crossModuleBridge';
import { useCADCanvasStore } from '@/store/CADCanvasStore';

let installed = false;

export function installFlowHost(): void {
    if (installed) return;
    installed = true;
    setFlowHostAdapter({
        moduleBridge: CrossModuleBridge,
        readCadParameter: (name) => {
            const dim = useCADCanvasStore.getState().dimensions.find((d) => d.id === name);
            return dim ? dim.value : undefined;
        },
        navigate: (href) => {
            if (typeof window !== 'undefined') window.location.href = href;
        },
    });
}

installFlowHost();
