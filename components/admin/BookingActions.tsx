'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

type BookingAction = 'approve' | 'remove' | 'payment-link';

export default function BookingActions({ storeId, bookingId, canApprove }: {
  storeId: string;
  bookingId: string;
  canApprove: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const [link, setLink] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function run(action: BookingAction) {
    setPending(true);
    setError(false);
    setMessage('');
    try {
      const response = await fetch('/api/admin/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storeId, bookingId, action }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'Unable to update booking.');
      if (action === 'payment-link') {
        setLink(result.url);
        setMessage('Payment link ready.');
      } else {
        setMessage(action === 'approve' ? 'Booking approved.' : 'Booking deleted.');
        router.refresh();
      }
    } catch (failure) {
      setError(true);
      setMessage(failure instanceof Error ? failure.message : 'Unable to update booking.');
    } finally {
      setPending(false);
      setConfirmDelete(false);
    }
  }

  return (
    <div className="min-w-44 space-y-2 text-xs">
      <div className="flex flex-wrap gap-2">
        {canApprove && <button type="button" disabled={pending} className="font-semibold text-indigo-700 disabled:opacity-50" onClick={() => void run('approve')}>Approve</button>}
        <button type="button" disabled={pending} className="font-semibold text-indigo-700 disabled:opacity-50" onClick={() => void run('payment-link')}>Generate payment link</button>
        <button type="button" disabled={pending} className="font-semibold text-rose-700 disabled:opacity-50" onClick={() => setConfirmDelete(true)}>Delete</button>
      </div>
      {confirmDelete && (
        <div className="space-y-2 rounded-lg border border-rose-200 p-2">
          <p>Remove this booking from active lists? Its audit record will be kept.</p>
          <button type="button" disabled={pending} className="mr-3 font-semibold text-rose-700" onClick={() => void run('remove')}>Confirm delete</button>
          <button type="button" disabled={pending} onClick={() => setConfirmDelete(false)}>Cancel</button>
        </div>
      )}
      {link && (
        <div className="space-y-1">
          <input aria-label="Booking payment link" className="w-full rounded border px-1 py-1" readOnly value={link} onFocus={event => event.currentTarget.select()} />
          <button type="button" className="font-semibold text-indigo-700" onClick={async () => {
            try { await navigator.clipboard.writeText(link); setMessage('Link copied.'); }
            catch { setMessage('Select the link above to copy it.'); }
          }}>Copy link</button>
        </div>
      )}
      {message && <p role={error ? 'alert' : 'status'} className={error ? 'text-rose-700' : 'text-emerald-700'}>{message}</p>}
    </div>
  );
}
