import React, { useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, User } from 'lucide-react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useAuth } from '@/contexts/AuthContext';
import { updateOwnProfile } from '@/services/mealApi';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export const ProfilePage: React.FC = () => {
  const { profile, refreshProfile, updatePassword } = useAuth();

  const [fullName, setFullName] = useState(profile?.full_name ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [roomNumber, setRoomNumber] = useState(profile?.room_number ?? '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<string | null>(null);
  const [passwordErr, setPasswordErr] = useState<string | null>(null);

  if (!profile) return null;

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    setProfileErr(null);
    setSavingProfile(true);
    try {
      await updateOwnProfile(profile.id, {
        full_name: fullName,
        phone,
        room_number: roomNumber,
      });
      await refreshProfile();
      setProfileMsg('Profile details updated.');
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : 'Failed to update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordMsg(null);
    setPasswordErr(null);
    if (newPassword.length < 8) {
      setPasswordErr('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordErr('New passwords do not match.');
      return;
    }
    setSavingPassword(true);
    try {
      await updatePassword(newPassword, currentPassword.trim() || undefined);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMsg('Password changed successfully.');
    } catch (err) {
      setPasswordErr(err instanceof Error ? err.message : 'Password change failed.');
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Account & Security</h1>
          <p className="text-sm text-muted-foreground">
            Manage your member profile and update your account password.
          </p>
        </div>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <User className="h-5 w-5 text-primary" />
                  Profile Information
                </CardTitle>
                <CardDescription>
                  Role assignments are secured by database policies and can only be updated by an
                  Admin.
                </CardDescription>
              </div>
              <Badge variant="secondary" className="uppercase">
                Role: {profile.role}
              </Badge>
            </div>
          </CardHeader>
          <CardContent>
            {profileErr && (
              <Alert variant="destructive" className="mb-4">
                {profileErr}
              </Alert>
            )}
            {profileMsg && (
              <Alert variant="success" className="mb-4 flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4" />
                <span>{profileMsg}</span>
              </Alert>
            )}
            <form onSubmit={handleProfileSave} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="prof-name">Full Name</Label>
                  <Input
                    id="prof-name"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="prof-email">Email</Label>
                  <Input id="prof-email" disabled value={profile.email} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="prof-phone">Phone</Label>
                  <Input
                    id="prof-phone"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="017XXXXXXXX"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="prof-room">Room / Floor</Label>
                  <Input
                    id="prof-room"
                    value={roomNumber}
                    onChange={(e) => setRoomNumber(e.target.value)}
                    placeholder="3rd Floor"
                  />
                </div>
              </div>
              <Button type="submit" disabled={savingProfile}>
                {savingProfile ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  'Save Profile'
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-primary" />
              Change Password
            </CardTitle>
            <CardDescription>
              Verify your current password and set a new password (minimum 8 characters).
            </CardDescription>
          </CardHeader>
          <CardContent>
            {passwordErr && (
              <Alert variant="destructive" className="mb-4">
                {passwordErr}
              </Alert>
            )}
            {passwordMsg && (
              <Alert variant="success" className="mb-4 flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4" />
                <span>{passwordMsg}</span>
              </Alert>
            )}
            <form onSubmit={handlePasswordChange} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="cur-pass">Current Password (optional if already signed in)</Label>
                <Input
                  id="cur-pass"
                  type="password"
                  placeholder="Leave blank if you don't remember your current password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="new-pass">New Password</Label>
                  <Input
                    id="new-pass"
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="conf-pass">Confirm New Password</Label>
                  <Input
                    id="conf-pass"
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </div>
              </div>
              <Button type="submit" disabled={savingPassword}>
                {savingPassword ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Changing Password...
                  </>
                ) : (
                  'Update Password'
                )}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
};
