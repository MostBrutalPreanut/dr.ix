import { num, parseCsv } from './csv';
import type { FinTx } from './types';

export interface LedgerAccount {
  account: string;
  name: string;
  kind: FinTx['kind'];
  count: number;
  net: number;
  vat: number;
}

export interface ParsedLedger {
  year: number;
  rows: FinTx[];
  accounts: LedgerAccount[];
  from: string;
  to: string;
}

/** Income accounts of the Israeli chart of accounts start with 1 (110 הכנסות, 114 פטורות ...). */
export const isIncomeAccount = (account: string) => account.startsWith('1');

const DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/;

function isoDate(s: string): string | null {
  const m = DATE.exec(s.trim());
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

/** The ledger's source tag: one per tax year, so that importing a newer file of the same year replaces it. */
export const ledgerSource = (year: number) => `ledger:${year}`;

/**
 * The accountant's ledger export (כרטסת חשבונות, CSV): a block per account
 * ("200,קניות סחורה" then a header row, then lines "account, doc date, value date, ref, line, details,
 * quantity, debit, credit, VAT, VAT %, balance"). Amounts in income / expense accounts are before VAT.
 */
export function parseLedger(text: string): ParsedLedger {
  const table = parseCsv(text);
  const names = new Map<string, string>();
  const rows: FinTx[] = [];
  const seen = new Map<string, number>();
  let year = 0;

  for (const r of table) {
    const joined = r.join(' ');
    const y = /שנת המס:\s*(\d{4})/.exec(joined);
    if (y) year = Number(y[1]);
    const account = (r[0] ?? '').trim();
    if (!/^\d+$/.test(account)) continue;
    const date = isoDate(r[1] ?? '');
    if (!date) {
      // the title of an account block: "200,קניות סחורה"
      const name = (r[1] ?? '').trim();
      if (name && !/^\d/.test(name)) names.set(account, name);
      continue;
    }
    const debit = num(r[7]);
    const credit = num(r[8]);
    const vat = Math.round(num(r[9]) * 100) / 100;
    const income = isIncomeAccount(account);
    const net = Math.round((income ? credit - debit : debit - credit) * 100) / 100;
    if (net === 0 && vat === 0) continue;
    const ref = (r[3] ?? '').trim();
    const line = (r[4] ?? '').trim();
    let id = `${date}|L|${account}|${ref}|${line}`;
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    if (n > 1) id += `|${n}`;
    rows.push({
      id,
      date,
      kind: income ? 'income' : 'expense',
      account,
      accountName: names.get(account) ?? account,
      party: (r[5] ?? '').trim() || undefined,
      ref: ref && ref !== '0' ? ref : undefined,
      net,
      vat,
      source: '',
    });
  }

  if (!year && rows.length > 0) {
    const counts = new Map<number, number>();
    for (const row of rows) counts.set(Number(row.date.slice(0, 4)), (counts.get(Number(row.date.slice(0, 4))) ?? 0) + 1);
    year = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }
  const source = ledgerSource(year);
  for (const row of rows) {
    row.source = source;
    row.id = row.id.replace('|L|', `|${source}|`);
    if (row.party === undefined) delete row.party;
    if (row.ref === undefined) delete row.ref;
  }

  const byAccount = new Map<string, LedgerAccount>();
  for (const row of rows) {
    const a = byAccount.get(row.account) ?? { account: row.account, name: row.accountName, kind: row.kind, count: 0, net: 0, vat: 0 };
    a.count += 1;
    a.net = Math.round((a.net + row.net) * 100) / 100;
    a.vat = Math.round((a.vat + row.vat) * 100) / 100;
    byAccount.set(row.account, a);
  }
  const dates = rows.map((r) => r.date).sort();
  return {
    year,
    rows,
    accounts: [...byAccount.values()].sort((a, b) => a.account.localeCompare(b.account)),
    from: dates[0] ?? '',
    to: dates[dates.length - 1] ?? '',
  };
}
