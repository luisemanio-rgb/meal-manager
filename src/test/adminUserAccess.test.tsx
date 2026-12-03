import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AdminMembersPage } from '@/pages/AdminMembersPage';
import { AdminMemberInspectorPage } from '@/pages/AdminMemberInspectorPage';
import type { Profile } from '@/types/database';

const adminProfile: Profile = {
  id: 'admin-1',
  full_name: 'Mess Admin',
  email: 'admin@mess.local',
  phone: null,
  room_number: '101',
  role: 'admin',
  is_active: true,
  meal_mode: 'daily',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const existingMember: Profile = {
  id: 'member-2',
  full_name: 'Tariqul Islam',
  email: 'tariqul@mess.local',
  phone: '01711111111',
  room_number: '2nd Floor',
  role: 'member',
  is_active: true,
  meal_mode: 'daily',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const newMember: Profile = {
  id: 'member-3',
  full_name: 'Rakib Hasan',
  email: 'rakib@mess.local',
  phone: '01822222222',
  room_number: '4th Floor',
  role: 'accountant',
  is_active: true,
  meal_mode: 'daily',
  created_at: '2026-12-03T00:00:00Z',
  updated_at: '2026-12-03T00:00:00Z',
};

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: adminProfile.id, email: adminProfile.email },
    profile: adminProfile,
    loading: false,
    signOut: vi.fn(),
    refreshProfile: vi.fn(),
  }),
}));

const mockFetchAllProfiles = vi.fn<() => Promise<Profile[]>>();
const mockAdminCreateUser = vi.fn();
const mockAdminUpdateMemberProfile = vi.fn();
const mockAdminSetMemberMeal = vi.fn();
const mockAdminSendPasswordReset = vi.fn();

vi.mock('@/services/mealApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/mealApi')>();
  return {
    ...actual,
    fetchAllProfiles: () => mockFetchAllProfiles(),
    adminCreateUser: (...args: unknown[]) => mockAdminCreateUser(...args),
    adminUpdateMemberProfile: (...args: unknown[]) => mockAdminUpdateMemberProfile(...args),
    adminSetMemberMeal: (...args: unknown[]) => mockAdminSetMemberMeal(...args),
    adminSendPasswordReset: (...args: unknown[]) => mockAdminSendPasswordReset(...args),
    fetchMonthlyFinancialSheet: vi.fn().mockResolvedValue([]),
    fetchMyMealsForMonth: vi.fn().mockResolvedValue([]),
    fetchDepositsForMonth: vi.fn().mockResolvedValue([]),
    fetchDepositRequests: vi.fn().mockResolvedValue([]),
    fetchMyMealSchedules: vi.fn().mockResolvedValue([]),
    fetchMyMealLogs: vi.fn().mockResolvedValue([]),
  };
});

describe('Admin User Creation & User Account Access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows Admin to add a new user and displays Access Account action per member', async () => {
    const user = userEvent.setup();
    mockFetchAllProfiles
      .mockResolvedValueOnce([adminProfile, existingMember])
      .mockResolvedValueOnce([adminProfile, existingMember, newMember]);
    mockAdminCreateUser.mockResolvedValue({ profile: newMember, autoConfirmed: true });

    render(
      <MemoryRouter>
        <AdminMembersPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Tariqul Islam')).toBeInTheDocument();
    });

    const accessLinks = screen.getAllByRole('link', { name: /Access Account/i });
    expect(accessLinks.length).toBeGreaterThanOrEqual(2);

    await user.click(screen.getByRole('button', { name: /Add User/i }));
    await user.type(screen.getByLabelText('Full Name'), 'Rakib Hasan');
    await user.type(screen.getByLabelText('Email'), 'rakib@mess.local');
    await user.type(screen.getByLabelText('Password (min 8 chars)'), 'Secret1234');
    await user.type(screen.getByLabelText('Floor / Room Number'), '4th Floor');
    await user.type(screen.getByLabelText(/Phone Number/i), '01822222222');
    await user.selectOptions(screen.getByLabelText('Account Role'), 'accountant');

    await user.click(screen.getByRole('button', { name: /Create User/i }));

    await waitFor(() => {
      expect(mockAdminCreateUser).toHaveBeenCalledWith({
        fullName: 'Rakib Hasan',
        email: 'rakib@mess.local',
        password: 'Secret1234',
        phone: '01822222222',
        roomNumber: '4th Floor',
        role: 'accountant',
        isActive: true,
      });
      expect(screen.getByText('Rakib Hasan')).toBeInTheDocument();
    });
  });

  it('allows Admin to access a user account to edit profile/meal mode, toggle meals, and send password reset', async () => {
    const user = userEvent.setup();
    mockFetchAllProfiles.mockResolvedValue([adminProfile, existingMember]);
    mockAdminUpdateMemberProfile.mockResolvedValue({
      ...existingMember,
      meal_mode: 'continuous',
    });
    mockAdminSetMemberMeal.mockResolvedValue(undefined);
    mockAdminSendPasswordReset.mockResolvedValue(undefined);

    render(
      <MemoryRouter initialEntries={['/admin/members/member-2']}>
        <Routes>
          <Route path="/admin/members/:memberId" element={<AdminMemberInspectorPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Tariqul Islam — Account & Statement/i)).toBeInTheDocument();
    });

    await user.selectOptions(screen.getByLabelText('Meal Mode'), 'continuous');
    await user.click(screen.getByRole('button', { name: /Save Account Changes/i }));

    await waitFor(() => {
      expect(mockAdminUpdateMemberProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          memberId: 'member-2',
          fullName: 'Tariqul Islam',
          mealMode: 'continuous',
        })
      );
    });

    const lunchOnButtons = screen.getAllByRole('button', { name: /Lunch ON/i });
    await user.click(lunchOnButtons[0]);

    await waitFor(() => {
      expect(mockAdminSetMemberMeal).toHaveBeenCalledWith(
        expect.objectContaining({
          memberId: 'member-2',
          session: 'lunch',
          status: 'ON',
        })
      );
    });

    await user.click(screen.getByRole('button', { name: /Send Password Reset/i }));
    await waitFor(() => {
      expect(mockAdminSendPasswordReset).toHaveBeenCalledWith('tariqul@mess.local');
    });
  });
});
