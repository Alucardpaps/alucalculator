/**
 * Parameter-bus port for the headless Flow layer. Flow nodes never import the bus
 * (src/system) directly; the bus registers itself here (dependency inversion), so
 * flow/core + flow/nodes stay free of UI/runtime stores.
 */

import type { EngineeringPortType } from '../types/core';

export interface FlowBusValue {
  value: number | string | boolean;
  unit: EngineeringPortType;
  source: string;
  standard?: string;
  verified: boolean;
}

export interface FlowBusPort {
  read(key: string, unit: EngineeringPortType): FlowBusValue | undefined;
  publish(p: { key: string; value: number; unit: EngineeringPortType; label: { en: string; tr: string }; source: string; route?: string; verified: boolean }): void;
}

let port: FlowBusPort | null = null;

export function setFlowBusPort(p: FlowBusPort | null) {
  port = p;
}

export function flowBus(): FlowBusPort | null {
  return port;
}
