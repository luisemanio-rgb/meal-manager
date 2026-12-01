import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AUTOMATION_SETTINGS,
  evaluateMealSchedule,
  resolveMemberDailyMeals,
} from '@/lib/mealSchedule';
import type { MealAutomationSettings, MealRecord } from '@/types/database';

describe('Bangladesh Timezone (Asia/Dhaka) Daily Meal Schedule', () => {
  it('locks meal selection before 10:00 AM BD time with exact message', () => {
    // 2026-12-01 09:59:59 AM Asia/Dhaka = 03:59:59 UTC
    const before10am = new Date('2026-12-01T09:59:59+06:00');
    const result = evaluateMealSchedule(DEFAULT_AUTOMATION_SETTINGS, before10am);

    expect(result.localDate).toBe('2026-12-01');
    expect(result.isOpen).toBe(false);
    expect(result.reason).toBe('before_activation');
    expect(result.statusMessage).toBe('Meal selection will open at 10:00 AM.');
    expect(result.previousDayClosedMessage).toBe("Previous day's meal selection is closed.");
  });

  it('opens meal selection at exactly 10:00 AM BD time', () => {
    const at10am = new Date('2026-12-01T10:00:00+06:00');
    const result = evaluateMealSchedule(DEFAULT_AUTOMATION_SETTINGS, at10am);

    expect(result.localDate).toBe('2026-12-01');
    expect(result.isOpen).toBe(true);
    expect(result.reason).toBe('open');
    expect(result.statusMessage).toBe('Meal selection is now available.');
  });

  it('uses Bangladesh calendar date even when UTC instant is previous evening', () => {
    // 2026-12-01 18:30:00 UTC is 2026-12-02 00:30:00 AM in Asia/Dhaka!
    const utcEvening = new Date('2026-12-01T18:30:00Z');
    const result = evaluateMealSchedule(DEFAULT_AUTOMATION_SETTINGS, utcEvening);

    expect(result.localDate).toBe('2026-12-02');
    expect(result.isOpen).toBe(false);
    expect(result.statusMessage).toBe('Meal selection will open at 10:00 AM.');
  });

  it('automatically resets Lunch and Dinner to OFF at 12:00 AM midnight without carrying over yesterday ON status while preserving history', () => {
    const mealHistory: MealRecord[] = [
      {
        id: 'm1',
        member_id: 'u1',
        meal_date: '2026-12-01',
        session: 'lunch',
        status: 'ON',
        updated_by: 'u1',
        created_at: '2026-12-01T05:00:00Z',
        updated_at: '2026-12-01T05:00:00Z',
      },
      {
        id: 'm2',
        member_id: 'u1',
        meal_date: '2026-12-01',
        session: 'dinner',
        status: 'ON',
        updated_by: 'u1',
        created_at: '2026-12-01T05:00:00Z',
        updated_at: '2026-12-01T05:00:00Z',
      },
    ];

    // At 11:59:59 PM on Dec 1 BD time: still Dec 1, ON/ON
    const beforeMidnight = evaluateMealSchedule(
      DEFAULT_AUTOMATION_SETTINGS,
      new Date('2026-12-01T23:59:59+06:00')
    );
    expect(beforeMidnight.localDate).toBe('2026-12-01');
    expect(resolveMemberDailyMeals(mealHistory, beforeMidnight.localDate)).toEqual({
      lunch: 'ON',
      dinner: 'ON',
    });

    // At 12:00:00 AM on Dec 2 BD time: date flips to Dec 2, Lunch & Dinner default OFF, locked until 10 AM
    const atMidnight = evaluateMealSchedule(
      DEFAULT_AUTOMATION_SETTINGS,
      new Date('2026-12-02T00:00:00+06:00')
    );
    expect(atMidnight.localDate).toBe('2026-12-02');
    expect(atMidnight.isOpen).toBe(false);
    expect(resolveMemberDailyMeals(mealHistory, atMidnight.localDate)).toEqual({
      lunch: 'OFF',
      dinner: 'OFF',
    });

    // Dec 1 history remains intact permanently
    expect(resolveMemberDailyMeals(mealHistory, '2026-12-01')).toEqual({
      lunch: 'ON',
      dinner: 'ON',
    });
  });

  it('respects Admin disabling automation (allows selection before 10:00 AM unless manually closed)', () => {
    const disabledSettings: MealAutomationSettings = {
      ...DEFAULT_AUTOMATION_SETTINGS,
      automation_enabled: false,
    };
    const earlyMorning = new Date('2026-12-01T07:00:00+06:00');
    const result = evaluateMealSchedule(disabledSettings, earlyMorning);

    expect(result.automationEnabled).toBe(false);
    expect(result.isOpen).toBe(true);
    expect(result.reason).toBe('automation_disabled');
    expect(result.statusMessage).toBe('Meal selection is now available.');
  });

  it('respects Admin manual force_closed and today-only temporary override expiration', () => {
    const manualCloseToday: MealAutomationSettings = {
      ...DEFAULT_AUTOMATION_SETTINGS,
      manual_override: 'force_closed',
      override_date: '2026-12-01',
    };

    // On Dec 1 at 2:00 PM (normally open), Admin closed it
    const dec1Afternoon = evaluateMealSchedule(
      manualCloseToday,
      new Date('2026-12-01T14:00:00+06:00')
    );
    expect(dec1Afternoon.isOpen).toBe(false);
    expect(dec1Afternoon.reason).toBe('admin_disabled');
    expect(dec1Afternoon.statusMessage).toBe(
      'Meal selection is currently disabled by the Admin.'
    );

    // Next day Dec 2 at 10:30 AM, today-only override automatically expires and schedule resumes
    const dec2Morning = evaluateMealSchedule(
      manualCloseToday,
      new Date('2026-12-02T10:30:00+06:00')
    );
    expect(dec2Morning.overrideActive).toBe(false);
    expect(dec2Morning.isOpen).toBe(true);
  });

  it('supports custom configurable activation time', () => {
    const customSettings: MealAutomationSettings = {
      ...DEFAULT_AUTOMATION_SETTINGS,
      activation_time: '08:30:00',
    };

    expect(
      evaluateMealSchedule(customSettings, new Date('2026-12-01T08:29:00+06:00')).isOpen
    ).toBe(false);
    expect(
      evaluateMealSchedule(customSettings, new Date('2026-12-01T08:30:00+06:00')).isOpen
    ).toBe(true);
    expect(
      evaluateMealSchedule(customSettings, new Date('2026-12-01T08:00:00+06:00')).statusMessage
    ).toBe('Meal selection will open at 8:30 AM.');
  });
});
