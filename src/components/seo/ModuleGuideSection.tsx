import React from 'react';
import Link from 'next/link';
import { getModuleGuide } from '@/data/moduleGuides';
import type { ModuleSeoRecord } from '@/types/seo';

const SITE = 'https://www.alucalculator.com';

/**
 * Server-rendered "how it works + FAQ" block shown under a solver.
 * Emits WebApplication, BreadcrumbList and FAQPage JSON-LD built from the
 * same data that is rendered visibly, so structured data never drifts from
 * the page text. Renders nothing for slugs without a guide.
 */
export function ModuleGuideSection({ slug, seo }: { slug: string; seo: ModuleSeoRecord }) {
  const guide = getModuleGuide(slug);
  if (!guide) return null;

  const path = seo.canonicalSlug || `/${slug}/`;
  const url = `${SITE}${path.endsWith('/') ? path : `${path}/`}`;
  const name = seo.title.replace(/\s*[|—]\s*AluCalc(\s*OS)?\s*$/i, '').trim();

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebApplication',
        '@id': `${url}#app`,
        name,
        url,
        description: seo.description,
        applicationCategory: 'EngineeringApplication',
        operatingSystem: 'Web browser',
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: 'Calculators', item: `${SITE}/calculators/` },
          { '@type': 'ListItem', position: 3, name, item: url },
        ],
      },
      {
        '@type': 'FAQPage',
        '@id': `${url}#faq`,
        mainEntity: guide.faqs.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: f.a },
        })),
      },
    ],
  };

  return (
    <section
      className="shrink-0 border-t border-[var(--line)] bg-[var(--bg-0)]"
      aria-labelledby={`${slug}-guide-heading`}
    >
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <div className="mx-auto max-w-[1400px] px-4 py-8 sm:px-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="space-y-4">
          <h2 id={`${slug}-guide-heading`} className="text-base font-semibold text-[var(--ink)]">
            {guide.heading}
          </h2>
          <p className="text-sm leading-relaxed text-[var(--alu)]">{guide.intro}</p>

          <div>
            <h3 className="hud-label mb-2">What it checks</h3>
            <ul className="space-y-1.5">
              {guide.checks.map((c) => (
                <li key={c} className="flex gap-2 text-[13px] leading-snug text-[var(--alu)]">
                  <span aria-hidden className="text-[var(--cyan)]">▸</span>
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          </div>

          <nav aria-label="Related tools">
            <h3 className="hud-label mb-2">Related tools &amp; guides</h3>
            <ul className="flex flex-wrap gap-2">
              {guide.related.map((r) => (
                <li key={r.href}>
                  <Link
                    href={r.href}
                    className="inline-block rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-1 text-xs text-[var(--alu)] hover:border-[var(--accent-line)] hover:text-[var(--cyan)] focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none"
                  >
                    {r.label} →
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div>
          <h2 className="mb-3 text-base font-semibold text-[var(--ink)]">Frequently asked questions</h2>
          <div className="divide-y divide-[var(--line)] rounded-[var(--radius-l)] border border-[var(--line)] bg-[var(--bg-2)]">
            {guide.faqs.map((f, i) => (
              <details key={f.q} open={i === 0} className="group px-4 py-3">
                <summary className="flex cursor-pointer list-none items-start justify-between gap-3 text-sm font-medium text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none [&::-webkit-details-marker]:hidden">
                  <h3 className="text-sm font-medium">{f.q}</h3>
                  <span aria-hidden className="mt-0.5 shrink-0 font-mono text-[var(--alu-dim)] group-open:rotate-90 transition-transform">▸</span>
                </summary>
                <p className="mt-2 text-[13px] leading-relaxed text-[var(--alu)]">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export default ModuleGuideSection;
