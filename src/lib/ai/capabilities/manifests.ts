/**
 * Every UDA module manifest (src/modules/<category>/<Module>/manifest.json).
 * aiCapabilityCoverage.test.ts fails when a manifest on disk is missing here.
 */
import type { ManifestLike } from './sources';
import m0 from '@/modules/civil/AccessibleRamp/manifest.json';
import m1 from '@/modules/civil/BishopSlopeStability/manifest.json';
import m2 from '@/modules/civil/EarthPressure/manifest.json';
import m3 from '@/modules/civil/FarTaksKaks/manifest.json';
import m4 from '@/modules/civil/FoundationBearingCapacity/manifest.json';
import m5 from '@/modules/civil/GrossNetFloorArea/manifest.json';
import m6 from '@/modules/civil/LoadCombinations/manifest.json';
import m7 from '@/modules/civil/PunchingShear/manifest.json';
import m8 from '@/modules/civil/StairGeometry/manifest.json';
import m9 from '@/modules/civil/TwoWaySlab/manifest.json';
import m10 from '@/modules/finance/RealTimeCost/manifest.json';
import m11 from '@/modules/mechanical/CylinderDesign/manifest.json';
import m12 from '@/modules/mechanical/DragAndBuild/manifest.json';
import m13 from '@/modules/mechanical/FailurePrediction/manifest.json';
import m14 from '@/modules/mechanical/LinearMotion/manifest.json';
import m15 from '@/modules/mechanical/MfgReadiness/manifest.json';
import m16 from '@/modules/mechanical/ShaftDesign/manifest.json';
import m17 from '@/modules/mechanical/SheetMetal/manifest.json';
import m18 from '@/modules/mechanical/WireRope/manifest.json';
import m19 from '@/modules/software/AiCoPilot/manifest.json';
import m20 from '@/modules/engineering/DiagramStudio/manifest.json';
import m21 from '@/modules/civil/MepStudio/manifest.json';

export const UDA_MANIFESTS: ManifestLike[] = [ m0, m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11, m12, m13, m14, m15, m16, m17, m18, m19, m20, m21,] as ManifestLike[];
