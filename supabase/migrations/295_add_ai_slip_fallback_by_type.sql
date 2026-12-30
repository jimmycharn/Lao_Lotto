-- Migration: 295_add_ai_slip_fallback_by_type.sql
-- Description: Allow dealers to opt-in trusted members per lottery type for AI Vision OCR slip reading
--              when SlipOK quota is exhausted (or no SlipOK key is configured) and for dealer-to-member payout slips.

ALTER TABLE public.user_dealer_memberships
    ADD COLUMN IF NOT EXISTS ai_slip_fallback_by_type JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.user_dealer_memberships.ai_slip_fallback_by_type IS
    'Per-lottery-type opt-in map (e.g. {"thai": true, "lao": true}) allowing AI OCR slip reading fallback when SlipOK quota is exhausted or for dealer-to-member payout slips.';
