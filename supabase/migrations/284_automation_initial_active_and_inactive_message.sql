-- ==============================================================================
-- Migration 284: Automation Initial Round Active Status & Inactive Message
-- ==============================================================================
-- Allows dealers to choose whether auto-created rounds start active (open for
-- betting immediately) or paused (inactive, waiting for dealer to toggle on),
-- and customize the message shown to members who try to bet while paused.
-- When round_initial_active = false, the auto-create cron skips sending the
-- open-round LINE notification to members.
-- ==============================================================================

ALTER TABLE public.dealer_automation_jobs
    ADD COLUMN IF NOT EXISTS round_initial_active BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS round_inactive_message TEXT DEFAULT 'ขณะนี้ระบบปิดรับแทงอยู่ กรุณารอให้ระบบเปิดรับก่อนนะคะ';

COMMENT ON COLUMN public.dealer_automation_jobs.round_initial_active IS
    'Whether rounds created by this automation start with is_active = true (ready to accept bets) or false (paused until dealer activates).';

COMMENT ON COLUMN public.dealer_automation_jobs.round_inactive_message IS
    'Message returned to members when they try to submit bets while the round is paused (is_active = false).';

NOTIFY pgrst, 'reload schema';
