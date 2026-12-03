-- ============================================================================
-- Migration 019: Admin User Creation & Full Member Account Access RPCs
-- Features:
--   1. admin_finalize_created_user: After Admin signs up a user via isolated
--      client, confirms email immediately so user can log in without waiting
--      for inbox verification, and applies role/active/profile details.
--   2. admin_update_member_profile: Allows Admin to edit any user's profile
--      details, role, active flag, and meal_mode (Daily <-> Auto Continuous),
--      preserving today/past meal records while updating upcoming dates.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_finalize_created_user(
  p_user_id uuid,
  p_full_name text,
  p_phone text DEFAULT NULL,
  p_room_number text DEFAULT NULL,
  p_role text DEFAULT 'member',
  p_is_active boolean DEFAULT true
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_row public.profiles%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin access required.';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID is required.';
  END IF;

  IF NULLIF(trim(COALESCE(p_full_name, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Full name is required.';
  END IF;

  IF p_role NOT IN ('member', 'accountant', 'admin') THEN
    RAISE EXCEPTION 'Invalid role. Must be member, accountant, or admin.';
  END IF;

  -- Confirm email immediately so Admin-created accounts can log in right away
  UPDATE auth.users
  SET
    email_confirmed_at = COALESCE(email_confirmed_at, now()),
    raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object(
      'full_name', trim(p_full_name),
      'phone', NULLIF(trim(COALESCE(p_phone, '')), ''),
      'room_number', NULLIF(trim(COALESCE(p_room_number, '')), '')
    ),
    updated_at = now()
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Auth user account not found.';
  END IF;

  UPDATE public.profiles
  SET
    full_name = trim(p_full_name),
    phone = NULLIF(trim(COALESCE(p_phone, '')), ''),
    room_number = NULLIF(trim(COALESCE(p_room_number, '')), ''),
    role = p_role,
    is_active = COALESCE(p_is_active, true),
    updated_at = now()
  WHERE id = p_user_id
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    INSERT INTO public.profiles (id, full_name, email, phone, room_number, role, is_active)
    SELECT
      u.id,
      trim(p_full_name),
      lower(u.email),
      NULLIF(trim(COALESCE(p_phone, '')), ''),
      NULLIF(trim(COALESCE(p_room_number, '')), ''),
      p_role,
      COALESCE(p_is_active, true)
    FROM auth.users u
    WHERE u.id = p_user_id
    RETURNING * INTO v_row;
  END IF;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_member_profile(
  p_member_id uuid,
  p_full_name text,
  p_phone text DEFAULT NULL,
  p_room_number text DEFAULT NULL,
  p_role text DEFAULT 'member',
  p_is_active boolean DEFAULT true,
  p_meal_mode text DEFAULT 'daily'
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_old_mode text;
  v_today date := public.current_meal_date();
  v_tomorrow date := (public.current_meal_date() + interval '1 day')::date;
  v_horizon date := (public.current_meal_date() + interval '60 days')::date;
  v_preserved_today text;
  v_d date;
  v_row public.profiles%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin access required.';
  END IF;

  IF p_member_id IS NULL THEN
    RAISE EXCEPTION 'Member ID is required.';
  END IF;

  IF NULLIF(trim(COALESCE(p_full_name, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Full name is required.';
  END IF;

  IF p_role NOT IN ('member', 'accountant', 'admin') THEN
    RAISE EXCEPTION 'Invalid role. Must be member, accountant, or admin.';
  END IF;

  IF p_meal_mode NOT IN ('daily', 'continuous') THEN
    RAISE EXCEPTION 'Invalid meal mode. Must be daily or continuous.';
  END IF;

  IF p_member_id = v_admin_id AND (p_role <> 'admin' OR NOT COALESCE(p_is_active, true)) THEN
    RAISE EXCEPTION 'You cannot remove your own Admin privileges or deactivate yourself.';
  END IF;

  SELECT meal_mode INTO v_old_mode
  FROM public.profiles
  WHERE id = p_member_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member account not found.';
  END IF;

  IF p_meal_mode IS DISTINCT FROM v_old_mode THEN
    v_preserved_today := CASE WHEN v_old_mode = 'continuous' THEN 'ON' ELSE 'OFF' END;

    INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
    VALUES
      (p_member_id, v_today, 'lunch', v_preserved_today, v_admin_id),
      (p_member_id, v_today, 'dinner', v_preserved_today, v_admin_id)
    ON CONFLICT ON CONSTRAINT meals_unique_member_date_session DO NOTHING;

    IF p_meal_mode = 'continuous' THEN
      v_d := v_tomorrow;
      WHILE v_d <= v_horizon LOOP
        INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
        VALUES
          (p_member_id, v_d, 'lunch', 'ON', v_admin_id),
          (p_member_id, v_d, 'dinner', 'ON', v_admin_id)
        ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
        DO UPDATE SET
          status = 'ON',
          updated_by = v_admin_id,
          updated_at = now();
        v_d := (v_d + interval '1 day')::date;
      END LOOP;
    ELSE
      UPDATE public.meals
      SET status = 'OFF', updated_by = v_admin_id, updated_at = now()
      WHERE member_id = p_member_id
        AND meal_date > v_today
        AND status <> 'OFF';
    END IF;
  END IF;

  UPDATE public.profiles
  SET
    full_name = trim(p_full_name),
    phone = NULLIF(trim(COALESCE(p_phone, '')), ''),
    room_number = NULLIF(trim(COALESCE(p_room_number, '')), ''),
    role = p_role,
    is_active = COALESCE(p_is_active, true),
    meal_mode = p_meal_mode,
    updated_at = now()
  WHERE id = p_member_id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_finalize_created_user(uuid, text, text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_finalize_created_user(uuid, text, text, text, text, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_update_member_profile(uuid, text, text, text, text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_update_member_profile(uuid, text, text, text, text, boolean, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
