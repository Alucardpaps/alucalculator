'use client';

import { useEffect } from 'react';
import { ModuleRegistry } from '@/engine/module/ModuleRegistry';

// Manifests (Elite & G3-A)
import mfgManifest from '@/modules/mechanical/MfgReadiness/manifest.json';
import costManifest from '@/modules/finance/RealTimeCost/manifest.json';
import failManifest from '@/modules/mechanical/FailurePrediction/manifest.json';
import assemblyManifest from '@/modules/mechanical/DragAndBuild/manifest.json';
import aiManifest from '@/modules/software/AiCoPilot/manifest.json';
import shaftManifest from '@/modules/mechanical/ShaftDesign/manifest.json';
import cylinderManifest from '@/modules/mechanical/CylinderDesign/manifest.json';
import diagramStudioManifest from '@/modules/engineering/DiagramStudio/manifest.json';
import grossNetFloorAreaManifest from '@/modules/civil/GrossNetFloorArea/manifest.json';
import farTaksKaksManifest from '@/modules/civil/FarTaksKaks/manifest.json';
import stairGeometryManifest from '@/modules/civil/StairGeometry/manifest.json';
import accessibleRampManifest from '@/modules/civil/AccessibleRamp/manifest.json';
import mepManifest from '@/modules/civil/MepStudio/manifest.json';

// Manifests (G3-B Structural & Geotechnical)
import loadCombinationsManifest from '@/modules/civil/LoadCombinations/manifest.json';
import earthPressureManifest from '@/modules/civil/EarthPressure/manifest.json';
import foundationBearingCapacityManifest from '@/modules/civil/FoundationBearingCapacity/manifest.json';
import twoWaySlabManifest from '@/modules/civil/TwoWaySlab/manifest.json';
import punchingShearManifest from '@/modules/civil/PunchingShear/manifest.json';
import bishopSlopeStabilityManifest from '@/modules/civil/BishopSlopeStability/manifest.json';

// Components (Elite & G3-A)
import MfgReadinessModule from '@/modules/mechanical/MfgReadiness';
import RealTimeCostModule from '@/modules/finance/RealTimeCost';
import FailurePredictionModule from '@/modules/mechanical/FailurePrediction';
import DragAndBuildModule from '@/modules/mechanical/DragAndBuild';
import AiCoPilotModule from '@/modules/software/AiCoPilot';
import ShaftDesignModule from '@/modules/mechanical/ShaftDesign';
import CylinderDesignModule from '@/modules/mechanical/CylinderDesign';
import dynamic from 'next/dynamic';

// heavy studio (canvas + exporters) stays out of the shell bundle
const DiagramStudioModule = dynamic(() => import('@/modules/engineering/DiagramStudio'), { ssr: false });
import LinearMotionModule from '@/modules/mechanical/LinearMotion';
import linearMotionManifest from '@/modules/mechanical/LinearMotion/manifest.json';
import WireRopeModule from '@/modules/mechanical/WireRope';
import wireRopeManifest from '@/modules/mechanical/WireRope/manifest.json';
import GrossNetFloorAreaModule from '@/modules/civil/GrossNetFloorArea';
import FarTaksKaksModule from '@/modules/civil/FarTaksKaks';
import StairGeometryModule from '@/modules/civil/StairGeometry';
import AccessibleRampModule from '@/modules/civil/AccessibleRamp';

// Components (G3-B Structural & Geotechnical)
import LoadCombinationsModule from '@/modules/civil/LoadCombinations';
import EarthPressureModule from '@/modules/civil/EarthPressure';
import FoundationBearingCapacityModule from '@/modules/civil/FoundationBearingCapacity';
import TwoWaySlabModule from '@/modules/civil/TwoWaySlab';
import PunchingShearModule from '@/modules/civil/PunchingShear';
import BishopSlopeStabilityModule from '@/modules/civil/BishopSlopeStability';
import MepStudioModule from '@/modules/civil/MepStudio';

export function UDA_Bootstrapper() {
    useEffect(() => {
        // Register all elite UDA phase modules
        ModuleRegistry.register(mfgManifest as any, MfgReadinessModule);
        ModuleRegistry.register(costManifest as any, RealTimeCostModule);
        ModuleRegistry.register(failManifest as any, FailurePredictionModule);
        ModuleRegistry.register(assemblyManifest as any, DragAndBuildModule);
        ModuleRegistry.register(aiManifest as any, AiCoPilotModule);
        ModuleRegistry.register(shaftManifest as any, ShaftDesignModule);
        ModuleRegistry.register(cylinderManifest as any, CylinderDesignModule);
        ModuleRegistry.register(diagramStudioManifest as any, DiagramStudioModule);
        ModuleRegistry.register(linearMotionManifest as any, LinearMotionModule);
        ModuleRegistry.register(wireRopeManifest as any, WireRopeModule);
        ModuleRegistry.register(grossNetFloorAreaManifest as any, GrossNetFloorAreaModule);
        ModuleRegistry.register(farTaksKaksManifest as any, FarTaksKaksModule);
        ModuleRegistry.register(stairGeometryManifest as any, StairGeometryModule);
        ModuleRegistry.register(accessibleRampManifest as any, AccessibleRampModule);
        ModuleRegistry.register(mepManifest as any, MepStudioModule);

        // Register G3-B Structural & Geotechnical Modules
        ModuleRegistry.register(loadCombinationsManifest as any, LoadCombinationsModule);
        ModuleRegistry.register(earthPressureManifest as any, EarthPressureModule);
        ModuleRegistry.register(foundationBearingCapacityManifest as any, FoundationBearingCapacityModule);
        ModuleRegistry.register(twoWaySlabManifest as any, TwoWaySlabModule);
        ModuleRegistry.register(punchingShearManifest as any, PunchingShearModule);
        ModuleRegistry.register(bishopSlopeStabilityManifest as any, BishopSlopeStabilityModule);

        console.log("[UDA_Bootstrapper] Advanced Elite & G3 Modules registered successfully.");
    }, []);

    return null;
}
