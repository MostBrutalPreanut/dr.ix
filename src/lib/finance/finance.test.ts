import { describe, expect, it } from 'vitest';
import { parseLedger } from './ledger';
import { goalsOf, guessContent, ironTotals, parseIronDailyCsv, parseProductsCsv, parseRecipesCsv, unitsFor, wasteFromDaily, periodSummary, parseSalesCsv, recipeCost, salesByDay, splitVat, suggestedPrice, summarize, weightsFromHistory } from './calc';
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
  it('ml of a bottle sold by the unit, a serving, a piece of a carton, and waste', () => {
    const more = new Map<string, FinProduct>([
      ['gin', { id: 'gin', name: 'ג\'ין 1 ליטר', unit: 'יחידה', price: 80, content: 1000, contentUnit: 'מ"ל', source: 'drive' }],
      ['wine', { id: 'wine', name: 'יין', unit: 'בקבוק', price: 40, portions: 5, portionName: 'כוס', source: 'manual' }],
      ['soda', { id: 'soda', name: 'סודה', unit: 'קרטון 24', price: 48, content: 24, contentUnit: 'יחידות', source: 'drive' }],
      ['keg', { id: 'keg', name: 'בירה', unit: 'חבית', price: 300, content: 20000, contentUnit: 'מ"ל', wastePct: 12.5, source: 'drive' }],
      ['tomato', { id: 'tomato', name: 'עגבניות מרוסקות', unit: 'יח\' 5 ק"ג', price: 40, content: 5000, contentUnit: 'גרם', source: 'drive' }],
    ]);
    const cost = (productId: string, qty: number, unit: string) => recipeCost({ price: 0, items: [{ productId, name: '', qty, unit }] }, more).cost;
    expect(cost('gin', 60, 'מ"ל')).toBe(4.8);
    expect(cost('gin', 1, 'יחידה')).toBe(80);
    expect(cost('wine', 1, 'כוס')).toBe(8);
    expect(cost('soda', 1, 'יחידה בודדת')).toBe(2);
    expect(cost('tomato', 50, 'גרם')).toBe(0.4);
    // 300 / 20 liters = 15 a liter; with 12.5% thrown away, half a liter costs 7.5 / 0.875
    expect(cost('keg', 500, 'מ"ל')).toBe(8.57);
    expect(unitsFor(more.get('wine')!).map((u) => u.unit)).toEqual(['כוס', 'בקבוק']);
    expect(wasteFromDaily(500, 5, 20000)).toBe(12.5);
  });
  it('a prep used in a dish: cost per yield unit, and a missing yield is marked', () => {
    const products = new Map<string, FinProduct>([
      ['flour', { id: 'flour', name: 'קמח', unit: 'ק"ג', price: 4, source: 'drive' }],
      ['sugar', { id: 'sugar', name: 'סוכר', unit: 'ק"ג', price: 5, source: 'drive' }],
      ['gin', { id: 'gin', name: 'ג\'ין', unit: 'יחידה', price: 80, content: 1000, contentUnit: 'מ"ל', source: 'drive' }],
    ]);
    const dough = { id: 'dough', name: 'כדור בצק', price: 0, prep: true, yieldQty: 10, yieldUnit: 'כדור', items: [{ productId: 'flour', name: '', qty: 2, unit: 'ק"ג' }] };
    const syrup = { id: 'syrup', name: 'מי סוכר', price: 0, prep: true, yieldQty: 1600, yieldUnit: 'מ"ל', items: [{ productId: 'sugar', name: '', qty: 1, unit: 'ק"ג' }] };
    const broken = { id: 'broken', name: 'בלי תפוקה', price: 0, prep: true, items: [{ productId: 'sugar', name: '', qty: 1, unit: 'ק"ג' }] };
    const recipes = new Map([['dough', dough], ['syrup', syrup], ['broken', broken]]);
    const pizza = recipeCost({ price: 59, items: [{ recipeId: 'dough', name: '', qty: 1, unit: 'כדור' }] }, products, recipes);
    expect(pizza.cost).toBe(0.8);
    const drink = recipeCost(
      { price: 44, items: [{ productId: 'gin', name: '', qty: 60, unit: 'מ"ל' }, { recipeId: 'syrup', name: '', qty: 30, unit: 'מ"ל' }] },
      products,
      recipes,
    );
    expect(drink.cost).toBe(4.89); // 4.8 + 30 * 5/1600
    expect(recipeCost({ price: 10, items: [{ recipeId: 'broken', name: '', qty: 1, unit: 'יחידה' }] }, products, recipes).missing).toBe(true);
    // a prep that uses itself does not loop forever
    const loop = { id: 'loop', name: 'x', price: 0, prep: true, yieldQty: 1, yieldUnit: 'יחידה', items: [{ recipeId: 'loop', name: '', qty: 1, unit: 'יחידה' }] };
    expect(recipeCost(loop, products, new Map([['loop', loop]])).missing).toBe(true);
  });
  it('guesses what one unit holds', () => {
    expect(guessContent("ג'יי ג'יי וויטלי, לונדון דריי ג'ין 1 ליטר", 'יחידה')).toEqual({ content: 1000, contentUnit: 'מ"ל' });
    expect(guessContent('סטולי פרימיום ליטר', 'יחידה')).toEqual({ content: 1000, contentUnit: 'מ"ל' });
    expect(guessContent('בירה שושנע 20 ליטר חבית', "חבית 20 ל'")).toEqual({ content: 20000, contentUnit: 'מ"ל' });
    expect(guessContent('עגבניות מרוסקות במרקם עדין 5 ק"ג (6*6)', 'יח\' 5 ק"ג')).toEqual({ content: 5000, contentUnit: 'גרם' });
    expect(guessContent('ויולייף מוצרלה טבעונית גוש 400גרם', "יח' 400 גר'")).toEqual({ content: 400, contentUnit: 'גרם' });
    expect(guessContent('סודה 275 מ"ל בקבוק 24 יח\'', 'קרטון 24')).toEqual({ content: 24, contentUnit: 'יחידות' });
    expect(guessContent('נשר מאלט ח"פ 330 בקבוק שישייה', 'מארז 4 שישיות')).toEqual({ content: 24, contentUnit: 'יחידות' });
    expect(guessContent('בירה קסטיל רוז\' 330 מ"ל', 'בקבוק')).toEqual({ content: 330, contentUnit: 'מ"ל' });
    expect(guessContent('טקילה קוארבו אספסיאל סילבר ליטר 100 ס"ל 35%', 'יחידה')).toEqual({ content: 1000, contentUnit: 'מ"ל' });
    expect(guessContent('עמיאל ארק אורגינל 70 סל', 'יחידה')).toEqual({ content: 700, contentUnit: 'מ"ל' });
    expect(guessContent('שוקולית בקופסא 500ג עלית', 'יחידה')).toEqual({ content: 500, contentUnit: 'גרם' });
    expect(guessContent("מרגריטה זוגית פיצה איטליה 28 יח - 430 גר'", 'ארגז')).toEqual({ content: 28, contentUnit: 'יחידות' });
    expect(guessContent('סוכר מקלות לבן- 1000 יח', 'יחידה')).toEqual({ content: 1000, contentUnit: 'יחידות' });
    expect(guessContent('6 לימונים', 'יחידה')).toBeNull();
    expect(guessContent('מוצרלה', 'ק"ג')).toBeNull();
  });
  it('suggested menu price', () => {
    expect(suggestedPrice(9, 30, 0.18)).toBe(36); // 9 / 0.3 = 30, with VAT 35.4 -> 36
  });
});

describe('recipes file', () => {
  it('dishes, preps and products by supplier + name', () => {
    const products = new Map<string, FinProduct>([['drive|טמפו|קמח', { id: 'drive|טמפו|קמח', name: 'קמח', supplier: 'טמפו', unit: 'ק"ג', price: 4, source: 'drive' }]]);
    const csv = 'מנה,סוג,קטגוריה,מחיר,תפוקה,יחידת תפוקה,מרכיב,ספק,כמות,יחידה,עלות\n' +
      'כדור בצק,הכנה,,,10,כדור,קמח,טמפו,2,ק"ג,\n' +
      'מרגריטה,מנה,פיצות,49,,,כדור בצק,,1,כדור,\n' +
      'מרגריטה,,,,,,שמן זית,,5,מ"ל,0.04\n' +
      'מרגריטה,,,,,,פרמזן,,2,גרם,\n';
    const { recipes, unmatched } = parseRecipesCsv(csv, products);
    expect(recipes.map((r) => [r.name, !!r.prep, r.price, r.items.length])).toEqual([['כדור בצק', true, 0, 1], ['מרגריטה', false, 49, 3]]);
    const pizza = recipes[1];
    expect(pizza.items[0].recipeId).toBe(recipes[0].id);
    expect(pizza.items[1].cost).toBe(0.04);
    expect(unmatched).toEqual(['פרמזן']);
    const map = new Map(recipes.map((r) => [r.id, r]));
    expect(recipeCost(pizza, products, map).cost).toBe(1); // 8/10 + 5 * 0.04
  });
  it('a product imported after the dishes still gives its price', () => {
    const csv = 'recipe,ingredient,supplier,qty,unit\nמרגריטה,קמח,טמפו,1,ק"ג\n';
    const { recipes, unmatched } = parseRecipesCsv(csv, new Map());
    expect(unmatched).toEqual(['קמח (טמפו)']);
    expect(recipeCost(recipes[0], new Map()).missing).toBe(true);
    const later = new Map<string, FinProduct>([['drive|טמפו|קמח', { id: 'drive|טמפו|קמח', name: 'קמח', supplier: 'טמפו', unit: 'ק"ג', price: 4, source: 'drive' }]]);
    const c = recipeCost(recipes[0], later);
    expect([c.cost, c.missing]).toEqual([4, false]);
  });
  it('a product with no supplier is found by its name', () => {
    const products = new Map<string, FinProduct>([['drive||מאצה', { id: 'drive||מאצה', name: 'מאצה', unit: 'ק"ג', price: 1000, source: 'manual' }]]);
    const { recipes, unmatched } = parseRecipesCsv('recipe,ingredient,qty,unit\nלאטה,מאצה,2,גרם\n', products);
    expect(unmatched).toEqual([]);
    expect(recipeCost(recipes[0], products).cost).toBe(2);
  });
});

describe('IRON daily summary', () => {
  // the layout of IRON's export (made-up numbers); the last two columns come in either order
  const CSV =
    '"תאריך","מספר Z","עסקאות","סועדים","מחזור כולל מע""מ","מע""מ","מכירות לפני מע""מ","הנחות","זיכויים","נטו אחרי זיכויים","טיפים","כרטיס אשראי","מזומן","אחר","שובר","העברה בנקאית"\n' +
    '"2026-10-01","19","32","69","1180.00","180.00","1000.00","10.00","14.00","1166.00","100.00","1000.00","166.00","0.00","14.00","0.00"\n' +
    '"2026-10-02","20, 21","10","0","590.00","90.00","500.00","0.00","0.00","590.00","50.00","500.00","40.00","0.00","0.00","50.00"\n';
  it('reads the days by header, the sales are the net after refunds', () => {
    const days = parseIronDailyCsv(CSV);
    expect(days.map((d) => [d.id, d.total, d.guests])).toEqual([['2026-10-01|iron', 1166, 69], ['2026-10-02|iron', 590, undefined]]);
    expect(days[0].iron).toMatchObject({ z: '19', transactions: 32, gross: 1180, vat: 180, refunds: 14, tips: 100, voucher: 14, transfer: 0 });
    expect(days[1].iron).toMatchObject({ z: '20, 21', voucher: 0, transfer: 50 });
  });
  it('adds up a period and wins over the other sources of a day', () => {
    const days = parseIronDailyCsv(CSV);
    const tot = ironTotals(days, '2026-10-01', '2026-10-31')!;
    expect([tot.days, tot.total, tot.transactions, tot.tips, tot.guests, tot.card]).toEqual([2, 1756, 42, 150, 69, 1500]);
    const byDay = salesByDay([...days, { id: '2026-10-01|z', date: '2026-10-01', total: 9999, source: 'z' }]);
    expect(byDay.get('2026-10-01')).toBe(1166);
    expect(ironTotals(days, '2026-11-01', '2026-11-30')).toBeNull();
  });
  it('another file is not taken for IRON', () => {
    expect(parseIronDailyCsv('date,total\n2026-10-01,100\n')).toEqual([]);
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
