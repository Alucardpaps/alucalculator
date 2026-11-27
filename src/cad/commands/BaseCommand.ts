
import { Command } from './types';
import { Point } from '../kernel/types';
import { useCadStore } from '../store/cadStore';
import { cadPrompt } from './cadPrompt';

export abstract class BaseCommand implements Command {
    public abstract id: string;
    public abstract name: string;
    public abstract displayName: string;

    constructor() { }

    start(): void {
        // Default start behavior
        console.log(`Command ${this.displayName} started`);
    }

    cancel(): void {
        // Default cancel behavior
        useCadStore.getState().setCommandState('IDLE');
        useCadStore.getState().setCommandPrompt('Type a command');
    }

    protected finish(): void {
        useCadStore.getState().setCommandState('IDLE');
        useCadStore.getState().setActiveCommand(null);
    }

    onMouseMove(_point: Point): void {
        // Default: no-op
    }

    onMouseDown(_point: Point): void {
        // Default: no-op
    }

    onMouseUp(_point?: Point): void {
        // Default: no-op
    }

    abstract onPointInput(point: Point): void;

    onValueInput(value: string): void {
        // Right-click / double-click on the canvas send "ENTER": same as an empty Enter
        const word = value.trim().toUpperCase();
        if (word === '' || word === 'ENTER') {
            this.onKeyInput('Enter');
            return;
        }
        // Try to parse "x,y" coordinates
        const parts = value.split(',');
        if (parts.length === 2) {
            const x = parseFloat(parts[0].trim());
            const y = parseFloat(parts[1].trim());

            if (!isNaN(x) && !isNaN(y)) {
                // Success! Treat as a point click
                this.onPointInput({ x, y });
                return;
            }
        }

        console.warn('Invalid coordinate format:', value);
        // We could also notify the user via a toaster or the command prompt state
        useCadStore.getState().setCommandPrompt(cadPrompt('Invalid point: {value}', { value }));
    }

    onKeyInput(key: string): void {
        if (key === 'Escape') {
            this.cancel();
        } else if (key === 'Enter') {
            // AutoCAD: Enter / right-click ends a command that has nothing pending to confirm
            useCadStore.getState().setPreviewEntity(null);
            this.finish();
        }
    }

    renderPreview(_ctx: CanvasRenderingContext2D, _transform: (p: Point) => Point): void {
        // Default: no preview
    }

    /**
     * Shows a command-line prompt. `key` is an English t12 key looked up in the active UI
     * language; `{name}` placeholders are filled from `vars`. Text that is already translated
     * has no table entry and passes through unchanged.
     */
    protected setPrompt(key: string, vars: Record<string, string | number> = {}): void {
        const prompt = cadPrompt(key, vars);
        const st = useCadStore.getState();
        if (st.commandPrompt !== prompt || st.commandState !== 'AWAITING_POINT') {
            st.setCommandState('AWAITING_POINT');
            st.setCommandPrompt(prompt);
        }
    }
}
