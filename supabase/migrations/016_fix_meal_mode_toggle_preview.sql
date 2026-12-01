-- ============================================================================
-- Migration 016: Fix Meal Mode Toggle Back & Forth (Daily <-> Auto Continuous)
-- Root cause: Switching Auto -> Daily updated future meal rows (meal_date > today)
-- to 'OFF'. Switching back Daily -> Auto used ON CONFLICT ... DO NOTHING,
-- leaving those future rows stuck at 'OFF' in DB and in 30-Day Preview.
-- Fix: Switching to 'continuous' uses DO UPDATE SET status = 'ON' for future
-- dates (tomorrow..+45d), while strictly preserving today and past dates.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_my_meal_mode(p_mode text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sched record;
  v_today date;
  v_tomorrow date;
  v_horizon date;
  v_old_mode text;
  v_preserved_today_status text;
  v_d date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_mode NOT IN ('daily', 'continuous') THEN
    RAISE EXCEPTION 'Invalid mode. Must be daily or continuous.';
  END IF;

  SELECT * INTO v_sched FROM public.evaluate_meal_schedule(now());

  IF NOT v_sched.is_open THEN
    RAISE EXCEPTION 'Meal mode is currently locked: %', v_sched.status_message;
  END IF;

  v_today := v_sched.local_date;
  v_tomorrow := (v_today + interval '1 day')::date;
  v_horizon := (v_today + interval '45 days')::date;

  SELECT meal_mode INTO v_old_mode
  FROM public.profiles
  WHERE id = v_uid;

  -- Freeze TODAY's locked status before changing profile meal_mode
  v_preserved_today_status := CASE WHEN v_old_mode = 'continuous' THEN 'ON' ELSE 'OFF' END;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES
    (v_uid, v_today, 'lunch', v_preserved_today_status, v_uid),
    (v_uid, v_today, 'dinner', v_preserved_today_status, v_uid)
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session DO NOTHING;

  UPDATE public.profiles
  SET meal_mode = p_mode, updated_at = now()
  WHERE id = v_uid;

  IF p_mode = 'continuous' THEN
    v_d := v_tomorrow;
    WHILE v_d <= v_horizon LOOP
      INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
      VALUES
        (v_uid, v_d, 'lunch', 'ON', v_uid),
        (v_uid, v_d, 'dinner', 'ON', v_uid)
      ON CONFLICT ON CONSTRAINT meals_unique_member_date_session
      DO UPDATE SET
        status = 'ON',
        updated_by = v_uid,
        updated_at = now();
      v_d := (v_d + interval '1 day')::date;
    END LOOP;
  ELSE
    UPDATE public.meals
    SET status = 'OFF', updated_by = v_uid, updated_at = now()
    WHERE member_id = v_uid
      AND meal_date > v_today
      AND status <> 'OFF';
  END IF;

  RETURN p_mode;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_meal_mode(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
