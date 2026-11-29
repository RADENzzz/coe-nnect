import { readFileSync } from 'node:fs';
import {
  CANDIDATE_SOLVER_TIMEOUT_MS,
  CONFIRM_LOCK_TTL_SECONDS,
  candidateValidationBudgetMs,
} from '../src/modules/scheduling/services/auto-generate-budget.util';

describe('candidate timing budget', () => {
  it('keeps 60s for 2 options and scales to a 90s cap', () => {
    expect(candidateValidationBudgetMs(2)).toBe(60_000);
    expect(candidateValidationBudgetMs(3)).toBe(72_000);
    expect(candidateValidationBudgetMs(5)).toBe(90_000);
    expect(candidateValidationBudgetMs(9)).toBe(90_000);
  });

  it('pins solver timeout and confirm lock TTL', () => {
    expect(CANDIDATE_SOLVER_TIMEOUT_MS).toBe(200_000);
    expect(CONFIRM_LOCK_TTL_SECONDS).toBe(300);
    const service = readFileSync(
      'src/modules/scheduling/services/auto-generate.service.ts',
      'utf8',
    );
    expect(service).toMatch(/candidateValidationBudgetMs\(candidateCount\)/);
    expect(service).toMatch(/CANDIDATE_SOLVER_TIMEOUT_MS/);
    expect(service).toMatch(/CONFIRM_LOCK_TTL_SECONDS/);
  });
});
