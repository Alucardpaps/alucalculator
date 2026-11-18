/**
 * State of the room devices: what each media screen shows and the radio. Sources are set from the
 * desktop overlay (file picker / URL, before entering VR) or from inside VR. Not persisted, except
 * radio favourites (localStorage, a per-viewer convenience).
 */

import { create } from 'zustand';
import { classifyMediaUrl, parseFavourites, toggleFavourite, type RadioStation } from './xrMedia';

export type ScreenId = 'tv' | 'laptop';

export interface ScreenState {
  kind: 'none' | 'file' | 'url' | 'sheet';
  src?: string;
  label: string;
  /** English t12 key of a problem to show on the screen. */
  message?: string;
}

const FAV_KEY = 'alucad-xr-radio-favourites';

function loadFavs(): RadioStation[] {
  try {
    return typeof localStorage === 'undefined' ? [] : parseFavourites(localStorage.getItem(FAV_KEY));
  } catch {
    return [];
  }
}

interface DevicesState {
  screens: Record<ScreenId, ScreenState>;
  radio: {
    station: RadioStation | null;
    playing: boolean;
    volume: number;
    /** English t12 key of the last problem, or ''. */
    status: string;
    positional: boolean;
    results: RadioStation[];
    loading: boolean;
    favourites: RadioStation[];
    view: 'results' | 'favourites';
  };
  setScreenFile: (id: ScreenId, file: File) => void;
  setScreenUrl: (id: ScreenId, url: string) => void;
  setScreenSheet: (id: ScreenId) => void;
  setScreenMessage: (id: ScreenId, message: string | undefined) => void;
  clearScreen: (id: ScreenId) => void;
  setRadio: (patch: Partial<DevicesState['radio']>) => void;
  toggleFavourite: (st: RadioStation) => void;
}

const empty = (): ScreenState => ({ kind: 'none', label: '' });

export const useDevicesStore = create<DevicesState>()((set, get) => ({
  screens: { tv: empty(), laptop: empty() },
  radio: { station: null, playing: false, volume: 0.6, status: '', positional: true, results: [], loading: false, favourites: loadFavs(), view: 'results' },
  setScreenFile: (id, file) => {
    const prev = get().screens[id];
    if (prev.kind === 'file' && prev.src) URL.revokeObjectURL(prev.src);
    set((s) => ({ screens: { ...s.screens, [id]: { kind: 'file', src: URL.createObjectURL(file), label: file.name } } }));
  },
  setScreenUrl: (id, url) => {
    const c = classifyMediaUrl(url, typeof location === 'undefined' || location.protocol === 'https:');
    const message =
      c.kind === 'blocked-streaming'
        ? 'Streaming sites (YouTube, Netflix, Spotify…) are web pages and cannot be shown in VR. Use your own video file or a direct video link.'
        : c.kind === 'insecure'
          ? 'Only https video links can play on this secure page.'
          : c.kind === 'invalid'
            ? 'This is not a valid video link.'
            : undefined;
    set((s) => ({ screens: { ...s.screens, [id]: message ? { kind: 'none', label: url, message } : { kind: 'url', src: url.trim(), label: url.trim() } } }));
  },
  setScreenSheet: (id) => set((s) => ({ screens: { ...s.screens, [id]: { kind: 'sheet', label: '' } } })),
  setScreenMessage: (id, message) => set((s) => ({ screens: { ...s.screens, [id]: { ...s.screens[id], message } } })),
  clearScreen: (id) => {
    const prev = get().screens[id];
    if (prev.kind === 'file' && prev.src) URL.revokeObjectURL(prev.src);
    set((s) => ({ screens: { ...s.screens, [id]: empty() } }));
  },
  setRadio: (patch) => set((s) => ({ radio: { ...s.radio, ...patch } })),
  toggleFavourite: (st) => {
    const favourites = toggleFavourite(get().radio.favourites, st);
    try {
      localStorage.setItem(FAV_KEY, JSON.stringify(favourites));
    } catch {
      /* private mode: favourites stay for this session only */
    }
    set((s) => ({ radio: { ...s.radio, favourites } }));
  },
}));
