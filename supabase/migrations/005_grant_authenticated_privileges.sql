-- ============================================================================
-- Migration 005: Explicit Schema & Table Grants for `authenticated` Role
-- Required when Supabase "Grant API access to new tables automatically" is off.
-- RLS policies still strictly enforce per-row and per-role security.
-- ============================================================================

GRANT USAGE ON SCHEMA public TO authenticated;

GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, UPDATE ON public.meal_automation_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meals TO authenticated;
GRANT SELECT, INSERT ON public.meal_change_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.deposits TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.expenses TO authenticated;

-- Backfill profiles for any auth.users created before trigger/grants were applied
INSERT INTO public.profiles (id, full_name, email, phone, room_number, role, is_active)
SELECT
  u.id,
  COALESCE(NULLIF(trim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(COALESCE(u.email, 'Member'), '@', 1)),
  lower(u.email),
  NULLIF(trim(u.raw_user_meta_data ->> 'phone'), ''),
  NULLIF(trim(u.raw_user_meta_data ->> 'room_number'), ''),
  'member',
  true
FROM auth.users u
ON CONFLICT (id) DO NOTHING;
