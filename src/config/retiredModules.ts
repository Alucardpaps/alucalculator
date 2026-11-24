/**
 * Off-topic, toy, duplicate, or fake-AI solvers removed from the product nav.
 * Old URLs still resolve: [module] pages and _redirects send visitors to a real tool.
 */
export const RETIRED_MODULE_REDIRECTS: Record<string, string> = {
  'chemistry-solver': '/periodic-table/',
  // Retired as a PAGE only: /welding/ (Eurocode / AWS tab) does the full fillet check. The
  // 'welding-fillet' schema stays in registry-v2 as the quick ASD engine for VR desks and Flow.
  'welding-fillet': '/welding/',
  'holographic-viewer': '/design-studio/',
  'matrix-screensaver': '/',
  'parametric-cad': '/design-studio/',
  'stem-codex': '/periodic-table/',
  'split-cad': '/cad-editor/',
  'hardness-converter': '/handbook/?tool=hardness',
  'material-selector-ai': '/handbook/',
  'materials-explorer': '/handbook/',
  'materials-db': '/handbook/',
  'failure-prediction': '/fatigue-analysis/',
  'physics-kinematics': '/physics-solver/',
  'chemistry-reactions': '/periodic-table/',
  'biology-genetics': '/periodic-table/',
  'cs-algorithms': '/calculator/',
  'pipe-friction': '/fluid-dynamics/',
  'wind-tunnel': '/aerospace-dynamics/',
  'hydraulics': '/cylinders/',
  'power-screw': '/linear-motion/',
  'springs': '/advanced-spring/',
  'shaft': '/shafts/',
  'shaft-design': '/shafts/',
  'cylinder-design': '/cylinders/',
  'lite': '/',
};

/** Route of the single "Quick formulas" tool that hosts every one-formula calculator. */
export const QUICK_FORMULAS_ROUTE = '/quick-formulas/';

/**
 * One-formula calculators folded into the Quick formulas tool. Their old URLs keep
 * working (they redirect to the matching formula), but the whole group is listed and
 * counted as ONE tool. Add a slug here to fold another single-formula page.
 */
export const FOLDED_FORMULA_REDIRECTS: Record<string, string> = {
  'hooke-law': '/quick-formulas/?f=hooke-law',
  'kinetic-energy': '/quick-formulas/?f=kinetic-energy',
  'newton-second-law': '/quick-formulas/?f=newton-second-law',
  'centripetal-force': '/quick-formulas/?f=centripetal-force',
  'ideal-gas-law': '/quick-formulas/?f=ideal-gas-law',
  'specific-gravity': '/quick-formulas/?f=specific-gravity',
  'reynolds-number': '/quick-formulas/?f=reynolds-number',
  'rocket-equation': '/quick-formulas/?f=rocket-equation',
  'radioactive-decay': '/quick-formulas/?f=radioactive-decay',
  'chemical-molarity': '/quick-formulas/?f=chemical-molarity',
};

/** Hidden from Lite hub even if they remain in the OS registry. */
export const HIDDEN_LITE_TYPES = new Set<string>([
  ...Object.keys(RETIRED_MODULE_REDIRECTS),
  ...Object.keys(FOLDED_FORMULA_REDIRECTS),
  'settings',
  'terminal',
  'browser',
  'media-player',
  'image-viewer',
  'pdf-viewer',
  'spreadsheet-viewer',
  'file-explorer',
  'project-manager',
  'project-vault',
  'paint',
  'ai-copilot',
  'engineering-notes',
  'manufacturing-sandbox',
  'manufacturing-readiness',
  'engineering-selection',
  'mfg-sandbox',
  'mfg-readiness',
  'fatigue-advanced',
  'simulation-fea',
  'gears-bearings',
]);
