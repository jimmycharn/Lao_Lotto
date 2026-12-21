-- Migration 293: Add is_advance_transfer flag to bet_transfers
-- Marks pre-layoff / advance transfers made before (or ahead of) incoming member bets.
-- Backward-compatible: defaults to FALSE for all existing transfers.

ALTER TABLE public.bet_transfers
ADD COLUMN IF NOT EXISTS is_advance_transfer BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.bet_transfers.is_advance_transfer IS
  'TRUE when the dealer pre-transferred (ตีออกล่วงหน้า) this bet before matching member submissions arrived.';
