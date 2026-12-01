-- ============================================================================
-- Migration 004: Secure Initial Admin Bootstrap & Role Management
-- ============================================================================

-- One-time initial Admin promotion function.
-- Can ONLY be executed from Supabase SQL Editor (postgres / service_role).
-- Refuses to execute if an Admin already exists in public.profiles.
CREATE OR REPLACE FUNCTION public.promote_initial_admin(target_email text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_count integer;
  v_user_id uuid;
BEGIN
  SELECT COUNT(*) INTO v_admin_count FROM public.profiles WHERE role = 'admin';
  IF v_admin_count > 0 THEN
    RAISE EXCEPTION 'An Admin account already exists. Use the Admin Panel to manage additional roles.';
  END IF;

  SELECT id INTO v_user_id FROM public.profiles WHERE lower(email) = lower(trim(target_email));
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'No user profile found for email: %. Create the user in Supabase Auth first.', target_email;
  END IF;

  UPDATE public.profiles
  SET role = 'admin', is_active = true, updated_at = now()
  WHERE id = v_user_id;

  RETURN 'Successfully promoted ' || lower(trim(target_email)) || ' to initial Admin.';
END;
$$;

-- Revoke public/authenticated execution of bootstrap function so no frontend user can ever call it
REVOKE ALL ON FUNCTION public.promote_initial_admin(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.promote_initial_admin(text) FROM anon;
REVOKE ALL ON FUNCTION public.promote_initial_admin(text) FROM authenticated;

-- Admin-only RPC to manage member roles (member <-> accountant, or promote co-admin) and active status
CREATE OR REPLACE FUNCTION public.admin_update_member_access(
  p_member_id uuid,
  p_role text,
  p_is_active boolean
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated public.profiles%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin access required.';
  END IF;

  IF p_role NOT IN ('admin', 'accountant', 'member') THEN
    RAISE EXCEPTION 'Invalid role.';
  END IF;

  IF p_member_id = auth.uid() AND (p_role <> 'admin' OR p_is_active = false) THEN
    RAISE EXCEPTION 'You cannot demote or deactivate your own active Admin account.';
  END IF;

  UPDATE public.profiles
  SET role = p_role, is_active = p_is_active, updated_at = now()
  WHERE id = p_member_id
  RETURNING * INTO v_updated;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member not found.';
  END IF;

  RETURN v_updated;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_update_member_access(uuid, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.evaluate_meal_schedule(timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_meal_date() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_meal(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_member_meal(uuid, date, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_bulk_set_today_meals(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_daily_meal_sheet(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_financial_summary(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_monthly_financial_sheet(text) TO authenticated;
