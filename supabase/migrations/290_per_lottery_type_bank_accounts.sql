-- Migration: 290_per_lottery_type_bank_accounts.sql
-- Description:
-- Support per-lottery-type bank account assignments on user_dealer_memberships
-- for both dealer receiving accounts (member -> dealer) and member payout accounts (dealer -> member).
-- Map keys: 'thai', 'lao', 'hanoi', 'malay', 'stock' -> UUID string of bank account.
-- Falls back to assigned_bank_account_id / member_bank_account_id and then is_default when unset.

ALTER TABLE public.user_dealer_memberships
    ADD COLUMN IF NOT EXISTS assigned_bank_accounts_by_type JSONB DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS member_bank_accounts_by_type JSONB DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.user_dealer_memberships.assigned_bank_accounts_by_type
    IS 'Per-lottery-type dealer bank account ID map: { thai, lao, hanoi, malay, stock }';

COMMENT ON COLUMN public.user_dealer_memberships.member_bank_accounts_by_type
    IS 'Per-lottery-type member payout bank account ID map: { thai, lao, hanoi, malay, stock }';
