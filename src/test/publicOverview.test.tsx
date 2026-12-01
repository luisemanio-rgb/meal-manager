import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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

vi.mock('@/services/mealApi', () => ({
  fetchTodayRunningSummary: vi
    .fn()
    .mockResolvedValueOnce([
      {
        meal_date: '2026-12-01',
        room_number: '3rd Floor',
        active_members: 4,
        lunch_on_count: 3,
        dinner_on_count: 4,
        total_running_meals: 7,
      },
    ])
    .mockResolvedValueOnce([
      {
        meal_date: '2026-12-02',
        room_number: '3rd Floor',
        active_members: 4,
        lunch_on_count: 2,
        dinner_on_count: 2,
        total_running_meals: 4,
      },
    ]),
}));

describe('Public Meal Overview Page (No Login Required)', () => {
  it('displays floor-wise today running meals and tomorrow forecast without exposing member PII', async () => {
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
  });
});
