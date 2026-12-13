import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useCollection } from '../lib/db';
import { addDays, formatLongDate, weekStart } from '../lib/dates';
import { listEvents, understaffed } from '../lib/events';
import type { EventView } from '../lib/events';
import type { CafeEvent, PublishedWeek, ShiftDay } from '../lib/types';
import { Hours } from './ShiftBits';
import { t, tl } from '../lib/i18n';

/** How far ahead the home screen looks for events. */
const AHEAD_DAYS = 14;

/** On the home screen: today's events, the next one coming up, and (managers) events that still miss crew. */
export function EventsToday({ today }: { today: string }) {
  const { isManager } = useAuth();
  const until = addDays(today, AHEAD_DAYS);
  const events = useCollection<CafeEvent>('events', undefined, { from: today, to: `${until}~` });
  const days = useCollection<ShiftDay>('shiftDays', undefined, { from: today, to: until });
  const list = listEvents(events.items, days.items, today);
  const now = list.filter((e) => e.date === today);
  const next = list.find((e) => e.date > today);

  return (
    <>
      {now.map((e) => (
        <Link key={e.key} to="/events" className="card summary-line has-note">
          <span>
            🎉 <strong>{t('אירוע היום')}</strong>{' '}{tl(e.title, e.titleEn)}
            {(e.from || e.to || e.doc?.guests) && (
              <span className="muted small-text block">
                <Hours shift={e} />{e.doc?.guests ? <> · {t('{n} אורחים', { n: e.doc.guests })}</> : null}
              </span>
            )}
          </span>
          <span className="muted">{t('←')}</span>
        </Link>
      ))}
      {next && (
        <Link to="/events" className="card summary-line">
          <span>
            🎉 <strong>{t('האירוע הבא')}</strong>{' '}{tl(next.title, next.titleEn)}
            <span className="muted small-text block">{formatLongDate(next.date)}</span>
          </span>
          <span className="muted">{t('←')}</span>
        </Link>
      )}
      {isManager && <MissingCrew today={today} until={until} events={list} />}
    </>
  );
}

function MissingCrew({ today, until, events }: { today: string; until: string; events: EventView[] }) {
  const published = useCollection<PublishedWeek>('schedulePublished', undefined, { from: weekStart(today), to: until });
  const missing = understaffed(events, published.items, until);
  if (published.loading || missing.length === 0) return null;
  return (
    <Link to="/events" className="card summary-line event-warn">
      <span>
        ⚠️ <strong>{t('אירועים בלי צוות מלא')}</strong>
        <span className="muted small-text block">{missing.map((e) => tl(e.title, e.titleEn)).join(', ')}</span>
      </span>
      <span className="muted">{t('←')}</span>
    </Link>
  );
}
