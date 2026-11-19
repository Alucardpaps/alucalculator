/**
 * VR comfort & quality settings, persisted in this browser (localStorage, wrapped in try/catch:
 * private windows and blocked storage fall back to defaults). Pure rules live in xrSettings.ts.
 */

import { create } from 'zustand';
import { DEFAULT_XR_SETTINGS, parseSettings, sanitizeSettings, type XrSettings } from './xrSettings';

const KEY = 'alucad-xr-settings';

function load(): XrSettings {
  try {
    return parseSettings(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY));
  } catch {
    return { ...DEFAULT_XR_SETTINGS };
  }
}

function save(s: XrSettings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: settings last for this session only */
  }
}

interface XrSettingsState extends XrSettings {
  /** Settings panel open (floating, in front of the user). */
  panelOpen: boolean;
  set: (patch: Partial<XrSettings>) => void;
  reset: () => void;
  setPanelOpen: (open: boolean) => void;
}

const pickSettings = (s: XrSettingsState): XrSettings => sanitizeSettings(s);

export const useXrSettings = create<XrSettingsState>()((set, get) => ({
  ...load(),
  panelOpen: false,
  set: (patch) => {
    const next = sanitizeSettings({ ...pickSettings(get()), ...patch });
    set(next);
    save(next);
  },
  reset: () => {
    // a reset does not replay the first-visit tour
    const next = { ...DEFAULT_XR_SETTINGS, tourSeen: get().tourSeen };
    set(next);
    save(next);
  },
  setPanelOpen: (panelOpen) => set({ panelOpen }),
}));
