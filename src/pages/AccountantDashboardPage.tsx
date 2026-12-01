import React from 'react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { FinancialManagerView } from '@/components/finance/FinancialManagerView';

export const AccountantDashboardPage: React.FC = () => {
  return (
    <DashboardLayout>
      <FinancialManagerView />
    </DashboardLayout>
  );
};
