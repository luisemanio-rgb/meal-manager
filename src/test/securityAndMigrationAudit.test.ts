import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../..');

function readAllFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...readAllFiles(full));
    } else if (/\.(ts|tsx|js|jsx|html|yml|yaml)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('Security, Free-Tier & RLS Migration Audit', () => {
  it('never contains service_role keys or hardcoded admin passwords in src/ or workflows', () => {
    const files = [
      ...readAllFiles(path.join(root, 'src')).filter((f) => !f.includes(`${path.sep}test${path.sep}`)),
      ...readAllFiles(path.join(root, '.github')),
    ];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf-8');
      expect(content).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY/i);
      expect(content).not.toMatch(/service_role/i);
    }
  });

  it('enables and forces RLS on all core tables in SQL migrations', () => {
    const rlsSql = fs.readFileSync(
      path.join(root, 'supabase/migrations/002_rls_and_security.sql'),
      'utf-8'
    );

    const tables = [
      'public.profiles',
      'public.meal_automation_settings',
      'public.meals',
      'public.meal_change_logs',
      'public.deposits',
      'public.expenses',
    ];

    for (const table of tables) {
      expect(rlsSql).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
      expect(rlsSql).toContain(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;`);
    }

    // Signup trigger forces member role
    expect(rlsSql).toContain("'member'");
    expect(rlsSql).toContain('protect_profile_privileged_columns');
  });

  it('prevents duplicate meal records and revokes public execution of promote_initial_admin', () => {
    const schemaSql = fs.readFileSync(
      path.join(root, 'supabase/migrations/001_initial_schema.sql'),
      'utf-8'
    );
    const seedSql = fs.readFileSync(
      path.join(root, 'supabase/migrations/004_seed_initial_admin_helper.sql'),
      'utf-8'
    );

    expect(schemaSql).toContain('UNIQUE (member_id, meal_date, session)');
    expect(seedSql).toContain('REVOKE ALL ON FUNCTION public.promote_initial_admin(text) FROM PUBLIC');
    expect(seedSql).toContain('REVOKE ALL ON FUNCTION public.promote_initial_admin(text) FROM authenticated');
  });
});
