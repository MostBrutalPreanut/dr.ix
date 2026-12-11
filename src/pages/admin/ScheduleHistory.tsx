import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { useCollection } from '../../lib/db';
import { useBusinessDate } from '../../lib/useBusinessDate';
import { hoursOf, scheduleHistory } from '../../lib/rota';
import type { PublishedWeek } from '../../lib/types';
import { shiftName } from '../../components/ShiftBits';
import { getLang, t } from '../../lib/i18n';

/** "יום שני, 23 בנובמבר 2026": the history can span more than one year. */
const longDate = (date: string) =>
  new Intl.DateTimeFormat(getLang() === 'en' ? 'en-GB' : 'he-IL', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${date}T12:00:00Z`));

/**
 * Managers: every shift of every published schedule since the app went into use, by date, on one page
 * that the browser saves as a PDF (print -> "Save as PDF"; Hebrew and right to left print correctly that way).
 */
export default function ScheduleHistory() {
  const { employees } = useAuth();
  const today = useBusinessDate();
  const published = useCollection<PublishedWeek>('schedulePublished');
  const rows = useMemo(() => scheduleHistory(published.items, today), [published.items, today]);
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? t('(עובד/ת שנמחק/ה)');
  const first = rows[0]?.date;
  const staffed = rows.filter((r) => r.shift.staff.length > 0).length;

  return (
    <div className="print-page">
      <Link to="/schedule" className="back no-print">{t('← סידור עבודה')}</Link>
      <h1>{t('🗓️ כל המשמרות')}</h1>
      {published.loading && <p className="muted">{t('טוען…')}</p>}
      {!published.loading && rows.length === 0 && <p className="muted empty">{t('עדיין לא פורסם סידור.')}</p>}
      {rows.length > 0 && (
        <>
          <p className="muted">
            {t('מ{from} עד {to}', { from: longDate(first!), to: longDate(rows[rows.length - 1].date) })} · {t('{n} משמרות', { n: staffed })}
          </p>
          <div className="no-print">
            <button type="button" className="primary wide" onClick={() => window.print()}>{t('📄 שמירה כ-PDF')}</button>
            <p className="muted small-text">{t('בחלון שנפתח בוחרים "שמירה כ-PDF" (Save as PDF) במקום מדפסת. הכי נוח מהמחשב.')}</p>
          </div>
          <table className="history-table">
            <thead>
              <tr>
                <th>{t('תאריך')}</th>
                <th>{t('משמרת')}</th>
                <th>{t('עובדים')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.date}|${r.shift.id}`} className={i > 0 && rows[i - 1].date === r.date ? 'same-day' : undefined}>
                  <td>{i > 0 && rows[i - 1].date === r.date ? '' : longDate(r.date)}</td>
                  <td>
                    {r.shift.event ? '🎉 ' : ''}{shiftName(r.shift)}
                    {hoursOf(r.shift) && <span className="muted small-text block"><bdi dir="ltr">{hoursOf(r.shift)}</bdi></span>}
                  </td>
                  <td>
                    {r.shift.staff.length === 0 ? '—' : r.shift.staff.map((w) => (
                      <span key={w.employeeId} className="block">{nameOf(w.employeeId)} <bdi dir="ltr">{w.start}</bdi></span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
