import { createContext, useContext, type RefObject } from 'react';
import type * as THREE from 'three';
import type { XRStore } from '@react-three/xr';
import type { ModelTransform } from './xrMath';

export interface XrSceneRefs {
  store: XRStore;
  /** XROrigin (the player's feet). Teleport / snap turn move this group. */
  originRef: RefObject<THREE.Group | null>;
  /** Group whose local frame is the studio scene (scene units, 1 = 10 mm). */
  sceneRef: RefObject<THREE.Group | null>;
  /** Current model transform (scale mode), kept in a ref so controllers read it without re-rendering. */
  xformRef: RefObject<ModelTransform>;
  /** Rendered part meshes by part id (selection label, bounds). */
  partMeshes: Map<string, THREE.Mesh>;
  language: string;
  emulated: boolean;
}

export const XrSceneContext = createContext<XrSceneRefs | null>(null);

export function useXrScene(): XrSceneRefs {
  const c = useContext(XrSceneContext);
  if (!c) throw new Error('XrSceneContext missing');
  return c;
}
