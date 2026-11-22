'use client';

/**
 * VR Part Studio (palette → Tools → Part editor, with a part selected): the part's feature tree and
 * large steppers for its feature parameters (extrude depth, hole Ø, fillet r, pattern count …).
 *
 * No geometry logic lives here: every press builds a new PartDoc (xrPartEdit.applyParam), rebuilds
 * it with the Part Studio kernel (`regenerate`, src/cad/part/features.ts) and writes the bodies back
 * through the same function as the desktop "Send to assembly" (v2/partStudioApply.ts), so the model
 * on the table updates live. A failed rebuild keeps the last good model and shows the kernel error.
 */

import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { t12, t12f } from '@/locales/t12';
import { useDesignStore } from '@/design-studio/designStore';
import { regenerate, type PartDoc } from '@/cad/part/features';
import { createOrGetPartDoc, prepareStudioGeometry, resolvePartGeometry } from '@/cad/part/partDocBridge';
import { applyPartStudioBodies } from '@/design-studio/v2/partStudioApply';
import { useXrScene } from './xrContext';
import { useXrUiStore } from './xrUiStore';
import { useXrSettings } from './xrSettingsStore';
import { XrPanel, type XrPanelButton, type XrPanelLine } from './XrCanvasUi';
import { applyParam, editableParams, stepParam, type EditableParam } from './xrPartEdit';

const ROWS_PER_PAGE = 7;

export function PartEditorPanel() {
  const lang = useXrScene().language;
  const camera = useThree((s) => s.camera);
  const partId = useXrUiStore((s) => s.partStudioPartId);
  const part = useDesignStore((s) => (partId ? s.parts.find((p) => p.id === partId) ?? null : null));
  const uiScale = useXrSettings((s) => s.uiScale);
  const [place, setPlace] = useState<{ pos: THREE.Vector3; rotY: number } | null>(null);
  const [doc, setDoc] = useState<PartDoc | null>(null);
  const [past, setPast] = useState<PartDoc[]>([]);
  const [page, setPage] = useState(0);
  const [error, setError] = useState('');

  // load the part's document once per opened part (the bridge synthesises one for primitives)
  const loadedFor = part?.id ?? null;
  useEffect(() => {
    setPast([]);
    setPage(0);
    setError('');
    setDoc(loadedFor ? createOrGetPartDoc(useDesignStore.getState().parts.find((p) => p.id === loadedFor)!) : null);
  }, [loadedFor]);

  // base solid for an importedSolid feature, as the desktop Part Studio prepares it
  const base = useMemo(() => {
    if (!loadedFor) return null;
    const p = useDesignStore.getState().parts.find((x) => x.id === loadedFor);
    const g = p ? resolvePartGeometry(p) : null;
    return g && p ? prepareStudioGeometry(g, p) : null;
  }, [loadedFor]);
  useEffect(() => () => base?.dispose(), [base]);

  // place once when opened: beside the table, 0.75 m ahead and a little to the left, facing the user
  useEffect(() => {
    if (!loadedFor) {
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
    const left = new THREE.Vector3(dir.z, 0, -dir.x);
    setPlace({ pos: head.clone().addScaledVector(dir, 0.75).addScaledVector(left, 0.35).add(new THREE.Vector3(0, -0.15, 0)), rotY: Math.atan2(-dir.x, -dir.z) + 0.35 });
  }, [loadedFor, camera]);

  if (!partId || !part || !doc || !place) return null;

  const close = () => useXrUiStore.getState().setPartStudioPart(null);

  /** Rebuild with the kernel and write back; keep the old doc when the edited feature fails. */
  const commit = (next: PartDoc, changedFeatureId: string | null) => {
    if (next === doc) return;
    const r = regenerate(next, undefined, base);
    const err = (changedFeatureId && r.errors[changedFeatureId]) || '';
    if (err || !r.bodies.length) {
      setError(err || t12(lang, 'The rebuild produced no solid; the change was not applied.'));
      return;
    }
    applyPartStudioBodies(
      r.bodies.map((b) => ({ name: b.name, geometry: b.geometry })),
      part.name,
      next,
      part.id,
    );
    setError('');
    setPast((s) => [...s.slice(-29), doc]);
    setDoc(next);
  };

  const press = (p: EditableParam, dir: -1 | 1, coarse: boolean) => commit(applyParam(doc, p.featureId, p.key, stepParam(p, dir, coarse)), p.featureId);

  const undo = () => {
    const prev = past[past.length - 1];
    if (!prev) return;
    const r = regenerate(prev, undefined, base);
    if (r.bodies.length) applyPartStudioBodies(r.bodies.map((b) => ({ name: b.name, geometry: b.geometry })), part.name, prev, part.id);
    setPast((s) => s.slice(0, -1));
    setDoc(prev);
    setError('');
  };

  const params = editableParams(doc);
  const pages = Math.max(1, Math.ceil(params.length / ROWS_PER_PAGE));
  const pg = Math.min(page, pages - 1);
  const shown = params.slice(pg * ROWS_PER_PAGE, pg * ROWS_PER_PAGE + ROWS_PER_PAGE);
  const fmt = (p: EditableParam) => `${p.integer ? p.value : p.value.toFixed(p.value < 10 ? 2 : 1)}${p.unit ? ` ${p.unit}` : ''}`;

  const buttons: XrPanelButton[] = [];
  for (const p of shown) {
    buttons.push(
      { label: `${p.featureName} · ${t12(lang, p.label)}`, info: true, span: 3 },
      { label: '−−', onSelect: () => press(p, -1, true), disabled: p.value <= p.min },
      { label: '−', onSelect: () => press(p, -1, false), disabled: p.value <= p.min },
      { label: fmt(p), info: true, tone: 'cyan', span: 2 },
      { label: '+', onSelect: () => press(p, 1, false), disabled: p.value >= p.max },
      { label: '++', onSelect: () => press(p, 1, true), disabled: p.value >= p.max },
    );
  }
  if (pages > 1)
    buttons.push(
      { label: '◀', span: 3, onSelect: () => setPage((pg - 1 + pages) % pages) },
      { label: `${pg + 1} / ${pages}`, info: true, span: 3, tone: 'muted' },
      { label: '▶', span: 3, onSelect: () => setPage((pg + 1) % pages) },
    );
  buttons.push(
    { label: t12(lang, 'Undo'), span: 4, disabled: !past.length, onSelect: undo },
    { label: t12(lang, 'Close'), span: 5, onSelect: close },
  );

  // feature tree (sketches and reference geometry included, so the order reads like the desktop tree)
  const lines: XrPanelLine[] = [
    { text: t12(lang, 'Feature tree'), tone: 'muted', bold: true },
    ...doc.features.map((f, i) => ({
      text: `${i + 1}. ${f.name}${(f as { suppressed?: boolean }).suppressed ? ` (${t12(lang, 'suppressed')})` : ''}`,
      tone: ((f as { suppressed?: boolean }).suppressed ? 'muted' : 'ink') as XrPanelLine['tone'],
    })),
  ];
  if (!params.length)
    lines.push({
      text: t12(lang, 'This part has no editable feature parameters (for example an imported mesh). Open it in Part Modeler on the desktop to add features.'),
      tone: 'warn',
    });
  if (error) lines.push({ text: t12f(lang, 'Not applied: {msg}', undefined, { msg: error }), tone: 'bad' });

  return (
    <group position={place.pos} rotation={[0, place.rotY, 0]} scale={uiScale}>
      <XrPanel
        name="xr-part-editor"
        widthM={0.72}
        rowHeightM={0.04}
        cols={9}
        title={`${t12(lang, 'Part editor')}: ${part.name}`}
        lines={lines}
        buttons={buttons}
      />
    </group>
  );
}
