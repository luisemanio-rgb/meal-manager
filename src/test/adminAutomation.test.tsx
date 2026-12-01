import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AdminAutomationSettingsPage } from '@/pages/AdminAutomationSettingsPage';
import { DEFAULT_AUTOMATION_SETTINGS } from '@/lib/mealSchedule';
import type { Profile } from '@/types/database';

const { adminProfile, mockUpdateAutomationSettings } = vi.hoisted(() => ({
  adminProfile: {
    id: 'admin-1',
    full_name: 'Mess Admin',
    email: 'admin@mess.local',
    phone: null,
    room_number: '101',
    role: 'admin',
    is_active: true,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  } as Profile,
  mockUpdateAutomationSettings: vi.fn(),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: adminProfile.id, email: adminProfile.email },
    profile: adminProfile,
    loading: false,
    signOut: vi.fn(),
  }),
}));

vi.mock('@/services/mealApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/mealApi')>();
  const { DEFAULT_AUTOMATION_SETTINGS: defaults } = await import('@/lib/mealSchedule');
  return {
    ...actual,
    fetchAutomationSettings: vi.fn().mockResolvedValue(defaults),
    fetchAllProfiles: vi.fn().mockResolvedValue([adminProfile]),
    updateAutomationSettings: (...args: unknown[]) => mockUpdateAutomationSettings(...args),
  };
});

describe('Admin Panel -> Settings -> Meal Automation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('displays automation status and allows Admin to disable and save automation settings', async () => {
    const user = userEvent.setup();
    mockUpdateAutomationSettings.mockResolvedValueOnce({
      ...DEFAULT_AUTOMATION_SETTINGS,
      automation_enabled: false,
    });

    render(
      <MemoryRouter>
        <AdminAutomationSettingsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Current Automation Status')).toBeInTheDocument();
    });

    expect(screen.getByText('12:00 AM')).toBeInTheDocument();
    expect(screen.getByText('10:00 AM')).toBeInTheDocument();
    expect(screen.getByText('Bangladesh (UTC+06:00)')).toBeInTheDocument();

    const toggle = screen.getByRole('switch');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    await user.click(screen.getByRole('button', { name: /save automation schedule/i }));

    await waitFor(() => {
      expect(mockUpdateAutomationSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          automation_enabled: false,
          timezone: 'Asia/Dhaka',
        }),
        'admin-1'
      );
      expect(
        screen.getByText('Meal automation settings saved and applied to all users.')
      ).toBeInTheDocument();
    });
  });
});
