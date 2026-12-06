/**
 * Pure (React-free) VR action builders shared by the two hand wheels, the station headers and the
 * controllers, so the unit test walks the very same lists the UI renders. Every entry has a real `run`.
 *
 * Methodology (AGENTS.md §6.1): Heuristic Tier — UI wiring only, no engineering formulas; covered by
 * src/tests/xrButtons.test.ts.
 */

import { useXrUiStore, type SectionMode, type XrMode, type XrTool } from './xrUiStore';
import { useXrSettings } from './xrSettingsStore';
import type { Station } from './xrStations';
import type { XrIcon } from './xrIcons';

export interface ActionItem {
  id: string;
  /** English t12 key. */
  labelKey: string;
  /** Optional Turkish fallback for t12(lang, key, tr). */
  labelTr?: string;
  icon?: XrIcon;
  active?: boolean;
  disabled?: boolean;
  span?: number;
  run: () => void;
}

/** Always-available way out: hub room, module views and floating panels closed. */
export function goBackToRoom(): void {
  useXrUiStore.getState().backToRoom();
  useXrSettings.getState().setPanelOpen(false);
}

export const BACK_TO_ROOM_ID = 'back-to-room';

export function backToRoomItem(span?: number): ActionItem {
  return { id: BACK_TO_ROOM_ID, labelKey: 'Back to room', icon: 'hub', span, run: goBackToRoom };
}

export function toggleGrabTarget(): void {
  const s = useXrUiStore.getState();
  s.setGrabTarget(s.grabTarget === 'part' ? 'assembly' : 'part');
}

const nextSection = (s: SectionMode): SectionMode => (s === 'off' ? 'hand' : s === 'hand' ? 'fixed' : 'off');

export const EXPLODE_STEPS = [0, 0.25, 0.5, 1];
export const nextExplode = (f: number): number => EXPLODE_STEPS[(EXPLODE_STEPS.indexOf(f) + 1) % EXPLODE_STEPS.length] ?? 0;

export interface ActionWheelCtx {
  drafting: boolean;
  tool: XrTool;
  section: SectionMode;
  /** Exploded view factor 0…1. */
  explode: number;
  settingsOpen: boolean;
  grabTarget: 'assembly' | 'part';
  canUndo: boolean;
  canRedo: boolean;
  /** Opens the drafting board in front of the user. */
  draw: () => void;
  undo: () => void;
  redo: () => void;
}

/**
 * Action wheel on the MAIN hand (replaces the old quick-button dock): the everyday edit actions,
 * one press each. The off hand's palette keeps the navigation (Modules / Tools / Project / …).
 */
export function actionWheelItems(ctx: ActionWheelCtx): ActionItem[] {
  const ui = useXrUiStore.getState;
  return [
    { id: 'undo', icon: 'undo', labelKey: 'Undo', disabled: !ctx.canUndo, run: ctx.undo },
    { id: 'redo', icon: 'redo', labelKey: 'Redo', labelTr: 'Yinele', disabled: !ctx.canRedo, run: ctx.redo },
    { id: 'section', icon: 'section', labelKey: 'Section', active: ctx.section !== 'off', run: () => ui().setSection(nextSection(ui().section)) },
    // Measure toggles back to Grab, so the wheel never leaves you stuck in a tool
    { id: 'measure', icon: 'measure', labelKey: 'Measure', labelTr: 'Ölç', active: ctx.tool === 'measure', run: () => ui().setTool(ui().tool === 'measure' ? 'grab' : 'measure') },
    { id: 'explode', icon: 'explode', labelKey: 'Exploded view', active: ctx.explode > 0, run: () => ui().setExplode(nextExplode(ui().explode)) },
    {
      id: 'grab-target',
      icon: 'grab',
      labelKey: ctx.grabTarget === 'part' ? 'Grab: part' : 'Grab: assembly',
      active: ctx.grabTarget === 'part',
      run: toggleGrabTarget,
    },
    { id: 'draw', icon: 'draft', labelKey: 'Draw', active: ctx.drafting, run: ctx.draw },
    { id: 'settings', icon: 'settings', labelKey: 'VR settings', active: ctx.settingsOpen, run: () => useXrSettings.getState().setPanelOpen(!useXrSettings.getState().panelOpen) },
    backToRoomItem(),
  ];
}

export interface PaletteRootCtx {
  mode: XrMode;
  helpOpen: boolean;
}

/** Root ring of the navigation palette (off hand). Edit actions live on the main hand's action wheel. */
export function paletteRootItems(ctx: PaletteRootCtx): ActionItem[] {
  const ui = useXrUiStore.getState;
  return [
    { id: 'modules', icon: 'modules', labelKey: 'Modules', run: () => ui().pushPalette('modules') },
    { id: 'tools', icon: 'tools', labelKey: 'Tools', run: () => ui().pushPalette('tools') },
    { id: 'project', icon: 'project', labelKey: 'Project', run: () => ui().pushPalette('project') },
    ctx.mode === 'studio'
      ? { id: 'hub', icon: 'hub', labelKey: 'Hub', run: () => ui().setMode('hub') }
      : { id: 'studio', icon: 'studio', labelKey: '3D Studio', run: () => ui().setMode('studio') },
    { id: 'help', icon: 'help', labelKey: 'Help', active: ctx.helpOpen, run: () => ui().setHelp(!ui().helpOpen) },
    { id: 'more', icon: 'palette', labelKey: 'More', run: () => ui().pushPalette('more') },
    backToRoomItem(),
  ];
}

/** Station header buttons (Bring here / Pin / Close / Back to room). `bring` is injected (needs the camera). */
export function stationHeaderButtons(
  station: Pick<Station, 'id' | 'kind'>,
  summoned: { pinned: boolean } | undefined,
  bring: () => void = () => {},
): ActionItem[] {
  const ui = useXrUiStore.getState;
  const own: ActionItem[] = summoned
    ? [
        { id: 'pin', labelKey: summoned.pinned ? 'Unpin' : 'Pin', active: summoned.pinned, run: () => ui().togglePin(station.id) },
        { id: 'close', labelKey: 'Close', run: () => ui().dismiss(station.id) },
      ]
    : station.kind === 'studio'
      ? []
      : [{ id: 'bring', labelKey: 'Bring here', span: 2, run: bring }];
  return [...own, backToRoomItem(2)];
}

export interface MainHandMapping {
  controller: 'left' | 'right';
  /** Top face button of the main hand (B on the right, Y on the left): back to room. */
  top: 'b-button' | 'y-button';
  /** Lower face button of the main hand (A / X): action wheel show / hide. */
  wheel: 'a-button' | 'x-button';
  topAction: () => void;
}

export function mainHandMapping(leftHanded: boolean): MainHandMapping {
  return leftHanded
    ? { controller: 'left', top: 'y-button', wheel: 'x-button', topAction: goBackToRoom }
    : { controller: 'right', top: 'b-button', wheel: 'a-button', topAction: goBackToRoom };
}

/** Top face button of the OFF hand (Y on the left, B on the right): navigation palette show / hide. */
export function offHandMenuButton(leftHanded: boolean): 'y-button' | 'b-button' {
  return leftHanded ? 'b-button' : 'y-button';
}
