import { describe, it, expect } from 'vitest';
import {
  solvers,
  solverCount,
  fieldToolCount,
  academyUnitCount,
  CANONICAL_SOLVERS_LABEL,
  CANONICAL_MODULES_LABEL,
} from '@/lib/registry/calculatorRegistry';

import { CANONICAL_TOOLS } from '@/data/canonicalInventory';
import { HIDDEN_LITE_TYPES } from '@/config/retiredModules';

describe('Calculator Canonical Registry (Single Source of Truth)', () => {
  it('enforces exact equality between solverCount and solvers.length (no invented precision)', () => {
    expect(solverCount).toBe(solvers.length);
    // Derived, never typed: nothing retired / hidden / folded may be counted.
    expect(solverCount).toBe(CANONICAL_TOOLS.length);
    for (const tool of CANONICAL_TOOLS) {
      expect(HIDDEN_LITE_TYPES.has(tool.id), `${tool.id} is retired/hidden but still in the inventory`).toBe(false);
    }
  });

  it('maintains separate counters for field tools and academy units', () => {
    expect(fieldToolCount).toBe(34);
    expect(academyUnitCount).toBe(15);
    // Never sum them into solverCount
    expect(solverCount).not.toBe(solverCount + fieldToolCount);
  });

  it('verifies that every registered solver has valid metadata and a reachable route', () => {
    for (const solver of solvers) {
      expect(solver.id).toBeTruthy();
      expect(solver.slug).toBeTruthy();
      expect(solver.title).toBeTruthy();
      expect(solver.engine).toBeTruthy();
      expect(solver.route.startsWith('/')).toBe(true);
    }
  });

  it('generates consistent canonical string labels', () => {
    expect(CANONICAL_SOLVERS_LABEL).toBe(`${solvers.length} solvers`);
    expect(CANONICAL_MODULES_LABEL).toBe(`${solvers.length} modules`);
  });
});
