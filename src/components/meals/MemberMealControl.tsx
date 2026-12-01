import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CalendarCheck2,
  CalendarDays,
  CheckCircle2,
  Clock,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldOff,
  Trash2,
  UtensilsCrossed,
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
        await setMyBothMeals(nextStatus, {
          memberId,
          mealMode,
          tomorrowDate,
        });
      }

      const nowIso = new Date().toISOString();
      setMeals((prev) => {
        if (mealMode === 'continuous') {
          const targetDates = Array.from({ length: 60 }, (_, idx) =>
            addDaysToDateStr(tomorrowDate, idx)
          );
          const targetSet = new Set(targetDates);
          const kept = prev.filter((m) => !targetSet.has(m.meal_date));
          const updatedFuture: MealRecord[] = [];
          for (const dateStr of targetDates) {
            updatedFuture.push(
              {
                id: `${memberId}-${dateStr}-lunch`,
                member_id: memberId,
                meal_date: dateStr,
                session: 'lunch',
                status: nextStatus,
                updated_by: memberId,
                created_at: nowIso,
                updated_at: nowIso,
              },
              {
                id: `${memberId}-${dateStr}-dinner`,
                member_id: memberId,
                meal_date: dateStr,
                session: 'dinner',
                status: nextStatus,
                updated_by: memberId,
                created_at: nowIso,
                updated_at: nowIso,
              }
            );
          }
          return [...kept, ...updatedFuture];
        }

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
            created_at: nowIso,
            updated_at: nowIso,
          },
          {
            id: `${memberId}-${tomorrowDate}-dinner`,
            member_id: memberId,
            meal_date: tomorrowDate,
            session: 'dinner',
            status: nextStatus,
            updated_by: memberId,
            created_at: nowIso,
            updated_at: nowIso,
          },
        ];
      });

      setConfirmation(
        mealMode === 'continuous'
          ? `Auto Mode: All upcoming meals starting tomorrow (${tomorrowDate}) updated to ${nextStatus}. Today (${schedule.localDate}) stays locked.`
          : `Both Lunch & Dinner updated to ${nextStatus} for ${tomorrowDate} (tomorrow) at ${schedule.formattedTime}. Locks permanently at ${schedule.resetTimeLabel}.`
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
        await setMyMealMode(nextMode, memberId, schedule.localDate);
        await refreshProfile();
        await loadData();
      }
      setMeals((prev) => {
        const nextStatus: MealStatus = nextMode === 'continuous' ? 'ON' : 'OFF';
        const next = prev.map((m) =>
          m.meal_date > schedule.localDate ? { ...m, status: nextStatus } : m
        );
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

  const bothOn = tomorrowMeals.lunch === 'ON' && tomorrowMeals.dinner === 'ON';
  const bothOff = tomorrowMeals.lunch === 'OFF' && tomorrowMeals.dinner === 'OFF';

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden rounded-2xl border-[#E2E8F0] bg-white shadow-[0_4px_20px_-4px_rgba(11,31,58,0.08)]">
        <CardHeader className="relative overflow-hidden border-b border-slate-800/80 bg-gradient-to-r from-[#081A33] via-[#0B1F3A] to-[#0f2b54] px-5 py-4 text-white sm:px-6 sm:py-5">
          <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-blue-500/15 blur-2xl" />
          <div className="relative flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-blue-600 text-white shadow-lg shadow-indigo-500/30">
                <CalendarDays className="h-6 w-6" />
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-300">
                  Today&apos;s Date · {schedule.timezoneLabel}
                </p>
                <CardTitle className="mt-0.5 text-xl font-bold text-white sm:text-2xl">
                  {schedule.formattedDate}
                </CardTitle>
                <CardDescription className="mt-0.5 text-xs text-slate-300">
                  Bangladesh Time: <strong className="text-white">{schedule.formattedTime}</strong> ({schedule.localDate})
                </CardDescription>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <MealCalendarPreviewDialog
                monthKey={schedule.monthKey}
                todayDate={schedule.localDate}
                meals={meals}
                schedules={savedSchedules}
                mealMode={mealMode}
              />
              <Badge
                variant={schedule.isOpen ? 'success' : 'warning'}
                className={`gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold shadow-xs ${
                  schedule.isOpen
                    ? 'border border-emerald-400/30 bg-emerald-400/20 text-emerald-100'
                    : 'border border-amber-300/60 bg-amber-300/95 text-amber-950'
                }`}
              >
                {schedule.isOpen ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <Lock className="h-3.5 w-3.5" />
                )}
                {schedule.isOpen ? 'Selection Open' : 'Selection Locked'}
              </Badge>
              {!initialSettings && (
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => void loadData()}
                  title="Refresh meal status"
                  aria-label="Refresh meal status"
                  className="h-9 w-9 rounded-xl border-white/15 bg-white/10 text-slate-100 hover:bg-white/20 hover:text-white"
                >
                  <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                </Button>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-3.5 p-4 sm:p-6">
          {/* Status Banner */}
          <div
            className={`flex items-center gap-3.5 rounded-xl border px-4 py-3 ${
              schedule.reason === 'admin_disabled'
                ? 'border-rose-200 bg-gradient-to-r from-rose-50 to-rose-50/60 text-rose-900'
                : schedule.isOpen
                  ? 'border-emerald-200 bg-gradient-to-r from-emerald-50 to-teal-50/60 text-emerald-950'
                  : 'border-amber-200/90 bg-gradient-to-r from-amber-50 via-amber-50/80 to-orange-50/50 text-amber-950'
            }`}
          >
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                schedule.reason === 'admin_disabled'
                  ? 'bg-rose-100 text-rose-600'
                  : schedule.isOpen
                    ? 'bg-emerald-100 text-emerald-600'
                    : 'bg-amber-100 text-amber-600'
              }`}
            >
              {schedule.reason === 'admin_disabled' ? (
                <ShieldOff className="h-5 w-5" />
              ) : schedule.isOpen ? (
                <CheckCircle2 className="h-5 w-5" />
              ) : (
                <Bell className="h-5 w-5 fill-amber-500/20" />
              )}
            </div>
            <div className="space-y-0.5">
              <p className="text-sm font-semibold">{schedule.statusMessage}</p>
              <p className="text-xs opacity-80">
                {schedule.previousDayClosedMessage}{' '}
                {schedule.automationEnabled && schedule.isOpen
                  ? `Next cut-off & lock at ${schedule.resetTimeLabel}.`
                  : ''}
              </p>
            </div>
          </div>

          {confirmation && (
            <Alert variant="success" className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{confirmation}</span>
            </Alert>
          )}

          {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}

          {/* Meal Mode Preference: Daily vs Auto (Continuous) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/90 bg-slate-50/90 px-4 py-3">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-100/80 text-blue-600">
                <UtensilsCrossed className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900">Meal Mode</p>
                <p className="text-xs text-slate-600">
                  {mealMode === 'continuous'
                    ? 'Auto (Continuous): Stays ON daily unless you turn specific days OFF.'
                    : `Daily Reset: Resets to OFF at ${schedule.resetTimeLabel}; opens daily at ${schedule.activationTimeLabel}.`}
                </p>
              </div>
            </div>
            <div className="inline-flex rounded-full border border-slate-200/80 bg-white p-1 shadow-xs" role="group" aria-label="Meal mode">
              <button
                type="button"
                disabled={!schedule.isOpen || savingAction === 'mode'}
                onClick={() => void handleModeChange('daily')}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                  mealMode === 'daily'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Daily
              </button>
              <button
                type="button"
                disabled={!schedule.isOpen || savingAction === 'mode'}
                onClick={() => void handleModeChange('continuous')}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                  mealMode === 'continuous'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Auto (Continuous)
              </button>
            </div>
          </div>

          {/* Today's Locked Meals Strip (Permanent after configured reset/cut-off time) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-4 py-3">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                <CalendarCheck2 className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Today&apos;s Meal Status ({schedule.localDate})
                </p>
                <p className="text-xs text-slate-600">
                  Locked after {schedule.resetTimeLabel} · Lunch deducts 2:00 PM · Dinner deducts 8:00 PM
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                  todayMeals.lunch === 'ON'
                    ? 'border-emerald-200 bg-white text-emerald-800'
                    : 'border-slate-200 bg-white/80 text-slate-600'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    todayMeals.lunch === 'ON' ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
                Today Lunch: {todayMeals.lunch}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                  todayMeals.dinner === 'ON'
                    ? 'border-emerald-200 bg-white text-emerald-800'
                    : 'border-slate-200 bg-white/80 text-slate-600'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    todayMeals.dinner === 'ON' ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
                Today Dinner: {todayMeals.dinner}
              </span>
            </div>
          </div>

          {/* Quick Both Meals Action for TOMORROW */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-purple-200/80 bg-gradient-to-r from-purple-50/75 via-fuchsia-50/45 to-rose-50/65 px-4 py-3">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-purple-100 text-purple-700">
                <Clock className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Tomorrow&apos;s Meals ({tomorrowDate}) — Cut-off at {schedule.resetTimeLabel}
                </p>
                <p className="text-xs text-slate-600">
                  {mealMode === 'continuous'
                    ? `Auto Mode active: Both ON / Both OFF applies from tomorrow (${tomorrowDate}) across all upcoming days.`
                    : `Set your Lunch & Dinner for tomorrow before ${schedule.resetTimeLabel}. After ${schedule.resetTimeLabel}, changes lock permanently.`}
                </p>
              </div>
            </div>
            <div className="flex gap-2" role="group" aria-label="Both meals control">
              <Button
                type="button"
                size="sm"
                variant={bothOn ? 'default' : 'outline'}
                disabled={!schedule.isOpen || savingAction !== null}
                onClick={() => void handleToggleBoth('ON')}
                aria-label="Both ON"
                className={
                  bothOn
                    ? 'rounded-xl bg-emerald-600 text-white shadow-xs hover:bg-emerald-700'
                    : 'rounded-xl border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }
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
                className={
                  bothOff
                    ? 'rounded-xl bg-rose-500 text-white shadow-xs hover:bg-rose-600'
                    : 'rounded-xl border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }
              >
                Both OFF
              </Button>
            </div>
          </div>

          {/* Lunch & Dinner Individual Controls for TOMORROW */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-emerald-200/90 bg-emerald-50/45 p-4 shadow-xs">
              <div className="mb-3.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white shadow-sm shadow-emerald-600/25">
                    <UtensilsCrossed className="h-4 w-4" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      Tomorrow&apos;s Lunch ({tomorrowDate})
                    </h4>
                    <p className="text-xs text-slate-500">Daytime session · Deducts 2:00 PM</p>
                  </div>
                </div>
                <Badge
                  variant={tomorrowMeals.lunch === 'ON' ? 'success' : 'secondary'}
                  className="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                >
                  {tomorrowMeals.lunch}
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="Lunch control">
                <Button
                  type="button"
                  variant={tomorrowMeals.lunch === 'ON' ? 'default' : 'outline'}
                  disabled={!schedule.isOpen || savingAction !== null}
                  onClick={() => void handleToggle('lunch', 'ON')}
                  aria-label="Lunch ON"
                  className={
                    tomorrowMeals.lunch === 'ON'
                      ? 'rounded-xl bg-emerald-600 font-semibold text-white shadow-sm hover:bg-emerald-700'
                      : 'rounded-xl border-emerald-200/90 bg-white font-semibold text-slate-700 hover:bg-emerald-50'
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
                  className={
                    tomorrowMeals.lunch === 'OFF'
                      ? 'rounded-xl bg-rose-600 font-semibold text-white shadow-sm hover:bg-rose-700'
                      : 'rounded-xl border-emerald-200/90 bg-white font-semibold text-slate-700 hover:bg-slate-50'
                  }
                >
                  OFF
                </Button>
              </div>
            </div>

            <div className="rounded-xl border border-indigo-200/90 bg-indigo-50/45 p-4 shadow-xs">
              <div className="mb-3.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white shadow-sm shadow-indigo-600/25">
                    <UtensilsCrossed className="h-4 w-4" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      Tomorrow&apos;s Dinner ({tomorrowDate})
                    </h4>
                    <p className="text-xs text-slate-500">Night session · Deducts 8:00 PM</p>
                  </div>
                </div>
                <Badge
                  variant={tomorrowMeals.dinner === 'ON' ? 'success' : 'secondary'}
                  className="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                >
                  {tomorrowMeals.dinner}
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="Dinner control">
                <Button
                  type="button"
                  variant={tomorrowMeals.dinner === 'ON' ? 'default' : 'outline'}
                  disabled={!schedule.isOpen || savingAction !== null}
                  onClick={() => void handleToggle('dinner', 'ON')}
                  aria-label="Dinner ON"
                  className={
                    tomorrowMeals.dinner === 'ON'
                      ? 'rounded-xl bg-emerald-600 font-semibold text-white shadow-sm hover:bg-emerald-700'
                      : 'rounded-xl border-indigo-200/90 bg-white font-semibold text-slate-700 hover:bg-indigo-50'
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
                  className={
                    tomorrowMeals.dinner === 'OFF'
                      ? 'rounded-xl bg-indigo-600 font-semibold text-white shadow-sm hover:bg-indigo-700'
                      : 'rounded-xl border-indigo-200/90 bg-white font-semibold text-slate-700 hover:bg-slate-50'
                  }
                >
                  OFF
                </Button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/80 px-4 py-2.5 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <RotateCcw className="h-3.5 w-3.5 text-blue-600" />
              Automatic Scheduling:{' '}
              <Badge
                variant={schedule.automationEnabled ? 'success' : 'warning'}
                className="rounded-full px-2 py-0 text-[10px] font-bold"
              >
                {schedule.automationEnabled ? 'ON' : 'OFF'}
              </Badge>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-indigo-600" />
              Daily Reset: <strong className="text-slate-900">{schedule.resetTimeLabel}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays className="h-3.5 w-3.5 text-sky-600" />
              Opens: <strong className="text-slate-900">{schedule.activationTimeLabel}</strong>
            </span>
          </div>

          {logs.length > 0 && (
            <div className="pt-1">
              <h5 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <History className="h-3.5 w-3.5 text-slate-400" />
                Recent Meal Changes
              </h5>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/90 bg-slate-50/40 text-xs">
                {logs.slice(0, 4).map((log) => (
                  <div key={log.id} className="flex items-center justify-between px-3.5 py-2.5">
                    <span>
                      <strong className="capitalize text-slate-900">{log.session}</strong> →{' '}
                      <Badge
                        variant={log.selected_status === 'ON' ? 'success' : 'secondary'}
                        className="ml-1 rounded-full px-2 py-0 text-[10px]"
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
