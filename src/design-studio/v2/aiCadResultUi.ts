/**
 * Shared glue between the 3D AI generator and the studio entry points
 * ("Metinden CAD" / "Görsel/PDF" modal, the quick "AI Çiz" bar, the AeGiS command bar):
 * applies a FORMAT C scene edit to the store and turns AI errors / warnings into
 * user-facing text (headers via t12; per-field details stay technical English).
 */

import type { GeneratedCadSolid, FeatureRebuild } from '@/engines/cad/AegisGenerativeEngine';
import { AiCadGenerationError } from '@/engines/cad/ai/aiCadPipeline';
import { AiCadUnsupportedInputError } from '@/engines/cad/ai/aiCadVision';
import { formatIssue, type AiCadIssue } from '@/engines/cad/ai/aiCadSchema';
import { useDesignStore, customCADGeometries, type DesignPart } from '@/design-studio/designStore';
import { saveCADGeometry } from '@/design-studio/cadGeometryStorage';
import { t12, t12f } from '@/locales/t12';

type FeatureData = NonNullable<GeneratedCadSolid['featurePart']>;

/** Part fields written for an AI feature part (new or rebuilt): feature tree, source, record, notes. */
function featurePartFields(fp: FeatureData, info: { params: Record<string, number>; materialId?: string; materialName?: string; standards?: string[] }) {
  const rec = fp.record;
  return {
    partDoc: fp.partDoc,
    materialId: info.materialId || undefined,
    params: { ...info.params, aiGeneration: rec, aiFeatureSource: fp.source },
    designStandard: info.standards?.join(' / '),
    manufacturingNotes: [
      `AI feature part · ${rec.provider} · ${rec.createdAt}`,
      `Material: ${info.materialName ?? 'not assigned'}${rec.massKg !== undefined ? ` · mass ${rec.massKg} kg (kernel volume ${rec.volumeMm3} mm³)` : ''}`,
      ...rec.standards.map((s) => `${s.quantity}: ${s.value} mm — ${s.source} [${s.tier}]`),
      ...rec.warnings.map((w) => `Warning: ${w}`),
      'Heuristic Tier: verify before production.',
    ],
  };
}

/** Number of holes described by a FORMAT D source (bolt circles count every hole). */
export function featureHoleCount(source: Record<string, unknown>): number {
  const feats = Array.isArray(source.features) ? (source.features as Record<string, any>[]) : [];
  return feats.reduce((n, f) => (f.type !== 'holes' ? n : n + (f.pcd?.count ?? (Array.isArray(f.positions) ? f.positions.length : 0))), 0);
}

/** Kernel solid in scene units (mm → mm/10, as PartStudioHost does). */
function sceneGeometry(fp: FeatureData) {
  // uniform scale keeps the kernel's crease-angle normals valid; recomputing would facet them
  const g = fp.geometryMm.clone().scale(0.1, 0.1, 0.1);
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/**
 * Adds a FORMAT D feature part: the kernel solid, its editable Part Studio feature tree, its
 * FORMAT D source (for follow-up edits), material and the generation record. One undo step.
 * Returns the new part id, or null when the solid has no feature build.
 */
export function applyAiFeaturePart(solid: GeneratedCadSolid): string | null {
  const fp = solid.featurePart;
  if (!fp) return null;
  const ds = useDesignStore.getState();
  const id = ds.importCADModel(solid.name, sceneGeometry(fp), { x: 0, y: 0, z: 0 }, solid.color, solid.params as Record<string, number>, { grounded: true });
  ds.updatePart(id, featurePartFields(fp, { params: solid.params, materialId: solid.materialId, materialName: solid.materialName, standards: solid.standards }) as never);
  if (solid.materialId) ds.setSelectedMaterialId(solid.materialId);
  useDesignStore.setState({ selectedId: id });
  return id;
}

/** Replaces the solid and feature tree of an existing AI feature part after an AI edit (position kept). */
function applyFeatureRebuild(id: string, fr: FeatureRebuild) {
  const geom = sceneGeometry(fr);
  customCADGeometries.set(id, geom);
  saveCADGeometry(id, geom).catch(() => {});
  useDesignStore.setState((s) => ({
    customGeometries: { ...s.customGeometries, [id]: geom },
    parts: s.parts.map((p) =>
      p.id === id ? ({ ...p, name: fr.name, color: fr.color, customGeometry: geom, ...featurePartFields(fr, fr) } as DesignPart) : p,
    ),
  }) as never);
}

/** Parts sent to the model as scene context: visible primitives plus AI feature parts (imported meshes are left out). */
export function sceneForAi(): DesignPart[] {
  return useDesignStore.getState().parts.filter((p) => p.visible !== false && (p.kind !== 'imported-model' || !!p.params?.aiFeatureSource));
}

/**
 * Applies a FORMAT C answer to the live store (one undo step). Parts that were not sent to
 * the model (hidden, imported) are kept untouched; edited feature parts are rebuilt.
 */
export function applyAiSceneEdit(solid: GeneratedCadSolid): { changed: number; added: number; removed: number } | null {
  const edit = solid.sceneEdit;
  if (!edit) return null;
  const store = useDesignStore.getState();
  store.pushHistory();
  const byId = new Map(edit.parts.map((p) => [p.id, p]));
  const removed = new Set(edit.removedIds);
  const next = store.parts
    .filter((p) => !removed.has(p.id))
    .map((p) => (edit.changedIds.includes(p.id) ? byId.get(p.id) ?? p : p));
  const added = edit.parts.filter((p) => edit.addedIds.includes(p.id));
  const selectedId = edit.changedIds[0] ?? edit.addedIds[0] ?? null;
  const selected = [...next, ...added].find((p) => p.id === selectedId);
  useDesignStore.setState({
    parts: [...next, ...added],
    selectedId,
    ...(selected ? { holes: selected.holes ?? [], cuts: selected.cuts ?? [] } : {}),
  });
  for (const [id, fr] of Object.entries(edit.featureRebuilds ?? {})) applyFeatureRebuild(id, fr);
  return { changed: edit.changedIds.length, added: added.length, removed: removed.size };
}

const NOTICE_TEXT: Record<string, [string, string]> = {
  'vision-unknown': [
    'Image support depends on the model the provider picks. If the result ignores the picture, choose a vision model on /ai-connect.',
    'Görsel desteği sağlayıcının seçtiği modele bağlı. Sonuç resmi yok sayıyorsa /ai-connect üzerinden görsel okuyabilen bir model seçin.',
  ],
  'pdf-text-only': [
    'This provider receives the PDF only as extracted text; the model does not see the drawing itself. Upload a PNG/JPG or use Gemini or Claude for drawings.',
    'Bu sağlayıcı PDF\'i yalnızca çıkarılmış metin olarak alır; model çizimin kendisini görmez. Teknik resim için PNG/JPG yükleyin veya Gemini ya da Claude kullanın.',
  ],
  'pdf-no-text': [
    'No text could be extracted from the PDF; the model only received the file name.',
    'PDF\'ten metin çıkarılamadı; model yalnızca dosya adını aldı.',
  ],
};

/** User-facing message for any error thrown by generateSolidWithAI(). */
export function formatAiCadError(err: unknown, language: string): string {
  if (err instanceof AiCadUnsupportedInputError) {
    if (err.code === 'vision-unsupported') {
      return t12(
        language,
        'The connected AI model cannot read images, so the picture would be ignored. Choose a vision-capable model on /ai-connect (for example Gemini, Claude or GPT-4o) or describe the part in text.',
        'Bağlı AI modeli görsel okuyamıyor; resim yok sayılırdı. /ai-connect üzerinden görsel okuyabilen bir model seçin (örneğin Gemini, Claude veya GPT-4o) ya da parçayı yazıyla tarif edin.'
      ) + `\n(${err.message})`;
    }
    if (err.code === 'pdf-unreadable') {
      return t12(
        language,
        'No text could be extracted from the PDF and this provider cannot read PDF drawings directly. Export the drawing as PNG/JPG, use Gemini or Claude, or type the dimensions.',
        'PDF\'ten metin çıkarılamadı ve bu sağlayıcı PDF çizimini doğrudan okuyamıyor. Çizimi PNG/JPG olarak dışa aktarın, Gemini veya Claude kullanın ya da ölçüleri yazın.'
      );
    }
    return err.message;
  }
  if (err instanceof AiCadGenerationError) {
    const head =
      err.code === 'truncated'
        ? t12(
            language,
            'The AI answer was cut off at the output limit, even after one automatic retry. Ask for fewer parts or use a model with a larger output limit. Nothing was added to the scene.',
            'AI cevabı, bir otomatik yeniden denemeden sonra da çıktı sınırında kesildi. Daha az parça isteyin veya çıktı sınırı daha büyük bir model kullanın. Sahneye hiçbir şey eklenmedi.'
          )
        : t12(
            language,
            'The AI answer could not be used, even after one automatic repair round. Nothing was added to the scene. Problems:',
            'AI cevabı, bir otomatik düzeltme turundan sonra da kullanılamadı. Sahneye hiçbir şey eklenmedi. Sorunlar:'
          );
    const details = err.issues.filter((i) => i.severity === 'error').slice(0, 8).map((i) => `• ${formatIssue(i)}`);
    return [head, ...(err.code === 'truncated' ? [] : details)].join('\n');
  }
  return (err as Error)?.message || String(err);
}

/** Lines to show under a generated result; empty when there is nothing to report. */
export function aiWarningLines(solid: GeneratedCadSolid | null, language: string): string[] {
  if (!solid?.aiWarnings || solid.aiWarnings.length === 0) return [];
  return solid.aiWarnings.map((w: AiCadIssue) => {
    const known = NOTICE_TEXT[w.code];
    return known ? t12(language, known[0], known[1]) : formatIssue(w);
  });
}

/** Short one-line suffix for toast notifications, e.g. " · 2 warnings". */
export function aiWarningSuffix(solid: GeneratedCadSolid, language: string): string {
  const n = solid.aiWarnings?.length ?? 0;
  return n > 0 ? ` · ${t12f(language, '{n} AI geometry warning(s), check the result', '{n} AI geometri uyarısı, sonucu kontrol edin', { n })}` : '';
}
