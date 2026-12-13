import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { backend, newId, useCollection } from '../lib/db';
import { addDays, formatLongDate, weekStart } from '../lib/dates';
import { useBusinessDate } from '../lib/useBusinessDate';
import { MAX_STAFF, assignmentId, isTime } from '../lib/rota';
import { EVENT_WEEKS_AHEAD, askedFor, draftStaff, listEvents, publishedStaff, staffUnpublished, toggleEventRequest, withShift, withoutShift } from '../lib/events';
import type { EventView } from '../lib/events';
import type { CafeEvent, PublishedWeek, ShiftAssignment, ShiftDay, ShiftDef, ShiftRequest } from '../lib/types';
import { Hours } from '../components/ShiftBits';
import { suggestEn, t, tl } from '../lib/i18n';

/** Events closer than this open by themselves (the others open with a tap). */
const OPEN_DAYS = 7;

interface Draft {
  items: ShiftAssignment[];
  save(a: ShiftAssignment): Promise<void>;
  remove(id: string): Promise<void>;
}

/**
 * Special events: everybody reads what to prepare and asks to work the ones that need a crew of their own;
 * managers add and edit events and put people on them (the schedule editor publishes it to the team).
 */
export default function EventsPage() {
  const { isManager } = useAuth();
  return isManager ? <ManagerEvents /> : <EventsScreen />;
}

/** The draft schedule is for managers only, so it is loaded only for them. */
function ManagerEvents() {
  const today = useBusinessDate();
  const draft = useCollection<ShiftAssignment>('shiftAssign', undefined, { from: today, to: `${addDays(today, 7 * EVENT_WEEKS_AHEAD)}~` });
  return <EventsScreen draft={draft} />;
}

function EventsScreen({ draft }: { draft?: Draft }) {
  const { user, isManager } = useAuth();
  const today = useBusinessDate();
  const max = addDays(today, 7 * EVENT_WEEKS_AHEAD);
  const events = useCollection<CafeEvent>('events', undefined, { from: today, to: `${max}~` });
  const days = useCollection<ShiftDay>('shiftDays', undefined, { from: today, to: max });
  const published = useCollection<PublishedWeek>('schedulePublished', undefined, { from: weekStart(today), to: max });
  const requests = useCollection<ShiftRequest>('shiftRequests', undefined, { from: weekStart(today), to: `${max}~` });
  const [editing, setEditing] = useState<EventView | 'new' | null>(null);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');

  const list = useMemo(() => listEvents(events.items, days.items, today), [events.items, days.items, today]);
  if (!user) return null;

  async function guard(action: () => Promise<void>): Promise<boolean> {
    try {
      await action();
      setError('');
      return true;
    } catch {
      setError(t('השמירה נכשלה - בדקו חיבור ונסו שוב'));
      return false;
    }
  }

  const dayOf = (date: string) => days.items.find((d) => d.date === date);

  /** Takes the event's shift out of the schedule, with whoever was already put on it in the draft. */
  async function removeShift(date: string, shiftId: string) {
    const next = withoutShift(dayOf(date), shiftId);
    if (next) await days.save(next);
    const prefix = `${assignmentId(date, shiftId, '')}`;
    const rows = await backend.list('shiftAssign', { from: prefix, to: `${prefix}~` });
    await Promise.all(rows.map((a) => backend.remove('shiftAssign', a.id)));
  }

  async function saveEvent(f: FormValues, prev?: EventView) {
    const moved = Boolean(prev && prev.date !== f.date);
    let shiftId = prev?.shift?.id;
    if (prev?.shift && (!f.needsStaff || moved)) {
      await removeShift(prev.date, prev.shift.id);
      shiftId = undefined;
    }
    if (f.needsStaff) {
      shiftId = shiftId ?? `ev-${newId().slice(0, 8)}`;
      const shift: ShiftDef = { id: shiftId, label: f.title, defaultStart: f.start, max: f.max, event: true };
      if (f.titleEn) shift.labelEn = f.titleEn;
      if (f.from) shift.from = f.from;
      if (f.to) shift.to = f.to;
      await days.save(withShift(dayOf(f.date), f.date, shift));
    }
    const now = new Date().toISOString();
    const old = prev?.doc;
    const doc: CafeEvent = {
      id: old && !moved ? old.id : `${f.date}|${newId().slice(0, 8)}`,
      date: f.date,
      title: f.title,
      createdBy: old?.createdBy ?? user!.id,
      createdAt: old?.createdAt ?? now,
    };
    if (old) doc.updatedAt = now;
    if (f.titleEn) doc.titleEn = f.titleEn;
    if (f.from) doc.from = f.from;
    if (f.to) doc.to = f.to;
    if (f.guests > 0) doc.guests = f.guests;
    if (f.place) doc.place = f.place;
    if (f.contact) doc.contact = f.contact;
    if (f.requests) doc.requests = f.requests;
    if (f.food) doc.food = f.food;
    if (f.details) doc.details = f.details;
    if (shiftId) doc.shiftId = shiftId;
    if (old && moved) await events.remove(old.id);
    await events.save(doc);
  }

  async function removeEvent(e: EventView) {
    if (e.shift) await removeShift(e.date, e.shift.id);
    if (e.doc) await events.remove(e.doc.id);
  }

  const myRequest = (date: string) => requests.items.find((r) => r.employeeId === user.id && r.weekStart === weekStart(date));
  const loading = events.loading || days.loading;

  return (
    <>
      <Link to="/schedule" className="back">{t('← סידור עבודה')}</Link>
      <div className="section-head">
        <h1>{t('🎉 אירועים')}</h1>
        {isManager && editing === null && (
          <button type="button" className="primary small" onClick={() => setEditing('new')}>{t('+ אירוע חדש')}</button>
        )}
      </div>
      <p className="muted">{t('כל מה שצריך לדעת כדי להתכונן לאירועים הקרובים: שעות, כמות אורחים, בקשות מיוחדות והזמנת האוכל.')}</p>
      {error && <p className="banner-warn" role="alert">{error}</p>}
      {events.error && /forbidden/i.test(events.error) && (
        <p className="banner-warn" role="alert">{t('השרת עדיין לא מכיר את האירועים: צריך להריץ שוב את gateway.sql ב-Supabase.')}</p>
      )}

      {editing === 'new' && (
        <EventForm today={today} onCancel={() => setEditing(null)} onSave={async (f) => { if (await guard(() => saveEvent(f))) setEditing(null); }} />
      )}

      {!loading && list.length === 0 && editing === null && <p className="muted empty">{t('אין אירועים קרובים.')}</p>}

      {list.map((e) => {
        if (editing !== null && editing !== 'new' && editing.key === e.key) {
          return (
            <EventForm
              key={e.key}
              today={today}
              event={e}
              onCancel={() => setEditing(null)}
              onSave={async (f) => { if (await guard(() => saveEvent(f, e))) setEditing(null); }}
            />
          );
        }
        const open = toggled[e.key] ?? e.date <= addDays(today, OPEN_DAYS);
        return (
          <EventCard
            key={e.key}
            event={e}
            today={today}
            open={open}
            onToggle={() => setToggled({ ...toggled, [e.key]: !open })}
            published={e.shift ? publishedStaff(published.items, e.date, e.shift.id) : []}
            asked={e.shift ? askedFor(requests.items, e.date, e.shift.id) : []}
            draft={draft}
            onAsk={() => void guard(() => requests.save(toggleEventRequest(myRequest(e.date), e.date, e.shift!.id, user.id, new Date().toISOString())))}
            onAssign={(employeeId) => void guard(async () => {
              const id = assignmentId(e.date, e.shift!.id, employeeId);
              if (draft!.items.some((a) => a.id === id)) await draft!.remove(id);
              else await draft!.save({ id, date: e.date, shiftId: e.shift!.id, employeeId, start: e.shift!.defaultStart, order: Date.now() });
            })}
            onEdit={() => setEditing(e)}
            onRemove={() => { if (confirm(t('למחוק את האירוע "{title}"?', { title: e.title }))) void guard(() => removeEvent(e)); }}
          />
        );
      })}
    </>
  );
}

function EventCard({ event: e, today, open, onToggle, published, asked, draft, onAsk, onAssign, onEdit, onRemove }: {
  event: EventView;
  today: string;
  open: boolean;
  onToggle(): void;
  published: { employeeId: string; start: string }[];
  asked: string[];
  draft?: Draft;
  onAsk(): void;
  onAssign(employeeId: string): void;
  onEdit(): void;
  onRemove(): void;
}) {
  const { user, isManager, employees } = useAuth();
  const nameOf = (id: string) => employees.find((x) => x.id === id)?.name ?? '?';
  const doc = e.doc;
  const shift = e.shift;
  const mine = published.find((w) => w.employeeId === user!.id);
  const iAsked = asked.includes(user!.id);
  const drafted = shift && draft ? draftStaff(draft.items, e.date, shift.id).filter((a) => employees.some((x) => x.id === a.employeeId)) : [];
  const count = draft ? drafted.length : published.length;
  const people = [...employees].sort((a, b) => Number(asked.includes(b.id)) - Number(asked.includes(a.id)) || a.name.localeCompare(b.name, 'he'));

  return (
    <article className={`card event-card${e.date === today ? ' today' : ''}${mine ? ' mine' : ''}`}>
      <button type="button" className="event-head" aria-expanded={open} onClick={onToggle}>
        <span className="event-title">
          <strong>🎉 {tl(e.title, e.titleEn)}</strong>
          <span className="muted small-text block">
            {formatLongDate(e.date)}
            {(e.from || e.to) && <> · <Hours shift={e} /></>}
            {doc?.guests ? <> · {t('{n} אורחים', { n: doc.guests })}</> : null}
          </span>
          <span className="chips">
            {e.date === today && <span className="chip">{t('היום')}</span>}
            {e.date === addDays(today, 1) && <span className="chip">{t('מחר')}</span>}
            {shift && <span className={`chip${count < shift.max ? ' red' : ''}`}>👥 <bdi dir="ltr">{count}/{shift.max}</bdi></span>}
            {mine && <span className="chip">{t('✓ את/ה בצוות')}</span>}
            {!mine && iAsked && <span className="chip">{t('🙋 ביקשת לעבוד')}</span>}
          </span>
        </span>
        <span className="chev" aria-hidden>{open ? '▴' : '▾'}</span>
      </button>

      {open && (
        <div className="event-body">
          {!doc && <p className="muted small-text">{t('עדיין לא נכתבו פרטים לאירוע הזה.')}</p>}
          {doc?.place && <Field label={t('📍 מיקום')} text={doc.place} />}
          {doc?.contact && <Field label={t('📞 איש קשר')} text={doc.contact} />}
          {doc?.requests && <Field label={t('⭐ בקשות מיוחדות')} text={doc.requests} />}
          {doc?.food && <Field label={t('🍕 הזמנת אוכל ושתייה')} text={doc.food} />}
          {doc?.details && <Field label={t('📝 פרטים נוספים')} text={doc.details} />}

          <div className="shift-block">
            {!shift && <p className="muted small-text">{t('בלי שיבוץ מיוחד: הצוות הרגיל של המשמרת מטפל באירוע.')}</p>}
            {shift && (
              <>
                <div className="row between">
                  <strong>{t('👥 צוות האירוע')}</strong>
                  <span className="muted small-text">{t('התחלת עובד')} <bdi dir="ltr">{shift.defaultStart}</bdi> · {t('צריך {n}', { n: shift.max })}</span>
                </div>

                {!draft && published.length === 0 && <p className="muted small-text">{t('עדיין לא שובצו עובדים')}</p>}
                {!draft && published.map((w) => (
                  <div key={w.employeeId} className={`staff-line${w.employeeId === user!.id ? ' me' : ''}`}>
                    <span>{nameOf(w.employeeId)}</span>
                    <bdi dir="ltr" className="start-time">{w.start}</bdi>
                  </div>
                ))}

                {draft && (
                  <>
                    <p className="muted small-text">{t('לוחצים על שם כדי לשבץ או להסיר. 🙋 = ביקש/ה לעבוד באירוע.')}</p>
                    <div className="chips">
                      {people.map((p) => {
                        const row = drafted.find((a) => a.employeeId === p.id);
                        return (
                          <button key={p.id} type="button" className={`chip pick${row ? ' on' : ''}${asked.includes(p.id) ? ' asked' : ''}`} aria-pressed={Boolean(row)} onClick={() => onAssign(p.id)}>
                            {row ? '✓ ' : ''}{asked.includes(p.id) ? '🙋 ' : ''}{p.name}{row ? <> <bdi dir="ltr">{row.start}</bdi></> : null}
                          </button>
                        );
                      })}
                    </div>
                    {count < shift.max && <p className="event-missing">{t('חסרים עובדים: שובצו {count} מתוך {max}', { count, max: shift.max })}</p>}
                    {staffUnpublished(drafted, published) ? (
                      <p className="banner-warn">
                        {t('השיבוץ לאירוע עדיין לא פורסם לצוות.')}{' '}
                        <Link to={`/admin/schedule?week=${weekStart(e.date)}`}>{t('לפרסום בעורך הסידור')}</Link>
                      </p>
                    ) : drafted.length > 0 && <p className="ok small-text">{t('✓ השיבוץ פורסם לצוות')}</p>}
                  </>
                )}

                {!mine && (
                  <button type="button" className={`chip pick shift-pick event${iAsked ? ' on' : ''}`} aria-pressed={iAsked} onClick={onAsk}>
                    {iAsked ? t('✓ ביקשת לעבוד באירוע (לחיצה מבטלת)') : t('🙋 אני רוצה לעבוד באירוע')}
                  </button>
                )}
                {mine && <p className="ok small-text">{t('✓ שובצת לאירוע')} · {t('התחלה')} <bdi dir="ltr">{mine.start}</bdi></p>}
              </>
            )}
          </div>

          {isManager && (
            <div className="row event-actions">
              <button type="button" className="small" onClick={onEdit}>{doc ? t('✏️ עריכה') : t('✏️ הוספת פרטים')}</button>
              <button type="button" className="small danger" onClick={onRemove}>{t('מחק')}</button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function Field({ label, text }: { label: string; text: string }) {
  return (
    <div className="event-field">
      <span className="label">{label}</span>
      <p className="note-text">{text}</p>
    </div>
  );
}

interface FormValues {
  date: string;
  title: string;
  titleEn: string;
  from: string;
  to: string;
  guests: number;
  place: string;
  contact: string;
  requests: string;
  food: string;
  details: string;
  needsStaff: boolean;
  start: string;
  max: number;
}

function EventForm({ today, event, onSave, onCancel }: { today: string; event?: EventView; onSave(f: FormValues): Promise<void>; onCancel(): void }) {
  const doc = event?.doc;
  const [f, setF] = useState<FormValues>({
    date: event?.date ?? '',
    title: event?.title ?? '',
    titleEn: event?.titleEn ?? '',
    from: event ? event.from ?? '' : '19:00',
    to: event ? event.to ?? '' : '23:00',
    guests: doc?.guests ?? 0,
    place: doc?.place ?? '',
    contact: doc?.contact ?? '',
    requests: doc?.requests ?? '',
    food: doc?.food ?? '',
    details: doc?.details ?? '',
    needsStaff: Boolean(event?.shift),
    start: event?.shift?.defaultStart ?? '18:30',
    max: event?.shift?.max ?? 2,
  });
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof FormValues>(k: K, v: FormValues[K]) => setF((cur) => ({ ...cur, [k]: v }));
  const ok = f.date >= today && f.title.trim() !== '' && (!f.needsStaff || isTime(f.start));
  const hint = suggestEn(f.title.trim());

  return (
    <form
      className="card form event-form"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (!ok || busy) return;
        setBusy(true);
        void onSave({
          ...f,
          title: f.title.trim(),
          titleEn: f.titleEn.trim(),
          place: f.place.trim(),
          contact: f.contact.trim(),
          requests: f.requests.trim(),
          food: f.food.trim(),
          details: f.details.trim(),
        }).finally(() => setBusy(false));
      }}
    >
      <h3>{event ? t('עריכת אירוע') : t('אירוע חדש')}</h3>
      <label>{t('שם האירוע')}<input value={f.title} maxLength={80} placeholder={t('למשל: יום הולדת לנועה, ערב חברה, טורניר קטאן')} onChange={(e) => set('title', e.target.value)} /></label>
      <label>{t('שם האירוע באנגלית (לא חובה)')}<input dir="ltr" value={f.titleEn} maxLength={80} placeholder={hint} onChange={(e) => set('titleEn', e.target.value)} /></label>
      <label>{t('תאריך')}<input type="date" min={today} value={f.date} onChange={(e) => set('date', e.target.value)} /></label>
      <div className="row">
        <label>{t('שעת התחלה')}<input type="time" value={f.from} onChange={(e) => set('from', e.target.value)} /></label>
        <label>{t('שעת סיום')}<input type="time" value={f.to} onChange={(e) => set('to', e.target.value)} /></label>
        <label>{t('כמה אורחים')}<input type="number" inputMode="numeric" min={0} max={500} className="age" value={f.guests || ''} onChange={(e) => set('guests', Math.max(0, Math.floor(Number(e.target.value) || 0)))} /></label>
      </div>
      <label>{t('מיקום (לא חובה)')}<input value={f.place} maxLength={120} placeholder={t('למשל: החדר הפרטי, כל המקום, שולחנות 4-6')} onChange={(e) => set('place', e.target.value)} /></label>
      <label>{t('איש קשר (שם וטלפון, לא חובה)')}<input value={f.contact} maxLength={120} onChange={(e) => set('contact', e.target.value)} /></label>
      <label>{t('בקשות מיוחדות')}<textarea rows={3} value={f.requests} placeholder={t('למשל: עוגה שהם מביאים, אלרגיה לאגוזים, משחקים מסוימים, קישוטים')} onChange={(e) => set('requests', e.target.value)} /></label>
      <label>{t('הזמנת אוכל ושתייה')}<textarea rows={4} value={f.food} placeholder={t('שורה לכל פריט, למשל: 6 פיצות מרגריטה')} onChange={(e) => set('food', e.target.value)} /></label>
      <label>{t('פרטים נוספים')}<textarea rows={3} value={f.details} placeholder={t('למשל: מקדמה שולמה, מגיעים רבע שעה לפני, מי מדריך את המשחקים')} onChange={(e) => set('details', e.target.value)} /></label>

      <label className="check">
        <input type="checkbox" checked={f.needsStaff} onChange={(e) => set('needsStaff', e.target.checked)} />
        <span>{t('צריך צוות מיוחד לאירוע (למשל מחוץ לשעות הפעילות הרגילות)')}</span>
      </label>
      {f.needsStaff && (
        <>
          <p className="muted small-text">{t('האירוע יופיע בסידור כמשמרת נוספת: העובדים מבקשים לעבוד בו, ומנהל משבץ ומפרסם.')}</p>
          <div className="row">
            <label>{t('התחלת עובד')}<input type="time" value={f.start} onChange={(e) => set('start', e.target.value)} /></label>
            <label>{t('כמה עובדים צריך')}
              <select value={f.max} onChange={(e) => set('max', Number(e.target.value))}>
                {Array.from({ length: MAX_STAFF }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          </div>
        </>
      )}
      {event?.shift && !f.needsStaff && <p className="banner-warn">{t('שימו לב: המשמרת של האירוע תימחק מהסידור, יחד עם מי ששובץ אליה.')}</p>}
      {event?.shift && f.needsStaff && f.date !== event.date && <p className="banner-warn">{t('שימו לב: שינוי התאריך מוחק את השיבוץ הקיים לאירוע, וצריך לשבץ מחדש.')}</p>}

      <div className="row">
        <button type="submit" className="primary" disabled={!ok || busy}>{t('שמור')}</button>
        <button type="button" onClick={onCancel}>{t('ביטול')}</button>
      </div>
    </form>
  );
}
