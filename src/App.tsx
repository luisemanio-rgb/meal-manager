import React from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, getDefaultRouteForRole, useAuth } from '@/contexts/AuthContext';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { LoginPage } from '@/pages/LoginPage';
import { PublicMealOverviewPage } from '@/pages/PublicMealOverviewPage';
import { ResetPasswordPage } from '@/pages/ResetPasswordPage';
import { ProfilePage } from '@/pages/ProfilePage';
import { MemberDashboardPage } from '@/pages/MemberDashboardPage';
import { MemberHistoryPage } from '@/pages/MemberHistoryPage';
import { AccountantDashboardPage } from '@/pages/AccountantDashboardPage';
import { AdminDashboardPage } from '@/pages/AdminDashboardPage';
import { AdminAutomationSettingsPage } from '@/pages/AdminAutomationSettingsPage';
import { AdminFinancialsPage } from '@/pages/AdminFinancialsPage';
import { AdminMealGridPage } from '@/pages/AdminMealGridPage';
import { AdminMemberInspectorPage } from '@/pages/AdminMemberInspectorPage';
import { AdminMembersPage } from '@/pages/AdminMembersPage';

const HomeRedirect: React.FC = () => {
  const { user, profile, loading, isRecoveryMode } = useAuth();

  if (loading) return null;
  if (isRecoveryMode) return <Navigate to="/reset-password" replace />;
  if (!user || !profile) return <Navigate to="/overview" replace />;
  return <Navigate to={getDefaultRouteForRole(profile.role)} replace />;
};

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/overview" element={<PublicMealOverviewPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />

      {/* Member Routes */}
      <Route
        path="/member"
        element={
          <ProtectedRoute allowedRoles={['member', 'accountant', 'admin']}>
            <MemberDashboardPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/member/history"
        element={
          <ProtectedRoute allowedRoles={['member', 'accountant', 'admin']}>
            <MemberHistoryPage />
          </ProtectedRoute>
        }
      />

      {/* Profile & Password Change */}
      <Route
        path="/profile"
        element={
          <ProtectedRoute allowedRoles={['member', 'accountant', 'admin']}>
            <ProfilePage />
          </ProtectedRoute>
        }
      />

      {/* Accountant Routes */}
      <Route
        path="/accountant"
        element={
          <ProtectedRoute allowedRoles={['accountant', 'admin']}>
            <AccountantDashboardPage />
          </ProtectedRoute>
        }
      />

      {/* Admin Routes (Strictly Admin Only) */}
      <Route
        path="/admin"
        element={
          <ProtectedRoute allowedRoles={['admin']}>
            <AdminDashboardPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/meal-grid"
        element={
          <ProtectedRoute allowedRoles={['admin']}>
            <AdminMealGridPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/financials"
        element={
          <ProtectedRoute allowedRoles={['admin']}>
            <AdminFinancialsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/members"
        element={
          <ProtectedRoute allowedRoles={['admin']}>
            <AdminMembersPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/members/:memberId"
        element={
          <ProtectedRoute allowedRoles={['admin']}>
            <AdminMemberInspectorPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/settings/automation"
        element={
          <ProtectedRoute allowedRoles={['admin']}>
            <AdminAutomationSettingsPage />
          </ProtectedRoute>
        }
      />

      <Route path="*" element={<HomeRedirect />} />
    </Routes>
  );
}

export function App() {
  return (
    <AuthProvider>
      <HashRouter>
        <AppRoutes />
      </HashRouter>
    </AuthProvider>
  );
}

export default App;
