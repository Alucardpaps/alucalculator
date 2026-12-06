import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { useAISettings } from '@/lib/ai/aiSettingsStore';
import { askCopilot, CopilotNotConnectedError } from '@/lib/ai/copilotEngine';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('copilot never fabricates an answer', () => {
  it('askCopilot throws CopilotNotConnectedError when no provider is connected', async () => {
    useAISettings.setState({ enabled: false });
    await expect(
      askCopilot({ query: 'reduce cost?', history: [], language: 'en', pathname: '/' }),
    ).rejects.toBeInstanceOf(CopilotNotConnectedError);
  });

  it('AiCoPilot module uses the real AI path and has no canned text or random delay', () => {
    const src = read('src/modules/software/AiCoPilot/index.tsx');
    expect(src).toContain('askCopilot');
    expect(src).toContain('/ai-connect');
    expect(src).not.toMatch(/Math\.random|setTimeout/);
    expect(src).not.toMatch(/\$24\.50|14%|Readiness Score|NEURAL LINK/);
  });
});

describe('no hard-coded values presented as results', () => {
  it('finance/mechanical stores have no fabricated fallback numbers', () => {
    expect(read('src/store/useFinanceStore.ts')).not.toMatch(/180\.70|45\.20|simulatedMass/);
    expect(read('src/store/useMechanicalStore.ts')).not.toMatch(/1240\.5/);
  });

  it('VAT calculator has no randomised "chaos" inputs', () => {
    const src = read('src/components/modules/finance/VatCalculatorModule.tsx');
    expect(src).not.toMatch(/Math\.random|isChaosMode/);
  });

  it('field sensors do not silently fall back to simulated values', () => {
    const sound = read('src/components/modules/mechanical/SoundMeterModule.tsx');
    const catchBlock = sound.slice(sound.indexOf('Microphone unavailable or permission denied:'), sound.indexOf('Microphone unavailable or permission denied:') + 250);
    expect(catchBlock).not.toContain('startSimulatedAnalysis');
    const gps = read('src/components/modules/mechanical/GPSSurveyorModule.tsx');
    expect(gps).toContain('useState(false)'); // isSimulated starts false
    expect(gps).not.toMatch(/\(\) => \{\s*setIsSimulated\(true\)/);
  });
});

describe('legacy AI helper is client-side and honest', () => {
  it('gemini.ts has no server route call and returns null without a provider', async () => {
    const src = read('src/lib/gemini.ts');
    expect(src).not.toMatch(/fetch\(|\/api\/ai/);
    const { generateStructuredJSON, hasAnalysisInput } = await import('@/lib/gemini');
    useAISettings.setState({ enabled: false });
    expect(await generateStructuredJSON('x')).toBeNull();
    expect(hasAnalysisInput({})).toBe(false);
    expect(hasAnalysisInput([1])).toBe(true);
  });

  it('stores have no canned fallback results', () => {
    expect(read('src/store/useSoftwareStore.ts')).not.toMatch(/gdt-01|Node-Dim-14x/);
    expect(read('src/store/useManufacturingStore.ts')).not.toMatch(/99\.8|detected: 42/);
    expect(read('src/store/useCivilStore.ts')).not.toMatch(/L\/360|v1'/);
    expect(read('src/store/useMechanicalStore.ts')).not.toMatch(/91\.1/);
  });
});

describe('field modals do not invent readings', () => {
  const dir = 'src/components/os/mobile/';
  it('no silent simulation fallback in sensor modals', () => {
    for (const f of ['SoundMeterModal', 'GPSSurveyorModal', 'ClinometerModal', 'BubbleLevelModal', 'VibrationAnalyzerModal']) {
      const src = read(dir + f + '.tsx');
      expect(src, f).toContain('Simulation — not a measurement');
    }
    const gps = read(dir + 'GPSSurveyorModal.tsx');
    expect(gps).toContain('useState(false)');
    expect(read(dir + 'FieldShopPanels.tsx')).not.toMatch(/useState\(48\.5\)|'SIMULATED'/);
  });
});
