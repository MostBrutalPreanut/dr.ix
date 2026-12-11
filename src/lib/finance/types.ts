import type { Doc } from '../types';

export type FinCollection = 'fin_tx' | 'fin_sales' | 'fin_goals' | 'fin_products' | 'fin_recipes' | 'fin_settings';

/**
 * One line of income or expense, like a line of the accountant's ledger (כרטסת).
 * id: `${date}|${source}|...` so that a month or a year can be loaded by id range.
 */
export interface FinTx extends Doc {
  date: string; // YYYY-MM-DD (document date)
  kind: 'income' | 'expense';
  /** the accountant's account number, e.g. '200' = קניות סחורה */
  account: string;
  accountName: string;
  /** supplier / customer / description */
  party?: string;
  ref?: string;
  /** before VAT; negative for a refund or credit note */
  net: number;
  /** the VAT of this line (same sign as net); 0 when there is no VAT (salaries, tips) */
  vat: number;
  /** 'ledger:2026' = imported from the 2026 ledger file; 'manual' = typed in the app */
  source: string;
  note?: string;
  by?: string;
}

/** The register's total of one business day (including VAT). id: `${date}|${source}` */
export interface FinSale extends Doc {
  date: string;
  total: number;
  guests?: number;
  /** 'z' = old Z sheets, 'manual' = typed in the app, 'iron' = the IRON register */
  source: string;
  note?: string;
}

/** A sales goal (including VAT). id: `${period}|${key}` - key is YYYY-MM, the Sunday of the week, or the date. */
export interface FinGoal extends Doc {
  period: 'month' | 'week' | 'day';
  key: string;
  amount: number;
}

/** id 'main' */
export interface FinSettings extends Doc {
  /** share of a week's sales per weekday, Sunday first (0 = closed) */
  weekdayWeights?: number[];
  /** the target food cost, % of the price before VAT */
  targetCostPct?: number;
}

/** A product bought from a supplier, with its price before VAT per unit. */
export interface FinProduct extends Doc {
  name: string;
  supplier?: string;
  /** 'ק"ג' | 'ליטר' | 'יחידה' or anything else (ארגז, חבית ...) */
  unit: string;
  price: number;
  priceDate?: string;
  lastOrdered?: string;
  /** how many times it was ordered in the invoices that were read */
  orders?: number;
  /** average days between orders */
  everyDays?: number;
  category?: string;
  /** 'drive' = from the one-time reading of the invoices, 'manual' = added in the app */
  source: string;
  note?: string;
}

export interface RecipeItem {
  productId?: string;
  /** name shown when there is no product (or the product was deleted) */
  name: string;
  qty: number;
  /** the unit the quantity is in (גרם / ק"ג / מ"ל / ליטר / the product's unit) */
  unit: string;
  /** price before VAT per `unit` when there is no product */
  cost?: number;
}

/** A dish or a drink: its ingredients and its menu price (including VAT). */
export interface FinRecipe extends Doc {
  name: string;
  category?: string;
  price: number;
  items: RecipeItem[];
  note?: string;
}
