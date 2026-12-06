/**
 * Flow ↔ parameter bus. "Bus read" nodes bring a value another module published
 * (e.g. `cylinder.push_force` from /cylinders or AeGiS) into a graph; "bus write" nodes
 * publish a graph result for other modules. One node per semantic unit — the bus
 * refuses a value whose unit differs, so there is no implicit conversion.
 * Headless: the bus is reached through src/flow/core/busPort (registered by src/system/parameterBus).
 */

import type { EngineeringNodeSchema, EngineeringPortType } from '@/flow/types/core';
import { flowBus } from '@/flow/core/busPort';

const read = (key: string, unit: EngineeringPortType) => flowBus()?.read(key, unit);
const publish: NonNullable<ReturnType<typeof flowBus>>['publish'] = (p) => flowBus()?.publish(p);

const UNITS: Array<{ port: EngineeringPortType; name: string; key: string }> = [
  { port: 'force_n', name: 'Force', key: 'cylinder.push_force' },
  { port: 'torque_nm', name: 'Torque', key: 'shaft.torque' },
  { port: 'diameter_mm', name: 'Diameter', key: 'shaft.d_max' },
  { port: 'length_mm', name: 'Length', key: 'shaft.length' },
  { port: 'pressure_mpa', name: 'Pressure', key: 'cylinder.pressure' },
  { port: 'power_kw', name: 'Power', key: 'motor.power' },
  { port: 'rpm', name: 'Speed', key: 'shaft.rpm' },
  { port: 'safety_factor', name: 'Safety factor', key: 'shaft.min_sf' },
];

const slug = (p: string) => p.replace(/_/g, '-');

export const BUS_READ_NODES: EngineeringNodeSchema[] = UNITS.map((u) => ({
  id: `bus-read-${slug(u.port)}`,
  version: '1.0.0',
  title: `Bus read — ${u.name}`,
  description: `Reads a ${u.port} value published on the parameter bus by another module.`,
  category: 'input',
  deterministic: true,
  tier: 'heuristic',
  source: 'AluCAD parameter bus (values carry their own standard/tier)',
  inputs: [
    { id: 'key', label: 'Bus key', type: 'string', required: true, defaultValue: u.key, hint: 'e.g. shaft.torque, cylinder.push_force' },
    { id: 'fallback', label: `Fallback ${u.name}`, type: u.port, required: false, hint: 'used when the key is not on the bus' },
  ],
  outputs: [
    { id: 'value', label: u.name, type: u.port },
    { id: 'source', label: 'Source module', type: 'string' },
  ],
  validate: (i: { key?: string; fallback?: number }) => {
    const p = typeof i.key === 'string' ? read(i.key, u.port) : undefined;
    const ok = !!p || typeof i.fallback === 'number';
    return { valid: ok, errors: ok ? [] : [`"${i.key}" is not on the bus as ${u.port}`], warnings: p && !p.verified ? ['value is not engine-verified'] : [] };
  },
  compute: (i: { key: string; fallback?: number }) => {
    const p = read(i.key, u.port);
    return p && typeof p.value === 'number' ? { value: p.value, source: `${p.source}${p.standard ? ` (${p.standard})` : ''}` } : { value: i.fallback ?? 0, source: 'fallback' };
  },
}));

export const BUS_WRITE_NODES: EngineeringNodeSchema[] = UNITS.map((u) => ({
  id: `bus-write-${slug(u.port)}`,
  version: '1.0.0',
  title: `Bus write — ${u.name}`,
  description: `Publishes a ${u.port} graph result on the parameter bus for other modules.`,
  category: 'export',
  deterministic: true,
  tier: 'heuristic',
  inputs: [
    { id: 'key', label: 'Bus key', type: 'string', required: true, defaultValue: `flow.${slug(u.port)}` },
    { id: 'value', label: u.name, type: u.port, required: true },
  ],
  outputs: [{ id: 'value', label: u.name, type: u.port }],
  validate: (i: { key?: string; value?: number }) => {
    const ok = typeof i.key === 'string' && /^[\w-]+\.[\w.-]+$/.test(i.key) && typeof i.value === 'number' && Number.isFinite(i.value);
    return { valid: ok, errors: ok ? [] : ['need a dotted key (module.quantity) and a finite value'], warnings: [] };
  },
  compute: (i: { key: string; value: number }) => {
    publish({ key: i.key, value: i.value, unit: u.port, label: { en: `${u.name} (Flow)`, tr: `${u.name} (Flow)` }, source: 'flow', route: '/flow/', verified: true });
    return { value: i.value };
  },
}));
