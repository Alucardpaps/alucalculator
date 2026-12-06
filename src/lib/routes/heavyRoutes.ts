/**
 * Routes whose page bundle is large (Three.js / OpenCascade / CAD kernels / FEA). Next.js
 * prefetches every <Link> that scrolls into view, which downloaded AND compiled the 3D
 * studio's code on the home page (an ~800 ms main-thread block on a mid-range phone) just
 * because the nav shows a "3D CAD" link. Links to these routes load on click instead.
 */
const HEAVY_PREFIXES = ['/design-studio', '/cad-editor', '/part-modeler', '/part-studio', '/flow', '/fea', '/sketch-pad'];

export function isHeavyRoute(href: string): boolean {
  const path = href.split(/[?#]/)[0];
  return HEAVY_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

/** `prefetch` prop for a <Link>: `false` for heavy routes, Next's default otherwise. */
export function linkPrefetch(href: string): false | undefined {
  return isHeavyRoute(href) ? false : undefined;
}
