import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { WEEKDAY_NAMES, addDays, businessDate, weekStart, weekdayOf } from '../../lib/dates';
import { DEFAULT_WEIGHTS, bestSaleByDay, dateRange, goalsOf, hasCosts, ironTotals, monthDays, periodSummary, salesByDay, shiftMonth } from '../../lib/finance/calc';
import type { PeriodSummary as Summary } from '../../lib/finance/calc';
import type { FinGoal, FinSale, FinSettings, FinTx } from '../../lib/finance/types';
import { useFin } from '../../lib/finance/useFin';
import { t } from '../../lib/i18n';
import { BackToFinance, accountLabel, ltr, money, monthLabel, pct, shortDate, thisMonth } from './common';
import ItemsReport from './FinanceItemsReport';

type Period = { kind: 'month' | 'week'; from: string; to: string; label: string; prevFrom: string; prevTo: string };

function periodOf(kind: string | null, key: string | null): Period {
  if (kind === 'week') {
    const sunday = weekStart(key && /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : addDays(businessDate(), -7));
    return {
      kind: 'week',
      from: sunday,
      to: addDays(sunday, 6),
      label: t('שבוע {range}', { range: ltr(`${shortDate(sunday)}–${shortDate(addDays(sunday, 6))}/${addDays(sunday, 6).slice(2, 4)}`) }),
      prevFrom: addDays(sunday, -7),
      prevTo: addDays(sunday, -1),
    };
  }
  const month = key && /^\d{4}-\d{2}$/.test(key) ? key : thisMonth();
  const prev = shiftMonth(month, -1);
  return { kind: 'month', from: `${month}-01`, to: monthDays(month).pop()!, label: monthLabel(month), prevFrom: `${prev}-01`, prevTo: monthDays(prev).pop()! };
}

const change = (now: number, before: number) => (before ? `${now >= before ? '+' : ''}${Math.round(((now - before) / Math.abs(before)) * 100)}%` : '');

/** A page made for printing / "Save as PDF": the week or the month against the one before. */
export default function FinanceReport() {
  const [params, setParams] = useSearchParams();
  const p = periodOf(params.get('p'), params.get('k') ?? params.get('m'));
  const tx = useFin<FinTx>('fin_tx', dateRange(p.prevFrom, p.to));
  const sales = useFin<FinSale>('fin_sales', dateRange(p.prevFrom, p.to));
  const goals = useFin<FinGoal>('fin_goals');
  const settings = useFin<FinSettings>('fin_settings');
  const weights = settings.items.find((s) => s.id === 'main')?.weekdayWeights ?? DEFAULT_WEIGHTS;
  const g = useMemo(() => goalsOf(goals.items, weights), [goals.items, weights]);
  const byDay = useMemo(() => salesByDay(sales.items), [sales.items]);
  const now = periodSummary(tx.items, byDay, p.from, p.to);
  const before = periodSummary(tx.items, byDay, p.prevFrom, p.prevTo);

  const days: string[] = [];
  for (let d = p.from; d <= p.to; d = addDays(d, 1)) days.push(d);
  const prevDays: string[] = [];
  for (let d = p.prevFrom; d <= p.prevTo; d = addDays(d, 1)) prevDays.push(d);
  const sum = (list: string[]) => list.reduce((a, d) => a + (byDay.get(d) ?? 0), 0);
  const salesNow = sum(days);
  const salesBefore = sum(prevDays);
  // guests from the record that counts for each day; per guest only over the days that have guests
  const best = [...bestSaleByDay(sales.items).values()].filter((s) => s.date >= p.from && s.date <= p.to && (s.guests ?? 0) > 0);
  const guests = best.reduce((a, s) => a + (s.guests ?? 0), 0);
  const guestSales = best.reduce((a, s) => a + s.total, 0);
  const iron = ironTotals(sales.items, p.from, p.to);
  const openDays = days.filter((d) => (byDay.get(d) ?? 0) > 0).length;
  const goal = p.kind === 'month' ? g.month(p.from.slice(0, 7)) : g.week(p.from);
  const maxDay = Math.max(1, ...days.map((d) => Math.max(byDay.get(d) ?? 0, g.day(d) ?? 0)));

  const set = (kind: 'month' | 'week', key: string) => setParams({ p: kind, k: key }, { replace: true });
  const step = (by: number) => (p.kind === 'month' ? set('month', shiftMonth(p.from.slice(0, 7), by)) : set('week', addDays(p.from, 7 * by)));

  return (
    <div className="print-page fin-report">
      <BackToFinance />
      <div className="no-print">
        <div className="seg" role="group">
          <button type="button" className={p.kind === 'week' ? 'on' : ''} onClick={() => set('week', addDays(weekStart(businessDate()), -7))}>{t('שבוע')}</button>
          <button type="button" className={p.kind === 'month' ? 'on' : ''} onClick={() => set('month', thisMonth())}>{t('חודש')}</button>
        </div>
        <div className="row between fin-nav">
          <button type="button" className="small" onClick={() => step(-1)} aria-label={t('הקודם')}>{t('→')}</button>
          <strong>{p.label}</strong>
          <button type="button" className="small" onClick={() => step(1)} aria-label={t('הבא')}>{t('←')}</button>
        </div>
        <button type="button" className="primary wide" onClick={() => window.print()}>{t('📄 שמירה כ-PDF')}</button>
        <p className="muted small-text">{t('בחלון שנפתח בוחרים "שמירה כ-PDF" (Save as PDF) במקום מדפסת. הכי נוח מהמחשב.')}</p>
      </div>

      <header className="fin-report-head">
        <h1>{t('דוח כספים · דריקס')}</h1>
        <p>{p.label} · {t('לעומת התקופה הקודמת')} · {t('הופק {d}', { d: shortDate(businessDate()) })}</p>
      </header>

      <div className="fin-kpis">
        <Kpi label={t('מכירות בקופה')} value={salesNow ? money(salesNow) : '—'} delta={salesNow ? change(salesNow, salesBefore) : ''} />
        <Kpi label={t('יעד מכירות')} value={goal !== null ? money(goal) : '—'} delta={goal ? pct((salesNow / goal) * 100) : ''} />
        <Kpi label={t('ממוצע ליום פתוח')} value={openDays ? money(salesNow / openDays) : '—'} delta="" />
        {guests > 0 && <Kpi label={t('אורחים')} value={String(guests)} delta={money(guestSales / guests) + t(' לאורח')} />}
        {iron && iron.transactions > 0 && <Kpi label={t('עסקאות')} value={iron.transactions.toLocaleString('en-US')} delta={money(iron.total / iron.transactions) + t(' לעסקה')} />}
        <Kpi label={t('הכנסות (הנה"ח)')} value={now.count ? money(now.income.gross) : '—'} delta={now.count && before.count ? change(now.income.gross, before.income.gross) : ''} />
        <Kpi label={t('רווח אחרי מע"מ')} value={hasCosts(now) ? money(now.profit) : '—'} delta={hasCosts(now) && hasCosts(before) ? change(now.profit, before.profit) : ''} />
      </div>

      <h2>{t('מכירות לפי יום')}</h2>
      {salesNow === 0 ? (
        <p className="muted">{t('אין מכירות יומיות לתקופה הזו.')}</p>
      ) : (
        <div className="fin-chart" role="img" aria-label={t('מכירות לפי יום')}>
          {days.map((d) => {
            const v = byDay.get(d) ?? 0;
            const gd = g.day(d);
            return (
              <div key={d} className="fin-col" title={`${shortDate(d)}: ${money(v)}`}>
                <div className="fin-col-bars">
                  {gd ? <div className="goal" style={{ bottom: `${(gd / maxDay) * 100}%` }} /> : null}
                  <div className="val" style={{ height: `${(v / maxDay) * 100}%` }} />
                </div>
                <span>{p.kind === 'week' ? t(WEEKDAY_NAMES[weekdayOf(d)]).slice(0, 3) : d.slice(8)}</span>
              </div>
            );
          })}
        </div>
      )}
      {salesNow > 0 && <p className="muted small-text">{t('עמודה: מכירות היום (כולל מע"מ). קו: היעד היומי.')}</p>}

      <ItemsReport kind={p.kind} from={p.from} to={p.to} prevFrom={p.prevFrom} prevTo={p.prevTo} />

      <h2>{t('רווח והפסד')}</h2>
      {now.count === 0 ? (
        <p className="muted">{t('אין עדיין שורות מהנהלת החשבונות לתקופה הזו (הכרטסת מגיעה בדרך כלל פעם בחודש).')}</p>
      ) : (
        <PlTable now={now} before={before} />
      )}
      {p.kind === 'week' && now.count > 0 && (
        <p className="muted small-text">{t('בדוח שבועי: הוצאות חודשיות כמו שכר, שכירות והכנסות הקופה נרשמות בכרטסת בסוף החודש, ולכן הרווח השבועי חלקי.')}</p>
      )}
      {(now.fromSales || before.fromSales) && <p className="muted small-text">{t('ℹ️ בחודשים שאין להם הכנסות בכרטסת, ההכנסות לקוחות מהמכירות בקופה (כולל מע"מ 18%).')}</p>}
      <p className="muted small-text fin-foot">{t('כל הסכומים כולל מע"מ. הרווח הוא אחרי תשלום המע"מ ולפני מס הכנסה. דוח ניהולי, לא מסמך חשבונאי.')}</p>
    </div>
  );
}

function Kpi({ label, value, delta }: { label: string; value: string; delta: string }) {
  return (
    <div className="fin-kpi">
      <span className="muted small-text">{label}</span>
      <strong>{value}</strong>
      {delta && <span className={`small-text ${delta.startsWith('-') ? 'neg' : delta.startsWith('+') ? 'pos' : 'muted'}`}>{delta}</span>}
    </div>
  );
}

function PlTable({ now, before }: { now: Summary; before: Summary }) {
  const prevOf = (kind: string, account: string) => before.byAccount.find((a) => a.kind === kind && a.account === account)?.gross ?? 0;
  // Profit lines are blank for a period with no expenses yet: income alone is not a profit.
  const p = (s: Summary, v: number) => (hasCosts(s) ? v : null);
  const lines: Array<[string, number | null, number | null, boolean?]> = [
    [t('הכנסות'), now.income.gross, before.income.gross, true],
    ...now.byAccount.filter((a) => a.kind === 'expense').map((a): [string, number, number] => [accountLabel(a.name), a.gross, prevOf('expense', a.account)]),
    [t('מע"מ לתשלום (הערכה)'), p(now, now.vatToPay), p(before, before.vatToPay)],
    [t('רווח אחרי מע"מ'), p(now, now.profit), p(before, before.profit), true],
  ];
  if (now.assets.gross || before.assets.gross) lines.push([t('נשאר אחרי ציוד ושיפוצים'), now.afterAssets, before.afterAssets, true]);
  return (
    <table className="history-table fin-table">
      <thead>
        <tr>
          <th />
          <th>{t('עכשיו')}</th>
          <th>{t('קודם')}</th>
          <th>{t('שינוי')}</th>
        </tr>
      </thead>
      <tbody>
        {lines.map(([label, a, b, bold]) => (
          <tr key={label} className={bold ? 'total' : undefined}>
            <td>{label}</td>
            <td>{a === null ? '—' : money(a)}</td>
            <td className="muted">{before.count && b !== null ? money(b) : '—'}</td>
            <td>{before.count && a !== null && b !== null ? change(a, b) : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
