-- ==============================================================================
-- Migration 271: Default poy_format = 'full' for newly created LINE groups
-- ==============================================================================
-- Only changes the column DEFAULT for newly inserted/bound groups so existing
-- groups keep their current poy_format setting unchanged.
-- ==============================================================================

ALTER TABLE public.line_groups
    ALTER COLUMN poy_format SET DEFAULT 'full';

NOTIFY pgrst, 'reload schema';
