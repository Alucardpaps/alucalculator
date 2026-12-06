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
  /** Passthrough mixed reality (immersive-ar) is available on this device. */
  arSupported: boolean;
  /**
   * Switches between full VR and passthrough MR. A WebXR session cannot change its mode, so this ends
   * the session and requests the other one; the React tree and every store stay mounted, so the
   * user's work and the VR UI state survive the switch.
   */
  switchMode: (mode: 'immersive-vr' | 'immersive-ar') => void;
}

export const XrSceneContext = createContext<XrSceneRefs | null>(null);

export function useXrScene(): XrSceneRefs {
  const c = useContext(XrSceneContext);
  if (!c) throw new Error('XrSceneContext missing');
  return c;
}
