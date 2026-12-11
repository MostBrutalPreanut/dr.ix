import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { businessDate } from '../../lib/dates';
import { newId } from '../../lib/db';
import type { FinProduct } from '../../lib/finance/types';
import { useFin } from '../../lib/finance/useFin';
import { t, tn } from '../../lib/i18n';
import { BackToFinance, money, shortDate } from './common';

export const UNITS = [tn('ק"ג'), tn('ליטר'), tn('יחידה'), tn('ארגז'), tn('חבית'), tn('בקבוק'), tn('חבילה')];

const fullDate = (d?: string) => (d ? `${shortDate(d)}/${d.slice(2, 4)}` : '');

/** Products and their price before VAT (from the one-time reading of the invoices, and added by hand). */
export default function FinanceProducts() {
  const { canEditFinance } = useAuth();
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
        {canEditFinance && !editing && (
          <button type="button" className="primary" onClick={() => setEditing({ id: `manual|${newId()}`, name: '', unit: 'יחידה', price: 0, source: 'manual' })}>
            {t('+ מוצר חדש')}
          </button>
        )}
      </section>
      {editing && (
        <ProductEditor
          product={editing}
          onSave={async (p) => { await products.save(p); setEditing(null); }}
          onDelete={async () => { await products.remove(editing.id); setEditing(null); }}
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
                  </span>
                  {canEditFinance && (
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

function ProductEditor({ product, onSave, onDelete, onClose }: { product: FinProduct; onSave(p: FinProduct): Promise<void>; onDelete(): Promise<void>; onClose(): void }) {
  const [p, setP] = useState<FinProduct>(product);
  const [price, setPrice] = useState(product.price ? String(product.price) : '');
  const [withVat, setWithVat] = useState(false);
  const [msg, setMsg] = useState('');
  const n = Number(price.replace(',', '.'));
  const net = withVat ? Math.round((n / 1.18) * 100) / 100 : n;
  const isNew = !product.name;
  return (
    <form
      className="card form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!p.name.trim() || !(net > 0)) return;
        onSave({ ...p, name: p.name.trim(), supplier: p.supplier?.trim() || undefined, price: net, priceDate: businessDate(), source: 'manual' }).catch(() =>
          setMsg(t('השמירה נכשלה - בדקו חיבור ונסו שוב')),
        );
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
      <div className="row">
        <button type="submit" className="primary" disabled={!p.name.trim() || !(net > 0)}>{t('שמור')}</button>
        <button type="button" onClick={onClose}>{t('ביטול')}</button>
        {!isNew && (
          <button type="button" className="danger" onClick={() => { if (confirm(t('למחוק את המוצר?'))) void onDelete(); }}>{t('מחק')}</button>
        )}
      </div>
      {msg && <p className="error">{msg}</p>}
    </form>
  );
}
