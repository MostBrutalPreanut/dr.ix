import { addDays, weekStart, weekdayOf } from '../dates';
import { num, parseCsv } from './csv';
import type { ContentUnit, FinGoal, IronDay, FinProduct, FinRecipe, FinSale, FinTx, RecipeItem } from './types';

export const VAT_RATE = 0.18;

const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- months

export const monthOf = (date: string) => date.slice(0, 7);

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthDays(month: string): string[] {
  const out: string[] = [];
  for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) out.push(d);
  return out;
}

/** The id range of the documents of a period (ids start with the date). */
export const dateRange = (from: string, to: string) => ({ from, to: `${to}~` });

// ---------------------------------------------------------------- profit and loss

/** Accounts 700-799 (רכישת ציוד ונכסים ...) are investments, shown apart from the running expenses. */
export const isAssetAccount = (account: string) => /^7\d\d$/.test(account);

export interface Amounts {
  net: number;
  vat: number;
  gross: number;
}

export interface AccountTotal extends Amounts {
  account: string;
  name: string;
  kind: FinTx['kind'];
  asset: boolean;
  count: number;
}

export interface Summary {
  income: Amounts;
  /** running expenses (without investments) */
  expenses: Amounts;
  /** equipment and renovation (accounts 7xx) */
  assets: Amounts;
  /** VAT collected on income minus VAT paid on expenses and equipment (an estimate of the VAT report) */
  vatToPay: number;
  /** income minus running expenses, both before VAT: what is really left after paying the VAT */
  profit: number;
  /** profit after the equipment / renovation purchases too */
  afterAssets: number;
  byAccount: AccountTotal[];
  count: number;
}

const zero = (): Amounts => ({ net: 0, vat: 0, gross: 0 });
function add(a: Amounts, net: number, vat: number) {
  a.net = r2(a.net + net);
  a.vat = r2(a.vat + vat);
  a.gross = r2(a.net + a.vat);
}

/**
 * Sums the lines between two dates (inclusive). Everything is kept before VAT and with its VAT, so the
 * screens can show amounts including VAT and still say how much of it is the VAT that goes to the state.
 */
export function summarize(tx: FinTx[], from: string, to: string): Summary {
  const s: Summary = { income: zero(), expenses: zero(), assets: zero(), vatToPay: 0, profit: 0, afterAssets: 0, byAccount: [], count: 0 };
  const acc = new Map<string, AccountTotal>();
  for (const t of tx) {
    if (t.date < from || t.date > to) continue;
    s.count += 1;
    const asset = t.kind === 'expense' && isAssetAccount(t.account);
    add(t.kind === 'income' ? s.income : asset ? s.assets : s.expenses, t.net, t.vat);
    const key = `${t.kind}|${t.account}`;
    const a = acc.get(key) ?? { account: t.account, name: t.accountName, kind: t.kind, asset, count: 0, ...zero() };
    a.count += 1;
    add(a, t.net, t.vat);
    acc.set(key, a);
  }
  s.vatToPay = r2(s.income.vat - s.expenses.vat - s.assets.vat);
  s.profit = r2(s.income.net - s.expenses.net);
  s.afterAssets = r2(s.profit - s.assets.net);
  s.byAccount = [...acc.values()].sort((a, b) => (a.kind === b.kind ? b.gross - a.gross : a.kind === 'income' ? -1 : 1));
  return s;
}

export const SALES_ACCOUNT = 'sales';

export interface PeriodSummary extends Summary {
  /** some month of the period had no income in the ledger, so its register sales were used */
  fromSales: boolean;
}

/**
 * Like summarize, but a month that has no income lines in the ledger at all (the 2025 expense file, or a
 * month whose ledger has not arrived yet) takes its income from the register's daily sales (including VAT).
 */
export function periodSummary(tx: FinTx[], byDay: Map<string, number>, from: string, to: string, rate = VAT_RATE): PeriodSummary {
  const s = summarize(tx, from, to);
  const incomeMonths = new Set(tx.filter((t) => t.kind === 'income').map((t) => monthOf(t.date)));
  let gross = 0;
  for (const [d, total] of byDay) {
    if (d >= from && d <= to && !incomeMonths.has(monthOf(d))) gross += total;
  }
  gross = r2(gross);
  if (gross <= 0) return { ...s, fromSales: false };
  const net = r2(gross / (1 + rate));
  add(s.income, net, r2(gross - net));
  const a: AccountTotal = { account: SALES_ACCOUNT, name: 'מכירות בקופה', kind: 'income', asset: false, count: 1, ...zero() };
  add(a, net, r2(gross - net));
  s.byAccount = [a, ...s.byAccount];
  s.count += 1;
  s.vatToPay = r2(s.income.vat - s.expenses.vat - s.assets.vat);
  s.profit = r2(s.income.net - s.expenses.net);
  s.afterAssets = r2(s.profit - s.assets.net);
  return { ...s, fromSales: true };
}

/** False when the period has no expense lines yet (e.g. register sales only), so profit means nothing. */
export function hasCosts(s: Summary): boolean {
  return s.expenses.gross !== 0 || s.assets.gross !== 0;
}

/** Splits an amount the person typed into before-VAT and VAT. */
export function splitVat(amount: number, withVat: boolean, rate = VAT_RATE): { net: number; vat: number } {
  if (!withVat) return { net: r2(amount), vat: 0 };
  const net = r2(amount / (1 + rate));
  return { net, vat: r2(amount - net) };
}

// ---------------------------------------------------------------- sales and goals

/** Total sales per business day (several sources on one day: the register wins over a typed number). */
export function salesByDay(sales: FinSale[]): Map<string, number> {
  return new Map([...bestSaleByDay(sales).entries()].map(([d, s]) => [d, s.total]));
}

/** The one record that counts for each day: the register wins over a typed number, which wins over the old Z sheets. */
export function bestSaleByDay(sales: FinSale[]): Map<string, FinSale> {
  const rank = (s: string) => (s === 'iron' ? 3 : s === 'manual' ? 2 : 1);
  const best = new Map<string, FinSale>();
  for (const s of sales) {
    const b = best.get(s.date);
    if (!b || rank(s.source) > rank(b.source)) best.set(s.date, s);
  }
  return best;
}

/** Closed on Sunday; the other days roughly as the café works. Used when there is no history. */
export const DEFAULT_WEIGHTS = [0, 0.8, 1, 1, 1.6, 2, 1.6];

/**
 * Each weekday's share of the sales from history (average of the open days of that weekday).
 * Sunday stays 0 (closed) - a Sunday event does not count as a working day.
 */
export function weightsFromHistory(byDay: Map<string, number>): number[] {
  const sum = [0, 0, 0, 0, 0, 0, 0];
  const n = [0, 0, 0, 0, 0, 0, 0];
  for (const [d, total] of byDay) {
    if (total <= 0) continue;
    const w = weekdayOf(d);
    sum[w] += total;
    n[w] += 1;
  }
  if (n.reduce((a, b) => a + b, 0) < 28) return DEFAULT_WEIGHTS;
  const avg = sum.map((s, i) => (n[i] ? s / n[i] : 0));
  avg[0] = 0;
  const mean = avg.reduce((a, b) => a + b, 0) / avg.filter((x) => x > 0).length;
  return avg.map((x) => Math.round((x / mean) * 100) / 100);
}

export const goalId = (period: FinGoal['period'], key: string) => `${period}|${key}`;

export interface Goals {
  day(date: string): number | null;
  week(sunday: string): number | null;
  month(month: string): number | null;
  /** was this goal typed for this exact period (not worked out from a bigger one)? */
  isSet(period: FinGoal['period'], key: string): boolean;
}

/**
 * Daily goals come from (first that exists): the day's own goal, the week's goal split by the weekday
 * weights, the month's goal split by the weekday weights over the month's days.
 */
export function goalsOf(goals: FinGoal[], weights: number[]): Goals {
  const map = new Map(goals.map((g) => [g.id, g.amount]));
  const w = (d: string) => weights[weekdayOf(d)] ?? 0;
  const days7 = (sunday: string) => Array.from({ length: 7 }, (_, i) => addDays(sunday, i));

  const day = (date: string): number | null => {
    const own = map.get(goalId('day', date));
    if (own !== undefined) return own;
    const sunday = weekStart(date);
    const wk = map.get(goalId('week', sunday));
    if (wk !== undefined) {
      const total = days7(sunday).reduce((a, d) => a + w(d), 0);
      return total > 0 ? Math.round((wk * w(date)) / total) : 0;
    }
    const m = map.get(goalId('month', date.slice(0, 7)));
    if (m !== undefined) {
      const total = monthDays(date.slice(0, 7)).reduce((a, d) => a + w(d), 0);
      return total > 0 ? Math.round((m * w(date)) / total) : 0;
    }
    return null;
  };
  const sumDays = (days: string[]) => {
    const vals = days.map(day);
    return vals.every((v) => v === null) ? null : vals.reduce<number>((a, v) => a + (v ?? 0), 0);
  };
  return {
    day,
    week: (sunday) => map.get(goalId('week', sunday)) ?? sumDays(days7(sunday)),
    month: (month) => map.get(goalId('month', month)) ?? sumDays(monthDays(month)),
    isSet: (period, key) => map.has(goalId(period, key)),
  };
}

// ---------------------------------------------------------------- recipes

const KG = /^(ק"ג|קג|ק״ג|kg)$/i;
const LITER = /^(ליטר|ל'|l|liter)$/i;
export const CONTENT_UNITS: ContentUnit[] = ['גרם', 'מ"ל', 'יחידות'];
/** The name of one piece out of a pack (a bottle out of a carton). */
export const PIECE = 'יחידה בודדת';

/** What one unit of the product holds: explicit, or 1000 for a product sold by the kilo or the liter. */
export function contentOf(p: Pick<FinProduct, 'unit' | 'content' | 'contentUnit'>): { qty: number; unit: ContentUnit } | null {
  const u = p.unit.trim();
  if (KG.test(u)) return { qty: 1000, unit: 'גרם' };
  if (LITER.test(u)) return { qty: 1000, unit: 'מ"ל' };
  if (p.content && p.content > 0 && p.contentUnit) return { qty: p.content, unit: p.contentUnit };
  return null;
}

/**
 * The units a recipe line can use for a product, with how many of the product's units one of them is.
 * Grams / ml / single pieces come from what the unit holds, servings from `portions`.
 */
export function unitsFor(p: Pick<FinProduct, 'unit' | 'content' | 'contentUnit' | 'portions' | 'portionName'>): Array<{ unit: string; factor: number }> {
  const out: Array<{ unit: string; factor: number }> = [];
  const c = contentOf(p);
  if (c?.unit === 'גרם') out.push({ unit: 'גרם', factor: 1 / c.qty }, { unit: 'ק"ג', factor: 1000 / c.qty });
  if (c?.unit === 'מ"ל') out.push({ unit: 'מ"ל', factor: 1 / c.qty }, { unit: 'ליטר', factor: 1000 / c.qty });
  if (c?.unit === 'יחידות') out.push({ unit: PIECE, factor: 1 / c.qty });
  if (p.portions && p.portions > 0) out.push({ unit: p.portionName?.trim() || 'מנה', factor: 1 / p.portions });
  const own = p.unit.trim();
  if (!out.some((u) => u.unit === own)) out.push({ unit: own, factor: 1 });
  return out;
}

/** The waste % as a cost multiplier: 20% thrown away means the rest costs 1.25 times as much. */
export function wasteFactor(wastePct?: number): number {
  const w = Math.min(Math.max(wastePct ?? 0, 0), 90);
  return 1 / (1 - w / 100);
}

/** Waste % from what is thrown away a day and how many days one unit lasts (beer: 500 ml a day, a keg lasts 5 days). */
export function wasteFromDaily(perDay: number, days: number, content: number): number {
  if (!(perDay > 0 && days > 0 && content > 0)) return 0;
  return Math.min(90, Math.round(((perDay * days) / content) * 1000) / 10);
}

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const toNum = (x: string) => Number(x.replace(',', '.'));

/**
 * Guesses what one unit holds from the unit and the product name, e.g. "חבית 20 ל'" = 20000 מ"ל,
 * "קרטון 24" = 24 יחידות, "400גרם" = 400 גרם. A pack of pieces wins over a size in the name
 * (a carton of 330 ml bottles is used by the bottle).
 */
export function guessContent(name: string, unit: string): { content: number; contentUnit: ContentUnit } | null {
  const u = unit.trim();
  if (KG.test(u) || LITER.test(u)) return null;
  const pack = u.match(new RegExp(String.raw`(?:קרטון|ארגז|מארז|חבילה|אריזה|ארוז|קופסה)\D*?` + NUM));
  const sixes = u.match(new RegExp(NUM + String.raw`\s*(שישיות|רביעיות)`));
  if (sixes) {
    const inner = u.match(new RegExp(String.raw`(?:מארז|ארגז)\s*` + NUM + String.raw`\s*(?:שישיות|רביעיות)`));
    const per = sixes[2] === 'שישיות' ? 6 : 4;
    return { content: toNum(inner?.[1] ?? sixes[1]) * per, contentUnit: 'יחידות' };
  }
  if (/שישי(י)?ה/.test(u)) return { content: 6, contentUnit: 'יחידות' };
  if (/תריסר/.test(u)) return { content: 12, contentUnit: 'יחידות' };
  for (const text of [u, name]) {
    // "28 יח" in the name: the pack is used by the piece, even when the piece's weight is written too
    const pieces = text === name ? text.match(new RegExp(NUM + String.raw`\s*יח(?:'|׳|ידות)?(?![א-ת])`)) : null;
    if (pieces && toNum(pieces[1]) > 1) return { content: toNum(pieces[1]), contentUnit: 'יחידות' };
    let m = text.match(new RegExp(NUM + String.raw`\s*(?:ק"ג|קג|ק״ג|קילו|kg)`, 'i'));
    if (m) return { content: Math.round(toNum(m[1]) * 1000), contentUnit: 'גרם' };
    m = text.match(new RegExp(NUM + String.raw`\s*(?:גרם|גר'|גר(?![א-תa-z])|ג(?![א-ת'׳a-z])|gr?(?![א-תa-z]))`, 'i'));
    if (m) return { content: toNum(m[1]), contentUnit: 'גרם' };
    m = text.match(new RegExp(NUM + String.raw`\s*(?:מ"ל|מל(?![א-תa-z])|מ״ל|ml)`, 'i'));
    if (m) return { content: toNum(m[1]), contentUnit: 'מ"ל' };
    m = text.match(new RegExp(NUM + String.raw`\s*(?:ס"ל|ס״ל|סל(?![א-ת])|cl)`, 'i'));
    if (m) return { content: toNum(m[1]) * 10, contentUnit: 'מ"ל' };
    m = text.match(new RegExp(NUM + String.raw`\s*(?:ליטר|ל'|ל׳|ל(?![א-תa-z])|lt?(?![א-תa-z]))`, 'i'));
    if (m) return { content: Math.round(toNum(m[1]) * 1000), contentUnit: 'מ"ל' };
    if (pack && text === u) return { content: toNum(pack[1]), contentUnit: 'יחידות' };
    if (/(^|\s)ליטר(\s|$)/.test(text)) return { content: 1000, contentUnit: 'מ"ל' };
  }
  return null;
}

export interface CostLine {
  name: string;
  qty: number;
  unit: string;
  cost: number;
  missing: boolean;
}

export interface RecipeCost {
  lines: CostLine[];
  /** ingredients, before VAT */
  cost: number;
  /** the menu price without VAT */
  netPrice: number;
  /** cost as % of the price without VAT */
  costPct: number | null;
  /** what is left per portion, before VAT */
  margin: number;
  missing: boolean;
}

export type RecipeMap = Map<string, FinRecipe>;
const MAX_DEPTH = 5;

/** The units a line can use for a prep, with how many of its yield units one of them is. */
export function prepUnits(r: Pick<FinRecipe, 'yieldUnit'>): Array<{ unit: string; factor: number }> {
  const u = r.yieldUnit?.trim() || 'יחידה';
  if (u === 'גרם') return [{ unit: 'גרם', factor: 1 }, { unit: 'ק"ג', factor: 1000 }];
  if (u === 'מ"ל') return [{ unit: 'מ"ל', factor: 1 }, { unit: 'ליטר', factor: 1000 }];
  return [{ unit: u, factor: 1 }];
}

/** Cost before VAT of one yield unit of a prep (one dough ball, 1 ml of syrup). */
export function prepUnitCost(r: FinRecipe, products: Map<string, FinProduct>, recipes: RecipeMap, depth = 0): { cost: number; missing: boolean } {
  if (!(r.yieldQty && r.yieldQty > 0) || depth > MAX_DEPTH) return { cost: 0, missing: true };
  const c = recipeCost(r, products, recipes, VAT_RATE, depth + 1);
  return { cost: c.exact / r.yieldQty, missing: c.missing };
}

export function lineCost(item: RecipeItem, products: Map<string, FinProduct>, recipes: RecipeMap = new Map(), depth = 0): CostLine {
  const p = item.productId ? products.get(item.productId) : undefined;
  if (p) {
    const factor = unitsFor(p).find((u) => u.unit === item.unit)?.factor ?? 1;
    return { name: p.name, qty: item.qty, unit: item.unit, cost: item.qty * factor * p.price * wasteFactor(p.wastePct), missing: false };
  }
  const prep = item.recipeId ? recipes.get(item.recipeId) : undefined;
  if (prep) {
    const factor = prepUnits(prep).find((u) => u.unit === item.unit)?.factor ?? 1;
    const each = prepUnitCost(prep, products, recipes, depth);
    return { name: prep.name, qty: item.qty, unit: item.unit, cost: item.qty * factor * each.cost, missing: each.missing };
  }
  const missing = item.cost === undefined;
  return { name: item.name, qty: item.qty, unit: item.unit, cost: item.qty * (item.cost ?? 0), missing };
}

export function recipeCost(
  recipe: Pick<FinRecipe, 'items' | 'price'>,
  products: Map<string, FinProduct>,
  recipes: RecipeMap = new Map(),
  rate = VAT_RATE,
  depth = 0,
): RecipeCost & { exact: number } {
  const exactLines = recipe.items.map((i) => lineCost(i, products, recipes, depth));
  const exact = exactLines.reduce((a, l) => a + l.cost, 0);
  const lines = exactLines.map((l) => ({ ...l, cost: r2(l.cost) }));
  const cost = r2(exact);
  const netPrice = r2(recipe.price / (1 + rate));
  return {
    lines,
    cost,
    exact,
    netPrice,
    costPct: netPrice > 0 ? Math.round((cost / netPrice) * 1000) / 10 : null,
    margin: r2(netPrice - cost),
    missing: exactLines.some((l) => l.missing),
  };
}

/** The menu price (with VAT, whole shekels up) that makes the cost the target % of the price without VAT. */
export function suggestedPrice(cost: number, targetPct: number, rate = VAT_RATE): number {
  if (targetPct <= 0 || cost <= 0) return 0;
  return Math.ceil((cost / (targetPct / 100)) * (1 + rate));
}

// ---------------------------------------------------------------- imports

/** Daily register totals: a CSV with the columns date,total[,guests[,note]] (date as YYYY-MM-DD or DD/MM/YYYY). */
export function parseSalesCsv(text: string, source: string): FinSale[] {
  const out = new Map<string, FinSale>();
  for (const r of parseCsv(text)) {
    const raw = (r[0] ?? '').trim();
    let date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
    if (m) date = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    const total = num(r[1]);
    if (!date || total <= 0) continue;
    const guests = num(r[2]);
    const note = (r[3] ?? '').trim();
    out.set(date, { id: `${date}|${source}`, date, total, source, ...(guests > 0 ? { guests } : {}), ...(note ? { note } : {}) });
  }
  return [...out.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * IRON's monthly summary, one row per day ("סיכום חודשי ← הורדה לאקסל (יום-יום)", saved as CSV). Columns are
 * found by their header, so their order may change. The day's sales are the net after refunds, with VAT.
 */
export function parseIronDailyCsv(text: string): FinSale[] {
  const table = parseCsv(text).filter((r) => r.some((c) => c.trim()));
  if (table.length < 2) return [];
  const head = table[0].map((h) => h.trim());
  const col = (name: string) => head.indexOf(name);
  const c = {
    date: col('תאריך'),
    z: col('מספר Z'),
    transactions: col('עסקאות'),
    guests: col('סועדים'),
    gross: col('מחזור כולל מע"מ'),
    vat: col('מע"מ'),
    discounts: col('הנחות'),
    refunds: col('זיכויים'),
    net: col('נטו אחרי זיכויים'),
    tips: col('טיפים'),
    card: col('כרטיס אשראי'),
    cash: col('מזומן'),
    other: col('אחר'),
    transfer: col('העברה בנקאית'),
    voucher: col('שובר'),
  };
  if (c.date < 0 || c.gross < 0) return [];
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
  const n = (r: string[], i: number) => r2(num(get(r, i)));
  const out = new Map<string, FinSale>();
  for (const r of table.slice(1)) {
    const date = get(r, c.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const gross = n(r, c.gross);
    const refunds = n(r, c.refunds);
    const total = c.net >= 0 ? n(r, c.net) : r2(gross - refunds);
    const guests = n(r, c.guests);
    const iron: IronDay = {
      transactions: n(r, c.transactions),
      gross,
      vat: n(r, c.vat),
      discounts: n(r, c.discounts),
      refunds,
      tips: n(r, c.tips),
      card: n(r, c.card),
      cash: n(r, c.cash),
      transfer: n(r, c.transfer),
      voucher: n(r, c.voucher),
      other: n(r, c.other),
      ...(get(r, c.z) ? { z: get(r, c.z) } : {}),
    };
    out.set(date, { id: `${date}|iron`, date, total, source: 'iron', iron, ...(guests > 0 ? { guests } : {}) });
  }
  return [...out.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** IRON's numbers added up over a period (days without IRON data are left out). */
export function ironTotals(sales: FinSale[], from: string, to: string): (IronDay & { days: number; total: number; guests: number }) | null {
  const days = sales.filter((s) => s.source === 'iron' && s.iron && s.date >= from && s.date <= to);
  if (days.length === 0) return null;
  const sum = (f: (d: IronDay) => number) => r2(days.reduce((a, s) => a + f(s.iron!), 0));
  return {
    days: days.length,
    total: r2(days.reduce((a, s) => a + s.total, 0)),
    guests: days.reduce((a, s) => a + (s.guests ?? 0), 0),
    transactions: sum((d) => d.transactions),
    gross: sum((d) => d.gross),
    vat: sum((d) => d.vat),
    discounts: sum((d) => d.discounts),
    refunds: sum((d) => d.refunds),
    tips: sum((d) => d.tips),
    card: sum((d) => d.card),
    cash: sum((d) => d.cash),
    transfer: sum((d) => d.transfer),
    voucher: sum((d) => d.voucher),
    other: sum((d) => d.other),
  };
}

/** A stable id for an imported product, so recipes keep pointing at it after a new import. */
export function productId(supplier: string, name: string): string {
  return `drive|${supplier.trim()}|${name.trim()}`.replace(/\s+/g, ' ').slice(0, 180);
}

/**
 * Products from a CSV with a header row: name, supplier, unit, price (before VAT), priceDate, lastOrdered,
 * orders, everyDays, category, note (columns found by their English or Hebrew header).
 */
export function parseProductsCsv(text: string, source = 'drive'): FinProduct[] {
  const table = parseCsv(text).filter((r) => r.some((c) => c.trim()));
  if (table.length < 2) return [];
  const head = table[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const c = {
    name: col('name', 'מוצר', 'שם'),
    supplier: col('supplier', 'ספק'),
    unit: col('unit', 'יחידה'),
    price: col('price', 'מחיר'),
    priceDate: col('pricedate', 'תאריך מחיר'),
    lastOrdered: col('lastordered', 'הוזמן לאחרונה'),
    orders: col('orders', 'הזמנות'),
    everyDays: col('everydays', 'כל כמה ימים'),
    category: col('category', 'קטגוריה'),
    note: col('note', 'הערה'),
    content: col('content', 'תכולה'),
    contentUnit: col('contentunit', 'יחידת תכולה'),
    portions: col('portions', 'מנות'),
    portionName: col('portionname', 'שם מנה'),
    wastePct: col('wastepct', 'פחת'),
  };
  if (c.name < 0 || c.price < 0) return [];
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
  const out = new Map<string, FinProduct>();
  for (const r of table.slice(1)) {
    const name = get(r, c.name);
    const price = num(get(r, c.price));
    if (!name || price <= 0) continue;
    const supplier = get(r, c.supplier);
    const p: FinProduct = { id: productId(supplier, name), name, unit: get(r, c.unit) || 'יחידה', price, source };
    if (supplier) p.supplier = supplier;
    const opt = { priceDate: get(r, c.priceDate), lastOrdered: get(r, c.lastOrdered), category: get(r, c.category), note: get(r, c.note) };
    for (const [k, v] of Object.entries(opt)) if (v) (p as unknown as Record<string, string>)[k] = v;
    if (num(get(r, c.orders)) > 0) p.orders = num(get(r, c.orders));
    if (num(get(r, c.everyDays)) > 0) p.everyDays = num(get(r, c.everyDays));
    const cu = get(r, c.contentUnit) as ContentUnit;
    if (num(get(r, c.content)) > 0 && CONTENT_UNITS.includes(cu)) Object.assign(p, { content: num(get(r, c.content)), contentUnit: cu });
    else Object.assign(p, guessContent(name, p.unit) ?? {});
    if (num(get(r, c.portions)) > 0) p.portions = num(get(r, c.portions));
    if (get(r, c.portionName)) p.portionName = get(r, c.portionName);
    if (num(get(r, c.wastePct)) > 0) p.wastePct = num(get(r, c.wastePct));
    out.set(p.id, p);
  }
  return [...out.values()];
}

export interface ParsedRecipes {
  recipes: FinRecipe[];
  /** ingredients with no product, prep or typed cost (shown before importing) */
  unmatched: string[];
}

/**
 * Dishes and preps from a CSV, one row per ingredient: recipe, type (מנה / הכנה), category, price (with VAT),
 * yield, yieldUnit, ingredient, supplier, qty, unit, cost (before VAT, per unit, when there is no product), note.
 * An ingredient with a supplier is a product (supplier + name, as in the products list); without one it is a prep
 * of the same file, or a free item with its typed cost.
 */
export function parseRecipesCsv(text: string, products: Map<string, FinProduct>): ParsedRecipes {
  const table = parseCsv(text).filter((r) => r.some((c) => c.trim()));
  if (table.length < 2) return { recipes: [], unmatched: [] };
  const head = table[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const c = {
    recipe: col('recipe', 'מנה', 'מתכון'),
    type: col('type', 'סוג'),
    category: col('category', 'קטגוריה'),
    price: col('price', 'מחיר'),
    yieldQty: col('yield', 'תפוקה'),
    yieldUnit: col('yieldunit', 'יחידת תפוקה'),
    ingredient: col('ingredient', 'מרכיב'),
    supplier: col('supplier', 'ספק'),
    qty: col('qty', 'כמות'),
    unit: col('unit', 'יחידה'),
    cost: col('cost', 'עלות'),
    note: col('note', 'הערה'),
  };
  if (c.recipe < 0 || c.ingredient < 0) return { recipes: [], unmatched: [] };
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
  const idOf = (name: string) => `r|import|${name}`.replace(/\s+/g, ' ').slice(0, 180);
  const byName = new Map<string, FinRecipe>();
  const rows: Array<{ recipe: string; row: string[] }> = [];
  for (const row of table.slice(1)) {
    const name = get(row, c.recipe);
    if (!name) continue;
    let r = byName.get(name);
    if (!r) {
      r = { id: idOf(name), name, price: 0, items: [], source: 'import' };
      byName.set(name, r);
    }
    const type = get(row, c.type);
    if (type === 'הכנה' || type.toLowerCase() === 'prep') r.prep = true;
    if (get(row, c.category)) r.category = get(row, c.category);
    if (num(get(row, c.price)) > 0) r.price = num(get(row, c.price));
    if (num(get(row, c.yieldQty)) > 0) r.yieldQty = num(get(row, c.yieldQty));
    if (get(row, c.yieldUnit)) r.yieldUnit = get(row, c.yieldUnit);
    if (get(row, c.note)) r.note = get(row, c.note);
    rows.push({ recipe: name, row });
  }
  const unmatched = new Set<string>();
  for (const { recipe, row } of rows) {
    const ingredient = get(row, c.ingredient);
    const qty = num(get(row, c.qty));
    if (!ingredient || !(qty > 0)) continue;
    const supplier = get(row, c.supplier);
    const unit = get(row, c.unit) || 'יחידה';
    const r = byName.get(recipe)!;
    const prep = supplier ? undefined : byName.get(ingredient);
    if (prep?.prep && prep !== r) {
      r.items.push({ recipeId: prep.id, name: ingredient, qty, unit });
      continue;
    }
    // A product is linked by supplier + name (a product with no supplier by its name alone), also when the products
    // list is not loaded yet: the price shows up once it is. A typed cost is used while there is no such product.
    const pid = productId(supplier, ingredient);
    const cost = get(row, c.cost);
    const known = products.has(pid);
    r.items.push({
      ...(known || supplier ? { productId: pid } : {}),
      name: ingredient,
      qty,
      unit,
      ...(cost !== '' ? { cost: num(cost) } : {}),
    });
    if (!known && cost === '') unmatched.add(supplier ? `${ingredient} (${supplier})` : ingredient);
  }
  for (const r of byName.values()) if (r.prep) r.price = 0;
  return { recipes: [...byName.values()], unmatched: [...unmatched] };
}
