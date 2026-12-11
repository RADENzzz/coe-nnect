export interface PlanoPasswordProfile {
  role?: string | null;
  authProvider?: 'local' | 'plano' | null;
}

/**
 * Mirrors the backend rule in UsersService.changeOwnPassword: a row marked
 * `plano` is always Plano-managed, and a Department Head is Plano-managed
 * whenever the provider probe says Plano is enabled.
 */
export function isPlanoManagedPassword(
  profile: PlanoPasswordProfile | null | undefined,
  departmentHeadProvider: 'local' | 'plano' | undefined,
): boolean {
  if (!profile) return false;
  return (
    profile.authProvider === 'plano' ||
    (profile.role === 'department_head' && departmentHeadProvider === 'plano')
  );
}
