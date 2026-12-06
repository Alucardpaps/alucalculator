'use client';

import { useEffect, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import type { EnvironmentId } from '../realism/qualityPresets';
import { BACKGROUNDS, type BackgroundKind } from './backgroundCatalog';
import { getEnvironmentThumbnail } from './studioEnvironment';

const GROUPS: { kind: BackgroundKind; en: string; tr: string }[] = [
  { kind: 'studio', en: 'Studio', tr: 'Stüdyo' },
  { kind: 'cyclorama', en: 'Cyclorama', tr: 'Sonsuz fon' },
  { kind: 'sky', en: 'Outdoor', tr: 'Dış mekân' },
  { kind: 'interior', en: 'Interior', tr: 'İç mekân' },
];

export function BackgroundPicker({ value, onChange }: { value: EnvironmentId; onChange: (id: EnvironmentId) => void }) {
  const { language } = useI18nStore();
  const [thumbs, setThumbs] = useState<Record<string, string>>({});

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const b of BACKGROUNDS) next[b.id] = getEnvironmentThumbnail(b.id);
    setThumbs(next);
  }, []);

  return (
    <div
      role="group"
      aria-label={t12(language, 'Background', 'Arka plan')}
      data-testid="background-picker"
      className="flex flex-col gap-2"
    >
      {GROUPS.map((g) => {
        const items = BACKGROUNDS.filter((b) => b.kind === g.kind);
        if (!items.length) return null;
        return (
          <div key={g.kind} className="flex flex-col gap-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
              {t12(language, g.en, g.tr)}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {items.map((b) => {
                const selected = b.id === value;
                const label = language === 'tr' ? b.nameTr : t12(language, b.name);
                const url = thumbs[b.id];
                return (
                  <button
                    key={b.id}
                    type="button"
                    aria-pressed={selected}
                    data-testid={`bg-tile-${b.id}`}
                    onClick={() => onChange(b.id)}
                    className={`flex flex-col gap-1 rounded-[var(--radius-s)] border p-1 text-left transition-colors hover:bg-[var(--hover)] ${
                      selected ? 'border-2 border-[var(--cyan)]' : 'border-[var(--line)]'
                    }`}
                  >
                    {url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={url}
                        alt=""
                        className="w-full rounded-[var(--radius-s)] object-cover"
                        style={{ aspectRatio: '96 / 56' }}
                      />
                    ) : (
                      <div
                        className="w-full rounded-[var(--radius-s)] bg-[var(--bg-2)]"
                        style={{ aspectRatio: '96 / 56' }}
                      />
                    )}
                    <span className="truncate text-[10px] text-[var(--ink)]" title={label}>
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
