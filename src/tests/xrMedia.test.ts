import { describe, it, expect } from 'vitest';
import {
  classifyMediaUrl,
  clampTime,
  formatTime,
  stepVolume,
  buildRadioSearchUrl,
  parseRadioStations,
  toggleFavourite,
  parseFavourites,
  roomLayout,
  RADIO_MIRRORS,
} from '@/design-studio/xr/xrMedia';
import { arcLayout } from '@/design-studio/xr/xrStations';

describe('media URL classification (honest limits)', () => {
  it('blocks streaming sites, insecure and invalid URLs; detects HLS', () => {
    expect(classifyMediaUrl('https://www.youtube.com/watch?v=x').kind).toBe('blocked-streaming');
    expect(classifyMediaUrl('https://music.youtube.com/').kind).toBe('blocked-streaming');
    expect(classifyMediaUrl('https://youtu.be/abc').kind).toBe('blocked-streaming');
    expect(classifyMediaUrl('http://example.com/a.mp4').kind).toBe('insecure');
    expect(classifyMediaUrl('not a url').kind).toBe('invalid');
    expect(classifyMediaUrl('ftp://x/y.mp4').kind).toBe('invalid');
    expect(classifyMediaUrl('https://cdn.example.com/live/index.m3u8?t=1').kind).toBe('hls');
    expect(classifyMediaUrl('https://cdn.example.com/clip.mp4').kind).toBe('video');
    expect(classifyMediaUrl('blob:https://site/123').kind).toBe('video');
  });
  it('time and volume helpers', () => {
    expect(formatTime(75)).toBe('1:15');
    expect(formatTime(3725)).toBe('1:02:05');
    expect(formatTime(NaN)).toBe('--:--');
    expect(clampTime(-3, 10)).toBe(0);
    expect(clampTime(12, 10)).toBe(10);
    expect(clampTime(12, NaN)).toBe(12);
    expect(stepVolume(0.95, 0.1)).toBe(1);
    expect(stepVolume(0.05, -0.1)).toBe(0);
  });
});

describe('radio browser', () => {
  it('builds a search URL with only search parameters', () => {
    const u = new URL(buildRadioSearchUrl(RADIO_MIRRORS[0], { tag: 'jazz', countrycode: 'TR', limit: 500 }));
    expect(u.origin).toBe('https://de1.api.radio-browser.info');
    expect(u.pathname).toBe('/json/stations/search');
    expect(u.searchParams.get('tag')).toBe('jazz');
    expect(u.searchParams.get('countrycode')).toBe('TR');
    expect(u.searchParams.get('limit')).toBe('100');
    expect([...u.searchParams.keys()].sort()).toEqual(['countrycode', 'hidebroken', 'limit', 'order', 'reverse', 'tag']);
  });
  it('keeps https, working, unique streams', () => {
    const s = parseRadioStations([
      { stationuuid: 'a', name: ' Jazz FM ', url_resolved: 'https://s/1', lastcheckok: 1, countrycode: 'GB', tags: 'jazz,smooth,soul,extra', codec: 'MP3', bitrate: 128 },
      { stationuuid: 'b', name: 'Insecure', url_resolved: 'http://s/2', lastcheckok: 1 },
      { stationuuid: 'c', name: 'Broken', url_resolved: 'https://s/3', lastcheckok: 0 },
      { stationuuid: 'd', name: 'Dup', url_resolved: 'https://s/1', lastcheckok: 1 },
      null,
    ]);
    expect(s).toHaveLength(1);
    expect(s[0]).toEqual({ id: 'a', name: 'Jazz FM', url: 'https://s/1', country: 'GB', tags: 'jazz, smooth, soul', codec: 'MP3', bitrate: 128 });
    expect(parseRadioStations({ not: 'array' })).toEqual([]);
  });
  it('favourites toggle and round-trip through storage text', () => {
    const st = parseRadioStations([{ stationuuid: 'a', name: 'A', url_resolved: 'https://s/1', lastcheckok: 1 }])[0];
    const f1 = toggleFavourite([], st);
    expect(f1).toHaveLength(1);
    expect(toggleFavourite(f1, st)).toHaveLength(0);
    expect(parseFavourites(JSON.stringify(f1))).toEqual(f1);
    expect(parseFavourites('{broken')).toEqual([]);
    expect(parseFavourites(null)).toEqual([]);
  });
});

describe('room layout', () => {
  const r = roomLayout();
  it('keeps devices inside the room and the holo-table clear of the station arc', () => {
    for (const d of [r.tv, r.laptop, r.radio]) {
      expect(d.x).toBeGreaterThanOrEqual(r.minX);
      expect(d.x).toBeLessThanOrEqual(r.maxX);
      expect(d.z).toBeGreaterThanOrEqual(r.minZ);
      expect(d.z).toBeLessThanOrEqual(r.maxZ);
    }
    // stations (except the studio, which IS the holo-table) on the hub arc, ≥ 1 m from the table edge
    for (const s of arcLayout(9, 3.2)) {
      expect(Math.hypot(s.x - r.holo.x, s.z - r.holo.z) - r.holo.radius).toBeGreaterThan(1);
      expect(s.x).toBeGreaterThan(r.minX + 0.5);
      expect(s.x).toBeLessThan(r.maxX - 0.5);
    }
    // the studio pad sits between the start position and the table
    expect(r.pad.z).toBeLessThan(0);
    expect(r.pad.z).toBeGreaterThan(r.holo.z + r.holo.radius);
  });
});
