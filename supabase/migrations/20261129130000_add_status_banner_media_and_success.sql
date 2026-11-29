-- CoE-NNECT migration: richer system-status notices.
--
-- Adds a green `success` severity for completed work/new updates, optional
-- looping GIF media, and an allowlisted title animation. Media lives in a
-- public Supabase Storage bucket; only the hidden administrator account can
-- upload, replace, or remove objects.

-- ---------------------------------------------------------------------------
-- system_status columns and constraints
-- ---------------------------------------------------------------------------

ALTER TABLE public.system_status
    ADD COLUMN IF NOT EXISTS gif_url text,
    ADD COLUMN IF NOT EXISTS title_animation text DEFAULT 'none'::text NOT NULL;

ALTER TABLE public.system_status
    DROP CONSTRAINT IF EXISTS system_status_severity_check;

ALTER TABLE public.system_status
    ADD CONSTRAINT system_status_severity_check
    CHECK (
        severity = ANY (
            ARRAY[
                'info'::text,
                'success'::text,
                'warning'::text,
                'critical'::text,
                'maintenance'::text
            ]
        )
    );

ALTER TABLE public.system_status
    DROP CONSTRAINT IF EXISTS system_status_title_animation_check;

ALTER TABLE public.system_status
    ADD CONSTRAINT system_status_title_animation_check
    CHECK (
        title_animation = ANY (
            ARRAY[
                'none'::text,
                'fade'::text,
                'float'::text,
                'pop'::text,
                'glow'::text
            ]
        )
    );

COMMENT ON COLUMN public.system_status.gif_url IS
    'Public Supabase Storage URL for the notice GIF.';

COMMENT ON COLUMN public.system_status.title_animation IS
    'Allowlisted CSS effect applied to the notice title.';

-- ---------------------------------------------------------------------------
-- Public GIF storage bucket
-- ---------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'system-status-media',
    'system-status-media',
    true,
    8388608,
    ARRAY['image/gif']::text[]
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Anonymous and authenticated users need read access because the status
-- banner is rendered on the login page. The bucket is public, so browsers
-- can fetch the object URL directly without an API call.
DROP POLICY IF EXISTS system_status_media_public_read ON storage.objects;
CREATE POLICY system_status_media_public_read
    ON storage.objects FOR SELECT TO anon
    USING (bucket_id = 'system-status-media');

DROP POLICY IF EXISTS system_status_media_authenticated_read ON storage.objects;
CREATE POLICY system_status_media_authenticated_read
    ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'system-status-media');

-- Writes stay administrator-only and are scoped to the banners folder.
DROP POLICY IF EXISTS system_status_media_admin_insert ON storage.objects;
CREATE POLICY system_status_media_admin_insert
    ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'system-status-media'
        AND public.current_user_role() = 'administrator'::public.user_role
        AND (storage.foldername(name))[1] = 'banners'
    );

DROP POLICY IF EXISTS system_status_media_admin_update ON storage.objects;
CREATE POLICY system_status_media_admin_update
    ON storage.objects FOR UPDATE TO authenticated
    USING (
        bucket_id = 'system-status-media'
        AND public.current_user_role() = 'administrator'::public.user_role
    )
    WITH CHECK (
        bucket_id = 'system-status-media'
        AND public.current_user_role() = 'administrator'::public.user_role
    );

DROP POLICY IF EXISTS system_status_media_admin_delete ON storage.objects;
CREATE POLICY system_status_media_admin_delete
    ON storage.objects FOR DELETE TO authenticated
    USING (
        bucket_id = 'system-status-media'
        AND public.current_user_role() = 'administrator'::public.user_role
    );
