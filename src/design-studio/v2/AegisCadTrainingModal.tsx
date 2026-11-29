'use client';

/**
 * AI design guide modal ("AI CAD Eğitim & Sistem Kılavuzu").
 *
 * Human-facing guide text goes through t12 (12 languages); schema, prompt and JSON text that is meant
 * to be pasted into an AI stays English. Content lives in ./aiGuide/aiGuideData.ts.
 * "Copy Prompt" copies the active tab's AI prompt, "Download (.md)" saves the active tab as Markdown.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  GraduationCap,
  X,
  Copy,
  Check,
  Download,
  BookOpen,
  Sparkles,
  Layers,
  CheckCircle2,
  Cpu,
  AlertTriangle,
  Info,
} from 'lucide-react';
import {
  UI,
  GUIDE_2D,
  GUIDE_3D,
  GUIDE_FLOW,
  ERRATA_2D_TEXT,
  MASTER_AI_CAD_TRAINING_PROMPT,
  MASTER_2D_CAD_TRAINING_PROMPT,
  MASTER_FLOW_AI_TRAINING_PROMPT,
  CAD_COORDINATE_AXIOMS,
  IMAGE_VISUAL_DECOMPOSITION_PROTOCOL,
  FEW_SHOT_CAD_TRAINING_EXAMPLES,
  getTabPromptText,
  getTabMarkdown,
  type GuideTabId,
  type GuideText,
  type TabGuide,
  type GuideExample,
} from './aiGuide/aiGuideData';
import { downloadFile } from '@/design-studio/exporter';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { GroundingEvalPanel } from './aiGuide/GroundingEvalPanel';

interface AegisCadTrainingModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: GuideTabId;
}

const PRE = 'p-3 rounded-[var(--radius-s)] bg-[var(--bg-3)] border border-[var(--line)] text-[var(--ink)] overflow-x-auto text-[10.5px] whitespace-pre-wrap leading-relaxed select-text';
const CARD = 'p-3 rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)]';
const H3 = 'font-bold text-[var(--cyan)] flex items-center gap-1.5 text-xs';

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

type Tx = (s: GuideText) => string;

const Section = ({ title, children, open = true }: { title: string; children: React.ReactNode; open?: boolean }) => (
  <details open={open} className={CARD}>
    <summary className={`${H3} cursor-pointer select-none`}>{title}</summary>
    <div className="mt-2 space-y-2 text-[var(--muted)] leading-relaxed">{children}</div>
  </details>
);

const Bullets = ({ items, tx }: { items: GuideText[]; tx: Tx }) => (
  <ul className="list-disc pl-5 space-y-1 text-[var(--ink)]">
    {items.map((s, i) => (
      <li key={i}>{tx(s)}</li>
    ))}
  </ul>
);

const levelLabel = (tx: Tx, lvl: 1 | 2 | 3) => tx(lvl === 1 ? UI.levelSimple : lvl === 2 ? UI.levelMedium : UI.levelComplex);

const ExampleList = ({ examples, tx }: { examples: GuideExample[]; tx: Tx }) => (
  <div className="space-y-3">
    {examples.map((ex, i) => (
      <div key={i} className={`${CARD} space-y-2`} data-testid="guide-example">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-1.5">
          <span className="font-bold text-[var(--ink)]">
            {i + 1}. {tx(ex.title)}
          </span>
          <span className="text-[10px] font-bold text-[var(--cyan)]">{levelLabel(tx, ex.level)}</span>
        </div>
        <div>
          <div className="text-[10px] font-bold text-[var(--alu-dim)] mb-1">{tx(UI.promptLabel)}</div>
          <pre className={PRE}>{ex.prompt}</pre>
        </div>
        <details>
          <summary className="text-[10px] font-bold text-[var(--alu-dim)] cursor-pointer select-none">{tx(UI.expectedOutput)}</summary>
          <pre className={`${PRE} mt-1 max-h-72`}>{JSON.stringify(ex.output, null, 2)}</pre>
        </details>
      </div>
    ))}
  </div>
);

const TabGuideView = ({ guide, prompt, errata, showExamples, tx, onOpenExamples }: { guide: TabGuide; prompt: string; errata?: string; showExamples: boolean; tx: Tx; onOpenExamples: () => void }) => (
  <div className="space-y-3">
    <Section title={tx(UI.whatFor)}>
      <p className="text-[var(--ink)]">{tx(guide.purpose)}</p>
    </Section>
    <Section title={tx(UI.outputFormat)}>
      <div className="overflow-x-auto">
        <table className="w-full text-[10.5px] border-collapse">
          <thead>
            <tr className="text-left text-[var(--alu-dim)]">
              <th className="py-1 pr-2 font-bold">{tx(UI.fieldCol)}</th>
              <th className="py-1 pr-2 font-bold">{tx(UI.typeCol)}</th>
              <th className="py-1 font-bold">{tx(UI.meaningCol)}</th>
            </tr>
          </thead>
          <tbody>
            {guide.fields.map((f, i) => (
              <tr key={i} className="border-t border-[var(--line)] align-top">
                <td className="py-1 pr-2 text-[var(--cyan)] whitespace-nowrap">{f.field}</td>
                <td className="py-1 pr-2 text-[var(--ink)]">{f.type}</td>
                <td className="py-1 text-[var(--muted)] select-text">{f.meaning}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
    <Section title={tx(UI.conventions)}>
      <Bullets items={guide.conventions} tx={tx} />
    </Section>
    <Section title={tx(UI.limits)}>
      <Bullets items={guide.limits} tx={tx} />
    </Section>
    <Section title={tx(UI.mistakes)}>
      <div className="space-y-3">
        {guide.mistakes.map((m, i) => (
          <div key={i} className="space-y-1">
            <div className="flex items-start gap-1.5 text-[var(--ink)]">
              <AlertTriangle size={12} className="mt-0.5 shrink-0 text-[var(--warn)]" />
              <span>{tx(m.why)}</span>
            </div>
            <div className="text-[10px] font-bold text-[var(--bad)]">{tx(UI.wrong)}</div>
            <pre className={PRE}>{m.wrong}</pre>
            <div className="text-[10px] font-bold text-[var(--ok)]">{tx(UI.right)}</div>
            <pre className={PRE}>{m.right}</pre>
          </div>
        ))}
      </div>
    </Section>
    {showExamples ? (
      <Section title={tx(UI.examples)}>
        <ExampleList examples={guide.examples} tx={tx} />
      </Section>
    ) : (
      <div className="flex items-center gap-1.5 text-[var(--muted)]">
        <Info size={12} className="shrink-0" />
        <button type="button" className="underline cursor-pointer text-[var(--cyan)]" onClick={onOpenExamples}>
          {tx(UI.tab3dExamplesNote)}
        </button>
      </div>
    )}
    <Section title={tx(UI.systemPrompt)} open={false}>
      <pre className={PRE}>{prompt}</pre>
      {errata && (
        <>
          <div className="text-[10px] font-bold text-[var(--warn)]">{tx(UI.errata)}</div>
          <pre className={PRE}>{errata}</pre>
        </>
      )}
    </Section>
  </div>
);


export function AegisCadTrainingModal({ isOpen, onClose, initialTab = '3d' }: AegisCadTrainingModalProps) {
  const { language } = useI18nStore();
  const tx = useCallback((s: GuideText) => t12(language, s.en, s.tr), [language]);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [activeTab, setActiveTab] = useState<GuideTabId>(initialTab);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopyPrompt = async () => {
    const ok = await writeClipboard(getTabPromptText(activeTab));
    setCopied(ok);
    setCopyFailed(!ok);
    setTimeout(() => {
      setCopied(false);
      setCopyFailed(false);
    }, 2000);
  };

  const handleDownload = () => {
    downloadFile(getTabMarkdown(activeTab), `AluCAD_AI_Guide_${activeTab}.md`, 'text/markdown');
  };

  const tabs: Array<{ id: GuideTabId; icon: React.ReactNode; label: string }> = [
    { id: '3d', icon: <Cpu size={13} />, label: t12(language, '3D CAD Training', '3B CAD Eğitimi') },
    { id: '2d', icon: <Cpu size={13} />, label: t12(language, '2D CAD Training', '2B Çizim Eğitimi') },
    { id: 'flow', icon: <Cpu size={13} />, label: t12(language, 'Flow Training', 'Flow Hesap Eğitimi') },
    { id: 'axioms', icon: <Layers size={13} />, label: t12(language, 'Axioms', 'Koordinat Kuralları') },
    { id: 'examples', icon: <Sparkles size={13} />, label: t12(language, 'Exemplars', 'Örnekler') },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-[var(--scrim)] flex items-center justify-center p-3 sm:p-5 animate-in fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={t12(language, 'AI CAD Training & System Guide', 'AI CAD Eğitim & Sistem Kılavuzu')}
    >
      <div className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-[var(--radius-m)] bg-[var(--bg-1)] border border-[var(--line)] shadow-2xl overflow-hidden font-mono text-xs">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--line)] bg-[var(--bg-2)] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-[var(--radius-s)] bg-[var(--accent-soft)] border border-[var(--accent-line)] flex items-center justify-center text-[var(--cyan)]">
              <GraduationCap size={16} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[var(--ink)] flex items-center gap-2">
                <span>{t12(language, 'AI CAD Training & System Guide', 'AI CAD Eğitim & Sistem Kılavuzu')}</span>
                <span className="px-1.5 py-0.5 rounded-[var(--radius-s)] text-[10px] bg-[var(--ok-soft)] text-[var(--ok)] border border-[var(--ok)]">
                  {t12(language, 'Trained Mode Active', 'Eğitim Modu Aktif')}
                </span>
              </h2>
              <p className="text-[11px] text-[var(--muted)]">
                {t12(language, 'In-context CAD training dataset ensuring standard LLM APIs produce physically grounded 3D geometry', 'Standart AI API\'lerinin 3B CAD koordinatlarını ve montaj mantığını anlamasını sağlayan eğitim veri seti')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t12(language, 'Close', 'Kapat')}
            className="p-1 rounded-[var(--radius-s)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-3)] transition-colors cursor-pointer focus-visible:[box-shadow:var(--focus-ring)]"
          >
            <X size={16} />
          </button>
        </div>

        {/* Tabs and actions */}
        <div className="flex flex-wrap items-center justify-between px-4 py-2 border-b border-[var(--line)] bg-[var(--bg-0)] gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1" role="tablist">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                data-testid={`guide-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`px-2.5 py-1.5 rounded-[var(--radius-s)] text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:[box-shadow:var(--focus-ring)] ${
                  activeTab === tab.id ? 'bg-[var(--cyan)] text-[var(--accent-ink)]' : 'bg-[var(--bg-2)] text-[var(--ink)] hover:bg-[var(--bg-3)]'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="guide-copy"
              onClick={handleCopyPrompt}
              className="px-2.5 py-1.5 rounded-[var(--radius-s)] bg-[var(--bg-2)] hover:bg-[var(--bg-3)] border border-[var(--line)] text-[var(--ink)] font-bold flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:[box-shadow:var(--focus-ring)]"
              title={t12(language, 'Copy this tab\'s AI prompt to the clipboard (to paste into GPT, Claude, Gemini or Ollama)', 'Bu sekmenin AI promptunu panoya kopyalar (GPT, Claude, Gemini veya Ollama\'ya yapıştırmak için)')}
            >
              {copied ? <Check size={13} className="text-[var(--ok)]" /> : <Copy size={13} />}
              <span>
                {copied ? t12(language, 'Copied!', 'Kopyalandı!') : copyFailed ? t12(language, 'Copy failed', 'Kopyalanamadı') : t12(language, 'Copy Prompt', 'Promptu Kopyala')}
              </span>
            </button>
            <button
              type="button"
              data-testid="guide-download"
              onClick={handleDownload}
              className="px-2.5 py-1.5 rounded-[var(--radius-s)] bg-[var(--bg-2)] hover:bg-[var(--bg-3)] border border-[var(--line)] text-[var(--cyan)] font-bold flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:[box-shadow:var(--focus-ring)]"
              title={t12(language, 'Save this tab as a Markdown file (.md)', 'Bu sekmeyi Markdown dosyası (.md) olarak kaydeder')}
            >
              <Download size={13} />
              <span>{t12(language, 'Download (.md)', 'Dosyayı İndir (.md)')}</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 text-[11px]">
          {/* Quick start, shown on every tab */}
          <details open className={CARD} data-testid="guide-quickstart">
            <summary className={`${H3} cursor-pointer select-none`}>
              <CheckCircle2 size={14} />
              <span>{tx(UI.threeSteps)}</span>
            </summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {[
                [UI.step1Title, UI.step1Body],
                [UI.step2Title, UI.step2Body],
                [UI.step3Title, UI.step3Body],
              ].map(([title, body], i) => (
                <div key={i} className="p-2 rounded-[var(--radius-s)] bg-[var(--bg-2)] border border-[var(--line)]">
                  <div className="font-bold text-[var(--ink)] mb-1">{tx(title)}</div>
                  <div className="text-[var(--muted)] leading-relaxed">{tx(body)}</div>
                </div>
              ))}
            </div>
            <div className="mt-3 font-bold text-[var(--ink)]">{tx(UI.goodPrompt)}</div>
            <ul className="mt-1 list-disc pl-5 space-y-1 text-[var(--muted)]">
              {[UI.check1, UI.check2, UI.check3, UI.check4, UI.check5, UI.check6].map((c, i) => (
                <li key={i}>{tx(c)}</li>
              ))}
            </ul>
            <p className="mt-2 text-[10px] text-[var(--muted)]">{tx(UI.copyHint)}</p>
          </details>

          {activeTab === '3d' && <TabGuideView guide={GUIDE_3D} prompt={MASTER_AI_CAD_TRAINING_PROMPT} showExamples={false} tx={tx} onOpenExamples={() => setActiveTab('examples')} />}
          {activeTab === '2d' && <TabGuideView guide={GUIDE_2D} prompt={MASTER_2D_CAD_TRAINING_PROMPT} errata={ERRATA_2D_TEXT} showExamples tx={tx} onOpenExamples={() => setActiveTab('examples')} />}
          {activeTab === 'flow' && <TabGuideView guide={GUIDE_FLOW} prompt={MASTER_FLOW_AI_TRAINING_PROMPT} showExamples tx={tx} onOpenExamples={() => setActiveTab('examples')} />}

          {activeTab === 'axioms' && (
            <div className="space-y-3">
              <Section title={tx(UI.whatFor)}>
                <p className="text-[var(--ink)]">{tx(UI.tabAxiomsPurpose)}</p>
              </Section>
              <div className={`${CARD} space-y-2`}>
                <h3 className={H3}>
                  <CheckCircle2 size={14} />
                  <span>{t12(language, 'Core CAD Geometry Axioms', 'Temel CAD Geometri & Yerçekimi Kuralları')}</span>
                </h3>
                <pre className={PRE}>{CAD_COORDINATE_AXIOMS}</pre>
              </div>
              <div className={`${CARD} space-y-2`}>
                <h3 className={H3}>
                  <BookOpen size={14} />
                  <span>{t12(language, 'Image-to-CAD Protocol', 'Görsel Analiz & CAD Ayrıştırma Protokolü')}</span>
                </h3>
                <pre className={PRE}>{IMAGE_VISUAL_DECOMPOSITION_PROTOCOL}</pre>
              </div>
            </div>
          )}

          {activeTab === 'examples' && (
            <div className="space-y-3">
              <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] p-3">
                <GroundingEvalPanel language={language} />
              </div>
              <Section title={tx(UI.whatFor)}>
                <p className="text-[var(--ink)]">{tx(UI.tabExamplesPurpose)}</p>
              </Section>
              <ExampleList examples={GUIDE_3D.examples} tx={tx} />
              <Section title={tx(UI.builtinExemplars)} open={false}>
                {FEW_SHOT_CAD_TRAINING_EXAMPLES.map((ex, i) => (
                  <div key={i} className="space-y-1">
                    <div className="font-bold text-[var(--ink)]">
                      {i + 1}. {ex.prompt}
                    </div>
                    <pre className={`${PRE} max-h-60`}>{JSON.stringify(ex.output, null, 2)}</pre>
                  </div>
                ))}
              </Section>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-2.5 border-t border-[var(--line)] bg-[var(--bg-2)] shrink-0 text-[11px] text-[var(--muted)]">
          <span>{t12(language, 'AluCAD OS · Generative CAD Kernel', 'AluCAD OS · AeGiS Generative In-Context Training System')}</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-[var(--radius-s)] bg-[var(--cyan)] hover:brightness-110 text-[var(--accent-ink)] font-bold transition-all cursor-pointer focus-visible:[box-shadow:var(--focus-ring)]"
          >
            {t12(language, 'Got it & Close', 'Anladım & Kapat')}
          </button>
        </div>
      </div>
    </div>
  );
}
