/**
 * AeGiS grounding set — curated, versioned request → correct plan → expected key
 * results, per domain, Turkish and English. Used two ways:
 *   1. few-shot examples for the planner (retrieved like capabilities);
 *   2. the offline evaluation suite (src/tests/aegisEval.test.ts) and the opt-in
 *      live-provider eval (src/tests/aegisEvalLive.test.ts).
 *
 * Expected numbers are *ranges* checked against the engine output — they guard the
 * wiring (right engine, right args), not the formulas, which have their own tests.
 * Bump GROUNDING_VERSION whenever an example changes.
 */

import { tokenize } from '../capabilities/text';
import type { PlanStep } from '../tools/executor';

export const GROUNDING_VERSION = '2026.11.29-2';

export interface GroundingExample {
  id: string;
  domain: 'shaft' | 'cylinder' | 'bearing' | 'gear' | 'bolt' | 'beam' | 'spring' | 'drive' | 'weld' | 'fluid' | 'thermal' | 'vibration' | 'sheet' | 'tolerance' | 'cad2d' | 'cad3d' | 'flow' | 'fea' | 'arch' | 'nav';
  lang: 'tr' | 'en';
  request: string;
  plan: PlanStep[];
  /** args that must be bound exactly (subset of plan[0].args) */
  mustArgs?: Record<string, unknown>;
  /** equivalent engines that are also correct, with their own arg names */
  alts?: Array<{ tool: string; mustArgs?: Record<string, unknown>; expect?: Record<string, [number, number]> }>;
  /** expected facts after execution: key → [min, max] */
  expect?: Record<string, [number, number]>;
}

export const GROUNDING_EXAMPLES: GroundingExample[] = [
  // ── shaft ──
  { id: 'shaft-tr-1', domain: 'shaft', lang: 'tr', request: '1450 d/dk, 120 Nm tork için mil tasarla, Ø40 rulman, 2 kN radyal yük', plan: [{ tool: 'engine:shaft', args: { rpm: 1450, T: 120, d: 40, F: 2000 } }], mustArgs: { rpm: 1450, T: 120, d: 40, F: 2000 }, expect: { 'shaft.min_sf': [0.5, 50] } },
  { id: 'shaft-en-1', domain: 'shaft', lang: 'en', request: 'Check a 35 mm shaft carrying 5.5 kW at 960 rpm with a 1500 N radial load, length 250 mm', plan: [{ tool: 'engine:shaft', args: { d: 35, P: 5.5, rpm: 960, F: 1500, L: 250 } }], mustArgs: { d: 35, P: 5.5, rpm: 960, F: 1500, L: 250 }, expect: { 'shaft.torque': [54, 55.5] } },
  { id: 'shaft-tr-2', domain: 'shaft', lang: 'tr', request: '42CrMo4 malzemeden 300 mm boyunda mil, tork 400 N·m, çapı 50 mm, emniyet katsayısı yeterli mi?', plan: [{ tool: 'engine:shaft', args: { material: '42crmo4', L: 300, T: 400, d: 50 } }], mustArgs: { L: 300, T: 400, d: 50 }, alts: [{ tool: 'flow:mech-din743-shaft', mustArgs: { T: 400, d: 50 } }] },
  { id: 'shaft-fea-tr', domain: 'fea', lang: 'tr', request: 'Ø45 mil 250 Nm tork, 3 kN yük — hesapla ve FEA analizine gönder', plan: [{ tool: 'engine:shaft', args: { d: 45, T: 250, F: 3000 } }, { tool: 'fea:structural', args: {} }], mustArgs: { d: 45, T: 250, F: 3000 } },
  // ── cylinder ──
  { id: 'cyl-tr-1', domain: 'cylinder', lang: 'tr', request: '160 bar, Ø80 piston, Ø45 mil, 600 mm strok hidrolik silindir', plan: [{ tool: 'engine:cylinder', args: { p: 16, D: 80, d: 45, stroke: 600 } }], mustArgs: { p: 16, D: 80, d: 45, stroke: 600 }, expect: { 'cylinder.push_force': [70000, 82000] } },
  { id: 'cyl-en-1', domain: 'cylinder', lang: 'en', request: 'Hydraulic cylinder bore 63 mm rod 36 mm stroke 400 mm at 100 bar — push force and buckling?', plan: [{ tool: 'engine:cylinder', args: { D: 63, d: 36, stroke: 400, p: 10 } }], mustArgs: { D: 63, d: 36, stroke: 400, p: 10 }, expect: { 'cylinder.push_force': [28000, 32000] } },
  { id: 'cyl-tr-2', domain: 'cylinder', lang: 'tr', request: 'pnömatik silindir 6 bar Ø50 piston 200 mm strok itme kuvveti', plan: [{ tool: 'engine:cylinder', args: { medium: 'pneumatic', p: 0.6, D: 50, stroke: 200 } }], mustArgs: { p: 0.6, D: 50, stroke: 200 } },
  // ── bearing ──
  { id: 'brg-tr-1', domain: 'bearing', lang: 'tr', request: 'rulman ömrü hesapla: radyal yük 4 kN, eksenel 800 N, 1500 d/dk', plan: [{ tool: 'flow:mech-bearing-life', args: { Fr: 4000, Fa: 800, rpm: 1500 } }], mustArgs: { Fr: 4000, Fa: 800, rpm: 1500 }, alts: [{ tool: 'flow:mech-iso281-bearing', mustArgs: { Fr: 4000, Fa: 800, rpm: 1500 } }, { tool: 'calc:bearings', mustArgs: { Fr: 4000, Fa: 800, rpm: 1500 } }] },
  { id: 'brg-en-1', domain: 'bearing', lang: 'en', request: 'Bearing L10h life for Fr 2500 N, Fa 300 N at 3000 rpm', plan: [{ tool: 'flow:mech-bearing-life', args: { Fr: 2500, Fa: 300, rpm: 3000 } }], mustArgs: { Fr: 2500, Fa: 300, rpm: 3000 }, alts: [{ tool: 'flow:mech-iso281-bearing', mustArgs: { Fr: 2500, Fa: 300, rpm: 3000 } }, { tool: 'calc:bearings', mustArgs: { Fr: 2500, Fa: 300, rpm: 3000 } }] },
  // ── gears ──
  { id: 'gear-tr-1', domain: 'gear', lang: 'tr', request: 'düz dişli modül 3, 20 ve 60 diş, 200 Nm tork, 1450 d/dk mukavemet', plan: [{ tool: 'flow:mech-gear-spur', args: { module_mm: 3, torque_nm: 200, rpm: 1450 } }], mustArgs: { torque_nm: 200, rpm: 1450 }, alts: [{ tool: 'calc:gear-spur', mustArgs: { T: 200, n: 1450 } }] },
  { id: 'gear-en-1', domain: 'gear', lang: 'en', request: 'Spur gear pair module 2, face width 25 mm, 80 N·m input torque', plan: [{ tool: 'flow:mech-gear-spur', args: { module_mm: 2, face_width_mm: 25, torque_nm: 80 } }], mustArgs: { torque_nm: 80 }, alts: [{ tool: 'calc:gear-spur', mustArgs: { T: 80 } }] },
  // ── power/torque ──
  { id: 'pt-tr-1', domain: 'drive', lang: 'tr', request: '7,5 kW motor 1450 d/dk torku nedir', plan: [{ tool: 'flow:mech-power-torque', args: { power_kw: 7.5, rpm: 1450 } }], mustArgs: { power_kw: 7.5, rpm: 1450 }, expect: { 'mech-power-torque.torque_nm': [49, 50] }, alts: [{ tool: 'calc:torque_calculation', mustArgs: { P: 7.5, n: 1450 }, expect: {} }] },
  { id: 'pt-en-1', domain: 'drive', lang: 'en', request: 'torque from 15 kW at 980 rpm', plan: [{ tool: 'flow:mech-power-torque', args: { power_kw: 15, rpm: 980 } }], mustArgs: { power_kw: 15, rpm: 980 }, expect: { 'mech-power-torque.torque_nm': [145, 148] }, alts: [{ tool: 'calc:torque_calculation', mustArgs: { P: 15, n: 980 }, expect: {} }] },
  // ── belts & chains ──
  { id: 'belt-tr-1', domain: 'drive', lang: 'tr', request: 'V kayış kasnak Ø100 ve Ø250, 5 kW 1450 d/dk, eksen mesafesi 500 mm', plan: [{ tool: 'flow:mech-belt-drive', args: { d1: 100, d2: 250, power_kw: 5, rpm: 1450, C: 500 } }], mustArgs: { power_kw: 5, rpm: 1450 }, alts: [{ tool: 'calc:belt-drive', mustArgs: { power: 5, rpm1: 1450 } }] },
  { id: 'chain-en-1', domain: 'drive', lang: 'en', request: 'roller chain drive ISO 606, 4 kW at 720 rpm, centre distance 600 mm', plan: [{ tool: 'flow:mech-chain-drive', args: { power_kw: 4, rpm: 720, C: 600 } }], mustArgs: { power_kw: 4, rpm: 720, C: 600 }, alts: [{ tool: 'calc:chain-drive', mustArgs: { power: 4, rpm1: 720, centerDist: 600 } }] },
  // ── bolts ──
  { id: 'bolt-tr-1', domain: 'bolt', lang: 'tr', request: 'M12 cıvata 8.8 sınıfı 25 kN çekme yükü gerilme ve emniyet', plan: [{ tool: 'calc:bolt-stress', args: { diameter: 12, load: 25 } }], mustArgs: { diameter: 12, load: 25 } },
  { id: 'bolt-en-1', domain: 'bolt', lang: 'en', request: 'bolt tensile stress M16 under 40 kN axial load', plan: [{ tool: 'calc:bolt-stress', args: { diameter: 16, load: 40 } }], mustArgs: { diameter: 16, load: 40 } },
  // ── beams & columns ──
  { id: 'beam-tr-1', domain: 'beam', lang: 'tr', request: 'basit mesnetli kiriş 2000 mm açıklık ortada 5 kN yük sehim', plan: [{ tool: 'flow:mech-beam-deflection', args: { L: 2000, P: 5000 } }], mustArgs: { L: 2000, P: 5000 }, alts: [{ tool: 'calc:beam-deflection', mustArgs: { length: 2000, load: 5000 } }] },
  { id: 'col-en-1', domain: 'beam', lang: 'en', request: 'column buckling check, length 3000 mm, axial load 120 kN', plan: [{ tool: 'flow:mech-column-buckling', args: { L: 3000, P: 120000 } }], mustArgs: { L: 3000, P: 120000 }, alts: [{ tool: 'calc:column-buckling', mustArgs: { length: 3000, axialLoad: 120 } }] },
  // ── springs ──
  { id: 'spring-tr-1', domain: 'spring', lang: 'tr', request: 'basma yayı tel çapı 4 mm, ortalama çap 30 mm, 300 N kuvvet', plan: [{ tool: 'flow:mech-spring-design', args: { d: 4, D: 30, F: 300 } }], mustArgs: { F: 300 }, alts: [{ tool: 'calc:spring-design', mustArgs: { F: 300 } }, { tool: 'flow:mech-en13906-spring', mustArgs: { F2: 300, d: 4, Dm: 30 } }] },
  // ── welds ──
  { id: 'weld-en-1', domain: 'weld', lang: 'en', request: 'fillet weld 150 mm long, 6 mm leg, carrying 40 kN', plan: [{ tool: 'flow:mech-weld-joint', args: { L: 150, z: 6, F: 40000 } }], mustArgs: { F: 40000 }, alts: [{ tool: 'calc:welding-fillet', mustArgs: { F: 40000, L: 150 } }] },
  // ── torsion ──
  { id: 'tors-tr-1', domain: 'shaft', lang: 'tr', request: 'Ø30 mil burulma gerilmesi 150 Nm tork 500 mm boy', plan: [{ tool: 'flow:mech-torsion', args: { D: 30, T: 150, L: 500 } }], mustArgs: { T: 150, L: 500 } },
  // ── thermal / vibration ──
  { id: 'heat-en-1', domain: 'thermal', lang: 'en', request: 'conduction heat flow through a 10 mm aluminium wall, 85 °C to 25 °C', plan: [{ tool: 'flow:phys-heat-transfer', args: { thickness_mm: 10, temp_hot: 85, temp_cold: 25 } }], mustArgs: { thickness_mm: 10 } },
  { id: 'vib-tr-1', domain: 'vibration', lang: 'tr', request: '25 kg kütle yay sistemi doğal frekans titreşim', plan: [{ tool: 'flow:phys-vibration-sdof', args: { mass: 25 } }], mustArgs: { mass: 25 } },
  // ── sheet metal / tolerances ──
  { id: 'sheet-tr-1', domain: 'sheet', lang: 'tr', request: '2 mm sac 90 derece büküm açınım boyu, iç radyus 2 mm', plan: [{ tool: 'flow:mech-sheet-metal', args: { thickness: 2, radius: 2 } }], mustArgs: { thickness: 2 } },
  { id: 'fit-en-1', domain: 'tolerance', lang: 'en', request: 'ISO 286 fit H7/g6 at 50 mm nominal size — clearance?', plan: [{ tool: 'flow:mech-fit-tolerance', args: { nominalSize: 50 } }], mustArgs: { nominalSize: 50 }, alts: [{ tool: 'flow:mech-iso286-fit', mustArgs: { nominal: 50 } }] },
  // ── generators (LLM plans, engine draws) ──
  { id: 'cad3d-tr-1', domain: 'cad3d', lang: 'tr', request: '4 delikli 120x80 mm 10 mm kalınlıkta flanş modelle', plan: [{ tool: 'generator:text-to-cad-3d', args: { prompt: '4 delikli 120x80 mm 10 mm kalınlıkta flanş modelle' } }] },
  { id: 'cad3d-en-1', domain: 'cad3d', lang: 'en', request: 'generate a 3D L bracket with two M8 holes', plan: [{ tool: 'generator:text-to-cad-3d', args: { prompt: 'generate a 3D L bracket with two M8 holes' } }] },
  { id: 'cad2d-tr-1', domain: 'cad2d', lang: 'tr', request: 'DXF teknik resim çiz: 200x100 plaka ortada Ø20 delik', plan: [{ tool: 'generator:text-to-cad-2d', args: { prompt: 'DXF teknik resim çiz: 200x100 plaka ortada Ø20 delik' } }] },
  { id: 'arch-tr-1', domain: 'arch', lang: 'tr', request: '3+1 apartman dairesi kat planı çiz, salon mutfak banyo', plan: [{ tool: 'generator:arch-plan', args: { prompt: '3+1 apartman dairesi kat planı çiz, salon mutfak banyo' } }] },
  { id: 'arch-en-1', domain: 'arch', lang: 'en', request: 'draw a floor plan for a two bedroom apartment with kitchen and bathroom', plan: [{ tool: 'generator:arch-plan', args: { prompt: 'draw a floor plan for a two bedroom apartment with kitchen and bathroom' } }] },
  { id: 'flow-tr-1', domain: 'flow', lang: 'tr', request: 'motor gücünden dişli ve rulman ömrüne hesap akışı kur', plan: [{ tool: 'generator:text-to-flow', args: { prompt: 'motor gücünden dişli ve rulman ömrüne hesap akışı kur' } }] },
  // ── navigation ──
  { id: 'nav-tr-1', domain: 'nav', lang: 'tr', request: 'kama hesabı sayfasını aç', plan: [{ tool: 'tool:keyway-connection', args: {} }] },
  { id: 'nav-en-1', domain: 'nav', lang: 'en', request: 'open the o-ring groove designer', plan: [{ tool: 'tool:o-ring', args: {} }] },
  { id: 'nav-tr-2', domain: 'nav', lang: 'tr', request: 'tel halat seçimi', plan: [{ tool: 'tool:wire-rope', args: {} }], alts: [{ tool: 'engine:wire-rope' }] },
  { id: 'fea-en-1', domain: 'fea', lang: 'en', request: 'run a transient thermal FEA on my part', plan: [{ tool: 'fea:thermal-transient', args: {} }] },
];

// ── retrieval of few-shot examples (token overlap, deterministic) ─────────────
let exTokens: Array<{ ex: GroundingExample; toks: Set<string> }> | null = null;

export function retrieveExamples(query: string, k = 2): GroundingExample[] {
  if (!exTokens) exTokens = GROUNDING_EXAMPLES.map((ex) => ({ ex, toks: new Set(tokenize(ex.request)) }));
  const q = new Set(tokenize(query));
  return exTokens
    .map(({ ex, toks }) => {
      let s = 0;
      for (const t of q) if (toks.has(t)) s++;
      return { ex, s: s / Math.sqrt(toks.size + 1) };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.ex.id.localeCompare(b.ex.id))
    .slice(0, k)
    .map((x) => x.ex);
}

/**
 * Held-out set — written after the router was tuned on GROUNDING_EXAMPLES and never
 * tuned against. Its accuracy is the honest generalisation number. Not used as few-shot.
 */
export const GROUNDING_HOLDOUT: GroundingExample[] = [
  { id: 'ho-shaft-en', domain: 'shaft', lang: 'en', request: 'size a gearbox output shaft: 11 kW, 300 rpm, 4 kN gear load, 60 mm bearings', plan: [{ tool: 'engine:shaft', args: { P: 11, rpm: 300, F: 4000, d: 60 } }], mustArgs: { P: 11, rpm: 300, F: 4000, d: 60 }, alts: [{ tool: 'flow:mech-din743-shaft', mustArgs: { d: 60 } }] },
  { id: 'ho-shaft-tr', domain: 'shaft', lang: 'tr', request: 'mil hesabı yap: güç 3 kW, devir 1000 d/dk, yatak çapı 30 mm, boy 220 mm', plan: [{ tool: 'engine:shaft', args: { P: 3, rpm: 1000, d: 30, L: 220 } }], mustArgs: { P: 3, rpm: 1000, d: 30, L: 220 } },
  { id: 'ho-cyl-tr', domain: 'cylinder', lang: 'tr', request: 'hidrolik silindir 200 bar Ø100 piston Ø56 mil 800 mm strok burkulma kontrolü', plan: [{ tool: 'engine:cylinder', args: { p: 20, D: 100, d: 56, stroke: 800 } }], mustArgs: { p: 20, D: 100, d: 56, stroke: 800 } },
  { id: 'ho-cyl-en', domain: 'cylinder', lang: 'en', request: 'what force does a 125 mm bore cylinder give at 210 bar', plan: [{ tool: 'engine:cylinder', args: { D: 125, p: 21 } }], mustArgs: { D: 125, p: 21 }, alts: [{ tool: 'flow:mech-hydraulic-cylinder', mustArgs: { P: 21 } }] },
  { id: 'ho-brg-tr', domain: 'bearing', lang: 'tr', request: '6205 rulman 2 kN radyal yükte 2900 d/dk kaç saat dayanır', plan: [{ tool: 'flow:mech-iso281-bearing', args: { Fr: 2000, rpm: 2900 } }], mustArgs: { Fr: 2000, rpm: 2900 }, alts: [{ tool: 'flow:mech-bearing-life', mustArgs: { Fr: 2000, rpm: 2900 } }, { tool: 'calc:bearings', mustArgs: { Fr: 2000, rpm: 2900 } }] },
  { id: 'ho-gear-en', domain: 'gear', lang: 'en', request: 'helical gear pair module 2.5 helix 15° torque 120 N·m', plan: [{ tool: 'flow:mech-gear-helical', args: { module_mm: 2.5, helix_angle_deg: 15, torque_nm: 120 } }], mustArgs: { torque_nm: 120 }, alts: [{ tool: 'calc:gear-spur', mustArgs: { T: 120 } }] },
  { id: 'ho-bolt-en', domain: 'bolt', lang: 'en', request: 'is an M10 bolt enough for 15 kN tension', plan: [{ tool: 'calc:bolt-stress', args: { diameter: 10, load: 15 } }], mustArgs: { diameter: 10, load: 15 }, alts: [{ tool: 'flow:mech-bolt-stress', mustArgs: { diameter: 10 } }] },
  { id: 'ho-beam-en', domain: 'beam', lang: 'en', request: 'cantilever beam 1.5 m long with 2 kN at the tip, deflection?', plan: [{ tool: 'flow:mech-beam-deflection', args: { L: 1500, P: 2000 } }], mustArgs: { L: 1500, P: 2000 }, alts: [{ tool: 'calc:beam-deflection', mustArgs: { length: 1500, load: 2000 } }] },
  { id: 'ho-pt-tr', domain: 'drive', lang: 'tr', request: '22 kW 1480 d/dk motorun momenti', plan: [{ tool: 'flow:mech-power-torque', args: { power_kw: 22, rpm: 1480 } }], mustArgs: { power_kw: 22, rpm: 1480 }, alts: [{ tool: 'calc:torque_calculation', mustArgs: { P: 22, n: 1480 } }] },
  { id: 'ho-weld-tr', domain: 'weld', lang: 'tr', request: 'köşe kaynağı 5 mm kalınlık 200 mm boy 60 kN yük taşır mı', plan: [{ tool: 'flow:mech-weld-joint', args: { z: 5, L: 200, F: 60000 } }], mustArgs: { F: 60000, L: 200 }, alts: [{ tool: 'calc:welding-fillet', mustArgs: { F: 60000, L: 200 } }] },
  { id: 'ho-3d-tr', domain: 'cad3d', lang: 'tr', request: 'ortası delik 60 mm çaplı bir kasnak modeli oluştur', plan: [{ tool: 'generator:text-to-cad-3d', args: {} }] },
  { id: 'ho-2d-en', domain: 'cad2d', lang: 'en', request: 'draw a 2D drawing of a 100x50 plate with four holes', plan: [{ tool: 'generator:text-to-cad-2d', args: {} }] },
  { id: 'ho-arch-tr', domain: 'arch', lang: 'tr', request: '120 m² iki yatak odalı ev planı çiz', plan: [{ tool: 'generator:arch-plan', args: {} }] },
  { id: 'ho-nav-en', domain: 'nav', lang: 'en', request: 'open the press fit calculator', plan: [{ tool: 'tool:press-fit', args: {} }] },
  { id: 'ho-fea-tr', domain: 'fea', lang: 'tr', request: 'parçanın termal gerilme analizini yap', plan: [{ tool: 'fea:thermo-mechanical', args: {} }] },
];

/**
 * Held-out set v2 — written after the router fixes of 2026-11-29 (motor "momenti",
 * Turkish phrase suffixes, analysis-vs-generation, unit coverage, subject-noun hints).
 * GROUNDING_HOLDOUT above was tuned against in that pass, so this set is the honest
 * generalisation number. Never tune the router against it; add a v3 instead.
 */
export const GROUNDING_HOLDOUT_2: GroundingExample[] = [
  { id: 'h2-bolt-tr', domain: 'bolt', lang: 'tr', request: 'M16 civata 40 kN eksenel kuvvet altında gerilme ne olur', plan: [{ tool: 'calc:bolt-stress', args: { diameter: 16, pitch: 2, load: 40 } }], mustArgs: { diameter: 16, pitch: 2, load: 40 } },
  { id: 'h2-brg-en', domain: 'bearing', lang: 'en', request: 'how long will a bearing last with 3.5 kN radial load at 960 rpm', plan: [{ tool: 'flow:mech-bearing-life', args: { Fr: 3500, rpm: 960 } }], mustArgs: { Fr: 3500, rpm: 960 }, alts: [{ tool: 'flow:mech-iso281-bearing', mustArgs: { Fr: 3500, rpm: 960 } }, { tool: 'calc:bearings', mustArgs: { Fr: 3500, rpm: 960 } }] },
  { id: 'h2-shaft-tr', domain: 'shaft', lang: 'tr', request: '4 kW 720 d/dk redüktör çıkış mili, rulman yerleri Ø45, toplam boy 350 mm', plan: [{ tool: 'engine:shaft', args: { P: 4, rpm: 720, d: 45, L: 350 } }], mustArgs: { P: 4, rpm: 720, d: 45, L: 350 } },
  { id: 'h2-cyl-en', domain: 'cylinder', lang: 'en', request: 'pneumatic cylinder 6 bar, 63 mm bore, 300 mm stroke: how much force', plan: [{ tool: 'engine:cylinder', args: { medium: 'pneumatic', p: 0.6, D: 63, stroke: 300 } }], mustArgs: { p: 0.6, D: 63, stroke: 300 } },
  { id: 'h2-spring-en', domain: 'spring', lang: 'en', request: 'compression spring, wire 3 mm, mean diameter 24 mm, 150 N load', plan: [{ tool: 'flow:mech-spring-design', args: { d: 3, D: 24, F: 150 } }], mustArgs: { F: 150 }, alts: [{ tool: 'flow:mech-en13906-spring', mustArgs: { F2: 150 } }, { tool: 'calc:spring-design', mustArgs: { F: 150 } }] },
  { id: 'h2-col-tr', domain: 'beam', lang: 'tr', request: '2,5 m boyunda kolon 80 kN eksenel yükte burkulur mu', plan: [{ tool: 'flow:mech-column-buckling', args: { L: 2500, P: 80000 } }], mustArgs: { L: 2500, P: 80000 }, alts: [{ tool: 'calc:column-buckling', mustArgs: { length: 2500, axialLoad: 80 } }] },
  { id: 'h2-pt-en', domain: 'drive', lang: 'en', request: 'what torque does a 30 kW motor give at 1470 rpm', plan: [{ tool: 'flow:mech-power-torque', args: { power_kw: 30, rpm: 1470 } }], mustArgs: { power_kw: 30, rpm: 1470 }, alts: [{ tool: 'calc:torque_calculation', mustArgs: { P: 30, n: 1470 } }] },
  { id: 'h2-arch-en', domain: 'arch', lang: 'en', request: 'draw a 5 storey residential block with 2 flats per floor, 120 m² each', plan: [{ tool: 'generator:arch-plan', args: {} }] },
  { id: 'h2-3d-en', domain: 'cad3d', lang: 'en', request: 'model a mounting bracket with two slots', plan: [{ tool: 'generator:text-to-cad-3d', args: {} }] },
  { id: 'h2-fea-en', domain: 'fea', lang: 'en', request: 'check the stress in my part with a static FEA', plan: [{ tool: 'fea:structural', args: {} }] },
  { id: 'h2-nav-tr', domain: 'nav', lang: 'tr', request: 'sıkı geçme hesabını aç', plan: [{ tool: 'tool:press-fit', args: {} }] },
  { id: 'h2-weld-en', domain: 'weld', lang: 'en', request: 'fillet weld with 4 mm throat and 120 mm length under 25 kN — is it safe?', plan: [{ tool: 'flow:mech-weld-joint', args: { F: 25000, L: 120 } }], mustArgs: { F: 25000, L: 120 }, alts: [{ tool: 'calc:welding-fillet', mustArgs: { F: 25000, L: 120, a: 4 } }] },
];
