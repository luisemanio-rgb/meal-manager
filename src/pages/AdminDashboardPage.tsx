import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Calendar, Globe, RefreshCw, RotateCcw, Search, Settings } from 'lucide-react';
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

        {/* Automation Status Summary Banner */}
        <div
          className={`relative rounded-2xl p-[1.5px] shadow-lg transition-all ${
            schedule.automationEnabled
              ? 'bg-gradient-to-r from-emerald-400/90 via-cyan-400/75 to-blue-500/90 shadow-emerald-950/15'
              : 'bg-gradient-to-r from-amber-400/90 via-orange-400/75 to-rose-500/90 shadow-amber-950/15'
          }`}
        >
          <div className="relative overflow-hidden rounded-[15px] bg-gradient-to-br from-[#061823] via-[#091936] to-[#0b2369] px-5 py-4 text-white sm:px-6 sm:py-5">
            {/* Ambient edge glows matching the neon glass frame */}
            <div
              className={`pointer-events-none absolute -left-10 -top-10 h-44 w-44 rounded-full blur-3xl ${
                schedule.automationEnabled ? 'bg-emerald-500/20' : 'bg-amber-500/20'
              }`}
            />
            <div className="pointer-events-none absolute -right-10 -top-10 h-48 w-56 rounded-full bg-blue-500/25 blur-3xl" />

            <div className="relative z-10 space-y-4">
              {/* Top Row: Automation status + Reset/Lock + Opens + Timezone */}
              <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
                {/* Automation ON/OFF */}
                <div className="flex items-center gap-4">
                  <div
                    className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 ${
                      schedule.automationEnabled
                        ? 'border-emerald-400 bg-emerald-500/15 text-white shadow-[0_0_22px_rgba(16,185,129,0.45)]'
                        : 'border-amber-400 bg-amber-500/15 text-amber-100 shadow-[0_0_22px_rgba(245,158,11,0.4)]'
                    }`}
                  >
                    <Settings className="h-6 w-6" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 text-lg font-bold tracking-tight sm:text-xl">
                      <span className="text-white">Automation:</span>
                      <span
                        className={
                          schedule.automationEnabled ? 'text-emerald-400' : 'text-amber-400'
                        }
                      >
                        {schedule.automationEnabled ? 'ON' : 'OFF'}
                      </span>
                    </div>
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-300 sm:text-sm">
                      <span>
                        {schedule.automationEnabled
                          ? 'System is running smoothly'
                          : 'Automatic schedule is paused'}
                      </span>
                      <span
                        className={`inline-block h-2 w-2 rounded-full ${
                          schedule.automationEnabled
                            ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                            : 'bg-amber-400 shadow-[0_0_8px_#fbbf24]'
                        }`}
                      />
                    </p>
                  </div>
                </div>

                {/* Metrics with vertical dividers */}
                <div className="grid grid-cols-1 gap-4 border-t border-white/10 pt-3.5 sm:grid-cols-3 lg:flex lg:flex-1 lg:items-center lg:justify-around lg:gap-0 lg:border-t-0 lg:pt-0">
                  <div className="hidden h-12 w-px bg-white/15 lg:block" />

                  <div className="flex flex-col items-start gap-1">
                    <RotateCcw className="h-5 w-5 text-blue-400 drop-shadow-[0_0_8px_rgba(96,165,250,0.45)]" />
                    <span className="text-xs font-medium text-slate-300">Reset/Lock</span>
                    <strong className="text-base font-bold tracking-tight text-white tabular-nums">
                      {schedule.resetTimeLabel}
                    </strong>
                  </div>

                  <div className="hidden h-12 w-px bg-white/15 lg:block" />

                  <div className="flex flex-col items-start gap-1">
                    <Calendar className="h-5 w-5 text-indigo-400 drop-shadow-[0_0_8px_rgba(129,140,248,0.45)]" />
                    <span className="text-xs font-medium text-slate-300">Opens</span>
                    <strong className="text-base font-bold tracking-tight text-white tabular-nums">
                      {schedule.activationTimeLabel}
                    </strong>
                  </div>

                  <div className="hidden h-12 w-px bg-white/15 lg:block" />

                  <div className="flex flex-col items-start gap-1">
                    <Globe className="h-5 w-5 text-sky-400 drop-shadow-[0_0_8px_rgba(56,189,248,0.45)]" />
                    <span className="text-xs font-medium text-slate-300">Timezone</span>
                    <strong className="text-base font-bold tracking-tight text-white">
                      {schedule.timezoneLabel}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Bottom Highlight Notice Strip */}
              <div
                className={`relative flex items-center gap-3.5 overflow-hidden rounded-xl border px-4 py-2.5 ${
                  schedule.isOpen
                    ? 'border-emerald-400/55 bg-gradient-to-r from-emerald-500/15 via-emerald-950/35 to-teal-500/20'
                    : schedule.reason === 'admin_disabled'
                      ? 'border-rose-400/60 bg-gradient-to-r from-rose-500/15 via-rose-950/35 to-amber-500/15'
                      : 'border-amber-400/65 bg-gradient-to-r from-amber-500/15 via-amber-900/20 to-amber-500/20'
                }`}
              >
                <Bell
                  className={`h-5 w-5 shrink-0 ${
                    schedule.isOpen
                      ? 'fill-emerald-400/25 text-emerald-400 drop-shadow-[0_0_8px_rgba(52,211,153,0.45)]'
                      : schedule.reason === 'admin_disabled'
                        ? 'fill-rose-400/25 text-rose-400 drop-shadow-[0_0_8px_rgba(251,113,133,0.45)]'
                        : 'fill-amber-400 text-amber-400 drop-shadow-[0_0_8px_rgba(251,191,36,0.5)]'
                  }`}
                />
                <span className="h-5 w-px shrink-0 bg-white/20" />
                <p
                  className={`text-sm font-medium ${
                    schedule.isOpen
                      ? 'text-emerald-100'
                      : schedule.reason === 'admin_disabled'
                        ? 'text-rose-100'
                        : 'text-amber-100'
                  }`}
                >
                  {schedule.statusMessage}
                </p>
              </div>
            </div>
          </div>
        </div>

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
