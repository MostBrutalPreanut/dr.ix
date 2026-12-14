import { useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { financeApi } from '../../lib/finance/api';
import { dateRange, monthOf, parseIronDailyCsv, parseProductsCsv, parseRecipesCsv, parseSalesCsv } from '../../lib/finance/calc';
import { itemsId, parseItemsCsv, periodFromName } from '../../lib/finance/items';
import type { ParsedRecipes } from '../../lib/finance/calc';
import { decodeText } from '../../lib/finance/csv';
import { parseLedger } from '../../lib/finance/ledger';
import type { ParsedLedger } from '../../lib/finance/ledger';
import type { FinItems, FinProduct, FinRecipe, FinSale, FinTx } from '../../lib/finance/types';
import { clearFinanceCache, useFin } from '../../lib/finance/useFin';
import { t } from '../../lib/i18n';
import { BackToFinance, accountLabel, money, shortDate } from './common';

/** the whole collection */
const ALL = null;

async function readFile(file: File): Promise<string> {
  return decodeText(await file.arrayBuffer());
}

const fullDate = (d: string) => (d ? `${shortDate(d)}/${d.slice(0, 4)}` : '');

/** Editors only: the accountant's ledger, daily sales history and the product list, from files. */
export default function FinanceImport() {
  const { canEditFinance } = useAuth();
  if (!canEditFinance) return <Navigate to="/finance" replace />;
  return (
    <>
      <BackToFinance />
      <h1>{t('📥 ייבוא נתונים')}</h1>
      <p className="muted small-text">{t('ייבוא חוזר של אותו קובץ (או קובץ מעודכן של אותה שנה) מחליף את מה שנטען קודם, בלי כפילויות.')}</p>
      <IronImport />
      <ItemsImport />
      <LedgerImport />
      <SalesImport />
      <ProductsImport />
      <RecipesImport />
    </>
  );
}

function Loaded() {
  const tx = useFin<FinTx>('fin_tx');
  const years = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of tx.items) if (r.source.startsWith('ledger:')) m.set(r.source.slice(7), (m.get(r.source.slice(7)) ?? 0) + 1);
    return [...m.entries()].sort();
  }, [tx.items]);
  if (tx.loading) return <p className="muted small-text">{t('טוען…')}</p>;
  return (
    <p className="muted small-text">
      {years.length === 0 ? t('עדיין לא נטענה כרטסת.') : t('כבר נטען: {list}', { list: years.map(([y, n]) => t('{year} ({n} שורות)', { year: y, n })).join(', ') })}
    </p>
  );
}

function LedgerImport() {
  const [parsed, setParsed] = useState<ParsedLedger | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function pick(file: File | undefined) {
    setMsg('');
    setParsed(null);
    if (!file) return;
    const p = parseLedger(await readFile(file));
    if (p.rows.length === 0) setMsg(t('לא נמצאו שורות בקובץ. צריך את ייצוא הכרטסת (CSV) מתוכנת הנהלת החשבונות.'));
    else setParsed(p);
  }

  async function run() {
    if (!parsed) return;
    setBusy(true);
    try {
      const r = await financeApi.replace('fin_tx', ALL, parsed.rows[0].source, parsed.rows);
      clearFinanceCache();
      setMsg(t('נטענו {n} שורות של {year} ✓', { n: r.written, year: parsed.year }));
      setParsed(null);
    } catch {
      setMsg(t('הייבוא נכשל - בדקו חיבור ונסו שוב'));
    }
    setBusy(false);
  }

  const income = parsed?.accounts.filter((a) => a.kind === 'income') ?? [];
  const expense = parsed?.accounts.filter((a) => a.kind === 'expense') ?? [];
  return (
    <section className="card form">
      <h2>{t('🧾 כרטסת מרואה החשבון')}</h2>
      <p className="small-text">{t('קובץ CSV של "כרטסת חשבונות" (הכנסות והוצאות) לשנה אחת. קובץ חדש של אותה שנה מחליף את הקודם.')}</p>
      <Loaded />
      <input type="file" accept=".csv,text/csv" onChange={(e) => void pick(e.target.files?.[0])} aria-label={t('בחירת קובץ')} />
      {parsed && (
        <>
          <p>
            <strong>{t('שנת {year}', { year: parsed.year })}</strong> · {t('{n} שורות', { n: parsed.rows.length })} · {fullDate(parsed.from)} – {fullDate(parsed.to)}
          </p>
          <table className="history-table fin-table">
            <tbody>
              {[...income, ...expense].map((a) => (
                <tr key={a.account}>
                  <td>{a.account}</td>
                  <td>{accountLabel(a.name)}</td>
                  <td>{a.count}</td>
                  <td className={a.kind === 'income' ? 'pos' : undefined}>{money(a.net + a.vat)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small-text">{t('הסכומים כולל מע"מ.')}</p>
          <button type="button" className="primary" disabled={busy} onClick={() => void run()}>
            {busy ? t('טוען…') : t('ייבא את {year}', { year: parsed.year })}
          </button>
        </>
      )}
      {msg && <p className="small-text" role="status">{msg}</p>}
    </section>
  );
}

/** IRON's monthly summary, day by day: several months at once; each month in a file replaces that month's IRON days. */
function IronImport() {
  const [rows, setRows] = useState<FinSale[] | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  async function pick(files: FileList | null) {
    setMsg('');
    setRows(null);
    if (!files || files.length === 0) return;
    const all = new Map<string, FinSale>();
    const bad: string[] = [];
    for (const f of Array.from(files)) {
      const days = parseIronDailyCsv(await readFile(f));
      if (days.length === 0) bad.push(f.name);
      for (const d of days) all.set(d.id, d);
    }
    const list = [...all.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    if (bad.length) setMsg(t('לא נמצאו ימים של IRON בקובץ: {names}', { names: bad.join(', ') }));
    if (list.length) setRows(list);
  }
  async function run() {
    if (!rows) return;
    setBusy(true);
    try {
      let written = 0;
      for (const m of [...new Set(rows.map((r) => monthOf(r.date)))]) {
        const r = await financeApi.replace('fin_sales', dateRange(`${m}-01`, `${m}-31`), 'iron', rows.filter((x) => monthOf(x.date) === m));
        written += r.written;
      }
      clearFinanceCache();
      setMsg(t('נטענו {n} ימים ✓', { n: written }));
      setRows(null);
    } catch {
      setMsg(t('הייבוא נכשל - בדקו חיבור ונסו שוב'));
    }
    setBusy(false);
  }
  const total = rows?.reduce((a, r) => a + r.total, 0) ?? 0;
  const months = rows ? [...new Set(rows.map((r) => monthOf(r.date)))] : [];
  return (
    <section className="card form">
      <h2>{t('🧾 מכירות יומיות מ-IRON')}</h2>
      <p className="small-text">
        {t('ב-office.iron-pos.com: סיכום חודשי ← בוחרים חודש ← הורדה לאקסל (יום-יום). אפשר לבחור כמה חודשים יחד. ייבוא חוזר של חודש מחליף אותו, אז אפשר לייבא גם באמצע החודש.')}
      </p>
      <input type="file" accept=".csv,text/csv" multiple onChange={(e) => void pick(e.target.files)} aria-label={t('בחירת קבצים')} />
      {rows && (
        <>
          <p>
            {t('{n} ימים', { n: rows.length })} · {t('{n} חודשים', { n: months.length })} · {fullDate(rows[0].date)} – {fullDate(rows[rows.length - 1].date)} · {money(total)}
          </p>
          <button type="button" className="primary" disabled={busy} onClick={() => void run()}>{busy ? t('טוען…') : t('ייבא')}</button>
        </>
      )}
      {msg && <p className="small-text" role="status">{msg}</p>}
    </section>
  );
}

/** IRON's items report for a week or a month: one file per period, the dates from the file name. */
function ItemsImport() {
  const { canEditFinance } = useAuth();
  const loaded = useFin<FinItems>('fin_items');
  const [docs, setDocs] = useState<FinItems[] | null>(null);
  const [undated, setUndated] = useState<{ name: string; items: FinItems['items'] } | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  async function pick(files: FileList | null) {
    setMsg('');
    setDocs(null);
    setUndated(null);
    if (!files || files.length === 0) return;
    const out = new Map<string, FinItems>();
    const bad: string[] = [];
    const noDate: Array<{ name: string; items: FinItems['items'] }> = [];
    for (const f of Array.from(files)) {
      const items = parseItemsCsv(await readFile(f));
      if (items.length === 0) {
        bad.push(f.name);
        continue;
      }
      const p = periodFromName(f.name);
      if (!p) noDate.push({ name: f.name, items });
      else out.set(itemsId(p.from, p.to), { id: itemsId(p.from, p.to), from: p.from, to: p.to, items, source: 'iron' });
    }
    const notes: string[] = [];
    if (bad.length) notes.push(t('לא נמצאו מוצרים בקובץ: {names}', { names: bad.join(', ') }));
    if (noDate.length > 1) notes.push(t('בשם הקבצים האלה אין תאריכים, אז צריך לבחור אותם אחד-אחד: {names}', { names: noDate.map((x) => x.name).join(', ') }));
    if (noDate.length === 1) setUndated(noDate[0]);
    setMsg(notes.join(' · '));
    if (out.size) setDocs([...out.values()].sort((a, b) => (a.id < b.id ? -1 : 1)));
  }
  function addUndated() {
    if (!undated || !from || !to || from > to) return;
    const doc: FinItems = { id: itemsId(from, to), from, to, items: undated.items, source: 'iron' };
    setDocs((d) => [...(d ?? []).filter((x) => x.id !== doc.id), doc].sort((a, b) => (a.id < b.id ? -1 : 1)));
    setUndated(null);
  }
  async function run() {
    if (!docs) return;
    setBusy(true);
    try {
      for (const d of docs) await financeApi.upsert('fin_items', d);
      clearFinanceCache();
      void loaded.reload();
      setMsg(t('נטענו {n} דוחות מוצרים ✓', { n: docs.length }));
      setDocs(null);
    } catch (e) {
      setMsg(e instanceof Error && e.message.includes('forbidden')
        ? t('השרת עוד לא מכיר את דוחות המוצרים: צריך להריץ שוב את gateway.sql ב-Supabase.')
        : t('הייבוא נכשל - בדקו חיבור ונסו שוב'));
    }
    setBusy(false);
  }
  const range = (d: { from: string; to: string }) => `${fullDate(d.from)} – ${fullDate(d.to)}`;
  const net = (d: FinItems) => d.items.reduce((a, l) => a + l.net, 0);
  return (
    <section className="card form">
      <h2>{t('🍕 מכירות לפי מוצר מ-IRON')}</h2>
      <p className="small-text">
        {t('ב-IRON: דוח פריטים ← בוחרים תאריכים ← הורדה. קובץ לכל שבוע (ראשון עד שבת) ולכל חודש, כדי שהדוח השבועי והחודשי יוכלו להשוות. התאריכים נלקחים משם הקובץ, אז לא משנים אותו. ייבוא חוזר של אותם תאריכים מחליף.')}
      </p>
      <input type="file" accept=".csv,text/csv" multiple onChange={(e) => void pick(e.target.files)} aria-label={t('בחירת קבצים')} />
      {undated && (
        <div className="fin-undated">
          <p className="small-text">{t('בשם הקובץ {name} אין תאריכים. מאיזה תאריך עד איזה תאריך הוא?', { name: undated.name })}</p>
          <div className="row">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={t('מתאריך')} />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label={t('עד תאריך')} />
            <button type="button" className="small" disabled={!from || !to || from > to} onClick={addUndated}>{t('הוסף')}</button>
          </div>
        </div>
      )}
      {docs && (
        <>
          <ul className="small-text fin-plain-list">
            {docs.map((d) => (
              <li key={d.id}>{range(d)} · {t('{n} מוצרים', { n: d.items.length })} · {money(net(d))} {t('לפני מע"מ')}</li>
            ))}
          </ul>
          <button type="button" className="primary" disabled={busy} onClick={() => void run()}>{busy ? t('טוען…') : t('ייבא')}</button>
        </>
      )}
      {msg && <p className="small-text" role="status">{msg}</p>}
      {loaded.items.length > 0 && (
        <details>
          <summary className="small-text">{t('כבר נטענו {n} דוחות מוצרים', { n: loaded.items.length })}</summary>
          <ul className="small-text fin-plain-list">
            {[...loaded.items].sort((a, b) => (a.id < b.id ? 1 : -1)).map((d) => (
              <li key={d.id} className="row between">
                <span>{range(d)} · {money(net(d))}</span>
                {canEditFinance && (
                  <button type="button" className="small danger" onClick={() => { if (confirm(t('למחוק את דוח המוצרים של {range}?', { range: range(d) }))) void loaded.remove(d.id); }}>
                    {t('מחק')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function SalesImport() {
  const [rows, setRows] = useState<FinSale[] | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  async function pick(file: File | undefined) {
    setMsg('');
    setRows(null);
    if (!file) return;
    const text = await readFile(file);
    if (parseIronDailyCsv(text).length > 0) {
      setMsg(t('זה קובץ של IRON - מייבאים אותו בחלק "מכירות יומיות מ-IRON" למעלה.'));
      return;
    }
    const r = parseSalesCsv(text, 'z');
    if (r.length === 0) setMsg(t('לא נמצאו ימים בקובץ. העמודות: תאריך, סכום, אורחים (לא חובה).'));
    else setRows(r);
  }
  async function run() {
    if (!rows) return;
    setBusy(true);
    try {
      const r = await financeApi.replace('fin_sales', ALL, 'z', rows);
      clearFinanceCache();
      setMsg(t('נטענו {n} ימים ✓', { n: r.written }));
      setRows(null);
    } catch {
      setMsg(t('הייבוא נכשל - בדקו חיבור ונסו שוב'));
    }
    setBusy(false);
  }
  const total = rows?.reduce((a, r) => a + r.total, 0) ?? 0;
  return (
    <section className="card form">
      <h2>{t('🛒 היסטוריית מכירות יומיות (Z)')}</h2>
      <p className="small-text">{t('ייבוא חד-פעמי של המכירות היומיות מהגיליונות הישנים. מכאן והלאה המכירות יגיעו מ-IRON.')}</p>
      <input type="file" accept=".csv,text/csv" onChange={(e) => void pick(e.target.files?.[0])} aria-label={t('בחירת קובץ')} />
      {rows && (
        <>
          <p>
            {t('{n} ימים', { n: rows.length })} · {fullDate(rows[0].date)} – {fullDate(rows[rows.length - 1].date)} · {money(total)}
          </p>
          <button type="button" className="primary" disabled={busy} onClick={() => void run()}>{busy ? t('טוען…') : t('ייבא')}</button>
        </>
      )}
      {msg && <p className="small-text" role="status">{msg}</p>}
    </section>
  );
}

function ProductsImport() {
  const existing = useFin<FinProduct>('fin_products');
  const [rows, setRows] = useState<FinProduct[] | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  async function pick(file: File | undefined) {
    setMsg('');
    setRows(null);
    if (!file) return;
    const r = parseProductsCsv(await readFile(file), 'drive');
    if (r.length === 0) setMsg(t('לא נמצאו מוצרים בקובץ. צריך שורת כותרת עם name ו-price לפחות.'));
    else setRows(r);
  }
  async function run() {
    if (!rows) return;
    setBusy(true);
    try {
      // a product changed in the app keeps the change
      const edited = new Set(existing.items.filter((p) => p.source !== 'drive').map((p) => p.id));
      const r = await financeApi.replace('fin_products', ALL, 'drive', rows.filter((p) => !edited.has(p.id)));
      clearFinanceCache();
      setMsg(t('נטענו {n} מוצרים ✓', { n: r.written }));
      setRows(null);
    } catch {
      setMsg(t('הייבוא נכשל - בדקו חיבור ונסו שוב'));
    }
    setBusy(false);
  }
  return (
    <section className="card form">
      <h2>{t('🥫 מוצרים ומחירים מהחשבוניות')}</h2>
      <p className="small-text">{t('רשימת המוצרים שהוכנה מקריאת החשבוניות בדרייב (קובץ CSV). מוצרים שנוספו ידנית נשארים.')}</p>
      <input type="file" accept=".csv,text/csv" onChange={(e) => void pick(e.target.files?.[0])} aria-label={t('בחירת קובץ')} />
      {rows && (
        <>
          <p>{t('{n} מוצרים', { n: rows.length })} · {t('{n} ספקים', { n: new Set(rows.map((r) => r.supplier ?? '')).size })}</p>
          <button type="button" className="primary" disabled={busy} onClick={() => void run()}>{busy ? t('טוען…') : t('ייבא')}</button>
        </>
      )}
      {msg && <p className="small-text" role="status">{msg}</p>}
    </section>
  );
}

function RecipesImport() {
  const products = useFin<FinProduct>('fin_products');
  const existing = useFin<FinRecipe>('fin_recipes');
  const [parsed, setParsed] = useState<ParsedRecipes | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  async function pick(file: File | undefined) {
    setMsg('');
    setParsed(null);
    if (!file) return;
    // the products as they are now (they may have been imported a moment ago on this screen)
    let list = products.items;
    try {
      list = await financeApi.list<FinProduct>('fin_products');
    } catch {
      // keep what the screen has
    }
    const r = parseRecipesCsv(await readFile(file), new Map(list.map((p) => [p.id, p])));
    if (r.recipes.length === 0) setMsg(t('לא נמצאו מנות בקובץ. צריך שורת כותרת עם recipe ו-ingredient לפחות.'));
    else setParsed(r);
  }
  async function run() {
    if (!parsed) return;
    setBusy(true);
    try {
      // a dish changed in the app keeps the change
      const edited = new Set(existing.items.filter((r) => r.source !== 'import').map((r) => r.id));
      const docs = parsed.recipes.filter((r) => !edited.has(r.id)) as Array<FinRecipe & { source: string }>;
      const r = await financeApi.replace('fin_recipes', ALL, 'import', docs);
      clearFinanceCache();
      setMsg(t('נטענו {n} מנות והכנות ✓', { n: r.written }) + (docs.length < parsed.recipes.length ? ` ${t('({n} ששונו באפליקציה נשארו כמו שהן)', { n: parsed.recipes.length - docs.length })}` : ''));
      setParsed(null);
    } catch {
      setMsg(t('הייבוא נכשל - בדקו חיבור ונסו שוב'));
    }
    setBusy(false);
  }
  const dishes = parsed?.recipes.filter((r) => !r.prep).length ?? 0;
  return (
    <section className="card form">
      <h2>{t('🧮 מנות ומתכונים')}</h2>
      <p className="small-text">{t('קובץ CSV עם שורה לכל מרכיב. כדאי לייבא קודם את המוצרים, כדי שהמרכיבים יתחברו למחירים.')}</p>
      <input type="file" accept=".csv,text/csv" onChange={(e) => void pick(e.target.files?.[0])} aria-label={t('בחירת קובץ')} />
      {parsed && (
        <>
          <p>{t('{d} מנות ומשקאות · {p} הכנות', { d: dishes, p: parsed.recipes.length - dishes })}</p>
          {parsed.unmatched.length > 0 && (
            <p className="small-text">{t('⚠️ בלי מחיר (אפשר להשלים אחר כך): {list}', { list: parsed.unmatched.join(', ') })}</p>
          )}
          <button type="button" className="primary" disabled={busy} onClick={() => void run()}>{busy ? t('טוען…') : t('ייבא')}</button>
        </>
      )}
      {msg && <p className="small-text" role="status">{msg}</p>}
    </section>
  );
}
