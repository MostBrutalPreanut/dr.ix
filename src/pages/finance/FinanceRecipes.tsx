import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { newId } from '../../lib/db';
import { recipeCost, suggestedPrice, unitsFor } from '../../lib/finance/calc';
import type { FinProduct, FinRecipe, FinSettings, RecipeItem } from '../../lib/finance/types';
import { useFin } from '../../lib/finance/useFin';
import { t } from '../../lib/i18n';
import { BackToFinance, money, pct } from './common';

const DEFAULT_TARGET = 30;

function useTarget() {
  const settings = useFin<FinSettings>('fin_settings');
  const main = settings.items.find((s) => s.id === 'main');
  return {
    target: main?.targetCostPct ?? DEFAULT_TARGET,
    setTarget: (v: number) => settings.save({ ...(main ?? { id: 'main' }), targetCostPct: v }),
  };
}

/** Dishes and drinks with their cost: what goes in, the cost % of the price, and a suggested price. */
export default function FinanceRecipes() {
  const { canEditFinance } = useAuth();
  const recipes = useFin<FinRecipe>('fin_recipes');
  const products = useFin<FinProduct>('fin_products');
  const { target, setTarget } = useTarget();
  const byId = useMemo(() => new Map(products.items.map((p) => [p.id, p])), [products.items]);
  const [targetText, setTargetText] = useState('');

  const rows = recipes.items
    .map((r) => ({ r, c: recipeCost(r, byId) }))
    .sort((a, b) => (a.r.category ?? '').localeCompare(b.r.category ?? '', 'he') || a.r.name.localeCompare(b.r.name, 'he'));

  return (
    <>
      <BackToFinance />
      <h1>{t('🧮 מחשבון מנות')}</h1>
      <p className="muted small-text">
        {t('אחוז עלות = עלות המרכיבים (לפני מע"מ) מתוך מחיר המנה בלי מע"מ. היעד כרגע: {p}.', { p: pct(target) })}
      </p>
      <Link to="/finance/recipes/new" className="primary wide button-link">{t('+ חישוב מנה או משקה חדש')}</Link>
      {recipes.loading && rows.length === 0 && <p className="muted">{t('טוען…')}</p>}
      {!recipes.loading && rows.length === 0 && <p className="muted empty">{t('עדיין לא נשמרו מנות.')}</p>}
      <ul className="fin-lines">
        {rows.map(({ r, c }) => (
          <li key={r.id} className="card">
            <Link to={`/finance/recipes/${encodeURIComponent(r.id)}`} className="row between plain-link">
              <span>
                <strong>{r.name}</strong>
                {r.category && <span className="muted small-text">{` · ${r.category}`}</span>}
              </span>
              <strong className={c.costPct !== null && c.costPct > target ? 'neg' : 'pos'}>{pct(c.costPct)}</strong>
            </Link>
            <div className="muted small-text">
              {t('מחיר {price} · עלות {cost} · נשאר {margin}', { price: money(r.price), cost: money(c.cost, 2), margin: money(c.margin, 2) })}
              {c.missing && ` · ${t('⚠️ חסר מחיר לחלק מהמרכיבים')}`}
            </div>
          </li>
        ))}
      </ul>
      {canEditFinance && (
        <form className="card form" onSubmit={(e) => { e.preventDefault(); const v = Number(targetText); if (v > 0 && v < 100) void setTarget(v).then(() => setTargetText('')); }}>
          <label>
            {t('יעד אחוז עלות (למשל 30)')}
            <div className="row">
              <input style={{ flex: 1 }} type="number" inputMode="decimal" min={1} max={99} value={targetText} placeholder={String(target)} onChange={(e) => setTargetText(e.target.value)} />
              <button type="submit" className="small" disabled={!(Number(targetText) > 0 && Number(targetText) < 100)}>{t('שמור')}</button>
            </div>
          </label>
        </form>
      )}
    </>
  );
}

/** One dish: anyone with finance access can calculate; only an editor saves. */
export function RecipeEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { canEditFinance } = useAuth();
  const recipes = useFin<FinRecipe>('fin_recipes');
  const products = useFin<FinProduct>('fin_products');
  const { target } = useTarget();
  const byId = useMemo(() => new Map(products.items.map((p) => [p.id, p])), [products.items]);
  const existing = id && id !== 'new' ? recipes.items.find((r) => r.id === id) : undefined;
  const [draft, setDraft] = useState<FinRecipe | null>(null);
  const [msg, setMsg] = useState('');
  const r: FinRecipe = draft ?? existing ?? { id: `r|${newId()}`, name: '', price: 0, items: [] };
  const set = (patch: Partial<FinRecipe>) => setDraft({ ...r, ...patch });
  const c = recipeCost(r, byId);
  const suggested = suggestedPrice(c.cost, target);

  if (id && id !== 'new' && !existing && recipes.loading) return <p className="muted">{t('טוען…')}</p>;

  const setItem = (i: number, patch: Partial<RecipeItem>) => set({ items: r.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) });

  async function save() {
    if (!r.name.trim()) return;
    try {
      await recipes.save({ ...r, name: r.name.trim(), items: r.items.filter((i) => i.qty > 0 && (i.productId || i.name.trim())) });
      setDraft(null);
      navigate('/finance/recipes');
    } catch {
      setMsg(t('השמירה נכשלה - בדקו חיבור ונסו שוב'));
    }
  }

  return (
    <>
      <Link to="/finance/recipes" className="back">{t('← מחשבון מנות')}</Link>
      <h1>{existing ? r.name || t('מנה') : t('מנה או משקה חדש')}</h1>
      <section className="card form">
        <label>
          {t('שם')}
          <input value={r.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} placeholder={t('למשל: פיצה מרגריטה')} />
        </label>
        <label>
          {t('קטגוריה (לא חובה)')}
          <input value={r.category ?? ''} maxLength={40} onChange={(e) => set({ category: e.target.value })} placeholder={t('פיצות, קוקטיילים…')} />
        </label>
        <label>
          {t('מחיר בתפריט (כולל מע"מ)')}
          <input type="number" inputMode="decimal" min={0} step="0.5" value={r.price || ''} onChange={(e) => set({ price: Number(e.target.value) || 0 })} />
        </label>
      </section>

      <section className="card form">
        <h2>{t('מרכיבים')}</h2>
        {r.items.map((it, i) => {
          const p = it.productId ? byId.get(it.productId) : undefined;
          const units = p ? unitsFor(p.unit) : [{ unit: it.unit, factor: 1 }];
          return (
            <div key={i} className="fin-item">
              <div className="row between">
                <strong>{p ? p.name : it.name || t('מרכיב')}</strong>
                <span>{money(c.lines[i]?.cost ?? 0, 2)}</span>
              </div>
              {p && <span className="muted small-text">{t('{price} ל{unit}, {supplier}', { price: money(p.price, 2), unit: t(p.unit), supplier: p.supplier ?? '' })}</span>}
              <div className="row">
                <input style={{ width: '6.5rem' }} type="number" inputMode="decimal" min={0} step="any" value={it.qty || ''} aria-label={t('כמות')} onChange={(e) => setItem(i, { qty: Number(e.target.value) || 0 })} />
                {units.length > 1 ? (
                  <select value={it.unit} onChange={(e) => setItem(i, { unit: e.target.value })} aria-label={t('יחידה')}>
                    {units.map((u) => <option key={u.unit} value={u.unit}>{t(u.unit)}</option>)}
                  </select>
                ) : (
                  <span>{t(units[0].unit)}</span>
                )}
                {!p && (
                  <input style={{ width: '7rem' }} type="number" inputMode="decimal" min={0} step="any" value={it.cost ?? ''} placeholder={t('מחיר ליחידה')} aria-label={t('מחיר ליחידה לפני מע"מ')} onChange={(e) => setItem(i, { cost: e.target.value === '' ? undefined : Number(e.target.value) })} />
                )}
                <button type="button" className="small danger" onClick={() => set({ items: r.items.filter((_, j) => j !== i) })} aria-label={t('הסר')}>✕</button>
              </div>
            </div>
          );
        })}
        <AddIngredient products={products.items} onAdd={(item) => set({ items: [...r.items, item] })} />
      </section>

      <section className="card fin-pl">
        <h2>{t('התוצאה')}</h2>
        <dl>
          <div><dt>{t('עלות המרכיבים (לפני מע"מ)')}</dt><dd>{money(c.cost, 2)}</dd></div>
          <div><dt>{t('מחיר בלי מע"מ')}</dt><dd>{money(c.netPrice, 2)}</dd></div>
          <div className="total"><dt>{t('אחוז עלות')}</dt><dd className={c.costPct !== null && c.costPct > target ? 'neg' : 'pos'}>{pct(c.costPct)}</dd></div>
          <div><dt>{t('נשאר למנה (לפני מע"מ)')}</dt><dd>{money(c.margin, 2)}</dd></div>
          <div><dt>{t('מחיר מומלץ ליעד {p}', { p: pct(target) })}</dt><dd>{suggested ? money(suggested) : '—'}</dd></div>
        </dl>
        {c.missing && <p className="small-text">{t('⚠️ לחלק מהמרכיבים אין מחיר - הוסיפו מחיר ליחידה.')}</p>}
      </section>

      {canEditFinance ? (
        <div className="row">
          <button type="button" className="primary" disabled={!r.name.trim()} onClick={() => void save()}>{t('שמור מנה')}</button>
          {existing && (
            <button type="button" className="danger" onClick={() => { if (confirm(t('למחוק את המנה?'))) void recipes.remove(existing.id).then(() => navigate('/finance/recipes')); }}>
              {t('מחק')}
            </button>
          )}
          {msg && <span className="error">{msg}</span>}
        </div>
      ) : (
        <p className="muted small-text">{t('אפשר לחשב כאן חופשי; שמירה של מנות נעשית על ידי מי שעורך את הכספים.')}</p>
      )}
    </>
  );
}

function AddIngredient({ products, onAdd }: { products: FinProduct[]; onAdd(item: RecipeItem): void }) {
  const [q, setQ] = useState('');
  const words = q.trim().split(/\s+/).filter(Boolean);
  const found = words.length
    ? products.filter((p) => words.every((w) => `${p.name} ${p.supplier ?? ''}`.includes(w))).slice(0, 8)
    : [];
  const pick = (p: FinProduct) => {
    const units = unitsFor(p.unit);
    onAdd({ productId: p.id, name: p.name, qty: units.length > 1 ? 0 : 1, unit: units[0].unit });
    setQ('');
  };
  return (
    <div className="fin-add-item">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('הוספת מרכיב: חפשו מוצר…')} aria-label={t('הוספת מרכיב')} />
      {found.length > 0 && (
        <ul className="fin-found">
          {found.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => pick(p)}>
                {p.name} <span className="muted small-text">{t('{price} ל{unit}, {supplier}', { price: money(p.price, 2), unit: t(p.unit), supplier: p.supplier ?? '' })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.trim() && (
        <button type="button" className="small" onClick={() => { onAdd({ name: q.trim(), qty: 1, unit: 'יחידה' }); setQ(''); }}>
          {t('+ "{name}" בלי מוצר מהרשימה (מחיר ידני)', { name: q.trim() })}
        </button>
      )}
    </div>
  );
}
