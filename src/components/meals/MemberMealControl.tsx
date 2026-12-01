import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  Moon,
  RefreshCw,
  ShieldOff,
  Sun,
} from 'lucide-react';
import {
  DEFAULT_AUTOMATION_SETTINGS,
  evaluateMealSchedule,
  resolveMemberDailyMeals,
} from '@/lib/mealSchedule';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import {
  fetchAutomationSettings,
  fetchMyMealLogs,
  fetchMyMealsForMonth,
  setMyMeal,
} from '@/services/mealApi';
import type {
  MealAutomationSettings,
  MealChangeLog,
  MealRecord,
  MealSession,
  MealStatus,
} from '@/types/database';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface MemberMealControlProps {
  memberId: string;
  initialSettings?: MealAutomationSettings;
  initialMeals?: MealRecord[];
  nowOverride?: Date;
  onMealUpdated?: () => void;
  onToggleOverride?: (session: MealSession, status: MealStatus) => Promise<void>;
}

export const MemberMealControl: React.FC<MemberMealControlProps> = ({
  memberId,
  initialSettings,
  initialMeals,
  nowOverride,
  onMealUpdated,
  onToggleOverride,
}) => {
  const [settings, setSettings] = useState<MealAutomationSettings>(
    initialSettings ?? DEFAULT_AUTOMATION_SETTINGS
  );
  const [meals, setMeals] = useState<MealRecord[]>(initialMeals ?? []);
  const [logs, setLogs] = useState<MealChangeLog[]>([]);
  const [now, setNow] = useState<Date>(() => nowOverride ?? new Date());
  const [loading, setLoading] = useState(!initialSettings);
  const [savingSession, setSavingSession] = useState<MealSession | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const schedule = useMemo(() => evaluateMealSchedule(settings, now), [settings, now]);
  const todayMeals = useMemo(
    () => resolveMemberDailyMeals(meals, schedule.localDate),
    [meals, schedule.localDate]
  );

  const loadData = useCallback(async () => {
    if (!isSupabaseConfigured || initialSettings) return;
    setLoading(true);
    try {
      const cfg = await fetchAutomationSettings();
      setSettings(cfg);
      const evalSched = evaluateMealSchedule(cfg, nowOverride ?? new Date());
      const [monthMeals, recentLogs] = await Promise.all([
        fetchMyMealsForMonth(memberId, evalSched.monthKey),
        fetchMyMealLogs(memberId, 6),
      ]);
      setMeals(monthMeals);
      setLogs(recentLogs);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load meal data.');
    } finally {
      setLoading(false);
    }
  }, [memberId, initialSettings, nowOverride]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Keep clock fresh (important if user leaves tab open across 12:00 AM or 10:00 AM)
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

  // Real-time sync when Admin updates automation settings or overrides member's meal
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
    setSavingSession(session);
    try {
      if (onToggleOverride) {
        await onToggleOverride(session, nextStatus);
      } else {
        await setMyMeal(session, nextStatus);
      }

      // Optimistically update local state & reload server truth
      setMeals((prev) => {
        const filtered = prev.filter(
          (m) => !(m.meal_date === schedule.localDate && m.session === session)
        );
        return [
          ...filtered,
          {
            id: `${memberId}-${schedule.localDate}-${session}`,
            member_id: memberId,
            meal_date: schedule.localDate,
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
        `${sessionLabel} updated to ${nextStatus} for ${schedule.localDate} at ${schedule.formattedTime} (${schedule.timezoneLabel}).`
      );
      if (!initialSettings) {
        await loadData();
      }
      onMealUpdated?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save meal selection.');
    } finally {
      setSavingSession(null);
    }
  };

  const statusBannerVariant =
    schedule.reason === 'admin_disabled'
      ? 'destructive'
      : schedule.isOpen
        ? 'success'
        : 'warning';

  return (
    <Card className="overflow-hidden border-slate-200 shadow-sm">
      <CardHeader className="border-b bg-slate-50/70 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-primary">
              <Calendar className="h-3.5 w-3.5" />
              <span>Today&apos;s Date ({schedule.timezoneLabel})</span>
            </div>
            <CardTitle className="mt-1 text-xl">{schedule.formattedDate}</CardTitle>
            <CardDescription className="mt-0.5 flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" />
              <span>
                Bangladesh Time: <strong>{schedule.formattedTime}</strong> ({schedule.localDate})
              </span>
            </CardDescription>
          </div>

          <div className="flex items-center gap-2">
            <Badge variant={schedule.isOpen ? 'success' : 'warning'}>
              {schedule.isOpen ? 'Selection Open' : 'Selection Locked'}
            </Badge>
            {!initialSettings && (
              <Button
                variant="outline"
                size="icon"
                onClick={() => void loadData()}
                title="Refresh meal status"
                aria-label="Refresh meal status"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </Button>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-5">
        {/* Required Schedule Status Messages */}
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
            <p className="text-xs opacity-90">{schedule.previousDayClosedMessage}</p>
          </div>
        </Alert>

        {confirmation && (
          <Alert variant="success" className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{confirmation}</span>
          </Alert>
        )}

        {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}

        {/* Lunch & Dinner Controls */}
        <div className="grid gap-4 sm:grid-cols-2">
          {/* Lunch Card */}
          <div className="rounded-xl border bg-background p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                  <Sun className="h-5 w-5" />
                </div>
                <div>
                  <h4 className="font-semibold">Lunch</h4>
                  <p className="text-xs text-muted-foreground">Daytime meal</p>
                </div>
              </div>
              <Badge variant={todayMeals.lunch === 'ON' ? 'success' : 'secondary'}>
                {todayMeals.lunch}
              </Badge>
            </div>

            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Lunch control">
              <Button
                type="button"
                variant={todayMeals.lunch === 'ON' ? 'default' : 'outline'}
                disabled={!schedule.isOpen || savingSession === 'lunch'}
                onClick={() => void handleToggle('lunch', 'ON')}
                aria-label="Lunch ON"
                className={
                  todayMeals.lunch === 'ON'
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : ''
                }
              >
                ON
              </Button>
              <Button
                type="button"
                variant={todayMeals.lunch === 'OFF' ? 'destructive' : 'outline'}
                disabled={!schedule.isOpen || savingSession === 'lunch'}
                onClick={() => void handleToggle('lunch', 'OFF')}
                aria-label="Lunch OFF"
              >
                OFF
              </Button>
            </div>
          </div>

          {/* Dinner Card */}
          <div className="rounded-xl border bg-background p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700">
                  <Moon className="h-5 w-5" />
                </div>
                <div>
                  <h4 className="font-semibold">Dinner</h4>
                  <p className="text-xs text-muted-foreground">Night meal</p>
                </div>
              </div>
              <Badge variant={todayMeals.dinner === 'ON' ? 'success' : 'secondary'}>
                {todayMeals.dinner}
              </Badge>
            </div>

            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Dinner control">
              <Button
                type="button"
                variant={todayMeals.dinner === 'ON' ? 'default' : 'outline'}
                disabled={!schedule.isOpen || savingSession === 'dinner'}
                onClick={() => void handleToggle('dinner', 'ON')}
                aria-label="Dinner ON"
                className={
                  todayMeals.dinner === 'ON'
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : ''
                }
              >
                ON
              </Button>
              <Button
                type="button"
                variant={todayMeals.dinner === 'OFF' ? 'destructive' : 'outline'}
                disabled={!schedule.isOpen || savingSession === 'dinner'}
                onClick={() => void handleToggle('dinner', 'OFF')}
                aria-label="Dinner OFF"
              >
                OFF
              </Button>
            </div>
          </div>
        </div>

        {/* Automation Schedule Info */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          <span>
            Automatic Scheduling:{' '}
            <strong className="text-foreground">
              {schedule.automationEnabled ? 'ON' : 'OFF'}
            </strong>
          </span>
          <span>
            Daily Reset: <strong className="text-foreground">{schedule.resetTimeLabel}</strong>
          </span>
          <span>
            Opens: <strong className="text-foreground">{schedule.activationTimeLabel}</strong>
          </span>
        </div>

        {/* Recent Change History */}
        {logs.length > 0 && (
          <div className="pt-2">
            <h5 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Recent Meal Changes
            </h5>
            <div className="divide-y rounded-lg border text-xs">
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
                    <span className="ml-1 text-muted-foreground">({log.meal_date})</span>
                  </span>
                  <span className="text-muted-foreground">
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
  );
};
