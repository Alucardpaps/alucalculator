'use client';

/**
 * AeGiS live work: while a model is generated the raw answer streams into a code pane, and
 * the result is drawn part by part (bottom first) as soon as it is there. Display only: the
 * animation runs after the result exists and never delays the generation itself.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { Code2, Loader2, Shapes } from 'lucide-react';
import * as THREE from 'three';
import { t12 } from '@/locales/t12';
import type { DesignPart } from '@/design-studio/designStore';
import { createRawBaseShapeGeometry } from '@/design-studio/geometryFactory';
import type { FrameSolid, V3 } from '@/design-studio/weldments/chassis/frameKernel';
import { ChassisPreview } from '@/design-studio/weldments/chassis/isoPreview';

const MAX_PARTS = 400;

/** Bounding box of each part in world mm, as an 8-corner solid (bit order x = 1, y = 2, z = 4). */
export function partsToSolids(parts: DesignPart[]): FrameSolid[] {
  const out: FrameSolid[] = [];
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const vol: number[] = [];
  for (const p of parts.slice(0, 4000)) {
    if (p.visible === false) continue;
    let g: THREE.BufferGeometry | null = null;
    try {
      g = createRawBaseShapeGeometry(p);
      g.computeBoundingBox();
      const b = g.boundingBox;
      if (!b || !Number.isFinite(b.min.x) || !Number.isFinite(b.max.x)) continue;
      const deg = Math.PI / 180;
      m.compose(
        new THREE.Vector3(p.position.x, p.position.y, p.position.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rotation.x * deg, p.rotation.y * deg, p.rotation.z * deg)),
        new THREE.Vector3(p.scale?.x ?? 1, p.scale?.y ?? 1, p.scale?.z ?? 1),
      );
      const corners: V3[] = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
        // geometry is in CAD units (10 mm)
        v.set((i & 1 ? b.max.x : b.min.x) * 10, (i & 2 ? b.max.y : b.min.y) * 10, (i & 4 ? b.max.z : b.min.z) * 10).applyMatrix4(m);
        return [v.x, v.y, v.z];
      });
      out.push({ id: p.id, type: p.kind === 'profile' || p.kind === 'box' ? 'plate' : 'member', corners });
      vol.push((b.max.x - b.min.x) * (b.max.y - b.min.y) * (b.max.z - b.min.z) * (p.scale?.x ?? 1) * (p.scale?.y ?? 1) * (p.scale?.z ?? 1));
    } catch {
      /* a part the factory cannot build is left out of the preview */
    } finally {
      // Geometries the factory keeps (imported models) are not ours to dispose
      if (g && !(p.kind === 'imported-model' || p.customGeometry)) g.dispose();
    }
  }
  if (out.length <= MAX_PARTS) return out;
  // Too many to draw: keep the biggest (the structure), drop bolts and small plates
  const keep = new Set(out.map((_, i) => i).sort((a, b) => vol[b] - vol[a]).slice(0, MAX_PARTS));
  return out.filter((_, i) => keep.has(i));
}

export function AegisLiveWork({ code, running, parts, solids, language, title }: {
  code: string;
  running: boolean;
  /** result parts (3D) */
  parts?: DesignPart[] | null;
  /** exact solids when the generator has them (chassis) */
  solids?: FrameSolid[] | null;
  language: string;
  title?: string;
}) {
  const pre = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [code]);
  const shown = useMemo(() => solids ?? (parts?.length ? partsToSolids(parts) : []), [parts, solids]);
  // Replays the build-up for every new result
  const key = useMemo(() => shown.map((s) => s.id).join('|').slice(0, 200) + shown.length, [shown]);
  const lines = code ? code.split('\n').length : 0;
  if (!running && !code && !shown.length) return null;

  return (
    <section
      aria-label={t12(language, 'AeGiS live work', 'AeGiS canlı çalışma')}
      data-testid="aegis-live-work"
      className="grid gap-2 rounded-lg border border-[var(--line)] bg-[var(--bg-1)] p-2 md:grid-cols-2"
    >
      <div className="flex min-h-0 flex-col">
        <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-[var(--alu-dim)]">
          <span className="flex items-center gap-1"><Code2 size={12} className="text-[var(--cyan)]" />{t12(language, 'Code AeGiS is writing', 'AeGiS’in yazdığı kod')}</span>
          <span className="font-mono normal-case tracking-normal">{lines} {t12(language, 'lines', 'satır')} · {code.length} {t12(language, 'chars', 'karakter')}</span>
        </div>
        <pre
          ref={pre}
          data-testid="aegis-live-code"
          className="h-44 overflow-auto whitespace-pre-wrap break-all rounded border border-[var(--line)] bg-[var(--bg-0)] p-2 font-mono text-[10px] leading-snug text-[var(--alu)]"
        >
          {code ? code.slice(-8000) : (running ? t12(language, 'Waiting for the first tokens…', 'İlk satırlar bekleniyor…') : t12(language, 'Calculated design: no AI code (the engines computed it).', 'Hesaplı tasarım: AI kodu yok (motorlar hesapladı).'))}
          {running && <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-[var(--cyan)] align-middle" aria-hidden />}
        </pre>
      </div>
      <div className="flex min-h-0 flex-col">
        <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-[var(--alu-dim)]">
          <span className="flex items-center gap-1"><Shapes size={12} className="text-[var(--cyan)]" />{title ?? t12(language, 'Model taking shape', 'Oluşan model')}</span>
          {shown.length > 0 && <span className="font-mono normal-case tracking-normal">{shown.length} {t12(language, 'parts', 'parça')}{parts && parts.length > MAX_PARTS ? ` / ${parts.length}` : ''}</span>}
        </div>
        <div className="relative h-44 overflow-hidden rounded border border-[var(--line)] bg-[var(--bg-0)] p-1">
          {shown.length > 0 ? (
            <ChassisPreview key={key} solids={shown} label={title ?? 'model'} animate testId="aegis-live-preview" />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-[11px] text-[var(--alu-dim)]">
              <Loader2 size={16} className="animate-spin text-[var(--cyan)]" />
              {t12(language, 'The drawing appears as soon as the answer is complete.', 'Cevap tamamlanınca çizim burada adım adım oluşur.')}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
