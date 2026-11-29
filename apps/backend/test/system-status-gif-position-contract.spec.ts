import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const repoRoot = join(__dirname, '..', '..', '..');
const read = (...segments: string[]) =>
  readFileSync(join(repoRoot, ...segments), 'utf8');

const migration = read(
  'supabase/migrations/20261129130001_add_system_status_gif_position.sql',
);
const dtoSource = read(
  'apps/backend/src/modules/system-status/dto/update-system-status.dto.ts',
);
const controllerSource = read(
  'apps/backend/src/modules/system-status/system-status.controller.ts',
);

describe('system status GIF position contract', () => {
  it('adds an allowlisted gif_position column with a top default', () => {
    assert.match(migration, /ADD COLUMN IF NOT EXISTS gif_position text/);
    assert.match(migration, /DEFAULT 'top'/);
    assert.match(migration, /system_status_gif_position_check/);
    for (const value of ['top', 'bottom', 'left', 'right']) {
      assert.match(migration, new RegExp(`'${value}'`));
    }
  });

  it('validates gif_position through the administrator write path', () => {
    assert.match(dtoSource, /GIF_POSITIONS = \[/);
    assert.match(dtoSource, /@IsIn\(GIF_POSITIONS\)/);
    assert.match(controllerSource, /@Roles\('administrator'\)/);
  });
});
