'use client';

/**
 * Legacy `hardness-converter` window type. Hardness conversion now lives in the
 * Engineering Handbook; this wrapper renders the same engine-backed panel so there is
 * exactly one implementation (ISO 18265:2013 Table A.1).
 */

import React from 'react';
import { HardnessConversionPanel } from '@/components/modules/reference/HardnessConversionPanel';

export default function HardnessConverterModule() {
    return (
        <div className="h-full w-full overflow-y-auto bg-[var(--bg-0)] p-4">
            <HardnessConversionPanel />
        </div>
    );
}
