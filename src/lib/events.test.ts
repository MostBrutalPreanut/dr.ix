import { describe, expect, it } from 'vitest';
import { askedFor, listEvents, publishedStaff, staffUnpublished, toggleEventRequest, understaffed, withShift, withoutShift } from './events';
import type { CafeEvent, PublishedWeek, ShiftDay, ShiftDef, ShiftRequest } from './types';

// 2026-12-17 is a Thursday; its week starts on Sunday 2026-12-13
const DATE = '2026-12-17';
const WEEK = '2026-12-13';
const shift: ShiftDef = { id: 'ev-1', label: 'יום הולדת', from: '10:00', to: '13:00', defaultStart: '09:30', max: 2, event: true };
const eve: ShiftDef = { id: 'eve', label: 'ערב', from: '17:30', to: '00:00', defaultStart: '17:00', max: 8 };
const day: ShiftDay = { id: DATE, date: DATE, shifts: [eve, shift] };
const doc = (over: Partial<CafeEvent> = {}): CafeEvent => ({ id: `${DATE}|a`, date: DATE, title: 'יום הולדת', createdBy: 'elad', createdAt: '', ...over });
const week = (staff: { employeeId: string; start: string }[]): PublishedWeek => ({
  id: WEEK, weekStart: WEEK, publishedAt: '', by: 'elad', days: [{ date: DATE, shifts: [{ ...shift, staff }] }],
});

describe('events', () => {
  it('joins an event with its shift, and lists event shifts without details', () => {
    const other: ShiftDef = { ...shift, id: 'ev-2', label: 'טורניר', from: '20:00' };
    const list = listEvents([doc({ shiftId: 'ev-1' })], [{ ...day, shifts: [eve, shift, other] }], '2026-12-01');
    expect(list.map((e) => [e.title, e.shift?.id, Boolean(e.doc)])).toEqual([['יום הולדת', 'ev-1', true], ['טורניר', 'ev-2', false]]);
  });

  it('an event during a regular shift has no shift of its own; a deleted shift is not an error', () => {
    const list = listEvents([doc(), doc({ id: `${DATE}|b`, shiftId: 'gone' })], [{ ...day, shifts: [eve] }], DATE);
    expect(list.map((e) => e.shift)).toEqual([undefined, undefined]);
  });

  it('leaves out past events and orders by date, then by hour', () => {
    const list = listEvents(
      [doc({ id: '2026-12-20|x', date: '2026-12-20', title: 'ג' }), doc({ id: `${DATE}|l`, title: 'ב', from: '20:00' }), doc({ id: `${DATE}|e`, title: 'א', from: '09:00' }), doc({ id: '2026-12-01|o', date: '2026-12-01', title: 'ישן' })],
      [], DATE);
    expect(list.map((e) => e.title)).toEqual(['א', 'ב', 'ג']);
  });

  it('adds and removes the event in the weekly request without touching the rest of it', () => {
    const first = toggleEventRequest(undefined, DATE, 'ev-1', 'gaya', 't1');
    expect(first).toEqual({ id: `${WEEK}|gaya`, weekStart: WEEK, employeeId: 'gaya', shifts: [`${DATE}|ev-1`], at: 't1' });
    const existing: ShiftRequest = { id: `${WEEK}|gaya`, weekStart: WEEK, employeeId: 'gaya', shifts: ['2026-12-18|eve'], note: 'עד 22:00', at: 't0' };
    const added = toggleEventRequest(existing, DATE, 'ev-1', 'gaya', 't1');
    expect(added.shifts).toEqual(['2026-12-18|eve', `${DATE}|ev-1`]);
    expect(added.note).toBe('עד 22:00');
    expect(toggleEventRequest(added, DATE, 'ev-1', 'gaya', 't2').shifts).toEqual(['2026-12-18|eve']);
    expect(askedFor([added], DATE, 'ev-1')).toEqual(['gaya']);
    expect(askedFor([existing], DATE, 'ev-1')).toEqual([]);
  });

  it('adds the shift to a day that follows the regular week, replaces and removes it', () => {
    const added = withShift(undefined, DATE, shift);
    expect(added.shifts.map((s) => s.id)).toEqual(['eve', 'ev-1']);
    expect(withShift(added, DATE, { ...shift, max: 4 }).shifts.find((s) => s.id === 'ev-1')?.max).toBe(4);
    expect(withoutShift(added, 'ev-1')?.shifts.map((s) => s.id)).toEqual(['eve']);
    expect(withoutShift(undefined, 'ev-1')).toBeUndefined();
    // a closed day (Sunday) gets only the event
    expect(withShift(undefined, WEEK, shift).shifts.map((s) => s.id)).toEqual(['ev-1']);
  });

  it('knows who the team sees on the event, and when the draft was not published', () => {
    const w = week([{ employeeId: 'gaya', start: '09:30' }]);
    expect(publishedStaff([w], DATE, 'ev-1').map((s) => s.employeeId)).toEqual(['gaya']);
    expect(publishedStaff([], DATE, 'ev-1')).toEqual([]);
    expect(staffUnpublished([{ employeeId: 'gaya', start: '09:30' }], w.days[0].shifts[0].staff)).toBe(false);
    expect(staffUnpublished([{ employeeId: 'gaya', start: '10:00' }], w.days[0].shifts[0].staff)).toBe(true);
    expect(staffUnpublished([], [])).toBe(false);
  });

  it('flags events that need a crew and do not have all of it', () => {
    const list = listEvents([doc({ shiftId: 'ev-1' }), doc({ id: `${DATE}|b`, title: 'בלי צוות' })], [day], DATE);
    expect(understaffed(list, [week([{ employeeId: 'gaya', start: '09:30' }])], '2026-12-31').map((e) => e.title)).toEqual(['יום הולדת']);
    expect(understaffed(list, [week([{ employeeId: 'gaya', start: '09:30' }, { employeeId: 'ari', start: '09:30' }])], '2026-12-31')).toEqual([]);
    expect(understaffed(list, [], '2026-12-16')).toEqual([]);
  });
});
