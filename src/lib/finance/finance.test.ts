import { describe, expect, it } from 'vitest';
import { parseLedger } from './ledger';
import { goalsOf, parseProductsCsv, periodSummary, parseSalesCsv, recipeCost, salesByDay, splitVat, suggestedPrice, summarize, weightsFromHistory } from './calc';
import { parseCsv } from './csv';
import type { FinProduct } from './types';

// The layout of the accountant's export (made-up numbers).
const LEDGER = `03/08/2026,כרטסת חשבונות,,,,,,,,,,
,שנת המס: 2026,,,,,,,,,,
,"הסכומים בכרטיסי הכנסות והוצאות אינם כוללים מע""מ",,,,,,,,,,
110,הכנסות,,,,,,,,,,
חשבון,תא. אסמכתא,תא. ערך,אסמכתא,שורה/פקודה,פרטים,כמות,חובה,זכות,"סכום מע""מ","אחוז מע""מ",יתרה
110,01/01/26,31/01/26,60935,2,לקוח א,0.00,0.00,100.00,18.00,,100
110,25/01/26,31/01/26,60990,9,לקוח ב,0.00,50.00,0.00,-9.00,,50
110,31/01/26,31/01/26,0,2,הכנסות קופה 01.26,0.00,0.00,"10,000.00","1,800.00",,10050
שורות: 3,,,,,סהכ לחשבון,0.00,50.00,"10,100.00",,,
200,קניות סחורה,,,,,,,,,,
חשבון,תא. אסמכתא,תא. ערך,אסמכתא,שורה/פקודה,פרטים,כמות,חובה,זכות,"סכום מע""מ","אחוז מע""מ",יתרה
200,05/01/26,31/01/26,3344,103,"ספק ""א"" בע""מ",0.00,"1,000.00",0.00,180.00,,-1000
200,29/01/26,31/01/26,3345,104,ספק ב,0.00,0.00,200.00,-36.00,,-800
250,שכר עבודה,,,,,,,,,,
250,31/01/26,31/01/26,0,1,שכר עבודה,0.00,"5,000.00",0.00,0.00,,-5000
700,רכישת ציוד ונכסים,,,,,,,,,,
700,20/01/26,31/01/26,31888,123,לוחות עץ,0.00,"1,000.00",0.00,180.00,,-1000
`;

describe('ledger import', () => {
  const p = parseLedger(LEDGER);
  it('reads the year, every line and the account names', () => {
    expect(p.year).toBe(2026);
    expect(p.rows).toHaveLength(7);
    expect(p.accounts.map((a) => `${a.account} ${a.name} ${a.count}`)).toEqual(['110 הכנסות 3', '200 קניות סחורה 2', '250 שכר עבודה 1', '700 רכישת ציוד ונכסים 1']);
    expect(p.rows.find((r) => r.ref === '3344')?.party).toBe('ספק "א" בע"מ');
    expect(p.from).toBe('2026-01-01');
    expect(p.to).toBe('2026-01-31');
  });
  it('income is credit minus debit, expenses debit minus credit, VAT keeps its sign', () => {
    const refund = p.rows.find((r) => r.ref === '60990')!;
    expect([refund.kind, refund.net, refund.vat]).toEqual(['income', -50, -9]);
    const credit = p.rows.find((r) => r.ref === '3345')!;
    expect([credit.kind, credit.net, credit.vat]).toEqual(['expense', -200, -36]);
  });
  it('ids start with the date and carry the tax year, so a new file of the same year replaces the old one', () => {
    for (const r of p.rows) {
      expect(r.id.startsWith(r.date)).toBe(true);
      expect(r.source).toBe('ledger:2026');
    }
    expect(new Set(p.rows.map((r) => r.id)).size).toBe(p.rows.length);
  });
  it('the profit is what is left after the VAT is paid', () => {
    const s = summarize(p.rows, '2026-01-01', '2026-01-31');
    expect(s.income).toEqual({ net: 10050, vat: 1809, gross: 11859 });
    expect(s.expenses).toEqual({ net: 5800, vat: 144, gross: 5944 });
    expect(s.assets).toEqual({ net: 1000, vat: 180, gross: 1180 });
    expect(s.vatToPay).toBe(1809 - 144 - 180);
    // gross in - gross out - VAT to pay = net in - net out
    expect(s.profit).toBe(4250);
    expect(s.income.gross - s.expenses.gross - s.vatToPay - s.assets.gross).toBeCloseTo(s.afterAssets, 2);
    expect(s.afterAssets).toBe(3250);
  });
  it('a month without ledger income takes the register sales; a month with it does not', () => {
    const days = new Map([['2026-01-10', 1180], ['2026-02-10', 2360]]);
    const jan = periodSummary(p.rows, days, '2026-01-01', '2026-01-31');
    expect(jan.fromSales).toBe(false);
    expect(jan.income.gross).toBe(11859);
    const feb = periodSummary(p.rows, days, '2026-02-01', '2026-02-28');
    expect(feb.fromSales).toBe(true);
    expect(feb.income).toEqual({ net: 2000, vat: 360, gross: 2360 });
    expect(feb.profit).toBe(2000);
  });
  it('a line outside the dates is not counted', () => {
    expect(summarize(p.rows, '2026-01-02', '2026-01-30').count).toBe(4);
  });
});

describe('csv', () => {
  it('quotes, commas and line breaks', () => {
    expect(parseCsv('a,"b,c","d ""e"""\r\n1,"2\n3",4')).toEqual([['a', 'b,c', 'd "e"'], ['1', '2\n3', '4']]);
  });
  it('VAT split', () => {
    expect(splitVat(118, true)).toEqual({ net: 100, vat: 18 });
    expect(splitVat(500, false)).toEqual({ net: 500, vat: 0 });
  });
});

describe('goals', () => {
  // 2026-12: Tuesday the 1st; Sundays 6, 13, 20, 27
  const weights = [0, 1, 1, 1, 1, 1, 1];
  it('a month goal is split by the weekday weights, Sunday gets nothing', () => {
    const g = goalsOf([{ id: 'month|2026-12', period: 'month', key: '2026-12', amount: 27000 }], weights);
    expect(g.day('2026-12-06')).toBe(0);
    expect(g.day('2026-12-07')).toBe(1000); // 27 open days
    expect(g.month('2026-12')).toBe(27000);
    expect(g.isSet('month', '2026-12')).toBe(true);
  });
  it('a week goal beats the month goal, a day goal beats both', () => {
    const g = goalsOf(
      [
        { id: 'month|2026-12', period: 'month', key: '2026-12', amount: 27000 },
        { id: 'week|2026-12-06', period: 'week', key: '2026-12-06', amount: 12000 },
        { id: 'day|2026-12-11', period: 'day', key: '2026-12-11', amount: 5000 },
      ],
      weights,
    );
    expect(g.day('2026-12-08')).toBe(2000);
    expect(g.day('2026-12-11')).toBe(5000);
    expect(g.week('2026-12-06')).toBe(12000);
    expect(g.day('2026-12-14')).toBe(1000);
  });
  it('no goal at all', () => {
    const g = goalsOf([], weights);
    expect(g.day('2026-12-08')).toBeNull();
    expect(g.month('2026-12')).toBeNull();
  });
  it('weights from history keep Sunday closed', () => {
    const byDay = new Map<string, number>();
    for (let i = 0; i < 70; i++) {
      const d = new Date(Date.UTC(2025, 0, 5 + i)).toISOString().slice(0, 10); // 2025-01-05 is a Sunday
      byDay.set(d, i % 7 === 5 ? 2000 : 1000);
    }
    const w = weightsFromHistory(byDay);
    expect(w[0]).toBe(0);
    expect(w[5]).toBeCloseTo(2 * w[1], 1);
  });
  it('the register wins over a typed number on the same day', () => {
    const m = salesByDay([
      { id: 'a', date: '2026-12-01', total: 100, source: 'manual' },
      { id: 'b', date: '2026-12-01', total: 120, source: 'iron' },
      { id: 'c', date: '2026-12-02', total: 90, source: 'z' },
    ]);
    expect(m.get('2026-12-01')).toBe(120);
    expect(m.get('2026-12-02')).toBe(90);
  });
});

describe('recipes', () => {
  const products = new Map<string, FinProduct>([
    ['cheese', { id: 'cheese', name: 'מוצרלה', unit: 'ק"ג', price: 40, source: 'drive' }],
    ['dough', { id: 'dough', name: 'בצק', unit: 'יחידה', price: 3, source: 'drive' }],
  ]);
  it('grams of a product sold by the kilo, cost % of the price without VAT', () => {
    const c = recipeCost(
      {
        price: 59,
        items: [
          { productId: 'cheese', name: '', qty: 120, unit: 'גרם' },
          { productId: 'dough', name: '', qty: 1, unit: 'יחידה' },
          { name: 'רוטב', qty: 1, unit: 'מנה', cost: 1.2 },
        ],
      },
      products,
    );
    expect(c.cost).toBe(9);
    expect(c.netPrice).toBe(50);
    expect(c.costPct).toBe(18);
    expect(c.margin).toBe(41);
    expect(c.missing).toBe(false);
  });
  it('an ingredient without a price is marked', () => {
    expect(recipeCost({ price: 10, items: [{ name: 'x', qty: 1, unit: 'יחידה' }] }, products).missing).toBe(true);
  });
  it('suggested menu price', () => {
    expect(suggestedPrice(9, 30, 0.18)).toBe(36); // 9 / 0.3 = 30, with VAT 35.4 -> 36
  });
});

describe('imports', () => {
  it('daily sales', () => {
    const s = parseSalesCsv('date,total,guests,note\n2025-01-02,"2,795",38,\n13/01/2025,1392,,\n2025-01-03,0,,', 'z');
    expect(s).toEqual([
      { id: '2025-01-02|z', date: '2025-01-02', total: 2795, guests: 38, source: 'z' },
      { id: '2025-01-13|z', date: '2025-01-13', total: 1392, source: 'z' },
    ]);
  });
  it('products by header, stable ids', () => {
    const p = parseProductsCsv('name,supplier,unit,price,orders\nמוצרלה,טמפו,ק"ג,38.5,12\n,x,y,1,\nבלי מחיר,a,b,,');
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ id: 'drive|טמפו|מוצרלה', name: 'מוצרלה', supplier: 'טמפו', unit: 'ק"ג', price: 38.5, orders: 12, source: 'drive' });
  });
});
