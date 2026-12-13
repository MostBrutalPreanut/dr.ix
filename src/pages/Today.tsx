import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { idPrefix, useCollection } from '../lib/db';
import { useBusinessDate } from '../lib/useBusinessDate';
import { CARRY_OVER_DAYS, completionId, dueTasks } from '../lib/schedule';
import { WEEKDAY_NAMES, addDays, formatLongDate, formatTime, weekdayOf } from '../lib/dates';
import { AREA_LABEL } from '../lib/types';
import type { Checklist, ChecklistCheck, ChecklistClosure, InventoryItem, InventoryReport, Note, NoteAck, Settings, Task, TaskCompletion } from '../lib/types';
import { isDueOn } from '../lib/inventory';
import { seedChecklists } from '../seed/checklists';
import { seedSettings, seedTasks } from '../seed/tasks';
import { MyShiftCard } from '../components/MyShiftCard';
import { EventsToday } from '../components/EventsToday';
import { NoteComposer } from '../components/NoteComposer';
import { ReservationsSummary } from '../components/Reservations';
import { t, tl } from '../lib/i18n';

export default function Today() {
  const { user, isManager, employees } = useAuth();
  const today = useBusinessDate();
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? '?';

  const notes = useCollection<Note>('notes', undefined, idPrefix(today));
  const acks = useCollection<NoteAck>('noteAcks', undefined, idPrefix(today));
  const checklists = useCollection<Checklist>('checklists', seedChecklists);
  const checks = useCollection<ChecklistCheck>('checks', undefined, idPrefix(today));
  const closures = useCollection<ChecklistClosure>('closures', undefined, idPrefix(today));
  const tasks = useCollection<Task>('tasks', seedTasks);
  const settings = useCollection<Settings>('settings', seedSettings);
  const stockItems = useCollection<InventoryItem>('inventoryItems');
  const stockReports = useCollection<InventoryReport>('inventoryReports', undefined, idPrefix(today));
  const completions = useCollection<TaskCompletion>('taskCompletions', undefined, {
    from: addDays(today, -CARRY_OVER_DAYS),
    to: `${today}~`,
  });

  const [composing, setComposing] = useState(false);
  // "hide" is a personal, per-device choice: the note stays for everyone else
  const hideKey = `drix:hiddenNotes:${user?.id ?? ''}`;
  const [hidden, setHidden] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(hideKey) ?? '[]') as string[];
    } catch {
      return [];
    }
  });
  const [showHidden, setShowHidden] = useState(false);
  function hideNote(id: string, hide: boolean) {
    const next = hide ? [...hidden, id] : hidden.filter((x) => x !== id);
    setHidden(next);
    try {
      localStorage.setItem(hideKey, JSON.stringify(next.slice(-200)));
    } catch {
      /* private mode: hides until reload */
    }
  }
  const [openTask, setOpenTask] = useState<string | null>(null);

  const anchor = settings.items[0]?.biweeklyAnchor ?? today;
  const startDate = settings.items[0]?.startDate ?? today;
  const due = useMemo(
    () => dueTasks(tasks.items, completions.items, today, anchor, startDate),
    [tasks.items, completions.items, today, anchor, startDate],
  );

  const sortedNotes = useMemo(() => {
    const mine = new Set(acks.items.filter((a) => a.employeeId === user?.id).map((a) => a.noteId));
    return [...notes.items].sort((a, b) => {
      const ua = Number(!mine.has(a.id)) , ub = Number(!mine.has(b.id));
      return ub - ua || Number(b.urgent) - Number(a.urgent) || a.createdAt.localeCompare(b.createdAt);
    });
  }, [notes.items, acks.items, user?.id]);

  if (!user) return null;

  async function ackNote(n: Note) {
    await acks.save({
      id: `${today}|${n.id}|${user!.id}`,
      date: today,
      noteId: n.id,
      employeeId: user!.id,
      at: new Date().toISOString(),
    });
  }

  async function toggleTask(taskId: string, dueDate: string, done: boolean) {
    const id = completionId(taskId, dueDate);
    if (done) await completions.remove(id);
    else await completions.save({ id, taskId, dueDate, by: user!.id, at: new Date().toISOString() });
  }

  // the stock table is part of the day's tasks on the days when it has something to check
  const stockDue = stockItems.items.filter((i) => isDueOn(i, weekdayOf(today)));
  const stockDone = stockDue.filter((i) => stockReports.items.some((r) => r.itemId === i.id)).length;
  const stockTask = stockDue.length > 0;
  const stockComplete = stockTask && stockDone === stockDue.length;
  const doneCount = due.filter((d) => d.done).length + (stockComplete ? 1 : 0);
  const taskTotal = due.length + (stockTask ? 1 : 0);

  return (
    <>
      <section className="hello">
        <h1>{t('שלום')}{' '}{user.name} 👋</h1>
        <p className="muted">{formatLongDate(today)}</p>
      </section>

      <section>
        <div className="section-head">
          <h2>{t('📣 הערות למשמרת')}</h2>
          {isManager && (
            <button type="button" className="small" onClick={() => setComposing((c) => !c)}>
              {composing ? t('סגור') : t('+ הערה')}
            </button>
          )}
        </div>
        {composing && <NoteComposer date={today} onDone={() => setComposing(false)} />}
        {sortedNotes.length === 0 && !composing && <p className="muted empty">{t('אין הערות להיום.')}</p>}
        {sortedNotes.filter((n) => hidden.includes(n.id)).length > 0 && (
          <button type="button" className="small" onClick={() => setShowHidden(!showHidden)}>
            {showHidden ? t('הסתר שוב את המוסתרות') : t('הצג {length} הערות מוסתרות', { length: sortedNotes.filter((n) => hidden.includes(n.id)).length })}
          </button>
        )}
        {sortedNotes.filter((n) => showHidden || !hidden.includes(n.id)).map((n) => {
          const seenBy = acks.items.filter((a) => a.noteId === n.id);
          const iSaw = seenBy.some((a) => a.employeeId === user.id);
          const missing = employees.filter((e) => !seenBy.some((a) => a.employeeId === e.id));
          return (
            <article key={n.id} className={`card note${n.urgent ? ' urgent' : ''}${iSaw ? ' seen' : ''}`}>
              <div className="note-meta">
                {n.urgent && <span className="chip red">{t('דחוף')}</span>}
                <span className="chip">{t(AREA_LABEL[n.area])}</span>
                <span className="muted small-text">
                  {nameOf(n.createdBy)} · {formatTime(n.createdAt)}
                </span>
              </div>
              <p className="note-text">{tl(n.text, n.textEn)}</p>
              <div className="note-foot">
                {iSaw ? (
                  <>
                    <span className="ok">{t('✓ ראיתי')}</span>
                    <button type="button" className="small" onClick={() => hideNote(n.id, !hidden.includes(n.id))}>
                      {hidden.includes(n.id) ? t('בטל הסתרה') : t('הסתר')}
                    </button>
                  </>
                ) : (
                  <button type="button" className="primary small" onClick={() => void ackNote(n)}>
                    {t('ראיתי ✓')}
                  </button>
                )}
                {isManager && (
                  <span className="muted small-text" title={missing.map((m) => m.name).join(', ')}>
                    {t('ראו')}{' '}{seenBy.length}/{employees.length}
                    {missing.length > 0 && missing.length <= 4 && t(' · טרם: {p1}', { p1: missing.map((m) => m.name).join(', ') })}
                  </span>
                )}
              </div>
            </article>
          );
        })}
      </section>

      <section>
        <div className="section-head">
          <h2>{t('🧹 משימות להיום')}</h2>
          <span className="muted small-text">
            {doneCount}/{taskTotal}
          </span>
        </div>
        {taskTotal === 0 && <p className="muted empty">{t('אין משימות מיוחדות להיום 🎉')}</p>}
        {stockTask && (
          <Link to="/inventory" className={`card task stock-task${stockComplete ? ' done' : ''}`}>
            <div className="task-row">
              <span className={`check${stockComplete ? ' on' : ''}`} aria-hidden>
                {stockComplete ? '✓' : ''}
              </span>
              <span className="task-title">
                <span>{t('📦 למלא את טבלת המלאי')}</span>
                <span className="chip">{stockDone}/{stockDue.length}</span>
              </span>
              <span className="chev" aria-hidden>{t('←')}</span>
            </div>
          </Link>
        )}
        {due.map(({ task, dueDate, done, late }) => {
          const comp = completions.items.find((c) => c.id === completionId(task.id, dueDate));
          const key = `${dueDate}|${task.id}`;
          const open = openTask === key;
          return (
            <div key={key} className={`card task${done ? ' done' : ''}${late ? ' late' : ''}`}>
              <div className="task-row">
                <button
                  type="button"
                  className={`check${done ? ' on' : ''}`}
                  aria-label={done ? t('בטל סימון') : t('סמן כבוצע')}
                  aria-pressed={done}
                  onClick={() => void toggleTask(task.id, dueDate, done)}
                >
                  {done ? '✓' : ''}
                </button>
                <button type="button" className="task-title" onClick={() => setOpenTask(open ? null : key)}>
                  <span>{tl(task.title, task.titleEn)}</span>
                  {late && <span className="chip red">{t('מיום {day}', { day: t(WEEKDAY_NAMES[weekdayOf(dueDate)]) })}</span>}
                  {task.everyNWeeks === 2 && <span className="chip">{t('אחת לשבועיים')}</span>}
                  {comp && (
                    <span className="muted small-text">
                      {nameOf(comp.by)} · {formatTime(comp.at)}
                    </span>
                  )}
                </button>
                <span className="chev" aria-hidden>{open ? '▴' : '▾'}</span>
              </div>
              {open && (
                <div className="task-detail">
                  {task.description ? (
                    <p>{tl(task.description, task.descriptionEn)}</p>
                  ) : (
                    <p className="muted">{t('עדיין אין הסבר למשימה הזו.')}{isManager && t(' אפשר להוסיף אחד בניהול ← משימות ניקיון.')}</p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </section>

      <MyShiftCard today={today} />

      <EventsToday today={today} />

      <ReservationsSummary date={today} />

      <Link to="/tips" className="card summary-line">
        <span>💰 <strong>{t('טיפים')}</strong>{' '}{t('- הזנת סכום בסוף משמרת')}</span>
        <span className="muted">{t('←')}</span>
      </Link>

      <section>
        <h2>{t('✅ נהלי פתיחה וסגירה')}</h2>
        <div className="grid2">
          {[...checklists.items]
            .sort((a, b) => a.order - b.order)
            .map((c) => {
              const itemIds = new Set(c.groups.flatMap((g) => g.items.map((i) => i.id)));
              const done = checks.items.filter((k) => k.checklistId === c.id && itemIds.has(k.itemId)).length;
              const closed = closures.items.find((x) => x.checklistId === c.id);
              const pct = itemIds.size ? Math.round((done / itemIds.size) * 100) : 0;
              return (
                <Link key={c.id} to={`/checklist/${c.id}`} className={`card tile${closed ? ' closed' : ''}`}>
                  <div className="tile-title">
                    <span className="big-ico">{c.icon}</span> {tl(c.title, c.titleEn)}
                  </div>
                  <div className="bar">
                    <div style={{ width: `${pct}%` }} />
                  </div>
                  <div className="muted small-text">
                    {closed ? t('✓ נסגר ע"י {by} · {at}', { by: nameOf(closed.by), at: formatTime(closed.at) }) : t('{done}/{size} הושלמו', { done, size: itemIds.size })}
                  </div>
                </Link>
              );
            })}
        </div>
      </section>
    </>
  );
}
