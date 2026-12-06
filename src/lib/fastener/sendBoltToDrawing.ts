/**
 * "Send to drawing" action of the bolt-torque tool (UI-free so it can be tested headless).
 * The caller (UI handler) supplies the solver result it is showing, the EngineMetadata of that run and
 * the timestamp; this stores a frozen snapshot in the sheet's overrides. The drawing only reads it.
 */
import { createBoltCalcSnapshot, withBoltSnapshot, type BoltSendInput } from './boltCalcSnapshot';
import type { SheetFastener, StoredBoltCalc } from './fastenerSheetNotes';

export interface DrawingOverridesWriter<O extends { fastener?: unknown }> {
  updateOverrides: (key: string, fn: (o: O) => O) => void;
}

export function sendBoltToDrawing<O extends { fastener?: any }>(
  store: DrawingOverridesWriter<O>,
  sheetKey: string,
  fastener: SheetFastener,
  send: BoltSendInput,
): Readonly<StoredBoltCalc> {
  const snap = createBoltCalcSnapshot(send);
  store.updateOverrides(sheetKey, (ov) => withBoltSnapshot(ov, fastener, snap));
  return snap;
}
