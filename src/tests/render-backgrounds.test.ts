import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { BACKGROUNDS, getBackground, pickBackground, type BackgroundStats } from '@/design-studio/rendering/render/backgroundCatalog';
import { heuristicSettings, validateProposal } from '@/design-studio/rendering/realism/qualityPresets';
import {
  generateEnvironmentPixels, environmentUpperIrradiance, environmentRadiance, shadowCatcherAlbedo, getEnvironmentThumbnail,
} from '@/design-studio/rendering/render/studioEnvironment';
import { buildSceneProps } from '@/design-studio/rendering/render/sceneProps';
import type { EnvironmentId } from '@/design-studio/rendering/realism/qualityPresets';

const IDS = BACKGROUNDS.map((b) => b.id) as EnvironmentId[];
const gpu = { tier: 'high' as const, floatTargets: true, software: false };
const stats = (o: Partial<BackgroundStats> = {}): BackgroundStats => ({ materials: [], sizeMm: 500, parts: 5, hasTransparent: false, ...o });
const propose = (render: Record<string, unknown>) => validateProposal({ preset: 'balanced', render }, new Set<string>(), gpu);

describe('background catalog', () => {
  it('has unique ids and the owner-requested set', () => {
    expect(new Set(IDS).size).toBe(IDS.length);
    for (const id of ['day', 'sunset', 'overcast', 'night', 'factory', 'workshop', 'living-room', 'beach', 'showroom', 'cyc-white', 'cyc-grey', 'cyc-black']) {
      expect(IDS.includes(id as EnvironmentId), id).toBe(true);
    }
  });

  it('every id passes validateProposal and unknown ids are dropped', () => {
    for (const id of IDS) expect(propose({ environment: id })?.render.environment, id).toBe(id);
    expect(propose({ environment: 'moonbase' })?.render.environment).toBeUndefined();
  });

  it('pickBackground follows material / size heuristics', () => {
    expect(pickBackground(stats({ materials: ['glass'] })).id).toBe('beach');
    expect(pickBackground(stats({ materials: ['cast-iron'] })).id).toBe('factory');
    expect(pickBackground(stats({ sizeMm: 3000, materials: ['al-brushed'] })).id).toBe('factory');
    expect(pickBackground(stats({ materials: ['ss-polished'] })).id).toBe('showroom');
    expect(pickBackground(stats({ materials: ['chrome'] })).id).toBe('showroom');
    expect(pickBackground(stats({ materials: ['al-brushed'] })).id).toBe('workshop');
    expect(pickBackground(stats({ materials: ['abs'] })).id).toBe('living-room');
    expect(pickBackground(stats()).id).toBe('studio');
  });
});

describe('heuristicSettings / validateProposal background fields', () => {
  it('copies the picked background settings', () => {
    const h = heuristicSettings(stats({ materials: ['chrome'] }), gpu);
    const def = getBackground('showroom');
    expect(h.render.environment).toBe('showroom');
    expect(h.render.backdrop).toBe('environment');
    expect(h.render.props).toBe(true);
    expect(h.render.exposure).toBe(def.exposure);
    expect(h.render.envRotation).toBe(def.rotation);
    expect(h.render.ground).toBe(def.ground);
  });

  it('keeps props booleans, clamps backgroundBlur, accepts ground shadow', () => {
    expect(propose({ props: false })?.render.props).toBe(false);
    expect(propose({ props: true })?.render.props).toBe(true);
    expect(propose({ props: 'yes' })?.render.props).toBeUndefined();
    expect(propose({ backgroundBlur: 5 })?.render.backgroundBlur).toBe(1);
    expect(propose({ backgroundBlur: -2 })?.render.backgroundBlur).toBe(0);
    expect(propose({ backgroundBlur: 0.4 })?.render.backgroundBlur).toBe(0.4);
    expect(propose({ ground: 'shadow' })?.render.ground).toBe('shadow');
  });
});

describe('studio environments', () => {
  it('pixels are finite and non-negative, irradiance positive for every background', () => {
    for (const id of IDS) {
      const { data, width, height } = generateEnvironmentPixels(id, 32);
      expect(width).toBe(64);
      expect(height).toBe(32);
      let ok = true;
      for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i]) || data[i] < 0) { ok = false; break; }
      expect(ok, id).toBe(true);
      for (const c of environmentUpperIrradiance(id)) expect(c, id).toBeGreaterThan(0);
    }
  });

  it('daylight: sun is far brighter than the opposite sky and irradiance is plausible', () => {
    const sun = environmentRadiance('day', -35, 48);
    const sky = environmentRadiance('day', 145, 30);
    expect(sun[1]).toBeGreaterThan(1000 * sky[1]);
    const E = environmentUpperIrradiance('day');
    expect(E[2]).toBeGreaterThan(3);
    expect(E[2]).toBeLessThan(60);
  });

  it('beach: sea below the horizon, sand further down', () => {
    const sea = environmentRadiance('beach', 0, -5);
    expect(sea[2]).toBeGreaterThan(sea[0]);
    const sand = environmentRadiance('beach', 0, -40);
    expect(sand[0]).toBeGreaterThan(sand[2]);
  });

  it('night zenith is very dark; factory is darker between lamps than at a lamp', () => {
    for (const c of environmentRadiance('night', 0, 90)) expect(c).toBeLessThan(0.05);
    // lampGrid([45], 8, ...) gives azimuths -180 + 45 * (i + 0.5), the first at -157.5
    const lamp = environmentRadiance('factory', -157.5, 45);
    const between = environmentRadiance('factory', 0, 90);
    expect(lamp[0]).toBeGreaterThan(10 * between[0]);
  });

  it('shadowCatcherAlbedo stays physical and cyc-white is brighter than cyc-black', () => {
    for (const id of IDS) {
      for (const a of shadowCatcherAlbedo(id)) {
        expect(a, id).toBeGreaterThanOrEqual(0.02);
        expect(a, id).toBeLessThanOrEqual(0.85);
      }
    }
    expect(shadowCatcherAlbedo('cyc-white')[1]).toBeGreaterThan(shadowCatcherAlbedo('cyc-black')[1]);
  });

  it('getEnvironmentThumbnail does not throw without a document', () => {
    for (const id of IDS) expect(typeof getEnvironmentThumbnail(id)).toBe('string');
  });
});

describe('scene props', () => {
  const box = new THREE.Box3(new THREE.Vector3(-4, 0, -2), new THREE.Vector3(4, 4, 2));
  const camera = new THREE.Vector3(12, 10, 14);
  const build = (id: EnvironmentId) => buildSceneProps({ id, box, unitToMm: 10, cameraPosition: camera });
  const meshes = (g: THREE.Object3D) => {
    const out: THREE.Mesh[] = [];
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh); });
    return out;
  };

  it('builds meshes for every background with props and null for studio', () => {
    for (const b of BACKGROUNDS) {
      const p = build(b.id);
      if (b.hasProps) {
        expect(p, b.id).not.toBeNull();
        expect(meshes(p!.group).length, b.id).toBeGreaterThanOrEqual(1);
        expect(() => p!.dispose()).not.toThrow();
      } else {
        expect(p, b.id).toBeNull();
      }
    }
  });

  it('subject rests on the bench / table / plinth and props never cut through it', () => {
    const c = box.getCenter(new THREE.Vector3());
    const shrunk = new THREE.Box3(box.min.clone().sub(c).multiplyScalar(0.99).add(c), box.max.clone().sub(c).multiplyScalar(0.99).add(c));
    for (const id of ['workshop', 'living-room', 'showroom'] as EnvironmentId[]) {
      const p = build(id)!;
      p.group.updateMatrixWorld(true);
      const ray = new THREE.Raycaster(new THREE.Vector3(0, 50, 0), new THREE.Vector3(0, -1, 0));
      const hits = ray.intersectObjects(p.group.children, true);
      expect(hits.length, id).toBeGreaterThan(0);
      expect(Math.abs(hits[0].point.y), id).toBeLessThan(1e-6);
      // the set is rotated, so test in its local frame: sample the shrunk subject box and require
      // that no sample point lies inside any prop mesh (world AABBs of rotated slabs overestimate)
      const inv = p.group.matrixWorld.clone().invert();
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) for (let k = 0; k <= 4; k++) {
        pts.push(new THREE.Vector3(
          shrunk.min.x + ((shrunk.max.x - shrunk.min.x) * i) / 4,
          shrunk.min.y + ((shrunk.max.y - shrunk.min.y) * j) / 4,
          shrunk.min.z + ((shrunk.max.z - shrunk.min.z) * k) / 4,
        ).applyMatrix4(inv));
      }
      for (const m of meshes(p.group)) {
        m.geometry.computeBoundingBox();
        const lb = m.geometry.boundingBox!.clone().applyMatrix4(m.matrix);
        for (const pt of pts) expect(lb.containsPoint(pt), `${id} prop mesh contains a subject point`).toBe(false);
      }
      p.dispose();
    }
  });

  it('factory columns stay clear of the subject', () => {
    const p = build('factory')!;
    p.group.updateMatrixWorld(true);
    const R = box.getBoundingSphere(new THREE.Sphere()).radius;
    const c = box.getCenter(new THREE.Vector3());
    let columns = 0;
    for (const m of meshes(p.group)) {
      const par = (m.geometry as THREE.BoxGeometry).parameters;
      if (!par || Math.abs(par.height - 800) > 1e-6 || Math.abs(par.width - 30) > 1e-6) continue;
      columns++;
      const bb = new THREE.Box3().setFromObject(m);
      const dx = Math.max(bb.min.x - c.x, 0, c.x - bb.max.x);
      const dz = Math.max(bb.min.z - c.z, 0, c.z - bb.max.z);
      expect(Math.hypot(dx, dz)).toBeGreaterThan(R);
    }
    expect(columns).toBeGreaterThan(0);
    p.dispose();
  });

  it('turns the set so its back faces away from the camera', () => {
    const d = camera.clone().sub(box.getCenter(new THREE.Vector3()));
    d.y = 0;
    d.normalize();
    for (const b of BACKGROUNDS.filter((x) => x.hasProps)) {
      const p = build(b.id)!;
      const dir = new THREE.Vector3(0, 0, 1).applyQuaternion(p.group.quaternion);
      expect(dir.dot(d), b.id).toBeGreaterThan(0.99);
      p.dispose();
    }
  });
});
