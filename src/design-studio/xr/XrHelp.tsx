'use client';

/**
 * Help in VR:
 * - HelpPanel (palette → Help): controller and hand-gesture reference with drawn icons, one canvas
 *   texture + a small button row.
 * - GuidedTour: six short steps with a bobbing arrow at the thing being explained (palette, floor,
 *   holo-table / part, a workstation, settings, exit). Starts once on the first VR visit
 *   (xrSettings.tourSeen) and can be restarted from the Help panel.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { t12, t12f } from '@/locales/t12';
import { useXrScene } from './xrContext';
import { useXrUiStore } from './xrUiStore';
import { useXrSettings } from './xrSettingsStore';
import { XR_UI, XrPanel, type XrPanelButton } from './XrCanvasUi';
import { drawIcon, type XrIcon } from './xrIcons';
import { XR_MIN_STROKE, drawFrame, drawHeading, drawReadout, fitText, wrapToWidth } from './xrPanelStyle';
import { roomLayout } from './xrMedia';

const noRaycast = () => null;

/** Places a panel once, in front of the head, when `open` turns true. */
function usePlacement(open: boolean, dist = 0.8, drop = 0.08) {
  const camera = useThree((s) => s.camera);
  const [place, setPlace] = useState<{ pos: THREE.Vector3; rotY: number } | null>(null);
  useEffect(() => {
    if (!open) {
      setPlace(null);
      return;
    }
    const head = new THREE.Vector3();
    const dir = new THREE.Vector3();
    camera.getWorldPosition(head);
    camera.getWorldDirection(dir);
    dir.y = 0;
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
    dir.normalize();
    setPlace({ pos: head.clone().addScaledVector(dir, dist).add(new THREE.Vector3(0, -drop, 0)), rotY: Math.atan2(-dir.x, -dir.z) });
  }, [open, camera, dist, drop]);
  return place;
}

interface HelpRow {
  icon: XrIcon;
  title: string;
  text: string;
}

function HelpSheet({ rowsLeft, rowsRight, headLeft, headRight, widthM, lang }: { rowsLeft: HelpRow[]; rowsRight: HelpRow[]; headLeft: string; headRight: string; widthM: number; lang: string }) {
  const heightM = widthM * 0.56;
  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 2048;
    c.height = Math.round(2048 * 0.56);
    return c;
  }, []);
  const texture = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [canvas]);
  const geometry = useMemo(() => new THREE.PlaneGeometry(widthM, heightM), [widthM, heightM]);
  useEffect(() => () => {
    texture.dispose();
    geometry.dispose();
  }, [texture, geometry]);
  useEffect(() => {
    const g = canvas.getContext('2d');
    if (!g) return;
    const w = canvas.width;
    const h = canvas.height;
    g.clearRect(0, 0, w, h);
    drawFrame(g, w, h, false, 0.01);
    // two columns like a printed reference card: engraved heading, then rows of
    // [legend well with the control's icon] [name / what it does], hairline between rows
    const colW = w / 2 - 90;
    const col = (x0: number, head: string, rows: HelpRow[]) => {
      drawHeading(g, head, x0, 96, colW, 40, lang);
      const top = 140;
      const rowH = (h - top - 56) / Math.max(rows.length, 1);
      const well = Math.min(96, rowH * 0.7);
      rows.forEach((r, i) => {
        const y0 = top + rowH * i;
        const cy = y0 + rowH / 2;
        drawReadout(g, { x: x0, y: cy - well / 2, w: well, h: well }, '');
        drawIcon(g, r.icon, x0 + well / 2, cy, well * 0.62, XR_UI.cyan);
        const tx = x0 + well + 28;
        const maxW = colW - well - 28;
        g.textBaseline = 'middle';
        g.fillStyle = XR_UI.ink;
        fitText(g, r.title, tx, y0 + rowH * 0.3, maxW, 40, '650', 'left');
        g.fillStyle = XR_UI.muted;
        const wrapped = wrapToWidth(g, r.text, maxW, `450 31px ${XR_UI.font}`, 2);
        wrapped.forEach((ln, k) => fitText(g, ln, tx, y0 + rowH * 0.58 + k * 36, maxW, 31, '450', 'left'));
        if (i < rows.length - 1) {
          g.fillStyle = XR_UI.lineFaint;
          g.fillRect(tx, Math.round(y0 + rowH) - 1, maxW, XR_MIN_STROKE);
        }
      });
    };
    col(60, headLeft, rowsLeft);
    col(w / 2 + 30, headRight, rowsRight);
    // centre divider: a machined groove (dark line with a light lip)
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.fillRect(w / 2 - 2, 70, 3, h - 130);
    g.fillStyle = 'rgba(255,255,255,0.07)';
    g.fillRect(w / 2 + 1, 70, 2, h - 130);
    texture.needsUpdate = true;
  }, [canvas, texture, rowsLeft, rowsRight, headLeft, headRight, lang]);
  return (
    <mesh geometry={geometry} raycast={noRaycast} position={[0, heightM / 2 + 0.03, 0]}>
      <meshBasicMaterial map={texture} toneMapped={false} />
    </mesh>
  );
}

export function HelpPanel() {
  const lang = useXrScene().language;
  const open = useXrUiStore((s) => s.helpOpen);
  const uiScale = useXrSettings((s) => s.uiScale);
  const place = usePlacement(open, 0.8, 0.28);
  const rows = useMemo(() => {
    const L: HelpRow[] = [
      { icon: 'palette', title: t12(lang, 'Palette'), text: t12(lang, 'On your off-hand controller. Top button (Y or B) shows or hides it.') },
      { icon: 'stick', title: t12(lang, 'Off-hand stick'), text: t12(lang, 'Push forward, aim the arc at the floor, release: teleport.') },
      { icon: 'stick', title: t12(lang, 'Main-hand stick'), text: t12(lang, 'Left / right: turn. Change the style in VR settings.') },
      { icon: 'trigger', title: t12(lang, 'Trigger'), text: t12(lang, 'Point and pull: select and press buttons; hold to drag a part.') },
      { icon: 'grip', title: t12(lang, 'Grip'), text: t12(lang, 'Grab a part within reach. Grip + stick on the off hand picks palette sectors.') },
      { icon: 'button', title: t12(lang, 'Main-hand buttons'), text: t12(lang, 'Lower button (A or X): action wheel. Top button (B or Y): back to the room.') },
    ];
    const R: HelpRow[] = [
      { icon: 'palette', title: t12(lang, 'Open palm'), text: t12(lang, 'Turn a palm toward your face: that hand’s wheel appears.') },
      { icon: 'poke', title: t12(lang, 'Touch'), text: t12(lang, 'Press buttons and palette sectors with your index finger.') },
      { icon: 'pinch', title: t12(lang, 'Pinch far'), text: t12(lang, 'Pinch while pointing at something far away: select it.') },
      { icon: 'grab', title: t12(lang, 'Pinch near'), text: t12(lang, 'Pinch a part close to your hand and move it.') },
      { icon: 'scale', title: t12(lang, 'Two hands'), text: t12(lang, 'Pinch with both hands and pull apart: zoom the tabletop view.') },
      { icon: 'teleport', title: t12(lang, 'Moving around'), text: t12(lang, 'Walk, or use palette › Modules to bring a workstation to you.') },
    ];
    return { L, R };
  }, [lang]);
  if (!open || !place) return null;
  const buttons: XrPanelButton[] = [
    {
      label: t12(lang, 'Start the tour'),
      onSelect: () => {
        useXrUiStore.getState().setHelp(false);
        useXrUiStore.getState().setTourStep(0);
      },
    },
    { label: t12(lang, 'Close'), onSelect: () => useXrUiStore.getState().setHelp(false) },
  ];
  return (
    <group position={place.pos} rotation={[0, place.rotY, 0]} scale={uiScale} name="xr-help">
      <HelpSheet lang={lang} widthM={1.1} headLeft={t12(lang, 'Controllers')} headRight={t12(lang, 'Hands')} rowsLeft={rows.L} rowsRight={rows.R} />
      <XrPanel name="xr-help-buttons" widthM={0.5} rowHeightM={0.04} cols={2} buttons={buttons} position={[0, -0.03, 0]} />
    </group>
  );
}

// ─── guided tour ─────────────────────────────────────────────────────────────

type Target = 'palette' | 'floor' | 'model' | 'station' | 'settings' | 'exit';

interface TourStep {
  target: Target;
  title: string;
  text: string;
}

function findPalette(scene: THREE.Object3D): THREE.Object3D | undefined {
  return scene.getObjectByName('xr-grip-palette') ?? scene.getObjectByName('xr-palm-palette') ?? undefined;
}

function findStation(scene: THREE.Object3D): THREE.Object3D | undefined {
  let found: THREE.Object3D | undefined;
  scene.traverse((o) => {
    if (!found && o.name.startsWith('xr-station:')) found = o;
  });
  return found;
}

export function GuidedTour() {
  const lang = useXrScene().language;
  const step = useXrUiStore((s) => s.tourStep);
  const mode = useXrUiStore((s) => s.mode);
  const tourSeen = useXrSettings((s) => s.tourSeen);
  const uiScale = useXrSettings((s) => s.uiScale);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  // close enough that room furniture / the hologram never sits between you and the text
  const place = usePlacement(step !== null, 0.7, 0.06);
  const arrow = useRef<THREE.Group>(null);
  const L = useMemo(() => roomLayout(), []);

  // first VR visit: start the tour once (a moment after entering, when the palette exists)
  useEffect(() => {
    if (tourSeen) return;
    const id = setTimeout(() => {
      useXrUiStore.getState().setTourStep(0);
      useXrSettings.getState().set({ tourSeen: true });
    }, 1500);
    return () => clearTimeout(id);
  }, [tourSeen]);

  const steps: TourStep[] = useMemo(
    () => [
      { target: 'palette', title: t12(lang, 'Your palette'), text: t12(lang, 'Everything starts here. It sits on your off hand: point at a sector and pull the trigger, or touch it with a finger.') },
      { target: 'floor', title: t12(lang, 'Moving'), text: t12(lang, 'Push the off-hand stick forward, aim the arc at the floor and let go to teleport. Turn with the other stick.') },
      {
        target: 'model',
        title: t12(lang, 'Your model'),
        text:
          mode === 'hub'
            ? t12(lang, 'The holo-table shows your 3D model. Step onto the glowing pad in front of it to work on it.')
            : t12(lang, 'Point at a part and hold the trigger to move it; the grip grabs parts within reach.'),
      },
      { target: 'station', title: t12(lang, 'Workstations'), text: t12(lang, 'Calculators and the 2D drafting table stand around the room. Palette › Modules brings one to you.') },
      { target: 'settings', title: t12(lang, 'Comfort'), text: t12(lang, 'Action wheel › VR settings: dominant hand, turning, seated mode, menu size and more.') },
      { target: 'exit', title: t12(lang, 'Help and exit'), text: t12(lang, 'Palette › Help shows the controls and this tour again. Palette › Exit VR leaves VR.') },
    ],
    [lang, mode],
  );

  const tmp = useMemo(() => ({ p: new THREE.Vector3(), d: new THREE.Vector3() }), []);
  useFrame((s) => {
    const a = arrow.current;
    if (!a || step === null) return;
    const t = steps[step]?.target;
    let ok = true;
    if (t === 'palette' || t === 'settings' || t === 'exit') {
      const p = findPalette(scene);
      if (p) p.getWorldPosition(tmp.p);
      else ok = false;
      tmp.p.y += 0.16;
    } else if (t === 'floor') {
      camera.getWorldPosition(tmp.p);
      camera.getWorldDirection(tmp.d);
      tmp.d.y = 0;
      tmp.d.normalize();
      tmp.p.addScaledVector(tmp.d, 1.6);
      tmp.p.y = 0.35;
    } else if (t === 'model') {
      if (mode === 'hub') tmp.p.set(L.pad.x, 0.45, L.pad.z);
      else {
        const sel = scene.getObjectByName('xr-scene');
        if (sel) {
          sel.getWorldPosition(tmp.p);
          tmp.p.y += 0.6;
        } else ok = false;
      }
    } else if (t === 'station') {
      const st = findStation(scene);
      if (st) {
        st.getWorldPosition(tmp.p);
        tmp.p.y = 1.9;
      } else ok = false;
    }
    a.visible = ok;
    if (!ok) return;
    a.position.copy(tmp.p);
    a.position.y += Math.sin(s.clock.elapsedTime * 3) * 0.03;
    a.rotation.y += 0.03;
  });

  if (step === null || !place) return null;
  const st = steps[step];
  const last = step === steps.length - 1;
  const buttons: XrPanelButton[] = [
    { label: t12(lang, 'Back'), disabled: step === 0, onSelect: () => useXrUiStore.getState().setTourStep(step - 1) },
    { label: last ? t12(lang, 'Done') : t12(lang, 'Next'), active: true, onSelect: () => useXrUiStore.getState().setTourStep(last ? null : step + 1) },
    { label: t12(lang, 'Skip tour'), onSelect: () => useXrUiStore.getState().setTourStep(null) },
  ];
  return (
    <>
      <group position={place.pos} rotation={[0, place.rotY, 0]} scale={uiScale} name="xr-tour">
        <XrPanel
          name="xr-tour-panel"
          widthM={0.62}
          rowHeightM={0.04}
          cols={3}
          title={`${t12f(lang, 'Step {n} of {total}', undefined, { n: step + 1, total: steps.length })} · ${st.title}`}
          lines={splitLines(st.text, 52).map((text) => ({ text }))}
          buttons={buttons}
        />
      </group>
      <group ref={arrow} name="xr-tour-arrow">
        <mesh rotation={[Math.PI, 0, 0]} raycast={noRaycast} position={[0, 0.06, 0]}>
          <coneGeometry args={[0.028, 0.08, 4]} />
          <meshBasicMaterial color={XR_UI.cyan} toneMapped={false} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast} position={[0, -0.02, 0]}>
          <ringGeometry args={[0.035, 0.045, 24]} />
          <meshBasicMaterial color={XR_UI.cyan} transparent opacity={0.6} side={THREE.DoubleSide} toneMapped={false} />
        </mesh>
      </group>
    </>
  );
}

/** Word-wraps for a fixed-width panel line (canvas text has no automatic wrapping). */
export function splitLines(text: string, maxChars: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const w of text.split(/\s+/)) {
    if (!w) continue;
    if (line && (line + ' ' + w).length > maxChars) {
      out.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(line);
  return out;
}
