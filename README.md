# MessMeal — Free-Tier Automated Meal & Financial Management System

A complete, production-ready Mess Meal & Financial Management System built for **100% free hosting and backend** using **React + TypeScript + Tailwind CSS + shadcn/ui + Lucide Icons**, **GitHub Pages**, and **Supabase Free Tier** (PostgreSQL, Auth, Row Level Security, and Realtime).

---

## Key Features

- **100% Free-Tier Architecture**
  - Static frontend hosted on **GitHub Pages** (`https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/`), no custom domain or paid server required.
  - Backend powered by **Supabase Free Tier** (PostgreSQL + Auth + RLS + Realtime).
  - Zero `service_role` keys or hardcoded admin credentials in the repository.
- **Role-Based Authentication (Supabase Auth + DB RLS)**
  - Dedicated login portals for **Member**, **Accountant**, and **Admin**.
  - Public registration creates **Member** accounts only (enforced by database trigger).
  - Password change, email password reset flow, session persistence, and strict 403/RLS protection on Admin routes.
- **Automatic Daily Meal ON/OFF Reset (`Asia/Dhaka`, UTC+06:00)**
  - Date-based database storage (`UNIQUE (member_id, meal_date, session)`) + server-side `evaluate_meal_schedule()` validation using Bangladesh time (`Asia/Dhaka`).
  - **12:00 AM (Midnight BD):** Previous day's meal selection closes permanently (history preserved), and the new day defaults to **Lunch: OFF** and **Dinner: OFF**. Yesterday's `ON` status never carries over.
  - **10:00 AM BD:** Today's meal selection opens automatically so members can turn Lunch/Dinner **ON** or **OFF**.
  - Works reliably across page refreshes, logouts, multiple devices, closed browser tabs, and visitors in any local timezone.
- **Admin Panel → Settings → Meal Automation**
  - Toggle **Automatic Scheduling ON/OFF**.
  - Configure **Reset Time** (default `12:00 AM`), **Activation Time** (default `10:00 AM`), and **Timezone** (default `Asia/Dhaka`).
  - **Manual Overrides:** Manually open/close selection (today-only or persistent), bulk set today's Lunch/Dinner, or correct any individual member's meal.
- **Real-Time Admin Meal Monitoring**
  - Live attendance table (`Member | Lunch | Dinner`) updated immediately via **Supabase Realtime**.
  - Live totals: **Total Lunch ON**, **Total Lunch OFF**, **Total Dinner ON**, **Total Dinner OFF**, **Total Meals**.
- **Automatic Mess Accounting & Monthly Settlement**
  - Bazar & Shared/Utility expense tracking (`category`: `bazar`, `utility`, `other`).
  - Member deposits (`cash`, `bkash`, `nagad`, `bank`).
  - Automatic calculation of **Meal Rate**, **Total Expense (খরচ)**, **Deposit (জমা)**, **Due / Will Pay (দিবে)**, and **Receivable from Manager (ম্যানেজার থেকে পাবে)** with CSV export.

---

## 1. Supabase Free Tier Setup

1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** in your Supabase Dashboard and run the migration files **in exact order**:
   1. `supabase/migrations/001_initial_schema.sql`
   2. `supabase/migrations/002_rls_and_security.sql`
   3. `supabase/migrations/003_meal_automation_and_rpcs.sql`
   4. `supabase/migrations/004_seed_initial_admin_helper.sql`
3. *(Optional SQL Verification)* Run `supabase/tests/rls_and_schedule_verification.sql` in SQL Editor to verify PostgreSQL Bangladesh timezone rules (`09:59`, `10:00`, and `00:00` midnight rollover).
4. Configure **Authentication → URL Configuration**:
   - **Site URL**: `https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/`
   - **Redirect URLs**:
     - `https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/**`
     - `http://localhost:5173/**` (for local development)
5. Copy your **Project URL** and **anon / publishable key** from **Project Settings → API**.
   > **Security Warning:** Never copy or expose the `service_role` secret key into `.env`, frontend code, or GitHub Secrets.

---

## 2. Initial Admin Account Setup

Read [docs/ADMIN_SETUP.md](docs/ADMIN_SETUP.md) for the full guide. In short:
1. Create your first user in **Supabase → Authentication → Users** (or sign up in the app).
2. In **Supabase → SQL Editor**, run:
   ```sql
   SELECT public.promote_initial_admin('your-admin-email@example.com');
   ```
3. Log in through the **Admin** portal tab on the Sign In screen.

---

## 3. Local Development

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env
# Edit .env and fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY

# 3. Run automated tests
npm test

# 4. Start local dev server
npm run dev
```

---

## 4. Free GitHub Repository & GitHub Pages Deployment

1. Create a **public or private free GitHub repository** and push this project to the `main` branch:
   ```bash
   git init
   git add .
   git commit -m "Initial MessMeal automated meal manager"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/YOUR-REPOSITORY.git
   git push -u origin main
   ```
2. In your GitHub Repository, go to **Settings → Secrets and variables → Actions** and add two **Repository Secrets**:
   - `VITE_SUPABASE_URL` = your Supabase Project URL
   - `VITE_SUPABASE_ANON_KEY` = your Supabase public `anon` key
3. Go to **Settings → Pages**:
   - Under **Build and deployment → Source**, select **GitHub Actions**.
4. Push to `main` (or trigger **Actions → Build, Test, and Deploy to GitHub Pages → Run workflow**).
   The workflow automatically runs TypeScript checks, Vitest tests, builds the static bundle with the correct `VITE_BASE_PATH` (`/YOUR-REPOSITORY/`), and publishes to:
   ```
   https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/
   ```

---

## 5. Project Structure

```
├── .github/workflows/deploy.yml       # Automatic test + build + GitHub Pages deploy
├── docs/ADMIN_SETUP.md                # Secure initial Admin bootstrap guide
├── supabase/
│   ├── migrations/
│   │   ├── 001_initial_schema.sql     # Tables, unique constraints, Realtime publication
│   │   ├── 002_rls_and_security.sql   # RLS policies, member-only signup & role guard
│   │   ├── 003_meal_automation_and_rpcs.sql # Asia/Dhaka schedule, meal & finance RPCs
│   │   └── 004_seed_initial_admin_helper.sql # One-time SQL Editor admin bootstrap
│   └── tests/
│       └── rls_and_schedule_verification.sql # PostgreSQL schedule assertions
├── src/
│   ├── components/
│   │   ├── auth/ProtectedRoute.tsx    # Role-based route & 403 guard
│   │   ├── finance/FinancialManagerView.tsx # Deposits, Bazar, Monthly Settlement
│   │   ├── layout/DashboardLayout.tsx # Responsive shell + live Bangladesh clock
│   │   ├── meals/MemberMealControl.tsx # Lunch/Dinner ON/OFF UI & status banners
│   │   └── ui/                        # shadcn/ui components
│   ├── contexts/AuthContext.tsx       # Supabase Auth session & portal verification
│   ├── lib/
│   │   ├── finance.ts                 # Meal rate, due & receivable calculations
│   │   ├── mealSchedule.ts            # Asia/Dhaka schedule & midnight reset evaluator
│   │   └── supabase.ts                # Supabase PKCE client
│   ├── pages/                         # Login, Reset Password, Profile, Member, Accountant, Admin
│   ├── services/mealApi.ts            # Typed Supabase RPC & table operations
│   └── test/                          # Vitest unit, UI, and security audit tests
└── .env.example
```
