/**
 * Analysis sources: studio parts, imported files and built-in sample parts.
 */

import type { SurfaceMesh } from '@/engines/fea/solid/types';

export interface AnalysisSource {
  id: string;
  name: string;
  /** canonical material id when known */
  materialId?: string;
  origin: 'studio' | 'import' | 'sample' | 'assembly';
  getSurface: () => SurfaceMesh | Promise<SurfaceMesh>;
  /** a whole assembly: one surface per part (each meshed separately, joined by bonded contact) */
  getAssembly?: () => Promise<AssemblyPartSource[]> | AssemblyPartSource[];
}

export interface AssemblyPartSource {
  name: string;
  materialId?: string;
  surface: SurfaceMesh;
}

export async function sampleSources(): Promise<AnalysisSource[]> {
  const s = await import('@/engines/fea/solid/shapes');
  return [
    { id: 'sample:bracket', name: 'L-bracket 80 × 80 × 40 (sample)', origin: 'sample', materialId: 'al-6061-t6', getSurface: () => s.bracketSurface(80, 8, 40, 6) },
    { id: 'sample:lever', name: 'Lever arm, two holes (sample)', origin: 'sample', materialId: 'steel-s355', getSurface: () => s.leverSurface(120, 15, 6, 10) },
    { id: 'sample:plate', name: 'Plate with hole 100 × 60 × 10 (sample)', origin: 'sample', materialId: 'steel-s355', getSurface: () => s.plateWithHoleSurface(100, 60, 10, 10) },
    { id: 'sample:bar', name: 'Bar 200 × 20 × 20 (sample)', origin: 'sample', materialId: 'steel-s355', getSurface: () => s.boxSurface(0, -10, -10, 200, 10, 10) },
  ];
}

/** STL is parsed directly (mm); STEP / IGES / other formats go through the studio importer. */
export async function importFileAsSource(file: File): Promise<AnalysisSource> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  const name = file.name.replace(/\.[^/.]+$/, '');
  if (ext === 'stl') {
    const [{ STLLoader }, { geometryToSurface }] = await Promise.all([
      import('three/examples/jsm/loaders/STLLoader.js'),
      import('./partSurface'),
    ]);
    const geom = new STLLoader().parse(await file.arrayBuffer());
    if (!geom.attributes.position?.count) throw new Error('The STL file contains no triangles.');
    const surface = geometryToSurface(geom);
    geom.dispose();
    return { id: `import:${file.name}:${file.size}`, name, origin: 'import', getSurface: () => surface };
  }
  const [{ loadCADFile }, { useDesignStore }, { partToSurface }] = await Promise.all([
    import('../cadImporter'),
    import('../designStore'),
    import('./partSurface'),
  ]);
  const before = new Set(useDesignStore.getState().parts.map((p) => p.id));
  const res = await loadCADFile(file);
  if (!res.success) throw new Error(res.message);
  const added = useDesignStore.getState().parts.filter((p) => !before.has(p.id));
  if (!added.length) throw new Error('The file was read but produced no solid part.');
  const part = added[0];
  return { id: `studio:${part.id}`, name: part.name || name, origin: 'import', getSurface: () => partToSurface(part) };
}
