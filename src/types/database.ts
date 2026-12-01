export type UserRole = 'admin' | 'accountant' | 'member';
export type MealSession = 'lunch' | 'dinner';
export type MealStatus = 'ON' | 'OFF';
export type MealMode = 'daily' | 'continuous';
export type ManualOverrideMode = 'none' | 'force_open' | 'force_closed';
export type PaymentMethod = 'cash' | 'online' | 'bkash' | 'nagad' | 'bank' | 'other';
export type ExpenseCategory = 'bazar' | 'utility' | 'other';

export interface Profile {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  room_number: string | null;
  role: UserRole;
  meal_mode?: MealMode;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MealAutomationSettings {
  id: number;
  automation_enabled: boolean;
  reset_time: string; // HH:MM:SS
  activation_time: string; // HH:MM:SS
  timezone: string; // e.g. 'Asia/Dhaka'
  manual_override: ManualOverrideMode;
  override_date: string | null; // YYYY-MM-DD
  updated_by: string | null;
  updated_at: string;
}

export interface MealRecord {
  id: string;
  member_id: string;
  meal_date: string; // YYYY-MM-DD
  session: MealSession;
  status: MealStatus;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface MealChangeLog {
  id: string;
  member_id: string;
  meal_date: string;
  session: MealSession;
  selected_status: MealStatus;
  changed_by: string | null;
  change_source: 'member' | 'admin_override' | 'system_reset';
  note: string | null;
  changed_at: string;
}

export interface MemberMealSchedule {
  id: string;
  member_id: string;
  start_date: string;
  end_date: string;
  apply_lunch: boolean;
  apply_dinner: boolean;
  scheduled_status: MealStatus;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export interface DepositRecord {
  id: string;
  member_id: string;
  deposit_date: string;
  amount: number;
  payment_method: PaymentMethod;
  note: string | null;
  recorded_by: string;
  created_at: string;
  updated_at: string;
}

export interface ExpenseRecord {
  id: string;
  expense_date: string;
  title: string;
  category: ExpenseCategory;
  amount: number;
  shopper_name: string | null;
  note: string | null;
  recorded_by: string;
  created_at: string;
  updated_at: string;
}

export interface DailyMealSheetRow {
  member_id: string;
  full_name: string;
  room_number: string | null;
  role: UserRole;
  lunch_status: MealStatus;
  dinner_status: MealStatus;
  lunch_updated_at: string | null;
  dinner_updated_at: string | null;
}

export interface MyFinancialSummary {
  month_key: string;
  total_mess_meals: number;
  total_bazar: number;
  total_utility: number;
  active_members: number;
  meal_rate: number;
  shared_per_member: number;
  my_meals: number;
  my_meal_cost: number;
  my_shared_cost: number;
  my_total_expense: number;
  my_total_deposit: number;
  my_due: number;
  my_receivable: number;
}

export interface MonthlySettlementRow {
  member_id: string;
  full_name: string;
  room_number: string | null;
  meals_count: number;
  meal_rate: number;
  meal_cost: number;
  shared_cost: number;
  total_expense: number;
  total_deposit: number;
  due_amount: number;
  receivable_amount: number;
}
