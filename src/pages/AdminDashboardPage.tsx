import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Settings } from 'lucide-react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import {
  DEFAULT_AUTOMATION_SETTINGS,
  evaluateMealSchedule,
} from '@/lib/mealSchedule';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import {
  adminBulkSetTodayMeals,
  adminSetMemberMeal,
  fetchAutomationSettings,
  fetchDailyMealSheet,
} from '@/services/mealApi';
import type {
  DailyMealSheetRow,
  MealAutomationSettings,
  MealSession,
  MealStatus,
} from '@/types/database';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export const AdminDashboardPage: React.FC = () => {
  const [settings, setSettings] = useState<MealAutomationSettings>(DEFAULT_AUTOMATION_SETTINGS);
  const [rows, setRows] = useState<DailyMealSheetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => new Date());
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const schedule = useMemo(() => evaluateMealSchedule(settings, now), [settings, now]);

  const loadData = useCallback(async () => {
    setErrorMsg(null);
    try {
      const cfg = await fetchAutomationSettings();
      setSettings(cfg);
      const evalSched = evaluateMealSchedule(cfg, new Date());
      const sheet = await fetchDailyMealSheet(evalSched.localDate);
      setRows(sheet);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load daily meal sheet.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // Supabase Realtime subscription for immediate Admin meal monitoring updates
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel('admin-live-meal-monitor')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meals' }, () => {
        void loadData();
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'meal_automation_settings' },
        () => {
          void loadData();
        }
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => {
        void loadData();
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadData]);

  const counts = useMemo(() => {
    let lunchOn = 0;
    let lunchOff = 0;
    let dinnerOn = 0;
    let dinnerOff = 0;

    for (const r of rows) {
      if (r.lunch_status === 'ON') lunchOn += 1;
      else lunchOff += 1;
      if (r.dinner_status === 'ON') dinnerOn += 1;
      else dinnerOff += 1;
    }

    return {
      lunchOn,
      lunchOff,
      dinnerOn,
      dinnerOff,
      totalMeals: lunchOn + dinnerOn,
    };
  }, [rows]);

  const handleAdminToggleMember = async (
    row: DailyMealSheetRow,
    session: MealSession,
    nextStatus: MealStatus
  ) => {
    const key = `${row.member_id}-${session}`;
    setBusyKey(key);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await adminSetMemberMeal({
        memberId: row.member_id,
        mealDate: schedule.localDate,
        session,
        status: nextStatus,
        note: 'Admin inline override from live monitor',
      });
      setFeedback(
        `Updated ${row.full_name}'s ${session} to ${nextStatus} for ${schedule.localDate}.`
      );
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update meal.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleBulkToday = async (session: MealSession, status: MealStatus) => {
    setBusyKey(`bulk-${session}-${status}`);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const updated = await adminBulkSetTodayMeals({ session, status });
      setFeedback(`Set today's ${session} to ${status} for ${updated} active members.`);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Bulk update failed.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
                Real-Time Meal Monitoring
              </h1>
              <Badge variant="success">Live</Badge>
            </div>
            <p className="text-sm text-slate-500">
              {schedule.formattedDate} · {schedule.formattedTime} ({schedule.timezoneLabel})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void loadData()} className="gap-1.5">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            <Button size="sm" asChild className="gap-1.5">
              <Link to="/admin/settings/automation">
                <Settings className="h-4 w-4" />
                Meal Automation Settings
              </Link>
            </Button>
          </div>
        </div>

        {/* Automation Status Summary Bar */}
        <Card className="border-emerald-200 bg-emerald-50/40">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-sm">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <span>
                Automatic Scheduling:{' '}
                <Badge variant={schedule.automationEnabled ? 'success' : 'warning'}>
                  {schedule.automationEnabled ? 'ON' : 'OFF'}
                </Badge>
              </span>
              <span className="text-slate-600">
                Daily Reset: <strong className="text-slate-900">{schedule.resetTimeLabel}</strong>
              </span>
              <span className="text-muted-foreground">
                Opens: <strong className="text-foreground">{schedule.activationTimeLabel}</strong>
              </span>
              <span className="text-muted-foreground">
                Timezone: <strong className="text-foreground">{schedule.timezoneLabel}</strong>
              </span>
            </div>
            <Badge variant={schedule.isOpen ? 'success' : 'warning'}>
              {schedule.statusMessage}
            </Badge>
          </CardContent>
        </Card>

        {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
        {feedback && <Alert variant="success">{feedback}</Alert>}

        {/* Real-Time Meal Count Cards */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Total Lunch ON
              </CardDescription>
              <CardTitle className="text-3xl font-semibold tabular-nums text-emerald-700">
                {counts.lunchOn}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Total Lunch OFF
              </CardDescription>
              <CardTitle className="text-3xl font-semibold tabular-nums text-slate-600">
                {counts.lunchOff}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Total Dinner ON
              </CardDescription>
              <CardTitle className="text-3xl font-semibold tabular-nums text-emerald-700">
                {counts.dinnerOn}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Total Dinner OFF
              </CardDescription>
              <CardTitle className="text-3xl font-semibold tabular-nums text-slate-600">
                {counts.dinnerOff}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card className="border-emerald-200 bg-emerald-50/50 shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold uppercase tracking-wider text-emerald-800">
                Total Meals Today
              </CardDescription>
              <CardTitle className="text-3xl font-semibold tabular-nums text-emerald-700">
                {counts.totalMeals}
              </CardTitle>
            </CardHeader>
          </Card>
        </div>

        {/* Real-Time Attendance Table */}
        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader className="flex flex-wrap items-center justify-between gap-3 sm:flex-row">
            <div>
              <CardTitle className="text-base font-semibold text-slate-900">
                Today&apos;s Meal Attendance ({schedule.localDate})
              </CardTitle>
              <CardDescription>
                Updates immediately via Supabase Realtime when members toggle meals. Click ON/OFF to
                override a member&apos;s meal.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busyKey !== null}
                onClick={() => void handleBulkToday('lunch', 'ON')}
              >
                All Lunch ON
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busyKey !== null}
                onClick={() => void handleBulkToday('lunch', 'OFF')}
              >
                All Lunch OFF
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busyKey !== null}
                onClick={() => void handleBulkToday('dinner', 'ON')}
              >
                All Dinner ON
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busyKey !== null}
                onClick={() => void handleBulkToday('dinner', 'OFF')}
              >
                All Dinner OFF
              </Button>
            </div>
          </CardHeader>

          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                    <th className="py-2.5 pr-4">Member</th>
                    <th className="py-2.5 pr-4">Lunch</th>
                    <th className="py-2.5 pr-4">Dinner</th>
                    <th className="py-2.5 text-right">Today&apos;s Meals</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((row) => {
                    const dayMeals =
                      (row.lunch_status === 'ON' ? 1 : 0) + (row.dinner_status === 'ON' ? 1 : 0);
                    return (
                      <tr key={row.member_id} className="hover:bg-muted/40">
                        <td className="py-3 pr-4">
                          <div className="font-medium">{row.full_name}</div>
                          {row.room_number && (
                            <div className="text-xs text-muted-foreground">{row.room_number}</div>
                          )}
                        </td>
                        <td className="py-3 pr-4">
                          <div className="inline-flex items-center gap-1.5">
                            <Badge
                              variant={row.lunch_status === 'ON' ? 'success' : 'secondary'}
                              className="w-11 justify-center"
                            >
                              {row.lunch_status}
                            </Badge>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              disabled={busyKey === `${row.member_id}-lunch`}
                              onClick={() =>
                                void handleAdminToggleMember(
                                  row,
                                  'lunch',
                                  row.lunch_status === 'ON' ? 'OFF' : 'ON'
                                )
                              }
                            >
                              Set {row.lunch_status === 'ON' ? 'OFF' : 'ON'}
                            </Button>
                          </div>
                        </td>
                        <td className="py-3 pr-4">
                          <div className="inline-flex items-center gap-1.5">
                            <Badge
                              variant={row.dinner_status === 'ON' ? 'success' : 'secondary'}
                              className="w-11 justify-center"
                            >
                              {row.dinner_status}
                            </Badge>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              disabled={busyKey === `${row.member_id}-dinner`}
                              onClick={() =>
                                void handleAdminToggleMember(
                                  row,
                                  'dinner',
                                  row.dinner_status === 'ON' ? 'OFF' : 'ON'
                                )
                              }
                            >
                              Set {row.dinner_status === 'ON' ? 'OFF' : 'ON'}
                            </Button>
                          </div>
                        </td>
                        <td className="py-3 text-right font-semibold">{dayMeals}</td>
                      </tr>
                    );
                  })}
                  {rows.length === 0 && !loading && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-muted-foreground">
                        No active members found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
};
