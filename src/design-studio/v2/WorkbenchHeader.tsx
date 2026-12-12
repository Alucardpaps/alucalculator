'use client';

/**
 * Studio header (V2 unified 3D studio): one icon row.
 *   project name · file · save status | select / move / rotate / scale | FEA · CAM · factory · cost |
 *   BOM · interference | undo · redo · export · icon size
 * Icons first; names live in the tooltips. AI lives in the one AeGiS button of the site header
 * (Ctrl+K still opens the command console), so the studio carries no second AI entry.
 */

import React from 'react';
import {
  Activity,
  Scissors,
  Factory,
  DollarSign,
  Download,
  Undo2,
  Redo2,
  MousePointer,
  Move,
  RotateCw,
  Scale as ScaleIcon,
  FileSpreadsheet,
  ShieldAlert,
  MoreHorizontal,
} from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { useDesignStore, type DesignTool } from '@/design-studio/designStore';
import { SaveStatusIndicator } from '@/cad/components/SaveStatusIndicator';
import { StudioFileMenu } from '@/design-studio/fileio/StudioFileMenu';
import { IconSizePicker, ToolIcon, ToolSep } from './toolbarPrefs';

export type V2WorkbenchId =
  | 'cad'
  | 'weldment'
  | 'assembly'
  | 'fea'
  | 'cam'
  | 'factory'
  | 'cost'
  | 'drawing'
  | 'sculpt';

interface WorkbenchHeaderProps {
  currentWorkbench: V2WorkbenchId;
  onSelectWorkbench: (wb: V2WorkbenchId) => void;
  onToggleV1Classic?: () => void; // kept for callers; the V1 desktop switch was removed from the header
  onExportSTL: () => void;
  onExportSTEP: () => void;
  onOpenBom?: () => void;
  onCheckInterference?: () => void;
  onOpenCommandBar?: () => void;
  onOpenTextToCad?: () => void;
}

export function WorkbenchHeader({
  currentWorkbench,
  onSelectWorkbench,
  onExportSTL,
  onExportSTEP,
  onOpenBom,
  onCheckInterference,
}: WorkbenchHeaderProps) {
  const { language } = useI18nStore();
  const projectName = useDesignStore((s) => s.projectName);
  const setProjectName = useDesignStore((s) => s.setProjectName);
  const tool = useDesignStore((s) => s.tool);
  const setTool = useDesignStore((s) => s.setTool);
  const undo = useDesignStore((s) => s.undo);
  const redo = useDesignStore((s) => s.redo);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [more, setMore] = React.useState(false);
  const T = (en: string, tr: string) => t12(language, en, tr);

  const workbenches: { id: V2WorkbenchId; icon: React.ComponentType<{ size?: number; className?: string }>; en: string; tr: string }[] = [
    { id: 'fea', icon: Activity, en: 'FEA analysis', tr: 'FEA analizi' },
    { id: 'cam', icon: Scissors, en: 'CAM toolpaths', tr: 'CAM takım yolu' },
    { id: 'factory', icon: Factory, en: 'Factory layout', tr: 'Fabrika yerleşimi' },
    { id: 'cost', icon: DollarSign, en: 'Cost & ESG', tr: 'Maliyet & ESG' },
  ];
  const tools: { id: DesignTool; icon: React.ComponentType<{ size?: number; className?: string }>; en: string; tr: string; kbd: string }[] = [
    { id: 'select', icon: MousePointer, en: 'Select', tr: 'Seç', kbd: 'Q' },
    { id: 'move', icon: Move, en: 'Move', tr: 'Taşı', kbd: 'W' },
    { id: 'rotate', icon: RotateCw, en: 'Rotate', tr: 'Döndür', kbd: 'E' },
    { id: 'scale', icon: ScaleIcon, en: 'Scale', tr: 'Ölçekle', kbd: 'R' },
  ];

  return (
    <header data-testid="studio-header" className="flex shrink-0 flex-wrap items-center gap-x-1 sm:gap-x-1.5 gap-y-1 border-b border-[var(--line)] bg-[var(--bg-1)] px-2 sm:px-3 py-1 z-40 select-none font-mono text-[11px]">
      {/* project */}
      <input
        type="text"
        value={projectName}
        onChange={(e) => setProjectName(e.target.value)}
        placeholder={T('Untitled design', 'Adsız tasarım')}
        aria-label={T('Project name', 'Proje adı')}
        className="hidden sm:block w-[150px] rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] px-2 py-1 text-[11px] font-bold text-[var(--ink)] placeholder:text-[var(--muted)] outline-none focus:border-[var(--cyan)]"
      />
      <StudioFileMenu />
      <span className="hidden sm:contents"><SaveStatusIndicator compact /></span>
      <ToolSep />

      {/* transform tools */}
      <div role="group" aria-label={T('Transform', 'Dönüştür')} className="flex items-center gap-0.5">
        {tools.map((t) => (
          // phones: scale is in the "more" row (the everyday row must fit 375 px)
          <span key={t.id} className={t.id === 'scale' && !more && tool !== 'scale' ? 'hidden sm:contents' : 'contents'}>
            <ToolIcon icon={t.icon} label={T(t.en, t.tr)} kbd={t.kbd} active={tool === t.id} onClick={() => setTool(t.id)} />
          </span>
        ))}
      </div>
      <span className={more ? 'contents' : 'hidden sm:contents'}><ToolSep /></span>

      {/* analysis workbenches: the active one shows its name */}
      <div role="group" aria-label={T('Workbenches', 'Tezgâhlar')} className={`${more ? 'flex' : 'hidden sm:flex'} items-center gap-0.5`}>
        {workbenches.map((w) => (
          <ToolIcon key={w.id} icon={w.icon} label={T(w.en, w.tr)} active={currentWorkbench === w.id} showLabel={currentWorkbench === w.id} onClick={() => onSelectWorkbench(w.id)} />
        ))}
      </div>
      <ToolSep />

      {/* checks (phones: in the "more" row) */}
      <span className={more ? 'contents' : 'hidden sm:contents'}>
      {onOpenBom && <ToolIcon icon={FileSpreadsheet} label={T('Bill of materials, cost and carbon', 'Malzeme listesi (BOM), maliyet ve karbon')} onClick={onOpenBom} tone="accent" />}
      {onCheckInterference && <ToolIcon icon={ShieldAlert} label={T('Interference check', 'Çakışma denetimi')} onClick={onCheckInterference} tone="bad" />}
      </span>

      <div className="ml-auto flex items-center gap-0.5 max-sm:gap-0">
        <ToolIcon icon={Undo2} label={T('Undo', 'Geri al')} kbd="Ctrl+Z" onClick={() => undo()} />
        <ToolIcon icon={Redo2} label={T('Redo', 'Yinele')} kbd="Ctrl+Y" onClick={() => redo()} />
        <span className="hidden sm:contents"><ToolSep /></span>
        {/* one export menu instead of two buttons */}
        <div className="relative">
          <ToolIcon icon={Download} label={T('Export (STEP / STL)', 'Dışa aktar (STEP / STL)')} onClick={() => setExportOpen((v) => !v)} tone="accent" testId="studio-export" />
          {exportOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setExportOpen(false)} />
              <div className="absolute right-0 top-full z-50 mt-1 flex w-52 flex-col rounded-[var(--radius-m)] border border-[var(--line-strong)] bg-[var(--bg-1)] p-1 shadow-[var(--shadow-2)]">
                <button type="button" onClick={() => { onExportSTEP(); setExportOpen(false); }} className="rounded-[var(--radius-s)] px-2 py-1.5 text-left font-bold text-[var(--ink)] hover:bg-[var(--hover)] cursor-pointer">
                  STEP <span className="font-normal text-[var(--muted)]">· ISO 10303 B-Rep</span>
                </button>
                <button type="button" onClick={() => { onExportSTL(); setExportOpen(false); }} className="rounded-[var(--radius-s)] px-2 py-1.5 text-left font-bold text-[var(--ink)] hover:bg-[var(--hover)] cursor-pointer">
                  STL <span className="font-normal text-[var(--muted)]">· {T('mesh for printing', 'baskı için ağ')}</span>
                </button>
              </div>
            </>
          )}
        </div>
        <span className={more ? 'contents' : 'hidden sm:contents'}><IconSizePicker language={language} /></span>
        {/* phones: one row of everyday tools, the rest behind "more" */}
        <span className="sm:hidden"><ToolIcon icon={MoreHorizontal} label={T('More tools', 'Diğer araçlar')} active={more} onClick={() => setMore((v) => !v)} testId="studio-header-more" /></span>
      </div>
    </header>
  );
}
