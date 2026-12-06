'use client';

import { useEffect, useState } from 'react';
import { collisionsOf, type SmCollision } from './collisions';
import type { SmModel } from './model';

/**
 * Folded-part collisions of the current model, computed 250 ms after the last edit so drags
 * stay fluid (the check samples the whole part). Results are memoised per model object, so the
 * workspace panel and the 3D view share one computation.
 */
export function useFoldCollisions(model: SmModel | null): SmCollision[] {
  const [state, setState] = useState<{ model: SmModel | null; col: SmCollision[] }>({ model: null, col: [] });
  useEffect(() => {
    if (!model) return;
    const id = window.setTimeout(() => setState({ model, col: collisionsOf(model) }), 250);
    return () => window.clearTimeout(id);
  }, [model]);
  return model && state.model ? state.col : [];
}
