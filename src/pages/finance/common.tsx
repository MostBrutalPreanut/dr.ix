import { Link, useSearchParams } from 'react-router-dom';
import { getLang, t, tn } from '../../lib/i18n';
import { businessDate } from '../../lib/dates';
import { shiftMonth } from '../../lib/finance/calc';

const locale = () => (getLang() === 'en' ? 'en-GB' : 'he-IL');

/** ₪1,234 (whole shekels unless `digits`) */
export function money(n: number, digits = 0): string {
  const abs = Math.abs(n).toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
  // a negative amount keeps its minus sign in front, also inside Hebrew text
  return n < 0 ? `\u2066-₪${abs}\u2069` : `₪${abs}`;
}

export const pct = (n: number | null) => (n === null || !Number.isFinite(n) ? '—' : `${Math.round(n)}%`);

export const monthLabel = (month: string) =>
  new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${month}-15T12:00:00Z`));

/** "ינו׳" / "Jan" - for narrow tables */
export const shortMonth = (month: string) =>
  new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', month: 'short' }).format(new Date(`${month}-15T12:00:00Z`));

export const shortDate = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`;

/** Keeps a date range in reading order inside Hebrew text (27/07–02/08, not 02/08–27/07). */
export const ltr = (s: string) => `\u2066${s}\u2069`;

export const thisMonth = () => businessDate().slice(0, 7);

/** The month in the address (?m=2026-06), so a link or a refresh keeps it. */
export function useMonthParam(): [string, (m: string) => void] {
  const [params, setParams] = useSearchParams();
  const m = params.get('m');
  const month = m && /^\d{4}-\d{2}$/.test(m) ? m : thisMonth();
  const set = (next: string) => {
    const p = new URLSearchParams(params);
    p.set('m', next);
    setParams(p, { replace: true });
  };
  return [month, set];
}

export function MonthNav({ month, onChange }: { month: string; onChange(m: string): void }) {
  return (
    <div className="row between fin-nav">
      <button type="button" className="small" onClick={() => onChange(shiftMonth(month, -1))} aria-label={t('החודש הקודם')}>{t('→')}</button>
      <strong>{monthLabel(month)}</strong>
      <button type="button" className="small" disabled={month >= thisMonth()} onClick={() => onChange(shiftMonth(month, 1))} aria-label={t('החודש הבא')}>{t('←')}</button>
    </div>
  );
}

/** A progress bar: green at the goal, yellow on the way, the number on the side. */
export function Progress({ value, goal }: { value: number; goal: number | null }) {
  if (!goal || goal <= 0) return null;
  const p = Math.round((value / goal) * 100);
  return (
    <div className="fin-progress">
      <div className="bar big">
        <div style={{ width: `${Math.min(100, Math.max(0, p))}%` }} className={p >= 100 ? 'done' : undefined} />
      </div>
      <span className="small-text">{p}%</span>
    </div>
  );
}

export function BackToFinance() {
  return <Link to="/finance" className="back no-print">{t('← כספים')}</Link>;
}

/** Accounts of the accountant's chart (the numbers of the ledger); data may bring others. */
export const ACCOUNTS: Array<[string, string, 'income' | 'expense']> = [
  ['110', tn('הכנסות'), 'income'],
  ['114', tn('הכנסות פטורות מע"מ'), 'income'],
  ['200', tn('קניות סחורה'), 'expense'],
  ['250', tn('שכר עבודה'), 'expense'],
  ['299', tn('קבלני משנה'), 'expense'],
  ['300', tn('שכירות - נכסים'), 'expense'],
  ['307', tn('חומרי עזר'), 'expense'],
  ['340', tn('אחזקת העסק ותיקונים'), 'expense'],
  ['342', tn('אחזקת מחשבים'), 'expense'],
  ['345', tn('חשמל'), 'expense'],
  ['350', tn('מיסים ואגרות'), 'expense'],
  ['360', tn('ביטוח'), 'expense'],
  ['368', tn('משרדיות'), 'expense'],
  ['370', tn('פרסום'), 'expense'],
  ['376', tn('ייעוץ ושירותים מקצועיים'), 'expense'],
  ['377', tn('פיקוח חשבונאי'), 'expense'],
  ['384', tn('תקשורת ודואר'), 'expense'],
  ['385', tn('טלפון נייד'), 'expense'],
  ['390', tn('הוצאות שונות'), 'expense'],
  ['415', tn('אחזקת רכב'), 'expense'],
  ['602', tn('ריבית ועמלות'), 'expense'],
  ['700', tn('רכישת ציוד ונכסים'), 'expense'],
];

/** The register's sales, used as income where the ledger has none. */
export const SALES_NAME = tn('מכירות בקופה');

/** An account's name in the current language (names the app knows are translated; others as typed). */
export const accountLabel = (name: string) => t(name);

export const SOURCE_LABEL: Record<string, string> = {
  manual: tn('הוזן באפליקציה'),
  z: tn('גיליון Z'),
  iron: tn('קופת IRON'),
};

export const sourceLabel = (s: string) =>
  s.startsWith('ledger:') ? t('כרטסת {year}', { year: s.slice(7) }) : t(SOURCE_LABEL[s] ?? s);
