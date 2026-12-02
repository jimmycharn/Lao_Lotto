-- Migration 266: Add inactive_message to lottery_rounds
-- Allows dealers to customize the notice shown to members (LINE Bot & Web App)
-- whenever a round's active toggle (is_active) is disabled ("ปิดอยู่").
ALTER TABLE public.lottery_rounds
    ADD COLUMN IF NOT EXISTS inactive_message TEXT NOT NULL DEFAULT 'ขณะนี้ระบบยังไม่เปิดรับแทง กรุณารอสักครู่';

COMMENT ON COLUMN public.lottery_rounds.inactive_message IS
    'Custom message displayed to members when round.is_active is false (disabled).';
