-- ============================================================================
-- Migration 017: Auto (Continuous) Mode Both ON / Both OFF Full-Range Control
-- Rule:
--   - In 'daily' mode: Both ON / Both OFF affects only TOMORROW (v_today + 1).
--   - In 'continuous' (Auto) mode: Both ON / Both OFF updates TOMORROW and all
--     upcoming scheduled days (v_today + 1 through v_today + 60 days) so
--     turning Both OFF cancels all future auto-meals in Calendar, Live Monitor,
--     and daily 2 PM / 8 PM cost deductions, while Both ON re-enables them.
--   - Today (<= v_today) and past dates remain permanently locked and untouched.
-- ============================================================================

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
  v_horizon date;
  v_d date;
  v_active boolean;
  v_mode text;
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
      VALUES
        (v_uid, v_d, 'lunch', p_status, v_uid),
        (v_uid, v_d, 'dinner', p_status, v_uid)
      ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
      DO UPDATE SET
        status = EXCLUDED.status,
        updated_by = v_uid,
        updated_at = now();
      v_d := (v_d + interval '1 day')::date;
    END LOOP;
  ELSE
    INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
    VALUES
      (v_uid, v_target_date, 'lunch', p_status, v_uid),
      (v_uid, v_target_date, 'dinner', p_status, v_uid)
    ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
    DO UPDATE SET
      status = EXCLUDED.status,
      updated_by = v_uid,
      updated_at = now();
  END IF;

  INSERT INTO public.meal_change_logs (
    member_id, meal_date, session, selected_status, changed_by, change_source, note
  )
  VALUES
    (v_uid, v_target_date, 'lunch', p_status, v_uid, 'member',
      CASE WHEN v_mode = 'continuous' THEN 'Both meals toggle (Auto mode all upcoming days)' ELSE 'Both meals quick toggle' END),
    (v_uid, v_target_date, 'dinner', p_status, v_uid, 'member',
      CASE WHEN v_mode = 'continuous' THEN 'Both meals toggle (Auto mode all upcoming days)' ELSE 'Both meals quick toggle' END);

  RETURN v_target_date;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_both_meals(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
