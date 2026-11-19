/**
 * Pure helpers for the VR room devices (TV / laptop media screens, internet radio) and the room
 * layout. No React, no DOM.
 *
 * Honest web limits: WebXR renders WebGL only, so web pages / iframes (YouTube, YouTube Music,
 * streaming services) cannot be shown; a video can only be used as a texture when it is the user's
 * own file or a direct media URL served with CORS headers.
 */

export type MediaUrlKind = 'video' | 'hls' | 'blocked-streaming' | 'insecure' | 'invalid';

/** Sites whose content is a web page / protected stream, never a CORS media file. */
const STREAMING_HOSTS = [
  'youtube.com', 'youtu.be', 'youtube-nocookie.com', 'music.youtube.com', 'spotify.com', 'netflix.com',
  'twitch.tv', 'vimeo.com', 'dailymotion.com', 'tiktok.com', 'instagram.com', 'facebook.com', 'primevideo.com',
  'disneyplus.com', 'deezer.com', 'soundcloud.com', 'apple.com', 'x.com', 'twitter.com',
];

export function classifyMediaUrl(raw: string, pageIsHttps = true): { kind: MediaUrlKind; host?: string } {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { kind: 'invalid' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:' && u.protocol !== 'blob:') return { kind: 'invalid' };
  const host = u.hostname.toLowerCase();
  if (STREAMING_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return { kind: 'blocked-streaming', host };
  if (pageIsHttps && u.protocol === 'http:') return { kind: 'insecure', host };
  if (/\.m3u8($|\?)/i.test(u.pathname + u.search)) return { kind: 'hls', host };
  return { kind: 'video', host };
}

export function clampTime(t: number, duration: number): number {
  if (!Number.isFinite(t)) return 0;
  const d = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  return Math.min(Math.max(0, t), d);
}

/** 75 → "1:15", 3725 → "1:02:05". */
export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '--:--';
  const s = Math.floor(sec % 60);
  const m = Math.floor((sec / 60) % 60);
  const h = Math.floor(sec / 3600);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function stepVolume(v: number, delta: number): number {
  return Math.round(Math.min(1, Math.max(0, v + delta)) * 100) / 100;
}

// ─── Internet radio (Radio Browser, radio-browser.info: public, no key) ──────────────────────

/** Public API mirrors (tried in order). Only search parameters are sent — no user data. */
export const RADIO_MIRRORS = ['https://de1.api.radio-browser.info', 'https://nl1.api.radio-browser.info', 'https://at1.api.radio-browser.info'];

export const RADIO_GENRES = ['jazz', 'classical', 'rock', 'pop', 'electronic', 'lofi', 'news', 'ambient'];
export const RADIO_COUNTRIES = ['TR', 'DE', 'GB', 'US', 'FR', 'IT', 'ES', 'NL'];

export interface RadioQuery {
  tag?: string;
  countrycode?: string;
  name?: string;
  limit?: number;
}

export function buildRadioSearchUrl(base: string, q: RadioQuery): string {
  const p = new URLSearchParams();
  if (q.tag) p.set('tag', q.tag);
  if (q.countrycode) p.set('countrycode', q.countrycode);
  if (q.name) p.set('name', q.name);
  p.set('limit', String(Math.min(100, Math.max(1, q.limit ?? 40))));
  p.set('hidebroken', 'true');
  p.set('order', 'clickcount');
  p.set('reverse', 'true');
  return `${base}/json/stations/search?${p.toString()}`;
}

export interface RadioStation {
  id: string;
  name: string;
  url: string;
  country: string;
  tags: string;
  codec: string;
  bitrate: number;
}

/**
 * Keeps playable stations only: https stream (an https page cannot play http audio), last check OK,
 * deduplicated by stream URL. Station logos are not loaded (they come from arbitrary hosts).
 */
export function parseRadioStations(json: unknown): RadioStation[] {
  if (!Array.isArray(json)) return [];
  const seen = new Set<string>();
  const out: RadioStation[] = [];
  for (const raw of json) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const url = String(r.url_resolved || r.url || '');
    if (!url.startsWith('https://')) continue;
    if (r.lastcheckok !== undefined && Number(r.lastcheckok) !== 1) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({
      id: String(r.stationuuid || url),
      name: String(r.name || '').trim().slice(0, 80) || url,
      url,
      country: String(r.countrycode || r.country || ''),
      tags: String(r.tags || '').split(',').slice(0, 3).join(', '),
      codec: String(r.codec || ''),
      bitrate: Number(r.bitrate) || 0,
    });
  }
  return out;
}

export function toggleFavourite(list: RadioStation[], st: RadioStation): RadioStation[] {
  return list.some((f) => f.id === st.id) ? list.filter((f) => f.id !== st.id) : [...list, st].slice(-50);
}

/** Favourites from localStorage text (validated; anything malformed is dropped). */
export function parseFavourites(text: string | null): RadioStation[] {
  if (!text) return [];
  try {
    const arr = JSON.parse(text);
    return parseRadioStations(Array.isArray(arr) ? arr.map((s: RadioStation) => ({ ...s, url_resolved: s.url, stationuuid: s.id, countrycode: s.country })) : []);
  } catch {
    return [];
  }
}

// ─── Room layout (metres, user starts at the origin facing −Z) ───────────────────────────────

export interface RoomLayout {
  /** Inner room bounds. */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  /** Central holo-table (the 3D studio station). */
  holo: { x: number; z: number; radius: number; height: number };
  /** Floor pad in front of the holo-table: stepping on it enters the 3D studio. */
  pad: { x: number; z: number };
  tv: { x: number; y: number; z: number; rotY: number; width: number };
  laptop: { x: number; y: number; z: number; rotY: number; /** screen lean about its hinge (local X), rad */ tilt: number };
  radio: { x: number; y: number; z: number; rotY: number };
  /** Decorative workbenches along the side walls. */
  benches: { x: number; z: number; rotY: number; width: number }[];
}

export function roomLayout(): RoomLayout {
  return {
    minX: -6,
    maxX: 6,
    minZ: -6,
    maxZ: 4.0,
    height: 3.4,
    holo: { x: 0, z: -1.25, radius: 0.62, height: 0.92 },
    pad: { x: 0, z: -0.35 },
    tv: { x: -5.9, y: 1.75, z: -0.6, rotY: Math.PI / 2, width: 2.2 },
    // workbenches along the front wall (behind the start point), facing the room (−Z); clear of the
    // station arc (see src/tests/xrLayout.test.ts). Devices stand upright on the bench tops.
    // y = bench top (0.82 + half the 0.05 top): devices rest on it
    laptop: { x: 3.4, y: 0.845, z: 3.3, rotY: Math.PI, tilt: -0.28 },
    radio: { x: -3.4, y: 0.845, z: 3.3, rotY: Math.PI },
    benches: [
      { x: -3.4, z: 3.3, rotY: Math.PI, width: 2.2 },
      { x: 3.4, z: 3.3, rotY: Math.PI, width: 2.2 },
    ],
  };
}
