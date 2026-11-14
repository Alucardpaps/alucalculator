'use client';

import React from 'react';
import Link from 'next/link';
import { useConsentStore } from '@/store/consentStore';
import { useAdsStore } from '@/store/adsStore';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

/** Settings → Privacy & ads: change the cookie/ads choice and the session-only "hide ads / focus mode". */
export function PrivacyAdsPanel() {
  const language = useI18nStore((s) => s.language);
  const { choice, accept, reject } = useConsentStore();
  const focusMode = useAdsStore((s) => s.focusMode);
  const setFocusMode = useAdsStore((s) => s.setFocusMode);
  const tr = (en: string, trk: string) => t12(language, en, trk);

  const status =
    choice === 'accepted'
      ? tr('Your choice: accepted', 'Seçiminiz: kabul edildi')
      : choice === 'rejected'
        ? tr('Your choice: rejected', 'Seçiminiz: reddedildi')
        : tr('No choice made yet', 'Henüz seçim yapılmadı');

  const btn = (active: boolean) =>
    `flex-1 rounded-[var(--radius-s)] border px-4 py-2 text-[13px] font-semibold cursor-pointer focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] ${
      active
        ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--ink)]'
        : 'border-[var(--line)] bg-[var(--bg-2)] text-[var(--ink)] hover:bg-[var(--bg-3)]'
    }`;

  return (
    <div className="space-y-6">
      <section className="rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-4">
        <h2 className="text-sm font-semibold text-[var(--ink)]">{tr('Cookies & ads', 'Çerezler ve reklamlar')}</h2>
        <p className="mt-1 text-[13px] text-[var(--alu-dim)]">{status}</p>
        <div className="mt-3 flex max-w-sm gap-2">
          <button type="button" className={btn(choice === 'rejected')} onClick={reject}>
            {tr('Reject', 'Reddet')}
          </button>
          <button type="button" className={btn(choice === 'accepted')} onClick={accept}>
            {tr('Accept', 'Kabul et')}
          </button>
        </div>
        <p className="mt-3 text-[12px] text-[var(--muted)]">
          <Link href="/privacy" className="underline">
            {tr('Privacy policy', 'Gizlilik politikası')}
          </Link>
        </p>
      </section>

      <section className="rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-4">
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={focusMode}
            onChange={(e) => setFocusMode(e.target.checked)}
            className="mt-0.5 h-4 w-4 cursor-pointer accent-[var(--cyan)]"
          />
          <span>
            <span className="block text-sm font-semibold text-[var(--ink)]">
              {tr('Hide ads / focus mode', 'Reklamları gizle / odak modu')}
            </span>
            <span className="mt-0.5 block text-[12px] text-[var(--alu-dim)]">
              {tr(
                'Hides ads for this browser session only. Nothing is stored afterwards.',
                'Reklamları yalnızca bu tarayıcı oturumu için gizler. Sonrasında hiçbir şey saklanmaz.',
              )}
            </span>
          </span>
        </label>
      </section>
    </div>
  );
}
