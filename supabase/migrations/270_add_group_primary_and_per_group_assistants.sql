-- ==============================================================================
-- Migration 270: Group-primary binding mode & per-group LINE key-in assistants
-- ==============================================================================
-- 1. Add public.line_groups.group_binding_mode ('single_primary' | 'multi_member')
--    - Backfill existing rows to 'multi_member' so live groups stay unchanged.
--    - Set DEFAULT 'single_primary' for all newly created groups.
-- 2. Add public.line_groups.primary_profile_id referencing public.profiles(id)
-- 3. Create public.line_group_assistants keyed by (line_group_id, line_user_id)
--    so a single LINE UID can act as key-in assistant across multiple groups.
--    Default can_view_summary = false (must be explicitly enabled by dealer).
-- ==============================================================================

-- 1. Extend line_groups safely without deleting or altering historical bets
ALTER TABLE public.line_groups
    ADD COLUMN IF NOT EXISTS group_binding_mode TEXT;

UPDATE public.line_groups
SET group_binding_mode = 'multi_member'
WHERE group_binding_mode IS NULL;

ALTER TABLE public.line_groups
    ALTER COLUMN group_binding_mode SET DEFAULT 'single_primary';

ALTER TABLE public.line_groups
    ALTER COLUMN group_binding_mode SET NOT NULL;

ALTER TABLE public.line_groups
    DROP CONSTRAINT IF EXISTS line_groups_binding_mode_check;
ALTER TABLE public.line_groups
    ADD CONSTRAINT line_groups_binding_mode_check
    CHECK (group_binding_mode IN ('single_primary', 'multi_member'));

ALTER TABLE public.line_groups
    ADD COLUMN IF NOT EXISTS primary_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_line_groups_primary_profile_id
    ON public.line_groups (primary_profile_id)
    WHERE primary_profile_id IS NOT NULL;

-- 2. Create per-group assistant permissions table (1 LINE UID can assist unlimited groups)
CREATE TABLE IF NOT EXISTS public.line_group_assistants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    line_group_id TEXT NOT NULL,
    dealer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    line_user_id TEXT NOT NULL,
    assistant_name TEXT,
    source_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    can_view_summary BOOLEAN NOT NULL DEFAULT false,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT line_group_assistants_group_uid_unique UNIQUE (line_group_id, line_user_id)
);

CREATE INDEX IF NOT EXISTS idx_line_group_assistants_group_active
    ON public.line_group_assistants (line_group_id, line_user_id)
    WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_line_group_assistants_dealer
    ON public.line_group_assistants (dealer_id, line_group_id);

ALTER TABLE public.line_group_assistants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Dealers can manage their line group assistants" ON public.line_group_assistants;
CREATE POLICY "Dealers can manage their line group assistants"
    ON public.line_group_assistants
    FOR ALL
    USING (dealer_id = auth.uid())
    WITH CHECK (dealer_id = auth.uid());

DROP POLICY IF EXISTS "Superadmins have full access to line group assistants" ON public.line_group_assistants;
CREATE POLICY "Superadmins have full access to line group assistants"
    ON public.line_group_assistants
    FOR ALL
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role IN ('superadmin', 'admin')
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role IN ('superadmin', 'admin')
        )
    );

DROP POLICY IF EXISTS "Group primary owners can view their group assistants" ON public.line_group_assistants;
CREATE POLICY "Group primary owners can view their group assistants"
    ON public.line_group_assistants
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.line_groups lg
            WHERE lg.line_group_id = line_group_assistants.line_group_id
              AND lg.primary_profile_id = auth.uid()
        )
    );

NOTIFY pgrst, 'reload schema';
