import { useEffect, useState } from 'react';

/**
 * The finance session token. Kept in memory only: closing or reloading the app locks the finance
 * screens again (the server also ends it after 3 hours).
 */
let token: string | null = null;
let expiresAt = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export function getFinanceToken(): string | null {
  if (token && Date.now() >= expiresAt) {
    token = null;
    notify();
  }
  return token;
}

export function setFinanceSession(t: string, seconds: number): void {
  token = t;
  expiresAt = Date.now() + seconds * 1000;
  notify();
}

export function clearFinanceSession(): void {
  if (!token) return;
  token = null;
  expiresAt = 0;
  notify();
}

/** true while the finance screens are open for this person on this device */
export function useFinanceUnlocked(): boolean {
  const [open, setOpen] = useState(() => getFinanceToken() !== null);
  useEffect(() => {
    const fn = () => setOpen(getFinanceToken() !== null);
    listeners.add(fn);
    // the session ends by itself after 3 hours
    const timer = setInterval(fn, 30_000);
    fn();
    return () => {
      listeners.delete(fn);
      clearInterval(timer);
    };
  }, []);
  return open;
}
