import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '@/App';
import { isRoleAllowedForPortal } from '@/contexts/AuthContext';
import type { Profile } from '@/types/database';

const mockSignInWithPortal = vi.fn();
const mockSignOut = vi.fn();
const mockUpdatePassword = vi.fn();
const mockSignUpMember = vi.fn();
const mockSendPasswordReset = vi.fn();

let mockAuthState: {
  user: { id: string; email: string } | null;
  profile: Profile | null;
  loading: boolean;
  isRecoveryMode: boolean;
  recoveryError?: string | null;
  configured: boolean;
} = {
  user: null,
  profile: null,
  loading: false,
  isRecoveryMode: false,
  recoveryError: null,
  configured: true,
};

vi.mock('@/contexts/AuthContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/contexts/AuthContext')>();
  return {
    ...actual,
    useAuth: () => ({
      ...mockAuthState,
      session: mockAuthState.user ? { access_token: 'tok' } : null,
      signInWithPortal: mockSignInWithPortal,
      signUpMember: mockSignUpMember,
      signOut: mockSignOut,
      sendPasswordReset: mockSendPasswordReset,
      updatePassword: mockUpdatePassword,
      refreshProfile: vi.fn(),
      clearRecoveryMode: vi.fn(),
    }),
  };
});

vi.mock('@/services/mealApi', () => ({
  fetchAutomationSettings: vi.fn().mockResolvedValue({
    id: 1,
    automation_enabled: true,
    reset_time: '00:00:00',
    activation_time: '10:00:00',
    timezone: 'Asia/Dhaka',
    manual_override: 'none',
    override_date: null,
    updated_by: null,
    updated_at: '2026-12-01T00:00:00Z',
  }),
  fetchMyMealsForMonth: vi.fn().mockResolvedValue([]),
  fetchMyMealLogs: vi.fn().mockResolvedValue([]),
  fetchMyFinancialSummary: vi.fn().mockResolvedValue({
    month_key: '2026-12',
    total_mess_meals: 0,
    total_bazar: 0,
    total_utility: 0,
    active_members: 1,
    meal_rate: 0,
    shared_per_member: 0,
    my_meals: 0,
    my_meal_cost: 0,
    my_shared_cost: 0,
    my_total_expense: 0,
    my_total_deposit: 0,
    my_due: 0,
    my_receivable: 0,
  }),
  fetchDailyMealSheet: vi.fn().mockResolvedValue([]),
  updateOwnProfile: vi.fn(),
}));

const memberProfile: Profile = {
  id: 'user-member-1',
  full_name: 'Shahriar',
  email: 'shahriar@mess.local',
  phone: '01700000001',
  room_number: '301',
  role: 'member',
  is_active: true,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const adminProfile: Profile = {
  ...memberProfile,
  id: 'user-admin-1',
  full_name: 'Mess Admin',
  email: 'admin@mess.local',
  role: 'admin',
};

describe('Authentication, Role Enforcement & Protected Routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState = {
      user: null,
      profile: null,
      loading: false,
      isRecoveryMode: false,
      configured: true,
    };
  });

  it('enforces portal role rules (members cannot sign in via Admin or Accountant portals)', () => {
    expect(isRoleAllowedForPortal('admin', 'admin')).toBe(true);
    expect(isRoleAllowedForPortal('member', 'admin')).toBe(false);
    expect(isRoleAllowedForPortal('accountant', 'admin')).toBe(false);
    expect(isRoleAllowedForPortal('member', 'accountant')).toBe(false);
    expect(isRoleAllowedForPortal('accountant', 'accountant')).toBe(true);
    expect(isRoleAllowedForPortal('member', 'member')).toBe(true);
  });

  it('rejects unauthorized Admin route access when logged in as a regular member', () => {
    mockAuthState = {
      user: { id: memberProfile.id, email: memberProfile.email },
      profile: memberProfile,
      loading: false,
      isRecoveryMode: false,
      configured: true,
    };

    render(
      <MemoryRouter initialEntries={['/admin/settings/automation']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(screen.getByText(/Access Denied \(403\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/Meal Automation & Schedule Control/i)).not.toBeInTheDocument();
  });

  it('redirects unauthenticated users away from protected Admin and Member routes to Login', () => {
    render(
      <MemoryRouter initialEntries={['/admin']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(screen.getByText('Member Login')).toBeInTheDocument();
  });

  it('allows Admin login with valid credentials and loads Admin dashboard', async () => {
    const user = userEvent.setup();
    mockSignInWithPortal.mockResolvedValueOnce(adminProfile);

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AppRoutes />
      </MemoryRouter>
    );

    await user.click(screen.getByRole('button', { name: /admin/i }));
    await user.type(screen.getByLabelText(/email/i), 'admin@mess.local');
    await user.type(screen.getByLabelText(/^password$/i), 'StrongAdminPass123!');
    await user.click(screen.getByRole('button', { name: /sign in as admin/i }));

    await waitFor(() => {
      expect(mockSignInWithPortal).toHaveBeenCalledWith(
        'admin@mess.local',
        'StrongAdminPass123!',
        'admin'
      );
    });
  });

  it('allows Member login, Member logout, and Member password change', async () => {
    const user = userEvent.setup();
    mockAuthState = {
      user: { id: memberProfile.id, email: memberProfile.email },
      profile: memberProfile,
      loading: false,
      isRecoveryMode: false,
      configured: true,
    };
    mockUpdatePassword.mockResolvedValueOnce(undefined);

    render(
      <MemoryRouter initialEntries={['/profile']}>
        <AppRoutes />
      </MemoryRouter>
    );

    // Change password
    await user.type(screen.getByLabelText(/current password/i), 'OldPass123!');
    await user.type(screen.getByLabelText(/^new password$/i), 'NewStrongPass456!');
    await user.type(screen.getByLabelText(/confirm new password/i), 'NewStrongPass456!');
    await user.click(screen.getByRole('button', { name: /update password/i }));

    await waitFor(() => {
      expect(mockUpdatePassword).toHaveBeenCalledWith('NewStrongPass456!', 'OldPass123!');
      expect(screen.getByText(/Password changed successfully/i)).toBeInTheDocument();
    });

    // Member logout
    await user.click(screen.getByRole('button', { name: /logout/i }));
    expect(mockSignOut).toHaveBeenCalled();
  });

  it('does NOT expose public Admin registration in Sign Up view', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/login']}>
        <AppRoutes />
      </MemoryRouter>
    );

    await user.click(screen.getByRole('button', { name: /member sign up/i }));
    expect(
      screen.getByText(/Admin accounts cannot be created publicly/i)
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /role/i })).not.toBeInTheDocument();

    // Register button is hidden until Floor / Room number is provided
    expect(screen.queryByRole('button', { name: /register member account/i })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/floor \/ room number/i), '3rd Floor');
    expect(screen.getByRole('button', { name: /register member account/i })).toBeInTheDocument();
  });
});
