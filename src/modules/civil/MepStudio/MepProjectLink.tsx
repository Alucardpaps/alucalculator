'use client';

/**
 * MEP Studio ↔ 2D architecture project: pick a building generated in 2D CAD, take its storeys,
 * storey height, typical floor area and shafts as MEP inputs, see whether the project changed
 * since, and jump to Diagram Studio (installation plans drawn onto the same project's sheets)
 * or back to the 2D drawing. UI only; the mapping is projectSpec.ts.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Building2, RefreshCw, Unlink, Workflow, PenTool } from 'lucide-react';
import { loadArchProjects, ARCH_SETS_EVENT } from '@/lib/archProjects';
import { programHash, type ArchProjectRef } from '@/engines/diagram/project/link';
import { useMepStore } from './store';

type Lang = 'tr' | 'en';

export function MepProjectLink({ lang, btn }: { lang: Lang; btn: string }) {
  const project = useMepStore((s) => s.project);
  const applyProject = useMepStore((s) => s.applyProject);
  const unlinkProject = useMepStore((s) => s.unlinkProject);
  const [projects, setProjects] = useState<ArchProjectRef[] | null>(null);
  const [pick, setPick] = useState('');
  const tr = lang === 'tr';

  useEffect(() => {
    let live = true;
    const refresh = () => void loadArchProjects().then((p) => {
      if (!live) return;
      setProjects(p);
      // Opened from Diagram Studio / 2D with ?project=<prefix>: link it at once
      const asked = new URLSearchParams(window.location.search).get('project');
      const hit = asked ? p.find((q) => q.prefix === asked) : undefined;
      if (hit && useMepStore.getState().project?.link.prefix !== hit.prefix) useMepStore.getState().applyProject(hit);
      setPick((cur) => cur || hit?.prefix || p[0]?.prefix || '');
    });
    refresh();
    window.addEventListener(ARCH_SETS_EVENT, refresh);
    return () => {
      live = false;
      window.removeEventListener(ARCH_SETS_EVENT, refresh);
    };
  }, []);

  const linked = project ? projects?.find((p) => p.prefix === project.link.prefix) : undefined;
  const changed = !!(project && linked && programHash(linked.program) !== project.link.hash);
  const chosen = projects?.find((p) => p.prefix === pick);
  const select = 'w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] px-2 py-1 text-xs text-[var(--ink)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]';

  return (
    <div className="space-y-2 text-xs" data-testid="mep-project-link">
      {projects && projects.length === 0 ? (
        <p className="text-[var(--alu-dim)]">
          {tr
            ? '2D çizimde henüz bina projesi yok. 2D CAD’de AeGiS ile bir bina üretin (ör. “5 katlı konut, kat başı 4 daire”); burada listelenir.'
            : 'No building project in the 2D drawing yet. Generate one in 2D CAD with AeGiS (e.g. “5-storey residential, 4 flats per floor”); it is listed here.'}
          {' '}
          <Link href="/cad-editor?ai=arch" className="text-[var(--cyan)] underline">{tr ? '2D CAD’i aç' : 'Open 2D CAD'}</Link>
        </p>
      ) : (
        <div className="flex flex-col gap-2 md:flex-row md:items-center">
          <label className="flex-1 text-[11px] text-[var(--alu-dim)]">
            {tr ? '2D inşaat projesi' : '2D building project'}
            <select value={pick} onChange={(e) => setPick(e.target.value)} className={`${select} mt-1`} disabled={!projects}>
              {(projects ?? []).map((p) => <option key={p.prefix} value={p.prefix}>{p.title}</option>)}
            </select>
          </label>
          <button type="button" className={`${btn} md:self-end`} disabled={!chosen} onClick={() => chosen && applyProject(chosen)}>
            <Building2 size={13} aria-hidden />{tr ? 'Projeden girdileri al' : 'Take inputs from project'}
          </button>
        </div>
      )}

      {project && (
        <div className="rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-2 space-y-1.5" role="status">
          <p className="font-semibold text-[var(--ink)]">
            {tr ? 'Bağlı proje' : 'Linked project'}: {project.link.title}
            {changed && (
              <span className="ml-2 font-normal text-[var(--warn)]">
                {tr ? 'Proje 2D’de değişti.' : 'The project changed in 2D.'}
              </span>
            )}
          </p>
          <ul className="flex flex-wrap gap-1">
            {project.taken.map((x) => (
              <li key={x.en} className="rounded-[var(--radius-s)] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--cyan)]">{tr ? x.tr : x.en}</li>
            ))}
          </ul>
          {project.limited.length > 0 && (
            <p className="text-[var(--warn)]">{tr ? 'MEP aralığına çekildi' : 'Pulled into the MEP range'}: {project.limited.join(', ')}</p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            {changed && linked && (
              <button type="button" className={btn} onClick={() => applyProject(linked)}>
                <RefreshCw size={13} aria-hidden />{tr ? 'Projeden yeniden al' : 'Take again from project'}
              </button>
            )}
            <Link href="/diagram-studio/" className={btn}>
              <Workflow size={13} aria-hidden />{tr ? 'Tesisat planını Diyagram Stüdyosunda çiz' : 'Draw installation plans in Diagram Studio'}
            </Link>
            <Link href="/cad-editor/" className={btn}>
              <PenTool size={13} aria-hidden />{tr ? '2D projeyi aç' : 'Open the 2D project'}
            </Link>
            <button type="button" className={btn} onClick={unlinkProject}>
              <Unlink size={13} aria-hidden />{tr ? 'Bağı kaldır' : 'Unlink'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
