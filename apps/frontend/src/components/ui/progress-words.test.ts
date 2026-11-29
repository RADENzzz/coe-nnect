import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// The brief's `../../../ProgressWords.tsx` resolves outside src/; read the
// component at the location it specifies instead.
const source = readFileSync(
  new URL('./ProgressWords.tsx', import.meta.url),
  'utf8',
);

test('progress words animate only while active and respect reduced motion', () => {
  assert.match(source, /useReducedMotion\(\)/);
  assert.match(source, /aria-live="polite"/);
  assert.match(source, /aria-busy=\{active\}/);
  assert.match(source, /setInterval/);
  assert.match(source, /if \(!active \|\| reduced\) return words\[0\]/);
  assert.match(source, /generation:.*Reading prospectus/);
  assert.match(source, /checking:.*Checking conflicts/);
  assert.match(source, /applying:.*Applying selection/);
});

test('progress words cover every operation with its exact phrases', () => {
  assert.match(
    source,
    /generation:.*Reading prospectus….*Checking constraints….*Placing classes….*Reviewing rooms….*Almost there…/,
  );
  assert.match(
    source,
    /checking:.*Checking conflicts….*Verifying rooms….*Reviewing faculty….*Comparing schedules…/,
  );
  assert.match(
    source,
    /saving:.*Saving draft….*Recording entries….*Updating schedule…/,
  );
  assert.match(
    source,
    /applying:.*Applying selection….*Updating timetable….*Checking conflicts….*Finalizing…/,
  );
  assert.match(
    source,
    /plotting:.*Plotting class….*Checking conflicts….*Updating timetable….*Finalizing…/,
  );
});

test('progress words clean up their interval and ignore the text preference', () => {
  assert.match(source, /return \(\) => window\.clearInterval\(id\)/);
  assert.match(source, /intervalMs = 2200/);
  assert.doesNotMatch(source, /useTextMotionEnabled|useMotionEnabled/);
});
