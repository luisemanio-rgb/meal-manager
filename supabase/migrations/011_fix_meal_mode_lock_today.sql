-- ============================================================================
-- Migration 011: Preserve Past & Today's Locked Meals Across Meal Mode Switches
-- Rules:
--   1. Past dates (< today) and Today (<= today) are NEVER altered or erased when
--      switching Daily <-> Auto (Continuous).
--   2. Switching Daily -> Auto (Continuous) freezes Today as OFF (if unset) so
--      today or prior off days are NEVER retroactively charged; it enables ON
--      starting from TOMORROW (current_meal_date() + 1) for the next 45 days.
--   3. Switching Auto (Continuous) -> Daily freezes Today as ON (preserving
--      consumed meals) and resets ONLY future dates (> today) to OFF.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_my_meal_mode(p_mode text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := public.current_meal_date();
  v_tomorrow date := (public.current_meal_date() + interval '1 day')::date;
  v_horizon date := (public.current_meal_date() + interval '45 days')::date;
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

  SELECT meal_mode INTO v_old_mode
  FROM public.profiles
  WHERE id = v_uid;

  -- Freeze TODAY's locked status before changing profile meal_mode so today or prior days never flip or disappear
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
    -- Populate future days starting TOMORROW (never today or past dates)
    v_d := v_tomorrow;
    WHILE v_d <= v_horizon LOOP
      INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
      VALUES
        (v_uid, v_d, 'lunch', 'ON', v_uid),
        (v_uid, v_d, 'dinner', 'ON', v_uid)
      ON CONFLICT ON CONSTRAINT meals_unique_member_date_session DO NOTHING;
      v_d := (v_d + interval '1 day')::date;
    END LOOP;
  ELSE
    -- Switching back to Daily: reset ONLY future unconsumed dates (> today); NEVER touch meal_date <= today
    UPDATE public.meals
    SET status = 'OFF', updated_by = v_uid, updated_at = now()
    WHERE member_id = v_uid
      AND meal_date > v_today
      AND status = 'ON';
  END IF;

  RETURN p_mode;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_my_meal_mode(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
