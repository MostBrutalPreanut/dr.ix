import type { CafeEvent, PublishedWeek, ShiftAssignment, ShiftDay, ShiftDef, ShiftRequest } from './types';
import { weekStart, weekdayOf } from './dates';
import { byStart, requestKey, templateShifts } from './rota';

/** How far ahead events are shown and planned. */
export const EVENT_WEEKS_AHEAD = 26;

/** An event as the screens show it: the details (when somebody wrote them) and its shift in the schedule (when it has one). */
export interface EventView {
  key: string;
  date: string;
  title: string;
  titleEn?: string;
  from?: string;
  to?: string;
  /** the saved details; missing for an event that exists only as a shift of the schedule */
  doc?: CafeEvent;
  /** the event's own shift; missing when the regular crew of the day handles it */
  shift?: ShiftDef;
}

const startOf = (e: EventView) => e.from ?? e.shift?.defaultStart ?? '';

/**
 * Events from `from` on, soonest first: every saved event, plus the event shifts of the schedule nobody
 * wrote details for yet. A saved event whose shift was deleted from the schedule simply has no shift.
 */
export function listEvents(docs: CafeEvent[], days: ShiftDay[], from: string): EventView[] {
  const shiftOf = (date: string, id?: string) => (id ? days.find((d) => d.date === date)?.shifts.find((s) => s.id === id) : undefined);
  const linked = new Set(docs.filter((e) => e.shiftId).map((e) => requestKey(e.date, e.shiftId!)));
  const saved: EventView[] = docs.map((doc) => {
    const out: EventView = { key: doc.id, date: doc.date, title: doc.title, doc };
    if (doc.titleEn) out.titleEn = doc.titleEn;
    if (doc.from) out.from = doc.from;
    if (doc.to) out.to = doc.to;
    const shift = shiftOf(doc.date, doc.shiftId);
    if (shift) out.shift = shift;
    return out;
  });
  const bare: EventView[] = days.flatMap((d) =>
    d.shifts
      .filter((s) => s.event && !linked.has(requestKey(d.date, s.id)))
      .map((shift) => {
        const out: EventView = { key: requestKey(d.date, shift.id), date: d.date, title: shift.label, shift };
        if (shift.labelEn) out.titleEn = shift.labelEn;
        if (shift.from) out.from = shift.from;
        if (shift.to) out.to = shift.to;
        return out;
      }),
  );
  return [...saved, ...bare]
    .filter((e) => e.date >= from)
    .sort((a, b) => a.date.localeCompare(b.date) || startOf(a).localeCompare(startOf(b)) || a.key.localeCompare(b.key));
}

/** Who works the event according to the schedule the team sees (empty until the week is published). */
export function publishedStaff(weeks: PublishedWeek[], date: string, shiftId: string): { employeeId: string; start: string }[] {
  const week = weeks.find((w) => w.id === weekStart(date));
  return week?.days.find((d) => d.date === date)?.shifts.find((s) => s.id === shiftId)?.staff ?? [];
}

/** Who a manager put on the event in the draft schedule, earliest start first. */
export function draftStaff(assigns: ShiftAssignment[], date: string, shiftId: string): ShiftAssignment[] {
  return assigns.filter((a) => a.date === date && a.shiftId === shiftId).sort(byStart);
}

/** True when the team does not see yet who was put on the event (or still sees somebody who was taken off). */
export function staffUnpublished(draft: Pick<ShiftAssignment, 'employeeId' | 'start'>[], published: { employeeId: string; start: string }[]): boolean {
  const norm = (rows: { employeeId: string; start: string }[]) => rows.map((r) => `${r.employeeId}@${r.start}`).sort().join();
  return norm(draft) !== norm(published);
}

/** The employees who asked to work the event. */
export function askedFor(requests: ShiftRequest[], date: string, shiftId: string): string[] {
  const key = requestKey(date, shiftId);
  return requests.filter((r) => r.weekStart === weekStart(date) && r.shifts.includes(key)).map((r) => r.employeeId);
}

/**
 * A person's request for the event's week with the event added or taken out. The request of a week is one
 * document, so the other shifts they asked for (and their remarks) are kept as they are.
 */
export function toggleEventRequest(existing: ShiftRequest | undefined, date: string, shiftId: string, employeeId: string, at: string): ShiftRequest {
  const week = weekStart(date);
  const key = requestKey(date, shiftId);
  const shifts = existing?.shifts ?? [];
  return {
    ...(existing ?? { id: `${week}|${employeeId}`, weekStart: week, employeeId }),
    shifts: shifts.includes(key) ? shifts.filter((k) => k !== key) : [...shifts, key],
    at,
  };
}

/** The day's document with a shift added or replaced (a day without a document starts from the regular week). */
export function withShift(day: ShiftDay | undefined, date: string, shift: ShiftDef): ShiftDay {
  const base = day ?? { id: date, date, shifts: templateShifts(weekdayOf(date)) };
  const exists = base.shifts.some((s) => s.id === shift.id);
  return { ...base, shifts: exists ? base.shifts.map((s) => (s.id === shift.id ? shift : s)) : [...base.shifts, shift] };
}

/** The day's document without a shift (undefined when the day has no document, so there is nothing to change). */
export function withoutShift(day: ShiftDay | undefined, shiftId: string): ShiftDay | undefined {
  if (!day || !day.shifts.some((s) => s.id === shiftId)) return undefined;
  return { ...day, shifts: day.shifts.filter((s) => s.id !== shiftId) };
}

/** Events that need a crew of their own and, as far as the team can see, do not have all of it yet. */
export function understaffed(events: EventView[], weeks: PublishedWeek[], until: string): EventView[] {
  return events.filter((e) => e.shift && e.date <= until && publishedStaff(weeks, e.date, e.shift.id).length < e.shift.max);
}
