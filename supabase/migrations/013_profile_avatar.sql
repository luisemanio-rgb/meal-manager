-- ============================================================================
-- Migration 013: Profile Photo (Avatar) Support
-- Adds avatar_url column on public.profiles so members can upload/update
-- their profile photo inside Account & Security Settings.
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS avatar_url text;

NOTIFY pgrst, 'reload schema';
