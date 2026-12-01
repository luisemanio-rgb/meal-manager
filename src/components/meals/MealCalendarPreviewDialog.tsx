import React, { useMemo } from 'react';
import { CalendarDays } from 'lucide-react';
import { resolveMemberDailyMeals } from '@/lib/mealSchedule';
import type { MealMode, MealRecord, MemberMealSchedule } from '@/types/database';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

interface MealCalendarPreviewDialogProps {
  monthKey: string;
  todayDate: string;
  meals: MealRecord[];
  schedules: MemberMealSchedule[];
  mealMode: MealMode;
}

export const MealCalendarPreviewDialog: React.FC<MealCalendarPreviewDialogProps> = ({
  monthKey,
  todayDate,
  meals,
  schedules,
  mealMode,
}) => {
  const days = useMemo(() => {
    const [year, month] = monthKey.split('-').map(Number);
    const totalDays = new Date(Date.UTC(year, month, 0)).getUTCDate();

    return Array.from({ length: totalDays }, (_, idx) => {
      const dayNum = idx + 1;
      const dateStr = `${monthKey}-${String(dayNum).padStart(2, '0')}`;

      // Only apply continuous auto-ON fallback to future dates (> todayDate); past & today never change retroactively
      const resolved = resolveMemberDailyMeals(
        meals,
        dateStr,
        dateStr > todayDate ? mealMode : 'daily'
      );
      let lunch = resolved.lunch;
      let dinner = resolved.dinner;

      // Also overlay explicit saved schedules for future preview accuracy
      const hasExplicitLunch = meals.some(
        (m) => m.meal_date === dateStr && m.session === 'lunch'
      );
      const hasExplicitDinner = meals.some(
        (m) => m.meal_date === dateStr && m.session === 'dinner'
      );

      for (const s of schedules) {
        if (dateStr >= s.start_date && dateStr <= s.end_date) {
          if (s.apply_lunch && !hasExplicitLunch) lunch = s.scheduled_status;
          if (s.apply_dinner && !hasExplicitDinner) dinner = s.scheduled_status;
        }
      }

      const state: 'both_on' | 'partial' | 'both_off' =
        lunch === 'ON' && dinner === 'ON'
          ? 'both_on'
          : lunch === 'ON' || dinner === 'ON'
            ? 'partial'
            : 'both_off';

      return {
        dayNum,
        dateStr,
        lunch,
        dinner,
        state,
        isToday: dateStr === todayDate,
      };
    });
  }, [monthKey, todayDate, meals, schedules, mealMode]);

  const counts = useMemo(() => {
    let onDays = 0;
    let offDays = 0;
    let partialDays = 0;
    for (const d of days) {
      if (d.state === 'both_on') onDays += 1;
      else if (d.state === 'both_off') offDays += 1;
      else partialDays += 1;
    }
    return { onDays, offDays, partialDays };
  }, [days]);

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1.5 border-slate-200 bg-white text-slate-900 shadow-xs hover:bg-slate-100 hover:text-slate-900"
        >
          <CalendarDays className="h-4 w-4 text-emerald-700" />
          Preview 30-Day Calendar
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-emerald-700" />
            Monthly Meal Schedule Preview ({monthKey})
          </DialogTitle>
          <DialogDescription>
            Quick visual overview of which days your meals are ON (Green) vs OFF (Red).
          </DialogDescription>
        </DialogHeader>

        {/* Legend */}
        <div className="flex flex-wrap items-center gap-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            ON ({counts.onDays} days)
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
            Half / 1 Meal ({counts.partialDays} days)
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
            OFF ({counts.offDays} days)
          </span>
        </div>

        {/* 30/31 Day Grid */}
        <div className="grid grid-cols-5 gap-2 sm:grid-cols-7">
          {days.map((d) => {
            const tileClass =
              d.state === 'both_on'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : d.state === 'partial'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900';

            const dotClass =
              d.state === 'both_on'
                ? 'bg-emerald-500'
                : d.state === 'partial'
                  ? 'bg-amber-500'
                  : 'bg-rose-500';

            return (
              <div
                key={d.dateStr}
                title={`${d.dateStr} — Lunch: ${d.lunch}, Dinner: ${d.dinner}`}
                className={`flex flex-col items-center justify-between rounded-lg border p-2 text-center ${tileClass} ${
                  d.isToday ? 'ring-2 ring-slate-900 ring-offset-1' : ''
                }`}
              >
                <span className="text-xs font-semibold">{d.dayNum}</span>
                <span className={`my-1 h-2.5 w-2.5 rounded-full ${dotClass}`} />
                <span className="text-[10px] font-medium opacity-80">
                  {d.lunch === 'ON' && d.dinner === 'ON'
                    ? 'ON'
                    : d.lunch === 'ON'
                      ? 'L'
                      : d.dinner === 'ON'
                        ? 'D'
                        : 'OFF'}
                </span>
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
};
