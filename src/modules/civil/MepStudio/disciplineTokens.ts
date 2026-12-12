import type { Discipline } from './engine/types';

/** Theme token per discipline (series colours for the 3D view, legend and cards). */
export const DISCIPLINE_TOKEN: Record<Discipline, string> = {
  ventilation: '--cyan',
  thermal: '--warn',
  plumbing: '--ok',
  electrical: '--std',
  fire: '--bad',
  coordination: '--alu',
};
