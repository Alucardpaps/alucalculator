'use client';

/**
 * Room devices.
 *  - TV and laptop: independent media screens. A video plays as a texture when it is the user's own
 *    file or a direct https video link served with CORS; anything else is reported on the screen
 *    (web pages such as YouTube cannot be shown in WebXR). Play / pause / ±10 s / seek bar / volume.
 *    The laptop can also show a live data sheet of the selected part (canvas texture).
 *  - Radio: internet radio from the public Radio Browser directory (genre / country presets,
 *    favourites), played through an <audio> element and placed in space with a PannerNode.
 * Everything here is lazy (part of the XR bundle) and draws one texture per screen.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useDesignStore } from '@/design-studio/designStore';
import { getPartBoundingMetrics } from '@/design-studio/geometryFactory';
import { resolvePartMaterial } from '@/design-studio/partMaterial';
import { t12, t12f } from '@/locales/t12';
import { useXrScene } from './xrContext';
import { useDevicesStore, type ScreenId } from './xrDevicesStore';
import { XR_UI, XrPanel, type XrPanelButton, type XrPanelLine } from './XrCanvasUi';
import { pressFeedback } from './xrFeedback';
import { XrSign } from './XrSigns';
import { LaptopBrowser } from './XrLaptop';
import { audioContext, routePositional, setListener, type PositionalSource } from './xrAudio';
import { KNOWN_GOOD_STATIONS, startRadio } from './xrRadioPlay';
import {
  RADIO_COUNTRIES,
  RADIO_GENRES,
  RADIO_MIRRORS,
  buildRadioSearchUrl,
  clampTime,
  formatTime,
  parseRadioStations,
  roomLayout,
  stepVolume,
  type RadioQuery,
  type RadioStation,
} from './xrMedia';

const noRaycast = () => null;

/** Keeps the Web Audio listener on the head (positional device audio). */
export function AudioListenerSync() {
  const camera = useThree((s) => s.camera);
  const tmp = useMemo(() => ({ p: new THREE.Vector3(), f: new THREE.Vector3(), u: new THREE.Vector3(), q: new THREE.Quaternion() }), []);
  useFrame(() => {
    camera.getWorldPosition(tmp.p);
    camera.getWorldQuaternion(tmp.q);
    tmp.f.set(0, 0, -1).applyQuaternion(tmp.q);
    tmp.u.set(0, 1, 0).applyQuaternion(tmp.q);
    setListener(tmp.p.x, tmp.p.y, tmp.p.z, tmp.f.x, tmp.f.y, tmp.f.z, tmp.u.x, tmp.u.y, tmp.u.z);
  });
  return null;
}

/** Hidden file picker; works on the desktop, and in the headset where the browser allows it. */
function pickFile(onFile: (f: File) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'video/*';
  input.onchange = () => {
    const f = input.files?.[0];
    if (f) onFile(f);
  };
  input.click();
}

function drawMessage(c: HTMLCanvasElement, title: string, lines: string[]) {
  const g = c.getContext('2d')!;
  g.fillStyle = '#05080c';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = XR_UI.cyan;
  g.font = `700 ${Math.round(c.height * 0.07)}px ${XR_UI.font}`;
  g.fillText(title, c.width * 0.05, c.height * 0.16);
  g.fillStyle = XR_UI.ink;
  g.font = `500 ${Math.round(c.height * 0.045)}px ${XR_UI.font}`;
  let y = c.height * 0.3;
  for (const ln of lines) {
    // simple word wrap
    const words = ln.split(' ');
    let row = '';
    for (const w of words) {
      const t = row ? `${row} ${w}` : w;
      if (g.measureText(t).width > c.width * 0.9) {
        g.fillText(row, c.width * 0.05, y);
        y += c.height * 0.065;
        row = w;
      } else row = t;
    }
    if (row) g.fillText(row, c.width * 0.05, y);
    y += c.height * 0.085;
  }
}

/** Live data sheet of the selected part (laptop). */
function usePartSheet(canvas: HTMLCanvasElement, enabled: boolean, lang: string): number {
  const sel = useDesignStore((s) => (s.selectedId ? s.parts.find((p) => p.id === s.selectedId) ?? null : null));
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    if (!sel) {
      drawMessage(canvas, t12(lang, 'Part data sheet'), [t12(lang, 'Select a part in the 3D studio to see its data here.')]);
    } else {
      const spec = resolvePartMaterial(sel);
      let size = '—';
      try {
        const s = getPartBoundingMetrics(sel).size;
        size = `${(s.x * 10 * sel.scale.x).toFixed(1)} × ${(s.y * 10 * sel.scale.y).toFixed(1)} × ${(s.z * 10 * sel.scale.z).toFixed(1)} mm`;
      } catch {
        /* keep — */
      }
      drawMessage(canvas, sel.name, [
        `${t12(lang, 'Material')}: ${spec.source === 'default' ? t12(lang, 'not assigned') : `${spec.designation} · ${spec.density} g/cm³`}`,
        `${t12(lang, 'Overall size')}: ${size}`,
        `${t12(lang, 'Position')}: ${sel.position.x.toFixed(1)}, ${sel.position.y.toFixed(1)}, ${sel.position.z.toFixed(1)} mm`,
        `${t12(lang, 'Rotation')}: ${sel.rotation.x.toFixed(0)}°, ${sel.rotation.y.toFixed(0)}°, ${sel.rotation.z.toFixed(0)}°`,
        `${t12(lang, 'Holes')}: ${sel.holes?.length ?? 0}${sel.designStandard ? ` · ${sel.designStandard}` : ''}`,
      ]);
    }
    setVersion((v) => v + 1);
  }, [canvas, enabled, sel, lang]);
  return version;
}

interface MediaScreenProps {
  id: ScreenId;
  title: string;
  width: number;
  position: [number, number, number];
  rotation: [number, number, number];
  /** Laptop: draws a base and offers the part sheet. */
  laptop?: boolean;
}

function MediaScreen({ id, title, width, position, rotation, laptop }: MediaScreenProps) {
  const lang = useXrScene().language;
  const screen = useDevicesStore((s) => s.screens[id]);
  const st = useDevicesStore.getState;
  const height = width * (9 / 16);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(0.8);
  const [, setTick] = useState(0);
  const holder = useRef<THREE.Group>(null);
  const audio = useRef<PositionalSource | null>(null);

  const video = useMemo(() => {
    const v = document.createElement('video');
    v.playsInline = true;
    v.crossOrigin = 'anonymous';
    v.preload = 'metadata';
    return v;
  }, []);
  const videoTex = useMemo(() => {
    const t = new THREE.VideoTexture(video);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [video]);
  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 576;
    return c;
  }, []);
  const canvasTex = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [canvas]);
  useEffect(
    () => () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
      videoTex.dispose();
      canvasTex.dispose();
    },
    [video, videoTex, canvasTex],
  );

  // source changes
  useEffect(() => {
    setPlaying(false);
    video.pause();
    if ((screen.kind === 'file' || screen.kind === 'url') && screen.src) {
      video.src = screen.src;
      video.load();
    } else {
      video.removeAttribute('src');
      video.load();
    }
  }, [screen.kind, screen.src, video]);

  useEffect(() => {
    const onErr = () => {
      setPlaying(false);
      st().setScreenMessage(id, 'This video cannot be shown here: the link has no CORS permission, or the format is not supported.');
    };
    const onEnd = () => setPlaying(false);
    video.addEventListener('error', onErr);
    video.addEventListener('ended', onEnd);
    return () => {
      video.removeEventListener('error', onErr);
      video.removeEventListener('ended', onEnd);
    };
  }, [video, id, st]);

  // time readout: refresh the control panel once a second while playing
  useEffect(() => {
    if (!playing) return;
    const h = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(h);
  }, [playing]);

  const sheetVersion = usePartSheet(canvas, screen.kind === 'sheet', lang);
  const showVideo = (screen.kind === 'file' || screen.kind === 'url') && !screen.message;
  useEffect(() => {
    if (screen.kind === 'sheet') return;
    if (showVideo) return;
    drawMessage(
      canvas,
      title,
      screen.message
        ? [t12(lang, screen.message)]
        : [t12(lang, 'Choose a video file, or enter a direct video link on the desktop before entering VR.'), t12(lang, 'Web pages such as YouTube cannot be shown in VR.')],
    );
    canvasTex.needsUpdate = true;
  }, [canvas, canvasTex, screen.kind, screen.message, showVideo, title, lang]);
  useEffect(() => {
    canvasTex.needsUpdate = true;
  }, [sheetVersion, canvasTex]);

  // positional audio: routed on the first play (needs a user gesture); follows the screen
  const tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    if (audio.current && holder.current) {
      holder.current.getWorldPosition(tmp);
      audio.current.setPosition(tmp.x, tmp.y, tmp.z);
    }
  });

  const play = async () => {
    if (!showVideo) return;
    if (!audio.current) {
      audio.current = routePositional(video);
      audio.current?.setVolume(volume);
    }
    try {
      await video.play();
      setPlaying(true);
    } catch {
      st().setScreenMessage(id, 'This video cannot be shown here: the link has no CORS permission, or the format is not supported.');
    }
  };
  const seek = (t: number) => {
    video.currentTime = clampTime(t, video.duration);
    setTick((x) => x + 1);
  };
  const vol = (d: number) => {
    const v = stepVolume(volume, d);
    setVolume(v);
    if (audio.current) audio.current.setVolume(v);
    else video.volume = v;
  };

  const lines: XrPanelLine[] = [
    {
      text: `${title}${screen.label ? ` · ${screen.label.split('/').pop()?.slice(0, 40)}` : ''}`,
      bold: true,
      tone: 'cyan',
    },
    ...(showVideo ? [{ text: `${formatTime(video.currentTime)} / ${formatTime(video.duration)} · ${t12(lang, 'Volume')} ${Math.round(volume * 100)}%`, tone: 'muted' as const }] : []),
  ];
  const buttons: XrPanelButton[] = [
    { label: '⏪ 10', disabled: !showVideo, onSelect: () => seek(video.currentTime - 10) },
    { label: playing ? '⏸' : '▶', disabled: !showVideo, active: playing, onSelect: () => (playing ? (video.pause(), setPlaying(false)) : void play()) },
    { label: '10 ⏩', disabled: !showVideo, onSelect: () => seek(video.currentTime + 10) },
    { label: `${t12(lang, 'Volume')} −`, onSelect: () => vol(-0.1) },
    { label: `${t12(lang, 'Volume')} +`, onSelect: () => vol(0.1) },
    { label: t12(lang, 'File…'), onSelect: () => pickFile((f) => st().setScreenFile(id, f)) },
    ...(laptop
      ? [{ label: t12(lang, 'Part data sheet'), active: screen.kind === 'sheet', onSelect: () => (screen.kind === 'sheet' ? st().clearScreen(id) : st().setScreenSheet(id)) }]
      : [{ label: t12(lang, 'Clear'), disabled: screen.kind === 'none', onSelect: () => st().clearScreen(id) }]),
  ];

  const tex = showVideo ? videoTex : canvasTex;
  return (
    <group position={position} rotation={rotation} name={`xr-device:${id}`}>
      <group ref={holder} />
      {laptop && (
        <>
          <mesh position={[0, -height / 2 - 0.01, height * 0.42]} raycast={noRaycast}>
            <boxGeometry args={[width * 1.04, 0.018, height * 0.9]} />
            <meshStandardMaterial color="#2a313b" roughness={0.5} metalness={0.6} />
          </mesh>
        </>
      )}
      {/* bezel sits fully BEHIND the screen plane (its front face must not cover the picture) */}
      <mesh position={[0, 0, -(laptop ? 0.012 : 0.05) / 2 - 0.002]} raycast={noRaycast}>
        <boxGeometry args={[width + 0.04, height + 0.04, laptop ? 0.012 : 0.05]} />
        <meshStandardMaterial color="#0b0e12" roughness={0.4} metalness={0.5} />
      </mesh>
      <mesh name={`xr-screen:${id}`} raycast={noRaycast}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial map={tex} toneMapped={false} />
      </mesh>
      {/* seek bar: point / poke anywhere along it */}
      {showVideo && (
        <mesh
          name={`xr-seek:${id}`}
          position={[0, -height / 2 - 0.025, 0.002]}
          pointerEventsType={{ deny: 'grab' }}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => {
            e.stopPropagation();
            if (e.uv && Number.isFinite(video.duration)) {
              pressFeedback();
              seek(e.uv.x * video.duration);
            }
          }}
        >
          <planeGeometry args={[width, 0.03]} />
          <meshBasicMaterial color={XR_UI.bg3} toneMapped={false} />
        </mesh>
      )}
      <XrPanel
        name={`xr-controls:${id}`}
        widthM={Math.min(0.9, width)}
        rowHeightM={laptop ? 0.03 : 0.04}
        cols={7}
        lines={lines}
        buttons={buttons}
        position={[0, -height / 2 - (laptop ? 0.14 : 0.2), laptop ? 0.12 : 0.02]}
        rotation={laptop ? [-0.6, 0, 0] : [0, 0, 0]}
      />
    </group>
  );
}

async function searchRadio(q: RadioQuery): Promise<RadioStation[]> {
  let lastErr: unknown = null;
  for (const base of RADIO_MIRRORS) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 7000);
    try {
      // only the search terms are sent; no cookies, no referrer
      const res = await fetch(buildRadioSearchUrl(base, q), { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new Error(String(res.status));
      return parseRadioStations(await res.json());
    } catch (e) {
      lastErr = e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr ?? new Error('radio');
}

const PER_PAGE = 6;

/** Internet radio with positional sound. */
function Radio({ position, rotation }: { position: [number, number, number]; rotation: [number, number, number] }) {
  const lang = useXrScene().language;
  const radio = useDevicesStore((s) => s.radio);
  const set = useDevicesStore.getState().setRadio;
  const [page, setPage] = useState(0);
  const [preset, setPreset] = useState<string>('');
  const holder = useRef<THREE.Group>(null);
  const routedSrc = useRef<PositionalSource | null>(null);
  // two players: routed (CORS, positional) and plain (streams without CORS: still audible, not positional)
  const players = useMemo(() => {
    const routed = new Audio();
    routed.crossOrigin = 'anonymous';
    routed.preload = 'none';
    const plain = new Audio();
    plain.preload = 'none';
    return { routed, plain };
  }, []);
  useEffect(
    () => () => {
      for (const a of [players.routed, players.plain]) {
        a.pause();
        a.removeAttribute('src');
        a.load();
      }
    },
    [players],
  );
  const tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    if (routedSrc.current && holder.current) {
      holder.current.getWorldPosition(tmp);
      routedSrc.current.setPosition(tmp.x, tmp.y, tmp.z);
    }
  });

  const stop = () => {
    players.routed.pause();
    players.plain.pause();
    set({ playing: false });
  };
  // called directly from the press handler: startRadio() calls play() synchronously (xrRadioPlay)
  const play = (s: RadioStation) => {
    set({ station: s, status: 'Connecting…', playing: false });
    routedSrc.current ??= routePositional(players.routed);
    routedSrc.current?.setVolume(radio.volume);
    const ac = audioContext();
    void startRadio(s.url, {
      routed: players.routed,
      plain: players.plain,
      positionalReady: () => !!routedSrc.current && ac?.state === 'running',
      volume: radio.volume,
    }).then((r) => {
      if (useDevicesStore.getState().radio.station?.id !== s.id) return; // another station was picked meanwhile
      if (r.mode === 'positional') set({ playing: true, status: '', positional: true });
      else if (r.mode === 'plain') set({ playing: true, status: 'Playing without positional sound (the stream does not allow it).', positional: false });
      else set({ playing: false, status: r.reason === 'insecure' ? 'This station only streams over http, which an https page cannot play.' : 'This station could not be played.' });
    });
  };
  useEffect(() => {
    const onErr = () => useDevicesStore.getState().radio.playing && set({ playing: false, status: 'The stream stopped.' });
    // buffering state while the stream stalls; cleared when audio flows again
    const onWait = () => useDevicesStore.getState().radio.playing && set({ status: 'Buffering…' });
    const onPlaying = () => {
      const st = useDevicesStore.getState().radio.status;
      if (st === 'Buffering…' || st === 'Connecting…') set({ status: '' });
    };
    for (const a of [players.routed, players.plain]) {
      a.addEventListener('error', onErr);
      a.addEventListener('waiting', onWait);
      a.addEventListener('playing', onPlaying);
    }
    return () => {
      for (const a of [players.routed, players.plain]) {
        a.removeEventListener('error', onErr);
        a.removeEventListener('waiting', onWait);
        a.removeEventListener('playing', onPlaying);
      }
    };
  }, [players, set]);

  const search = async (q: RadioQuery, key: string) => {
    setPreset(key);
    setPage(0);
    set({ loading: true, view: 'results', status: '' });
    try {
      const results = await searchRadio(q);
      set({ results, loading: false, status: results.length ? '' : 'No playable stations found.' });
    } catch {
      set({ loading: false, results: [], status: 'The radio directory could not be reached.' });
    }
  };
  const vol = (d: number) => {
    const v = stepVolume(radio.volume, d);
    set({ volume: v });
    routedSrc.current?.setVolume(v);
    players.plain.volume = v;
  };

  const list = radio.view === 'favourites' ? radio.favourites : radio.results;
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  const pg = Math.min(page, pages - 1);
  const isFav = !!radio.station && radio.favourites.some((f) => f.id === radio.station!.id);
  const lines: XrPanelLine[] = [
    { text: radio.station ? `📻 ${radio.station.name}` : t12(lang, 'Internet radio'), bold: true, tone: 'cyan' },
    {
      text: radio.loading
        ? t12(lang, 'Searching…')
        : radio.status
          ? t12(lang, radio.status)
          : radio.station
            ? `${radio.station.country} · ${radio.station.tags} · ${radio.station.codec} ${radio.station.bitrate || ''} kbps`
            : t12(lang, 'Pick a genre or a country, then a station.'),
      tone: radio.status && radio.status !== 'Connecting…' ? 'warn' : 'muted',
    },
    { text: `${t12(lang, 'Volume')} ${Math.round(radio.volume * 100)}% · ${t12(lang, 'Source: radio-browser.info')}`, tone: 'muted' },
  ];
  const buttons: XrPanelButton[] = [
    // tested stations first: one press plays
    ...KNOWN_GOOD_STATIONS.map((k) => ({
      label: `${radio.station?.id === k.id && radio.playing ? '▶ ' : ''}${k.name}`,
      span: 4,
      active: radio.station?.id === k.id,
      onSelect: () => play({ ...k }),
    })),
    ...RADIO_GENRES.map((g) => ({ label: g, active: preset === `g:${g}`, onSelect: () => void search({ tag: g }, `g:${g}`) })),
    ...RADIO_COUNTRIES.map((c) => ({ label: c, active: preset === `c:${c}`, onSelect: () => void search({ countrycode: c }, `c:${c}`) })),
    ...list.slice(pg * PER_PAGE, pg * PER_PAGE + PER_PAGE).map((s) => ({
      label: `${radio.station?.id === s.id && radio.playing ? '▶ ' : ''}${s.name}`,
      span: 4,
      active: radio.station?.id === s.id,
      onSelect: () => play(s),
    })),
    { label: '◀', disabled: pg === 0, span: 2, onSelect: () => setPage(pg - 1) },
    { label: `${pg + 1}/${pages}`, info: true, span: 2, tone: 'muted' },
    { label: '▶', disabled: pg >= pages - 1, span: 2, onSelect: () => setPage(pg + 1) },
    { label: radio.playing ? t12(lang, 'Stop') : t12(lang, 'Play'), active: radio.playing, span: 2, disabled: !radio.station, onSelect: () => (radio.playing ? stop() : radio.station && play(radio.station)) },
    { label: `${t12(lang, 'Volume')} −`, span: 2, onSelect: () => vol(-0.1) },
    { label: `${t12(lang, 'Volume')} +`, span: 2, onSelect: () => vol(0.1) },
    { label: isFav ? '★' : '☆', span: 1, disabled: !radio.station, onSelect: () => radio.station && useDevicesStore.getState().toggleFavourite(radio.station) },
    {
      label: radio.view === 'favourites' ? t12(lang, 'Results') : t12f(lang, 'Favourites ({n})', undefined, { n: radio.favourites.length }),
      span: 1,
      onSelect: () => {
        setPage(0);
        set({ view: radio.view === 'favourites' ? 'results' : 'favourites' });
      },
    },
  ];
  return (
    <group position={position} rotation={rotation} name="xr-device:radio">
      <group ref={holder} position={[0, 0.12, 0]} />
      {/* radio body: cabinet, speaker grille, tuning glow */}
      <mesh position={[0, 0.12, 0]} raycast={noRaycast}>
        <boxGeometry args={[0.42, 0.22, 0.16]} />
        <meshStandardMaterial color="#2a313b" roughness={0.55} metalness={0.5} />
      </mesh>
      <mesh position={[-0.09, 0.12, 0.081]} rotation={[Math.PI / 2, 0, 0]} raycast={noRaycast}>
        <cylinderGeometry args={[0.07, 0.07, 0.004, 32]} />
        <meshStandardMaterial color="#11151a" roughness={0.9} />
      </mesh>
      <mesh position={[0.1, 0.15, 0.082]} raycast={noRaycast}>
        <planeGeometry args={[0.16, 0.05]} />
        <meshBasicMaterial color={radio.playing ? '#38bdf8' : '#16384a'} toneMapped={false} />
      </mesh>
      <XrPanel name="xr-radio-panel" widthM={0.7} rowHeightM={0.03} cols={8} lines={lines} buttons={buttons} position={[0, 0.62, -0.05]} rotation={[-0.25, 0, 0]} />
    </group>
  );
}

/** TV on the wall, laptop and radio on the side workbenches. */
export function RoomDevices() {
  const L = useMemo(() => roomLayout(), []);
  const lang = useXrScene().language;
  // the TV hangs on its wall: screen and sign sit a few cm in front of it, along its facing direction
  const fx = Math.sin(L.tv.rotY);
  const fz = Math.cos(L.tv.rotY);
  return (
    <group name="xr-devices">
      <AudioListenerSync />
      <MediaScreen id="tv" title={t12(lang, 'TV')} width={L.tv.width} position={[L.tv.x + fx * 0.06, L.tv.y, L.tv.z + fz * 0.06]} rotation={[0, L.tv.rotY, 0]} />
      {/* laptop = browser handoff device (video stays on the TV) */}
      <LaptopBrowser position={[L.laptop.x, L.laptop.y, L.laptop.z]} rotY={L.laptop.rotY} tilt={L.laptop.tilt} />
      <Radio position={[L.radio.x, L.radio.y, L.radio.z]} rotation={[0, L.radio.rotY, 0]} />
      <XrSign
        name="xr-sign:tv"
        icon="vr"
        title={t12(lang, 'TV')}
        desc={t12(lang, 'Plays your own video file or a direct video link')}
        position={[L.tv.x + fx * 0.08, L.tv.y + (L.tv.width * 9) / 32 + 0.2, L.tv.z + fz * 0.08]}
        rotation={[0, L.tv.rotY, 0]}
        widthM={0.9}
      />
      <XrSign
        name="xr-sign:laptop"
        icon="studio"
        title={t12(lang, 'Laptop')}
        desc={t12(lang, 'Opens web pages in Quest Browser; your VR work is kept')}
        position={[L.laptop.x, L.laptop.y + 0.75, L.laptop.z]}
        rotation={[0, L.laptop.rotY, 0]}
      />
      <XrSign
        name="xr-sign:radio"
        icon="button"
        title={t12(lang, 'Radio')}
        desc={t12(lang, 'Internet radio: pick a genre or a country')}
        position={[L.radio.x, L.radio.y + 1.0, L.radio.z]}
        rotation={[0, L.radio.rotY, 0]}
      />
    </group>
  );
}
