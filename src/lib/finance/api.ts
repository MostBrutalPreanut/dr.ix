import { backend, isShared } from '../db';
import type { IdRange } from '../db';
import { rpc } from '../gateway';
import { hashPin } from '../pin';
import type { Doc, Employee, FinanceAccess } from '../types';
import { clearFinanceSession, getFinanceToken, setFinanceSession } from './session';
import type { FinCollection } from './types';

export type FinPinResult =
  | { ok: true }
  | { ok: false; reason: 'bad_pin' | 'locked' | 'invalid_pin' | 'no_pin' | 'error'; retryAfterSeconds?: number };

export type FinActionResult = { ok: true } | { ok: false; reason: string };

/**
 * Finance data and finance permissions. On the server every call needs the sign-in token AND the
 * finance session (6-digit code); the finance collections are not reachable through the generic
 * document functions at all (supabase/gateway.sql).
 */
export interface FinanceApi {
  /** `proof` = the sign-in PIN the first time, otherwise the current finance code */
  setPin(proof: string, pin: string): Promise<FinPinResult>;
  unlock(pin: string): Promise<FinPinResult>;
  lock(): Promise<void>;
  list<T extends Doc>(c: FinCollection, range?: IdRange): Promise<T[]>;
  upsert<T extends Doc>(c: FinCollection, doc: T): Promise<void>;
  remove(c: FinCollection, id: string): Promise<void>;
  /** removes every document of `source` in the id range (null = the whole collection) and writes `docs` (all of that source) */
  replace<T extends Doc & { source: string }>(c: FinCollection, range: IdRange | null, source: string, docs: T[]): Promise<{ removed: number; written: number }>;
  setAccess(employeeId: string, access: FinanceAccess): Promise<FinActionResult>;
  resetPin(employeeId: string): Promise<FinActionResult>;
}

/** The server refused because the finance session ended: the screens lock again. */
function onError(e: unknown): never {
  const message = e instanceof Error ? e.message : String(e);
  if (/finance_locked/.test(message)) clearFinanceSession();
  throw e instanceof Error ? e : new Error(message);
}

export const validFinancePin = (pin: string) =>
  /^[0-9]{6}$/.test(pin) && !/^(\d)\1{5}$/.test(pin) && pin !== '123456' && pin !== '654321';

// ---------------------------------------------------------------- shared

function sharedApi(): FinanceApi {
  const call = <T>(fn: string, args: Record<string, unknown>) =>
    rpc<T>(fn, { p_fin_token: getFinanceToken(), ...args }).catch(onError);
  const pinResult = (r: { ok: boolean; reason?: string; retryAfterSeconds?: number }): FinPinResult =>
    r.ok ? { ok: true } : { ok: false, reason: (r.reason as 'bad_pin') ?? 'error', retryAfterSeconds: r.retryAfterSeconds };

  return {
    async setPin(proof, pin) {
      try {
        return pinResult(await rpc('api_fin_set_pin', { p_proof: proof, p_new: pin }));
      } catch {
        return { ok: false, reason: 'error' };
      }
    },
    async unlock(pin) {
      try {
        const r = await rpc<{ ok: boolean; finToken?: string; expiresInSeconds?: number; reason?: string; retryAfterSeconds?: number }>(
          'api_fin_unlock',
          { p_pin: pin },
        );
        if (r.ok && r.finToken) {
          setFinanceSession(r.finToken, r.expiresInSeconds ?? 3 * 3600);
          return { ok: true };
        }
        return pinResult(r);
      } catch {
        return { ok: false, reason: 'error' };
      }
    },
    async lock() {
      const t = getFinanceToken();
      clearFinanceSession();
      if (t) await rpc('api_fin_lock', { p_fin_token: t }).catch(() => undefined);
    },
    list: <T extends Doc>(c: FinCollection, range?: IdRange) =>
      call<T[]>('api_fin_list', { p_collection: c, p_from: range?.from ?? null, p_to: range?.to ?? null }),
    async upsert(c, doc) {
      await call('api_fin_upsert', { p_collection: c, p_doc: doc });
    },
    async remove(c, id) {
      await call('api_fin_remove', { p_collection: c, p_id: id });
    },
    replace: (c, range, source, docs) =>
      call('api_fin_replace', { p_collection: c, p_from: range?.from ?? null, p_to: range?.to ?? null, p_source: source, p_docs: docs }),
    setAccess: (id, access) => call('api_fin_set_access', { p_id: id, p_access: access }),
    resetPin: (id) => call('api_fin_reset_pin', { p_id: id }),
  };
}

// ---------------------------------------------------------------- local (demo on one device)

function localApi(): FinanceApi {
  const me = async (): Promise<Employee | undefined> => {
    let id: string | null = null;
    try {
      id = localStorage.getItem('drix:session');
    } catch {
      /* private mode */
    }
    return ((await backend.list('employees')) as Employee[]).find((e) => e.id === id);
  };
  // the same rules as the server: 'view' reads, 'products' also writes products, 'edit' everything
  const need = async (level: 'view' | 'products' | 'edit') => {
    const e = await me();
    const access = e?.financeAccess ?? 'none';
    if (access === 'none' || (level === 'edit' && access !== 'edit') || (level === 'products' && access !== 'products' && access !== 'edit')) {
      throw new Error('forbidden');
    }
    if (!getFinanceToken()) onError(new Error('finance_locked'));
    return e!;
  };
  const key = (c: string) => `drix:${c}`;
  const read = (c: string): Doc[] => {
    try {
      return JSON.parse(localStorage.getItem(key(c)) ?? '[]') as Doc[];
    } catch {
      return [];
    }
  };
  const sorted = (docs: Doc[]) => [...docs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  return {
    async setPin(proof, pin) {
      const e = await me();
      if (!e || (e.financeAccess ?? 'none') === 'none') return { ok: false, reason: 'error' };
      if (!validFinancePin(pin)) return { ok: false, reason: 'invalid_pin' };
      const ok = e.financePinHash
        ? (await hashPin(e.id, `fin:${proof}`)) === e.financePinHash
        : (await hashPin(e.id, proof)) === e.pinHash;
      if (!ok) return { ok: false, reason: 'bad_pin' };
      await backend.upsert('employees', { ...e, financePinHash: await hashPin(e.id, `fin:${pin}`) });
      return { ok: true };
    },
    async unlock(pin) {
      const e = await me();
      if (!e?.financePinHash) return { ok: false, reason: 'no_pin' };
      if ((await hashPin(e.id, `fin:${pin}`)) !== e.financePinHash) return { ok: false, reason: 'bad_pin' };
      setFinanceSession('local', 3 * 3600);
      return { ok: true };
    },
    async lock() {
      clearFinanceSession();
    },
    async list<T extends Doc>(c: FinCollection, range?: IdRange) {
      await need('view');
      return sorted((await backend.list(c, range)) as T[]) as T[];
    },
    async upsert(c, doc) {
      await need(c === 'fin_products' ? 'products' : 'edit');
      await backend.upsert(c, doc);
    },
    async remove(c, id) {
      const e = await need(c === 'fin_products' ? 'products' : 'edit');
      if (c === 'fin_products' && e.financeAccess !== 'edit' && !id.startsWith('manual|')) throw new Error('forbidden');
      await backend.remove(c, id);
    },
    async replace(c, range, source, docs) {
      await need('edit');
      const before = read(c);
      const inRange = (id: string) => !range || (id >= range.from && id <= range.to);
      const keep = before.filter((d) => !(inRange(d.id) && (d as { source?: string }).source === source));
      const ids = new Set(docs.map((d) => d.id));
      localStorage.setItem(key(c), JSON.stringify([...keep.filter((d) => !ids.has(d.id)), ...docs]));
      return { removed: before.length - keep.length, written: docs.length };
    },
    async setAccess(id, access) {
      await need('edit');
      const list = (await backend.list('employees')) as Employee[];
      const e = list.find((x) => x.id === id);
      if (!e) return { ok: false, reason: 'invalid' };
      if (access !== 'edit' && e.financeAccess === 'edit' && list.filter((x) => x.financeAccess === 'edit').length <= 1) {
        return { ok: false, reason: 'last_editor' };
      }
      await backend.upsert('employees', { ...e, financeAccess: access });
      return { ok: true };
    },
    async resetPin(id) {
      await need('edit');
      const e = ((await backend.list('employees')) as Employee[]).find((x) => x.id === id);
      if (!e) return { ok: false, reason: 'invalid' };
      const { financePinHash: _drop, ...rest } = e;
      await backend.upsert('employees', rest);
      return { ok: true };
    },
  };
}

export const financeApi: FinanceApi = isShared ? sharedApi() : localApi();
