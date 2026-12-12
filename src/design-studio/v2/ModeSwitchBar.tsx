'use client';

/**
 * Mode bar of the 3D studio. Left: breadcrumb (Project › Assembly › Part › Mode, each crumb
 * clickable to go up). Middle: PART [Part | Sheet metal | Freeform], ASSEMBLY [Assembly | Weld]
 * and Drawing; the group that is not active is visibly quieter. Right: one fixed
 * "back to assembly" slot that sits in the same place in every mode.
 */

import React from 'react';
import { Box, Layers, Flame, FileText, Brush, Square, CornerUpLeft } from 'lucide-react';
import { ICON_PX, useToolbarPrefs } from './toolbarPrefs';
import { t12 } from '@/locales/t12';
import { StudioCrumbBar } from '@/components/ui/StudioShell';
import type { Language } from '@/store/i18nStore';
import type { StudioWorkMode } from '@/design-studio/designStore';

export interface Crumb {
  label: string;
  onClick?: () => void;
}

interface ModeSwitchBarProps {
  language: Language;
  active: StudioWorkMode;
  onSelect: (mode: StudioWorkMode) => void;
  crumbs: Crumb[];
  /** true in the part-level modes (Part, Sheet metal, Freeform) and Drawing */
  canGoBack: boolean;
  onBack: () => void;
}

interface Seg {
  id: StudioWorkMode;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  en: string;
  tr: string;
  titleEn: string;
  titleTr: string;
}

export const MODE_META: Record<StudioWorkMode, { icon: Seg['icon']; en: string; tr: string; accent: string }> = {
  part: { icon: Box, en: 'Part', tr: 'Parça', accent: 'var(--cyan)' },
  sheet: { icon: Square, en: 'Sheet Metal', tr: 'Sac Levha', accent: 'var(--std)' },
  freeform: { icon: Brush, en: 'Freeform', tr: 'Serbest Form', accent: 'var(--alu)' },
  assembly: { icon: Layers, en: 'Assembly', tr: 'Montaj', accent: 'var(--ok)' },
  weld: { icon: Flame, en: 'Weld', tr: 'Kaynak', accent: 'var(--warn)' },
  drawing: { icon: FileText, en: 'Drawing', tr: 'Teknik Resim', accent: 'var(--cyan)' },
};

const PART_SEGS: Seg[] = [
  { id: 'part', icon: Box, en: 'Part', tr: 'Parça', titleEn: 'Part: sketch-based parametric solid modelling of the selected part', titleTr: 'Parça: seçili parçanın eskiz tabanlı parametrik katı modellemesi' },
  { id: 'sheet', icon: Square, en: 'Sheet Metal', tr: 'Sac Levha', titleEn: 'Sheet metal: flanges, bends, reliefs and flat pattern', titleTr: 'Sac levha: flanş, büküm, gevşetme ve açınım' },
  { id: 'freeform', icon: Brush, en: 'Freeform', tr: 'Serbest Form', titleEn: 'Freeform: sculpt brushes and face push-pull', titleTr: 'Serbest form: heykel fırçaları ve yüz itme-çekme' },
];

const ASSY_SEGS: Seg[] = [
  { id: 'assembly', icon: Layers, en: 'Assembly', tr: 'Montaj', titleEn: 'Assembly: mates, dragging, assembly tools and tree', titleTr: 'Montaj: ilişkiler, sürükleme, montaj araçları ve ağaç' },
  { id: 'weld', icon: Flame, en: 'Weld', tr: 'Kaynak', titleEn: 'Weld: weld beads, weldment editing and post-weld machining', titleTr: 'Kaynak: kaynak dikişleri, kaynaklı montaj düzenleme ve kaynak sonrası işleme' },
];

function Segmented({ label, segs, active, language, onSelect, groupOn }: { label: string; segs: Seg[]; active: StudioWorkMode; language: Language; onSelect: (m: StudioWorkMode) => void; groupOn: boolean }) {
  const px = ICON_PX[useToolbarPrefs((q) => q.iconSize)];
  return (
    <div className={`flex items-center gap-1.5 transition-opacity ${groupOn ? '' : 'opacity-85 hover:opacity-100'}`}>
      <div role="group" aria-label={label} className={`flex items-center gap-0.5 p-0.5 rounded-[var(--radius-s)] border ${groupOn ? 'border-[var(--line-strong)] bg-[var(--bg-0)]' : 'border-[var(--line-faint)] bg-transparent'}`}>
        {segs.map((s) => {
          const on = active === s.id;
          const Icon = s.icon;
          return (
            <button
              key={s.id}
              type="button"
              data-testid={`mode-${s.id}`}
              aria-pressed={on}
              onClick={() => onSelect(s.id)}
              title={t12(language, s.titleEn, s.titleTr)}
              aria-label={t12(language, s.titleEn, s.titleTr)}
              className={`px-2.5 py-1 rounded-[var(--radius-s)] font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors focus-visible:[box-shadow:var(--focus-ring)] ${
                on ? 'bg-[var(--cyan)] text-[var(--accent-ink)]' : 'text-[var(--alu)] hover:text-[var(--ink)] hover:bg-[var(--bg-2)]'
              }`}
            >
              <Icon size={px} />
              {/* icons first: only the active mode shows its name */}
              {on && <span>{t12(language, s.en, s.tr)}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ModeSwitchBar({ language, active, onSelect, crumbs, canGoBack, onBack }: ModeSwitchBarProps) {
  const drawingOn = active === 'drawing';
  const iconSize = useToolbarPrefs((q) => q.iconSize);
  const partGroupOn = active === 'part' || active === 'sheet' || active === 'freeform';
  const assyGroupOn = active === 'assembly' || active === 'weld';
  return (
    <StudioCrumbBar
      testId="mode-switch-bar"
      ariaLabel={t12(language, 'Location', 'Konum')}
      crumbs={crumbs}
      right={
        <div className="flex items-center gap-x-2">
        <Segmented label={t12(language, 'PART', 'PARÇA')} segs={PART_SEGS} active={active} language={language} onSelect={onSelect} groupOn={partGroupOn} />
        <Segmented label={t12(language, 'ASSEMBLY', 'MONTAJ')} segs={ASSY_SEGS} active={active} language={language} onSelect={onSelect} groupOn={assyGroupOn} />
        <button
          type="button"
          data-testid="mode-drawing"
          aria-pressed={drawingOn}
          onClick={() => onSelect('drawing')}
          title={t12(language, 'Drawing: ISO 128 / ISO 7200 sheet of the active part or assembly', 'Teknik Resim: aktif parça veya montajın ISO 128 / ISO 7200 paftası')}
          aria-label={t12(language, 'Drawing', 'Teknik Resim')}
          className={`px-2.5 py-1 rounded-[var(--radius-s)] font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer border transition-colors focus-visible:[box-shadow:var(--focus-ring)] ${
            drawingOn ? 'bg-[var(--cyan)] text-[var(--accent-ink)] border-[var(--cyan)]' : 'border-[var(--line-faint)] text-[var(--alu)] hover:text-[var(--ink)] hover:bg-[var(--bg-2)] opacity-85 hover:opacity-100'
          }`}
        >
          <FileText size={ICON_PX[iconSize]} />
          {drawingOn && <span>{t12(language, 'Drawing', 'Teknik Resim')}</span>}
        </button>

        {/* back to the assembly: only when there is one to go back to */}
        {canGoBack && (
          <button
            type="button"
            data-testid="mode-back"
            disabled={!canGoBack}
            onClick={onBack}
            title={t12(language, 'Back to assembly (Esc)', 'Montaja dön (Esc)')}
            className={`px-2 py-1 rounded-[var(--radius-s)] border font-bold flex items-center gap-1.5 whitespace-nowrap focus-visible:[box-shadow:var(--focus-ring)] ${
              canGoBack ? 'border-[var(--line-strong)] text-[var(--ink)] hover:bg-[var(--bg-2)] cursor-pointer' : 'border-transparent text-[var(--muted)] opacity-40 cursor-default'
            }`}
          >
            <CornerUpLeft size={ICON_PX[iconSize]} />
            <span>{t12(language, 'To assembly', 'Montaja dön')}</span>
          </button>
        )}
        </div>
      }
    />
  );
}

export default ModeSwitchBar;
