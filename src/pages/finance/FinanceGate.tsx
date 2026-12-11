import { useState } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { financeApi, validFinancePin } from '../../lib/finance/api';
import type { FinPinResult } from '../../lib/finance/api';
import { useFinanceUnlocked } from '../../lib/finance/session';
import { t } from '../../lib/i18n';
import { PinPad } from '../Login';

export function pinError(r: FinPinResult): string {
  if (r.ok) return '';
  if (r.reason === 'locked') {
    const min = Math.max(1, Math.ceil((r.retryAfterSeconds ?? 300) / 60));
    return t('יותר מדי ניסיונות. נסו שוב בעוד {min} דקות', { min });
  }
  if (r.reason === 'invalid_pin') return t('הקוד צריך להיות 6 ספרות, לא רצף ולא אותה ספרה שחוזרת');
  if (r.reason === 'error') return t('אין חיבור לשרת, נסו שוב');
  return t('הקוד שגוי, נסו שוב');
}

/**
 * The finance screens are behind a second, 6-digit code (on top of the sign-in). The first time,
 * the person chooses it (proving it is them with their sign-in code). Closing the app locks again.
 */
export default function FinanceGate() {
  const { user, canSeeFinance } = useAuth();
  const open = useFinanceUnlocked();
  if (!user || !canSeeFinance) return <Navigate to="/" replace />;
  if (!user.hasFinancePin) return <FinanceSetup />;
  if (!open) return <FinanceUnlock />;
  return <Outlet />;
}

function FinanceUnlock() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(pin: string) {
    setBusy(true);
    const r = await financeApi.unlock(pin);
    setBusy(false);
    setError(pinError(r));
  }
  return (
    <div className="fin-lock">
      <h1>{t('🔒 כספים')}</h1>
      <p className="muted">{t('הזינו את קוד הכספים (6 ספרות)')}</p>
      <PinPad length={6} onSubmit={(p) => void submit(p)} disabled={busy} />
      <p className="error" role="alert">{error}</p>
      <p className="muted small-text">
        {t('שכחתם את הקוד? מי שעורך את הכספים יכול לאפס אותו, ואז בוחרים קוד חדש.')}
      </p>
    </div>
  );
}

function FinanceSetup() {
  const { reload } = useAuth();
  const [step, setStep] = useState<'login' | 'new' | 'again'>('login');
  const [loginPin, setLoginPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function finish(again: string) {
    if (again !== newPin) {
      setError(t('הקודים לא זהים, נסו שוב'));
      setStep('new');
      return;
    }
    setBusy(true);
    const r = await financeApi.setPin(loginPin, newPin);
    if (r.ok) {
      await financeApi.unlock(newPin);
      await reload();
    } else {
      setError(pinError(r));
      setStep(r.reason === 'bad_pin' || r.reason === 'locked' ? 'login' : 'new');
    }
    setBusy(false);
  }

  return (
    <div className="fin-lock">
      <h1>{t('🔐 קוד כספים')}</h1>
      <p className="muted">{t('למסכי הכספים יש קוד נפרד בן 6 ספרות, שרק אתם יודעים.')}</p>
      {step === 'login' && (
        <>
          <p>{t('קודם, קוד הכניסה הרגיל שלכם (4 ספרות):')}</p>
          <PinPad key="login" onSubmit={(p) => { setLoginPin(p); setError(''); setStep('new'); }} />
        </>
      )}
      {step === 'new' && (
        <>
          <p>{t('עכשיו בחרו קוד כספים חדש (6 ספרות):')}</p>
          <PinPad
            key="new"
            length={6}
            onSubmit={(p) => {
              if (!validFinancePin(p)) {
                setError(t('הקוד צריך להיות 6 ספרות, לא רצף ולא אותה ספרה שחוזרת'));
                return;
              }
              setNewPin(p);
              setError('');
              setStep('again');
            }}
          />
        </>
      )}
      {step === 'again' && (
        <>
          <p>{t('הזינו את קוד הכספים שוב לאישור:')}</p>
          <PinPad key="again" length={6} disabled={busy} onSubmit={(p) => void finish(p)} />
        </>
      )}
      <p className="error" role="alert">{error}</p>
    </div>
  );
}

/** Change the finance code (needs the current one). */
export function ChangeFinancePin() {
  const [old, setOld] = useState('');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const digits = (s: string) => s.replace(/\D/g, '').slice(0, 6);
  async function submit() {
    if (pin !== again) {
      setMsg(t('הקודים לא זהים, נסו שוב'));
      return;
    }
    setBusy(true);
    const r = await financeApi.setPin(old, pin);
    setBusy(false);
    if (r.ok) {
      setOld('');
      setPin('');
      setAgain('');
      setMsg(t('קוד הכספים הוחלף. צריך להיכנס שוב עם הקוד החדש.'));
      await financeApi.lock();
    } else setMsg(pinError(r));
  }
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label>
        {t('קוד הכספים הנוכחי')}
        <input type="password" inputMode="numeric" autoComplete="off" value={old} onChange={(e) => setOld(digits(e.target.value))} />
      </label>
      <label>
        {t('קוד חדש (6 ספרות)')}
        <input type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value))} />
      </label>
      <label>
        {t('שוב, לאישור')}
        <input type="password" inputMode="numeric" autoComplete="off" value={again} onChange={(e) => setAgain(digits(e.target.value))} />
      </label>
      <button type="submit" className="primary" disabled={busy || old.length !== 6 || !validFinancePin(pin) || again.length !== 6}>
        {t('החלף קוד')}
      </button>
      {msg && <p className="small-text" role="status">{msg}</p>}
    </form>
  );
}
