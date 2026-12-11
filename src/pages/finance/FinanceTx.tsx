import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { businessDate } from '../../lib/dates';
import { newId } from '../../lib/db';
import { dateRange, isAssetAccount, splitVat, summarize } from '../../lib/finance/calc';
import type { FinTx } from '../../lib/finance/types';
import { useFin } from '../../lib/finance/useFin';
import { t } from '../../lib/i18n';
import { ACCOUNTS, BackToFinance, MonthNav, accountLabel, money, shortDate, sourceLabel, useMonthParam } from './common';

/** Every income / expense line of a month; the editor adds lines that are not in the ledger yet. */
export default function FinanceTx() {
  const { canEditFinance } = useAuth();
  const [month, setMonth] = useMonthParam();
  const [params, setParams] = useSearchParams();
  const account = params.get('a') ?? '';
  const [q, setQ] = useState('');
  const tx = useFin<FinTx>('fin_tx', dateRange(`${month}-01`, `${month}-31`));

  const accounts = useMemo(() => {
    const m = new Map<string, string>();
    for (const [a, name] of ACCOUNTS) m.set(a, name);
    for (const r of tx.items) m.set(r.account, r.accountName);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [tx.items]);

  const rows = tx.items
    .filter((r) => !account || r.account === account)
    .filter((r) => !q.trim() || `${r.party ?? ''} ${r.note ?? ''} ${r.accountName} ${r.ref ?? ''}`.includes(q.trim()))
    .sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? 1 : -1));
  const s = summarize(rows, `${month}-01`, `${month}-31`);

  const setAccount = (a: string) => {
    const p = new URLSearchParams(params);
    if (a) p.set('a', a);
    else p.delete('a');
    setParams(p, { replace: true });
  };

  return (
    <>
      <BackToFinance />
      <h1>{t('🧾 הכנסות והוצאות')}</h1>
      <MonthNav month={month} onChange={setMonth} />
      {canEditFinance && <AddLine month={month} accounts={accounts} onSave={tx.save} />}
      <section className="card form">
        <div className="row">
          <select value={account} onChange={(e) => setAccount(e.target.value)} aria-label={t('קטגוריה')} style={{ flex: 1 }}>
            <option value="">{t('כל הקטגוריות')}</option>
            {accounts.map(([a, name]) => (
              <option key={a} value={a}>{accountLabel(name)}</option>
            ))}
          </select>
          <input style={{ flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('חיפוש ספק / פרטים')} aria-label={t('חיפוש')} />
        </div>
        <p className="small-text">
          {t('{n} שורות', { n: rows.length })} · {t('הכנסות {a}', { a: money(s.income.gross) })} · {t('הוצאות {b}', { b: money(s.expenses.gross + s.assets.gross) })}
          <span className="muted">{t(' (כולל מע"מ)')}</span>
        </p>
      </section>
      {tx.loading && rows.length === 0 && <p className="muted">{t('טוען…')}</p>}
      {!tx.loading && rows.length === 0 && <p className="muted empty">{t('אין שורות לחודש הזה.')}</p>}
      <ul className="fin-lines">
        {rows.map((r) => (
          <li key={r.id} className="card">
            <div className="row between">
              <strong>{r.party || accountLabel(r.accountName)}</strong>
              <strong className={r.kind === 'income' ? 'pos' : undefined}>{money(r.net + r.vat, 2)}</strong>
            </div>
            <div className="row between muted small-text">
              <span>
                {shortDate(r.date)} · {accountLabel(r.accountName)}
                {r.ref ? ` · ${t('אסמכתא {ref}', { ref: r.ref })}` : ''}
              </span>
              <span>{r.vat ? t('מזה מע"מ {v}', { v: money(r.vat, 2) }) : t('ללא מע"מ')}</span>
            </div>
            {r.note && <p className="small-text">{r.note}</p>}
            <div className="row between muted small-text">
              <span>{sourceLabel(r.source)}</span>
              {canEditFinance && r.source === 'manual' && (
                <button type="button" className="small danger" onClick={() => { if (confirm(t('למחוק את השורה?'))) void tx.remove(r.id); }}>
                  {t('מחק')}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function AddLine({ month, accounts, onSave }: { month: string; accounts: Array<[string, string]>; onSave(doc: FinTx): Promise<void> }) {
  const { user } = useAuth();
  const today = businessDate();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<FinTx['kind']>('expense');
  const [date, setDate] = useState(today.startsWith(month) ? today : `${month}-01`);
  const [amount, setAmount] = useState('');
  const [withVat, setWithVat] = useState(true);
  const [account, setAccount] = useState('200');
  const [party, setParty] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const n = Math.round(Number(amount.replace(',', '.')) * 100) / 100;
  const list = accounts.filter(([a]) => (kind === 'income' ? a.startsWith('1') : !a.startsWith('1')));

  if (!open) {
    return (
      <button type="button" className="primary wide" onClick={() => setOpen(true)}>
        {t('+ הוספת הוצאה או הכנסה')}
      </button>
    );
  }

  async function save() {
    if (!(n > 0) || !date) return;
    const { net, vat } = splitVat(n, withVat);
    const name = accounts.find(([a]) => a === account)?.[1] ?? account;
    const doc: FinTx = {
      id: `${date}|manual|${newId()}`,
      date,
      kind,
      account,
      accountName: name,
      net,
      vat,
      source: 'manual',
      by: user?.id,
      ...(party.trim() ? { party: party.trim() } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    try {
      await onSave(doc);
      setAmount('');
      setParty('');
      setNote('');
      setMsg(t('נשמר ✓'));
    } catch {
      setMsg(t('השמירה נכשלה - בדקו חיבור ונסו שוב'));
    }
  }

  return (
    <form className="card form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="seg" role="group">
        <button type="button" className={kind === 'expense' ? 'on' : ''} onClick={() => { setKind('expense'); setAccount('200'); }}>{t('הוצאה')}</button>
        <button type="button" className={kind === 'income' ? 'on' : ''} onClick={() => { setKind('income'); setAccount('110'); }}>{t('הכנסה')}</button>
      </div>
      <label>
        {t('סכום')}
        <input type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <div className="seg" role="group">
        <button type="button" className={withVat ? 'on' : ''} onClick={() => setWithVat(true)}>{t('כולל מע"מ 18%')}</button>
        <button type="button" className={!withVat ? 'on' : ''} onClick={() => setWithVat(false)}>{t('בלי מע"מ')}</button>
      </div>
      {n > 0 && withVat && (
        <p className="muted small-text">{t('לפני מע"מ {net}, מע"מ {vat}', { net: money(splitVat(n, true).net, 2), vat: money(splitVat(n, true).vat, 2) })}</p>
      )}
      <label>
        {t('תאריך')}
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label>
        {t('קטגוריה')}
        <select value={account} onChange={(e) => setAccount(e.target.value)}>
          {list.map(([a, name]) => (
            <option key={a} value={a}>{accountLabel(name)}{isAssetAccount(a) ? t(' · השקעה') : ''}</option>
          ))}
        </select>
      </label>
      <label>
        {t('ספק / לקוח / פרטים')}
        <input value={party} maxLength={120} onChange={(e) => setParty(e.target.value)} />
      </label>
      <label>
        {t('הערה (לא חובה)')}
        <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="row">
        <button type="submit" className="primary" disabled={!(n > 0) || !date}>{t('שמור')}</button>
        <button type="button" onClick={() => { setOpen(false); setMsg(''); }}>{t('סגור')}</button>
        {msg && <span className="small-text" role="status">{msg}</span>}
      </div>
      <p className="muted small-text">{t('כשהכרטסת של החודש תגיע מרואה החשבון, השורות שלה ייכנסו לצד שורות שהוזנו כאן. כדאי למחוק שורה ידנית שמופיעה גם בכרטסת, כדי שלא תיספר פעמיים.')}</p>
    </form>
  );
}
