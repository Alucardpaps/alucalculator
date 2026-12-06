import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  BACK_TO_ROOM_ID,
  EXPLODE_STEPS,
  actionWheelItems,
  goBackToRoom,
  mainHandMapping,
  offHandMenuButton,
  paletteRootItems,
  stationHeaderButtons,
  type ActionItem,
  type ActionWheelCtx,
} from '@/design-studio/xr/xrActions';
import { useXrUiStore } from '@/design-studio/xr/xrUiStore';
import { useXrSettings } from '@/design-studio/xr/xrSettingsStore';
import { buildStations } from '@/design-studio/xr/xrStations';
import { MODULE_REGISTRY } from '@/config/modules';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';

const stations = buildStations(MODULE_REGISTRY as never, CALCULATOR_REGISTRY_V2 as never);

const snap = () => {
  const s = useXrUiStore.getState();
  return JSON.stringify([
    s.mode, s.tool, s.section, s.explode, s.palettePath, s.helpOpen, s.grabTarget, s.summoned, s.activeStationId, s.calcSelection,
    useXrSettings.getState().panelOpen,
  ]);
};

/** A state that differs from every action target, so a real action must change something. */
function baseline(mode: 'hub' | 'studio' = 'studio') {
  const s = useXrUiStore.getState();
  s.setMode(mode);
  s.setTool('angle');
  s.setSection('off');
  s.setExplode(0);
  s.setHelp(false);
  s.setGrabTarget('assembly');
  s.resetPalette();
  s.setCalcSelection('group:mechanical', 'x');
  useXrSettings.getState().setPanelOpen(false);
}

function spies() {
  return { draw: vi.fn(), undo: vi.fn(), redo: vi.fn(), bring: vi.fn() };
}

function expectLive(list: ActionItem[], spyList: ReturnType<typeof vi.fn>[], mode: 'hub' | 'studio' = 'studio') {
  expect(list.length).toBeGreaterThan(0);
  for (const it of list) {
    expect(typeof it.run, it.id).toBe('function');
    baseline(mode);
    const before = snap();
    const calls = spyList.reduce((n, f) => n + f.mock.calls.length, 0);
    it.run();
    const after = spyList.reduce((n, f) => n + f.mock.calls.length, 0);
    expect(snap() !== before || after > calls, `${it.id} is a no-op`).toBe(true);
  }
}

describe('VR button builders', () => {
  beforeEach(() => baseline());

  const wheelCtx = (sp: ReturnType<typeof spies>, over: Partial<ActionWheelCtx> = {}): ActionWheelCtx => ({
    drafting: false,
    tool: 'grab',
    section: 'off',
    explode: 0,
    settingsOpen: false,
    grabTarget: 'assembly',
    canUndo: true,
    canRedo: true,
    ...sp,
    ...over,
  });

  it('action wheel (main hand): every item is live and carries what the old dock had plus Measure / Exploded view', () => {
    const sp = spies();
    const list = actionWheelItems(wheelCtx(sp));
    const ids = list.map((b) => b.id);
    for (const id of ['undo', 'redo', 'section', 'measure', 'explode', 'grab-target', 'settings', BACK_TO_ROOM_ID]) expect(ids, id).toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(list.every((b) => !!b.icon), 'every sector has an icon').toBe(true);
    expectLive(list, [sp.draw, sp.undo, sp.redo]);
    expectLive(list, [sp.draw, sp.undo, sp.redo], 'hub');
  });

  it('action wheel: Undo / Redo disabled without history, Measure toggles back to Grab, Exploded view cycles', () => {
    const sp = spies();
    const none = actionWheelItems(wheelCtx(sp, { canUndo: false, canRedo: false }));
    expect(none.find((b) => b.id === 'undo')!.disabled).toBe(true);
    expect(none.find((b) => b.id === 'redo')!.disabled).toBe(true);
    const ui = useXrUiStore.getState;
    ui().setTool('grab');
    const measure = () => actionWheelItems(wheelCtx(sp, { tool: ui().tool })).find((b) => b.id === 'measure')!;
    measure().run();
    expect(ui().tool).toBe('measure');
    expect(measure().active).toBe(true);
    measure().run();
    expect(ui().tool).toBe('grab');
    ui().setExplode(0);
    const seen: number[] = [];
    for (let i = 0; i < EXPLODE_STEPS.length; i++) {
      actionWheelItems(wheelCtx(sp)).find((b) => b.id === 'explode')!.run();
      seen.push(ui().explode);
    }
    expect(seen).toEqual([...EXPLODE_STEPS.slice(1), 0]);
    expect(actionWheelItems(wheelCtx(sp, { explode: 0.5 })).find((b) => b.id === 'explode')!.active).toBe(true);
  });

  it('palette root (off hand): navigation only, every item live, Back to room and Help present', () => {
    const list = paletteRootItems({ mode: 'hub', helpOpen: false });
    expect(list.map((b) => b.id)).toEqual(['modules', 'tools', 'project', 'studio', 'help', 'more', BACK_TO_ROOM_ID]);
    expectLive(list, [], 'hub');
    // the studio variant swaps "3D Studio" for "Hub"
    const studio = paletteRootItems({ mode: 'studio', helpOpen: false });
    expect(studio.map((b) => b.id)).toContain('hub');
    expect(studio.some((b) => b.id === BACK_TO_ROOM_ID)).toBe(true);
    expectLive(studio, []);
  });

  it('the two wheels split the work: no action appears on both except Back to room', () => {
    const sp = spies();
    const nav = paletteRootItems({ mode: 'studio', helpOpen: false }).map((b) => b.id);
    const act = actionWheelItems(wheelCtx(sp)).map((b) => b.id);
    expect(nav.filter((id) => act.includes(id))).toEqual([BACK_TO_ROOM_ID]);
  });

  it('grab toggle button flips the grab target and is active for part', () => {
    const sp = spies();
    const get = (g: 'assembly' | 'part') => actionWheelItems(wheelCtx(sp, { grabTarget: g })).find((b) => b.id === 'grab-target')!;
    expect(get('assembly').labelKey).toBe('Grab: assembly');
    expect(get('assembly').active).toBe(false);
    expect(get('part').labelKey).toBe('Grab: part');
    expect(get('part').active).toBe(true);
    useXrUiStore.getState().setGrabTarget('assembly');
    get('assembly').run();
    expect(useXrUiStore.getState().grabTarget).toBe('part');
    get('part').run();
    expect(useXrUiStore.getState().grabTarget).toBe('assembly');
  });

  it('every real station header has live buttons incl. Back to room, summoned or not', () => {
    expect(stations.length).toBeGreaterThan(2);
    for (const st of stations) {
      const bring = vi.fn();
      const idle = stationHeaderButtons(st, undefined, bring);
      expect(idle.some((b) => b.id === BACK_TO_ROOM_ID), st.id).toBe(true);
      for (const it of idle) {
        baseline();
        const before = snap();
        it.run();
        expect(snap() !== before || bring.mock.calls.length > 0, `${st.id}/${it.id}`).toBe(true);
      }
      if (st.kind === 'studio') continue;
      // summoned: Pin / Close / Back to room, driven through the real store
      for (const pinned of [false, true]) {
        baseline();
        useXrUiStore.getState().summon(st.id, { x: 0, y: 0.78, z: -1, rotY: 0 });
        if (pinned) useXrUiStore.getState().togglePin(st.id);
        const sm = useXrUiStore.getState().summoned[st.id];
        const list = stationHeaderButtons(st, sm, bring);
        expect(list.map((b) => b.id)).toEqual(['pin', 'close', BACK_TO_ROOM_ID]);
        expect(list[0].labelKey).toBe(pinned ? 'Unpin' : 'Pin');
        list[0].run();
        expect(useXrUiStore.getState().summoned[st.id].pinned).toBe(!pinned);
        list[1].run();
        expect(useXrUiStore.getState().summoned[st.id]).toBeUndefined();
      }
    }
  });

  it('Bring here calls the injected bring on a non-summoned desk', () => {
    const st = stations.find((s) => s.kind === 'calculators')!;
    const bring = vi.fn();
    stationHeaderButtons(st, undefined, bring).find((b) => b.id === 'bring')!.run();
    expect(bring).toHaveBeenCalledTimes(1);
  });
});

describe('goBackToRoom', () => {
  it('returns to the hub, clears module views and closes the settings panel, keeping pinned desks', () => {
    const ui = useXrUiStore.getState();
    ui.setMode('studio');
    ui.pushPalette('tools');
    ui.setCalcSelection('group:mechanical', 'gear');
    ui.setHelp(true);
    ui.summon('a', { x: 0, y: 0.8, z: 0, rotY: 0 });
    ui.togglePin('a');
    ui.summon('b', { x: 1, y: 0.8, z: 0, rotY: 0 });
    useXrSettings.getState().setPanelOpen(true);
    goBackToRoom();
    const s = useXrUiStore.getState();
    expect(s.mode).toBe('hub');
    expect(s.palettePath).toEqual([]);
    expect(s.calcSelection).toEqual({});
    expect(s.helpOpen).toBe(false);
    expect(Object.keys(s.summoned)).toEqual(['a']);
    expect(useXrSettings.getState().panelOpen).toBe(false);
  });
});

describe('hand buttons', () => {
  it('main top button is back to room on both handednesses (B on the right, Y on the left); each wheel has its own button', () => {
    const right = mainHandMapping(false);
    const left = mainHandMapping(true);
    expect(right).toMatchObject({ controller: 'right', top: 'b-button', wheel: 'a-button' });
    expect(left).toMatchObject({ controller: 'left', top: 'y-button', wheel: 'x-button' });
    // each wheel has its own controller button, never the back button: off hand Y (right-handed) / B (left-handed)
    expect(offHandMenuButton(false)).toBe('y-button');
    expect(offHandMenuButton(true)).toBe('b-button');
    for (const lh of [false, true]) {
      const m = mainHandMapping(lh);
      expect(new Set([m.top, m.wheel, offHandMenuButton(lh)]).size).toBe(3);
    }
    expect(right.topAction).toBe(goBackToRoom);
    expect(left.topAction).toBe(goBackToRoom);
    useXrUiStore.getState().setMode('studio');
    right.topAction();
    expect(useXrUiStore.getState().mode).toBe('hub');
  });
});
