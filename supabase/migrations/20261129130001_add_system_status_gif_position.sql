-- CoE-NNECT migration: configurable status GIF placement.
--
-- `left` and `right` are large-screen placements; the banner falls back to
-- `top` on phones using CSS layout, so the stored value stays simple.

ALTER TABLE public.system_status
    ADD COLUMN IF NOT EXISTS gif_position text NOT NULL DEFAULT 'top'::text;

ALTER TABLE public.system_status
    DROP CONSTRAINT IF EXISTS system_status_gif_position_check;

ALTER TABLE public.system_status
    ADD CONSTRAINT system_status_gif_position_check
    CHECK (
        gif_position = ANY (
            ARRAY[
                'top'::text,
                'bottom'::text,
                'left'::text,
                'right'::text
            ]
        )
    );

COMMENT ON COLUMN public.system_status.gif_position IS
    'GIF placement for the notice; left/right apply on large screens only.';
