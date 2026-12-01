import React, { useState } from 'react';
import { Camera, CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useAuth } from '@/contexts/AuthContext';
import { updateOwnProfile } from '@/services/mealApi';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

function resizeAvatarToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file selected.'));
      img.onload = () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Browser canvas is unavailable.'));
          return;
        }
        const minDim = Math.min(img.width, img.height);
        const sx = (img.width - minDim) / 2;
        const sy = (img.height - minDim) / 2;
        ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export const ProfilePage: React.FC = () => {
  const { profile, refreshProfile, updatePassword } = useAuth();

  const [fullName, setFullName] = useState(profile?.full_name ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [roomNumber, setRoomNumber] = useState(profile?.room_number ?? '');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(profile?.avatar_url ?? null);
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

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProfileErr(null);
    setProfileMsg(null);
    try {
      const dataUrl = await resizeAvatarToDataUrl(file);
      setAvatarUrl(dataUrl);
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : 'Unable to process photo.');
    }
  };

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
        avatar_url: avatarUrl,
      });
      await refreshProfile();
      setProfileMsg('Profile details & photo updated.');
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
                <CardTitle className="text-base font-semibold text-slate-900">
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
              {/* Profile Photo Picker */}
              <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt={profile.full_name}
                    className="h-16 w-16 rounded-full border-2 border-white object-cover shadow-md"
                  />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-teal-500 text-lg font-bold text-white shadow-md">
                    {profile.full_name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="flex-1 space-y-1">
                  <p className="text-sm font-semibold text-slate-900">Profile Photo</p>
                  <p className="text-xs text-slate-500">
                    Upload a square photo (automatically resized). Click Save Profile to apply.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <label
                      htmlFor="prof-avatar"
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50"
                    >
                      <Camera className="h-3.5 w-3.5 text-blue-600" />
                      {avatarUrl ? 'Change Photo' : 'Upload Photo'}
                    </label>
                    <input
                      id="prof-avatar"
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handleAvatarSelected(e)}
                      className="hidden"
                    />
                    {avatarUrl && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setAvatarUrl(null)}
                        className="h-8 gap-1 text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </Button>
                    )}
                  </div>
                </div>
              </div>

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
            <CardTitle className="text-base font-semibold text-slate-900">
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
