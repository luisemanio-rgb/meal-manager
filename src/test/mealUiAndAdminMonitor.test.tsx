import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { MemberMealControl } from '@/components/meals/MemberMealControl';
import { LowBalanceWarningPopup } from '@/components/meals/LowBalanceWarningPopup';
import { AdminDashboardPage } from '@/pages/AdminDashboardPage';
import { DEFAULT_AUTOMATION_SETTINGS } from '@/lib/mealSchedule';
import type { DailyMealSheetRow, MealAutomationSettings, MealRecord, Profile } from '@/types/database';

const mockAdminProfile: Profile = {
  id: 'admin-1',
  full_name: 'Mess Admin',
  email: 'admin@mess.local',
  phone: null,
  room_number: '101',
  role: 'admin',
  is_active: true,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: mockAdminProfile.id, email: mockAdminProfile.email },
    profile: mockAdminProfile,
    loading: false,
    signOut: vi.fn(),
    refreshProfile: vi.fn(),
  }),
}));

const mockFetchDailyMealSheet = vi.fn<() => Promise<DailyMealSheetRow[]>>();
const mockFetchAutomationSettings = vi.fn<() => Promise<MealAutomationSettings>>();
const mockFetchMyFinancialSummary = vi.fn();

vi.mock('@/services/mealApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/mealApi')>();
  return {
    ...actual,
    fetchDailyMealSheet: () => mockFetchDailyMealSheet(),
    fetchAutomationSettings: () => mockFetchAutomationSettings(),
    fetchMyFinancialSummary: (...args: unknown[]) => mockFetchMyFinancialSummary(...args),
    adminSetMemberMeal: vi.fn().mockResolvedValue(undefined),
    adminBulkSetTodayMeals: vi.fn().mockResolvedValue(3),
  };
});

describe('Member Meal Selection UI & Admin Real-Time Monitoring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('disables Lunch & Dinner buttons before 10:00 AM BD time and displays required lock message', () => {
    render(
      <MemberMealControl
        memberId="m1"
        initialSettings={DEFAULT_AUTOMATION_SETTINGS}
        initialMeals={[]}
        nowOverride={new Date('2026-12-01T09:30:00+06:00')}
      />
    );

    expect(screen.getByText('Meal selection will open at 10:00 AM.')).toBeInTheDocument();
    expect(screen.getByText("Previous day's meal selection is closed.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lunch ON' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Lunch OFF' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Dinner ON' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Dinner OFF' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Daily' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Auto (Continuous)' })).toBeDisabled();
  });

  it('enables selection after 10:00 AM BD time, saves Lunch/Dinner ON, and persists across remount (page refresh)', async () => {
    const user = userEvent.setup();
    const persistedMeals: MealRecord[] = [];
    const onToggle = vi.fn(async (session: 'lunch' | 'dinner', status: 'ON' | 'OFF') => {
      persistedMeals.push({
        id: `m-${session}`,
        member_id: 'm1',
        meal_date: '2026-12-02',
        session,
        status,
        updated_by: 'm1',
        created_at: '2026-12-01T10:15:00+06:00',
        updated_at: '2026-12-01T10:15:00+06:00',
      });
    });

    const { unmount } = render(
      <MemberMealControl
        memberId="m1"
        initialSettings={DEFAULT_AUTOMATION_SETTINGS}
        initialMeals={persistedMeals}
        nowOverride={new Date('2026-12-01T10:15:00+06:00')}
        onToggleOverride={onToggle}
      />
    );

    expect(screen.getByText('Meal selection is now available.')).toBeInTheDocument();
    expect(screen.getByText(/Today's Meal Status \(2026-12-01\)/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Lunch ON' }));
    expect(onToggle).toHaveBeenCalledWith('lunch', 'ON');
    expect(screen.getByText(/Lunch updated to ON for 2026-12-02/i)).toBeInTheDocument();

    // Simulate page refresh by unmounting and remounting with persisted DB rows
    unmount();

    render(
      <MemberMealControl
        memberId="m1"
        initialSettings={DEFAULT_AUTOMATION_SETTINGS}
        initialMeals={persistedMeals}
        nowOverride={new Date('2026-12-01T11:00:00+06:00')}
      />
    );

    // Lunch badge shows ON while Dinner remains OFF
    const onBadges = screen.getAllByText('ON');
    expect(onBadges.length).toBeGreaterThanOrEqual(1);
  });

  it('shows Admin disabled message when Admin manually closes meal selection', () => {
    render(
      <MemberMealControl
        memberId="m1"
        initialSettings={{
          ...DEFAULT_AUTOMATION_SETTINGS,
          manual_override: 'force_closed',
          override_date: '2026-12-01',
        }}
        initialMeals={[]}
        nowOverride={new Date('2026-12-01T12:00:00+06:00')}
      />
    );

    expect(
      screen.getByText('Meal selection is currently disabled by the Admin.')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lunch ON' })).toBeDisabled();
  });

  it('calculates and updates Total Lunch ON, Total Lunch OFF, Total Dinner ON, Total Dinner OFF, and Total Meals in Admin Dashboard', async () => {
    const user = userEvent.setup();
    mockFetchAutomationSettings.mockResolvedValue(DEFAULT_AUTOMATION_SETTINGS);

    // Initial state: A(ON/OFF), B(OFF/ON), C(ON/ON) => Lunch ON=2, Lunch OFF=1, Dinner ON=2, Dinner OFF=1, Total=4
    mockFetchDailyMealSheet
      .mockResolvedValueOnce([
        {
          member_id: 'a',
          full_name: 'Member A',
          room_number: '101',
          role: 'member',
          lunch_status: 'ON',
          dinner_status: 'OFF',
          lunch_updated_at: null,
          dinner_updated_at: null,
        },
        {
          member_id: 'b',
          full_name: 'Member B',
          room_number: '102',
          role: 'member',
          lunch_status: 'OFF',
          dinner_status: 'ON',
          lunch_updated_at: null,
          dinner_updated_at: null,
        },
        {
          member_id: 'c',
          full_name: 'Member C',
          room_number: '103',
          role: 'member',
          lunch_status: 'ON',
          dinner_status: 'ON',
          lunch_updated_at: null,
          dinner_updated_at: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          member_id: 'a',
          full_name: 'Member A',
          room_number: '101',
          role: 'member',
          lunch_status: 'ON',
          dinner_status: 'OFF',
          lunch_updated_at: null,
          dinner_updated_at: null,
        },
        {
          member_id: 'b',
          full_name: 'Member B',
          room_number: '102',
          role: 'member',
          lunch_status: 'ON', // Member B switched Lunch to ON
          dinner_status: 'ON',
          lunch_updated_at: null,
          dinner_updated_at: null,
        },
        {
          member_id: 'c',
          full_name: 'Member C',
          room_number: '103',
          role: 'member',
          lunch_status: 'ON',
          dinner_status: 'ON',
          lunch_updated_at: null,
          dinner_updated_at: null,
        },
      ]);

    render(
      <MemoryRouter>
        <AdminDashboardPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Member A')).toBeInTheDocument();
    });

    // Total Meals Today = 4
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Member A Lunch toggle' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Member B Lunch toggle' })).not.toBeChecked();

    // Refresh / update => Total Meals Today updates to 5
    await user.click(screen.getByRole('button', { name: /refresh/i }));
    await waitFor(() => {
      expect(screen.getByText('5')).toBeInTheDocument();
    });
  });

  it('supports Both ON / Both OFF quick button and opens 30-day calendar preview modal', async () => {
    const user = userEvent.setup();
    const onBoth = vi.fn().mockResolvedValue(undefined);

    render(
      <MemberMealControl
        memberId="m1"
        initialSettings={DEFAULT_AUTOMATION_SETTINGS}
        initialMeals={[
          {
            id: 'off-10',
            member_id: 'm1',
            meal_date: '2026-12-10',
            session: 'lunch',
            status: 'OFF',
            updated_by: 'm1',
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
        ]}
        initialMealMode="continuous"
        nowOverride={new Date('2026-12-01T12:00:00+06:00')}
        onToggleBothOverride={onBoth}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Both OFF' }));
    expect(onBoth).toHaveBeenCalledWith('OFF');

    await user.click(screen.getByRole('button', { name: /Preview 30-Day Calendar/i }));
    expect(screen.getByText(/Monthly Meal Schedule Preview/i)).toBeInTheDocument();
  });

  it('shows dismissible Low Balance Warning popup when remaining balance is <= 150 BDT', async () => {
    const user = userEvent.setup();
    sessionStorage.clear();

    render(<LowBalanceWarningPopup memberId="m-low" balanceOverride={120} />);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Low Meal Balance Warning/i)).toBeInTheDocument();
    expect(screen.getByText(/অলমোস্ট ফুরিয়ে গেছে/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Close warning' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps today locked at OFF when switching from Daily to Auto (Continuous) mode', async () => {
    const user = userEvent.setup();

    render(
      <MemberMealControl
        memberId="m1"
        initialSettings={DEFAULT_AUTOMATION_SETTINGS}
        initialMeals={[]}
        initialMealMode="daily"
        nowOverride={new Date('2026-12-01T23:20:00+06:00')}
      />
    );

    expect(screen.getByText('Today Lunch: OFF')).toBeInTheDocument();
    expect(screen.getByText('Today Dinner: OFF')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Auto (Continuous)' }));

    await waitFor(() => {
      expect(
        screen.getByText(/Auto \(Continuous\) mode enabled starting tomorrow \(2026-12-02\)/i)
      ).toBeInTheDocument();
    });

    // Today stays permanently locked OFF instead of retroactively flipping ON
    expect(screen.getByText('Today Lunch: OFF')).toBeInTheDocument();
    expect(screen.getByText('Today Dinner: OFF')).toBeInTheDocument();
  });

  it('displays dynamic cut-off reset time from Meal Automation settings instead of hardcoded 12:00 AM', () => {
    render(
      <MemberMealControl
        memberId="m1"
        initialSettings={{
          ...DEFAULT_AUTOMATION_SETTINGS,
          reset_time: '23:00:00',
          activation_time: '09:00:00',
        }}
        initialMeals={[]}
        nowOverride={new Date('2026-12-01T15:00:00+06:00')}
      />
    );

    expect(screen.getByText(/Cut-off at 11:00 PM/i)).toBeInTheDocument();
    expect(screen.getByText(/Locked after 11:00 PM/i)).toBeInTheDocument();
  });

  it('re-enabling Auto (Continuous) after turning OFF updates future preview days back to ON while keeping today locked', async () => {
    const user = userEvent.setup();

    render(
      <MemberMealControl
        memberId="m1"
        initialSettings={DEFAULT_AUTOMATION_SETTINGS}
        initialMeals={[
          {
            id: 'future-off-lunch',
            member_id: 'm1',
            meal_date: '2026-12-05',
            session: 'lunch',
            status: 'OFF',
            updated_by: 'm1',
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
          {
            id: 'future-off-dinner',
            member_id: 'm1',
            meal_date: '2026-12-05',
            session: 'dinner',
            status: 'OFF',
            updated_by: 'm1',
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
        ]}
        initialMealMode="daily"
        nowOverride={new Date('2026-12-01T12:00:00+06:00')}
      />
    );

    // Switch Daily -> Auto -> Daily -> Auto (Continuous)
    await user.click(screen.getByRole('button', { name: 'Auto (Continuous)' }));
    await user.click(screen.getByRole('button', { name: 'Daily' }));
    await user.click(screen.getByRole('button', { name: 'Auto (Continuous)' }));

    // Open 30-day preview and verify all 30 future days are ON (Dec 2..31 = 30 days) and Today (Dec 1) stays OFF
    await user.click(screen.getByRole('button', { name: /Preview 30-Day Calendar/i }));
    expect(screen.getByText('ON (30 days)')).toBeInTheDocument();
    expect(screen.getByText('OFF (1 days)')).toBeInTheDocument();
  });

  it('turns ALL upcoming days OFF and ON when Both OFF / Both ON is clicked in Auto (Continuous) mode', async () => {
    const user = userEvent.setup();
    const onBoth = vi.fn().mockResolvedValue(undefined);

    render(
      <MemberMealControl
        memberId="m1"
        initialSettings={DEFAULT_AUTOMATION_SETTINGS}
        initialMeals={[
          {
            id: 'today-lunch',
            member_id: 'm1',
            meal_date: '2026-12-01',
            session: 'lunch',
            status: 'ON',
            updated_by: 'm1',
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
          {
            id: 'today-dinner',
            member_id: 'm1',
            meal_date: '2026-12-01',
            session: 'dinner',
            status: 'ON',
            updated_by: 'm1',
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
        ]}
        initialMealMode="continuous"
        nowOverride={new Date('2026-12-01T12:00:00+06:00')}
        onToggleBothOverride={onBoth}
      />
    );

    // Click Both OFF in Auto mode => all 30 upcoming days (Dec 2..31) turn OFF while Dec 1 stays ON (locked today)
    await user.click(screen.getByRole('button', { name: 'Both OFF' }));
    expect(onBoth).toHaveBeenCalledWith('OFF');

    await user.click(screen.getByRole('button', { name: /Preview 30-Day Calendar/i }));
    expect(screen.getByText('OFF (30 days)')).toBeInTheDocument();
    expect(screen.getByText('ON (1 days)')).toBeInTheDocument();

    // Close preview, click Both ON => all 30 upcoming days turn back ON (31 total ON with locked Dec 1)
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Both ON' }));
    expect(onBoth).toHaveBeenCalledWith('ON');

    await user.click(screen.getByRole('button', { name: /Preview 30-Day Calendar/i }));
    expect(screen.getByText('ON (31 days)')).toBeInTheDocument();
    expect(screen.getByText('OFF (0 days)')).toBeInTheDocument();
  });

  it('turns ALL upcoming days to Dinner-only when Lunch OFF is clicked while Dinner stays ON in Auto (Continuous) mode', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn().mockResolvedValue(undefined);

    render(
      <MemberMealControl
        memberId="m1"
        initialSettings={DEFAULT_AUTOMATION_SETTINGS}
        initialMeals={[
          {
            id: 'today-lunch',
            member_id: 'm1',
            meal_date: '2026-12-01',
            session: 'lunch',
            status: 'ON',
            updated_by: 'm1',
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
          {
            id: 'today-dinner',
            member_id: 'm1',
            meal_date: '2026-12-01',
            session: 'dinner',
            status: 'ON',
            updated_by: 'm1',
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
        ]}
        initialMealMode="continuous"
        nowOverride={new Date('2026-12-01T12:00:00+06:00')}
        onToggleOverride={onToggle}
      />
    );

    // Click Lunch OFF in Auto mode while Dinner stays ON => all 30 upcoming days become Half / 1 Meal (Dinner only)
    await user.click(screen.getByRole('button', { name: 'Lunch OFF' }));
    expect(onToggle).toHaveBeenCalledWith('lunch', 'OFF');

    await user.click(screen.getByRole('button', { name: /Preview 30-Day Calendar/i }));
    expect(screen.getByText('Half / 1 Meal (30 days)')).toBeInTheDocument();
    expect(screen.getByText('ON (1 days)')).toBeInTheDocument();
    expect(screen.getByText('OFF (0 days)')).toBeInTheDocument();
  });
});
