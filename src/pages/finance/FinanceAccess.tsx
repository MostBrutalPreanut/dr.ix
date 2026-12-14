import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { financeApi } from '../../lib/finance/api';
import type { FinanceAccess as Access } from '../../lib/types';
import { t, tn } from '../../lib/i18n';
import { BackToFinance } from './common';

const LEVELS: Array<[Access, string]> = [
  ['none', tn('אין')],
  ['view', tn('צפייה')],
  ['products', tn('צפייה + מוצרים')],
  ['edit', tn('עריכה')],
];

/** Who sees the finance screens (view) and who may also change them (edit). Editors only. */
export default function FinanceAccess() {
  const { employees, user, canEditFinance, reload } = useAuth();
  const [msg, setMsg] = useState('');
  if (!canEditFinance) return <Navigate to="/finance" replace />;

  async function run(action: Promise<{ ok: boolean; reason?: string }>, done: string) {
    try {
      const r = await action;
      await reload();
      setMsg(r.ok ? done : r.reason === 'last_editor' ? t('חייב להישאר לפחות עורך כספים אחד.') : t('הפעולה נכשלה'));
    } catch {
      setMsg(t('הפעולה נכשלה'));
    }
  }

  const sorted = [...employees].sort((a, b) => a.name.localeCompare(b.name, 'he'));
  return (
    <>
      <BackToFinance />
      <h1>{t('👥 הרשאות כספים')}</h1>
      <p className="muted small-text">
        {t('צפייה: רואים את כל מסכי הכספים. צפייה + מוצרים: גם מוסיפים מוצרים חדשים ומעדכנים מחירים (ומוחקים רק מוצר שהוסיפו באפליקציה). עריכה: הכל, כולל ייבוא והרשאות. ההרשאה נבדקת בשרת בכל פעולה, וכל אחד נכנס עם קוד כספים אישי בן 6 ספרות.')}
      </p>
      {msg && <p className="small-text" role="status">{msg}</p>}
      <ul className="fin-lines">
        {sorted.map((e) => {
          const level = e.financeAccess ?? 'none';
          return (
            <li key={e.id} className="card">
              <div className="row between">
                <strong>{e.name}{e.id === user?.id ? t(' (את/ה)') : ''}</strong>
                {level !== 'none' && (
                  <span className="muted small-text">{e.hasFinancePin ? t('יש קוד כספים') : t('עוד לא בחר/ה קוד')}</span>
                )}
              </div>
              <div className="seg" role="group" aria-label={e.name}>
                {LEVELS.map(([v, label]) => (
                  <button key={v} type="button" className={level === v ? 'on' : ''} onClick={() => level !== v && void run(financeApi.setAccess(e.id, v), t('עודכן ✓'))}>
                    {t(label)}
                  </button>
                ))}
              </div>
              {level !== 'none' && e.hasFinancePin && (
                <button
                  type="button"
                  className="small"
                  onClick={() => {
                    if (confirm(t('לאפס את קוד הכספים של {name}? בכניסה הבאה יבחר/תבחר קוד חדש.', { name: e.name }))) {
                      void run(financeApi.resetPin(e.id), t('קוד הכספים אופס ✓'));
                    }
                  }}
                >
                  {t('איפוס קוד כספים')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
