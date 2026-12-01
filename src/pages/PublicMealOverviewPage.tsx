import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Loader2,
  MapPin,
  Phone,
  RefreshCw,
  ShieldCheck,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { getDefaultRouteForRole, useAuth } from '@/contexts/AuthContext';
import { getZonedDateParts } from '@/lib/mealSchedule';
import { isSupabaseConfigured } from '@/lib/supabase';
import {
  fetchFloorRunningMembers,
  fetchMessManagerContact,
  fetchTodayRunningSummary,
} from '@/services/mealApi';
import type {
  FloorRunningMemberRow,
  FloorRunningSummaryRow,
  MessManagerContact,
} from '@/types/database';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function summarize(rows: FloorRunningSummaryRow[]) {
  return rows.reduce(
    (acc, r) => ({
      members: acc.members + Number(r.active_members),
      lunch: acc.lunch + Number(r.lunch_on_count),
      dinner: acc.dinner + Number(r.dinner_on_count),
      total: acc.total + Number(r.total_running_meals),
    }),
    { members: 0, lunch: 0, dinner: 0, total: 0 }
  );
}

export const PublicMealOverviewPage: React.FC = () => {
  const { user, profile } = useAuth();
  const dhakaNow = useMemo(() => getZonedDateParts(new Date(), 'Asia/Dhaka'), []);
  const tomorrowDate = useMemo(() => addDays(dhakaNow.localDate, 1), [dhakaNow.localDate]);

  const [todayRows, setTodayRows] = useState<FloorRunningSummaryRow[]>([]);
  const [tomorrowRows, setTomorrowRows] = useState<FloorRunningSummaryRow[]>([]);
  const [manager, setManager] = useState<MessManagerContact | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Floor members modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedFloor, setSelectedFloor] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(dhakaNow.localDate);
  const [sessionFilter, setSessionFilter] = useState<'all' | 'lunch' | 'dinner'>('all');
  const [floorMembers, setFloorMembers] = useState<FloorRunningMemberRow[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);

  const loadCounts = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const [todayData, tomorrowData, managerContact] = await Promise.all([
        fetchTodayRunningSummary(dhakaNow.localDate),
        fetchTodayRunningSummary(tomorrowDate),
        typeof fetchMessManagerContact === 'function'
          ? fetchMessManagerContact().catch(() => null)
          : Promise.resolve(null),
      ]);
      setTodayRows(todayData);
      setTomorrowRows(tomorrowData);
      setManager(managerContact);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load running meal counts.');
    } finally {
      setLoading(false);
    }
  }, [dhakaNow.localDate, tomorrowDate]);

  useEffect(() => {
    void loadCounts();
  }, [loadCounts]);

  const openFloorMembers = async (
    roomNumber: string,
    targetDate: string,
    initialFilter: 'all' | 'lunch' | 'dinner'
  ) => {
    setSelectedFloor(roomNumber);
    setSelectedDate(targetDate);
    setSessionFilter(initialFilter);
    setFloorMembers([]);
    setMembersError(null);
    setModalOpen(true);

    if (!isSupabaseConfigured) return;

    setMembersLoading(true);
    try {
      const rows = await fetchFloorRunningMembers(roomNumber, targetDate);
      setFloorMembers(rows);
    } catch (err) {
      setMembersError(err instanceof Error ? err.message : 'Unable to load floor member names.');
    } finally {
      setMembersLoading(false);
    }
  };

  const filteredFloorMembers = useMemo(() => {
    if (sessionFilter === 'lunch') {
      return floorMembers.filter((m) => m.lunch_status === 'ON');
    }
    if (sessionFilter === 'dinner') {
      return floorMembers.filter((m) => m.dinner_status === 'ON');
    }
    return floorMembers;
  }, [floorMembers, sessionFilter]);

  const todayTotals = useMemo(() => summarize(todayRows), [todayRows]);
  const tomorrowTotals = useMemo(() => summarize(tomorrowRows), [tomorrowRows]);

  return (
    <div className="min-h-screen bg-[#F3F6FC] text-[#172B4D]">
      <header className="sticky top-0 z-20 border-b border-[#E2E8F0] bg-white/95 shadow-xs backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-2 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#2563EB] text-white shadow-sm shadow-blue-600/25">
              <UtensilsCrossed className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <span className="block truncate text-base font-bold leading-tight text-[#172B4D]">
                MessMeal
              </span>
              <span className="block truncate text-[11px] font-medium text-[#64748B] sm:text-xs">
                <span className="sm:hidden">Live Headcount</span>
                <span className="hidden sm:inline">
                  Live Meal Headcount · {dhakaNow.formattedTime} ({dhakaNow.localDate})
                </span>
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadCounts()}
              disabled={loading}
              aria-label="Refresh"
              className="gap-1.5 rounded-xl border-slate-200 px-2.5 sm:px-3"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </Button>
            {user && profile ? (
              <Button size="sm" asChild className="whitespace-nowrap rounded-xl bg-blue-600 text-white shadow-sm hover:bg-blue-700">
                <Link to={getDefaultRouteForRole(profile.role)}>
                  <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
                  Dashboard
                </Link>
              </Button>
            ) : (
              <Button size="sm" asChild className="whitespace-nowrap rounded-xl bg-blue-600 px-3.5 text-white shadow-sm hover:bg-blue-700">
                <Link to="/login">Sign In</Link>
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Today&apos;s Running Meals
            </h1>
            <p className="mt-0.5 text-sm text-slate-600">
              Live floor-wise meal counts for today and tomorrow&apos;s forecast. Click any floor
              count to view member names.
            </p>
          </div>
          <div className="inline-flex w-fit items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600 shadow-xs sm:hidden">
            <span>{dhakaNow.formattedTime}</span>
            <span>·</span>
            <span>{dhakaNow.localDate}</span>
          </div>
        </div>

        {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}

        {/* Today KPI Strip */}
        <div className="grid gap-4 sm:grid-cols-3">
          <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Today&apos;s Lunch Running
              </CardDescription>
              <CardTitle className="text-3xl font-bold tabular-nums text-emerald-600">
                {todayTotals.lunch}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              Date: {dhakaNow.localDate} · Deducts at 2:00 PM
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Today&apos;s Dinner Running
              </CardDescription>
              <CardTitle className="text-3xl font-bold tabular-nums text-blue-600">
                {todayTotals.dinner}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              Date: {dhakaNow.localDate} · Deducts at 8:00 PM
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-0 bg-gradient-to-br from-emerald-600 to-teal-700 text-white shadow-md shadow-emerald-600/20">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold uppercase tracking-wider text-emerald-100">
                Total Running Today
              </CardDescription>
              <CardTitle className="text-3xl font-bold tabular-nums text-white">
                {todayTotals.total}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-emerald-50">
              Across {todayTotals.members} active members
            </CardContent>
          </Card>
        </div>

        {/* Mess Manager Detail Card (Main Menu / Home Page) */}
        {manager && (
          <Card className="rounded-2xl border-slate-200/90 border-l-4 border-l-blue-600 bg-white shadow-sm">
            <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div className="flex items-center gap-3.5">
                {manager.avatar_url ? (
                  <img
                    src={manager.avatar_url}
                    alt={manager.full_name}
                    className="h-14 w-14 shrink-0 rounded-full border-2 border-blue-100 object-cover shadow-sm"
                  />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 text-base font-bold text-white shadow-sm">
                    {manager.full_name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-blue-700 ring-1 ring-blue-200/80">
                      <ShieldCheck className="h-3 w-3" />
                      Mess Manager
                    </span>
                  </div>
                  <h2 className="mt-1 text-base font-bold text-slate-900">{manager.full_name}</h2>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 text-slate-400" />
                      Floor / Room:{' '}
                      <strong className="text-slate-900">
                        {manager.room_number || 'Not set'}
                      </strong>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Phone className="h-3.5 w-3.5 text-slate-400" />
                      Phone:{' '}
                      {manager.phone ? (
                        <a
                          href={`tel:${manager.phone}`}
                          className="font-semibold text-blue-700 hover:underline"
                        >
                          {manager.phone}
                        </a>
                      ) : (
                        <strong className="text-slate-900">Not set</strong>
                      )}
                    </span>
                  </p>
                </div>
              </div>
              {manager.phone && (
                <Button size="sm" variant="outline" asChild className="rounded-xl border-blue-200 text-blue-700 hover:bg-blue-50">
                  <a href={`tel:${manager.phone}`} className="gap-1.5">
                    <Phone className="h-3.5 w-3.5" />
                    Call Manager
                  </a>
                </Button>
              )}
            </CardContent>
          </Card>
        )}

        {/* Today Floor-Wise Breakdown */}
        <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm">
          <CardHeader className="border-b border-slate-100 pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base font-bold text-slate-900">
                  Floor-Wise Breakdown — Today ({dhakaNow.localDate})
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  Click the Lunch, Dinner, or Members count on any floor to view names in a popup.
                </CardDescription>
              </div>
              <Badge variant="success" className="rounded-full px-3">Live</Badge>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <th className="rounded-l-lg px-3 py-2.5">Floor / Room</th>
                    <th className="px-3 py-2.5 text-right">Members</th>
                    <th className="px-3 py-2.5 text-right">Lunch</th>
                    <th className="px-3 py-2.5 text-right">Dinner</th>
                    <th className="rounded-r-lg px-3 py-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {todayRows.map((r) => (
                    <tr key={r.room_number} className="transition-colors hover:bg-slate-50/80">
                      <td className="px-3 py-3 font-semibold text-slate-900">
                        <div className="flex items-center gap-2">
                          <span>{r.room_number}</span>
                          <button
                            type="button"
                            onClick={() => void openFloorMembers(r.room_number, dhakaNow.localDate, 'all')}
                            className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                          >
                            <Users className="h-3 w-3" />
                            Names
                          </button>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <button
                          type="button"
                          onClick={() => void openFloorMembers(r.room_number, dhakaNow.localDate, 'all')}
                          title={`View all ${r.active_members} members on ${r.room_number}`}
                          className="inline-flex min-w-[2rem] items-center justify-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-200"
                        >
                          {r.active_members}
                        </button>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <button
                          type="button"
                          onClick={() => void openFloorMembers(r.room_number, dhakaNow.localDate, 'lunch')}
                          title={`Click to view ${r.room_number} Lunch members`}
                          aria-label={`${r.room_number} Lunch count ${r.lunch_on_count}`}
                          className="inline-flex min-w-[2.25rem] items-center justify-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200/80 transition-colors hover:bg-emerald-100"
                        >
                          {r.lunch_on_count}
                        </button>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <button
                          type="button"
                          onClick={() => void openFloorMembers(r.room_number, dhakaNow.localDate, 'dinner')}
                          title={`Click to view ${r.room_number} Dinner members`}
                          aria-label={`${r.room_number} Dinner count ${r.dinner_on_count}`}
                          className="inline-flex min-w-[2.25rem] items-center justify-center rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-bold text-blue-700 ring-1 ring-blue-200/80 transition-colors hover:bg-blue-100"
                        >
                          {r.dinner_on_count}
                        </button>
                      </td>
                      <td className="px-3 py-3 text-right font-bold tabular-nums text-slate-900">
                        {r.total_running_meals}
                      </td>
                    </tr>
                  ))}
                  {todayRows.length === 0 && !loading && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        No active floors found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        {/* Tomorrow Forecast */}
        <Card className="rounded-2xl border-slate-200/80 bg-white shadow-sm">
          <CardHeader className="border-b border-slate-100 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base font-bold text-slate-900">
                  Tomorrow&apos;s Meal Forecast ({tomorrowDate})
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  Estimated headcount based on Auto (Continuous) members and advance schedules. Click
                  counts to view names.
                </CardDescription>
              </div>
              <div className="flex gap-2 text-xs">
                <Badge variant="outline" className="rounded-full">Lunch: {tomorrowTotals.lunch}</Badge>
                <Badge variant="outline" className="rounded-full">Dinner: {tomorrowTotals.dinner}</Badge>
                <Badge variant="secondary" className="rounded-full">Total: {tomorrowTotals.total}</Badge>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <th className="rounded-l-lg px-3 py-2.5">Floor / Room</th>
                    <th className="px-3 py-2.5 text-right">Expected Lunch</th>
                    <th className="px-3 py-2.5 text-right">Expected Dinner</th>
                    <th className="rounded-r-lg px-3 py-2.5 text-right">Expected Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tomorrowRows.map((r) => (
                    <tr key={r.room_number} className="transition-colors hover:bg-slate-50/80">
                      <td className="px-3 py-3 font-semibold text-slate-900">{r.room_number}</td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <button
                          type="button"
                          onClick={() => void openFloorMembers(r.room_number, tomorrowDate, 'lunch')}
                          className="inline-flex min-w-[2.25rem] items-center justify-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200/80 hover:bg-emerald-100"
                        >
                          {r.lunch_on_count}
                        </button>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <button
                          type="button"
                          onClick={() => void openFloorMembers(r.room_number, tomorrowDate, 'dinner')}
                          className="inline-flex min-w-[2.25rem] items-center justify-center rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 ring-1 ring-blue-200/80 hover:bg-blue-100"
                        >
                          {r.dinner_on_count}
                        </button>
                      </td>
                      <td className="px-3 py-3 text-right font-bold tabular-nums text-slate-900">
                        {r.total_running_meals}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </main>

      {/* Floor Members Popup Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-slate-900">
              {selectedFloor} — Running Members
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Meal status for {selectedDate} (Names &amp; ON/OFF status only)
            </DialogDescription>
          </DialogHeader>

          <div className="flex gap-1.5 rounded-xl bg-slate-100 p-1">
            {([
              { id: 'lunch', label: `Lunch ON (${floorMembers.filter((m) => m.lunch_status === 'ON').length})` },
              { id: 'dinner', label: `Dinner ON (${floorMembers.filter((m) => m.dinner_status === 'ON').length})` },
              { id: 'all', label: `All (${floorMembers.length})` },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSessionFilter(tab.id)}
                className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all ${
                  sessionFilter === tab.id
                    ? 'bg-white text-blue-600 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {membersError && <Alert variant="destructive">{membersError}</Alert>}

          {membersLoading ? (
            <div className="flex items-center justify-center py-8 text-sm text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-blue-600" />
              Loading floor members...
            </div>
          ) : filteredFloorMembers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500">
              No members with {sessionFilter === 'all' ? 'active status' : `${sessionFilter} ON`} on{' '}
              {selectedFloor}.
            </div>
          ) : (
            <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200/80">
              {filteredFloorMembers.map((member, idx) => (
                <div
                  key={`${member.full_name}-${idx}`}
                  className="flex items-center justify-between px-3.5 py-2.5 text-sm"
                >
                  <span className="font-medium text-slate-900">{member.full_name}</span>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        member.lunch_status === 'ON'
                          ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      Lunch: {member.lunch_status}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        member.dinner_status === 'ON'
                          ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200/80'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      Dinner: {member.dinner_status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
