-- Plano Department Head authentication.
--
-- Existing accounts stay local. A Department Head is switched to 'plano'
-- lazily on the first Plano login, by the cutover script, or by an admin role
-- change. No password or Plano token is stored here.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS auth_provider text NOT NULL DEFAULT 'local',
  ADD COLUMN IF NOT EXISTS plano_account_id bigint,
  ADD COLUMN IF NOT EXISTS plano_last_verified_at timestamptz;

DO $$
BEGIN
  ALTER TABLE public.users
    ADD CONSTRAINT users_auth_provider_check
    CHECK (auth_provider IN ('local', 'plano'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- One Plano account can be linked to at most one CoE-NNECT account.
CREATE UNIQUE INDEX IF NOT EXISTS users_plano_account_id_key
  ON public.users (plano_account_id)
  WHERE plano_account_id IS NOT NULL;

COMMENT ON COLUMN public.users.auth_provider IS
  'local = CoE-NNECT password; plano = verified by the Plano Department Head API';
COMMENT ON COLUMN public.users.plano_account_id IS
  'Plano account_id linked on the first successful Plano login';
COMMENT ON COLUMN public.users.plano_last_verified_at IS
  'Last successful Plano login; informational only';
