'use client';

/**
 * Links a plan diagram to a generated architecture project (the building sets kept with the 2D
 * drawing), shows whether the project changed since the installation was generated, re-runs it,
 * and draws the installation onto the floor-plan sheets of the 2D drawing (one layer per system).
 */

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Building2, RefreshCw, Send } from 'lucide-react';
import { t12 } from '@/locales/t12';
import type { DiagramDoc, DiagramTemplate } from '@/engines/diagram/schema';
import { buildingOf, linkDoc, linkStatus, projectLevels, relinkDoc, type ArchProjectRef } from '@/engines/diagram/project/link';

type Lang = 'en' | 'tr';

/** Building sets remembered with the 2D drawing (localStorage), plus the ones in the last auto-save. */
async function loadProjects(): Promise<ArchProjectRef[]> {
  const { listArchSets } = await import('@/cad/archSets');
  const out: ArchProjectRef[] = listArchSets().map((e) => ({ prefix: e.prefix, title: e.title, program: e.program, t: e.t }));
  try {
    const { loadAutoSaveFromIndexedDb } = await import('@/cad/persistence/cadIndexedDb');
    const rec = await loadAutoSaveFromIndexedDb();
    for (const e of rec?.project?.cad2d?.archSets ?? []) if (!out.some((x) => x.prefix === e.prefix)) out.push({ prefix: e.prefix, title: e.title, program: e.program, t: e.t });
  } catch {
    /* no auto-save */
  }
  return out;
}

export function ProjectLinkPanel({ doc, tpl, lang, setDoc, btn }: { doc: DiagramDoc; tpl: DiagramTemplate; lang: Lang; setDoc: (d: DiagramDoc) => void; btn: string }) {
  const [projects, setProjects] = useState<ArchProjectRef[] | null>(null);
  const [pid, setPid] = useState<string>(doc.link?.projectId ?? '');
  const [levelKey, setLevelKey] = useState<string>(doc.link?.levelKey ?? '');
  const [unit, setUnit] = useState<number>(doc.link?.unitIndex ?? 0);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const perFlat = tpl.id === 'apartment-electrical';

  useEffect(() => {
    let live = true;
    const refresh = () => void loadProjects().then((p) => live && setProjects(p));
    refresh();
    window.addEventListener('alucalc-arch-sets', refresh);
    return () => {
      live = false;
      window.removeEventListener('alucalc-arch-sets', refresh);
    };
  }, []);

  const project = projects?.find((p) => p.prefix === (pid || projects?.[0]?.prefix));
  const levels = useMemo(() => (project ? projectLevels(buildingOf(project.program)) : []), [project]);
  const level = levels.find((l) => l.key === levelKey) ?? levels.find((l) => l.units.length > 0) ?? levels[0];
  const linkedRef = projects?.find((p) => p.prefix === doc.link?.projectId);
  const status = useMemo(() => (projects ? linkStatus(doc, linkedRef) : null), [doc, linkedRef, projects]);

  const generate = () => {
    if (!project || !level || !tpl.prepare) return;
    let d = linkDoc(doc, project, level.key, perFlat ? Math.min(unit, Math.max(0, level.units.length - 1)) : null);
    if (tpl.id === 'building-services') d = { ...d, globals: { ...d.globals, sprinklers: project.program.sprinklers ? 'yes' : (d.globals.sprinklers ?? 'no') } };
    setDoc(tpl.prepare(d));
    setMsg({ ok: true, text: t12(lang, 'Generated from the project rooms.', 'Proje mahallerinden üretildi.') });
  };

  const rerun = () => {
    if (!linkedRef || !tpl.prepare) return;
    setDoc(tpl.prepare(relinkDoc(doc, linkedRef)));
    setMsg({ ok: true, text: t12(lang, 'Re-generated from the current project.', 'Güncel projeden yeniden üretildi.') });
  };

  const pushTo2D = async () => {
    if (!doc.link || !linkedRef) return;
    setMsg(null);
    const [{ useCadStore }, { autoSaveManager }, { installationToSheets, pushIdPrefix, sheetPlacements }] = await Promise.all([
      import('@/cad/store/cadStore'),
      import('@/cad/persistence/autoSaveManager'),
      import('@/engines/diagram/project/toSheet'),
    ]);
    // this page may not have the 2D drawing loaded yet: bring the auto-saved drawing back first,
    // so the push adds to it instead of replacing it
    if (!useCadStore.getState().entities.length) await autoSaveManager.autoRestore2D();
    const drawing = useCadStore.getState().entities;
    const placements = sheetPlacements(drawing, linkedRef, doc.link.levelKey);
    if (!placements.length) {
      setMsg({ ok: false, text: t12(lang, 'The plan sheet of this level is not in the 2D drawing — insert the building set in 2D CAD first.', 'Bu katın plan paftası 2D çizimde yok — önce bina setini 2D CAD’e ekleyin.') });
      return;
    }
    const { entities, layers } = installationToSheets(doc, tpl, placements);
    const prefix = pushIdPrefix(doc);
    const st = useCadStore.getState();
    const have = new Set(st.layers.map((l) => l.id));
    useCadStore.setState({ entities: st.entities.filter((e) => !e.id.startsWith(prefix)), layers: [...st.layers, ...layers.filter((l) => !have.has(l.id))] });
    useCadStore.getState().addEntities(entities);
    autoSaveManager.markCadTouched();
    autoSaveManager.triggerChange();
    await autoSaveManager.performAutoSave();
    setMsg({
      ok: true,
      text: t12(lang, `${entities.length} entities on ${placements.length} sheet(s), layers ${layers.map((l) => l.name).join(', ')}.`, `${placements.length} paftaya ${entities.length} varlık eklendi, katmanlar ${layers.map((l) => l.name).join(', ')}.`),
    });
  };

  const sel = 'w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-[var(--radius-s)] px-1.5 py-1 text-xs';
  if (projects && !projects.length)
    return (
      <p className="text-[11px] text-[var(--muted)]">
        {t12(lang, 'No generated project in the 2D drawing yet. ', '2D çizimde henüz üretilmiş proje yok. ')}
        <Link href="/cad-editor?ai=arch" className="underline text-[var(--cyan)]">{t12(lang, 'Open the architecture planner', 'Mimari planlayıcıyı aç')}</Link>
      </p>
    );
  return (
    <div className="space-y-2 text-xs">
      {doc.link && status && (
        <div className={`rounded-[var(--radius-s)] border px-2 py-1.5 ${status.state === 'current' ? 'border-[var(--line)]' : 'border-[var(--warn)]'}`}>
          <div className="flex items-center gap-1.5">
            <Building2 size={12} className="text-[var(--cyan)]" />
            <span className="font-medium truncate">{doc.link.title}</span>
          </div>
          <div className="text-[11px] text-[var(--muted)] font-mono">
            {doc.link.levelKey}
            {doc.link.unitIndex !== null ? ` · ${t12(lang, 'flat', 'daire')} ${doc.link.unitIndex + 1}` : ` · ${t12(lang, 'whole level', 'tüm kat')}`} · v{doc.link.programHash.slice(0, 8)}
          </div>
          <div className={`text-[11px] mt-1 ${status.state === 'current' ? 'text-[var(--ok)]' : 'text-[var(--warn)]'}`}>
            {status.state === 'current' ? t12(lang, 'Up to date with the project', 'Projeyle güncel') : status.state === 'missing' ? t12(lang, 'Project not found', 'Proje bulunamadı') : t12(lang, 'Project changed — installation is stale', 'Proje değişti — tesisat güncel değil')}
          </div>
          {status.changes.length > 0 && (
            <ul className="mt-1 max-h-24 overflow-y-auto text-[11px] text-[var(--muted)] list-disc pl-4">
              {status.changes.slice(0, 12).map((c, i) => (
                <li key={i}>{lang === 'tr' ? c.tr : c.en}</li>
              ))}
            </ul>
          )}
          <div className="flex gap-1.5 mt-1.5">
            {status.state === 'stale' && (
              <button className={btn} onClick={rerun}>
                <RefreshCw size={12} /> {t12(lang, 'Re-run', 'Yeniden üret')}
              </button>
            )}
            <button className={btn} onClick={() => void pushTo2D()} disabled={status.state === 'missing'} title={t12(lang, 'Draw this installation on the floor-plan sheets in 2D CAD', 'Bu tesisatı 2D CAD’deki kat planı paftalarına çiz')}>
              <Send size={12} /> {t12(lang, 'Send to 2D', '2D’ye gönder')}
            </button>
          </div>
        </div>
      )}
      <label className="block">
        <span className="text-[11px] text-[var(--muted)]">{t12(lang, 'Project', 'Proje')}</span>
        <select aria-label={t12(lang, 'Project', 'Proje')} className={sel} value={project?.prefix ?? ''} onChange={(e) => setPid(e.target.value)}>
          {(projects ?? []).map((p) => (
            <option key={p.prefix} value={p.prefix}>
              {p.title}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="text-[11px] text-[var(--muted)]">{t12(lang, 'Level', 'Kat')}</span>
        <select aria-label={t12(lang, 'Level', 'Kat')} className={sel} value={level?.key ?? ''} onChange={(e) => setLevelKey(e.target.value)}>
          {levels.map((l) => (
            <option key={l.key} value={l.key}>
              {lang === 'tr' ? l.title.tr : l.title.en} ({l.rooms})
            </option>
          ))}
        </select>
      </label>
      {perFlat && level && level.units.length > 0 && (
        <label className="block">
          <span className="text-[11px] text-[var(--muted)]">{t12(lang, 'Flat', 'Daire')}</span>
          <select aria-label={t12(lang, 'Flat', 'Daire')} className={sel} value={Math.min(unit, level.units.length - 1)} onChange={(e) => setUnit(Number(e.target.value))}>
            {level.units.map((u) => (
              <option key={u.index} value={u.index}>
                {u.label} · {u.areaM2.toFixed(0)} m²
              </option>
            ))}
          </select>
        </label>
      )}
      <button className={btn} onClick={generate} disabled={!project || !level}>
        <Building2 size={12} /> {doc.link ? t12(lang, 'Link to this level', 'Bu kata bağla') : t12(lang, 'Generate from project', 'Projeden üret')}
      </button>
      {msg && <p className={`text-[11px] ${msg.ok ? 'text-[var(--ok)]' : 'text-[var(--bad)]'}`}>{msg.text}</p>}
    </div>
  );
}
