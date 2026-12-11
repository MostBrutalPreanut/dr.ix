import type { PublishedDay, PublishedShift, PublishedWeek, ShiftAssignment, ShiftDay, ShiftDef } from './types';
import { WEEKDAY_NAMES, addDays, weekdayOf } from './dates';
import { tn } from './i18n';

/** Largest "planned people" number offered for a shift. It is only a target: more people can always be added. */
export const MAX_STAFF = 8;

/** Keeps the order a manager added people in; older rows without it fall back to start time, then name. */
export const byOrder = (a: Pick<ShiftAssignment, 'order' | 'start' | 'employeeId'>, b: Pick<ShiftAssignment, 'order' | 'start' | 'employeeId'>) =>
  (a.order ?? 0) - (b.order ?? 0) || a.start.localeCompare(b.start) || a.employeeId.localeCompare(b.employeeId);

/** How the team sees a shift: whoever starts earlier comes first; same start time keeps the order people were added in. */
export const byStart = (a: Pick<ShiftAssignment, 'order' | 'start' | 'employeeId'>, b: Pick<ShiftAssignment, 'order' | 'start' | 'employeeId'>) =>
  a.start.localeCompare(b.start) || byOrder(a, b);

const EVENING: ShiftDef = { id: 'eve', label: tn('ערב'), from: '17:30', to: '00:00', defaultStart: '17:00', max: MAX_STAFF };
const SAT_NOON: ShiftDef = { id: 'noon', label: tn('צהריים'), from: '11:00', to: '17:00', defaultStart: '11:00', max: MAX_STAFF };
const SAT_EVENING: ShiftDef = { ...EVENING, from: '17:00' };

/** The regular week: Sunday closed, Monday-Friday one evening shift, Saturday noon + evening. */
export function templateShifts(weekday: number): ShiftDef[] {
  if (weekday === 0) return [];
  if (weekday === 6) return [{ ...SAT_NOON }, { ...SAT_EVENING }];
  return [{ ...EVENING }];
}

/** Start times offered as quick choices. */
export const START_CHOICES = ['11:00', '16:30', '17:00', '17:30', '19:00', '20:00'];

/** Morning / noon shifts first, then evening, then late events: ordered by when the shift opens. */
export function sortShifts<T extends Pick<ShiftDef, 'from' | 'defaultStart'>>(shifts: T[]): T[] {
  const key = (s: T) => s.from ?? s.defaultStart;
  return [...shifts].sort((a, b) => key(a).localeCompare(key(b)));
}

/** Published weeks saved before the shifts / workers were ordered still read in the right order. */
export const orderedDays = (days: PublishedDay[]): PublishedDay[] =>
  days.map((d) => ({ ...d, shifts: sortShifts(d.shifts).map((s) => ({ ...s, staff: [...s.staff].sort((a, b) => a.start.localeCompare(b.start)) })) }));

export function effectiveShifts(date: string, day?: Pick<ShiftDay, 'shifts'>): ShiftDef[] {
  return sortShifts(day ? day.shifts : templateShifts(weekdayOf(date)));
}

export function weekDates(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

export const requestKey = (date: string, shiftId: string) => `${date}|${shiftId}`;
export const assignmentId = (date: string, shiftId: string, employeeId: string) => `${date}|${shiftId}|${employeeId}`;

/** The week as the team will see it (draft assignments of shifts that still exist; shifts and workers ordered by start time). */
export function buildWeek(weekStart: string, days: ShiftDay[], assignments: ShiftAssignment[], isEmployee: (id: string) => boolean = () => true): PublishedDay[] {
  return weekDates(weekStart).map((date) => {
    const day = days.find((d) => d.date === date);
    const shifts: PublishedShift[] = effectiveShifts(date, day).map((s) => ({
      ...s,
      staff: assignments
        .filter((a) => a.date === date && a.shiftId === s.id && isEmployee(a.employeeId))
        .sort(byStart)
        .map((a) => ({ employeeId: a.employeeId, start: a.start })),
    }));
    const out: PublishedDay = { date, shifts };
    if (day?.note) out.note = day.note;
    if (day?.noteEn) out.noteEn = day.noteEn;
    return out;
  });
}

/** True when the draft differs from what was published (published timestamps are ignored). */
export function hasUnpublishedChanges(published: PublishedDay[] | undefined, draft: PublishedDay[]): boolean {
  return !published || JSON.stringify(published) !== JSON.stringify(draft);
}

/** The shifts a person works on one day of a published week. */
export function myShifts(days: PublishedDay[], date: string, employeeId: string): { shift: PublishedShift; start: string }[] {
  const day = days.find((d) => d.date === date);
  if (!day) return [];
  return day.shifts.flatMap((shift) => {
    const mine = shift.staff.find((s) => s.employeeId === employeeId);
    return mine ? [{ shift, start: mine.start }] : [];
  });
}

/** "17:30–00:00" / "מ-11:00" style hours; empty when nothing is set. */
export function hoursOf(s: Pick<ShiftDef, 'from' | 'to'>): string {
  if (s.from && s.to) return `${s.from}–${s.to}`;
  return s.from ?? s.to ?? '';
}

export const isTime = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** "20.9" */
export const shortDate = (date: string) => `${Number(date.slice(8))}.${Number(date.slice(5, 7))}`;

/**
 * Heading of a day in the export: "שני 20.9 צביעת מיניאטורות" (weekday, date, then the names of the
 * day's events and its note). Always Hebrew - the export is for the team's WhatsApp, whatever the app language is.
 */
export function dayHeading(d: PublishedDay): string {
  const parts = [...d.shifts.filter((s) => s.event).map((s) => s.label), ...(d.note ? [d.note] : [])];
  return [WEEKDAY_NAMES[weekdayOf(d.date)], shortDate(d.date), ...new Set(parts)].join(' ');
}

/** Days that appear in the export: closed days without an event or note are left out. */
export const exportDays = (days: PublishedDay[]): PublishedDay[] => days.filter((d) => d.shifts.length > 0 || d.note);

/** Plain text of a published week for WhatsApp (Hebrew only, chronological). */
export function weekText(days: PublishedDay[], nameOf: (id: string) => string): string {
  const lines: string[] = [];
  for (const d of exportDays(days)) {
    lines.push(`*${dayHeading(d)}*`);
    for (const s of d.shifts) {
      lines.push(`${s.label}${hoursOf(s) ? ` ${hoursOf(s)}` : ''}`);
      if (s.staff.length === 0) lines.push('-');
      for (const w of s.staff) lines.push(`• ${nameOf(w.employeeId)} ${w.start}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

// ---------- prep ("הכנות") ----------
// Prep work has no hours and is not part of the team's schedule: it is saved as draft assignments with this
// shift id (a shift no day has, so it never reaches the published week) and sent on its own to whoever it concerns.

export const PREP_ID = 'prep';
/** Days prep is usually done on (Sunday, Monday, Wednesday); another day can be added for a week. */
export const PREP_WEEKDAYS = [0, 1, 3];
/** The people who do prep (Elad, Midori, Nadin), by employee id. */
export const PREP_PEOPLE = ['elad', 'midori', 'nadin'];
export const isPrep = (a: Pick<ShiftAssignment, 'shiftId'>) => a.shiftId === PREP_ID;

export interface PrepDay {
  date: string;
  staff: string[];
}

/** Who does prep on each day of the week (any day, also a closed one), in the order they were added. */
export function prepWeek(weekStart: string, assignments: ShiftAssignment[], isEmployee: (id: string) => boolean = () => true): PrepDay[] {
  return weekDates(weekStart).map((date) => ({
    date,
    staff: assignments.filter((a) => a.date === date && isPrep(a) && isEmployee(a.employeeId)).sort(byOrder).map((a) => a.employeeId),
  }));
}

/** The prep days as week days with one hour-less "הכנות" shift, so they can be drawn like the schedule. Empty days are left out. */
export const prepAsDays = (days: PrepDay[]): PublishedDay[] =>
  days
    .filter((d) => d.staff.length > 0)
    .map((d) => ({ date: d.date, shifts: [{ id: PREP_ID, label: 'הכנות', defaultStart: '', max: MAX_STAFF, staff: d.staff.map((employeeId) => ({ employeeId, start: '' })) }] }));

/** Plain text of the week's prep for WhatsApp (Hebrew only). */
export function prepText(days: PrepDay[], nameOf: (id: string) => string): string {
  const lines = ['*הכנות*', ''];
  for (const d of days.filter((x) => x.staff.length > 0)) {
    lines.push(`*${WEEKDAY_NAMES[weekdayOf(d.date)]} ${shortDate(d.date)}*`);
    for (const id of d.staff) lines.push(`• ${nameOf(id)}`);
    lines.push('');
  }
  return lines.join('\n').trim();
}

/** One shift of a published day, as a line of the schedule history (the PDF export). */
export interface HistoryRow {
  date: string;
  shift: PublishedShift;
}

/**
 * Every shift of every published week up to `upTo` (inclusive), oldest first: the history of the schedule
 * since the app went into use. Closed days are left out; workers are ordered by start time.
 */
export function scheduleHistory(weeks: Pick<PublishedWeek, 'days'>[], upTo: string): HistoryRow[] {
  return orderedDays(weeks.flatMap((w) => w.days))
    .filter((d) => d.date <= upTo)
    .sort((a, b) => a.date.localeCompare(b.date))
    .flatMap((d) => d.shifts.map((shift) => ({ date: d.date, shift })));
}
