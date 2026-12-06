/**
 * Loads PlaneGCS in Node for vitest. The emscripten loader calls
 * `fileURLToPath(new URL('file:///'))` at start-up, which throws on Windows, so that call
 * is shimmed for the duration of the load; the WASM bytes are passed in directly.
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import type { GcsLike } from '../../cad/constraints/sketchSolver';

let cached: Promise<GcsLike> | null = null;

export function loadGcs(): Promise<GcsLike> {
    if (!cached) {
        cached = (async () => {
            const { init_planegcs_module, GcsWrapper } = await import('@salusoft89/planegcs');
            const wasm = path.resolve('node_modules/@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm');
            const u = url as unknown as { fileURLToPath: (x: unknown) => string };
            const orig = u.fileURLToPath;
            u.fileURLToPath = (x: unknown) => {
                try { return orig(x); } catch { return process.cwd(); }
            };
            try {
                const mod = await (init_planegcs_module as unknown as (a: object) => Promise<any>)({ wasmBinary: fs.readFileSync(wasm) });
                return new GcsWrapper(new mod.GcsSystem()) as unknown as GcsLike;
            } finally {
                u.fileURLToPath = orig;
            }
        })();
    }
    return cached;
}
