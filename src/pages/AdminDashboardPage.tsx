import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Search, Settings } from 'lucide-react';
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
import { Input } from '@/components/ui/input';

interface MealPillToggleProps {
  status: MealStatus;
  disabled?: boolean;
  label: string;
  onToggle: (nextStatus: MealStatus) => void;
}

const MealPillToggle: React.FC<MealPillToggleProps> = ({ status, disabled, label, onToggle }) => {
  const isOn = status === 'ON';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isOn}
      aria-label={label}
      disabled={disabled}
      onClick={() => onToggle(isOn ? 'OFF' : 'ON')}
      className={`relative inline-flex h-8 w-[72px] shrink-0 items-center rounded-full p-1 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 ${
        isOn
          ? 'bg-emerald-500 shadow-inner'
          : 'bg-slate-200 ring-1 ring-inset ring-slate-300/80 shadow-inner'
      }`}
    >
      <span
        className={`h-6 w-6 rounded-full bg-white shadow-md transition-transform duration-200 ${
          isOn ? 'translate-x-0' : 'translate-x-10'
        }`}
      />
      <span
        className={`pointer-events-none absolute text-[11px] font-bold tracking-wide transition-colors ${
          isOn ? 'right-2.5 text-white' : 'left-2.5 text-slate-500'
        }`}
      >
        {isOn ? 'ON' : 'OFF'}
      </span>
    </button>
  );
};

export const AdminDashboardPage: React.FC = () => {
  const [settings, setSettings] = useState<MealAutomationSettings>(DEFAULT_AUTOMATION_SETTINGS);
  const [rows, setRows] = useState<DailyMealSheetRow[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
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
        <Card className="rounded-2xl border-slate-200/90 bg-white shadow-sm">
          <CardContent className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium text-slate-700">
                <span>Automation:</span>
                <Badge variant={schedule.automationEnabled ? 'success' : 'warning'} className="rounded-full px-2 py-0 text-[11px]">
                  {schedule.automationEnabled ? 'ON' : 'OFF'}
                </Badge>
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium text-slate-600">
                <span>Reset / Lock:</span>
                <strong className="font-semibold text-slate-900">{schedule.resetTimeLabel}</strong>
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium text-slate-600">
                <span>Opens:</span>
                <strong className="font-semibold text-slate-900">{schedule.activationTimeLabel}</strong>
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium text-slate-600">
                <span>Timezone:</span>
                <strong className="font-semibold text-slate-900">{schedule.timezoneLabel}</strong>
              </div>
            </div>
            <Badge
              variant={schedule.isOpen ? 'success' : 'warning'}
              className="w-fit shrink-0 rounded-full px-3 py-1 text-xs font-semibold"
            >
              {schedule.statusMessage}
            </Badge>
          </CardContent>
        </Card>

        {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
        {feedback && <Alert variant="success">{feedback}</Alert>}

        {/* Real-Time Meal Count Cards */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Total Lunch ON
              </CardDescription>
              <CardTitle className="text-3xl font-bold tabular-nums text-emerald-600">
                {counts.lunchOn}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Total Lunch OFF
              </CardDescription>
              <CardTitle className="text-3xl font-bold tabular-nums text-slate-600">
                {counts.lunchOff}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Total Dinner ON
              </CardDescription>
              <CardTitle className="text-3xl font-bold tabular-nums text-blue-600">
                {counts.dinnerOn}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Total Dinner OFF
              </CardDescription>
              <CardTitle className="text-3xl font-bold tabular-nums text-slate-600">
                {counts.dinnerOff}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card className="rounded-2xl border-0 bg-gradient-to-br from-emerald-600 to-teal-700 text-white shadow-md shadow-emerald-600/20">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold uppercase tracking-wider text-emerald-100">
                Total Meals Today
              </CardDescription>
              <CardTitle className="text-3xl font-bold tabular-nums text-white">
                {counts.totalMeals}
              </CardTitle>
            </CardHeader>
          </Card>
        </div>

        {/* Real-Time Attendance Table */}
        <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm">
          <CardHeader className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 sm:flex-row">
            <div>
              <CardTitle className="text-base font-bold text-slate-900">
                Today&apos;s Meal Attendance ({schedule.localDate})
              </CardTitle>
              <CardDescription>
                Toggle the Lunch or Dinner switch on any member&apos;s row to override their meal immediately.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-52">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <Input
                  type="search"
                  placeholder="Search member or floor..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 rounded-xl border-slate-200 bg-slate-50 pl-8 text-xs focus:bg-white"
                />
              </div>
              <Button
                variant="outline"
                size="sm"
                className="rounded-xl"
                disabled={busyKey !== null}
                onClick={() => void handleBulkToday('lunch', 'ON')}
              >
                All Lunch ON
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="rounded-xl"
                disabled={busyKey !== null}
                onClick={() => void handleBulkToday('lunch', 'OFF')}
              >
                All Lunch OFF
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="rounded-xl"
                disabled={busyKey !== null}
                onClick={() => void handleBulkToday('dinner', 'ON')}
              >
                All Dinner ON
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="rounded-xl"
                disabled={busyKey !== null}
                onClick={() => void handleBulkToday('dinner', 'OFF')}
              >
                All Dinner OFF
              </Button>
            </div>
          </CardHeader>

          <CardContent className="pt-4">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <th className="rounded-l-lg px-3 py-2.5">Member</th>
                    <th className="px-3 py-2.5">Lunch</th>
                    <th className="px-3 py-2.5">Dinner</th>
                    <th className="rounded-r-lg px-3 py-2.5 text-right">Today&apos;s Meals</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows
                    .filter((row) => {
                      const q = searchQuery.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        row.full_name.toLowerCase().includes(q) ||
                        (row.room_number ?? '').toLowerCase().includes(q)
                      );
                    })
                    .map((row) => {
                    const dayMeals =
                      (row.lunch_status === 'ON' ? 1 : 0) + (row.dinner_status === 'ON' ? 1 : 0);
                    return (
                      <tr key={row.member_id} className="transition-colors hover:bg-slate-50/80">
                        <td className="px-3 py-3">
                          <div className="font-semibold text-slate-900">{row.full_name}</div>
                          {row.room_number && (
                            <div className="text-xs text-slate-500">Floor/Room: {row.room_number}</div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <MealPillToggle
                            status={row.lunch_status}
                            label={`${row.full_name} Lunch toggle`}
                            disabled={busyKey === `${row.member_id}-lunch`}
                            onToggle={(next) => void handleAdminToggleMember(row, 'lunch', next)}
                          />
                        </td>
                        <td className="px-3 py-3">
                          <MealPillToggle
                            status={row.dinner_status}
                            label={`${row.full_name} Dinner toggle`}
                            disabled={busyKey === `${row.member_id}-dinner`}
                            onToggle={(next) => void handleAdminToggleMember(row, 'dinner', next)}
                          />
                        </td>
                        <td className="px-3 py-3 text-right font-bold tabular-nums text-slate-900">
                          {dayMeals}
                        </td>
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
