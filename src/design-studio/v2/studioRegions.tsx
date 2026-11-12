'use client';

/**
 * Shared regions of the 3D studio shell. The shell owns three DOM slots (ribbon tool strip,
 * left tree region, right inspector region); a hosted workspace (Part Studio, Weld Studio, the
 * sheet-metal workspace, Freeform, Drawing) renders its tree / tools / inspector into them with
 * <Region>, so switching modes changes the content of the regions, never their position. Outside
 * the shell (standalone pages) there is no provider and <Region> renders its children in place.
 */

import React, { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';

export interface StudioRegionEls {
  left: HTMLElement | null;
  ribbon: HTMLElement | null;
  right: HTMLElement | null;
}

export const StudioRegionsContext = createContext<StudioRegionEls | null>(null);

/** null when the workspace runs standalone (not hosted by the studio shell). */
export function useStudioRegions(): StudioRegionEls | null {
  return useContext(StudioRegionsContext);
}

export function Region({ region, children }: { region: keyof StudioRegionEls; children: React.ReactNode }) {
  const regions = useContext(StudioRegionsContext);
  if (!regions) return <>{children}</>;
  const el = regions[region];
  return el ? createPortal(children, el) : null;
}

/**
 * A block that lives in a shell region when hosted and in its own place otherwise:
 * `className` is the standalone styling, `hostedClassName` the one inside the region.
 */
export function Slot({
  region,
  className,
  hostedClassName,
  testId,
  children,
}: {
  region: keyof StudioRegionEls;
  className: string;
  hostedClassName: string;
  testId?: string;
  children: React.ReactNode;
}) {
  const regions = useContext(StudioRegionsContext);
  if (!regions) return <div className={className} data-testid={testId}>{children}</div>;
  const el = regions[region];
  return el ? createPortal(<div className={hostedClassName} data-testid={testId}>{children}</div>, el) : null;
}
