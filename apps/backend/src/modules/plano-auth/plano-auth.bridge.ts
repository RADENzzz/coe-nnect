import { createHmac } from 'node:crypto';

/**
 * Deterministic Supabase password for a Plano-managed head.
 *
 * The value never leaves the server, is never stored in the database, and
 * changes when the secret rotates. `base64url` is accepted by Supabase as a
 * normal password and avoids URL-sensitive characters.
 */
export function derivePlanoBridgePassword(
  secret: string,
  userId: string,
): string {
  return createHmac('sha256', secret)
    .update(`plano-bridge:${userId}`)
    .digest('base64url');
}
