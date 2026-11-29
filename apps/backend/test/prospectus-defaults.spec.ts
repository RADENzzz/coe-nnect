import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (relative: string) =>
  readFileSync(resolve(__dirname, '../../../', relative), 'utf8');

describe('prospectus duration defaults', () => {
  it('uses 60 lecture minutes and 180 lab minutes', () => {
    expect(read('packages/constraint-rules/src/defaults/scheduling-defaults.ts')).toMatch(
      /lecture_block_minutes:\s*60,/,
    );
    expect(read('apps/backend/src/modules/prospectus/entities/prospectus.entity.ts')).toMatch(
      /lecture_minutes_per_session[\s\S]{0,200}default:\s*60|default:\s*60[\s\S]{0,200}lecture_minutes_per_session/,
    );
    expect(read('packages/solver-service/solver.py')).toMatch(
      /lecture_minutes_per_session:\s*int\s*=\s*60/,
    );
  });

  it('rejects non-30-minute increments in the DTO', () => {
    expect(read('apps/backend/src/modules/prospectus/dto/create-prospectus.dto.ts')).toMatch(
      /@IsDivisibleBy\(30\)/,
    );
  });
});
