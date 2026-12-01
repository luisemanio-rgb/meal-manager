import type { MealAutomationSettings, MealMode, MealRecord, MealStatus } from '@/types/database';

export const DEFAULT_AUTOMATION_SETTINGS: MealAutomationSettings = {
  id: 1,
  automation_enabled: true,
  reset_time: '00:00:00',
  activation_time: '10:00:00',
  timezone: 'Asia/Dhaka',
  manual_override: 'none',
  override_date: null,
  updated_by: null,
  updated_at: new Date().toISOString(),
};

export type ScheduleReason =
  | 'open'
  | 'before_activation'
  | 'before_reset'
  | 'admin_disabled'
  | 'admin_opened'
  | 'automation_disabled';

export interface EvaluatedMealSchedule {
  localDate: string; // YYYY-MM-DD in configured timezone
  localTime: string; // HH:MM:SS in configured timezone
  monthKey: string; // YYYY-MM in configured timezone
  formattedDate: string;
  formattedTime: string;
  timezone: string;
  timezoneLabel: string;
  automationEnabled: boolean;
  resetTimeLabel: string;
  activationTimeLabel: string;
  manualOverride: MealAutomationSettings['manual_override'];
  overrideActive: boolean;
  isOpen: boolean;
  reason: ScheduleReason;
  statusMessage: string;
  previousDayClosedMessage: string;
}

/**
 * Formats an HH:MM or HH:MM:SS string into 12-hour format like "10:00 AM" or "12:00 AM".
 */
export function formatTime12Hour(timeStr: string): string {
  const [hRaw = '0', mRaw = '0'] = timeStr.split(':');
  const h = Number(hRaw);
  const m = Number(mRaw);
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}

/**
 * Normalizes HH:MM or HH:MM:SS into HH:MM:SS for consistent lexicographical comparison.
 */
export function normalizeTimeHMS(timeStr: string): string {
  const parts = timeStr.trim().split(':');
  const h = String(Number(parts[0] ?? 0)).padStart(2, '0');
  const m = String(Number(parts[1] ?? 0)).padStart(2, '0');
  const s = String(Number(parts[2] ?? 0)).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

/**
 * Converts a Date (UTC instant) into calendar date and wall-clock time in the target IANA timezone.
 * Independent of the visitor's browser local timezone.
 */
export function getZonedDateParts(now: Date, timeZone: string): {
  localDate: string;
  localTime: string;
  monthKey: string;
  formattedDate: string;
  formattedTime: string;
} {
  const partFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = partFormatter.formatToParts(now);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = p.value;
    }
  }

  // Some ICU implementations emit "24" for midnight when hour12 is false
  const hour = map.hour === '24' ? '00' : map.hour;
  const localDate = `${map.year}-${map.month}-${map.day}`;
  const localTime = `${hour}:${map.minute}:${map.second}`;
  const monthKey = `${map.year}-${map.month}`;

  const formattedDate = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(now);

  const formattedTime = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(now);

  return {
    localDate,
    localTime,
    monthKey,
    formattedDate,
    formattedTime,
  };
}

export function getTimezoneDisplayLabel(timeZone: string): string {
  if (timeZone === 'Asia/Dhaka') {
    return 'Bangladesh (UTC+06:00)';
  }
  return timeZone;
}

/**
 * Evaluates the automatic daily meal schedule deterministically for any Date instant and settings.
 * Mirrors PostgreSQL `evaluate_meal_schedule(p_now)`.
 */
export function evaluateMealSchedule(
  settings: MealAutomationSettings = DEFAULT_AUTOMATION_SETTINGS,
  now: Date = new Date()
): EvaluatedMealSchedule {
  const tz = settings.timezone || 'Asia/Dhaka';
  const { localDate, localTime, monthKey, formattedDate, formattedTime } = getZonedDateParts(now, tz);

  const resetHMS = normalizeTimeHMS(settings.reset_time || '00:00:00');
  const activationHMS = normalizeTimeHMS(settings.activation_time || '10:00:00');
  const resetTimeLabel = formatTime12Hour(resetHMS);
  const activationTimeLabel = formatTime12Hour(activationHMS);

  const overrideActive =
    settings.manual_override !== 'none' &&
    (!settings.override_date || settings.override_date === localDate);

  let isOpen = false;
  let reason: ScheduleReason = 'before_activation';
  let statusMessage = '';

  if (overrideActive) {
    if (settings.manual_override === 'force_closed') {
      isOpen = false;
      reason = 'admin_disabled';
      statusMessage = 'Meal selection is currently disabled by the Admin.';
    } else {
      isOpen = true;
      reason = 'admin_opened';
      statusMessage = 'Meal selection is now available.';
    }
  } else if (!settings.automation_enabled) {
    isOpen = true;
    reason = 'automation_disabled';
    statusMessage = 'Meal selection is now available.';
  } else if (resetHMS <= activationHMS) {
    if (localTime < resetHMS) {
      isOpen = false;
      reason = 'before_reset';
      statusMessage = "Previous day's meal selection is closed.";
    } else if (localTime < activationHMS) {
      isOpen = false;
      reason = 'before_activation';
      statusMessage = `Meal selection will open at ${activationTimeLabel}.`;
    } else {
      isOpen = true;
      reason = 'open';
      statusMessage = 'Meal selection is now available.';
    }
  } else {
    // Wrap-around window (e.g., reset 23:00, activation 08:00)
    if (localTime >= resetHMS || localTime < activationHMS) {
      isOpen = false;
      reason = 'before_activation';
      statusMessage = `Meal selection will open at ${activationTimeLabel}.`;
    } else {
      isOpen = true;
      reason = 'open';
      statusMessage = 'Meal selection is now available.';
    }
  }

  return {
    localDate,
    localTime,
    monthKey,
    formattedDate,
    formattedTime,
    timezone: tz,
    timezoneLabel: getTimezoneDisplayLabel(tz),
    automationEnabled: settings.automation_enabled,
    resetTimeLabel,
    activationTimeLabel,
    manualOverride: settings.manual_override,
    overrideActive,
    isOpen,
    reason,
    statusMessage,
    previousDayClosedMessage: "Previous day's meal selection is closed.",
  };
}

/**
 * Resolves Lunch and Dinner status for a specific Bangladesh calendar date.
 * - In 'daily' mode (default): any date without rows automatically resolves to OFF / OFF,
 *   guaranteeing that yesterday's ON status never carries over into today after midnight reset.
 * - In 'continuous' (Auto) mode: meals stay ON unless explicitly turned OFF for that date.
 */
export function resolveMemberDailyMeals(
  records: Pick<MealRecord, 'meal_date' | 'session' | 'status'>[],
  targetDate: string,
  mealMode: MealMode = 'daily'
): { lunch: MealStatus; dinner: MealStatus } {
  const defaultStatus: MealStatus = mealMode === 'continuous' ? 'ON' : 'OFF';
  let lunch: MealStatus = defaultStatus;
  let dinner: MealStatus = defaultStatus;

  for (const r of records) {
    if (r.meal_date !== targetDate) continue;
    if (r.session === 'lunch') lunch = r.status;
    if (r.session === 'dinner') dinner = r.status;
  }

  return { lunch, dinner };
}
