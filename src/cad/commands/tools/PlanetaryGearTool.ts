/**
 * AluCAD — Planetary Gearbox Tool (v2)
 * 
 * Generates a full sun-planet-ring gear assembly with setParams support.
 */

import { Command } from '../types';
import { Point, createPlanetaryGearEntity } from '../../kernel/types';
import { useCadStore } from '../../store/cadStore';
import { cadPrompt } from '../cadPrompt';

interface PlanetaryParams {
    module: number;
    sunTeeth: number;
    planetTeeth: number;
}

export class PlanetaryGearTool implements Command {
    id = 'PLANETARY_GEAR';
    name = 'Planetary Gearbox';
    displayName = 'Planetary';

    private center: Point | null = null;
    private params: PlanetaryParams = { module: 2, sunTeeth: 20, planetTeeth: 20 };
    private step: 'CENTER' | 'MODULE' | 'SUN_Z' | 'PLANET_Z' = 'CENTER';

    start(): void {
        this.step = 'CENTER';
        useCadStore.setState({
            commandState: 'AWAITING_POINT',
            commandPrompt: cadPrompt('Click for gearbox center:'),
        });
    }

    /**
     * Pre-configure parameters from ToolPropertyPanel.
     */
    setParams(params: Partial<PlanetaryParams>): void {
        if (params.module !== undefined && params.module > 0) this.params.module = params.module;
        if (params.sunTeeth !== undefined && params.sunTeeth >= 6) this.params.sunTeeth = Math.round(params.sunTeeth);
        if (params.planetTeeth !== undefined && params.planetTeeth >= 6) this.params.planetTeeth = Math.round(params.planetTeeth);

        // Transition to placement
        this.step = 'CENTER';
        const newPrompt = cadPrompt('m={m}, sun={sun}, planet={planet} — Click for center:', { m: this.params.module, sun: this.params.sunTeeth, planet: this.params.planetTeeth });
        const current = useCadStore.getState();
        if (current.commandPrompt !== newPrompt || current.commandState !== 'AWAITING_POINT') {
            useCadStore.setState({
                commandState: 'AWAITING_POINT',
                commandPrompt: newPrompt,
            });
        }
    }

    public getParams(): PlanetaryParams {
        return { ...this.params };
    }

    public placeNow(): void {
        const store = useCadStore.getState();
        this.center = store.cursorWorld || { x: 0, y: 0 };
        this.generate();
    }

    onPointInput(point: Point): void {
        if (this.step === 'CENTER') {
            this.center = point;
            this.generate();
        }
    }

    onValueInput(value: string): void {
        const num = parseFloat(value);
        if (isNaN(num) || num <= 0) {
            useCadStore.setState({ commandPrompt: cadPrompt('Invalid value. Enter a positive number:') });
            return;
        }

        if (this.step === 'MODULE') {
            this.params.module = num;
            this.step = 'SUN_Z';
            useCadStore.setState({ commandPrompt: cadPrompt('Sun Teeth (current: {n}):', { n: this.params.sunTeeth }) });
        } else if (this.step === 'SUN_Z') {
            this.params.sunTeeth = Math.round(num);
            this.step = 'PLANET_Z';
            useCadStore.setState({ commandPrompt: cadPrompt('Planet Teeth (current: {n}):', { n: this.params.planetTeeth }) });
        } else if (this.step === 'PLANET_Z') {
            this.params.planetTeeth = Math.round(num);
            this.step = 'CENTER';
            useCadStore.setState({
                commandState: 'AWAITING_POINT',
                commandPrompt: cadPrompt('Click for gearbox center:'),
            });
        }
    }

    onMouseMove(point: Point): void {
        if (this.step !== 'CENTER') return;
        
        const store = useCadStore.getState();
        const preview = createPlanetaryGearEntity(
            point, 
            this.params.module, 
            this.params.sunTeeth, 
            this.params.planetTeeth, 
            store.activeLayerId, 
            'rgba(0, 229, 255, 0.3)'
        );
        store.setPreviewEntity(preview);
    }

    onKeyInput(key: string): void {
        if (key === 'Escape') this.cancel();
    }

    cancel(): void {
        this.center = null;
        useCadStore.setState({ previewEntity: null });
    }

    renderPreview(): void { }

    private generate(): void {
        if (!this.center) return;
        const store = useCadStore.getState();
        store.pushHistory('Planetary Gearbox');

        const entity = createPlanetaryGearEntity(
            this.center, 
            this.params.module, 
            this.params.sunTeeth, 
            this.params.planetTeeth,
            store.activeLayerId, 
            store.layers.find(l => l.id === store.activeLayerId)?.color || '#ffffff'
        );

        store.addEntity(entity);
        useCadStore.setState({ 
            previewEntity: null, 
            commandState: 'AWAITING_POINT', 
            commandPrompt: cadPrompt('Planetary gearbox created. Click for next or ESC:') 
        });
        this.center = null;
    }
}
