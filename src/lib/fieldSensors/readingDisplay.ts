/**
 * Honest sensor readouts for the field tools.
 *
 * A value is shown only when it comes from a real sensor event, or from a simulation the
 * user started explicitly (the UI then shows a "Simulation — not a measurement" band).
 * Without a reading, or after a sensor error, the readout is an em dash: never the initial
 * state value (0 mm/s, 0°, 30 dB) presented as a result.
 */
export interface SensorReadingState {
    /** At least one real sensor event has been received. */
    gotReading: boolean;
    /** The user explicitly started the simulator. */
    simulated: boolean;
    /** Sensor missing, denied or failed. */
    error?: boolean;
}

export const NO_READING = '—';

export function hasSensorValue(s: SensorReadingState): boolean {
    if (s.simulated) return true;
    if (s.error) return false;
    return s.gotReading;
}

export function sensorReadout(value: number, s: SensorReadingState, digits: number): string {
    if (!hasSensorValue(s) || !Number.isFinite(value)) return NO_READING;
    return value.toFixed(digits);
}
