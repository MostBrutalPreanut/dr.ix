import { useState } from 'react';
import { useAuth } from '../lib/auth';
import { LangSwitch, Logo } from '../components/Layout';
import { t } from '../lib/i18n';

export function PinPad({ onSubmit, disabled, length = 4 }: { onSubmit(pin: string): void; disabled?: boolean; length?: number }) {
  const [pin, setPin] = useState('');
  const press = (d: string) => {
    if (disabled) return;
    const next = (pin + d).slice(0, length);
    setPin(next);
    if (next.length === length) {
      setPin('');
      onSubmit(next);
    }
  };
  return (
    <div className="pinpad">
      <div className="dots" aria-label={t('הוזנו {length} ספרות', { length: pin.length })}>
        {Array.from({ length }, (_, i) => i).map((i) => (
          <span key={i} className={i < pin.length ? 'on' : ''} />
        ))}
      </div>
      <div className="keys">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} type="button" onClick={() => press(d)}>
            {d}
          </button>
        ))}
        <button type="button" className="ghost" onClick={() => setPin('')} aria-label={t('נקה')}>
          ✕
        </button>
        <button type="button" onClick={() => press('0')}>
          0
        </button>
        <button type="button" className="ghost" onClick={() => setPin((p) => p.slice(0, -1))} aria-label={t('מחק ספרה')}>
          ⌫
        </button>
      </div>
    </div>
  );
}

export default function Login() {
  const { employees, ready, login } = useAuth();
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState('');
  const person = employees.find((e) => e.id === selected);

  const sorted = [...employees].sort(
    (a, b) => (a.role === b.role ? 0 : a.role === 'manager' ? -1 : 1) || a.name.localeCompare(b.name, 'he'),
  );

  async function submit(pin: string) {
    if (!selected) return;
    const r = await login(selected, pin);
    if (r.ok) return;
    if (r.reason === 'locked') {
      const min = Math.max(1, Math.ceil((r.retryAfterSeconds ?? 300) / 60));
      setError(t('יותר מדי ניסיונות. נסו שוב בעוד {min} דקות', { min }));
    } else if (r.reason === 'error') setError(t('אין חיבור לשרת, נסו שוב'));
    else setError(t('הקוד שגוי, נסו שוב'));
  }

  return (
    <div className="login">
      <LangSwitch />
      <Logo size={96} className="logo-big" />
      <h1>{t('דריקס OS')}</h1>
      {!ready ? (
        <p className="muted">{t('טוען…')}</p>
      ) : !person ? (
        <>
          <p className="muted">{t('מי עובד היום?')}</p>
          <div className="people">
            {sorted.map((e) => (
              <button key={e.id} type="button" onClick={() => { setSelected(e.id); setError(''); }}>
                <span className="avatar">{e.name.slice(0, 1)}</span>
                {e.name}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <p className="who">{t('שלום')}{' '}{person.name}{t(', הזינו קוד')}</p>
          <PinPad onSubmit={submit} />
          <p className="error" role="alert">{error}</p>
          <button type="button" className="link" onClick={() => setSelected(null)}>
            {t('← לא אני')}
          </button>
        </>
      )}
    </div>
  );
}
