/**
 * AI commands from VR: the same pipeline as the desktop AI bar (generateSolidWithAI →
 * src/engines/cad/ai/aiCadPipeline, connection from /ai-connect) and the same store glue
 * (applyAiFeaturePart / applyAiSceneEdit). Returns the lines to show on the VR panel: a summary,
 * then the remaining AI warnings, or the error text. Nothing is faked: when no provider is
 * connected the pipeline's own error is shown.
 */

import { useDesignStore, type DesignPart } from '@/design-studio/designStore';
import { t12, t12f } from '@/locales/t12';
import type { XrPanelLine } from './XrCanvasUi';

export interface XrAiResult {
  ok: boolean;
  lines: XrPanelLine[];
}

export async function runXrAiCommand(text: string, language: string, placeAt: { x: number; z: number } | null): Promise<XrAiResult> {
  const prompt = text.trim();
  if (!prompt) return { ok: false, lines: [] };
  // Sign-in / consent windows (Puter, OAuth) are DOM pop-ups that cannot be shown inside an immersive
  // session, so the request would wait forever. Require a ready connection made on the desktop first.
  const { getActiveConnection } = await import('@/lib/ai/aiSettingsStore');
  const conn = getActiveConnection();
  let ready = conn.ready;
  if (ready && conn.provider === 'puter') {
    const { puterIsSignedIn } = await import('@/lib/ai/providers');
    ready = await puterIsSignedIn();
  }
  if (!ready) {
    return {
      ok: false,
      lines: [
        {
          text: t12(language, 'Connect an AI provider on /ai-connect on the desktop first: sign-in windows cannot be shown inside the headset.'),
          tone: 'warn',
        },
      ],
    };
  }
  const [{ generateSolidWithAI }, ui] = await Promise.all([
    import('@/engines/cad/AegisGenerativeEngine'),
    import('@/design-studio/v2/aiCadResultUi'),
  ]);
  try {
    const generated = await generateSolidWithAI(prompt, [], undefined, undefined, { scene: ui.sceneForAi() });
    const warn = ui.aiWarningLines(generated, language).map((w) => ({ text: `• ${w}`, tone: 'warn' as const }));
    if (generated.featurePart) {
      const id = ui.applyAiFeaturePart(generated);
      if (id && placeAt) moveNewPart(id, placeAt);
      return { ok: true, lines: [{ text: t12f(language, '⚡ Synthesized 3D Solid: {name}', '⚡ 3D Katı Model Üretildi: {name}', { name: generated.name }), tone: 'ok' }, ...warn] };
    }
    if (generated.sceneEdit) {
      const r = ui.applyAiSceneEdit(generated);
      return {
        ok: true,
        lines: [
          {
            text: t12f(language, 'AI edit applied: {changed} changed, {added} added, {removed} removed', 'AI düzenlemesi uygulandı: {changed} değişti, {added} eklendi, {removed} silindi', {
              changed: r?.changed ?? 0,
              added: r?.added ?? 0,
              removed: r?.removed ?? 0,
            }),
            tone: 'ok',
          },
          ...warn,
        ],
      };
    }
    // new primitive part(s): same fields the desktop quick-AI bar writes (one undo step)
    const store = useDesignStore.getState();
    store.pushHistory();
    let firstId: string | null = null;
    if (generated.assemblyParts && generated.assemblyParts.length > 0) {
      const assemblyParts = generated.assemblyParts;
      firstId = assemblyParts[0]?.id ?? null;
      useDesignStore.setState((s) => ({ parts: [...s.parts, ...assemblyParts], selectedId: firstId }));
    } else {
      firstId = `solid-${Date.now().toString(36)}`;
      const part: DesignPart = {
        id: firstId,
        name: generated.name,
        kind: generated.kind,
        params: generated.params,
        outer: generated.outer,
        inner: generated.inner,
        solidOp: generated.solidOp,
        position: generated.groundedPosition ?? { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        color: generated.color,
        visible: true,
        locked: false,
        parentId: null,
        holes: generated.holes || [],
        cuts: generated.cuts || [],
        materialId: generated.materialId || undefined,
      };
      useDesignStore.setState((s) => ({ parts: [...s.parts, part], selectedId: part.id, holes: part.holes ?? [], cuts: part.cuts ?? [] }));
      if (placeAt) moveNewPart(part.id, placeAt);
    }
    if (generated.materialId) store.setSelectedMaterialId(generated.materialId);
    return {
      ok: true,
      lines: [{ text: t12f(language, '⚡ Synthesized 3D Solid: {name}', '⚡ 3D Katı Model Üretildi: {name}', { name: generated.name }), tone: 'ok' }, ...warn],
    };
  } catch (err) {
    const msg = ui.formatAiCadError(err, language) || t12(language, 'AI synthesis failed. Check /ai-connect settings.', 'AI çizim sentezi başarısız oldu. /ai-connect ayarlarını kontrol edin.');
    return { ok: false, lines: msg.split('\n').filter(Boolean).map((t) => ({ text: t, tone: 'bad' as const })) };
  }
}

/** Puts a part that was just added (already one undo step) at a floor spot in front of the user. */
function moveNewPart(id: string, at: { x: number; z: number }) {
  const s = useDesignStore.getState();
  const p = s.parts.find((q) => q.id === id);
  if (!p) return;
  s.updatePart(id, { position: { x: Math.round(at.x), y: p.position.y, z: Math.round(at.z) } });
}
