-- Migration 265: Add is_admin_group flag to line_groups
-- Allows dealers to designate specific LINE groups as "admin groups" so that
-- dealer-wide / sensitive admin commands (e.g. /กำไร, overall /สรุป, /ยอดรวม, /โพยถูก)
-- cannot accidentally expose member-wide data inside member groups.
ALTER TABLE public.line_groups
    ADD COLUMN IF NOT EXISTS is_admin_group BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.line_groups.is_admin_group IS
    'True for designated admin groups where dealer-wide and admin-only LINE bot commands are permitted. False (default) for member groups.';
