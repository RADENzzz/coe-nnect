import { useQuery } from '@tanstack/react-query';
import { fetchAuthProviders } from '../api/auth.api';

/** Cached capability probe; a failure simply hides the Plano hint. */
export function useAuthProviders() {
  return useQuery({
    queryKey: ['auth-providers'],
    queryFn: fetchAuthProviders,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}
