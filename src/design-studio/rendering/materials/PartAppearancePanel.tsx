'use client';
/**
 * Appearance (render material) editor for the selected assembly part.
 * Appearance only: mass properties keep following the engineering material (see appearancePatch).
 */
import { useEffect, useState } from 'react';
import { Paintbrush, X } from 'lucide-react';
import { useDesignStore, type DesignPart } from '@/design-studio/designStore';
import { useI18nStore } from '@/store/i18nStore';
import { t12, t12f } from '@/locales/t12';
import {
  RENDER_MATERIALS,
  RENDER_MATERIAL_GROUPS,
  getRenderMaterial,
  resolvePartAppearance,
  appearancePatch,
  clearFaceAppearancePatch,
} from './renderMaterialLibrary';
import { useRealism } from '../realism/realismStore';

const SELECT_CLS =
  'w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px] text-[var(--ink)] outline-none focus-visible:border-[var(--cyan)]';
const BTN_CLS =
  'inline-flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] px-1.5 py-1 text-[11px] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--cyan)]';

export function PartAppearancePanel({ part }: { part: DesignPart }) {
  const { language } = useI18nStore();
  const facePaint = useRealism((s) => s.facePaint);
  const setFacePaint = useRealism((s) => s.setFacePaint);
  const liveEnabled = useRealism((s) => s.live.enabled);
  const setLive = useRealism((s) => s.setLive);

  const { preset, tint, explicit } = resolvePartAppearance(part);
  const [faceMat, setFaceMat] = useState<string>(preset.id);
  const paintOn = facePaint !== null;

  const matName = (p: { name: string; nameTr: string }) => (language === 'tr' ? p.nameTr : t12(language, p.name));
  const groupName = (g: { name: string; nameTr: string }) => (language === 'tr' ? g.nameTr : t12(language, g.name));

  // face paint off on unmount and when the selected part changes
  useEffect(() => {
    return () => useRealism.getState().setFacePaint(null);
  }, [part.id]);

  const currentTint = tint ?? part.appearance?.tint ?? part.color;
  const apply = (id: string, newTint?: string) => {
    useDesignStore.getState().updatePart(part.id, appearancePatch(part, id, newTint) as never);
  };

  const hintPatch = explicit ? appearancePatch(part, preset.id, currentTint) : null;
  const engChange = hintPatch?.materialId && hintPatch.materialId !== part.materialId ? hintPatch.materialId : null;

  const faces = part.appearance?.faces ?? [];
  const faceTint = getRenderMaterial(faceMat)?.tintable ? currentTint : undefined;

  const options = (
    <>
      {RENDER_MATERIAL_GROUPS.map((g) => (
        <optgroup key={g.id} label={groupName(g)}>
          {RENDER_MATERIALS.filter((m) => m.group === g.id).map((m) => (
            <option key={m.id} value={m.id}>{matName(m)}</option>
          ))}
        </optgroup>
      ))}
    </>
  );

  return (
    <section data-testid="appearance-panel" className="flex flex-col gap-1.5 text-[11px] text-[var(--ink)]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold uppercase tracking-wide text-[var(--muted)]">{t12(language, 'Appearance', 'Görünüm')}</span>
        <span className="flex min-w-0 items-center gap-1">
          <span
            aria-hidden
            className="inline-block h-3 w-3 shrink-0 rounded-[var(--radius-s)] border border-[var(--line)]"
            style={{ backgroundColor: preset.tintable && tint ? tint : preset.baseColor }}
          />
          <span className="truncate">{matName(preset)}</span>
          {!explicit && (
            <span
              title={t12(language, 'Look comes from the engineering material family', 'Görünüm mühendislik malzeme ailesinden gelir')}
              className="shrink-0 rounded-[var(--radius-s)] border border-[var(--line)] px-1 text-[10px] text-[var(--muted)]"
            >
              {t12(language, 'auto', 'otomatik')}
            </span>
          )}
        </span>
      </div>

      <select
        data-testid="appearance-select"
        aria-label={t12(language, 'Render material', 'Render malzemesi')}
        className={SELECT_CLS}
        value={preset.id}
        onChange={(e) => apply(e.target.value, currentTint)}
      >
        {options}
      </select>
      {engChange && (
        <p className="text-[10px] text-[var(--muted)]">
          {t12f(language, 'Engineering material set to {id} for mass properties', 'Kütle özellikleri için mühendislik malzemesi {id} olarak ayarlandı', { id: engChange })}
        </p>
      )}

      {preset.tintable && (
        <label className="flex items-center justify-between gap-2">
          <span className="text-[var(--muted)]">{t12(language, 'Colour', 'Renk')}</span>
          <input
            type="color"
            aria-label={t12(language, 'Material colour', 'Malzeme rengi')}
            value={/^#[0-9a-f]{6}$/i.test(currentTint ?? '') ? currentTint : '#808080'}
            onChange={(e) => apply(preset.id, e.target.value)}
            className="h-5 w-10 cursor-pointer rounded-[var(--radius-s)] border border-[var(--line)] bg-transparent p-0"
          />
        </label>
      )}

      <div className="flex flex-col gap-1 border-t border-[var(--line)] pt-1.5">
        <button
          type="button"
          data-testid="appearance-face-paint"
          aria-pressed={paintOn}
          onClick={() => setFacePaint(paintOn ? null : { materialId: faceMat, tint: faceTint })}
          className={`${BTN_CLS} justify-center ${paintOn ? 'border-[var(--cyan)] text-[var(--cyan)]' : ''}`}
        >
          <Paintbrush size={12} aria-hidden />
          {t12(language, 'Paint faces', 'Yüzeyleri boya')}
        </button>
        {paintOn && (
          <>
            <select
              aria-label={t12(language, 'Face material', 'Yüzey malzemesi')}
              className={SELECT_CLS}
              value={faceMat}
              onChange={(e) => {
                setFaceMat(e.target.value);
                setFacePaint({ materialId: e.target.value, tint: getRenderMaterial(e.target.value)?.tintable ? currentTint : undefined });
              }}
            >
              {options}
            </select>
            <p className="text-[10px] text-[var(--muted)]">{t12(language, 'Click a face in the viewport to apply', 'Uygulamak için görünümde bir yüzeye tıklayın')}</p>
            {!liveEnabled && (
              <button type="button" className={BTN_CLS} onClick={() => setLive({ enabled: true })}>
                {t12(language, 'Show realistic preview', 'Gerçekçi önizlemeyi göster')}
              </button>
            )}
          </>
        )}
      </div>

      {faces.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center justify-between">
            <span className="text-[var(--muted)]">{t12f(language, '{n} face overrides', '{n} yüzey geçersiz kılma', { n: faces.length })}</span>
            <button
              type="button"
              className="text-[var(--cyan)] hover:underline"
              onClick={() => useDesignStore.getState().updatePart(part.id, clearFaceAppearancePatch(part) as never)}
            >
              {t12(language, 'Clear all', 'Tümünü temizle')}
            </button>
          </div>
          <ul className="flex flex-col gap-0.5">
            {faces.map((f) => {
              const fp = getRenderMaterial(f.materialId);
              return (
                <li key={f.seedTri} className="flex items-center justify-between gap-1 rounded-[var(--radius-s)] bg-[var(--bg-2)] px-1.5 py-0.5">
                  <span className="flex min-w-0 items-center gap-1">
                    <span
                      aria-hidden
                      className="inline-block h-2.5 w-2.5 shrink-0 rounded-[var(--radius-s)] border border-[var(--line)]"
                      style={{ backgroundColor: fp?.tintable && f.tint ? f.tint : fp?.baseColor }}
                    />
                    <span className="truncate">{fp ? matName(fp) : f.materialId}</span>
                  </span>
                  <button
                    type="button"
                    aria-label={t12(language, 'Remove face override', 'Yüzey geçersiz kılmayı kaldır')}
                    className="rounded-[var(--radius-s)] p-0.5 text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                    onClick={() => useDesignStore.getState().updatePart(part.id, clearFaceAppearancePatch(part, f.seedTri) as never)}
                  >
                    <X size={11} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {part.appearance && (
        <button
          type="button"
          className="self-start text-[var(--cyan)] hover:underline"
          onClick={() => useDesignStore.getState().updatePart(part.id, { appearance: undefined } as never)}
        >
          {t12(language, 'Reset to automatic', 'Otomatiğe sıfırla')}
        </button>
      )}
    </section>
  );
}
