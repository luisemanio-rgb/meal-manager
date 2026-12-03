import React, { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { getZonedDateParts } from '@/lib/mealSchedule';
import {
  fetchAllProfiles,
  fetchMealsForMonthAllMembers,
  fetchRecentMealChangeLogs,
} from '@/services/mealApi';
import type { MealChangeLog, MealRecord, Profile } from '@/types/database';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

function colLetter(zeroBasedIdx: number): string {
  let n = zeroBasedIdx + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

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

  const handleExportGoogleSheetCsv = () => {
    const firstDayCol = colLetter(2); // C
    const lastDayCol = colLetter(1 + daysInMonth.length); // e.g. AG for 31 days
    const baseColIdx = 2 + daysInMonth.length; // AH
    const lunchCntCol = colLetter(baseColIdx);
    const dinnerCntCol = colLetter(baseColIdx + 1);
    const totalMealsCol = colLetter(baseColIdx + 2);
    const mealCostCol = colLetter(baseColIdx + 3);
    const sharedCostCol = colLetter(baseColIdx + 4);
    const totalExpCol = colLetter(baseColIdx + 5);
    const depositCol = colLetter(baseColIdx + 6);

    const startDataRow = 4;
    const endDataRow = Math.max(startDataRow, startDataRow + members.length - 1);

    // Row 1: Summary settings row (Bazar, Utility, Total Mess Meals, Lunch=40, Dinner=30)
    const summaryRow = [
      `"Month: ${monthKey}"`,
      '"Total Bazar (BDT):"',
      0,
      '"Total Utility (BDT):"',
      0,
      '"Total Mess Meals:"',
      `"=SUM(${totalMealsCol}${startDataRow}:${totalMealsCol}${endDataRow})"`,
      '"Lunch Price (TK):"',
      40,
      '"Dinner Price (TK):"',
      30,
    ].join(',');

    // Row 2: Code Legend
    const blankRow = '"Code Guide: 1 = Lunch (40 TK) | 2 = Dinner (30 TK) | 3 = Both (70 TK) | 0 = None (0 TK)"';

    // Row 3: Table headers
    const headers = [
      '"Member Name"',
      '"Floor / Room"',
      ...daysInMonth.map((d) => `"${String(d.dayNum).padStart(2, '0')}"`),
      '"Lunch Count"',
      '"Dinner Count"',
      '"Total Meals"',
      '"Meal Cost (BDT)"',
      '"Shared Cost (BDT)"',
      '"Total Expense (BDT)"',
      '"Total Deposit (BDT)"',
      '"Due (Pay)"',
      '"Receivable (Get)"',
    ].join(',');

    // Data rows (1 = Lunch, 2 = Dinner, 3 = Both, 0 = None; formula computes Lunch*40 + Dinner*30)
    const memberRows = members.map((member, idx) => {
      const rNum = startDataRow + idx;
      const dayCodes = daysInMonth.map((d) => {
        const cell = lookup.get(`${member.id}|${d.dateStr}`);
        const fallbackOn = d.dateStr >= todayStr && member.meal_mode === 'continuous';
        const l = cell?.lunch ? cell.lunch === 'ON' : fallbackOn;
        const dn = cell?.dinner ? cell.dinner === 'ON' : fallbackOn;
        if (l && dn) return 3;
        if (l) return 1;
        if (dn) return 2;
        return 0;
      });

      const rangeRef = `${firstDayCol}${rNum}:${lastDayCol}${rNum}`;
      return [
        `"${member.full_name.replace(/"/g, '""')}"`,
        `"${(member.room_number ?? '').replace(/"/g, '""')}"`,
        ...dayCodes,
        `"=COUNTIF(${rangeRef}, 1)+COUNTIF(${rangeRef}, 3)"`,
        `"=COUNTIF(${rangeRef}, 2)+COUNTIF(${rangeRef}, 3)"`,
        `"=SUM(${lunchCntCol}${rNum}:${dinnerCntCol}${rNum})"`,
        `"=ROUND(${lunchCntCol}${rNum}*$I$1+${dinnerCntCol}${rNum}*$K$1, 2)"`,
        `"=IF(COUNTA(A${startDataRow}:A${endDataRow})>0, ROUND($E$1/COUNTA(A${startDataRow}:A${endDataRow}), 2), 0)"`,
        `"=ROUND(${mealCostCol}${rNum}+${sharedCostCol}${rNum}, 2)"`,
        0,
        `"=MAX(0, ROUND(${totalExpCol}${rNum}-${depositCol}${rNum}, 2))"`,
        `"=MAX(0, ROUND(${depositCol}${rNum}-${totalExpCol}${rNum}, 2))"`,
      ].join(',');
    });

    // Bottom Daily Totals rows
    const dailyTotalRow = [
      '"DAILY TOTAL MEALS"',
      '""',
      ...daysInMonth.map((_, idx) => {
        const col = colLetter(2 + idx);
        const r = `${col}${startDataRow}:${col}${endDataRow}`;
        return `"=COUNTIF(${r}, 1)+COUNTIF(${r}, 2)+2*COUNTIF(${r}, 3)"`;
      }),
      `"=SUM(${lunchCntCol}${startDataRow}:${lunchCntCol}${endDataRow})"`,
      `"=SUM(${dinnerCntCol}${startDataRow}:${dinnerCntCol}${endDataRow})"`,
      `"=SUM(${totalMealsCol}${startDataRow}:${totalMealsCol}${endDataRow})"`,
      `"=SUM(${mealCostCol}${startDataRow}:${mealCostCol}${endDataRow})"`,
      `"=SUM(${sharedCostCol}${startDataRow}:${sharedCostCol}${endDataRow})"`,
      `"=SUM(${totalExpCol}${startDataRow}:${totalExpCol}${endDataRow})"`,
      `"=SUM(${depositCol}${startDataRow}:${depositCol}${endDataRow})"`,
    ].join(',');

    const dailyLunchRow = [
      '"DAILY LUNCH ON (40 TK)"',
      '""',
      ...daysInMonth.map((_, idx) => {
        const col = colLetter(2 + idx);
        const r = `${col}${startDataRow}:${col}${endDataRow}`;
        return `"=COUNTIF(${r}, 1)+COUNTIF(${r}, 3)"`;
      }),
    ].join(',');

    const dailyDinnerRow = [
      '"DAILY DINNER ON (30 TK)"',
      '""',
      ...daysInMonth.map((_, idx) => {
        const col = colLetter(2 + idx);
        const r = `${col}${startDataRow}:${col}${endDataRow}`;
        return `"=COUNTIF(${r}, 2)+COUNTIF(${r}, 3)"`;
      }),
    ].join(',');

    const csvContent = [
      summaryRow,
      blankRow,
      headers,
      ...memberRows,
      dailyTotalRow,
      dailyLunchRow,
      dailyDinnerRow,
    ].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `messmeal-google-sheet-${monthKey}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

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
          <div className="flex flex-wrap items-end gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={handleExportGoogleSheetCsv}
              disabled={members.length === 0}
              className="gap-1.5"
            >
              <Download className="h-4 w-4 text-emerald-600" />
              Export Google Sheet (.csv)
            </Button>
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
