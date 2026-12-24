import { createHash } from 'node:crypto';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAuthenticatedAdminSession } from '@/lib/admin-session-server';
import { adminFirestore } from '@/lib/firebase-admin';
import { clearUnpaidBookingAttempts, previewUnpaidBookingCleanup } from './actions';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function BookingCleanup({ searchParams }: { searchParams: Promise<{ preview?: string; notice?: string }> }) {
  const session = await getAuthenticatedAdminSession();
  if (!session || session.scope !== 'platform' || session.role !== 'super_admin') redirect('/admin');
  const { preview, notice } = await searchParams;
  const snapshot = preview && /^[a-f0-9-]{36}$/.test(preview) ? await adminFirestore().collection('adminBookingCleanupPreviews')
    .doc(createHash('sha256').update(session.email).digest('hex')).get().catch(() => null) : null;
  const data = snapshot?.data();
  const current = data?.nonce === preview && data?.expiresAtMs > Date.now() ? data : undefined;
  const candidates = Array.isArray(current?.entries) ? current.entries.length : 0;
  return <main className="space-y-4 max-w-3xl">
    <Link href="/admin/bookings" className="text-sm text-indigo-700">Back to Bookings</Link>
    <h1 className="text-2xl font-bold">Clear expired unpaid checkout attempts</h1>
    <p>Only for stores using paid-only online bookings. Attempts must have been expired for at least 24 hours and have no Paystack checkout. Paid, partially paid, manual and active bookings are never cleared here. Checkouts that could still receive payment are kept for reconciliation.</p>
    {notice && <p role="status">{notice === 'expired' ? 'Preview expired. Run a new preview.' : notice === 'confirm' ? 'Confirm the selected batch first.' : 'Unable to complete the action. Try again.'}</p>}
    {current && <p role="status">{current.used ? `Cleared ${Number(current.cleared)} eligible attempts.` : `Checked ${Number(current.scanned)} records. ${candidates} can be cleared.`}</p>}
    {current && candidates > 0 && !current.used && <form action={clearUnpaidBookingAttempts} className="space-y-3 rounded-xl border p-4">
      <input name="nonce" type="hidden" value={String(preview)}/>
      <label className="block"><input type="checkbox" name="confirm" value="clear" required/> Permanently clear these {candidates} eligible expired attempts.</label>
      <button className="rounded-lg bg-rose-700 px-4 py-2 text-white">Clear expired attempts</button>
    </form>}
    <form action={previewUnpaidBookingCleanup} className="flex gap-3">
      <button className="rounded-lg bg-slate-900 px-4 py-2 text-white">Preview cleanup</button>
    </form>
    {current?.cursor && (!candidates || current.used) && <form action={previewUnpaidBookingCleanup}>
      <input name="cursorId" type="hidden" value={String(current.cursor.id)}/>
      <input name="cursorTime" type="hidden" value={String(current.cursor.holdUntilMs)}/>
      <button className="rounded-lg border px-4 py-2">Check next batch</button>
    </form>}
  </main>;
}
