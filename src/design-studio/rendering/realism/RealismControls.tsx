'use client';
/** Compact realism toolbar for the 3D viewport: live realistic toggle, quality, tuning popover, Render. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles, SlidersHorizontal, Camera } from 'lucide-react';
import { useDesignStore } from '@/design-studio/designStore';
import { useI18nStore } from '@/store/i18nStore';
import { t12, t12f } from '@/locales/t12';
import { useRealism } from './realismStore';
import { detectGpu, shortGpuName } from './gpuInfo';
import { applyProposal, heuristicSettings, type QualityPresetId, type SceneStats, type EnvironmentId } from './qualityPresets';
import { getRenderSource, sceneStatsFromSource } from '../render/renderSceneSource';
import { BACKGROUNDS } from '../render/backgroundCatalog';
import { proposeRenderSettings, type AiSettingsResult } from './aiRenderSettings';

const BTN =
  'inline-flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] px-1.5 py-1 text-[11px] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--cyan)]';
const SELECT =
  'rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px] text-[var(--ink)] outline-none focus-visible:border-[var(--cyan)]';

export function RealismControls({ target }: { target: 'assembly' | 'part' }) {
  const { language } = useI18nStore();
  const preset = useRealism((s) => s.preset);
  const live = useRealism((s) => s.live);
  const environment = useRealism((s) => s.render.environment);
  const setPreset = useRealism((s) => s.setPreset);
  const setLive = useRealism((s) => s.setLive);
  const setRender = useRealism((s) => s.setRender);
  const openRender = useRealism((s) => s.openRender);
  const ensureInitialised = useRealism((s) => s.ensureInitialised);

  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);

  useEffect(() => { ensureInitialised(); }, [ensureInitialised]);

  // The toolbar sits at the bottom of the viewport inside an overflow-hidden region, so the
  // popover is portalled to <body> with fixed coordinates: it opens towards the side with more
  // room (upward from the bottom bar), is capped to the window height and scrolls inside.
  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const place = () => {
      const btn = wrapRef.current?.getBoundingClientRect();
      if (!btn) return;
      const margin = 8, width = 256;
      const below = window.innerHeight - btn.bottom - margin;
      const above = btn.top - margin;
      const left = Math.max(margin, Math.min(btn.left, window.innerWidth - width - margin));
      if (above > below) setPos({ left, bottom: window.innerHeight - btn.top + 4, maxHeight: Math.max(120, above - 4) });
      else setPos({ left, top: btn.bottom + 4, maxHeight: Math.max(120, below - 4) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (wrapRef.current?.contains(t) || popRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const presets: { id: QualityPresetId; en: string; tr: string }[] = [
    { id: 'draft', en: 'Draft', tr: 'Taslak' },
    { id: 'balanced', en: 'Balanced', tr: 'Dengeli' },
    { id: 'high', en: 'High', tr: 'Yüksek' },
    { id: 'ultra', en: 'Ultra', tr: 'Ultra' },
  ];
  // every render background also lights the live preview (same procedural environment)
  const envs = BACKGROUNDS.map((b) => ({ id: b.id, en: b.name, tr: b.nameTr }));

  const gpu = open ? detectGpu() : null;

  const aiBest = async () => {
    setBusy(true);
    setMsg('');
    try {
      const gpuInfo = detectGpu();
      const src = getRenderSource(target);
      const stats: SceneStats = (src ? sceneStatsFromSource(src) : null) ?? { parts: 0, triangles: 0, sizeMm: 0, materials: [], hasTransparent: false };
      const parts = target === 'assembly'
        ? useDesignStore.getState().parts.filter((p) => p.visible).map((p) => ({ id: p.id, name: p.name, kind: p.kind, materialId: p.appearance?.materialId ?? 'auto', family: null }))
        : [];
      let res: AiSettingsResult;
      try {
        res = await proposeRenderSettings(stats, gpuInfo, parts);
      } catch {
        res = { proposal: heuristicSettings(stats, gpuInfo), fallbackReason: 'error' };
      }
      const cur = useRealism.getState();
      cur.replace(applyProposal({ preset: cur.preset, live: cur.live, render: cur.render }, res.proposal));
      const name = res.proposal.preset;
      let text: string;
      if (!res.fallbackReason) text = t12f(language, 'Applied {preset} (AI)', '{preset} uygulandı (YZ)', { preset: name });
      else if (res.fallbackReason === 'invalid') text = t12f(language, 'Applied {preset} (heuristic — AI answer unusable)', '{preset} uygulandı (sezgisel — YZ yanıtı kullanılamadı)', { preset: name });
      else text = t12f(language, 'Applied {preset} (heuristic — AI not connected)', '{preset} uygulandı (sezgisel — YZ bağlı değil)', { preset: name });
      const n = res.proposal.materials.length;
      if (n > 0) text += ' · ' + t12f(language, '{n} material suggestions available in Render', 'Render içinde {n} malzeme önerisi var', { n });
      setMsg(text);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap max-sm:flex-nowrap items-center gap-1 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-1">
      <button
        type="button"
        data-testid="realism-toggle"
        aria-pressed={live.enabled}
        onClick={() => setLive({ enabled: !live.enabled })}
        className={`${BTN} ${live.enabled ? 'border-[var(--cyan)] text-[var(--cyan)]' : ''}`}
      >
        <Sparkles size={12} aria-hidden />
        {/* phones: icons only, so the view bar stays one row */}
        <span className="hidden sm:inline">{t12(language, 'Realistic', 'Gerçekçi')}</span>
      </button>

      <select
        data-testid="realism-preset"
        aria-label={t12(language, 'Quality preset', 'Kalite ön ayarı')}
        className={SELECT}
        value={preset}
        onChange={(e) => setPreset(e.target.value as QualityPresetId)}
      >
        {presets.map((p) => <option key={p.id} value={p.id}>{t12(language, p.en, p.tr)}</option>)}
      </select>

      <div ref={wrapRef} className="relative">
        <button
          type="button"
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={t12(language, 'Realism settings', 'Gerçekçilik ayarları')}
          title={t12(language, 'Realism settings', 'Gerçekçilik ayarları')}
          onClick={() => setOpen((v) => !v)}
          className={`${BTN} ${open ? 'border-[var(--cyan)] text-[var(--cyan)]' : ''}`}
        >
          <SlidersHorizontal size={12} aria-hidden />
        </button>
        {open && pos && createPortal(
          <div
            ref={popRef}
            role="dialog"
            data-testid="realism-settings-popover"
            aria-label={t12(language, 'Realism settings', 'Gerçekçilik ayarları')}
            style={{ position: 'fixed', left: pos.left, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight }}
            className="z-[900] flex w-64 flex-col gap-1.5 overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-2 text-[11px] text-[var(--ink)] shadow-lg"
          >
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={live.ssao} onChange={(e) => setLive({ ssao: e.target.checked })} />
              {t12(language, 'Ambient occlusion (SSAO)', 'Ortam gölgelemesi (SSAO)')}
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={live.contactShadows} onChange={(e) => setLive({ contactShadows: e.target.checked })} />
              {t12(language, 'Contact shadows', 'Temas gölgeleri')}
            </label>
            <label className="flex items-center justify-between gap-2">
              <span className="text-[var(--muted)]">{t12(language, 'Environment', 'Ortam')}</span>
              <select className={SELECT} value={environment} onChange={(e) => setRender({ environment: e.target.value as EnvironmentId })}>
                {envs.map((x) => <option key={x.id} value={x.id}>{t12(language, x.en, x.tr)}</option>)}
              </select>
            </label>
            <label className="flex items-center justify-between gap-2">
              <span className="text-[var(--muted)]">{t12(language, 'Reflections', 'Yansımalar')}</span>
              <input type="range" min={0.1} max={3} step={0.1} value={live.envIntensity} onChange={(e) => setLive({ envIntensity: Number(e.target.value) })} className="w-28" />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span className="text-[var(--muted)]">{t12(language, 'Exposure', 'Pozlama')}</span>
              <input type="range" min={0.2} max={3} step={0.05} value={live.exposure} onChange={(e) => setLive({ exposure: Number(e.target.value) })} className="w-28" />
            </label>
            {gpu && (
              <p className="text-[10px] text-[var(--muted)]">
                {t12f(language, 'GPU: {name} · tier {tier}', 'GPU: {name} · seviye {tier}', { name: shortGpuName(gpu.renderer), tier: gpu.tier })}
              </p>
            )}
            <button type="button" className={`${BTN} justify-center`} disabled={busy} onClick={aiBest}>
              {busy ? t12(language, 'Working…', 'Çalışıyor…') : t12(language, 'AI best settings', 'YZ en iyi ayarlar')}
            </button>
            {msg && <p role="status" className="text-[10px] text-[var(--muted)]">{msg}</p>}
          </div>
        , document.body)}
      </div>

      <button
        type="button"
        data-testid="render-open"
        onClick={() => openRender(target)}
        className="inline-flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--cyan)] bg-[var(--cyan)] px-2 py-1 text-[11px] font-semibold text-[var(--accent-ink)] hover:opacity-90 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--cyan)]"
      >
        <Camera size={12} aria-hidden />
        <span className="hidden sm:inline">{t12(language, 'Render', 'Render')}</span>
      </button>
    </div>
  );
}
