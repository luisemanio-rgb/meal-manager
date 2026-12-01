# Secure Initial Admin Account Setup Guide

For security, **public Admin registration is completely disabled** in both the frontend UI and the PostgreSQL database (`handle_new_user()` trigger hardcodes `role = 'member'`). No Admin password is ever stored in source code.

Follow these steps once after deploying your Supabase database:

## Step 1: Create the First User Account

Choose **one** of these methods:

- **Option A (Recommended — Supabase Dashboard):**
  1. Open your Supabase Project → **Authentication** → **Users**.
  2. Click **Add User** → **Create New User**.
  3. Enter the Admin's email address and a strong password, check **Auto Confirm User**, and click **Create User**.
- **Option B (Sign Up Page):**
  1. Register normally via the **Member Sign Up** tab in the app (this creates a `member` account by default).
  2. Confirm your email if email confirmation is enabled in Supabase.

## Step 2: Promote the First Admin in Supabase SQL Editor

1. Open your Supabase Project → **SQL Editor**.
2. Run the one-time bootstrap function using the email address from Step 1:

```sql
SELECT public.promote_initial_admin('admin@example.com');
```

### How This Stays Secure

- `promote_initial_admin` has `REVOKE ALL ... FROM PUBLIC, anon, authenticated;` — no browser client or API user can ever call it.
- It can only run when **zero** Admins exist in `public.profiles`. Once the first Admin exists, the function refuses to run again.
- The `trg_protect_profile_privileged_columns` database trigger prevents any regular user from modifying their own `role` or `is_active` status via the Supabase REST API.

## Step 3: Sign In via the Admin Portal

1. Open your application (`https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/#/login`).
2. Select **Admin** under **Select Login Portal**.
3. Sign in with your Admin email and password.
4. From **Admin Panel → Members & Roles**, you can promote a trusted member to **Accountant** or co-Admin later.
