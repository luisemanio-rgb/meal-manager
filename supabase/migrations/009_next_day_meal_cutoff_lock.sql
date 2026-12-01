-- ============================================================================
-- Migration 009: Next-Day Booking & Midnight Permanent Cut-Off Lock
-- Rule:
--   - Members CANNOT alter today's meals (locked permanently at 12:00 AM midnight).
--   - During today's open window (default 10:00 AM -> 11:59 PM Asia/Dhaka),
--     members toggle TOMORROW's meals (current_meal_date() + 1).
--   - After 12:00 AM midnight, yesterday's tomorrow becomes today and locks permanently.
--   - Admin retains emergency override permissions on any date.
-- ============================================================================

-- 1. Enforce next-day-only member writes in RLS on public.meals
DROP POLICY IF EXISTS meals_insert_member_or_admin ON public.meals;
CREATE POLICY meals_insert_member_or_admin
  ON public.meals FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (
      member_id = auth.uid()
      AND meal_date > public.current_meal_date()
      AND (SELECT is_open FROM public.evaluate_meal_schedule(now())) = true
    )
  );

DROP POLICY IF EXISTS meals_update_member_or_admin ON public.meals;
CREATE POLICY meals_update_member_or_admin
  ON public.meals FOR UPDATE
  TO authenticated
  USING (
    public.is_admin()
    OR (
      member_id = auth.uid()
      AND meal_date > public.current_meal_date()
      AND (SELECT is_open FROM public.evaluate_meal_schedule(now())) = true
    )
  )
  WITH CHECK (
    public.is_admin()
    OR (
      member_id = auth.uid()
      AND meal_date > public.current_meal_date()
      AND (SELECT is_open FROM public.evaluate_meal_schedule(now())) = true
    )
  );

-- 2. Member RPC: Set TOMORROW's Lunch or Dinner status before midnight cut-off
CREATE OR REPLACE FUNCTION public.set_my_meal(p_session text, p_status text)
RETURNS TABLE (
  meal_date date,
  session text,
  status text,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sched record;
  v_target_date date;
  v_active boolean;
  v_row public.meals%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT is_active INTO v_active FROM public.profiles WHERE id = v_uid;
  IF NOT COALESCE(v_active, false) THEN
    RAISE EXCEPTION 'Your account is inactive. Contact the Admin.';
  END IF;

  IF p_session NOT IN ('lunch', 'dinner') THEN
    RAISE EXCEPTION 'Invalid session. Must be lunch or dinner.';
  END IF;

  IF p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid status. Must be ON or OFF.';
  END IF;

  SELECT * INTO v_sched FROM public.evaluate_meal_schedule(now());

  IF NOT v_sched.is_open THEN
    RAISE EXCEPTION '%', v_sched.status_message;
  END IF;

  -- Members always book/cancel TOMORROW's meals before 12:00 AM midnight; today is permanently locked
  v_target_date := (v_sched.local_date + interval '1 day')::date;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES (v_uid, v_target_date, p_session, p_status, v_uid)
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
  DO UPDATE SET
    status = EXCLUDED.status,
    updated_by = v_uid,
    updated_at = now()
  RETURNING * INTO v_row;

  INSERT INTO public.meal_change_logs (
    member_id, meal_date, session, selected_status, changed_by, change_source
  )
  VALUES (
    v_uid, v_target_date, p_session, p_status, v_uid, 'member'
  );

  RETURN QUERY SELECT v_row.meal_date, v_row.session, v_row.status, v_row.updated_at;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_meal(text, text) TO authenticated;

-- 3. Atomic "Both ON / Both OFF" RPC for TOMORROW before midnight cut-off
CREATE OR REPLACE FUNCTION public.set_my_both_meals(p_status text)
RETURNS date
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sched record;
  v_target_date date;
  v_active boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT is_active INTO v_active FROM public.profiles WHERE id = v_uid;
  IF NOT COALESCE(v_active, false) THEN
    RAISE EXCEPTION 'Your account is inactive. Contact the Admin.';
  END IF;

  IF p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid status. Must be ON or OFF.';
  END IF;

  SELECT * INTO v_sched FROM public.evaluate_meal_schedule(now());

  IF NOT v_sched.is_open THEN
    RAISE EXCEPTION '%', v_sched.status_message;
  END IF;

  v_target_date := (v_sched.local_date + interval '1 day')::date;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES
    (v_uid, v_target_date, 'lunch', p_status, v_uid),
    (v_uid, v_target_date, 'dinner', p_status, v_uid)
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
  DO UPDATE SET
    status = EXCLUDED.status,
    updated_by = v_uid,
    updated_at = now();

  INSERT INTO public.meal_change_logs (
    member_id, meal_date, session, selected_status, changed_by, change_source, note
  )
  VALUES
    (v_uid, v_target_date, 'lunch', p_status, v_uid, 'member', 'Both meals quick toggle'),
    (v_uid, v_target_date, 'dinner', p_status, v_uid, 'member', 'Both meals quick toggle');

  RETURN v_target_date;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_both_meals(text) TO authenticated;

-- 4. Update set_my_meal_mode: switching to continuous ensures TOMORROW has ON rows (today remains locked)
CREATE OR REPLACE FUNCTION public.set_my_meal_mode(p_mode text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tomorrow date := (public.current_meal_date() + interval '1 day')::date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_mode NOT IN ('daily', 'continuous') THEN
    RAISE EXCEPTION 'Invalid mode. Must be daily or continuous.';
  END IF;

  UPDATE public.profiles
  SET meal_mode = p_mode, updated_at = now()
  WHERE id = v_uid;

  IF p_mode = 'continuous' THEN
    INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
    VALUES
      (v_uid, v_tomorrow, 'lunch', 'ON', v_uid),
      (v_uid, v_tomorrow, 'dinner', 'ON', v_uid)
    ON CONFLICT ON CONSTRAINT meals_unique_member_date_session DO NOTHING;
  END IF;

  RETURN p_mode;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_meal_mode(text) TO authenticated;

-- 5. Update save_my_meal_schedule: today and past dates are permanently locked for members
CREATE OR REPLACE FUNCTION public.save_my_meal_schedule(
  p_start_date date,
  p_end_date date,
  p_status text,
  p_apply_lunch boolean DEFAULT true,
  p_apply_dinner boolean DEFAULT true,
  p_note text DEFAULT NULL
)
RETURNS public.member_meal_schedules
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_active boolean;
  v_sched record;
  v_d date;
  v_row public.member_meal_schedules%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT is_active INTO v_active FROM public.profiles WHERE id = v_uid;
  IF NOT COALESCE(v_active, false) THEN
    RAISE EXCEPTION 'Your account is inactive.';
  END IF;

  IF p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid status. Must be ON or OFF.';
  END IF;

  IF NOT p_apply_lunch AND NOT p_apply_dinner THEN
    RAISE EXCEPTION 'Select at least Lunch or Dinner.';
  END IF;

  IF p_end_date < p_start_date THEN
    RAISE EXCEPTION 'End date must be on or after start date.';
  END IF;

  IF (p_end_date - p_start_date) > 60 THEN
    RAISE EXCEPTION 'Schedule range cannot exceed 60 days at once.';
  END IF;

  SELECT * INTO v_sched FROM public.evaluate_meal_schedule(now());

  IF p_start_date <= v_sched.local_date THEN
    RAISE EXCEPTION 'Today (%) and past dates are permanently locked after 12:00 AM midnight. Schedule from tomorrow (%) or later.', v_sched.local_date, (v_sched.local_date + interval '1 day')::date;
  END IF;

  IF p_start_date = (v_sched.local_date + interval '1 day')::date AND NOT v_sched.is_open THEN
    RAISE EXCEPTION 'Selection for tomorrow (%) is currently locked (%).', p_start_date, v_sched.status_message;
  END IF;

  INSERT INTO public.member_meal_schedules (
    member_id, start_date, end_date, apply_lunch, apply_dinner, scheduled_status, note
  )
  VALUES (
    v_uid, p_start_date, p_end_date, p_apply_lunch, p_apply_dinner, p_status, NULLIF(trim(p_note), '')
  )
  RETURNING * INTO v_row;

  v_d := p_start_date;
  WHILE v_d <= p_end_date LOOP
    IF p_apply_lunch THEN
      INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
      VALUES (v_uid, v_d, 'lunch', p_status, v_uid)
      ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
      DO UPDATE SET status = EXCLUDED.status, updated_by = v_uid, updated_at = now();

      INSERT INTO public.meal_change_logs (
        member_id, meal_date, session, selected_status, changed_by, change_source, note
      )
      VALUES (
        v_uid, v_d, 'lunch', p_status, v_uid, 'member', COALESCE(NULLIF(trim(p_note), ''), 'Scheduled date range')
      );
    END IF;

    IF p_apply_dinner THEN
      INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
      VALUES (v_uid, v_d, 'dinner', p_status, v_uid)
      ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
      DO UPDATE SET status = EXCLUDED.status, updated_by = v_uid, updated_at = now();

      INSERT INTO public.meal_change_logs (
        member_id, meal_date, session, selected_status, changed_by, change_source, note
      )
      VALUES (
        v_uid, v_d, 'dinner', p_status, v_uid, 'member', COALESCE(NULLIF(trim(p_note), ''), 'Scheduled date range')
      );
    END IF;

    v_d := (v_d + interval '1 day')::date;
  END LOOP;

  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_my_meal_schedule(date, date, text, boolean, boolean, text) TO authenticated;

-- 6. Ensure public Today's Running Summary & Floor Members RPCs exist without column ambiguity
CREATE OR REPLACE FUNCTION public.get_today_running_summary(p_date date DEFAULT NULL)
RETURNS TABLE (
  meal_date date,
  room_number text,
  active_members bigint,
  lunch_on_count bigint,
  dinner_on_count bigint,
  total_running_meals bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_date date;
BEGIN
  v_target_date := COALESCE(p_date, public.current_meal_date());

  RETURN QUERY
  SELECT
    v_target_date AS meal_date,
    COALESCE(NULLIF(trim(p.room_number), ''), 'Unassigned Floor') AS room_number,
    COUNT(p.id)::bigint AS active_members,
    COUNT(*) FILTER (
      WHERE COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
    )::bigint AS lunch_on_count,
    COUNT(*) FILTER (
      WHERE COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
    )::bigint AS dinner_on_count,
    (
      COUNT(*) FILTER (
        WHERE COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
      ) +
      COUNT(*) FILTER (
        WHERE COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) = 'ON'
      )
    )::bigint AS total_running_meals
  FROM public.profiles p
  LEFT JOIN public.meals l
    ON l.member_id = p.id AND l.meal_date = v_target_date AND l.session = 'lunch'
  LEFT JOIN public.meals d
    ON d.member_id = p.id AND d.meal_date = v_target_date AND d.session = 'dinner'
  WHERE p.is_active = true
  GROUP BY 2
  ORDER BY 2 ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_today_running_summary(date) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_floor_running_members(
  p_date date DEFAULT NULL,
  p_room_number text DEFAULT NULL
)
RETURNS TABLE (
  full_name text,
  lunch_status text,
  dinner_status text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_date date;
BEGIN
  v_target_date := COALESCE(p_date, public.current_meal_date());

  RETURN QUERY
  SELECT
    p.full_name,
    COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END)::text AS lunch_status,
    COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END)::text AS dinner_status
  FROM public.profiles p
  LEFT JOIN public.meals l
    ON l.member_id = p.id AND l.meal_date = v_target_date AND l.session = 'lunch'
  LEFT JOIN public.meals d
    ON d.member_id = p.id AND d.meal_date = v_target_date AND d.session = 'dinner'
  WHERE p.is_active = true
    AND (
      p_room_number IS NULL
      OR COALESCE(NULLIF(trim(p.room_number), ''), 'Unassigned Floor') = trim(p_room_number)
    )
  ORDER BY p.full_name ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_floor_running_members(date, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
