import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Search,
  Shield,
  Trash2,
  UserCog,
  UserPlus,
} from 'lucide-react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useAuth } from '@/contexts/AuthContext';
import {
  adminCreateUser,
  adminDeleteMember,
  adminPurgeDeletedMember,
  adminRecoverMember,
  adminUpdateMemberAccess,
  fetchAllProfiles,
} from '@/services/mealApi';
import type { Profile, UserRole } from '@/types/database';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const AdminMembersPage: React.FC = () => {
  const { profile: currentAdmin } = useAuth();
  const [members, setMembers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Profile | null>(null);
  const [purgeTarget, setPurgeTarget] = useState<Profile | null>(null);
  const [lastDeletedMember, setLastDeletedMember] = useState<Profile | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [recoveringId, setRecoveringId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Add New User Dialog state
  const [addOpen, setAddOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [newRoom, setNewRoom] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('member');
  const [newActive, setNewActive] = useState(true);

  const loadMembers = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAllProfiles();
      setMembers(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load members.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const handleUpdateAccess = async (member: Profile, role: UserRole, isActive: boolean) => {
    setBusyId(member.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await adminUpdateMemberAccess({
        memberId: member.id,
        role,
        isActive,
      });
      setSuccessMsg(`Updated access for ${member.full_name}.`);
      await loadMembers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update member access.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await adminDeleteMember(deleteTarget.id);
      setLastDeletedMember(deleteTarget);
      setSuccessMsg(
        `Moved "${deleteTarget.full_name}" to Deleted Accounts (Trash). You can recover this account anytime.`
      );
      setDeleteTarget(null);
      await loadMembers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete member.');
    } finally {
      setDeleting(false);
    }
  };

  const handleRecoverMember = async (member: Profile) => {
    setRecoveringId(member.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await adminRecoverMember(member.id);
      if (lastDeletedMember?.id === member.id) {
        setLastDeletedMember(null);
      }
      setSuccessMsg(`Recovered "${member.full_name}" — account, meals, and deposits restored.`);
      await loadMembers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to recover member.');
    } finally {
      setRecoveringId(null);
    }
  };

  const handleConfirmPurge = async () => {
    if (!purgeTarget) return;
    setDeleting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await adminPurgeDeletedMember(purgeTarget.id);
      if (lastDeletedMember?.id === purgeTarget.id) {
        setLastDeletedMember(null);
      }
      setSuccessMsg(`Permanently deleted "${purgeTarget.full_name}" forever.`);
      setPurgeTarget(null);
      await loadMembers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to permanently delete member.');
    } finally {
      setDeleting(false);
    }
  };

  const resetAddForm = () => {
    setNewName('');
    setNewEmail('');
    setNewPassword('');
    setShowNewPassword(false);
    setNewPhone('');
    setNewRoom('');
    setNewRole('member');
    setNewActive(true);
    setCreateError(null);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setErrorMsg(null);
    setSuccessMsg(null);
    setCreating(true);
    try {
      const result = await adminCreateUser({
        fullName: newName,
        email: newEmail,
        password: newPassword,
        phone: newPhone,
        roomNumber: newRoom,
        role: newRole,
        isActive: newActive,
      });
      setAddOpen(false);
      resetAddForm();
      setSuccessMsg(
        result.autoConfirmed
          ? `User "${result.profile.full_name}" (${result.profile.email}) created with role ${result.profile.role.toUpperCase()} and ready to sign in.`
          : `User "${result.profile.full_name}" (${result.profile.email}) created with role ${result.profile.role.toUpperCase()}. Run migration 019 SQL if email confirmation is enabled.`
      );
      await loadMembers();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create user.');
    } finally {
      setCreating(false);
    }
  };

  const activeMembers = useMemo(() => members.filter((m) => !m.deleted_at), [members]);
  const deletedMembers = useMemo(() => members.filter((m) => Boolean(m.deleted_at)), [members]);

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeMembers;
    return activeMembers.filter(
      (m) =>
        m.full_name.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        (m.room_number ?? '').toLowerCase().includes(q) ||
        (m.phone ?? '').toLowerCase().includes(q)
    );
  }, [activeMembers, searchQuery]);

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Members &amp; Role Management</h1>
            <p className="text-sm text-muted-foreground">
              Add new users, access member accounts, assign roles, and manage active status.
            </p>
          </div>
          <Button
            type="button"
            onClick={() => {
              resetAddForm();
              setAddOpen(true);
            }}
            className="gap-1.5 shadow-sm"
          >
            <UserPlus className="h-4 w-4" />
            Add User
          </Button>
        </div>

        {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
        {successMsg && (
          <Alert variant="success" className="flex flex-wrap items-center justify-between gap-2">
            <span>{successMsg}</span>
            {lastDeletedMember && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={recoveringId === lastDeletedMember.id}
                onClick={() => void handleRecoverMember(lastDeletedMember)}
                className="h-7 gap-1 border-emerald-300 bg-white text-xs text-emerald-700 hover:bg-emerald-50"
              >
                <RotateCcw className="h-3 w-3" />
                Undo / Recover
              </Button>
            )}
          </Alert>
        )}

        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base font-semibold text-slate-900">
                Registered Accounts ({activeMembers.length})
              </CardTitle>
              <CardDescription>
                Create users directly as Admin or click Access Account to manage any user&apos;s
                meals, profile, and statement.
              </CardDescription>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, email, floor..."
                aria-label="Search members"
                className="pl-9"
              />
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading members...
              </div>
            ) : filteredMembers.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No matching user accounts found.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                      <th className="py-2 pr-4">Member</th>
                      <th className="py-2 pr-4">Room / Phone</th>
                      <th className="py-2 pr-4">Role</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {filteredMembers.map((m) => {
                      const isSelf = m.id === currentAdmin?.id;
                      return (
                        <tr key={m.id}>
                          <td className="py-3 pr-4">
                            <div className="flex items-center gap-1.5 font-medium">
                              {m.role === 'admin' && <Shield className="h-3.5 w-3.5 text-primary" />}
                              <span>{m.full_name}</span>
                              {isSelf && (
                                <Badge variant="outline" className="text-[10px]">
                                  You
                                </Badge>
                              )}
                            </div>
                            <div className="text-xs text-muted-foreground">{m.email}</div>
                          </td>
                          <td className="py-3 pr-4 text-xs text-muted-foreground">
                            <div>{m.room_number || '—'}</div>
                            <div>{m.phone || '—'}</div>
                          </td>
                          <td className="py-3 pr-4">
                            <select
                              aria-label={`Role for ${m.full_name}`}
                              disabled={isSelf || busyId === m.id}
                              value={m.role}
                              onChange={(e) =>
                                void handleUpdateAccess(
                                  m,
                                  e.target.value as UserRole,
                                  m.is_active
                                )
                              }
                              className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs font-medium disabled:opacity-60"
                            >
                              <option value="member">Member</option>
                              <option value="accountant">Accountant</option>
                              <option value="admin">Admin</option>
                            </select>
                          </td>
                          <td className="py-3 pr-4">
                            <button
                              type="button"
                              disabled={isSelf || busyId === m.id}
                              onClick={() => void handleUpdateAccess(m, m.role, !m.is_active)}
                              className="disabled:opacity-60"
                            >
                              <Badge variant={m.is_active ? 'success' : 'destructive'}>
                                {m.is_active ? 'Active' : 'Inactive'}
                              </Badge>
                            </button>
                          </td>
                          <td className="py-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              <Button variant="outline" size="sm" asChild className="gap-1.5 border-blue-200 bg-blue-50/70 text-blue-700 hover:bg-blue-100">
                                <Link to={`/admin/members/${m.id}`}>
                                  <UserCog className="h-3.5 w-3.5" />
                                  Access Account
                                </Link>
                              </Button>
                              {!isSelf && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  aria-label={`Delete ${m.full_name}`}
                                  onClick={() => setDeleteTarget(m)}
                                  className="border-rose-200 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                >
                                  <Trash2 className="mr-1 h-3.5 w-3.5" />
                                  Delete
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Deleted / Recoverable Accounts (Trash) */}
        {deletedMembers.length > 0 && (
          <Card className="border-amber-200/90 bg-amber-50/25 shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <RotateCcw className="h-4 w-4 text-amber-600" />
                Deleted Accounts — Recoverable ({deletedMembers.length})
              </CardTitle>
              <CardDescription>
                Accidentally deleted members can be recovered anytime with all meals, deposits, and
                login access restored.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                      <th className="py-2 pr-4">Deleted Member</th>
                      <th className="py-2 pr-4">Room / Phone</th>
                      <th className="py-2 pr-4">Deleted On</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {deletedMembers.map((m) => (
                      <tr key={m.id}>
                        <td className="py-3 pr-4">
                          <div className="font-medium text-slate-900">{m.full_name}</div>
                          <div className="text-xs text-muted-foreground">{m.email}</div>
                        </td>
                        <td className="py-3 pr-4 text-xs text-muted-foreground">
                          <div>{m.room_number || '—'}</div>
                          <div>{m.phone || '—'}</div>
                        </td>
                        <td className="py-3 pr-4 text-xs text-muted-foreground">
                          {m.deleted_at
                            ? new Date(m.deleted_at).toLocaleString('en-US', {
                                timeZone: 'Asia/Dhaka',
                                month: 'short',
                                day: 'numeric',
                                hour: 'numeric',
                                minute: '2-digit',
                              })
                            : '—'}
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={recoveringId === m.id}
                              onClick={() => void handleRecoverMember(m)}
                              aria-label={`Recover ${m.full_name}`}
                              className="gap-1.5 border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                            >
                              {recoveringId === m.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <RotateCcw className="h-3.5 w-3.5" />
                              )}
                              Recover Account
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setPurgeTarget(m)}
                              aria-label={`Delete forever ${m.full_name}`}
                              className="border-rose-200 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                            >
                              <Trash2 className="mr-1 h-3.5 w-3.5" />
                              Delete Forever
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Add New User Dialog */}
      <Dialog
        open={addOpen}
        onOpenChange={(open) => {
          if (!creating) setAddOpen(open);
        }}
      >
        <DialogContent className="max-w-lg rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <UserPlus className="h-5 w-5 text-blue-600" />
              Add New User Account
            </DialogTitle>
            <DialogDescription className="text-sm text-slate-600">
              Create a new Member, Accountant, or Admin account without leaving your Admin session.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateUser} className="space-y-4">
            {createError && <Alert variant="destructive">{createError}</Alert>}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="add-user-name">Full Name</Label>
                <Input
                  id="add-user-name"
                  required
                  placeholder="e.g. MD Tariqul Islam"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="add-user-email">Email</Label>
                <Input
                  id="add-user-email"
                  type="email"
                  required
                  placeholder="user@example.com"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="add-user-password">Password (min 8 chars)</Label>
                <div className="relative">
                  <Input
                    id="add-user-password"
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    placeholder="At least 8 characters"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="pr-10"
                  />
                  <button
                    type="button"
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowNewPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="add-user-room">Floor / Room Number</Label>
                <Input
                  id="add-user-room"
                  required
                  placeholder="e.g. 3rd Floor - 302"
                  value={newRoom}
                  onChange={(e) => setNewRoom(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="add-user-phone">Phone Number (optional)</Label>
                <Input
                  id="add-user-phone"
                  type="tel"
                  placeholder="01XXXXXXXXX"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="add-user-role">Account Role</Label>
                <select
                  id="add-user-role"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="member">Member</option>
                  <option value="accountant">Accountant</option>
                  <option value="admin">Admin</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="add-user-status">Account Status</Label>
                <select
                  id="add-user-status"
                  value={newActive ? 'active' : 'inactive'}
                  onChange={(e) => setNewActive(e.target.value === 'active')}
                  className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={creating}
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={creating} className="gap-1.5">
                {creating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Creating...
                  </>
                ) : (
                  <>
                    <UserPlus className="h-4 w-4" />
                    Create User
                  </>
                )}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Member (Soft-Delete / Recoverable) Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null);
        }}
      >
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-slate-900">
              Delete Member Account?
            </DialogTitle>
            <DialogDescription className="text-sm text-slate-600">
              Move <strong>{deleteTarget?.full_name}</strong> ({deleteTarget?.email}) to Deleted
              Accounts? Their sign-in access will be paused immediately, while meal history and
              deposits remain preserved so you can recover them anytime if deleted by mistake.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-2 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {deleting ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  Deleting...
                </>
              ) : (
                'Move to Trash'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Permanent Purge Confirmation Dialog */}
      <Dialog
        open={Boolean(purgeTarget)}
        onOpenChange={(open) => {
          if (!open && !deleting) setPurgeTarget(null);
        }}
      >
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-rose-700">
              Delete Forever (Cannot Recover)?
            </DialogTitle>
            <DialogDescription className="text-sm text-slate-600">
              Permanently erase <strong>{purgeTarget?.full_name}</strong> ({purgeTarget?.email})?
              This wipes their auth login, meals, and deposits forever and cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-2 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={deleting}
              onClick={() => setPurgeTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void handleConfirmPurge()}
            >
              {deleting ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  Purging...
                </>
              ) : (
                'Delete Forever'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
};
