/**
 * Machine projects: one sentence -> inputs -> calculation -> sized parts.
 *
 * A machine definition owns its inputs, its sizing calculation and its layout.
 * `given` holds only what the user stated; everything else is calculated, so a
 * revision is a new `given` and a full recalculation.
 */

import type { DesignPart } from '@/design-studio/designStore';
import type { Bi } from '../local/localPartBase';
import type { V3 } from '@/design-studio/weldments/chassis/frameKernel';

export type Dim =
  | 'length' | 'mass' | 'flow' | 'speed' | 'angle' | 'pressure' | 'density' | 'volume' | 'power' | 'rpm' | 'viscosity' | 'areaLoad' | 'choice';

export interface ParamDef {
  key: string;
  tr: string;
  en: string;
  dim: Dim;
  /** Unit of the stored value. */
  unit: string;
  /** Stored value = base value (mm, kg, t/h, m/s, deg, bar, t/m3, l, kW, rpm, mPas) x scale. */
  scale?: number;
  min: number;
  max: number;
  /** Words that name it, as a regex source on folded (ASCII, lower-case) text. */
  words: string;
  /** Takes a quantity of its dimension that no word explains. */
  bare?: boolean;
  /** "%20" next to its word is a slope, stored in degrees. */
  percentSlope?: boolean;
  /** Options named in words; `match` is a regex source on folded text, the first hit wins. */
  choices?: { value: number; tr: string; en: string; match: string }[];
}

export interface CalcRow {
  tr: string;
  en: string;
  symbol: string;
  expr: string;
  value: number;
  unit: string;
  source: string;
  /** Present on checks. */
  limit?: number;
  ok?: boolean;
  fix?: Bi;
}

export interface BomLine {
  item: number;
  name: string;
  qty: number;
  size: string;
  material: string;
  /** Total of the line; undefined for bought parts. */
  massKg?: number;
  bought: boolean;
  /** First part of the line; missing for loose items such as bolts. */
  partId?: string;
  /** Workshop instruction for the part drawing and the cutting label. */
  note?: string;
}

export interface MachineDim { view: 'front' | 'plan' | 'side'; a: V3; b: V3; row: number; text?: string }

export interface MachineBuilt {
  title: Bi;
  summary: Bi;
  /** Value used for every parameter, also the calculated ones. */
  values: Record<string, number>;
  calc: CalcRow[];
  parts: DesignPart[];
  bom: BomLine[];
  dims: MachineDim[];
  assumed: Bi[];
  notChecked: Bi;
  standards: string[];
}

export interface MachineDef {
  id: string;
  name: Bi;
  /** On folded text. */
  match: RegExp;
  params: ParamDef[];
  /** Parameters filled by an "a x b" group. */
  chain: string[];
  example: Bi;
  /** Inputs that follow from other words, such as the density of "sand". */
  infer?(text: string, given: Record<string, number>): Record<string, number>;
  build(given: Record<string, number>): MachineBuilt;
}

export interface MachineDesign extends MachineBuilt {
  def: MachineDef;
  given: Record<string, number>;
  /** Texts of the revisions made so far. */
  log: string[];
  massKg: number;
  /** Failed checks and out-of-range inputs. */
  issues: Bi[];
}
