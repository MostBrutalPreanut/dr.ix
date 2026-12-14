import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { businessDate } from '../../lib/dates';
import { newId } from '../../lib/db';
import { CONTENT_UNITS, contentOf, guessContent, unitsFor, wasteFactor, wasteFromDaily } from '../../lib/finance/calc';
import type { ContentUnit, FinProduct } from '../../lib/finance/types';
import { useFin } from '../../lib/finance/useFin';
import { t, tn } from '../../lib/i18n';
import { BackToFinance, money, shortDate } from './common';

export const UNITS = [tn('ק"ג'), tn('ליטר'), tn('יחידה'), tn('ארגז'), tn('חבית'), tn('בקבוק'), tn('חבילה')];
export const CATEGORIES = [tn('אוכל'), tn('ירקות ופירות'), tn('שתייה'), tn('אלכוהול'), tn('לא מזון')];
/** Categories that never go into a dish (left out of the dish calculator). */
export const NON_FOOD = ['לא מזון', 'ניקיון', 'ציוד ושונות', 'חד פעמי'];

/** "1,000 מ\"ל · 5 כוס · פחת 10%" for a product line. */
export function productExtras(p: FinProduct): string {
  const c = p.content && p.contentUnit ? contentOf(p) : null;
  return [
    c ? t('{n} {unit} ביחידה', { n: c.qty.toLocaleString('en-US'), unit: t(c.unit) }) : '',
    p.portions ? t('{n} × {name}', { n: p.portions, name: t(p.portionName || 'מנה') }) : '',
    p.wastePct ? t('פחת {p}%', { p: p.wastePct }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

const fullDate = (d?: string) => (d ? `${shortDate(d)}/${d.slice(2, 4)}` : '');

/** Products and their price before VAT (from the one-time reading of the invoices, and added by hand). */
export default function FinanceProducts() {
  const { canEditFinance, canEditProducts } = useAuth();
  const products = useFin<FinProduct>('fin_products');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<FinProduct | null>(null);

  const groups = useMemo(() => {
    const words = q.trim().split(/\s+/).filter(Boolean);
    const list = products.items
      .filter((p) => words.every((w) => `${p.name} ${p.supplier ?? ''} ${p.category ?? ''}`.includes(w)))
      .sort((a, b) => a.name.localeCompare(b.name, 'he'));
    const m = new Map<string, FinProduct[]>();
    for (const p of list) {
      const k = p.supplier || t('בלי ספק');
      m.set(k, [...(m.get(k) ?? []), p]);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'he'));
  }, [products.items, q]);

  return (
    <>
      <BackToFinance />
      <h1>{t('🥫 מוצרים ומחירים')}</h1>
      <p className="muted small-text">{t('המחירים לפני מע"מ, לפי החשבוניות האחרונות שנקראו. מוצר חדש מוסיפים כאן ידנית.')}</p>
      <section className="card form">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('חיפוש מוצר או ספק')} aria-label={t('חיפוש')} />
        <p className="small-text muted">{t('{n} מוצרים', { n: products.items.length })}</p>
        {canEditProducts && !editing && (
          <button type="button" className="primary" onClick={() => setEditing({ id: `manual|${newId()}`, name: '', unit: 'יחידה', price: 0, source: 'manual' })}>
            {t('+ מוצר חדש')}
          </button>
        )}
      </section>
      {editing && (
        <ProductEditor
          product={editing}
          onSave={async (p) => { await products.save(p); setEditing(null); }}
          // someone who may only add products can delete only the ones added in the app (the server checks it too)
          onDelete={canEditFinance || editing.id.startsWith('manual|') ? async () => { await products.remove(editing.id); setEditing(null); } : undefined}
          onClose={() => setEditing(null)}
        />
      )}
      {products.loading && products.items.length === 0 && <p className="muted">{t('טוען…')}</p>}
      {!products.loading && products.items.length === 0 && (
        <p className="muted empty">
          {t('עדיין אין מוצרים.')} {canEditFinance && <Link to="/finance/import">{t('ייבוא רשימת המוצרים')}</Link>}
        </p>
      )}
      {groups.map(([supplier, list]) => (
        <section key={supplier} className="card">
          <h2>{supplier}</h2>
          <ul className="fin-products">
            {list.map((p) => (
              <li key={p.id}>
                <div className="row between">
                  <span>{p.name}</span>
                  <strong>
                    {money(p.price, 2)} <span className="muted small-text">{t('ל{unit}', { unit: t(p.unit) })}</span>
                  </strong>
                </div>
                <div className="row between muted small-text">
                  <span>
                    {p.lastOrdered ? t('הוזמן לאחרונה {d}', { d: fullDate(p.lastOrdered) }) : p.priceDate ? t('מחיר מ-{d}', { d: fullDate(p.priceDate) }) : ''}
                    {p.orders ? ` · ${t('{n} הזמנות', { n: p.orders })}` : ''}
                    {p.everyDays ? ` · ${t('בערך כל {n} ימים', { n: Math.round(p.everyDays) })}` : ''}
                    {productExtras(p) && <span className="fin-day-note">{productExtras(p)}</span>}
                  </span>
                  {canEditProducts && (
                    <button type="button" className="small" onClick={() => setEditing(p)}>{t('עריכה')}</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function ProductEditor({ product, onSave, onDelete, onClose }: { product: FinProduct; onSave(p: FinProduct): Promise<void>; onDelete?: () => Promise<void>; onClose(): void }) {
  // A product without a size gets one guessed from its name ("1 ליטר", "5 ק\"ג", "קרטון 24"), to check before saving.
  const guess = product.content ? null : guessContent(product.name, product.unit);
  const [p, setP] = useState<FinProduct>(guess ? { ...product, ...guess } : product);
  const [price, setPrice] = useState(product.price ? String(product.price) : '');
  const [withVat, setWithVat] = useState(false);
  const [msg, setMsg] = useState('');
  const n = Number(price.replace(',', '.'));
  const net = withVat ? Math.round((n / 1.18) * 100) / 100 : n;
  const isNew = !product.name;
  const fixed = contentOf({ unit: p.unit });
  const content = contentOf(p);
  const numOrUndef = (v: string) => (Number(v) > 0 ? Number(v) : undefined);
  return (
    <form
      className="card form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!p.name.trim() || !(net > 0)) return;
        const priceChanged = net !== product.price;
        const hasContent = !fixed && p.content && p.contentUnit;
        onSave({
          ...p,
          name: p.name.trim(),
          supplier: p.supplier?.trim() || undefined,
          category: p.category || undefined,
          content: hasContent ? p.content : undefined,
          contentUnit: hasContent ? p.contentUnit : undefined,
          portionName: p.portions ? p.portionName?.trim() || undefined : undefined,
          price: net,
          priceDate: priceChanged || !product.priceDate ? businessDate() : product.priceDate,
          source: priceChanged || isNew ? 'manual' : product.source,
        }).catch(() => setMsg(t('השמירה נכשלה - בדקו חיבור ונסו שוב')));
      }}
    >
      <h2>{isNew ? t('מוצר חדש') : t('עריכת מוצר')}</h2>
      <label>
        {t('שם המוצר')}
        <input value={p.name} maxLength={120} onChange={(e) => setP({ ...p, name: e.target.value })} />
      </label>
      <label>
        {t('ספק')}
        <input value={p.supplier ?? ''} maxLength={80} onChange={(e) => setP({ ...p, supplier: e.target.value })} />
      </label>
      <label>
        {t('קטגוריה')}
        <select value={p.category ?? ''} onChange={(e) => setP({ ...p, category: e.target.value })}>
          <option value="">—</option>
          {p.category && !CATEGORIES.includes(p.category) && <option value={p.category}>{t(p.category)}</option>}
          {CATEGORIES.map((c) => <option key={c} value={c}>{t(c)}</option>)}
        </select>
      </label>
      <label>
        {t('יחידה')}
        <select value={UNITS.includes(p.unit) ? p.unit : ''} onChange={(e) => setP({ ...p, unit: e.target.value || p.unit })}>
          {!UNITS.includes(p.unit) && <option value="">{p.unit}</option>}
          {UNITS.map((u) => <option key={u} value={u}>{t(u)}</option>)}
        </select>
      </label>
      <label>
        {t('מחיר ליחידה')}
        <input type="number" inputMode="decimal" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
      </label>
      <div className="seg" role="group">
        <button type="button" className={!withVat ? 'on' : ''} onClick={() => setWithVat(false)}>{t('לפני מע"מ')}</button>
        <button type="button" className={withVat ? 'on' : ''} onClick={() => setWithVat(true)}>{t('כולל מע"מ')}</button>
      </div>
      {withVat && n > 0 && <p className="muted small-text">{t('יישמר {net} לפני מע"מ', { net: money(net, 2) })}</p>}

      <h3>{t('לחישוב מנות')}</h3>
      {fixed ? (
        <p className="muted small-text">{t('{unit} = 1,000 {small}; במחשבון אפשר לבחור {small}.', { unit: t(p.unit), small: t(fixed.unit) })}</p>
      ) : (
        <label>
          {t('כמה יש ביחידה אחת (תכולה)')}
          <div className="row">
            <input style={{ flex: 1 }} type="number" inputMode="decimal" min={0} step="any" value={p.content ?? ''} placeholder={t('למשל 1000')} onChange={(e) => setP({ ...p, content: numOrUndef(e.target.value), contentUnit: p.contentUnit ?? 'מ"ל' })} />
            <select value={p.contentUnit ?? 'מ"ל'} aria-label={t('יחידת תכולה')} onChange={(e) => setP({ ...p, contentUnit: e.target.value as ContentUnit })}>
              {CONTENT_UNITS.map((u) => <option key={u} value={u}>{t(u)}</option>)}
            </select>
          </div>
          <span className="muted small-text">
            {guess ? t('מולא אוטומטית מהשם - כדאי לבדוק. ') : ''}
            {t('בקבוק ליטר = 1000 מ"ל, פחית 5 ק"ג = 5000 גרם, קרטון של 24 בקבוקים = 24 יחידות.')}
          </span>
        </label>
      )}
      <label>
        {t('כמה מנות יוצאות מיחידה (לא חובה)')}
        <div className="row">
          <input style={{ width: '6rem' }} type="number" inputMode="decimal" min={0} step="any" value={p.portions ?? ''} placeholder="5" onChange={(e) => setP({ ...p, portions: numOrUndef(e.target.value) })} />
          <input style={{ flex: 1 }} value={p.portionName ?? ''} maxLength={20} placeholder={t('כוס, מנה, שוט…')} aria-label={t('שם המנה')} onChange={(e) => setP({ ...p, portionName: e.target.value })} />
        </div>
        <span className="muted small-text">{t('למשל: מבקבוק יין יוצאות 5 כוסות.')}</span>
      </label>
      <label>
        {t('פחת: כמה אחוז נזרק (לא חובה)')}
        <input type="number" inputMode="decimal" min={0} max={90} step="any" value={p.wastePct ?? ''} placeholder="0" onChange={(e) => setP({ ...p, wastePct: numOrUndef(e.target.value) })} />
      </label>
      {content && <WasteHelper unit={content.unit} content={content.qty} days={product.everyDays} onUse={(w) => setP({ ...p, wastePct: w })} />}
      {net > 0 && <CostPreview p={{ ...p, price: net }} />}

      <div className="row">
        <button type="submit" className="primary" disabled={!p.name.trim() || !(net > 0)}>{t('שמור')}</button>
        <button type="button" onClick={onClose}>{t('ביטול')}</button>
        {!isNew && onDelete && (
          <button type="button" className="danger" onClick={() => { if (confirm(t('למחוק את המוצר?'))) void onDelete(); }}>{t('מחק')}</button>
        )}
      </div>
      {msg && <p className="error">{msg}</p>}
    </form>
  );
}

/** Waste % from what is thrown away a day (beer: about half a liter a day) and how long one unit lasts. */
function WasteHelper({ unit, content, days, onUse }: { unit: string; content: number; days?: number; onUse(w: number): void }) {
  const [open, setOpen] = useState(false);
  const [perDay, setPerDay] = useState('');
  const [lasts, setLasts] = useState('');
  if (!open) {
    return <button type="button" className="small" onClick={() => setOpen(true)}>{t('חישוב פחת לפי מה שנזרק ביום')}</button>;
  }
  const w = wasteFromDaily(Number(perDay), Number(lasts), content);
  return (
    <div className="fin-day-editor">
      <label>
        {t('כמה נזרק ביום ({unit})', { unit: t(unit) })}
        <input type="number" inputMode="decimal" min={0} value={perDay} placeholder="500" onChange={(e) => setPerDay(e.target.value)} />
      </label>
      <label>
        {t('כמה ימים מחזיקה יחידה אחת')}
        <input type="number" inputMode="decimal" min={0} value={lasts} placeholder={days ? String(Math.round(days)) : '5'} onChange={(e) => setLasts(e.target.value)} />
      </label>
      {w > 0 && (
        <div className="row">
          <span>{t('פחת {p}%', { p: w })}</span>
          <button type="button" className="small" onClick={() => { onUse(w); setOpen(false); }}>{t('השתמש')}</button>
        </div>
      )}
    </div>
  );
}

/** What each recipe unit of the product costs, waste included. */
function CostPreview({ p }: { p: FinProduct }) {
  const units = unitsFor(p).filter((u) => u.unit !== p.unit.trim());
  if (units.length === 0) return null;
  const each = (u: { unit: string; factor: number }) => {
    // grams and ml read better per 100
    const per = u.unit === 'גרם' || u.unit === 'מ"ל' ? 100 : 1;
    return t('{qty} {unit}: {cost}', { qty: per, unit: t(u.unit), cost: money(per * u.factor * p.price * wasteFactor(p.wastePct), 2) });
  };
  return <p className="muted small-text">{t('עלות לפני מע"מ: {list}', { list: units.map(each).join(' · ') })}</p>;
}
