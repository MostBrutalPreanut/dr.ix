import { describe, expect, it } from 'vitest';
import { buildWeek, orderedDays, prepAsDays, prepText, prepWeek, scheduleHistory, sortShifts, dayHeading, exportDays, effectiveShifts, hasUnpublishedChanges, myShifts, templateShifts, weekDates, weekText } from './rota';
import type { ShiftAssignment, ShiftDay } from './types';

const WEEK = '2026-10-11'; // a Sunday
const a = (date: string, shiftId: string, employeeId: string, start = '17:00'): ShiftAssignment => ({ id: `${date}|${shiftId}|${employeeId}`, date, shiftId, employeeId, start });

describe('weekly template', () => {
  it('Sunday closed, weekdays one evening shift, Saturday noon + evening', () => {
    expect(templateShifts(0)).toEqual([]);
    expect(templateShifts(2).map((s) => s.id)).toEqual(['eve']);
    expect(templateShifts(6).map((s) => s.id)).toEqual(['noon', 'eve']);
    expect(templateShifts(6)[0].defaultStart).toBe('11:00');
  });

  it('a day document replaces the template (closed day, event on a closed Sunday)', () => {
    const closed: ShiftDay = { id: '2026-10-13', date: '2026-10-13', shifts: [] };
    expect(effectiveShifts('2026-10-13', closed)).toEqual([]);
    const event: ShiftDay = { id: WEEK, date: WEEK, shifts: [{ id: 'ev-1', label: 'טריוויה', defaultStart: '18:30', max: 4, event: true }] };
    expect(effectiveShifts(WEEK, event).map((s) => s.id)).toEqual(['ev-1']);
  });
});

describe('buildWeek', () => {
  it('covers 7 days, orders by start time when nothing else is known, and skips unknown shifts / people', () => {
    expect(weekDates(WEEK)).toHaveLength(7);
    const assignments = [
      a('2026-10-12', 'eve', 'b', '17:00'),
      a('2026-10-12', 'eve', 'a', '16:30'),
      a('2026-10-12', 'gone', 'a'),
      a('2026-10-12', 'eve', 'ghost'),
    ];
    const days = buildWeek(WEEK, [], assignments, (id) => id !== 'ghost');
    expect(days).toHaveLength(7);
    const mon = days.find((d) => d.date === '2026-10-12')!;
    expect(mon.shifts).toHaveLength(1);
    expect(mon.shifts[0].staff.map((s) => s.employeeId)).toEqual(['a', 'b']);
    expect(days[0].shifts).toEqual([]);

  });

  it('puts earlier starts first (same start keeps the order people were added in), and lets more people than planned in', () => {
    const planned: ShiftDay = { id: '2026-10-12', date: '2026-10-12', shifts: [{ ...templateShifts(1)[0], max: 1 }] };
    const rows = [
      { ...a('2026-10-12', 'eve', 'x', '17:00'), order: 1 },
      { ...a('2026-10-12', 'eve', 'bar', '19:00'), order: 2 },
      { ...a('2026-10-12', 'eve', 'z', '16:30'), order: 3 },
      { ...a('2026-10-12', 'eve', 'y', '17:00'), order: 4 },
    ];
    expect(buildWeek(WEEK, [planned], rows)[1].shifts[0].staff.map((s) => s.employeeId)).toEqual(['z', 'x', 'y', 'bar']);
  });

  it('detects unpublished changes', () => {
    const draft = buildWeek(WEEK, [], [a('2026-10-12', 'eve', 'a')]);
    expect(hasUnpublishedChanges(undefined, draft)).toBe(true);
    expect(hasUnpublishedChanges(draft, buildWeek(WEEK, [], [a('2026-10-12', 'eve', 'a')]))).toBe(false);
    expect(hasUnpublishedChanges(draft, buildWeek(WEEK, [], [a('2026-10-12', 'eve', 'a', '16:30')]))).toBe(true);
  });

  it('finds a person\'s shifts and prints a WhatsApp text', () => {
    const days = buildWeek(WEEK, [], [a('2026-10-12', 'eve', 'a', '16:30')]);
    expect(myShifts(days, '2026-10-12', 'a')[0].start).toBe('16:30');
    expect(myShifts(days, '2026-10-12', 'b')).toEqual([]);
    const text = weekText(days, (id) => id.toUpperCase());
    expect(text).toContain('• A 16:30');
    expect(text).toContain('שני 12.10');
    expect(text).not.toContain('ראשון'); // a closed Sunday is left out
  });

  it('puts the event name in the day heading', () => {
    const event: ShiftDay = { id: '2026-09-20', date: '2026-09-20', shifts: [{ id: 'ev-1', label: 'צביעת מיניאטורות', defaultStart: '18:00', max: 4, event: true }] };
    const days = buildWeek('2026-09-20', [event], []);
    expect(dayHeading(days[0])).toBe('ראשון 20.9 צביעת מיניאטורות');
    expect(exportDays(days).map((d) => d.date)).toContain('2026-09-20');
  });
});

describe('shift order', () => {
  it('orders by opening time: noon before evening, late event last', () => {
    const noon = { id: 'noon', from: '11:00', defaultStart: '11:00' };
    const eve = { id: 'eve', from: '17:00', defaultStart: '17:00' };
    const late = { id: 'ev-1', from: '19:00', defaultStart: '18:30' };
    expect(sortShifts([late, eve, noon]).map((s) => s.id)).toEqual(['noon', 'eve', 'ev-1']);
    const sat: ShiftDay = { id: '2026-10-17', date: '2026-10-17', shifts: [eve, noon].map((s) => ({ ...s, label: s.id, max: 8 })) };
    expect(buildWeek('2026-10-11', [sat], [])[6].shifts.map((s) => s.id)).toEqual(['noon', 'eve']);
  });

  it('a week published before workers were ordered shows earlier starts first', () => {
    const staff = [['tomer', '18:00'], ['anker', '20:00'], ['bar', '20:00'], ['gaia', '18:00']].map(([employeeId, start]) => ({ employeeId, start }));
    const fri = { date: '2026-11-20', shifts: [{ id: 'eve', label: 'ערב', from: '19:00', to: '00:00', defaultStart: '19:00', max: 8, staff }] };
    expect(orderedDays([fri])[0].shifts[0].staff.map((s) => s.employeeId)).toEqual(['tomer', 'gaia', 'anker', 'bar']);
  });
});

describe('prep', () => {
  const prep = (date: string, employeeId: string, order: number) => ({ ...a(date, 'prep', employeeId, ''), order });
  it('is kept out of the team\'s week, any day can have it, and it prints without hours', () => {
    const rows = [a('2026-10-12', 'eve', 'a', '17:00'), prep('2026-10-12', 'b', 2), prep('2026-10-12', 'c', 1), prep('2026-10-11', 'a', 3)];
    const week = buildWeek(WEEK, [], rows);
    expect(week.flatMap((d) => d.shifts.flatMap((s) => s.staff.map((w) => w.employeeId)))).toEqual(['a']);
    const days = prepWeek(WEEK, rows);
    expect(days[0]).toEqual({ date: '2026-10-11', staff: ['a'] }); // Sunday, a closed day
    expect(days[1].staff).toEqual(['c', 'b']);
    expect(prepAsDays(days).map((d) => d.date)).toEqual(['2026-10-11', '2026-10-12']);
    expect(prepText(days, (id) => id.toUpperCase())).toBe('*הכנות*\n\n*ראשון 11.10*\n• A\n\n*שני 12.10*\n• C\n• B');
  });
});

describe('schedule history', () => {
  it('lists every published shift up to a day, oldest first, earlier starts first', () => {
    const shift = (id: string, staff: [string, string][]) => ({ id, label: id, defaultStart: '17:00', max: 8, staff: staff.map(([employeeId, start]) => ({ employeeId, start })) });
    const weeks = [
      { days: [{ date: '2026-11-23', shifts: [shift('eve', [['b', '20:00'], ['a', '18:00']])] }, { date: '2026-11-22', shifts: [] }] },
      { days: [{ date: '2026-11-17', shifts: [shift('eve', [['c', '17:00']])] }, { date: '2026-11-28', shifts: [shift('noon', [])] }] },
    ];
    const rows = scheduleHistory(weeks, '2026-11-27');
    expect(rows.map((r) => r.date)).toEqual(['2026-11-17', '2026-11-23']);
    expect(rows[1].shift.staff.map((s) => s.employeeId)).toEqual(['a', 'b']);
  });
});
