ALTER TABLE public.prospectus
  DROP CONSTRAINT IF EXISTS prospectus_lab_sessions_per_week_check,
  ADD CONSTRAINT prospectus_lab_sessions_per_week_check
    CHECK ((lab_sessions_per_week >= 1) AND (lab_sessions_per_week <= 4));
