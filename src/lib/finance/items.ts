import { addDays } from '../dates';
import { VAT_RATE, recipeCost } from './calc';
import type { RecipeMap } from './calc';
import { num, parseCsv } from './csv';
import type { FinItems, FinProduct, FinRecipe, ItemLine } from './types';

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * IRON's items report ("report-items-…csv"): one row per item for the whole chosen date range, with the
 * columns פריט, קטגוריה, כמות, מחזור נטו (before VAT). Columns are found by their header.
 */
export function parseItemsCsv(text: string): ItemLine[] {
  const table = parseCsv(text).filter((r) => r.some((c) => c.trim()));
  if (table.length < 2) return [];
  const head = table[0].map((h) => h.trim());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const c = { name: col('פריט', 'Item'), category: col('קטגוריה', 'Category'), qty: col('כמות', 'Quantity'), net: col('מחזור נטו', 'Net') };
  if (c.name < 0 || c.qty < 0 || c.net < 0) return [];
  const out = new Map<string, ItemLine>();
  for (const r of table.slice(1)) {
    const name = (r[c.name] ?? '').trim();
    if (!name) continue;
    const qty = num(r[c.qty] ?? '');
    const net = num(r[c.net] ?? '');
    const prev = out.get(name);
    if (prev) {
      prev.qty += qty;
      prev.net = r2(prev.net + net);
    } else out.set(name, { name, category: c.category >= 0 ? (r[c.category] ?? '').trim() : '', qty, net: r2(net) });
  }
  return [...out.values()];
}

/** The date range in IRON's file name: report-items-2026-11-29-2026-12-05.csv */
export function periodFromName(fileName: string): { from: string; to: string } | null {
  const m = /(\d{4}-\d{2}-\d{2})\D+(\d{4}-\d{2}-\d{2})/.exec(fileName);
  if (!m) return null;
  return m[1] <= m[2] ? { from: m[1], to: m[2] } : { from: m[2], to: m[1] };
}

export const itemsId = (from: string, to: string) => `${from}|${to}`;

const days = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000) + 1;

export interface ItemsPeriod {
  lines: ItemLine[];
  /** the reports that were used (their own ranges) */
  parts: Array<{ from: string; to: string }>;
  /** one report for exactly this period */
  exact: boolean;
}

/**
 * The items sold in a period: the report for exactly that period, or else the reports that lie inside it
 * (biggest first, never two that overlap), added up. null when no report fits.
 */
export function itemsFor(reports: FinItems[], from: string, to: string): ItemsPeriod | null {
  const exact = reports.find((r) => r.from === from && r.to === to);
  const chosen: FinItems[] = [];
  if (exact) chosen.push(exact);
  else {
    const inside = reports.filter((r) => r.from >= from && r.to <= to).sort((a, b) => days(b.from, b.to) - days(a.from, a.to) || (a.from < b.from ? -1 : 1));
    for (const r of inside) if (!chosen.some((c) => r.from <= c.to && c.from <= r.to)) chosen.push(r);
  }
  if (chosen.length === 0) return null;
  const merged = new Map<string, ItemLine>();
  for (const r of chosen) {
    for (const l of r.items) {
      const prev = merged.get(l.name);
      if (prev) merged.set(l.name, { ...prev, qty: prev.qty + l.qty, net: r2(prev.net + l.net) });
      else merged.set(l.name, { ...l });
    }
  }
  const parts = chosen.map((r) => ({ from: r.from, to: r.to })).sort((a, b) => (a.from < b.from ? -1 : 1));
  return { lines: [...merged.values()], parts, exact: !!exact };
}

/** The Sundays of the `n` weeks before the week that starts on `sunday`, the nearest first. */
export const weeksBefore = (sunday: string, n: number) => Array.from({ length: n }, (_, i) => addDays(sunday, -7 * (i + 1)));

// ---------------------------------------------------------------- items and dishes

/** "no cost" in the links: entrance tickets, a general item - sold without ingredients */
export const NO_COST = '-';
/** "not linked" in the links: the cost is not known (stops a wrong automatic match) */
export const UNLINKED = '?';

/** A register name made comparable with a dish name: "TA פיצה מרגריטה" → "מרגריטה", "טוכר וייס – חצי" → "טוכר חצי". */
export function normName(s: string): string {
  return ` ${s.toLowerCase().replace(/[׳’`]/g, "'")} `
    .replace(/[!?.,:;()"״–—\-/&+]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^ ta /, ' ')
    .replace(/ (?:פיצה|ב?בקבוק|וייס) /g, ' ')
    .replace(/ (?:פיצה|ב?בקבוק|וייס) /g, ' ')
    .trim();
}

const words = (s: string) => new Set(s.split(' ').filter(Boolean));

/**
 * Which dish each register item is: a link typed in the app (`links`: item name → recipe id, NO_COST or UNLINKED)
 * wins, also for the same item under another register name ("TA טאסקני" follows "פיצה טאסקני"); otherwise the dish
 * with the same name (after normName), or else the dish whose words are all in the item's name and that has the
 * most words ("שבט לאגר – חצי" → "שבט חצי", "שוקו חם" → "שוקו"), or whose name holds all the item's words
 * ("קסטיל רוז'" → "בירה מיוחדת (קסטיל רוז')"), if only one. `auto` says the match was guessed.
 */
export function linkItems(
  names: string[],
  recipes: FinRecipe[],
  links: Record<string, string>,
): Map<string, { link: string | null; auto: boolean }> {
  const dishes = recipes.filter((r) => !r.prep).map((r) => ({ id: r.id, n: normName(r.name) })).filter((d) => d.n);
  const typed = new Map<string, string>();
  for (const [name, link] of Object.entries(links)) if (link && !typed.has(normName(name))) typed.set(normName(name), link);
  const out = new Map<string, { link: string | null; auto: boolean }>();
  for (const name of names) {
    const n = normName(name);
    const own = links[name] || (n ? typed.get(n) : undefined);
    if (own) {
      out.set(name, { link: own === UNLINKED ? null : own, auto: false });
      continue;
    }
    const same = dishes.filter((d) => d.n === n);
    if (same.length === 1) {
      out.set(name, { link: same[0].id, auto: true });
      continue;
    }
    const mine = words(n);
    // all the dish's words are in the item's name, or all the item's words are in the dish's name
    const fit = dishes
      .map((d) => ({ ...d, w: [...words(d.n)] }))
      .filter((d) => d.w.length > 0 && (d.w.every((w) => mine.has(w)) || [...mine].every((w) => d.w.includes(w))));
    const most = fit.length ? Math.max(...fit.map((d) => d.w.length)) : 0;
    const best = fit.filter((d) => d.w.length === most);
    out.set(name, best.length === 1 ? { link: best[0].id, auto: true } : { link: null, auto: true });
  }
  return out;
}

export interface ItemStat extends ItemLine {
  /** sales including VAT */
  gross: number;
  /** ingredient cost of all the units sold, before VAT; null = not known */
  cost: number | null;
  /** sales before VAT minus the cost (the whole net when the cost is not known) */
  profit: number;
}

/** Each item with its cost and gross profit; an item of an entrance category costs nothing unless linked otherwise. */
export function itemStats(
  lines: ItemLine[],
  recipes: FinRecipe[],
  products: FinProduct[],
  links: Record<string, string>,
  rate = VAT_RATE,
): ItemStat[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  const recipeMap: RecipeMap = new Map(recipes.map((r) => [r.id, r]));
  const linked = linkItems(lines.map((l) => l.name), recipes, links);
  const unitCost = new Map<string, number>();
  return lines.map((l) => {
    const link = linked.get(l.name)?.link ?? null;
    let each: number | null = null;
    if (link === NO_COST) each = 0;
    else if (link && recipeMap.has(link)) {
      if (!unitCost.has(link)) unitCost.set(link, recipeCost(recipeMap.get(link)!, byId, recipeMap).exact);
      each = unitCost.get(link)!;
    } else if (l.category.includes('כניסה')) each = 0;
    const cost = each === null ? null : r2(each * l.qty);
    return { ...l, gross: r2(l.net * (1 + rate)), cost, profit: r2(l.net - (cost ?? 0)) };
  });
}

export interface CategoryStat {
  category: string;
  qty: number;
  net: number;
  gross: number;
  profit: number;
  /** % of all sales / of all gross profit */
  netShare: number;
  profitShare: number;
  /** sales before VAT of items whose cost is not known */
  unknownNet: number;
}

/** The items added up by category, the biggest seller first. */
export function categoryStats(stats: ItemStat[]): CategoryStat[] {
  const m = new Map<string, CategoryStat>();
  for (const s of stats) {
    const key = s.category || '—';
    const c = m.get(key) ?? { category: key, qty: 0, net: 0, gross: 0, profit: 0, netShare: 0, profitShare: 0, unknownNet: 0 };
    c.qty += s.qty;
    c.net += s.net;
    c.gross += s.gross;
    c.profit += s.profit;
    if (s.cost === null) c.unknownNet += s.net;
    m.set(key, c);
  }
  const list = [...m.values()];
  const totalNet = list.reduce((a, c) => a + c.net, 0);
  const totalProfit = list.reduce((a, c) => a + Math.max(0, c.profit), 0);
  for (const c of list) {
    c.net = r2(c.net);
    c.gross = r2(c.gross);
    c.profit = r2(c.profit);
    c.unknownNet = r2(c.unknownNet);
    c.netShare = totalNet > 0 ? (c.net / totalNet) * 100 : 0;
    c.profitShare = totalProfit > 0 ? (Math.max(0, c.profit) / totalProfit) * 100 : 0;
  }
  return list.sort((a, b) => b.net - a.net || a.category.localeCompare(b.category, 'he'));
}
