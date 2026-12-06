'use client';

/**
 * File / Dosya menu of the 3D Studio toolbar: save project / assembly / part to disk and
 * open .aluproj / .aluasm / .alupart files. Also hosts the toast for every file command
 * (tree rows and viewport drop announce through STUDIO_FILE_EVENT).
 */

import React, { useEffect, useRef, useState } from 'react';
import { FileText, FolderOpen, Save, Layers, Box, ChevronDown, Check, AlertTriangle, X } from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12, t12f } from '@/locales/t12';
import { useDesignStore } from '../designStore';
import {
  STUDIO_FILE_EVENT,
  currentAssemblyTarget,
  openFromDiskCommand,
  saveAssemblyCommand,
  savePartCommand,
  saveProjectCommand,
  type StudioFileNotice,
} from './studioFileCommands';

export function StudioFileMenu() {
  const { language } = useI18nStore();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<StudioFileNotice | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const selectedId = useDesignStore((s) => s.selectedId);
  const selectedName = useDesignStore((s) => s.parts.find((p) => p.id === s.selectedId)?.name);
  const partCount = useDesignStore((s) => s.parts.length);
  // re-render when the focused sub-assembly changes
  useDesignStore((s) => s.editingSubAssemblyId);
  const asmTarget = currentAssemblyTarget();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onNotice = (e: Event) => {
      setNotice((e as CustomEvent<StudioFileNotice>).detail);
      clearTimeout(timer);
      timer = setTimeout(() => setNotice(null), 5000);
    };
    window.addEventListener(STUDIO_FILE_EVENT, onNotice);
    return () => {
      window.removeEventListener(STUDIO_FILE_EVENT, onNotice);
      clearTimeout(timer);
    };
  }, []);

  const run = (fn: () => Promise<void>) => {
    setOpen(false);
    void fn();
  };

  const item =
    'w-full text-left px-2 py-1.5 rounded-[var(--radius-s)] flex items-center gap-2 hover:bg-[var(--hover)] disabled:opacity-50 disabled:cursor-default disabled:hover:bg-transparent';
  const ext = 'ml-auto text-[9px] text-[var(--muted)]';

  return (
    <div ref={rootRef} className="relative shrink-0" data-testid="studio-file-menu">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`px-2 py-1 rounded-[var(--radius-s)] border font-bold text-[10px] flex items-center gap-1 transition-colors cursor-pointer ${
          open
            ? 'bg-[var(--accent-soft)] border-[var(--accent-line)] text-[var(--cyan)]'
            : 'bg-[var(--bg-2)] border-[var(--line)] text-[var(--ink)] hover:bg-[var(--bg-3)]'
        }`}
        title={t12(language, 'Save / open project, assembly or part files', 'Proje, montaj veya parça dosyası kaydet / aç')}
      >
        <FileText size={11} className="text-[var(--cyan)]" />
        <span>{t12(language, 'File', 'Dosya')}</span>
        <ChevronDown size={10} className="text-[var(--alu-dim)]" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full mt-1 z-[300] w-72 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-1 shadow-[var(--shadow-2)] text-[10.5px] text-[var(--ink)]"
        >
          <div className="px-2 pt-1 pb-0.5 text-[9px] font-bold uppercase tracking-wider text-[var(--muted)]">
            {t12(language, 'Save to computer', 'Bilgisayara kaydet')}
          </div>
          <button type="button" role="menuitem" className={item} onClick={() => run(saveProjectCommand)}>
            <Save size={12} className="text-[var(--cyan)] shrink-0" />
            <span>{t12(language, 'Save project', 'Projeyi kaydet')}</span>
            <span className={ext}>.aluproj</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={item}
            disabled={partCount === 0}
            onClick={() => run(() => saveAssemblyCommand(asmTarget.id))}
          >
            <Layers size={12} className="text-[var(--ok)] shrink-0" />
            <span className="truncate">
              {asmTarget.id
                ? t12f(language, 'Save sub-assembly "{name}"', '"{name}" alt montajını kaydet', { name: asmTarget.name })
                : t12(language, 'Save assembly', 'Montajı kaydet')}
            </span>
            <span className={ext}>.aluasm</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={item}
            disabled={!selectedId}
            onClick={() => selectedId && run(() => savePartCommand(selectedId))}
          >
            <Box size={12} className="text-[var(--std)] shrink-0" />
            <span className="truncate">
              {selectedName
                ? t12f(language, 'Save part "{selectedName}"', '"{selectedName}" parçasını kaydet', { selectedName })
                : t12(language, 'Save part (select one)', 'Parçayı kaydet (önce seçin)')}
            </span>
            <span className={ext}>.alupart</span>
          </button>

          <div className="my-1 border-t border-[var(--line)]" />
          <button type="button" role="menuitem" className={item} onClick={() => run(openFromDiskCommand)}>
            <FolderOpen size={12} className="text-[var(--cyan)] shrink-0" />
            <span>{t12(language, 'Open file…', 'Dosya aç…')}</span>
            <span className={ext}>.aluproj · .aluasm · .alupart</span>
          </button>
          <p className="px-2 pt-1 pb-1 text-[9px] leading-snug text-[var(--muted)]">
            {t12(
              language,
              'A project replaces the scene; an assembly is added as a sub-assembly; a part is added to the scene. You can also drop a file onto the 3D view.',
              'Proje sahneyi değiştirir; montaj alt montaj olarak, parça sahneye eklenir. Dosyayı 3B görünüme sürükleyip bırakabilirsiniz.'
            )}
          </p>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className={`fixed top-14 left-1/2 -translate-x-1/2 z-[400] max-w-[92vw] px-3 py-1.5 rounded-[var(--radius-s)] border text-[11px] font-bold flex items-center gap-2 shadow-[var(--shadow-2)] bg-[var(--bg-1)] ${
            notice.tone === 'ok'
              ? 'border-[var(--ok)] text-[var(--ok)]'
              : notice.tone === 'warn'
              ? 'border-[var(--warn)] text-[var(--warn)]'
              : 'border-[var(--bad)] text-[var(--bad)]'
          }`}
        >
          {notice.tone === 'ok' ? <Check size={13} /> : <AlertTriangle size={13} />}
          <span className="truncate">{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-[var(--muted)] hover:text-[var(--ink)]" aria-label="Close">
            <X size={12} />
          </button>
        </div>
      )}
    </div>
  );
}
