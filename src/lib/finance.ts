import type {
  DepositRecord,
  ExpenseRecord,
  MealRecord,
  MonthlySettlementRow,
  Profile,
} from '@/types/database';
import { getMonthDateRange } from '@/lib/utils';

export function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export interface MonthlyFinancialReport {
  monthKey: string;
  totalMeals: number;
  totalBazar: number;
  totalUtility: number;
  totalExpenses: number;
  totalDeposits: number;
  mealRate: number;
  sharedPerMember: number;
  messCashBalance: number;
  totalDueFromMembers: number;
  totalPayableByManager: number;
  rows: MonthlySettlementRow[];
}

export function calculateMonthlyFinancialReport(params: {
  monthKey: string;
  members: Profile[];
  meals: MealRecord[];
  deposits: DepositRecord[];
  expenses: ExpenseRecord[];
  asOfDate?: string;
}): MonthlyFinancialReport {
  const { monthKey, members, meals, deposits, expenses, asOfDate } = params;
  const { start, end } = getMonthDateRange(monthKey);
  const effectiveEnd = asOfDate && asOfDate < end ? asOfDate : end;

  const activeMembers = members
    .filter((m) => m.is_active)
    .sort((a, b) => a.full_name.localeCompare(b.full_name));

  const monthMeals = meals.filter(
    (m) => m.meal_date >= start && m.meal_date <= effectiveEnd && m.status === 'ON'
  );
  const monthDeposits = deposits.filter((d) => d.deposit_date >= start && d.deposit_date <= end);
  const monthExpenses = expenses.filter((e) => e.expense_date >= start && e.expense_date <= end);

  const totalMeals = monthMeals.length;
  const totalBazar = roundCurrency(
    monthExpenses.filter((e) => e.category === 'bazar').reduce((sum, e) => sum + Number(e.amount), 0)
  );
  const totalUtility = roundCurrency(
    monthExpenses
      .filter((e) => e.category === 'utility' || e.category === 'other')
      .reduce((sum, e) => sum + Number(e.amount), 0)
  );
  const totalExpenses = roundCurrency(totalBazar + totalUtility);
  const totalDeposits = roundCurrency(
    monthDeposits.reduce((sum, d) => sum + Number(d.amount), 0)
  );

  const mealRate = totalMeals > 0 ? roundCurrency(totalBazar / totalMeals) : 0;
  const sharedPerMember =
    activeMembers.length > 0 ? roundCurrency(totalUtility / activeMembers.length) : 0;

  const mealsByMember = new Map<string, number>();
  for (const m of monthMeals) {
    mealsByMember.set(m.member_id, (mealsByMember.get(m.member_id) ?? 0) + 1);
  }

  const depositsByMember = new Map<string, number>();
  for (const d of monthDeposits) {
    depositsByMember.set(
      d.member_id,
      roundCurrency((depositsByMember.get(d.member_id) ?? 0) + Number(d.amount))
    );
  }

  let totalDueFromMembers = 0;
  let totalPayableByManager = 0;

  const rows: MonthlySettlementRow[] = activeMembers.map((member) => {
    const mealsCount = mealsByMember.get(member.id) ?? 0;
    const mealCost = roundCurrency(mealsCount * mealRate);
    const sharedCost = sharedPerMember;
    const totalExpense = roundCurrency(mealCost + sharedCost);
    const totalDeposit = depositsByMember.get(member.id) ?? 0;
    const dueAmount = Math.max(0, roundCurrency(totalExpense - totalDeposit));
    const receivableAmount = Math.max(0, roundCurrency(totalDeposit - totalExpense));

    totalDueFromMembers = roundCurrency(totalDueFromMembers + dueAmount);
    totalPayableByManager = roundCurrency(totalPayableByManager + receivableAmount);

    return {
      member_id: member.id,
      full_name: member.full_name,
      room_number: member.room_number,
      meals_count: mealsCount,
      meal_rate: mealRate,
      meal_cost: mealCost,
      shared_cost: sharedCost,
      total_expense: totalExpense,
      total_deposit: totalDeposit,
      due_amount: dueAmount,
      receivable_amount: receivableAmount,
    };
  });

  return {
    monthKey,
    totalMeals,
    totalBazar,
    totalUtility,
    totalExpenses,
    totalDeposits,
    mealRate,
    sharedPerMember,
    messCashBalance: roundCurrency(totalDeposits - totalExpenses),
    totalDueFromMembers,
    totalPayableByManager,
    rows,
  };
}
