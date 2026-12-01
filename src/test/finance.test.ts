import { describe, expect, it } from 'vitest';
import { calculateMonthlyFinancialReport } from '@/lib/finance';
import type { DepositRecord, ExpenseRecord, MealRecord, Profile } from '@/types/database';

const makeMember = (id: string, fullName: string, isActive = true): Profile => ({
  id,
  full_name: fullName,
  email: `${id}@mess.local`,
  phone: null,
  room_number: '3rd Floor',
  role: 'member',
  is_active: isActive,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
});

describe('Monthly Mess Financial Calculations', () => {
  it('calculates meal rate, shared utility, due (দিবে), and manager refund (পাবে) accurately', () => {
    const members: Profile[] = [
      makeMember('m1', 'Shahriar'),
      makeMember('m2', 'Abdullah'),
      makeMember('m3', 'Akil'),
    ];

    // Total 20 ON meals: Shahriar 8, Abdullah 7, Akil 5 (plus 1 OFF ignored)
    const meals: MealRecord[] = [
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `s-${i}`,
        member_id: 'm1',
        meal_date: `2026-12-0${(i % 9) + 1}`,
        session: (i % 2 === 0 ? 'lunch' : 'dinner') as 'lunch' | 'dinner',
        status: 'ON' as const,
        updated_by: 'm1',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      })),
      ...Array.from({ length: 7 }, (_, i) => ({
        id: `a-${i}`,
        member_id: 'm2',
        meal_date: `2026-12-0${(i % 9) + 1}`,
        session: (i % 2 === 0 ? 'lunch' : 'dinner') as 'lunch' | 'dinner',
        status: 'ON' as const,
        updated_by: 'm2',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `k-${i}`,
        member_id: 'm3',
        meal_date: `2026-12-0${(i % 9) + 1}`,
        session: (i % 2 === 0 ? 'lunch' : 'dinner') as 'lunch' | 'dinner',
        status: 'ON' as const,
        updated_by: 'm3',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      })),
      {
        id: 'off-1',
        member_id: 'm3',
        meal_date: '2026-12-08',
        session: 'dinner',
        status: 'OFF',
        updated_by: 'm3',
        created_at: '2026-12-08T00:00:00Z',
        updated_at: '2026-12-08T00:00:00Z',
      },
      // Previous month meal should NOT count in 2026-12
      {
        id: 'prev-1',
        member_id: 'm1',
        meal_date: '2026-11-30',
        session: 'lunch',
        status: 'ON',
        updated_by: 'm1',
        created_at: '2026-11-30T00:00:00Z',
        updated_at: '2026-11-30T00:00:00Z',
      },
    ];

    // Bazar = 1200 => Meal Rate = 1200 / 20 = 60 BDT
    // Utility = 300 => Shared per member = 300 / 3 = 100 BDT
    const expenses: ExpenseRecord[] = [
      {
        id: 'e1',
        expense_date: '2026-12-02',
        title: 'Fish & Rice',
        category: 'bazar',
        amount: 1200,
        shopper_name: 'Shahriar',
        note: null,
        recorded_by: 'admin',
        created_at: '2026-12-02T00:00:00Z',
        updated_at: '2026-12-02T00:00:00Z',
      },
      {
        id: 'e2',
        expense_date: '2026-12-03',
        title: 'Gas Bill',
        category: 'utility',
        amount: 300,
        shopper_name: null,
        note: null,
        recorded_by: 'admin',
        created_at: '2026-12-03T00:00:00Z',
        updated_at: '2026-12-03T00:00:00Z',
      },
    ];

    const deposits: DepositRecord[] = [
      {
        id: 'd1',
        member_id: 'm1',
        deposit_date: '2026-12-01',
        amount: 400,
        payment_method: 'cash',
        note: null,
        recorded_by: 'admin',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'd2',
        member_id: 'm2',
        deposit_date: '2026-12-01',
        amount: 600,
        payment_method: 'bkash',
        note: null,
        recorded_by: 'admin',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'd3',
        member_id: 'm3',
        deposit_date: '2026-12-02',
        amount: 400,
        payment_method: 'cash',
        note: null,
        recorded_by: 'admin',
        created_at: '2026-12-02T00:00:00Z',
        updated_at: '2026-12-02T00:00:00Z',
      },
    ];

    const report = calculateMonthlyFinancialReport({
      monthKey: '2026-12',
      members,
      meals,
      deposits,
      expenses,
    });

    expect(report.totalMeals).toBe(20);
    expect(report.mealRate).toBe(60);
    expect(report.sharedPerMember).toBe(100);
    expect(report.totalDeposits).toBe(1400);
    expect(report.totalExpenses).toBe(1500);
    expect(report.messCashBalance).toBe(-100);

    // Abdullah: 7*60 + 100 = 520 expense, deposit 600 => receivable 80
    const abdullah = report.rows.find((r) => r.member_id === 'm2')!;
    expect(abdullah.total_expense).toBe(520);
    expect(abdullah.due_amount).toBe(0);
    expect(abdullah.receivable_amount).toBe(80);

    // Shahriar: 8*60 + 100 = 580 expense, deposit 400 => due 180
    const shahriar = report.rows.find((r) => r.member_id === 'm1')!;
    expect(shahriar.total_expense).toBe(580);
    expect(shahriar.due_amount).toBe(180);
    expect(shahriar.receivable_amount).toBe(0);

    // Akil: 5*60 + 100 = 400 expense, deposit 400 => settled 0/0
    const akil = report.rows.find((r) => r.member_id === 'm3')!;
    expect(akil.total_expense).toBe(400);
    expect(akil.due_amount).toBe(0);
    expect(akil.receivable_amount).toBe(0);
  });

  it('handles zero meals safely without division by zero', () => {
    const report = calculateMonthlyFinancialReport({
      monthKey: '2026-12',
      members: [makeMember('m1', 'Shahriar')],
      meals: [],
      deposits: [],
      expenses: [],
    });
    expect(report.mealRate).toBe(0);
    expect(report.totalMeals).toBe(0);
  });

  it('excludes future scheduled meals after asOfDate from consumed billing calculations', () => {
    const members = [makeMember('m1', 'Abdullah')];
    const meals: MealRecord[] = [
      {
        id: 'today-1',
        member_id: 'm1',
        meal_date: '2026-12-01',
        session: 'lunch',
        status: 'ON',
        updated_by: 'm1',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
      // Future scheduled meals should NOT count in consumed meals as of 2026-12-01
      {
        id: 'future-1',
        member_id: 'm1',
        meal_date: '2026-12-10',
        session: 'lunch',
        status: 'ON',
        updated_by: 'm1',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'future-2',
        member_id: 'm1',
        meal_date: '2026-12-11',
        session: 'dinner',
        status: 'ON',
        updated_by: 'm1',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ];

    const report = calculateMonthlyFinancialReport({
      monthKey: '2026-12',
      members,
      meals,
      deposits: [],
      expenses: [],
      asOfDate: '2026-12-01',
    });

    expect(report.totalMeals).toBe(1);
    expect(report.rows[0].meals_count).toBe(1);
  });
});
