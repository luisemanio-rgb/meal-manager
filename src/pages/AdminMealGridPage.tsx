import React, { useEffect, useMemo, useState } from 'react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { getZonedDateParts } from '@/lib/mealSchedule';
import {
  fetchAllProfiles,
  fetchMealsForMonthAllMembers,
  fetchRecentMealChangeLogs,
} from '@/services/mealApi';
import type { MealChangeLog, MealRecord, Profile } from '@/types/database';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const AdminMealGridPage: React.FC = () => {
  const [monthKey, setMonthKey] = useState(
    () => getZonedDateParts(new Date(), 'Asia/Dhaka').monthKey
  );
  const [members, setMembers] = useState<Profile[]>([]);
  const [meals, setMeals] = useState<MealRecord[]>([]);
  const [logs, setLogs] = useState<MealChangeLog[]>([]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [profs, monthMeals, recentLogs] = await Promise.all([
          fetchAllProfiles(),
          fetchMealsForMonthAllMembers(monthKey),
          fetchRecentMealChangeLogs(30),
        ]);
        if (!active) return;
        setMembers(profs.filter((p) => p.is_active));
        setMeals(monthMeals);
        setLogs(recentLogs);
      } catch {
        // ignore transient error
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [monthKey]);

  const daysInMonth = useMemo(() => {
    const [y, m] = monthKey.split('-').map(Number);
    const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return Array.from({ length: total }, (_, idx) => {
      const day = String(idx + 1).padStart(2, '0');
      return { dayNum: idx + 1, dateStr: `${monthKey}-${day}` };
    });
  }, [monthKey]);

  const todayStr = useMemo(
    () => getZonedDateParts(new Date(), 'Asia/Dhaka').localDate,
    []
  );

  const lookup = useMemo(() => {
    const map = new Map<string, { lunch?: string; dinner?: string }>();
    for (const r of meals) {
      const key = `${r.member_id}|${r.meal_date}`;
      const entry = map.get(key) ?? {};
      if (r.session === 'lunch') entry.lunch = r.status;
      if (r.session === 'dinner') entry.dinner = r.status;
      map.set(key, entry);
    }
    return map;
  }, [meals]);

  const memberNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) map.set(m.id, m.full_name);
    return map;
  }, [members]);

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Monthly Meal Register Grid</h1>
            <p className="text-sm text-muted-foreground">
              Full monthly meal chart (LD = Lunch &amp; Dinner, L = Lunch only, D = Dinner only, – =
              OFF).
            </p>
          </div>
          <div className="w-44 space-y-1">
            <Label htmlFor="grid-month">Month</Label>
            <Input
              id="grid-month"
              type="month"
              value={monthKey}
              onChange={(e) => setMonthKey(e.target.value)}
            />
          </div>
        </div>

        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader>
            <CardTitle className="text-base font-semibold text-slate-900">
              Meal Sheet ({monthKey})
            </CardTitle>
            <CardDescription>
              Historical records remain archived permanently even after midnight resets.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b bg-muted/50 text-muted-foreground">
                    <th className="sticky left-0 z-10 bg-muted/90 px-3 py-2 text-left font-semibold">
                      Member
                    </th>
                    {daysInMonth.map((d) => (
                      <th key={d.dateStr} className="min-w-[30px] px-1 py-2 text-center">
                        {d.dayNum}
                      </th>
                    ))}
                    <th className="px-3 py-2 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {members.map((member) => {
                    let total = 0;
                    return (
                      <tr key={member.id} className="hover:bg-muted/30">
                        <td className="sticky left-0 z-10 bg-card px-3 py-2 font-medium whitespace-nowrap border-r">
                          {member.full_name}
                        </td>
                        {daysInMonth.map((d) => {
                          const cell = lookup.get(`${member.id}|${d.dateStr}`);
                          const fallbackOn =
                            d.dateStr >= todayStr && member.meal_mode === 'continuous';
                          const l = cell?.lunch ? cell.lunch === 'ON' : fallbackOn;
                          const dn = cell?.dinner ? cell.dinner === 'ON' : fallbackOn;
                          total += (l ? 1 : 0) + (dn ? 1 : 0);
                          const code = l && dn ? 'LD' : l ? 'L' : dn ? 'D' : '–';
                          return (
                            <td
                              key={d.dateStr}
                              className={`px-1 py-2 text-center font-medium ${
                                code === 'LD'
                                  ? 'bg-emerald-50 text-emerald-800'
                                  : code === 'L' || code === 'D'
                                    ? 'bg-amber-50 text-amber-800'
                                    : 'text-slate-300'
                              }`}
                            >
                              {code}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2 text-right font-bold text-primary">{total}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader>
            <CardTitle className="text-base font-semibold text-slate-900">
              Recent Meal Change Audit Trail
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                    <th className="pb-2">Member</th>
                    <th className="pb-2">Meal Date</th>
                    <th className="pb-2">Session</th>
                    <th className="pb-2">Status</th>
                    <th className="pb-2">Source</th>
                    <th className="pb-2 text-right">Timestamp (BD)</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {logs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 font-medium">
                        {memberNameMap.get(log.member_id) ?? 'Member'}
                      </td>
                      <td className="py-2">{log.meal_date}</td>
                      <td className="py-2 capitalize">{log.session}</td>
                      <td className="py-2">
                        <Badge variant={log.selected_status === 'ON' ? 'success' : 'secondary'}>
                          {log.selected_status}
                        </Badge>
                      </td>
                      <td className="py-2 text-xs text-muted-foreground">{log.change_source}</td>
                      <td className="py-2 text-right text-xs text-muted-foreground">
                        {new Date(log.changed_at).toLocaleString('en-US', {
                          timeZone: 'Asia/Dhaka',
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
};
