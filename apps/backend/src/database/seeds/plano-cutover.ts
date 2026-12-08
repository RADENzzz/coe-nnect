import { createClient } from '@supabase/supabase-js';
import { config } from 'dotenv';
import { Client } from 'pg';
import { derivePlanoBridgePassword } from '../../modules/plano-auth/plano-auth.bridge';

config();

const apply = process.argv.includes('--apply');
const databaseUrl = process.env.DATABASE_URL;
const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const bridgeSecret = process.env.PLANO_AUTH_BRIDGE_SECRET;
const planoEnabled =
  process.env.PLANO_AUTH_ENABLED?.trim().toLowerCase() === 'true';
const planoBaseUrl = process.env.PLANO_AUTH_BASE_URL?.trim();

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function main() {
  if (!databaseUrl) fail('Missing DATABASE_URL.');

  // A dry run only reads the database. Writing requires the full Plano
  // configuration, otherwise the cutover would mark heads 'plano' while the
  // app still fails closed on their next login.
  if (apply) {
    if (!planoEnabled) {
      fail('Set PLANO_AUTH_ENABLED=true before applying the cutover.');
    }
    if (!planoBaseUrl) fail('Missing PLANO_AUTH_BASE_URL.');
    if (!supabaseUrl) fail('Missing SUPABASE_URL.');
    if (!serviceKey) fail('Missing SUPABASE_SERVICE_ROLE_KEY.');
    if (!bridgeSecret) fail('Missing PLANO_AUTH_BRIDGE_SECRET.');
  }

  const supabase = apply
    ? createClient(supabaseUrl!, serviceKey!, {
        auth: { autoRefreshToken: false, persistSession: false },
      })
    : null;

  const isLocal =
    /(^|@)(localhost|127\.0\.0\.1|\[::1\])(:|$)/i.test(databaseUrl) ||
    /@(db|postgres):\d+/i.test(databaseUrl);

  const db = new Client({
    connectionString: databaseUrl,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });

  await db.connect();

  try {
    const { rows } = await db.query<{
      user_id: string;
      email: string;
      auth_provider: string;
    }>(
      `SELECT user_id, email, auth_provider
         FROM public.users
        WHERE role = 'department_head' AND is_active = true
        ORDER BY email`,
    );

    console.log(
      `${apply ? 'APPLYING' : 'DRY RUN'}: ${rows.length} active Department Head account(s).`,
    );

    let changed = 0;
    for (const row of rows) {
      console.log(
        `- ${row.email} (${row.user_id}) auth_provider=${row.auth_provider}`,
      );
      if (!apply) continue;

      const password = derivePlanoBridgePassword(bridgeSecret!, row.user_id);
      const { error } = await supabase!.auth.admin.updateUserById(row.user_id, {
        password,
      });
      if (error) {
        console.error(`  failed to set bridge password: ${error.message}`);
        process.exitCode = 1;
        continue;
      }

      await db.query(
        `UPDATE public.users SET auth_provider = 'plano' WHERE user_id = $1`,
        [row.user_id],
      );
      changed += 1;
    }

    console.log(
      apply
        ? `Updated ${changed} account(s).`
        : 'No changes written. Re-run with --apply.',
    );
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
