import assert from 'node:assert/strict';
import test from 'node:test';
import { loginErrorMessage } from './login-error.ts';

test('maps a Plano rate limit to a retry hint', () => {
  assert.equal(
    loginErrorMessage({
      response: { status: 429, data: { code: 'PLANO_RATE_LIMITED' } },
    }),
    'Plano has temporarily limited sign-in attempts. Please wait a few minutes and try again.',
  );
});

test('maps a Plano outage to a retry hint', () => {
  assert.equal(
    loginErrorMessage({
      response: { status: 503, data: { code: 'PLANO_AUTH_UNAVAILABLE' } },
    }),
    'Plano sign-in is temporarily unavailable. Please try again shortly.',
  );
});

test('keeps a server account-state message for PLANO_ACCOUNT_*', () => {
  assert.equal(
    loginErrorMessage({
      response: {
        status: 403,
        data: {
          code: 'PLANO_ACCOUNT_DEACTIVATED',
          message: 'This Plano account is deactivated.',
        },
      },
    }),
    'This Plano account is deactivated.',
  );
});

test('falls back to the existing API error extraction', () => {
  assert.equal(
    loginErrorMessage(
      { response: { status: 401, data: { message: 'Invalid email or password.' } } },
      'Login failed.',
    ),
    'Invalid email or password.',
  );
});
