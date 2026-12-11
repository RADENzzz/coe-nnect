import assert from 'node:assert/strict';
import test from 'node:test';
import { isPlanoManagedPassword } from './plano-password.ts';

test('a row marked plano is always Plano-managed', () => {
  assert.equal(
    isPlanoManagedPassword(
      { role: 'department_head', authProvider: 'plano' },
      'local',
    ),
    true,
  );
});

test('a local head is Plano-managed when the provider probe says Plano', () => {
  assert.equal(
    isPlanoManagedPassword(
      { role: 'department_head', authProvider: 'local' },
      'plano',
    ),
    true,
  );
});

test('a local head keeps the password form when the probe says local', () => {
  assert.equal(
    isPlanoManagedPassword(
      { role: 'department_head', authProvider: 'local' },
      'local',
    ),
    false,
  );
});

test('a non-head with a local provider keeps the password form', () => {
  assert.equal(
    isPlanoManagedPassword(
      { role: 'college_secretary', authProvider: 'local' },
      'plano',
    ),
    false,
  );
});

test('no profile means no Plano notice', () => {
  assert.equal(isPlanoManagedPassword(null, 'plano'), false);
});
