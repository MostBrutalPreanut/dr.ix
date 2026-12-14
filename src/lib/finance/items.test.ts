import { describe, expect, it } from 'vitest';
import { NO_COST, UNLINKED, categoryStats, itemStats, itemsFor, linkItems, normName, parseItemsCsv, periodFromName } from './items';
import type { FinItems, FinProduct, FinRecipe } from './types';

// The layout of IRON's items report (made-up numbers).
const ITEMS = `"פריט","קטגוריה","כמות","מחזור נטו"
"כניסה רגילה","🎟️ כניסה","10","300"
"פיצה מרגריטה","🍕 פיצות","4","176"
"TA מרגריטה","TakeAway","1","44"
"טוכר וייס – חצי","🍺 בירות מהחבית","5","125"
"קוקטייל הבית","🍸 קוקטיילים","2","80"
`;

const report = (from: string, to: string, qty = 1): FinItems => ({
  id: `${from}|${to}`,
  from,
  to,
  source: 'iron',
  items: [{ name: 'פופקורן', category: 'נשנושים', qty, net: qty * 10 }],
});

describe('IRON items report', () => {
  it('reads the columns by header', () => {
    const lines = parseItemsCsv(ITEMS);
    expect(lines).toHaveLength(5);
    expect(lines[1]).toEqual({ name: 'פיצה מרגריטה', category: '🍕 פיצות', qty: 4, net: 176 });
    expect(parseItemsCsv('"a","b"\n"1","2"')).toEqual([]);
  });

  it('takes the dates from the file name', () => {
    expect(periodFromName('report-items-2026-11-29-2026-12-05.csv')).toEqual({ from: '2026-11-29', to: '2026-12-05' });
    expect(periodFromName('report-items (1).csv')).toBeNull();
  });

  it('uses the exact report, or the reports inside the period that do not overlap', () => {
    const all = [report('2026-11-01', '2026-11-30', 100), report('2026-11-01', '2026-11-07', 3), report('2026-11-08', '2026-11-14', 4), report('2026-11-05', '2026-11-12', 9)];
    expect(itemsFor(all, '2026-11-01', '2026-11-30')).toMatchObject({ exact: true, lines: [{ qty: 100 }] });
    const two = itemsFor(all, '2026-11-01', '2026-11-14')!;
    expect(two.exact).toBe(false);
    // the 8-day report is the biggest one inside; the two weeks overlap it and are left out
    expect(two.parts).toEqual([{ from: '2026-11-05', to: '2026-11-12' }]);
    expect(itemsFor(all, '2026-12-01', '2026-12-31')).toBeNull();
  });
});

describe('items and dishes', () => {
  const dish = (id: string, name: string, price = 52): FinRecipe => ({ id, name, price, items: [{ name: 'x', qty: 1, unit: 'יחידה', cost: 10 }] });
  const recipes = [dish('m', 'מרגריטה'), dish('t', 'טוכר חצי', 28), dish('s', 'שוקו', 14)];

  it('matches register names with dish names', () => {
    expect(normName('TA פיצה מרגריטה')).toBe('מרגריטה');
    expect(normName('טוכר וייס – חצי')).toBe('טוכר חצי');
    expect(normName('Camel Up!')).toBe('camel up');
    const m = linkItems(['פיצה מרגריטה', 'טוכר וייס – חצי', 'שוקו חם', 'קוקטייל הבית'], recipes, {});
    expect(m.get('פיצה מרגריטה')).toEqual({ link: 'm', auto: true });
    expect(m.get('טוכר וייס – חצי')?.link).toBe('t');
    expect(m.get('שוקו חם')?.link).toBe('s');
    expect(m.get('קוקטייל הבית')?.link).toBeNull();
  });

  it('a link typed in the app wins, also for the takeaway name', () => {
    const m = linkItems(['שוקו חם', 'קוקטייל הבית', 'TA קוקטייל הבית', 'שבט לאגר – חצי'], [...recipes, dish('sh', 'שבט חצי', 28)], { 'שוקו חם': UNLINKED, 'קוקטייל הבית': 'm' });
    expect(m.get('שוקו חם')).toEqual({ link: null, auto: false });
    expect(m.get('קוקטייל הבית')).toEqual({ link: 'm', auto: false });
    expect(m.get('TA קוקטייל הבית')).toEqual({ link: 'm', auto: false });
    expect(m.get('שבט לאגר – חצי')).toEqual({ link: 'sh', auto: true });
  });

  it('works out the gross profit by item and the shares by category', () => {
    const stats = itemStats(parseItemsCsv(ITEMS), recipes, [] as FinProduct[], { 'כניסה רגילה': NO_COST });
    const pizza = stats.find((s) => s.name === 'פיצה מרגריטה')!;
    expect(pizza).toMatchObject({ cost: 40, profit: 136, gross: 207.68 });
    // entrance costs nothing; an unknown item counts as all profit
    expect(stats.find((s) => s.name === 'כניסה רגילה')).toMatchObject({ cost: 0, profit: 300 });
    expect(stats.find((s) => s.name === 'קוקטייל הבית')).toMatchObject({ cost: null, profit: 80 });
    // the takeaway item is the same dish
    expect(stats.find((s) => s.name === 'TA מרגריטה')).toMatchObject({ cost: 10, profit: 34 });
    const cats = categoryStats(stats);
    expect(cats.map((c) => c.category)).toEqual(['🎟️ כניסה', '🍕 פיצות', '🍺 בירות מהחבית', '🍸 קוקטיילים', 'TakeAway']);
    expect(cats.reduce((a, c) => a + c.netShare, 0)).toBeCloseTo(100);
    expect(cats.reduce((a, c) => a + c.profitShare, 0)).toBeCloseTo(100);
    const beer = cats.find((c) => c.category === '🍺 בירות מהחבית')!;
    expect(beer.profit).toBe(75);
    expect(cats.find((c) => c.category === '🍸 קוקטיילים')!.unknownNet).toBe(80);
  });
});
