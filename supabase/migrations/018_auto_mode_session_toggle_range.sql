-- ============================================================================
-- Migration 018: Auto (Continuous) Mode Individual Lunch / Dinner Range Control
-- Rule:
--   - In 'daily' mode: set_my_meal updates only TOMORROW (v_today + 1) for p_session.
--   - In 'continuous' (Auto) mode: set_my_meal updates TOMORROW and all upcoming
--     scheduled days (v_today + 1 through v_today + 60 days) ONLY for p_session
--     ('lunch' or 'dinner'), leaving the other session untouched.
--   - Today (<= v_today) and past dates remain permanently locked and untouched.
-- ============================================================================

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
  v_horizon date;
  v_d date;
  v_active boolean;
  v_mode text;
  v_row public.meals%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT is_active, meal_mode
  INTO v_active, v_mode
  FROM public.profiles
  WHERE id = v_uid;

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

  v_target_date := (v_sched.local_date + interval '1 day')::date;

  IF v_mode = 'continuous' THEN
    v_horizon := (v_sched.local_date + interval '60 days')::date;
    v_d := v_target_date;
    WHILE v_d <= v_horizon LOOP
      INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
      VALUES (v_uid, v_d, p_session, p_status, v_uid)
      ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
      DO UPDATE SET
        status = EXCLUDED.status,
        updated_by = v_uid,
        updated_at = now();

      IF v_d = v_target_date THEN
        SELECT * INTO v_row
        FROM public.meals
        WHERE member_id = v_uid AND meals.meal_date = v_d AND meals.session = p_session;
      END IF;

      v_d := (v_d + interval '1 day')::date;
    END LOOP;
  ELSE
    INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
    VALUES (v_uid, v_target_date, p_session, p_status, v_uid)
    ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
    DO UPDATE SET
      status = EXCLUDED.status,
      updated_by = v_uid,
      updated_at = now()
    RETURNING * INTO v_row;
  END IF;

  INSERT INTO public.meal_change_logs (
    member_id, meal_date, session, selected_status, changed_by, change_source, note
  )
  VALUES (
    v_uid,
    v_target_date,
    p_session,
    p_status,
    v_uid,
    'member',
    CASE
      WHEN v_mode = 'continuous' THEN 'Session toggle (Auto mode all upcoming days)'
      ELSE NULL
    END
  );

  RETURN QUERY SELECT v_row.meal_date, v_row.session, v_row.status, v_row.updated_at;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_meal(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
