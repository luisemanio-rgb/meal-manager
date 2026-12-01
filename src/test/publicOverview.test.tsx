import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { PublicMealOverviewPage } from '@/pages/PublicMealOverviewPage';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: null,
    profile: null,
    loading: false,
  }),
  getDefaultRouteForRole: () => '/member',
}));

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  getSupabaseClient: vi.fn(),
}));

const mockFetchFloorRunningMembers = vi.fn().mockResolvedValue([
  { full_name: 'Abdullah Al Mamun', lunch_status: 'ON', dinner_status: 'ON' },
  { full_name: 'Tariqul Islam', lunch_status: 'OFF', dinner_status: 'ON' },
]);

vi.mock('@/services/mealApi', () => ({
  fetchTodayRunningSummary: vi
    .fn()
    .mockResolvedValue([
      {
        meal_date: '2026-12-01',
        room_number: '3rd Floor',
        active_members: 4,
        lunch_on_count: 3,
        dinner_on_count: 4,
        total_running_meals: 7,
      },
    ]),
  fetchFloorRunningMembers: (...args: unknown[]) => mockFetchFloorRunningMembers(...args),
  fetchMessManagerContact: vi.fn().mockResolvedValue({
    full_name: 'Abdullah Manager',
    phone: '01712345678',
    room_number: '4th Floor, Room 402',
    avatar_url: null,
  }),
}));

describe('Public Meal Overview Page (No Login Required)', () => {
  it('displays floor-wise today running meals, tomorrow forecast, and Mess Manager contact card', async () => {
    render(
      <MemoryRouter>
        <PublicMealOverviewPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText('3rd Floor').length).toBe(2);
    });

    expect(screen.getByText("Today's Running Meals")).toBeInTheDocument();
    expect(screen.getAllByText('7').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('link', { name: 'Sign In' })).toBeInTheDocument();
    expect(screen.getByText('Abdullah Manager')).toBeInTheDocument();
    expect(screen.getByText('01712345678')).toBeInTheDocument();
    expect(screen.getByText('4th Floor, Room 402')).toBeInTheDocument();
  });

  it('opens floor member names popup when clicking Lunch count on a floor row', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <PublicMealOverviewPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '3rd Floor Lunch count 3' })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: '3rd Floor Lunch count 3' }));

    await waitFor(() => {
      expect(screen.getByText('3rd Floor — Running Members')).toBeInTheDocument();
      expect(screen.getByText('Abdullah Al Mamun')).toBeInTheDocument();
    });

    // Filtered to Lunch ON initially, so Tariqul Islam (OFF lunch) is hidden until switching to All or Dinner ON
    expect(screen.queryByText('Tariqul Islam')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /All \(2\)/i }));
    expect(screen.getByText('Tariqul Islam')).toBeInTheDocument();
  });
});
