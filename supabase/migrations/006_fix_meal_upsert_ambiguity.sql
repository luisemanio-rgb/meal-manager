-- ============================================================================
-- Migration 006:
-- 1. Fix ambiguous "meal_date" column reference in set_my_meal & admin_set_member_meal
-- 2. Add atomic set_my_both_meals(p_status) RPC for Both ON / Both OFF button
-- 3. Add member meal_mode ('daily' | 'continuous') + set_my_meal_mode RPC
-- 4. Add member_meal_schedules table + RLS + save/delete RPCs for date-range scheduling
-- ============================================================================

-- 1. Add meal_mode column to profiles ('daily' resets OFF at midnight, 'continuous' stays ON unless turned OFF)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS meal_mode text NOT NULL DEFAULT 'daily'
  CHECK (meal_mode IN ('daily', 'continuous'));

-- 2. Fix set_my_meal
CREATE OR REPLACE FUNCTION public.set_my_meal(
  p_session text,
  p_status text
)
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

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES (v_uid, v_sched.local_date, p_session, p_status, v_uid)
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
    v_uid, v_sched.local_date, p_session, p_status, v_uid, 'member'
  );

  RETURN QUERY SELECT v_row.meal_date, v_row.session, v_row.status, v_row.updated_at;
END;
$$;

-- 3. Fix admin_set_member_meal
CREATE OR REPLACE FUNCTION public.admin_set_member_meal(
  p_member_id uuid,
  p_meal_date date,
  p_session text,
  p_status text,
  p_note text DEFAULT NULL
)
RETURNS TABLE (
  member_id uuid,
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
  v_row public.meals%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin access required.';
  END IF;

  IF p_session NOT IN ('lunch', 'dinner') THEN
    RAISE EXCEPTION 'Invalid session.';
  END IF;

  IF p_status NOT IN ('ON', 'OFF') THEN
    RAISE EXCEPTION 'Invalid status.';
  END IF;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES (p_member_id, p_meal_date, p_session, p_status, auth.uid())
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
  DO UPDATE SET
    status = EXCLUDED.status,
    updated_by = auth.uid(),
    updated_at = now()
  RETURNING * INTO v_row;

  INSERT INTO public.meal_change_logs (
    member_id, meal_date, session, selected_status, changed_by, change_source, note
  )
  VALUES (
    p_member_id, p_meal_date, p_session, p_status, auth.uid(), 'admin_override', p_note
  );

  RETURN QUERY SELECT v_row.member_id, v_row.meal_date, v_row.session, v_row.status, v_row.updated_at;
END;
$$;

-- 4. Atomic "Both ON / Both OFF" RPC for today
CREATE OR REPLACE FUNCTION public.set_my_both_meals(p_status text)
RETURNS date
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sched record;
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

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES
    (v_uid, v_sched.local_date, 'lunch', p_status, v_uid),
    (v_uid, v_sched.local_date, 'dinner', p_status, v_uid)
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
  DO UPDATE SET
    status = EXCLUDED.status,
    updated_by = v_uid,
    updated_at = now();

  INSERT INTO public.meal_change_logs (
    member_id, meal_date, session, selected_status, changed_by, change_source, note
  )
  VALUES
    (v_uid, v_sched.local_date, 'lunch', p_status, v_uid, 'member', 'Both meals quick toggle'),
    (v_uid, v_sched.local_date, 'dinner', p_status, v_uid, 'member', 'Both meals quick toggle');

  RETURN v_sched.local_date;
END;
$$;

-- 5. Member preference: Daily Reset vs Continuous Auto-ON
CREATE OR REPLACE FUNCTION public.set_my_meal_mode(p_mode text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := public.current_meal_date();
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

  -- If switching to continuous auto-ON, ensure today has ON rows unless explicitly set OFF
  IF p_mode = 'continuous' THEN
    INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
    VALUES
      (v_uid, v_today, 'lunch', 'ON', v_uid),
      (v_uid, v_today, 'dinner', 'ON', v_uid)
    ON CONFLICT ON CONSTRAINT meals_unique_member_date_session DO NOTHING;
  END IF;

  RETURN p_mode;
END;
$$;

-- 6. Member Date-Range Meal Scheduling Table & RLS
CREATE TABLE IF NOT EXISTS public.member_meal_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  start_date date NOT NULL,
  end_date date NOT NULL,
  apply_lunch boolean NOT NULL DEFAULT true,
  apply_dinner boolean NOT NULL DEFAULT true,
  scheduled_status text NOT NULL CHECK (scheduled_status IN ('ON', 'OFF')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_meal_schedules_valid_range CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_member_meal_schedules_member ON public.member_meal_schedules (member_id, start_date);

DROP TRIGGER IF EXISTS trg_member_meal_schedules_touch ON public.member_meal_schedules;
CREATE TRIGGER trg_member_meal_schedules_touch
BEFORE UPDATE ON public.member_meal_schedules
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.member_meal_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_meal_schedules FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_meal_schedules TO authenticated;

DROP POLICY IF EXISTS schedules_select_own_or_admin ON public.member_meal_schedules;
CREATE POLICY schedules_select_own_or_admin
  ON public.member_meal_schedules FOR SELECT
  TO authenticated
  USING (member_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS schedules_write_own_or_admin ON public.member_meal_schedules;
CREATE POLICY schedules_write_own_or_admin
  ON public.member_meal_schedules FOR ALL
  TO authenticated
  USING (member_id = auth.uid() OR public.is_admin())
  WITH CHECK (member_id = auth.uid() OR public.is_admin());

-- 7. Save Date-Range Schedule & apply across dates
CREATE OR REPLACE FUNCTION public.save_member_meal_schedule(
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
  v_sched record;
  v_active boolean;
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

  IF p_start_date < v_sched.local_date THEN
    RAISE EXCEPTION 'Cannot schedule past dates (before %).', v_sched.local_date;
  END IF;

  IF p_start_date = v_sched.local_date AND NOT v_sched.is_open THEN
    RAISE EXCEPTION 'Today (%) is currently locked (%). Start the schedule from tomorrow or wait until selection opens.', v_sched.local_date, v_sched.status_message;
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

    v_d := v_d + 1;
  END LOOP;

  RETURN v_row;
END;
$$;

-- 8. Delete a schedule (reverts strictly future unserved meals > today)
CREATE OR REPLACE FUNCTION public.delete_member_meal_schedule(p_schedule_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := public.current_meal_date();
  v_row public.member_meal_schedules%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_row
  FROM public.member_meal_schedules
  WHERE id = p_schedule_id AND (member_id = v_uid OR public.is_admin());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Schedule not found or permission denied.';
  END IF;

  DELETE FROM public.meals
  WHERE member_id = v_row.member_id
    AND meal_date > v_today
    AND meal_date BETWEEN v_row.start_date AND v_row.end_date
    AND (
      (v_row.apply_lunch AND session = 'lunch')
      OR (v_row.apply_dinner AND session = 'dinner')
    );

  DELETE FROM public.member_meal_schedules WHERE id = v_row.id;
END;
$$;

-- 9. Update get_daily_meal_sheet so continuous-mode members default to ON unless explicitly set OFF
CREATE OR REPLACE FUNCTION public.get_daily_meal_sheet(p_date date DEFAULT NULL)
RETURNS TABLE (
  member_id uuid,
  full_name text,
  room_number text,
  role text,
  lunch_status text,
  dinner_status text,
  lunch_updated_at timestamptz,
  dinner_updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_date date;
BEGIN
  IF NOT public.is_accountant_or_admin() THEN
    RAISE EXCEPTION 'Permission denied: Admin or Accountant access required.';
  END IF;

  v_target_date := COALESCE(p_date, public.current_meal_date());

  RETURN QUERY
  SELECT
    p.id AS member_id,
    p.full_name,
    p.room_number,
    p.role,
    COALESCE(l.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) AS lunch_status,
    COALESCE(d.status, CASE WHEN p.meal_mode = 'continuous' THEN 'ON' ELSE 'OFF' END) AS dinner_status,
    l.updated_at AS lunch_updated_at,
    d.updated_at AS dinner_updated_at
  FROM public.profiles p
  LEFT JOIN public.meals l
    ON l.member_id = p.id AND l.meal_date = v_target_date AND l.session = 'lunch'
  LEFT JOIN public.meals d
    ON d.member_id = p.id AND d.meal_date = v_target_date AND d.session = 'dinner'
  WHERE p.is_active = true
  ORDER BY p.full_name ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_meal(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_member_meal(uuid, date, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_both_meals(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_meal_mode(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_member_meal_schedule(date, date, text, boolean, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_member_meal_schedule(uuid) TO authenticated;

-- Allow explicit 'online' payment_method in deposits alongside cash/bkash/nagad/bank/other
ALTER TABLE public.deposits DROP CONSTRAINT IF EXISTS deposits_payment_method_check;
ALTER TABLE public.deposits
  ADD CONSTRAINT deposits_payment_method_check
  CHECK (payment_method IN ('cash', 'online', 'bkash', 'nagad', 'bank', 'other'));

NOTIFY pgrst, 'reload schema';
