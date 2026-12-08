/** Subset of the Plano Department Head profile CoE-NNECT relies on. */
export interface PlanoDeptHeadProfile {
  account_id: number;
  email: string;
  wmsu_id_number: string | null;
  is_department_head: boolean;
  account_status: string;
  department_code: string | null;
  department_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}

/** Tokens returned by Plano are deliberately not part of this contract. */
export interface PlanoLoginResult {
  profile: PlanoDeptHeadProfile;
}
