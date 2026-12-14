import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { addDays, businessDate, weekStart } from '../../lib/dates';
import { financeApi } from '../../lib/finance/api';
import { DEFAULT_WEIGHTS, dateRange, goalsOf, hasCosts, ironTotals, monthDays, periodSummary, salesByDay } from '../../lib/finance/calc';
import type { PeriodSummary } from '../../lib/finance/calc';
import type { FinGoal, FinSale, FinSettings, FinTx } from '../../lib/finance/types';
import { useFin } from '../../lib/finance/useFin';
import { t, tn } from '../../lib/i18n';
import { ChangeFinancePin } from './FinanceGate';
import { MonthNav, Progress, accountLabel, money, monthLabel, pct, shortMonth, useMonthParam } from './common';

const TILES = [
  ['/finance/tx', '🧾', tn('הכנסות והוצאות'), tn('כל השורות של החודש, והוספת הוצאה או הכנסה'), false],
  ['/finance/goals', '🎯', tn('יעדים ומכירות'), tn('יעד חודשי, שבועי ויומי מול המכירות בפועל'), false],
  ['/finance/recipes', '🧮', tn('מחשבון מנות'), tn('עלות מנה או משקה, אחוז עלות ומחיר מומלץ'), false],
  ['/finance/products', '🥫', tn('מוצרים ומחירים'), tn('מחירי הספקים מהחשבוניות, וכל כמה זמן מזמינים'), false],
  ['/finance/links', '🔗', tn('מוצרי הקופה ומנות'), tn('חיבור שמות המוצרים בקופה למנות, בשביל הרווח הגולמי'), false],
  ['/finance/report', '📄', tn('דוח שבועי / חודשי'), tn('סיכום להדפסה או לשמירה כ-PDF'), false],
  ['/finance/import', '📥', tn('ייבוא נתונים'), tn('כרטסת מרואה החשבון, מכירות יומיות, מחירי מוצרים'), true],
  ['/finance/access', '👥', tn('הרשאות כספים'), tn('מי רואה, מי עורך, איפוס קוד כספים'), true],
] as const;

/** The finance home: this month (or year) in numbers, and the ways in. */
export default function FinanceHome() {
  const { canEditFinance } = useAuth();
  const [month, setMonth] = useMonthParam();
  const [view, setView] = useState<'month' | 'year'>('month');
  const [pinOpen, setPinOpen] = useState(false);
  const year = month.slice(0, 4);
  const tx = useFin<FinTx>('fin_tx', dateRange(`${year}-01-01`, `${year}-12-31`));
  const sales = useFin<FinSale>('fin_sales', dateRange(`${year}-01-01`, `${year}-12-31`));
  const goals = useFin<FinGoal>('fin_goals');
  const settings = useFin<FinSettings>('fin_settings');

  const days = useMemo(() => salesByDay(sales.items), [sales.items]);
  const weights = settings.items.find((s) => s.id === 'main')?.weekdayWeights ?? DEFAULT_WEIGHTS;
  const g = useMemo(() => goalsOf(goals.items, weights), [goals.items, weights]);
  const monthSum = useMemo(() => periodSummary(tx.items, days, `${month}-01`, `${month}-31`), [tx.items, days, month]);
  const yearSum = useMemo(() => periodSummary(tx.items, days, `${year}-01-01`, `${year}-12-31`), [tx.items, days, year]);

  const today = businessDate();
  const salesOf = (list: string[]) => list.reduce((a, d) => a + (days.get(d) ?? 0), 0);
  const mDays = monthDays(month);
  const monthSales = salesOf(mDays);
  const isNow = today.startsWith(month);
  const wk = weekStart(today);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(wk, i));
  const loading = tx.loading || sales.loading;

  return (
    <>
      <div className="section-head">
        <h1>{t('💰 כספים')}</h1>
        <button type="button" className="small" onClick={() => void financeApi.lock()}>{t('🔒 נעל')}</button>
      </div>
      {(tx.error || sales.error) && <p className="error">{t('יש בעיה בטעינת נתוני הכספים. נסו לרענן.')}</p>}

      <div className="seg" role="group">
        <button type="button" className={view === 'month' ? 'on' : ''} onClick={() => setView('month')}>{t('חודש')}</button>
        <button type="button" className={view === 'year' ? 'on' : ''} onClick={() => setView('year')}>{t('שנה')}</button>
      </div>

      {view === 'month' ? (
        <>
          <MonthNav month={month} onChange={setMonth} />
          <section className="card">
            <h2>{t('🛒 מכירות בקופה')}</h2>
            <p className="big-number">{money(monthSales)}</p>
            {g.month(month) !== null && (
              <>
                <p className="muted small-text">{t('יעד החודש: {goal}', { goal: money(g.month(month)!) })}</p>
                <Progress value={monthSales} goal={g.month(month)} />
              </>
            )}
            {isNow && (
              <div className="fin-mini">
                <div>
                  <span className="muted small-text">{t('היום')}</span>
                  <strong>{money(days.get(today) ?? 0)}</strong>
                  {g.day(today) !== null && <span className="muted small-text">{t('מתוך {goal}', { goal: money(g.day(today)!) })}</span>}
                </div>
                <div>
                  <span className="muted small-text">{t('השבוע')}</span>
                  <strong>{money(salesOf(weekDays))}</strong>
                  {g.week(wk) !== null && <span className="muted small-text">{t('מתוך {goal}', { goal: money(g.week(wk)!) })}</span>}
                </div>
              </div>
            )}
            <IronDetails sales={sales.items} month={month} />
            {monthSales === 0 && !loading && (
              <p className="muted small-text">{t('עדיין אין מכירות יומיות לחודש הזה. מייבאים את הסיכום היומי של IRON במסך "ייבוא נתונים", או מזינים ידנית במסך היעדים.')}</p>
            )}
            <Link to={`/finance/goals?m=${month}`} className="small-link">{t('ליעדים ולפירוט לפי יום ←')}</Link>
          </section>
          <ProfitCard s={monthSum} loading={tx.loading} title={t('📊 רווח והפסד - {month}', { month: monthLabel(month) })} />
          {monthSum.count > 0 && <ByAccount s={monthSum} month={month} />}
        </>
      ) : (
        <>
          <div className="row between fin-nav">
            <button type="button" className="small" onClick={() => setMonth(`${Number(year) - 1}-12`)} aria-label={t('השנה הקודמת')}>{t('→')}</button>
            <strong>{year}</strong>
            <button type="button" className="small" disabled={Number(year) >= Number(today.slice(0, 4))} onClick={() => setMonth(`${Number(year) + 1}-01`)} aria-label={t('השנה הבאה')}>{t('←')}</button>
          </div>
          <ProfitCard s={yearSum} loading={tx.loading} title={t('📊 רווח והפסד - {year}', { year })} />
          <YearTable tx={tx.items} year={year} days={days} onPick={(m) => { setMonth(m); setView('month'); }} />
          {yearSum.count > 0 && <ByAccount s={yearSum} />}
        </>
      )}

      <div className="stack fin-tiles">
        {TILES.filter(([, , , , edit]) => !edit || canEditFinance).map(([to, ico, title, desc]) => (
          <Link key={to} to={to === '/finance/tx' || to === '/finance/goals' || to === '/finance/report' ? `${to}?m=${month}` : to} className="card tile row-tile">
            <span className="big-ico">{ico}</span>
            <span>
              <strong>{t(title)}</strong>
              <span className="muted small-text block">{t(desc)}</span>
            </span>
          </Link>
        ))}
        <button type="button" className="link" onClick={() => setPinOpen((o) => !o)}>{t('🔑 החלפת קוד כספים')}</button>
        {pinOpen && <section className="card"><ChangeFinancePin /></section>}
      </div>
    </>
  );
}

/** The month in IRON's numbers: transactions, tips, discounts and refunds, and how customers paid. */
function IronDetails({ sales, month }: { sales: FinSale[]; month: string }) {
  const s = ironTotals(sales, `${month}-01`, `${month}-31`);
  if (!s) return null;
  const pays: Array<[string, number]> = [
    [tn('אשראי'), s.card],
    [tn('מזומן'), s.cash],
    [tn('העברה בנקאית'), s.transfer],
    [tn('שובר'), s.voucher],
    [tn('אחר'), s.other],
  ];
  const paid = pays.reduce((a, [, v]) => a + v, 0);
  return (
    <div className="fin-iron">
      <dl>
        <div><dt>{t('עסקאות')}</dt><dd>{s.transactions.toLocaleString('en-US')}</dd></div>
        <div><dt>{t('ממוצע לעסקה')}</dt><dd>{s.transactions ? money(s.total / s.transactions) : '—'}</dd></div>
        {s.guests > 0 && <div><dt>{t('סועדים (כפי שנרשמו בקופה)')}</dt><dd>{s.guests.toLocaleString('en-US')}</dd></div>}
        <div><dt>{t('טיפים')}</dt><dd>{money(s.tips)}</dd></div>
        <div><dt>{t('הנחות')}</dt><dd>{money(s.discounts)}</dd></div>
        <div><dt>{t('זיכויים')}</dt><dd>{money(s.refunds)}</dd></div>
      </dl>
      {paid > 0 && (
        <p className="muted small-text">
          {pays.filter(([, v]) => v > 0).map(([name, v]) => t('{name} {p}', { name: t(name), p: pct((v / paid) * 100) })).join(' · ')}
        </p>
      )}
      <p className="muted small-text">{t('לפי IRON, {n} ימים. המכירות הן אחרי זיכויים וכולל מע"מ.', { n: s.days })}</p>
    </div>
  );
}

/** Income, expenses, VAT and what is really left - every amount including VAT, the profit after VAT. */
export function ProfitCard({ s, loading, title }: { s: PeriodSummary; loading: boolean; title: string }) {
  return (
    <section className="card fin-pl">
      <h2>{title}</h2>
      {loading && s.count === 0 ? (
        <p className="muted">{t('טוען…')}</p>
      ) : s.count === 0 ? (
        <p className="muted">{t('אין עדיין שורות מהנהלת החשבונות לתקופה הזו (הכרטסת מגיעה בדרך כלל פעם בחודש).')}</p>
      ) : (
        <>
          <dl>
            <div><dt>{t('הכנסות (כולל מע"מ)')}</dt><dd className="pos">{money(s.income.gross)}</dd></div>
          </dl>
          {!hasCosts(s) ? (
            <p className="muted small-text">{t('אין עדיין הוצאות לתקופה הזו, ולכן אין חישוב רווח.')}</p>
          ) : (
          <>
          <dl>
            <div><dt>{t('הוצאות שוטפות (כולל מע"מ)')}</dt><dd>{money(s.expenses.gross)}</dd></div>
            <div><dt>{t('מע"מ לתשלום (הערכה)')}</dt><dd>{money(s.vatToPay)}</dd></div>
            <div className="total"><dt>{t('רווח אחרי מע"מ')}</dt><dd className={s.profit >= 0 ? 'pos' : 'neg'}>{money(s.profit)}</dd></div>
            {s.assets.gross !== 0 && (
              <>
                <div><dt>{t('ציוד ושיפוצים (כולל מע"מ)')}</dt><dd>{money(s.assets.gross)}</dd></div>
                <div className="total"><dt>{t('נשאר אחרי ציוד ושיפוצים')}</dt><dd className={s.afterAssets >= 0 ? 'pos' : 'neg'}>{money(s.afterAssets)}</dd></div>
              </>
            )}
          </dl>
          <p className="muted small-text">
            {t('מע"מ לתשלום = המע"מ שנגבה בהכנסות פחות המע"מ ששולם בהוצאות. הרווח הוא לפני מס הכנסה וביטוח לאומי של השותפים.')}
            {s.income.gross > 0 && ` ${t('רווח מתוך ההכנסות (לפני מע"מ): {p}', { p: pct((s.profit / s.income.net) * 100) })}`}
          </p>
          </>
          )}
          {s.fromSales && <p className="muted small-text">{t('ℹ️ בחודשים שאין להם הכנסות בכרטסת, ההכנסות לקוחות מהמכירות בקופה (כולל מע"מ 18%).')}</p>}
        </>
      )}
    </section>
  );
}

function ByAccount({ s, month }: { s: PeriodSummary; month?: string }) {
  const expenses = s.byAccount.filter((a) => a.kind === 'expense');
  const income = s.byAccount.filter((a) => a.kind === 'income');
  const maxExp = Math.max(1, ...expenses.map((a) => Math.abs(a.gross)));
  const totalExp = s.expenses.gross + s.assets.gross;
  return (
    <section className="card">
      <h2>{t('לפי קטגוריה')}</h2>
      <ul className="fin-cats">
        {income.map((a) => (
          <li key={`i${a.account}`}>
            <span>{accountLabel(a.name)}</span>
            <strong className="pos">{money(a.gross)}</strong>
          </li>
        ))}
        {expenses.map((a) => (
          <li key={`e${a.account}`}>
            <span>
              {month ? <Link to={`/finance/tx?m=${month}&a=${a.account}`}>{accountLabel(a.name)}</Link> : accountLabel(a.name)}
              {a.asset && <span className="muted small-text">{t(' · השקעה')}</span>}
            </span>
            <strong>{money(a.gross)}</strong>
            <span className="muted small-text">{totalExp ? pct((a.gross / totalExp) * 100) : ''}</span>
            <div className="bar"><div style={{ width: `${Math.max(0, (a.gross / maxExp) * 100)}%` }} /></div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function YearTable({ tx, year, days, onPick }: { tx: FinTx[]; year: string; days: Map<string, number>; onPick(m: string): void }) {
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const rows = months
    .map((m) => ({ m, s: periodSummary(tx, days, `${m}-01`, `${m}-31`), sales: monthDays(m).reduce((a, d) => a + (days.get(d) ?? 0), 0) }))
    .filter((r) => r.s.count > 0 || r.sales > 0);
  if (rows.length === 0) return null;
  // A month whose income comes from the register already shows it as income.
  const withSales = rows.some((r) => r.sales > 0 && !r.s.fromSales);
  return (
    <section className="card">
      <h2>{t('חודש אחרי חודש')}</h2>
      <div className="table-wrap">
        <table className="history-table fin-table">
          <thead>
            <tr>
              <th>{t('חודש')}</th>
              {withSales && <th>{t('מכירות בקופה')}</th>}
              <th>{t('הכנסות')}</th>
              <th>{t('הוצאות')}</th>
              <th>{t('רווח אחרי מע"מ')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ m, s, sales }) => (
              <tr key={m} onClick={() => onPick(m)} className="clickable">
                <td>{shortMonth(m)}</td>
                {withSales && <td>{sales ? money(sales) : '—'}</td>}
                <td>{s.count ? money(s.income.gross) : '—'}</td>
                <td>{hasCosts(s) ? money(s.expenses.gross + s.assets.gross) : '—'}</td>
                <td className={s.profit >= 0 ? 'pos' : 'neg'}>{hasCosts(s) ? money(s.profit) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small-text">{t('הכנסות והוצאות כולל מע"מ; לחיצה על חודש פותחת אותו.')}</p>
    </section>
  );
}
