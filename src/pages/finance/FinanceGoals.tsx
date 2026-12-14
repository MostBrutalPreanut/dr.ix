import { useMemo, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { WEEKDAY_NAMES, addDays, businessDate, weekStart, weekdayOf } from '../../lib/dates';
import { DEFAULT_WEIGHTS, dateRange, goalId, goalsOf, monthDays, salesByDay, weightsFromHistory } from '../../lib/finance/calc';
import type { FinGoal, FinSale, FinSettings } from '../../lib/finance/types';
import { useFin } from '../../lib/finance/useFin';
import { t } from '../../lib/i18n';
import { BackToFinance, MonthNav, Progress, ltr, money, pct, shortDate, sourceLabel, useMonthParam } from './common';

const amountOf = (s: string) => Math.round(Number(s.replace(/[,₪\s]/g, '')) * 100) / 100;

/**
 * Sales goals for the month, the weeks and the days, against the register's daily totals.
 * The month goal is split over the days by the weekday weights (Sunday closed = 0).
 */
export default function FinanceGoals() {
  const { canEditFinance } = useAuth();
  const [month, setMonth] = useMonthParam();
  const goals = useFin<FinGoal>('fin_goals');
  const settings = useFin<FinSettings>('fin_settings');
  const sales = useFin<FinSale>('fin_sales', dateRange(`${month}-01`, `${month}-31`));
  const main = settings.items.find((s) => s.id === 'main');
  const weights = main?.weekdayWeights ?? DEFAULT_WEIGHTS;
  const g = useMemo(() => goalsOf(goals.items, weights), [goals.items, weights]);
  const byDay = useMemo(() => salesByDay(sales.items), [sales.items]);
  const notes = useMemo(() => new Map(sales.items.filter((s) => s.note).map((s) => [s.date, s.note!])), [sales.items]);
  const [openDay, setOpenDay] = useState<string | null>(null);

  const days = monthDays(month);
  const weeks = [...new Set(days.map(weekStart))];
  const actual = (list: string[]) => list.reduce((a, d) => a + (byDay.get(d) ?? 0), 0);
  const today = businessDate();

  async function setGoal(period: FinGoal['period'], key: string, value: string) {
    const amount = amountOf(value);
    const id = goalId(period, key);
    if (!value.trim() || !(amount >= 0)) {
      if (goals.items.some((x) => x.id === id)) await goals.remove(id);
      return;
    }
    await goals.save({ id, period, key, amount });
  }

  return (
    <>
      <BackToFinance />
      <h1>{t('🎯 יעדים ומכירות')}</h1>
      <MonthNav month={month} onChange={setMonth} />

      <section className="card">
        <h2>{t('החודש')}</h2>
        <div className="fin-mini">
          <div>
            <span className="muted small-text">{t('מכירות')}</span>
            <strong>{money(actual(days))}</strong>
          </div>
          <div>
            <span className="muted small-text">{t('יעד')}</span>
            <strong>{g.month(month) !== null ? money(g.month(month)!) : '—'}</strong>
          </div>
        </div>
        <Progress value={actual(days)} goal={g.month(month)} />
        {canEditFinance && (
          <GoalInput
            label={t('יעד מכירות לחודש (כולל מע"מ)')}
            value={g.isSet('month', month) ? g.month(month) : null}
            onSave={(v) => setGoal('month', month, v)}
          />
        )}
      </section>

      {weeks.map((sunday) => {
        const wd = Array.from({ length: 7 }, (_, i) => addDays(sunday, i));
        const inMonth = wd.filter((d) => d.startsWith(month));
        return (
          <section key={sunday} className="card">
            <div className="row between">
              <h2>{t('שבוע {range}', { range: ltr(`${shortDate(sunday)}–${shortDate(addDays(sunday, 6))}`) })}</h2>
              <span className="small-text">
                {money(actual(wd))}
                {g.week(sunday) !== null && <span className="muted">{t(' מתוך {goal}', { goal: money(g.week(sunday)!) })}</span>}
              </span>
            </div>
            <Progress value={actual(wd)} goal={g.week(sunday)} />
            <table className="fin-days">
              <tbody>
                {inMonth.map((d) => {
                  const goal = g.day(d);
                  const got = byDay.get(d);
                  const closed = (weights[weekdayOf(d)] ?? 0) === 0 && goal === 0;
                  return (
                    <tr key={d} className={d === today ? 'today' : undefined}>
                      <td>
                        {t(WEEKDAY_NAMES[weekdayOf(d)])} {shortDate(d)}
                        {notes.has(d) && <span className="muted small-text fin-day-note">{notes.get(d)}</span>}
                      </td>
                      <td>{got !== undefined ? money(got) : closed ? <span className="muted">{t('סגור')}</span> : '—'}</td>
                      <td className="muted">{goal ? money(goal) : ''}</td>
                      <td className={got !== undefined && goal ? (got >= goal ? 'pos' : 'neg') : ''}>{got !== undefined && goal ? pct((got / goal) * 100) : ''}</td>
                      {canEditFinance && (
                        <td>
                          <button type="button" className="small" onClick={() => setOpenDay(openDay === d ? null : d)} aria-label={t('עריכת יום')}>✏️</button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {openDay && inMonth.includes(openDay) && (
              <DayEditor
                key={openDay}
                date={openDay}
                sales={sales.items.filter((s) => s.date === openDay)}
                goalSet={g.isSet('day', openDay) ? g.day(openDay) : null}
                onSale={async (v) => {
                  const id = `${openDay}|manual`;
                  if (!v.trim()) {
                    if (sales.items.some((s) => s.id === id)) await sales.remove(id);
                  } else await sales.save({ id, date: openDay, total: amountOf(v), source: 'manual' });
                }}
                onGoal={(v) => setGoal('day', openDay, v)}
                onClose={() => setOpenDay(null)}
              />
            )}
            {canEditFinance && (
              <GoalInput
                label={t('יעד לשבוע (לא חובה - אחרת מחושב מהיעד החודשי)')}
                value={g.isSet('week', sunday) ? g.week(sunday) : null}
                onSave={(v) => setGoal('week', sunday, v)}
              />
            )}
          </section>
        );
      })}

      <Weights weights={weights} edit={canEditFinance} onSave={(w) => settings.save({ ...(main ?? { id: 'main' }), weekdayWeights: w })} />
    </>
  );
}

function GoalInput({ label, value, onSave }: { label: string; value: number | null; onSave(v: string): Promise<void> }) {
  const [text, setText] = useState(value !== null ? String(value) : '');
  const [msg, setMsg] = useState('');
  const changed = text.trim() !== (value !== null ? String(value) : '');
  return (
    <form
      className="form fin-goal-input"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(text).then(() => setMsg(t('נשמר ✓')), () => setMsg(t('השמירה נכשלה - בדקו חיבור ונסו שוב')));
      }}
    >
      <label>
        {label}
        <div className="row">
          <input style={{ flex: 1 }} type="number" inputMode="decimal" min={0} value={text} onChange={(e) => { setText(e.target.value); setMsg(''); }} placeholder={t('אין יעד')} />
          <button type="submit" className="small" disabled={!changed}>{t('שמור')}</button>
        </div>
      </label>
      {msg && <span className="small-text" role="status">{msg}</span>}
    </form>
  );
}

function DayEditor({ date, sales, goalSet, onSale, onGoal, onClose }: {
  date: string;
  sales: FinSale[];
  goalSet: number | null;
  onSale(v: string): Promise<void>;
  onGoal(v: string): Promise<void>;
  onClose(): void;
}) {
  const manual = sales.find((s) => s.source === 'manual');
  const other = sales.filter((s) => s.source !== 'manual');
  const [sale, setSale] = useState(manual ? String(manual.total) : '');
  const [goal, setGoalText] = useState(goalSet !== null ? String(goalSet) : '');
  const [msg, setMsg] = useState('');
  return (
    <form
      className="form fin-day-editor"
      onSubmit={(e) => {
        e.preventDefault();
        Promise.all([onSale(sale), onGoal(goal)]).then(onClose, () => setMsg(t('השמירה נכשלה - בדקו חיבור ונסו שוב')));
      }}
    >
      <strong>{t(WEEKDAY_NAMES[weekdayOf(date)])} {shortDate(date)}</strong>
      {other.map((s) => (
        <p key={s.id} className="muted small-text">
          {t('{source}: {total}', { source: sourceLabel(s.source), total: money(s.total) })}
          {s.iron && ` · ${t('{n} עסקאות · טיפים {tips}', { n: s.iron.transactions, tips: money(s.iron.tips) })}`}
          {s.note && ` · ${s.note}`}
        </p>
      ))}
      <label>
        {t('מכירות היום בקופה (Z, כולל מע"מ)')}
        <input type="number" inputMode="decimal" min={0} value={sale} onChange={(e) => setSale(e.target.value)} />
      </label>
      <label>
        {t('יעד ליום הזה (לא חובה)')}
        <input type="number" inputMode="decimal" min={0} value={goal} onChange={(e) => setGoalText(e.target.value)} placeholder={t('לפי היעד החודשי')} />
      </label>
      <div className="row">
        <button type="submit" className="primary">{t('שמור')}</button>
        <button type="button" onClick={onClose}>{t('ביטול')}</button>
      </div>
      {msg && <p className="error">{msg}</p>}
    </form>
  );
}

/** How the month goal is split over the weekdays. Sunday 0 = closed. */
function Weights({ weights, edit, onSave }: { weights: number[]; edit: boolean; onSave(w: number[]): Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(weights.map(String));
  const [msg, setMsg] = useState('');
  const total = weights.reduce((a, b) => a + b, 0);
  return (
    <section className="card">
      <div className="row between">
        <h2>{t('חלוקת היעד בין ימי השבוע')}</h2>
        <button type="button" className="small" onClick={() => { setOpen((o) => !o); setDraft(weights.map(String)); }}>{open ? t('סגור') : edit ? t('עריכה') : t('הצג')}</button>
      </div>
      {open && (
        <>
          <p className="muted small-text">{t('כמה "שווה" כל יום בשבוע. יום עם 2 מקבל פי שניים מיום עם 1. ראשון 0 = סגור.')}</p>
          <table className="fin-days">
            <tbody>
              {WEEKDAY_NAMES.map((name, i) => (
                <tr key={name}>
                  <td>{t(name)}</td>
                  <td>
                    {edit ? (
                      <input type="number" inputMode="decimal" min={0} step="0.1" value={draft[i]} aria-label={t(name)} onChange={(e) => setDraft(draft.map((x, j) => (j === i ? e.target.value : x)))} />
                    ) : (
                      weights[i]
                    )}
                  </td>
                  <td className="muted">{total ? pct((weights[i] / total) * 100) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {edit && (
            <div className="row">
              <button type="button" className="primary" onClick={() => onSave(draft.map((x) => Math.max(0, Number(x) || 0))).then(() => setMsg(t('נשמר ✓')), () => setMsg(t('השמירה נכשלה - בדקו חיבור ונסו שוב')))}>
                {t('שמור')}
              </button>
              <FromHistory onWeights={(w) => setDraft(w.map(String))} />
              {msg && <span className="small-text">{msg}</span>}
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** Loads every day of sales only when the weights editor is open. */
function FromHistory({ onWeights }: { onWeights(w: number[]): void }) {
  const history = useFin<FinSale>('fin_sales');
  return (
    <button type="button" disabled={history.loading} onClick={() => onWeights(weightsFromHistory(salesByDay(history.items)))}>
      {t('חשב מהמכירות שבעבר')}
    </button>
  );
}
