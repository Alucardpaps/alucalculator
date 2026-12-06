import { describe, it, expect } from 'vitest';
import { ESLint } from 'eslint';
import path from 'path';

// Regression: InstancedAssemblyRenderer called useMemo after an early return, so crossing the
// 40-part threshold changed the hook count and crashed with React error #310.
describe('3D Design Studio hook order', () => {
    it('InstancedAssemblyRenderer has no conditional hooks', async () => {
        const eslint = new ESLint({ cwd: process.cwd() });
        const file = path.resolve('src/design-studio/rendering/InstancedAssemblyRenderer.tsx');
        const [res] = await eslint.lintFiles([file]);
        const hookErrors = res.messages.filter((m) => m.ruleId === 'react-hooks/rules-of-hooks');
        expect(hookErrors).toEqual([]);
    }, 120000);
});
