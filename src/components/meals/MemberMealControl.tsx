import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Lock,
  RefreshCw,
  ShieldOff,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { MealCalendarPreviewDialog } from '@/components/meals/MealCalendarPreviewDialog';
import {
  DEFAULT_AUTOMATION_SETTINGS,
  evaluateMealSchedule,
  resolveMemberDailyMeals,
} from '@/lib/mealSchedule';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import {
  deleteMyMealSchedule,
  fetchAutomationSettings,
  fetchMyMealLogs,
  fetchMyMealSchedules,
  fetchMyMealsForMonth,
  saveMyMealSchedule,
  setMyBothMeals,
  setMyMeal,
  setMyMealMode,
} from '@/services/mealApi';
import type {
  MealAutomationSettings,
  MealChangeLog,
  MealMode,
  MealRecord,
  MealSession,
  MealStatus,
  MemberMealSchedule,
} from '@/types/database';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface MemberMealControlProps {
  memberId: string;
  initialSettings?: MealAutomationSettings;
  initialMeals?: MealRecord[];
  initialMealMode?: MealMode;
  nowOverride?: Date;
  onMealUpdated?: () => void;
  onToggleOverride?: (session: MealSession, status: MealStatus) => Promise<void>;
  onToggleBothOverride?: (status: MealStatus) => Promise<void>;
}

function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export const MemberMealControl: React.FC<MemberMealControlProps> = ({
  memberId,
  initialSettings,
  initialMeals,
  initialMealMode,
  nowOverride,
  onMealUpdated,
  onToggleOverride,
  onToggleBothOverride,
}) => {
  const { profile, refreshProfile } = useAuth();

  const [settings, setSettings] = useState<MealAutomationSettings>(
    initialSettings ?? DEFAULT_AUTOMATION_SETTINGS
  );
  const [meals, setMeals] = useState<MealRecord[]>(initialMeals ?? []);
  const [logs, setLogs] = useState<MealChangeLog[]>([]);
  const [savedSchedules, setSavedSchedules] = useState<MemberMealSchedule[]>([]);
  const [mealMode, setMealMode] = useState<MealMode>(
    initialMealMode ?? profile?.meal_mode ?? 'daily'
  );

  const [now, setNow] = useState<Date>(() => nowOverride ?? new Date());
  const [loading, setLoading] = useState(!initialSettings);
  const [savingAction, setSavingAction] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const schedule = useMemo(() => evaluateMealSchedule(settings, now), [settings, now]);
  const tomorrowDate = useMemo(
    () => addDaysToDateStr(schedule.localDate, 1),
    [schedule.localDate]
  );
  const todayMeals = useMemo(
    () => resolveMemberDailyMeals(meals, schedule.localDate, mealMode),
    [meals, schedule.localDate, mealMode]
  );
  const tomorrowMeals = useMemo(
    () => resolveMemberDailyMeals(meals, tomorrowDate, mealMode),
    [meals, tomorrowDate, mealMode]
  );

  // Date-range scheduler form
  const [schedStart, setSchedStart] = useState(() => addDaysToDateStr(schedule.localDate, 1));
  const [schedEnd, setSchedEnd] = useState(() => addDaysToDateStr(schedule.localDate, 1));
  const [schedStatus, setSchedStatus] = useState<MealStatus>('OFF');
  const [schedScope, setSchedScope] = useState<'both' | 'lunch' | 'dinner'>('both');
  const [schedNote, setSchedNote] = useState('');

  useEffect(() => {
    if (profile?.meal_mode && !initialMealMode) {
      setMealMode(profile.meal_mode);
    }
  }, [profile?.meal_mode, initialMealMode]);

  const loadData = useCallback(async () => {
    if (!isSupabaseConfigured || initialSettings) return;
    setLoading(true);
    try {
      const cfg = await fetchAutomationSettings();
      setSettings(cfg);
      const evalSched = evaluateMealSchedule(cfg, nowOverride ?? new Date());
      const nextDate = addDaysToDateStr(evalSched.localDate, 1);
      const nextMonthKey = nextDate.slice(0, 7);
      const [monthMeals, nextMonthMeals, recentLogs, upcomingSchedules] = await Promise.all([
        fetchMyMealsForMonth(memberId, evalSched.monthKey),
        nextMonthKey !== evalSched.monthKey
          ? fetchMyMealsForMonth(memberId, nextMonthKey)
          : Promise.resolve([] as MealRecord[]),
        fetchMyMealLogs(memberId, 6),
        fetchMyMealSchedules(memberId).catch(() => [] as MemberMealSchedule[]),
      ]);
      setMeals([...monthMeals, ...nextMonthMeals]);
      setLogs(recentLogs);
      setSavedSchedules(upcomingSchedules);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load meal data.');
    } finally {
      setLoading(false);
    }
  }, [memberId, initialSettings, nowOverride]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (nowOverride) {
      setNow(nowOverride);
      return;
    }
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [nowOverride]);

  useEffect(() => {
    if (!isSupabaseConfigured || initialSettings) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`member-meal-${memberId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'meal_automation_settings' },
        () => {
          void loadData();
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'meals',
          filter: `member_id=eq.${memberId}`,
        },
        () => {
          void loadData();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [memberId, initialSettings, loadData]);

  const handleToggle = async (session: MealSession, nextStatus: MealStatus) => {
    setErrorMsg(null);
    setConfirmation(null);
    setSavingAction(session);
    try {
      if (onToggleOverride) {
        await onToggleOverride(session, nextStatus);
      } else {
        await setMyMeal(session, nextStatus);
      }

      setMeals((prev) => {
        const filtered = prev.filter(
          (m) => !(m.meal_date === tomorrowDate && m.session === session)
        );
        return [
          ...filtered,
          {
            id: `${memberId}-${tomorrowDate}-${session}`,
            member_id: memberId,
            meal_date: tomorrowDate,
            session,
            status: nextStatus,
            updated_by: memberId,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ];
      });

      const sessionLabel = session === 'lunch' ? 'Lunch' : 'Dinner';
      setConfirmation(
        `${sessionLabel} updated to ${nextStatus} for ${tomorrowDate} (tomorrow) at ${schedule.formattedTime} (${schedule.timezoneLabel}). Locks permanently at ${schedule.resetTimeLabel}.`
      );
      if (!initialSettings) {
        await loadData();
      }
      onMealUpdated?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save meal selection.');
    } finally {
      setSavingAction(null);
    }
  };

  const handleToggleBoth = async (nextStatus: MealStatus) => {
    setErrorMsg(null);
    setConfirmation(null);
    setSavingAction('both');
    try {
      if (onToggleBothOverride) {
        await onToggleBothOverride(nextStatus);
      } else if (onToggleOverride) {
        await onToggleOverride('lunch', nextStatus);
        await onToggleOverride('dinner', nextStatus);
      } else {
        await setMyBothMeals(nextStatus);
      }

      setMeals((prev) => {
        const filtered = prev.filter((m) => m.meal_date !== tomorrowDate);
        return [
          ...filtered,
          {
            id: `${memberId}-${tomorrowDate}-lunch`,
            member_id: memberId,
            meal_date: tomorrowDate,
            session: 'lunch',
            status: nextStatus,
            updated_by: memberId,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          {
            id: `${memberId}-${tomorrowDate}-dinner`,
            member_id: memberId,
            meal_date: tomorrowDate,
            session: 'dinner',
            status: nextStatus,
            updated_by: memberId,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ];
      });

      setConfirmation(
        `Both Lunch & Dinner updated to ${nextStatus} for ${tomorrowDate} (tomorrow) at ${schedule.formattedTime}. Locks permanently at ${schedule.resetTimeLabel}.`
      );
      if (!initialSettings) {
        await loadData();
      }
      onMealUpdated?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update both meals.');
    } finally {
      setSavingAction(null);
    }
  };

  const handleModeChange = async (nextMode: MealMode) => {
    setErrorMsg(null);
    setConfirmation(null);
    setSavingAction('mode');
    try {
      // Freeze today's locked status in local state before mode switches
      const frozenTodayStatus = todayMeals;
      if (!initialSettings && isSupabaseConfigured) {
        await setMyMealMode(nextMode);
        await refreshProfile();
        await loadData();
      } else {
        setMeals((prev) => {
          const next = [...prev];
          if (!next.some((m) => m.meal_date === schedule.localDate && m.session === 'lunch')) {
            next.push({
              id: `${memberId}-${schedule.localDate}-lunch`,
              member_id: memberId,
              meal_date: schedule.localDate,
              session: 'lunch',
              status: frozenTodayStatus.lunch,
              updated_by: memberId,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            });
          }
          if (!next.some((m) => m.meal_date === schedule.localDate && m.session === 'dinner')) {
            next.push({
              id: `${memberId}-${schedule.localDate}-dinner`,
              member_id: memberId,
              meal_date: schedule.localDate,
              session: 'dinner',
              status: frozenTodayStatus.dinner,
              updated_by: memberId,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            });
          }
          return next;
        });
      }
      setMealMode(nextMode);
      setConfirmation(
        nextMode === 'continuous'
          ? `Auto (Continuous) mode enabled starting tomorrow (${tomorrowDate}): your meals stay ON daily unless you turn specific dates OFF. Today (${schedule.localDate}) stays locked.`
          : `Daily Reset mode enabled starting tomorrow (${tomorrowDate}): your meals reset to OFF each day at ${schedule.resetTimeLabel}. Today (${schedule.localDate}) stays locked.`
      );
      onMealUpdated?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to change meal mode.');
    } finally {
      setSavingAction(null);
    }
  };

  const handleSaveDateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setConfirmation(null);
    setSavingAction('schedule');
    try {
      const created = await saveMyMealSchedule({
        startDate: schedStart,
        endDate: schedEnd,
        status: schedStatus,
        applyLunch: schedScope === 'both' || schedScope === 'lunch',
        applyDinner: schedScope === 'both' || schedScope === 'dinner',
        note: schedNote,
      });
      setSavedSchedules((prev) => [...prev, created]);
      setSchedNote('');
      setConfirmation(
        `Scheduled ${schedScope.toUpperCase()} → ${schedStatus} from ${schedStart} to ${schedEnd}.`
      );
      await loadData();
      onMealUpdated?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save schedule.');
    } finally {
      setSavingAction(null);
    }
  };

  const handleDeleteSchedule = async (id: string) => {
    setErrorMsg(null);
    setConfirmation(null);
    setSavingAction(`del-${id}`);
    try {
      await deleteMyMealSchedule(id);
      setSavedSchedules((prev) => prev.filter((s) => s.id !== id));
      setConfirmation('Meal schedule removed.');
      await loadData();
      onMealUpdated?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to remove schedule.');
    } finally {
      setSavingAction(null);
    }
  };

  const statusBannerVariant =
    schedule.reason === 'admin_disabled'
      ? 'destructive'
      : schedule.isOpen
        ? 'success'
        : 'warning';

  const bothOn = tomorrowMeals.lunch === 'ON' && tomorrowMeals.dinner === 'ON';
  const bothOff = tomorrowMeals.lunch === 'OFF' && tomorrowMeals.dinner === 'OFF';

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden rounded-2xl border-slate-200/90 bg-white shadow-md shadow-slate-900/[0.04]">
        <CardHeader className="border-b border-slate-800 bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 pb-4 text-white">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-300">
                Today&apos;s Date · {schedule.timezoneLabel}
              </p>
              <CardTitle className="mt-1 text-xl font-bold text-white">
                {schedule.formattedDate}
              </CardTitle>
              <CardDescription className="mt-0.5 text-xs text-slate-300">
                Bangladesh Time: <strong className="text-white">{schedule.formattedTime}</strong> ({schedule.localDate})
              </CardDescription>
            </div>

            <div className="flex items-center gap-2">
              <MealCalendarPreviewDialog
                monthKey={schedule.monthKey}
                todayDate={schedule.localDate}
                meals={meals}
                schedules={savedSchedules}
                mealMode={mealMode}
              />
              <Badge variant={schedule.isOpen ? 'success' : 'warning'} className="rounded-full px-3">
                {schedule.isOpen ? 'Selection Open' : 'Selection Locked'}
              </Badge>
              {!initialSettings && (
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => void loadData()}
                  title="Refresh meal status"
                  aria-label="Refresh meal status"
                  className="border-slate-700 bg-slate-800/80 text-slate-100 hover:bg-slate-700 hover:text-white"
                >
                  <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                </Button>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 pt-5">
          {/* Status Banner */}
          <Alert variant={statusBannerVariant} className="flex items-start gap-2.5">
            {schedule.reason === 'admin_disabled' ? (
              <ShieldOff className="mt-0.5 h-5 w-5 shrink-0" />
            ) : schedule.isOpen ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
            ) : (
              <Lock className="mt-0.5 h-5 w-5 shrink-0" />
            )}
            <div className="space-y-1">
              <p className="font-semibold">{schedule.statusMessage}</p>
              <p className="text-xs opacity-90">
                {schedule.previousDayClosedMessage}{' '}
                {schedule.automationEnabled && schedule.isOpen
                  ? `Next cut-off & lock at ${schedule.resetTimeLabel}.`
                  : ''}
              </p>
            </div>
          </Alert>

          {confirmation && (
            <Alert variant="success" className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{confirmation}</span>
            </Alert>
          )}

          {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}

          {/* Meal Mode Preference: Daily vs Auto (Continuous) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200/80 bg-indigo-50/50 p-3.5">
            <div>
              <p className="text-sm font-semibold text-slate-900">Meal Mode</p>
              <p className="text-xs text-slate-600">
                {mealMode === 'continuous'
                  ? 'Auto (Continuous): Stays ON daily unless you turn specific days OFF.'
                  : `Daily Reset: Resets to OFF at ${schedule.resetTimeLabel}; opens daily at ${schedule.activationTimeLabel}.`}
              </p>
            </div>
            <div className="inline-flex rounded-xl bg-slate-200/80 p-1" role="group" aria-label="Meal mode">
              <button
                type="button"
                disabled={!schedule.isOpen || savingAction === 'mode'}
                onClick={() => void handleModeChange('daily')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                  mealMode === 'daily'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Daily
              </button>
              <button
                type="button"
                disabled={!schedule.isOpen || savingAction === 'mode'}
                onClick={() => void handleModeChange('continuous')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                  mealMode === 'continuous'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Auto (Continuous)
              </button>
            </div>
          </div>

          {/* Today's Locked Meals Strip (Permanent after configured reset/cut-off time) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200/90 bg-amber-50/60 p-3.5">
            <div className="flex items-start gap-2.5">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Today&apos;s Meal Status ({schedule.localDate})
                </p>
                <p className="text-xs text-slate-600">
                  Locked after {schedule.resetTimeLabel} · Lunch deducts 2:00 PM · Dinner deducts 8:00 PM
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={todayMeals.lunch === 'ON' ? 'success' : 'secondary'}>
                Today Lunch: {todayMeals.lunch}
              </Badge>
              <Badge variant={todayMeals.dinner === 'ON' ? 'success' : 'secondary'}>
                Today Dinner: {todayMeals.dinner}
              </Badge>
            </div>
          </div>

          {/* Quick Both Meals Action for TOMORROW */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/75 p-3.5">
            <div>
              <p className="text-sm font-semibold text-slate-900">
                Tomorrow&apos;s Meals ({tomorrowDate}) — Cut-off at {schedule.resetTimeLabel}
              </p>
              <p className="text-xs text-slate-600">
                Set your Lunch &amp; Dinner for tomorrow before {schedule.resetTimeLabel}. After {schedule.resetTimeLabel}, changes lock permanently.
              </p>
            </div>
            <div className="flex gap-2" role="group" aria-label="Both meals control">
              <Button
                type="button"
                size="sm"
                variant={bothOn ? 'default' : 'outline'}
                disabled={!schedule.isOpen || savingAction !== null}
                onClick={() => void handleToggleBoth('ON')}
                aria-label="Both ON"
                className={bothOn ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'bg-white'}
              >
                Both ON
              </Button>
              <Button
                type="button"
                size="sm"
                variant={bothOff ? 'destructive' : 'outline'}
                disabled={!schedule.isOpen || savingAction !== null}
                onClick={() => void handleToggleBoth('OFF')}
                aria-label="Both OFF"
                className={!bothOff ? 'bg-white' : ''}
              >
                Both OFF
              </Button>
            </div>
          </div>

          {/* Lunch & Dinner Individual Controls for TOMORROW */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 border-t-4 border-t-emerald-500 bg-emerald-50/20 p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h4 className="font-semibold text-slate-900">Tomorrow&apos;s Lunch ({tomorrowDate})</h4>
                  <p className="text-xs text-slate-500">Daytime session · Deducts 2:00 PM</p>
                </div>
                <Badge variant={tomorrowMeals.lunch === 'ON' ? 'success' : 'secondary'}>
                  {tomorrowMeals.lunch}
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Lunch control">
                <Button
                  type="button"
                  variant={tomorrowMeals.lunch === 'ON' ? 'default' : 'outline'}
                  disabled={!schedule.isOpen || savingAction !== null}
                  onClick={() => void handleToggle('lunch', 'ON')}
                  aria-label="Lunch ON"
                  className={
                    tomorrowMeals.lunch === 'ON'
                      ? 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm'
                      : 'bg-white'
                  }
                >
                  ON
                </Button>
                <Button
                  type="button"
                  variant={tomorrowMeals.lunch === 'OFF' ? 'destructive' : 'outline'}
                  disabled={!schedule.isOpen || savingAction !== null}
                  onClick={() => void handleToggle('lunch', 'OFF')}
                  aria-label="Lunch OFF"
                  className={tomorrowMeals.lunch !== 'OFF' ? 'bg-white' : 'shadow-sm'}
                >
                  OFF
                </Button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 border-t-4 border-t-blue-600 bg-blue-50/20 p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h4 className="font-semibold text-slate-900">Tomorrow&apos;s Dinner ({tomorrowDate})</h4>
                  <p className="text-xs text-slate-500">Night session · Deducts 8:00 PM</p>
                </div>
                <Badge variant={tomorrowMeals.dinner === 'ON' ? 'success' : 'secondary'}>
                  {tomorrowMeals.dinner}
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Dinner control">
                <Button
                  type="button"
                  variant={tomorrowMeals.dinner === 'ON' ? 'default' : 'outline'}
                  disabled={!schedule.isOpen || savingAction !== null}
                  onClick={() => void handleToggle('dinner', 'ON')}
                  aria-label="Dinner ON"
                  className={
                    tomorrowMeals.dinner === 'ON'
                      ? 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm'
                      : 'bg-white'
                  }
                >
                  ON
                </Button>
                <Button
                  type="button"
                  variant={tomorrowMeals.dinner === 'OFF' ? 'destructive' : 'outline'}
                  disabled={!schedule.isOpen || savingAction !== null}
                  onClick={() => void handleToggle('dinner', 'OFF')}
                  aria-label="Dinner OFF"
                  className={tomorrowMeals.dinner !== 'OFF' ? 'bg-white' : 'shadow-sm'}
                >
                  OFF
                </Button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-100/80 px-3 py-2 text-xs text-slate-600">
            <span>
              Automatic Scheduling:{' '}
              <strong className="text-slate-900">
                {schedule.automationEnabled ? 'ON' : 'OFF'}
              </strong>
            </span>
            <span>
              Daily Reset: <strong className="text-slate-900">{schedule.resetTimeLabel}</strong>
            </span>
            <span>
              Opens: <strong className="text-slate-900">{schedule.activationTimeLabel}</strong>
            </span>
          </div>

          {logs.length > 0 && (
            <div className="pt-1">
              <h5 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                Recent Meal Changes
              </h5>
              <div className="divide-y rounded-lg border border-slate-200 text-xs">
                {logs.slice(0, 4).map((log) => (
                  <div key={log.id} className="flex items-center justify-between px-3 py-2">
                    <span>
                      <strong className="capitalize">{log.session}</strong> →{' '}
                      <Badge
                        variant={log.selected_status === 'ON' ? 'success' : 'secondary'}
                        className="ml-1"
                      >
                        {log.selected_status}
                      </Badge>{' '}
                      <span className="ml-1 text-slate-500">({log.meal_date})</span>
                    </span>
                    <span className="text-slate-500">
                      {new Date(log.changed_at).toLocaleString('en-US', {
                        timeZone: schedule.timezone,
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Advance Meal Scheduler by Date Range */}
      <Card className="border-slate-200 bg-white shadow-sm">
        <CardHeader className="border-b border-slate-100 pb-4">
          <CardTitle className="text-base font-semibold text-slate-900">
            Schedule Meals by Date (Advance ON / OFF)
          </CardTitle>
          <CardDescription className="text-xs text-slate-500">
            Going away or want to pre-book meals? Pick the start date, end date, and whether meals
            should be OFF or ON.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 pt-5">
          <form onSubmit={handleSaveDateSchedule} className="grid gap-3 sm:grid-cols-5">
            <div className="space-y-1">
              <Label htmlFor="sched-start">From Date</Label>
              <Input
                id="sched-start"
                type="date"
                min={tomorrowDate}
                required
                value={schedStart}
                onChange={(e) => {
                  setSchedStart(e.target.value);
                  if (e.target.value > schedEnd) setSchedEnd(e.target.value);
                }}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="sched-end">To Date</Label>
              <Input
                id="sched-end"
                type="date"
                min={schedStart}
                required
                value={schedEnd}
                onChange={(e) => setSchedEnd(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="sched-status">Set Status</Label>
              <select
                id="sched-status"
                className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                value={schedStatus}
                onChange={(e) => setSchedStatus(e.target.value as MealStatus)}
              >
                <option value="OFF">Turn OFF</option>
                <option value="ON">Turn ON</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="sched-scope">Meals</Label>
              <select
                id="sched-scope"
                className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                value={schedScope}
                onChange={(e) => setSchedScope(e.target.value as 'both' | 'lunch' | 'dinner')}
              >
                <option value="both">Both (Lunch &amp; Dinner)</option>
                <option value="lunch">Lunch Only</option>
                <option value="dinner">Dinner Only</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="sched-note">Note (optional)</Label>
              <Input
                id="sched-note"
                placeholder="e.g. Home leave"
                value={schedNote}
                onChange={(e) => setSchedNote(e.target.value)}
              />
            </div>
            <div className="sm:col-span-5">
              <Button
                type="submit"
                disabled={savingAction !== null || !isSupabaseConfigured}
                className="bg-slate-900 text-white hover:bg-slate-800"
              >
                {savingAction === 'schedule' ? 'Saving Schedule...' : 'Save Meal Schedule'}
              </Button>
            </div>
          </form>

          {savedSchedules.length > 0 && (
            <div className="divide-y rounded-lg border border-slate-200 text-sm">
              {savedSchedules.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-slate-900">
                      {s.start_date === s.end_date
                        ? s.start_date
                        : `${s.start_date} → ${s.end_date}`}
                    </span>
                    <Badge variant={s.scheduled_status === 'ON' ? 'success' : 'destructive'}>
                      {s.scheduled_status}
                    </Badge>
                    <span className="text-xs text-slate-500">
                      {s.apply_lunch && s.apply_dinner
                        ? 'Lunch & Dinner'
                        : s.apply_lunch
                          ? 'Lunch only'
                          : 'Dinner only'}
                      {s.note ? ` · ${s.note}` : ''}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={savingAction === `del-${s.id}`}
                    onClick={() => void handleDeleteSchedule(s.id)}
                    aria-label="Delete schedule"
                    className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
