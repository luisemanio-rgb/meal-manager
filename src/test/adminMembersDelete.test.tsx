import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AdminMembersPage } from '@/pages/AdminMembersPage';
import type { Profile } from '@/types/database';

const adminProfile: Profile = {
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

const targetMember: Profile = {
  id: 'member-2',
  full_name: 'Tariqul Islam',
  email: 'tariqul@mess.local',
  phone: '01711111111',
  room_number: '2nd Floor',
  role: 'member',
  is_active: true,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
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
const mockAdminDeleteMember = vi.fn<(memberId: string) => Promise<void>>();
const mockAdminRecoverMember = vi.fn<(memberId: string) => Promise<Profile>>();

vi.mock('@/services/mealApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/mealApi')>();
  return {
    ...actual,
    fetchAllProfiles: () => mockFetchAllProfiles(),
    adminDeleteMember: (memberId: string) => mockAdminDeleteMember(memberId),
    adminRecoverMember: (memberId: string) => mockAdminRecoverMember(memberId),
    adminUpdateMemberAccess: vi.fn(),
  };
});

describe('AdminMembersPage — Soft Delete & Recover Member', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows Admin to move a member to Trash and recover them back while hiding delete on own row', async () => {
    const user = userEvent.setup();
    const softDeletedMember: Profile = {
      ...targetMember,
      is_active: false,
      deleted_at: '2026-12-03T18:00:00Z',
      deleted_by: adminProfile.id,
    };
    mockFetchAllProfiles
      .mockResolvedValueOnce([adminProfile, targetMember])
      .mockResolvedValueOnce([adminProfile, softDeletedMember])
      .mockResolvedValueOnce([adminProfile, targetMember]);
    mockAdminDeleteMember.mockResolvedValue(undefined);
    mockAdminRecoverMember.mockResolvedValue(targetMember);

    render(
      <MemoryRouter>
        <AdminMembersPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Tariqul Islam')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'Delete Mess Admin' })).not.toBeInTheDocument();
    const deleteBtn = screen.getByRole('button', { name: 'Delete Tariqul Islam' });
    await user.click(deleteBtn);

    expect(screen.getByText('Delete Member Account?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Move to Trash' }));

    await waitFor(() => {
      expect(mockAdminDeleteMember).toHaveBeenCalledWith('member-2');
      expect(screen.getByText(/Deleted Accounts — Recoverable/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Recover Tariqul Islam' }));

    await waitFor(() => {
      expect(mockAdminRecoverMember).toHaveBeenCalledWith('member-2');
      expect(screen.queryByText(/Deleted Accounts — Recoverable/i)).not.toBeInTheDocument();
      expect(screen.getByText('Tariqul Islam')).toBeInTheDocument();
    });
  });
});
