import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { addDays } from '../../lib/dates';
import { categoryStats, itemStats, itemsFor, weeksBefore } from '../../lib/finance/items';
import type { CategoryStat, ItemStat, ItemsPeriod } from '../../lib/finance/items';
import type { FinItems, FinProduct, FinRecipe, FinSettings } from '../../lib/finance/types';
import { useFin } from '../../lib/finance/useFin';
import { t } from '../../lib/i18n';
import { ltr, money, pct, shortDate } from './common';

const TOP = 25;

/** +12% / -5% / new, against an amount before */
function delta(now: number, before: number | null): string {
  if (before === null) return '';
  if (before === 0) return now > 0 ? t('חדש') : '';
  const d = Math.round(((now - before) / Math.abs(before)) * 100);
  return `${d > 0 ? '+' : ''}${d}%`;
}

function Delta({ now, before }: { now: number; before: number | null }) {
  const d = delta(now, before);
  return <span className={d.startsWith('-') ? 'neg' : d.startsWith('+') ? 'pos' : 'muted'}>{d || '—'}</span>;
}

const parts = (p: ItemsPeriod) => p.parts.map((x) => ltr(`${shortDate(x.from)}–${shortDate(x.to)}`)).join(', ');

/**
 * The report's items part: sales and gross profit by category (a bar chart and a table), and every item
 * against the period before (and, for a week, the average of the 4 weeks before).
 */
export default function ItemsReport({ kind, from, to, prevFrom, prevTo }: { kind: 'week' | 'month'; from: string; to: string; prevFrom: string; prevTo: string }) {
  const reports = useFin<FinItems>('fin_items');
  const recipes = useFin<FinRecipe>('fin_recipes');
  const products = useFin<FinProduct>('fin_products');
  const settings = useFin<FinSettings>('fin_settings');
  const links = useMemo(() => settings.items.find((s) => s.id === 'links')?.links ?? {}, [settings.items]);
  const [all, setAll] = useState(false);

  const before = useMemo(
    () => (kind === 'week' ? weeksBefore(from, 4).map((s) => itemsFor(reports.items, s, addDays(s, 6))) : [itemsFor(reports.items, prevFrom, prevTo)]),
    [kind, from, prevFrom, prevTo, reports.items],
  );
  const now = useMemo(() => itemsFor(reports.items, from, to), [reports.items, from, to]);
  const statsOf = (p: ItemsPeriod | null) => (p ? itemStats(p.lines, recipes.items, products.items, links) : null);
  const stats = statsOf(now);
  const prevStats = statsOf(before[0]);

  if (reports.error) return null;
  if (!now || !stats) {
    return (
      <>
        <h2>{t('מכירות לפי מוצר וקטגוריה')}</h2>
        <p className="muted">
          {reports.loading ? t('טוען…') : t('אין דוח מוצרים מ-IRON לתקופה הזו. מייבאים אותו במסך "ייבוא נתונים" (קובץ לכל שבוע ולכל חודש).')}
        </p>
      </>
    );
  }

  const cats = categoryStats(stats);
  const prevCats = prevStats ? new Map(categoryStats(prevStats).map((c) => [c.category, c])) : null;
  const totalNet = cats.reduce((a, c) => a + c.net, 0);
  const unknown = cats.reduce((a, c) => a + c.unknownNet, 0);
  const unknownItems = stats.filter((s) => s.cost === null).length;

  // per item: the period before, and for a week the average of the weeks before that have a report
  const prevQty = (name: string, p: ItemsPeriod | null) => (p ? (p.lines.find((l) => l.name === name)?.qty ?? 0) : null);
  const weeksWithData = before.filter((b): b is ItemsPeriod => b !== null);
  const avgQty = (name: string) => (kind === 'week' && weeksWithData.length > 1 ? weeksWithData.reduce((a, b) => a + (prevQty(name, b) ?? 0), 0) / weeksWithData.length : null);
  const rows = [...stats].sort((a, b) => b.net - a.net || a.name.localeCompare(b.name, 'he'));
  const shown = all ? rows : rows.slice(0, TOP);
  const prevLabel = kind === 'week' ? t('שבוע קודם') : t('חודש קודם');

  return (
    <>
      <h2>{t('מכירות ורווח לפי קטגוריה')}</h2>
      {!now.exact && <p className="muted small-text">{t('לפי דוחות המוצרים של {parts}.', { parts: parts(now) })}</p>}
      <CategoryBars cats={cats} />
      <table className="history-table fin-table">
        <thead>
          <tr>
            <th>{t('קטגוריה')}</th>
            <th>{t('מכירות')}</th>
            <th>{t('רווח גולמי')}</th>
            <th>{prevLabel}</th>
          </tr>
        </thead>
        <tbody>
          {cats.map((c) => (
            <tr key={c.category}>
              <td>{c.category}</td>
              <td>{money(c.gross)}</td>
              <td>{money(c.profit)}</td>
              <td><Delta now={c.net} before={prevCats ? (prevCats.get(c.category)?.net ?? 0) : null} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small-text">
        {t('רווח גולמי = המכירות לפני מע"מ פחות עלות המרכיבים לפי מחשבון המנות (בלי שכר, שכירות וכדומה). "{prev}" = השינוי במכירות של הקטגוריה.', { prev: prevLabel })}
        {unknownItems > 0 && (
          <>
            {' '}
            {t('ל-{n} מוצרים ({p} מהמכירות) אין עלות במחשבון, והם נספרים כרווח מלא.', { n: unknownItems, p: pct(totalNet ? (unknown / totalNet) * 100 : null) })}{' '}
            <Link to="/finance/links" className="no-print">{t('לחיבור מוצרים למנות ←')}</Link>
          </>
        )}
      </p>

      <h2>{t('מכירות לפי מוצר')}</h2>
      <table className="history-table fin-table fin-items-table">
        <thead>
          <tr>
            <th>{t('מוצר')}</th>
            <th>{t('כמות')}</th>
            <th>{prevLabel}</th>
            {kind === 'week' && weeksWithData.length > 1 && <th>{t('ממוצע {n} שב׳', { n: weeksWithData.length })}</th>}
            <th>{t('מכירות')}</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((s: ItemStat) => (
            <tr key={s.name}>
              <td>{s.name}</td>
              <td>{s.qty.toLocaleString('en-US')}</td>
              <td><Delta now={s.qty} before={prevQty(s.name, before[0])} /></td>
              {kind === 'week' && weeksWithData.length > 1 && <td><Delta now={s.qty} before={avgQty(s.name)} /></td>}
              <td>{money(s.gross)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > TOP && (
        <button type="button" className="link no-print" onClick={() => setAll((v) => !v)}>
          {all ? t('הצג רק את {n} הנמכרים ביותר', { n: TOP }) : t('הצג את כל {n} המוצרים', { n: rows.length })}
        </button>
      )}
      <p className="muted small-text">
        {t('הכמות לעומת {prev}', { prev: prevLabel })}
        {kind === 'week' && weeksWithData.length > 1 ? t(' ולעומת הממוצע של {n} השבועות שלפניו', { n: weeksWithData.length }) : ''}
        {'. '}
        {!before[0] && t('אין דוח מוצרים לתקופה הקודמת, אז אין השוואה. ')}
        {t('המכירות כולל מע"מ.')}
      </p>
    </>
  );
}

/** Two thin bars per category: its share of the sales and its share of the gross profit. */
function CategoryBars({ cats }: { cats: CategoryStat[] }) {
  const max = Math.max(1, ...cats.map((c) => Math.max(c.netShare, c.profitShare)));
  return (
    <figure className="fin-hbars" aria-label={t('חלק מהמכירות וחלק מהרווח הגולמי לפי קטגוריה')}>
      <div className="fin-legend small-text" aria-hidden="true">
        <span><i className="fin-swatch s1" />{t('חלק מהמכירות')}</span>
        <span><i className="fin-swatch s2" />{t('חלק מהרווח הגולמי')}</span>
      </div>
      {cats.map((c) => (
        <div
          key={c.category}
          className="fin-hbar-row"
          title={t('{cat}: {sales} מהמכירות, {profit} מהרווח הגולמי', { cat: c.category, sales: pct(c.netShare), profit: pct(c.profitShare) })}
        >
          <span className="fin-hbar-label small-text">{c.category}</span>
          <span className="fin-hbar-track">
            <span className="fin-hbar s1" style={{ inlineSize: `${(c.netShare / max) * 82}%` }} />
            <span className="small-text">{pct(c.netShare)}</span>
          </span>
          <span className="fin-hbar-track">
            <span className="fin-hbar s2" style={{ inlineSize: `${(c.profitShare / max) * 82}%` }} />
            <span className="small-text">{pct(c.profitShare)}</span>
          </span>
        </div>
      ))}
    </figure>
  );
}
