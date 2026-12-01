-- ============================================================================
-- Migration 011: Preserve Today's Locked Meals When Switching Meal Mode
-- Prevents switching Daily <-> Auto (Continuous) from retroactively turning
-- today's locked meals ON (and charging today's 2 PM / 8 PM expenses) or OFF.
-- Mode changes take effect from TOMORROW (current_meal_date() + 1) onwards.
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
  v_old_mode text;
  v_preserved_today_status text;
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

  -- Freeze today's locked status before changing profile meal_mode so today never flips retroactively
  v_preserved_today_status := CASE WHEN v_old_mode = 'continuous' THEN 'ON' ELSE 'OFF' END;

  INSERT INTO public.meals (member_id, meal_date, session, status, updated_by)
  VALUES
    (v_uid, v_today, 'lunch', v_preserved_today_status, v_uid),
    (v_uid, v_today, 'dinner', v_preserved_today_status, v_uid)
  ON CONFLICT ON CONSTRAINT meals_unique_member_date_session DO NOTHING;

  UPDATE public.profiles
  SET meal_mode = p_mode, updated_at = now()
  WHERE id = v_uid;

  -- Switching to Auto (Continuous) activates from TOMORROW onwards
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

NOTIFY pgrst, 'reload schema';
