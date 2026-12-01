import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Shield, Trash2 } from 'lucide-react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useAuth } from '@/contexts/AuthContext';
import {
  adminDeleteMember,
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

export const AdminMembersPage: React.FC = () => {
  const { profile: currentAdmin } = useAuth();
  const [members, setMembers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Profile | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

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
      setSuccessMsg(`Deleted member account "${deleteTarget.full_name}" permanently.`);
      setDeleteTarget(null);
      await loadMembers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete member.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Members & Role Management</h1>
          <p className="text-sm text-muted-foreground">
            Assign Accountant or Admin roles and activate or deactivate mess members. Role updates
            are protected by PostgreSQL RLS & triggers.
          </p>
        </div>

        {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}
        {successMsg && <Alert variant="success">{successMsg}</Alert>}

        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader>
            <CardTitle className="text-base font-semibold text-slate-900">
              Registered Accounts ({members.length})
            </CardTitle>
            <CardDescription>
              Public registration creates Member accounts only. Only an Admin can assign Accountant
              or co-Admin access.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading members...
              </div>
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
                    {members.map((m) => {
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
                              <Button variant="outline" size="sm" asChild>
                                <Link to={`/admin/members/${m.id}`}>View Statement</Link>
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
      </div>

      {/* Delete Member Confirmation Dialog */}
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
              Permanently delete <strong>{deleteTarget?.full_name}</strong> ({deleteTarget?.email})?
              This removes their login access, meal history, and deposit records permanently and
              cannot be undone.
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
                'Delete Permanently'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
};
