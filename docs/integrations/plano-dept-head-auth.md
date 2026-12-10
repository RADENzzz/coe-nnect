# Plano Department Head Auth API — integration snapshot

- Source: IDP team's `dept-head-auth-api.md`
- Snapshot date: 2026-12-08
- Used by: `POST /api/v1/auth/login`, `POST /api/v1/auth/reauth`
- CoE-NNECT client: `apps/backend/src/modules/plano-auth/`

## Base URLs

| Environment | Base URL |
| --- | --- |
| Hosted | `https://adp-server-3m0u.onrender.com/api/auth/dept-head` |
| Local | `http://127.0.0.1:3000/api/auth/dept-head` |

## Login

`POST {base}/login`

```json
{
  "email": "cpe.head@wmsu.edu.ph",
  "password": "your-password",
  "remember": false
}
```

`email`, `identifier`, or `wmsu_id_number` may identify the account.
CoE-NNECT currently sends only `email`. Success returns `accessToken`,
`refreshToken`, `expiresIn`, `refreshExpiresAt`, `remember`, and `profile`.

CoE-NNECT reads only these profile fields:

| Field | Use |
| --- | --- |
| `account_id` | Stored as `users.plano_account_id` and matched on later logins |
| `email` | Diagnostic; the local row was already matched by email |
| `wmsu_id_number` | Fills a missing `users.wmsu_id` once |
| `is_department_head` | Must be `true` |
| `account_status` | Must be `active` |
| `department_code` | Mismatch is logged, never applied |

The returned Plano tokens are discarded immediately. CoE-NNECT never stores,
logs, or forwards them.

## Errors

| HTTP | Code | CoE-NNECT response |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | `401 INVALID_CREDENTIALS` |
| 401 | `INVALID_CREDENTIALS` | `401 INVALID_CREDENTIALS` |
| 403 | `NOT_DEPARTMENT_HEAD` | `403 NOT_DEPARTMENT_HEAD` |
| 403 | `ACCOUNT_UNCONFIRMED` | `403 PLANO_ACCOUNT_UNCONFIRMED` |
| 403 | `ACCOUNT_PENDING` | `403 PLANO_ACCOUNT_PENDING` |
| 403 | `ACCOUNT_REJECTED` | `403 PLANO_ACCOUNT_REJECTED` |
| 403 | `ACCOUNT_DEACTIVATED` | `403 PLANO_ACCOUNT_DEACTIVATED` |
| 404 | `USER_NOT_FOUND` | `401 INVALID_CREDENTIALS` |
| 429 | `RATE_LIMITED` | `429 PLANO_RATE_LIMITED` |
| 5xx/timeout | — | `503 PLANO_AUTH_UNAVAILABLE` |

## Security notes

- Plano access tokens use the isolated audience `plano-dept-head-auth` and
  must never be accepted as CoE-NNECT bearer tokens.
- Plano rate-limits failed logins to 10 per 15 minutes per IP. CoE-NNECT adds
  a short local cooldown after a 429 so one burst does not hammer Plano.
- A valid Plano login still requires an existing active local
  `department_head` account. There is no auto-provisioning.
- A Plano demotion takes effect at the next sign-in. An already-issued
  Supabase session is not revoked when Plano marks the account inactive;
  revoking it uses the existing local deactivation path.
- The hidden developer password reset remains a break-glass tool, but it does
  not restore Plano sign-in: a head marked `plano` is still verified by Plano,
  and the bridge is reset on the next successful Plano login.

## Rollback

Once the cutover has marked a head `plano`, turning `PLANO_AUTH_ENABLED` off
does not restore the old local password: the Supabase password is the
server-only bridge, and a marked row keeps failing closed on the Plano path.

To roll back:

1. Run this before disabling the feature flag:

    UPDATE public.users
       SET auth_provider = 'local'
     WHERE role = 'department_head'
       AND auth_provider = 'plano';

2. Set `PLANO_AUTH_ENABLED=false`.
3. Have each affected head use the password-recovery flow to choose a new
   local password. Recovery is allowed again once the row is `local`.

Never run the rollback SQL while Plano sign-in must keep working; it removes
the Plano routing for every head until the rows are cut over again.
