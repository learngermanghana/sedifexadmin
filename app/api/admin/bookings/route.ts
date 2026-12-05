import { randomBytes } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';
import { authorizeAdminRequest } from '@/lib/admin-api-auth';
import { bookingCanBeApproved, bookingDetails, bookingLinkHash, bookingRecord, bookingText } from '@/lib/admin-booking-payment-link';
import { adminFirestore } from '@/lib/firebase-admin';
import { bookingPresentation, paymentPresentation, recordAmounts } from '@/lib/record-status';

export const runtime = 'nodejs';

function response(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function failure(message: string, status: number) {
  return response({ ok: false, message }, status);
}

export async function POST(request: Request) {
  const session = await authorizeAdminRequest(request, { roles: ['super_admin', 'ops_admin'] });
  if (!session || request.headers.get('origin') !== new URL(request.url).origin) return failure('Not authorized.', 403);

  const body = bookingRecord(await request.json().catch(() => null));
  const storeId = bookingText(body.storeId);
  const bookingId = bookingText(body.bookingId);
  const action = bookingText(body.action);
  const idPattern = /^[A-Za-z0-9_-]{1,220}$/;
  if (!idPattern.test(storeId) || !idPattern.test(bookingId) || !['approve', 'remove', 'payment-link'].includes(action)) {
    return failure('Invalid booking or action.', 400);
  }

  try {
    const db = adminFirestore();
    const store = db.collection('stores').doc(storeId);
    const primary = store.collection('integrationBookings').doc(bookingId);
    const mirror = db.collection('integrationBookings').doc(bookingId);
    const key = bookingLinkHash(JSON.stringify([storeId, bookingId]));
    const linkState = db.collection('bookingPaymentLinkState').doc(key);
    const claim = db.collection('bookingCheckoutClaims').doc(key);

    return await db.runTransaction(async (tx) => {
      const [storeSnap, primarySnap, mirrorSnap, stateSnap, claimSnap] = await tx.getAll(store, primary, mirror, linkState, claim);
      const merchantBooking = primarySnap.data();
      const rootBooking = mirrorSnap.data();
      const copies = [merchantBooking, rootBooking].filter((data): data is Record<string, unknown> => !!data);
      if (!storeSnap.exists || !rootBooking || bookingText(rootBooking.storeId ?? rootBooking.store_id ?? rootBooking.merchantId) !== storeId) {
        return failure('Booking not found for this store.', 404);
      }
      const primaryStore = bookingText(merchantBooking?.storeId ?? merchantBooking?.store_id ?? merchantBooking?.merchantId);
      if (primaryStore && primaryStore !== storeId) return failure('Booking ownership needs review.', 409);
      if (copies.some(data => data.adminDeletedAt || data.status === 'deleted')) return failure('This booking has been deleted.', 409);

      const current = merchantBooking ?? rootBooking;
      const audit = (event: string) => tx.create(db.collection('adminAuditLogs').doc(), {
        action: event, storeId, bookingId, actor: session.email, actorRole: session.role,
        createdAt: FieldValue.serverTimestamp(),
      });

      if (action === 'payment-link') {
        if (!primarySnap.exists) return failure('The store copy of this booking needs to be restored before creating a payment link.', 409);
        const details = bookingDetails(current);
        if (!details.payable || copies.some(data => !bookingDetails(data).payable || data.paymentConfirmedAt || data.payment_confirmed_at)) {
          return failure('This booking has no eligible balance to collect.', 409);
        }
        const state = stateSnap.data();
        const now = Date.now();
        const reusable = typeof state?.token === 'string' && /^[a-f0-9]{64}$/.test(state.token)
          && state.expiresAtMs > now && state.amount === details.outstanding && state.currency === details.currency;
        const token = reusable ? state.token : randomBytes(32).toString('hex');
        const expiresAtMs = reusable ? state.expiresAtMs : now + 7 * 24 * 60 * 60 * 1000;
        if (!reusable) {
          tx.create(db.collection('bookingPaymentLinks').doc(bookingLinkHash(token)), { storeId, bookingId, expiresAtMs });
          tx.set(linkState, { token, expiresAtMs, amount: details.outstanding, currency: details.currency }, { merge: true });
          audit('admin_booking_payment_link_created');
        }
        return response({ ok: true, url: 'https://pay.sedifex.com/booking-payment/' + token });
      }

      const now = FieldValue.serverTimestamp();
      let patch: Record<string, unknown>;
      if (action === 'approve') {
        if (copies.some(data => !bookingCanBeApproved(data) && bookingPresentation(data).state !== 'confirmed')) {
          return failure('This booking is no longer awaiting approval.', 409);
        }
        if (copies.every(data => bookingPresentation(data).state === 'confirmed')) return response({ ok: true });
        patch = { status: 'confirmed', bookingStatus: 'confirmed', booking_status: 'confirmed', confirmedAt: now, updatedAt: now };
        audit('admin_booking_approved');
      } else {
        const hasPaymentActivity = copies.some(data => {
          const payment = paymentPresentation(data).state;
          return !['pending', 'failed', 'unknown', 'cancelled'].includes(payment)
            || bookingPresentation(data).state === 'completed'
            || (recordAmounts(data).received ?? 0) > 0
            || Boolean(data.paymentConfirmedAt || data.payment_confirmed_at || data.paymentUrl || data.checkoutUrl
              || data.paymentReference || data.payment_reference);
        });
        if (hasPaymentActivity || claimSnap.exists || stateSnap.get('checkoutStartedAtMs')) {
          return failure('This booking has payment activity. Review it in Payments before removing it.', 409);
        }
        patch = { status: 'deleted', bookingStatus: 'deleted', booking_status: 'deleted', adminDeletedAt: now, updatedAt: now };
        if (stateSnap.exists) tx.update(linkState, { expiresAtMs: 0, token: null });
        audit('admin_booking_deleted');
      }
      if (primarySnap.exists) tx.update(primary, patch);
      tx.update(mirror, patch);
      return response({ ok: true });
    });
  } catch {
    return failure('Unable to update this booking. Please try again.', 500);
  }
}
