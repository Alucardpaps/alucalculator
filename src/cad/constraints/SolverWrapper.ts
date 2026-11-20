/**
 * Loads PlaneGCS (WASM) once and solves 2D sketches through `solveSketch`.
 * The package is imported dynamically so neither SSR nor the initial bundle pulls it in.
 */
import type { CadEntity, Constraint } from '../kernel/types';
import { solveSketch, type GcsLike, type SketchSolveResult } from './sketchSolver';

const WASM_URL = '/planegcs.wasm';

export class SolverWrapper {
    private gcs: GcsLike | null = null;
    private loading: Promise<void> | null = null;
    /** Last load error, shown to the user instead of failing silently. */
    public loadError: string | null = null;

    /** The loaded GcsWrapper (shared by the 2D CAD and Part Studio sketches). */
    get instance(): GcsLike | null {
        return this.gcs;
    }

    get ready(): boolean {
        return this.gcs !== null;
    }

    /** Browser init: fetches /planegcs.wasm. Safe to call repeatedly. */
    init(): Promise<void> {
        if (this.gcs || typeof window === 'undefined') return Promise.resolve();
        if (!this.loading) {
            this.loading = (async () => {
                try {
                    const { init_planegcs_module, GcsWrapper } = await import('@salusoft89/planegcs');
                    const mod = await init_planegcs_module({ locateFile: () => WASM_URL });
                    this.gcs = new GcsWrapper(new mod.GcsSystem()) as unknown as GcsLike;
                    this.loadError = null;
                } catch (e) {
                    this.loadError = String((e as Error)?.message ?? e);
                    this.loading = null;
                }
            })();
        }
        return this.loading;
    }

    /** Uses an already constructed GcsWrapper (tests, workers). */
    attach(gcs: GcsLike): void {
        this.gcs = gcs;
    }

    solve(entities: CadEntity[], constraints: Constraint[]): SketchSolveResult {
        return solveSketch(this.gcs, entities, constraints);
    }
}

export const solverWrapper = new SolverWrapper();
