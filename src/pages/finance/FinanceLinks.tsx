import { useMemo, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { recipeCost } from '../../lib/finance/calc';
import type { RecipeMap } from '../../lib/finance/calc';
import { NO_COST, UNLINKED, linkItems } from '../../lib/finance/items';
import type { FinItems, FinProduct, FinRecipe, FinSettings } from '../../lib/finance/types';
import { useFin } from '../../lib/finance/useFin';
import { t } from '../../lib/i18n';
import { BackToFinance, money, pct } from './common';

/** Which dish each item of the register is, so the reports know its cost. */
export default function FinanceLinks() {
  const { canEditFinance } = useAuth();
  const reports = useFin<FinItems>('fin_items');
  const recipes = useFin<FinRecipe>('fin_recipes');
  const products = useFin<FinProduct>('fin_products');
  const settings = useFin<FinSettings>('fin_settings');
  const doc = settings.items.find((s) => s.id === 'links');
  const links = useMemo(() => doc?.links ?? {}, [doc]);
  const [showAll, setShowAll] = useState(false);

  const dishes = useMemo(() => recipes.items.filter((r) => !r.prep).sort((a, b) => a.name.localeCompare(b.name, 'he')), [recipes.items]);
  const recipeMap: RecipeMap = useMemo(() => new Map(recipes.items.map((r) => [r.id, r])), [recipes.items]);
  const byId = useMemo(() => new Map(products.items.map((p) => [p.id, p])), [products.items]);

  // every item the register reported, with everything sold of it in all the reports
  const items = useMemo(() => {
    const m = new Map<string, { name: string; category: string; qty: number; net: number }>();
    for (const r of reports.items) {
      for (const l of r.items) {
        const prev = m.get(l.name);
        m.set(l.name, prev ? { ...prev, qty: prev.qty + l.qty, net: prev.net + l.net } : { ...l });
      }
    }
    return [...m.values()];
  }, [reports.items]);
  const linked = useMemo(() => linkItems(items.map((i) => i.name), recipes.items, links), [items, recipes.items, links]);

  const isFree = (i: { name: string; category: string }) => {
    const l = linked.get(i.name);
    return l?.link === NO_COST || (!l?.link && l?.auto && i.category.includes('כניסה'));
  };
  const known = (i: { name: string; category: string }) => !!linked.get(i.name)?.link || isFree(i);
  const rows = [...items].sort((a, b) => Number(known(a)) - Number(known(b)) || b.net - a.net);
  const open = rows.filter((i) => !known(i));
  const shown = showAll ? rows : open;

  async function set(name: string, value: string) {
    const next = { ...links };
    if (value) next[name] = value;
    else delete next[name];
    await settings.save({ ...(doc ?? { id: 'links' }), links: next });
  }

  const dishName = (id: string | null) => dishes.find((d) => d.id === id)?.name ?? '';

  return (
    <>
      <BackToFinance />
      <h1>{t('🔗 מוצרי הקופה ומנות')}</h1>
      <p className="muted small-text">
        {t('כדי לדעת את הרווח הגולמי של כל מוצר, מחברים את השם שלו בקופה למנה במחשבון המנות. רוב השמות מתחברים לבד; כאן מתקנים ומשלימים. מוצר בלי עלות (כניסה, פריט כללי) מסמנים "ללא עלות".')}
      </p>
      {reports.loading && items.length === 0 && <p className="muted">{t('טוען…')}</p>}
      {!reports.loading && items.length === 0 && <p className="muted empty">{t('עדיין לא נטענו דוחות מוצרים מ-IRON (במסך "ייבוא נתונים").')}</p>}
      {items.length > 0 && (
        <p className="small-text">
          {open.length === 0 ? t('כל המוצרים מחוברים ✓') : t('{n} מוצרים בלי עלות ידועה', { n: open.length })}
          {' · '}
          <button type="button" className="link" onClick={() => setShowAll((v) => !v)}>
            {showAll ? t('הצג רק מה שחסר') : t('הצג את כל {n} המוצרים', { n: rows.length })}
          </button>
        </p>
      )}
      <ul className="fin-lines">
        {shown.map((i) => {
          const l = linked.get(i.name);
          const own = links[i.name] ?? '';
          const recipe = l?.link && l.link !== NO_COST ? recipeMap.get(l.link) : undefined;
          const each = recipe ? recipeCost(recipe, byId, recipeMap).exact : null;
          const price = i.qty > 0 ? i.net / i.qty : 0;
          // what "automatic" means for this item: its guess, or the link of the same item under another name
          const auto =
            l?.link === NO_COST ? t('ללא עלות (כניסה, פריט כללי)')
              : l?.link ? dishName(l.link)
                : isFree(i) ? t('ללא עלות (כניסה)')
                  : l && !l.auto ? t('לא מחובר (עלות לא ידועה)')
                    : t('לא נמצאה מנה');
          return (
            <li key={i.name} className="card">
              <div className="row between">
                <strong>{i.name}</strong>
                <span className="muted small-text">{i.category}</span>
              </div>
              <select value={own} disabled={!canEditFinance} onChange={(e) => void set(i.name, e.target.value)} aria-label={t('המנה של {name}', { name: i.name })}>
                <option value="">{t('אוטומטי: {dish}', { dish: auto })}</option>
                <option value={NO_COST}>{t('ללא עלות (כניסה, פריט כללי)')}</option>
                <option value={UNLINKED}>{t('לא מחובר (עלות לא ידועה)')}</option>
                {dishes.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
              <div className="muted small-text">
                {t('נמכרו {qty} · מחיר ממוצע {price} לפני מע"מ', { qty: i.qty.toLocaleString('en-US'), price: money(price, 2) })}
                {each !== null && ` · ${t('עלות {cost} ({p})', { cost: money(each, 2), p: pct(price > 0 ? (each / price) * 100 : null) })}`}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
