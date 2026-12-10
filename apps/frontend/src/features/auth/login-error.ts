import { extractApiError } from '../../lib/api-error.ts';

const CODE_MESSAGES: Record<string, string> = {
  PLANO_RATE_LIMITED:
    'Plano has temporarily limited sign-in attempts. Please wait a few minutes and try again.',
  PLANO_AUTH_UNAVAILABLE:
    'Plano sign-in is temporarily unavailable. Please try again shortly.',
  PLANO_AUTH_MISCONFIGURED:
    'Plano sign-in is not configured on this server. Contact an administrator.',
};

/**
 * Login-specific copy. PLANO_ACCOUNT_* responses carry a useful server message
 * ("This Plano account is deactivated."), so those fall through unchanged.
 */
export function loginErrorMessage(
  error: unknown,
  fallback = 'An error occurred during login',
): string {
  const code = (
    error as { response?: { data?: { code?: unknown } } }
  )?.response?.data?.code;

  if (typeof code === 'string' && CODE_MESSAGES[code]) {
    return CODE_MESSAGES[code];
  }
  return extractApiError(error, fallback);
}
