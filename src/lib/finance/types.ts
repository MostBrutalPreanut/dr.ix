import type { Doc } from '../types';

export type FinCollection = 'fin_tx' | 'fin_sales' | 'fin_goals' | 'fin_products' | 'fin_recipes' | 'fin_settings' | 'fin_items';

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
  /** the day's sales including VAT (from IRON: after refunds) */
  total: number;
  guests?: number;
  /** 'z' = old Z sheets, 'manual' = typed in the app, 'iron' = the IRON register */
  source: string;
  note?: string;
  /** the rest of IRON's daily summary */
  iron?: IronDay;
}

/** One day of IRON's monthly summary (amounts including VAT unless named otherwise). */
export interface IronDay {
  z?: string;
  transactions: number;
  /** turnover including VAT, before refunds */
  gross: number;
  vat: number;
  discounts: number;
  refunds: number;
  tips: number;
  card: number;
  cash: number;
  transfer: number;
  voucher: number;
  other: number;
}

/** A sales goal (including VAT). id: `${period}|${key}` - key is YYYY-MM, the Sunday of the week, or the date. */
export interface FinGoal extends Doc {
  period: 'month' | 'week' | 'day';
  key: string;
  amount: number;
}

/** One item of the register's items report. */
export interface ItemLine {
  name: string;
  category: string;
  qty: number;
  /** sales before VAT */
  net: number;
}

/** The register's items report for a date range (a week, a month). id: `${from}|${to}` */
export interface FinItems extends Doc {
  from: string;
  to: string;
  items: ItemLine[];
  /** 'iron' */
  source: string;
}

/** id 'main' (settings) or 'links' (register items → dishes) */
export interface FinSettings extends Doc {
  /** register item name → recipe id, '-' (no cost) or '?' (not linked); id 'links' */
  links?: Record<string, string>;
  /** share of a week's sales per weekday, Sunday first (0 = closed) */
  weekdayWeights?: number[];
  /** the target food cost, % of the price before VAT */
  targetCostPct?: number;
}

export type ContentUnit = 'גרם' | 'מ"ל' | 'יחידות';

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
  /** how much one `unit` holds, e.g. a 1 liter bottle = 1000 מ"ל, a 5 kg can = 5000 גרם, a carton = 24 יחידות */
  content?: number;
  contentUnit?: ContentUnit;
  /** servings that come out of one `unit` (a wine bottle = 5 glasses) */
  portions?: number;
  /** what one serving is called: כוס, מנה, שוט ... */
  portionName?: string;
  /** % of the product that is thrown away (beer lines, trimming); raises the cost of every quantity */
  wastePct?: number;
  /** 'drive' = from the one-time reading of the invoices, 'manual' = added in the app */
  source: string;
  note?: string;
}

export interface RecipeItem {
  productId?: string;
  /** a prep (dough ball, pizza sauce, simple syrup) instead of a product */
  recipeId?: string;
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
  /** menu price including VAT (0 for a prep) */
  price: number;
  items: RecipeItem[];
  note?: string;
  /** a prep: made in a batch and used in other dishes (dough, sauce, syrup) */
  prep?: boolean;
  /** how much one batch makes, in `yieldUnit` (17 balls, 1600 מ"ל) */
  yieldQty?: number;
  yieldUnit?: string;
  /** 'import' = from a recipes file, 'manual' = made or changed in the app */
  source?: string;
}
