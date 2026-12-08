import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) =>
  readFileSync(new URL(`../../../../../${path}`, import.meta.url), 'utf8');

test('Dean approval drawer owns all three request decisions', () => {
  const source = read(
    'apps/frontend/src/features/dean/components/ApprovalDetailDrawer.tsx',
  );

  assert.match(source, /export type ApprovalDrawerTarget/);
  assert.match(source, /kind: 'publish'/);
  assert.match(source, /kind: 'unfinalize'/);
  assert.match(source, /kind: 'change'/);
  assert.match(source, /kind: 'schedule'/);
  assert.match(source, /createPortal\(/);
  assert.match(source, /lockBodyScroll/);
  assert.match(source, /aria-label="Approval details"/);
  assert.match(source, /respondToPublishRequest/);
  assert.match(source, /respondToUnfinalizeRequest/);
  assert.match(source, /respondToChangeRequest/);
  assert.match(source, /feedback\.success\(/);
  assert.match(source, /feedback\.failed\(/);
  assert.match(
    source,
    /if \(!remarks\.trim\(\)\) \{\s*feedback\.error\('Rejection remarks are required\.'/,
  );
  assert.match(
    source,
    /Approve remarks are optional\.[\s\S]*Rejecting requires remarks/,
  );
  assert.doesNotMatch(source, /window\.alert|window\.confirm|window\.prompt/);
  assert.doesNotMatch(source, /respondToPublishRequest\([^)]*'published'/);
  assert.match(source, /queued for IDP automatically/);
  assert.doesNotMatch(source, /Send to IDP remains a separate manual step/);

  const headerStart = source.indexOf('<header');
  const scrollStart = source.indexOf('overflow-y-auto');
  const approveAction = source.indexOf("onClick={() => decide('approve')}");
  const rejectAction = source.indexOf("onClick={() => decide('reject')}");

  assert.ok(headerStart >= 0);
  assert.ok(scrollStart > headerStart);
  assert.ok(approveAction > headerStart && approveAction < scrollStart);
  assert.ok(rejectAction > headerStart && rejectAction < scrollStart);
  assert.match(
    source.slice(headerStart, scrollStart),
    /requestTarget\?\.request\.status === 'pending'/,
  );
  assert.match(source.slice(headerStart, scrollStart), /shrink-0/);
  assert.doesNotMatch(
    source.slice(scrollStart),
    /onClick=\{\(\) => decide\('(approve|reject)'\)\}/,
  );
});
