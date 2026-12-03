-- ==============================================================================
-- Migration 269: Interactive LINE group member onboarding state machine
-- ==============================================================================
-- Tracks pending choices & prompts when a new unbound member joins a bound LINE group:
--   - pending_choice       : waiting for member (or dealer/admin) to pick New Account or Assistant
--   - awaiting_email       : waiting for real email input to create auth + profile + member_code
--   - awaiting_primary_ref : waiting for 5-digit member_code or LINE UID of primary account
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.line_group_onboarding_states (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    line_group_id TEXT NOT NULL,
    dealer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    target_line_user_id TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT 'สมาชิกใหม่',
    step TEXT NOT NULL CHECK (step IN ('pending_choice', 'awaiting_email', 'awaiting_primary_ref')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'cancelled')),
    disable_auto_register BOOLEAN NOT NULL DEFAULT false,
    initiated_by_line_user_id TEXT,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 minutes'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT line_group_onboarding_states_group_uid_unique UNIQUE (line_group_id, target_line_user_id)
);

CREATE INDEX IF NOT EXISTS idx_line_group_onboarding_pending
    ON public.line_group_onboarding_states (line_group_id, status, expires_at);

ALTER TABLE public.line_group_onboarding_states ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Dealers can view their group onboarding states" ON public.line_group_onboarding_states;
CREATE POLICY "Dealers can view their group onboarding states"
    ON public.line_group_onboarding_states
    FOR SELECT
    USING (dealer_id = auth.uid());

DROP POLICY IF EXISTS "Admins can view all group onboarding states" ON public.line_group_onboarding_states;
CREATE POLICY "Admins can view all group onboarding states"
    ON public.line_group_onboarding_states
    FOR SELECT
    USING (
        EXISTS (
            SELECT 1 FROM public.profiles
            WHERE id = auth.uid() AND role IN ('superadmin', 'admin')
        )
    );

NOTIFY pgrst, 'reload schema';
