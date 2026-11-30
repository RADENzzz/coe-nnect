import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (url: URL) => readFileSync(url, 'utf8');

const presenceSource = read(new URL('./use-online-users.ts', import.meta.url));
const devToolsSource = read(
  new URL('../features/dev-tools/DevToolsPage.tsx', import.meta.url),
);

test('online presence recognizes the college secretary role', () => {
  assert.match(presenceSource, /\|\s*'college_secretary'/);
  assert.match(presenceSource, /college_secretary:\s*2/);
  assert.match(presenceSource, /department_head:\s*3/);
  assert.match(presenceSource, /viewer:\s*4/);
});

test('dev tools labels college secretaries instead of falling back to Viewer', () => {
  assert.match(
    devToolsSource,
    /college_secretary:\s*\{[\s\S]*?label:\s*'Secretary'/,
  );
});
