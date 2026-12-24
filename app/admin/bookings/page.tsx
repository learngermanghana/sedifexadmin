import { bookingCanBeApproved } from '@/lib/admin-booking-payment-link';
import BookingActions from '@/components/admin/BookingActions';
import { bookingPresentation, paymentPresentation, payoutPresentation, recordAmounts, formatRecordAmount } from '../../../lib/record-status';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CalendarDays, CreditCard, Search } from 'lucide-react';
import { SectionCard, StatCard, StatusBadge } from '../../../components/admin/ui';
import { getFirebaseEnvStatus, listAllFirestoreDocuments, listBookingNotifications } from '../../../lib/firebase-admin';
import { getAuthenticatedAdminSession } from '../../../lib/admin-session-server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type SearchParams = Promise<{ q?: string; view?: string; page?: string; store?: string }>;
type Doc = Record<string, unknown> & { id?: string; path?: string; createTime?: string | null; updateTime?: string | null };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown, fallback = '') {
  if (typeof value === 'string') return value.trim() || fallback;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function numberValue(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function timestamp(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof value === 'number') return value;
  if (typeof value === 'object') {
    const candidate = value as { seconds?: unknown; _seconds?: unknown; toMillis?: () => number };
    if (typeof candidate.toMillis === 'function') return candidate.toMillis();
    const seconds = typeof candidate.seconds === 'number' ? candidate.seconds : typeof candidate._seconds === 'number' ? candidate._seconds : 0;
    return Number(seconds) * 1000;
  }
  return 0;
}

function createdAt(row: Doc) {
  return timestamp(row.createdAt ?? row.createdAtServer ?? row.updatedAt ?? row.createTime ?? row.updateTime);
}

function formatDate(value: number) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function bookingStatus(row: Doc) {
  const booking = record(row.booking);
  return text(row.bookingStatus ?? row.booking_status ?? row.status ?? booking.status, 'pending').toLowerCase().replace(/[\s-]+/g, '_');
}

function paymentStatus(row: Doc) {
  const payment = record(row.payment);
  return text(row.paymentStatus ?? row.payment_status ?? payment.status, 'pending').toLowerCase().replace(/[\s-]+/g, '_');
}

function isPaid(row: Doc) {
  return paymentPresentation(row).state === 'paid';
}

function isPaymentConfirmed(row: Doc) {
  const payment = record(row.payment);
  return Boolean(row.paymentConfirmedAt ?? row.payment_confirmed_at ?? payment.confirmedAt ?? payment.confirmed_at);
}

function customerName(row: Doc) {
  const customer = record(row.customer);
  return text(row.customerName ?? row.name ?? customer.name, 'Customer');
}

function customerContact(row: Doc) {
  const customer = record(row.customer);
  return text(row.customerEmail ?? customer.email) || text(row.customerPhone ?? customer.phone, 'No contact');
}

function serviceName(row: Doc) {
  const booking = record(row.booking);
  return text(row.serviceName ?? row.itemName ?? row.productName ?? booking.serviceName, 'Service booking');
}

function amount(row: Doc) {
  const payment = record(row.payment);
  return numberValue(row.paymentAmount ?? row.amount ?? row.total ?? payment.amount);
}

function storeId(row: Doc) {
  const metadata = record(row.metadata);
  return text(row.storeId ?? row.store_id ?? row.merchantId ?? metadata.storeId, '');
}

function reference(row: Doc) {
  const payment = record(row.payment);
  return text(row.reference ?? row.bookingReference ?? row.paymentReference ?? payment.reference ?? row.id, row.id || '—');
}

function schedule(row: Doc) {
  const booking = record(row.booking);
  const date = text(row.bookingDate ?? row.date ?? booking.preferredDate);
  const time = text(row.bookingTime ?? row.time ?? booking.preferredTime);
  return [date, time].filter(Boolean).join(' · ') || 'Not scheduled';
}

function paymentLabel(row: Doc) {
  const payment = paymentPresentation(row);
  if (payment.state === 'paid' && !isPaymentConfirmed(row)) return 'Paid · confirmation not recorded';
  return payment.label;
}

function paymentTone(row: Doc): 'green' | 'yellow' | 'red' | 'blue' | 'slate' {
  const payment = paymentPresentation(row);
  if (payment.state === 'paid' && !isPaymentConfirmed(row)) return 'yellow';
  return payment.tone === 'success' ? 'green' : payment.tone === 'danger' ? 'red' : payment.tone === 'warning' ? 'yellow' : 'slate';
}

function bookingLabel(row: Doc) { return bookingPresentation(row).label; }

function bookingIdentity(row: Doc) {
  return [...new Set([text(row.id), text(row.bookingId), text(row.booking_id), reference(row)].filter(Boolean))];
}

function notificationSummary(rows: Doc[], booking: Doc) {
  const ids = bookingIdentity(booking);
  const matching = rows.filter(row => {
    if (text(row.storeId) !== storeId(booking)) return false;
    const data = record(row.data);
    return [text(data.bookingId), text(data.booking_id), text(row.reference)].some(id => ids.includes(id));
  }).sort((a, b) => createdAt(b) - createdAt(a));
  const statusLabel = (value: string) => {
    if (value === 'delivery_accepted') return 'Accepted by sender';
    if (value === 'delivery_failed' || value === 'webhook_error') return 'Delivery failed';
    if (value === 'queued_no_live_sender') return 'No live sender';
    if (value === 'queued') return 'Queued';
    return value.replace(/_/g, ' ');
  };
  // Keep the two recipient outcomes independent, and never let a successful
  // customer delivery mask a failed or missing store delivery.
  const latestEvent = matching[0]?.eventType;
  const eventRows = matching.filter(row => row.eventType === latestEvent);
  const customer = eventRows.find(row => text(row.recipientType).toLowerCase() === 'customer');
  const storeRows = eventRows.filter(row => text(row.recipientType).toLowerCase() === 'store');
  const stores = [...new Map(storeRows.slice().reverse().map(row => [text(row.to), row])).values()];
  const outcomes = [customer, ...stores].filter((row): row is Doc => Boolean(row));
  const status = (row: Doc) => text(row.status, 'queued').toLowerCase();
  const describe = (row: Doc) => [statusLabel(status(row)), text(row.deliveryReason ?? row.errorMessage, '')].filter(Boolean).join(' — ');
  const failed = outcomes.some(row => ['delivery_failed', 'webhook_error'].includes(status(row)));
  const accepted = Boolean(customer && stores.length && outcomes.every(row => status(row) === 'delivery_accepted'));
  const detail = [
    latestEvent ? text(latestEvent) : 'No matching notification outbox record',
    `Client: ${customer ? describe(customer) : 'No email record'}`,
    `Store: ${stores.length ? stores.map(describe).join('; ') : 'No email record'}`,
  ].join(' · ');
  return {
    label: failed ? 'Delivery failed' : accepted ? 'Both accepted by sender' : !matching.length ? 'No email record' : 'Incomplete / pending',
    tone: failed ? ('red' as const) : accepted ? ('green' as const) : ('yellow' as const),
    detail,
  };
}

async function loadData() {
  if (!getFirebaseEnvStatus().ready) return { bookings: [] as Doc[], notifications: [] as Doc[], warnings: [] as string[], notificationsAvailable: false, stores: new Map<string, string>(), error: 'Firebase environment variables are not ready.' };
  try {
    const warnings: string[] = [];
    const [bookingsResult, storesResult, settingsResult] = await Promise.all([
      listAllFirestoreDocuments('integrationBookings'),
      listAllFirestoreDocuments('stores').catch(() => { warnings.push('Some workspace names could not be loaded. Showing workspace IDs.'); return { documents: [] as Doc[] }; }),
      listAllFirestoreDocuments('storeSettings').catch(() => { warnings.push('Some workspace names could not be loaded. Showing workspace IDs.'); return { documents: [] as Doc[] }; }),
    ]);
    const stores = new Map<string, string>();
    [...(settingsResult.documents as Doc[]), ...(storesResult.documents as Doc[])].forEach((store) => {
      const id = text(store.id ?? store.storeId);
      if (!id) return;
      stores.set(id, text(store.displayName ?? store.storeName ?? store.businessName ?? store.name, id));
    });
    return { bookings: bookingsResult.documents as Doc[], notifications: [] as Doc[], warnings: [...new Set(warnings)], notificationsAvailable: true, stores, error: null as string | null };
  } catch (error) {
    return { bookings: [] as Doc[], notifications: [] as Doc[], warnings: [] as string[], notificationsAvailable: false, stores: new Map<string, string>(), error: error instanceof Error ? error.message : 'Unable to load bookings.' };
  }
}

export default async function AdminBookingsPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await getAuthenticatedAdminSession();
  if (!session || session.scope !== 'platform' || !['super_admin', 'ops_admin', 'support', 'analyst'].includes(session.role)) {
    redirect('/admin');
  }

  const canManage = ['super_admin', 'ops_admin'].includes(session.role);
  const params = await searchParams;
  const query = (params.q || '').trim().toLowerCase();
  const view = ['attention', 'paid', 'checkout', 'all'].includes(params.view || '') ? params.view! : 'attention';
  const data = await loadData();

  const all = [...data.bookings].filter(row => !row.adminDeletedAt && bookingStatus(row) !== 'deleted' && (!params.store || storeId(row) === params.store)).sort((a, b) => createdAt(b) - createdAt(a));
  const searched = query
    ? all.filter((row) => [
        ...bookingIdentity(row), customerName(row), customerContact(row), serviceName(row), storeId(row), data.stores.get(storeId(row)) || '',
      ].join(' ').toLowerCase().includes(query))
    : all;

  const attention = (row: Doc) => bookingCanBeApproved(row) || ['awaiting_verification', 'unknown', 'failed'].includes(paymentPresentation(row).state) || (isPaid(row) && !isPaymentConfirmed(row));
  const filtered = searched.filter((row) => {
    if (view === 'paid') return isPaid(row) && isPaymentConfirmed(row);
    if (view === 'checkout') return paymentStatus(row) === 'checkout_created';
    if (view === 'attention') return attention(row);
    return true;
  });

  const pageCount = Math.max(1, Math.ceil(filtered.length / 50));
  const requestedPage = Number(params.page);
  const page = Math.min(pageCount, Number.isFinite(requestedPage) ? Math.max(1, Math.floor(requestedPage)) : 1);
  const pageHref = (target: number) => `/admin/bookings?${new URLSearchParams({ view, q: params.q || '', store:params.store||'', page: String(target) })}`;
  const visibleBookings = filtered.slice((page - 1) * 50, page * 50);
  if (!data.error) {
    try {
      const notifications = await listBookingNotifications(visibleBookings.flatMap(bookingIdentity), visibleBookings.flatMap(bookingIdentity));
      data.notifications = notifications.documents as Doc[];
    } catch {
      data.notificationsAvailable = false;
      data.warnings.push('Notification status could not be loaded. Refresh to retry.');
    }
  }
  const open = (row: Doc) => !['cancelled', 'completed'].includes(bookingPresentation(row).state);
  const actionItems = [
    { label: 'Failed payments', count: searched.filter(row => open(row) && (paymentPresentation(row).state === 'failed' || row.paymentInitializationStatus === 'failed')).length },
    { label: 'Outstanding balances', count: searched.filter(row => open(row) && (recordAmounts(row).outstanding ?? 0) > 0).length },
    { label: 'Reschedule requests', count: searched.filter(row => open(row) && record(row.customerPortalRequest).type === 'reschedule' && record(row.customerPortalRequest).status === 'pending').length },
    { label: 'Unassigned bookings', count: searched.filter(row => open(row) && !row.assignedStaffUid).length },
    { label: 'Failed email deliveries on this page', count: data.notificationsAvailable
      ? visibleBookings.filter(row => notificationSummary(data.notifications, row).tone === 'red').length : null },
    { label: 'Payments requiring verification', count: searched.filter(row =>
      paymentPresentation(row).state === 'awaiting_verification' || (isPaid(row) && !isPaymentConfirmed(row))).length },
  ];
  const stats = [
    { label: 'Needs confirmation', value: String(all.filter(attention).length), delta: 'Booking or payment review' },
    { label: 'Checkout created', value: String(all.filter((row) => paymentStatus(row) === 'checkout_created').length), delta: 'Not yet Paystack-confirmed' },
    { label: 'Paid confirmed', value: String(all.filter((row) => isPaid(row) && isPaymentConfirmed(row)).length), delta: 'Payment confirmation recorded' },
    { label: 'All bookings', value: String(all.length), delta: 'Root booking mirror' },
  ];

  const views = [
    ['attention', 'Needs confirmation'],
    ['checkout', 'Checkout created'],
    ['paid', 'Paid confirmed'],
    ['all', 'All'],
  ];

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-slate-200 bg-slate-950 p-6 text-white shadow-sm sm:p-8">
        <div className="inline-flex items-center gap-2 rounded-full border border-indigo-300/20 bg-indigo-400/10 px-3 py-1 text-xs font-semibold text-indigo-100">
          <CalendarDays className="h-4 w-4" /> Client bookings
        </div>
        <h2 className="mt-5 text-3xl font-bold tracking-tight sm:text-4xl">See website bookings without digging through activity logs.</h2>
        <p className="mt-4 max-w-3xl text-sm leading-7 text-slate-300">
          This page reads the Sedifex booking mirror directly. “Checkout created” means checkout was opened; it is not proof of payment. A Paystack-confirmed booking must show a paid status with a payment confirmation timestamp.
        </p>
        {session.role === 'super_admin' && session.scope === 'platform' && <Link href="/admin/bookings/cleanup" className="mt-4 inline-flex rounded-lg bg-white px-3 py-2 text-sm font-semibold text-slate-900">Clear expired unpaid attempts</Link>}
      </section>

      {data.error ? <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{data.error}</div> : null}

      {data.warnings.map(warning => <p key={warning} role="alert" className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">{warning}</p>)}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => <StatCard key={stat.label} {...stat} />)}
      </section>

      <SectionCard title="Action Required">
        <p className="mb-3 text-sm text-slate-600">Across stores in the loaded results. Email failures reflect the bookings on this page.</p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {actionItems.map(item => (
            <div key={item.label} className="rounded-xl border border-slate-200 p-4">
              <p className="text-sm text-slate-600">{item.label}</p>
              <p className="text-xl font-semibold">{item.count ?? 'Unavailable'}</p>
            </div>
          ))}
        </div>
      </SectionCard>

      <SectionCard title="Booking records">
        <form action="/admin/bookings" className="mb-4 flex flex-col gap-3 lg:flex-row">
          <label className="relative flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input name="q" defaultValue={params.q || ''} placeholder="Search booking reference, customer, store, phone, or email" className="w-full rounded-2xl border border-slate-200 bg-white py-3 pl-11 pr-4 text-sm" />
          </label>
          <input type="hidden" name="view" value={view} />
          <input type="hidden" name="store" value={params.store||''}/> {params.store&&<Link href="/admin/bookings?view=all" className="text-sm text-indigo-700">Clear workspace filter</Link>}
          <button className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-bold text-white">Search</button>
        </form>

        <div className="mb-4 flex flex-wrap gap-2">
          {views.map(([key, label]) => (
            <Link key={key} href={`/admin/bookings?view=${key}${query ? `&q=${encodeURIComponent(query)}` : ''}${params.store ? '&store='+encodeURIComponent(params.store) : ''}`} className={`rounded-full border px-4 py-2 text-xs font-semibold ${view === key ? 'border-slate-950 bg-slate-950 text-white' : 'border-slate-200 bg-white text-slate-700'}`}>
              {label}
            </Link>
          ))}
        </div>

        <nav aria-label="Booking pages" className="mb-4 flex flex-wrap gap-4 text-sm">
          <span>{filtered.length} matching bookings · Page {page} of {pageCount}</span>
          {page > 1 ? <Link href={pageHref(page - 1)}>Previous</Link> : null}
          {page < pageCount ? <Link href={pageHref(page + 1)}>Next</Link> : null}
          <a href={pageHref(page)}>Refresh</a>
        </nav>
        <div className="overflow-x-auto rounded-2xl border border-slate-200">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3">Booking</th>
                <th className="px-4 py-3">Client workspace</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Schedule</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Booking state</th>
                {canManage && <th className="px-4 py-3">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {filtered.length ? visibleBookings.map((row) => {
                const owner = storeId(row);
                const amounts = recordAmounts(row);
                const payout = payoutPresentation(row);
                const emailState = data.notificationsAvailable ? notificationSummary(data.notifications, row) : { label: 'Status unavailable', tone: 'yellow' as const, detail: 'Notification records could not be loaded. Refresh to retry.' };
                return (
                  <tr key={row.id || reference(row)}>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatDate(createdAt(row))}</td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-950">{serviceName(row)}</p>
                      <p className="font-mono text-xs text-slate-500">{reference(row)}</p>{owner&&<div className="flex flex-wrap gap-2"><Link className="text-xs text-indigo-700" href={'/admin/payments?store='+encodeURIComponent(owner)+'&q='+encodeURIComponent(row.id||reference(row))}>Payment history</Link>{row.id&&<Link className="text-xs text-indigo-700" href={'/admin/bookings/support?store='+encodeURIComponent(owner)+'&booking='+encodeURIComponent(row.id)}>Support history</Link>}</div>}
                    </td>
                    <td className="px-4 py-3">
                      {owner ? <Link href={`/admin/stores/${encodeURIComponent(owner)}`} className="font-semibold text-indigo-600 hover:text-indigo-500">{data.stores.get(owner) || owner}</Link> : <span className="text-slate-500">Unknown</span>}
                      {owner ? <p className="text-xs text-slate-400">{owner}</p> : null}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{customerName(row)}</p>
                      <p className="text-xs text-slate-500">{customerContact(row)}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{schedule(row)}</td>
                    <td className="px-4 py-3 text-right font-semibold">{formatRecordAmount(amounts.total, amounts.currency)}</td>
                    <td className="px-4 py-3"><StatusBadge tone={paymentTone(row)}>{paymentLabel(row)}</StatusBadge><p className="mt-1 text-xs text-slate-500">Received: {formatRecordAmount(amounts.received, amounts.currency)} · Balance: {formatRecordAmount(amounts.outstanding, amounts.currency)}</p><p className="mt-1 text-xs text-slate-500">Payout: {payout.label}</p></td>
                    <td className="px-4 py-3">
                      <StatusBadge tone={emailState.tone}>{emailState.label}</StatusBadge>
                      <p className="mt-1 max-w-56 text-xs text-slate-500">{emailState.detail}</p>
                    </td>
                    <td className="px-4 py-3"><StatusBadge tone={bookingStatus(row) === 'confirmed' ? 'green' : bookingStatus(row) === 'pending_approval' ? 'yellow' : 'slate'}>{bookingLabel(row)}</StatusBadge></td>
                    {canManage && <td className="px-4 py-3">{owner && row.id && <BookingActions storeId={owner} bookingId={row.id} canApprove={bookingCanBeApproved(row)} />}</td>}
                  </tr>
                );
              }) : (
                <tr><td colSpan={canManage ? 10 : 9} className="px-4 py-10 text-center text-slate-500">No bookings match this view.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex items-start gap-3 rounded-2xl bg-blue-50 p-4 text-sm text-blue-900">
          <CreditCard className="mt-0.5 h-5 w-5 shrink-0" />
          <p><strong>Payment rule:</strong> “Checkout created” only means the Paystack checkout session exists. Treat the booking as paid only after Sedifex records a successful payment and confirmation timestamp.</p>
        </div>
      </SectionCard>
    </div>
  );
}
