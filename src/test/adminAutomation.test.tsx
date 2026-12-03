import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AdminAutomationSettingsPage } from '@/pages/AdminAutomationSettingsPage';
import { DEFAULT_AUTOMATION_SETTINGS } from '@/lib/mealSchedule';
import type { Profile } from '@/types/database';

const {
  adminProfile,
  mockUpdateAutomationSettings,
  mockFetchDailyMealSheet,
  mockAdminBulkSetTodayMeals,
  mockAdminSetMemberMeal,
} = vi.hoisted(() => ({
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
  mockFetchDailyMealSheet: vi.fn(),
  mockAdminBulkSetTodayMeals: vi.fn(),
  mockAdminSetMemberMeal: vi.fn(),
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
    fetchDailyMealSheet: (...args: unknown[]) => mockFetchDailyMealSheet(...args),
    adminBulkSetTodayMeals: (...args: unknown[]) => mockAdminBulkSetTodayMeals(...args),
    adminSetMemberMeal: (...args: unknown[]) => mockAdminSetMemberMeal(...args),
  };
});

describe('Admin Panel -> Settings -> Meal Automation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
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

  it('snapshots individual meal statuses before bulk change and restores them when Reset Last Bulk Change is clicked', async () => {
    const user = userEvent.setup();
    mockFetchDailyMealSheet.mockResolvedValueOnce([
      {
        member_id: 'm-1',
        full_name: 'Abdullah',
        room_number: '4',
        role: 'member',
        lunch_status: 'ON',
        dinner_status: 'OFF',
        lunch_updated_at: null,
        dinner_updated_at: null,
      },
      {
        member_id: 'm-2',
        full_name: 'Alamin',
        room_number: '4',
        role: 'member',
        lunch_status: 'OFF',
        dinner_status: 'OFF',
        lunch_updated_at: null,
        dinner_updated_at: null,
      },
    ]);
    mockAdminBulkSetTodayMeals.mockResolvedValueOnce(2);
    mockAdminSetMemberMeal.mockResolvedValue({});

    render(
      <MemoryRouter>
        <AdminAutomationSettingsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: "Set Today's Lunch OFF" })).toBeInTheDocument();
    });

    const resetBtn = screen.getByRole('button', { name: /Reset Last Bulk Change/i });
    expect(resetBtn).toBeDisabled();

    await user.click(screen.getByRole('button', { name: "Set Today's Lunch OFF" }));

    await waitFor(() => {
      expect(mockAdminBulkSetTodayMeals).toHaveBeenCalledWith(
        expect.objectContaining({ session: 'lunch', status: 'OFF' })
      );
      expect(resetBtn).toBeEnabled();
    });

    await user.click(resetBtn);

    await waitFor(() => {
      expect(mockAdminSetMemberMeal).toHaveBeenCalledWith(
        expect.objectContaining({ memberId: 'm-1', session: 'lunch', status: 'ON' })
      );
      expect(mockAdminSetMemberMeal).toHaveBeenCalledWith(
        expect.objectContaining({ memberId: 'm-2', session: 'lunch', status: 'OFF' })
      );
      expect(screen.getByText(/Reset complete: restored today's lunch/i)).toBeInTheDocument();
    });
  });

  it('builds floor-wise WhatsApp and SMS links in Section E for cook/manager dispatch', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AdminAutomationSettingsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Floor-Wise Meal Report (WhatsApp / SMS)')).toBeInTheDocument();
    });

    const phoneInput = screen.getByLabelText(/Cook \/ Recipient Phone/i);
    await user.type(phoneInput, '01712345678');

    const waLink = screen.getByRole('link', { name: /Send WhatsApp/i });
    const smsLink = screen.getByRole('link', { name: /Send SMS/i });
    expect(waLink.getAttribute('href')).toContain('https://wa.me/8801712345678?text=');
    expect(smsLink.getAttribute('href')).toContain('sms:01712345678?body=');
  });

  it('configures Auto-Send channels and dispatches report on demand', async () => {
    localStorage.clear();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '{"ok":true}',
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const user = userEvent.setup();
      render(
        <MemoryRouter>
          <AdminAutomationSettingsPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Floor-Wise Meal Report (WhatsApp / SMS)')).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /Auto-Send Settings/i }));
      await user.type(screen.getByLabelText(/Telegram Bot Token/i), 'bot-token-123');
      await user.type(screen.getByLabelText(/Telegram Chat \/ Group ID/i), '-100999');
      await user.type(
        screen.getByLabelText(/Custom Webhook URL/i),
        'https://example.com/webhook'
      );

      await user.click(screen.getByRole('button', { name: /Send Auto Report Now/i }));

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          'https://api.telegram.org/botbot-token-123/sendMessage',
          expect.objectContaining({ method: 'POST' })
        );
        expect(fetchMock).toHaveBeenCalledWith(
          'https://example.com/webhook',
          expect.objectContaining({ method: 'POST' })
        );
        expect(
          screen.getByText(/Auto-sent \(manual test\).*Telegram \+ Webhook/i)
        ).toBeInTheDocument();
      });
    } finally {
      vi.unstubAllGlobals();
      localStorage.clear();
    }
  });
});
