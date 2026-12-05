import Link from 'next/link';
import { adminFirestore } from '@/lib/firebase-admin';
import { adminActivityLabel } from '@/lib/activity-labels';
import { SectionCard } from './ui';

export default async function RecentAdminActivity({ storeNames }: { storeNames: Map<string, string> }) {
  let rows;
  try {
    rows = (await adminFirestore().collection('adminAuditLogs').orderBy('createdAt', 'desc').limit(25).get()).docs;
  } catch {
    return <SectionCard title="Admin activity"><p className="text-sm text-slate-600">Activity history is temporarily unavailable.</p></SectionCard>;
  }
  return (
    <SectionCard title="Admin activity">
      {rows.length ? <ul className="divide-y divide-slate-200 text-sm">
        {rows.map(row => {
          const data = row.data();
          const id = typeof data.storeId === 'string' ? data.storeId : '';
          const name = storeNames.get(id) ?? (typeof data.displayName === 'string' && data.displayName.trim() ? data.displayName : 'Unknown store');
          const date = data.createdAt?.toDate?.() ?? new Date(data.createdAt ?? 0);
          return (
            <li key={row.id} className="flex flex-wrap justify-between gap-2 py-3">
              <div>
                <p className="font-semibold">{adminActivityLabel(typeof data.action === 'string' ? data.action : 'Admin activity')}</p>
                {id ? <Link className="text-indigo-700" href={'/admin/stores/' + encodeURIComponent(id)}>{name}</Link> : <span>Platform</span>}
                {data.bookingId && id && <Link className="ml-2 text-indigo-700" href={'/admin/bookings?'+new URLSearchParams({ store:id,q:String(data.bookingId),view:'all' })}>Booking details</Link>}
              </div>
              <div className="text-slate-600">
                <p>{Number.isNaN(date.getTime()) ? 'Time unavailable' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Accra' }).format(date)}</p>
                {typeof data.actor === 'string' && <p>{data.actor}</p>}
              </div>
            </li>
          );
        })}
      </ul> : <p className="text-sm text-slate-600">No admin activity recorded.</p>}
    </SectionCard>
  );
}
