import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { getDefaultRouteForRole, useAuth } from '@/contexts/AuthContext';
import { getZonedDateParts } from '@/lib/mealSchedule';
import { isSupabaseConfigured } from '@/lib/supabase';
import { fetchTodayRunningSummary } from '@/services/mealApi';
import type { FloorRunningSummaryRow } from '@/types/database';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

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
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadCounts = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const [todayData, tomorrowData] = await Promise.all([
        fetchTodayRunningSummary(dhakaNow.localDate),
        fetchTodayRunningSummary(tomorrowDate),
      ]);
      setTodayRows(todayData);
      setTomorrowRows(tomorrowData);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load running meal counts.');
    } finally {
      setLoading(false);
    }
  }, [dhakaNow.localDate, tomorrowDate]);

  useEffect(() => {
    void loadCounts();
  }, [loadCounts]);

  const todayTotals = useMemo(() => summarize(todayRows), [todayRows]);
  const tomorrowTotals = useMemo(() => summarize(tomorrowRows), [tomorrowRows]);

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white">
              MM
            </div>
            <div>
              <span className="text-base font-semibold text-slate-900">MessMeal</span>
              <span className="block text-xs text-slate-500">
                Public Meal Headcount · {dhakaNow.formattedTime} ({dhakaNow.localDate})
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadCounts()}
              disabled={loading}
              className="gap-1.5"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            {user && profile ? (
              <Button size="sm" asChild className="bg-slate-900 text-white hover:bg-slate-800">
                <Link to={getDefaultRouteForRole(profile.role)}>
                  <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
                  Dashboard
                </Link>
              </Button>
            ) : (
              <Button size="sm" asChild className="bg-slate-900 text-white hover:bg-slate-800">
                <Link to="/login">Sign In</Link>
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Today&apos;s Running Meals
          </h1>
          <p className="text-sm text-slate-500">
            Live floor-wise meal counts for today and tomorrow&apos;s forecast. Member names and
            financial records remain private.
          </p>
        </div>

        {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}

        {/* Today KPI Strip */}
        <div className="grid gap-4 sm:grid-cols-3">
          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Today&apos;s Lunch Running
              </CardDescription>
              <CardTitle className="text-3xl font-semibold tabular-nums text-emerald-700">
                {todayTotals.lunch}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              Date: {dhakaNow.localDate}
            </CardContent>
          </Card>

          <Card className="border-slate-200 bg-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Today&apos;s Dinner Running
              </CardDescription>
              <CardTitle className="text-3xl font-semibold tabular-nums text-emerald-700">
                {todayTotals.dinner}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              Date: {dhakaNow.localDate}
            </CardContent>
          </Card>

          <Card className="border-slate-200 bg-slate-900 text-white shadow-sm">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-medium uppercase tracking-wider text-slate-300">
                Total Running Today
              </CardDescription>
              <CardTitle className="text-3xl font-semibold tabular-nums text-white">
                {todayTotals.total}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-300">
              Across {todayTotals.members} active members
            </CardContent>
          </Card>
        </div>

        {/* Today Floor-Wise Breakdown */}
        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader className="border-b border-slate-100 pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-base text-slate-900">
                  Floor-Wise Breakdown — Today ({dhakaNow.localDate})
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  Number of Lunch and Dinner meals running on each floor.
                </CardDescription>
              </div>
              <Badge variant="success">Live</Badge>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <th className="pb-2.5 pr-4">Floor / Room</th>
                    <th className="pb-2.5 pr-4 text-right">Members</th>
                    <th className="pb-2.5 pr-4 text-right">Lunch</th>
                    <th className="pb-2.5 pr-4 text-right">Dinner</th>
                    <th className="pb-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {todayRows.map((r) => (
                    <tr key={r.room_number} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-4 font-medium text-slate-900">{r.room_number}</td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-slate-600">
                        {r.active_members}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-semibold tabular-nums text-emerald-700">
                        {r.lunch_on_count}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-semibold tabular-nums text-emerald-700">
                        {r.dinner_on_count}
                      </td>
                      <td className="py-2.5 text-right font-semibold tabular-nums text-slate-900">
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
        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader className="border-b border-slate-100 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base text-slate-900">
                  Tomorrow&apos;s Meal Forecast ({tomorrowDate})
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  Estimated headcount based on Auto (Continuous) members and advance schedules.
                </CardDescription>
              </div>
              <div className="flex gap-2 text-xs">
                <Badge variant="outline">Lunch: {tomorrowTotals.lunch}</Badge>
                <Badge variant="outline">Dinner: {tomorrowTotals.dinner}</Badge>
                <Badge variant="secondary">Total: {tomorrowTotals.total}</Badge>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <th className="pb-2.5 pr-4">Floor / Room</th>
                    <th className="pb-2.5 pr-4 text-right">Expected Lunch</th>
                    <th className="pb-2.5 pr-4 text-right">Expected Dinner</th>
                    <th className="pb-2.5 text-right">Expected Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tomorrowRows.map((r) => (
                    <tr key={r.room_number} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-4 font-medium text-slate-900">{r.room_number}</td>
                      <td className="py-2.5 pr-4 text-right font-medium tabular-nums text-slate-800">
                        {r.lunch_on_count}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-medium tabular-nums text-slate-800">
                        {r.dinner_on_count}
                      </td>
                      <td className="py-2.5 text-right font-semibold tabular-nums text-slate-900">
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
    </div>
  );
};
