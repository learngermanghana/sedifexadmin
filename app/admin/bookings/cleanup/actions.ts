'use server';

import { createHash, randomUUID } from 'node:crypto';
import { FieldPath, FieldValue, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { redirect } from 'next/navigation';
import { getAuthenticatedAdminSession } from '@/lib/admin-session-server';
import { adminFirestore } from '@/lib/firebase-admin';
import { cleanupBookingCandidate, cleanupBatchLimit, cleanupConsent, cleanupScanLimit, minimumExpiredAgeMs, safeCleanupId, unusedRecoveryLinkState } from '@/lib/unpaid-booking-cleanup';

const home = '/admin/bookings/cleanup';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
type Entry = { storeId: string; bookingId: string };
type Cursor = { id: string; holdUntilMs: number };
const receiptId = (email: string) => hash(email);

async function cleanupSession() {
  const s = await getAuthenticatedAdminSession();
  if (!s || s.scope !== 'platform' || s.role !== 'super_admin') redirect('/admin');
  return s;
}

function references(db: Firestore, { storeId, bookingId }: Entry) {
  const store = db.collection('stores').doc(storeId);
  const customerFacingRef = 'IB-' + bookingId.slice(0, 16).toUpperCase();
  const key = hash(JSON.stringify([storeId, bookingId]));
  return {
    booking: store.collection('integrationBookings').doc(bookingId),
    mirror: db.collection('integrationBookings').doc(bookingId),
    settings: db.collection('storeSettings').doc(storeId),
    state: db.collection('bookingPaymentLinkState').doc(key),
    claim: db.collection('bookingCheckoutClaims').doc(key),
    orders: [store.collection('integrationOrders').where('bookingId','==',bookingId).limit(1),
      store.collection('integrationOrders').where('booking_id','==',bookingId).limit(1),
      db.collection('integrationOrders').where('bookingId','==',bookingId).limit(1),
      db.collection('integrationOrders').where('booking_id','==',bookingId).limit(1)],
    checkoutRefs: [customerFacingRef, 'BOOKING-' + bookingId].map(reference => db.collection('checkoutIntents').doc(reference)),
  };
}

// All reads are repeated inside the Firestore transaction before deleting.
async function eligible(db: Firestore, entry: Entry, now: number, tx?: Transaction) {
  const refs = references(db, entry);
  const docRead = (ref: typeof refs.booking) => tx ? tx.get(ref) : ref.get();
  const [booking, mirror, settings, state, claim, ...checkouts] = await Promise.all([
    docRead(refs.booking), docRead(refs.mirror), docRead(refs.settings), docRead(refs.state), docRead(refs.claim),
    ...refs.checkoutRefs.map(docRead),
  ]);
  if (!cleanupConsent(settings.data()) || claim.exists || checkouts.some(s => s.exists)
    || !cleanupBookingCandidate(booking.data(), entry.storeId, entry.bookingId, now)
    || !cleanupBookingCandidate(mirror.data(), entry.storeId, entry.bookingId, now)
    || !unusedRecoveryLinkState(state.data())) return null;
  const orders = await Promise.all(refs.orders.map(q => tx ? tx.get(q) : q.get()));
  if (orders.some(s => !s.empty)) return null;
  const link = state.exists ? db.collection('bookingPaymentLinks').doc(hash(String(state.get('token')))) : null;
  if (link) {
    const saved = await docRead(link);
    if (!saved.exists || saved.get('storeId') !== entry.storeId || saved.get('bookingId') !== entry.bookingId) return null;
  }
  return { ...refs, link, hasState: state.exists };
}

export async function previewUnpaidBookingCleanup(form: FormData) {
  const session = await cleanupSession();
  const cursorId = safeCleanupId(form.get('cursorId'));
  const cursorTime = Number(form.get('cursorTime'));
  const now = Date.now(), nonce = randomUUID();
  let next = home + '?notice=failed';
  try {
    const db = adminFirestore();
    let query = db.collection('integrationBookings').where('onlineBookingHoldUntilMs','<=',now - minimumExpiredAgeMs)
      .orderBy('onlineBookingHoldUntilMs').orderBy(FieldPath.documentId()).limit(cleanupScanLimit);
    if (cursorId && Number.isSafeInteger(cursorTime) && cursorTime > 0) query = query.startAfter(cursorTime, cursorId);
    const snapshot = await query.get();
    const entries: Entry[] = [];
    let scanned = 0, last: Cursor | null = null;
    for (const doc of snapshot.docs) {
      scanned++;
      last = { id: doc.id, holdUntilMs: Number(doc.get('onlineBookingHoldUntilMs')) };
      const storeId = safeCleanupId(doc.get('storeId')), bookingId = safeCleanupId(doc.id);
      if (!storeId || !bookingId || !cleanupBookingCandidate(doc.data(), storeId, bookingId, now)) continue;
      const entry = { storeId, bookingId };
      if (await eligible(db, entry, now)) entries.push(entry);
      if (entries.length === cleanupBatchLimit) break;
    }
    const cursor = scanned < snapshot.size || snapshot.size === cleanupScanLimit ? last : null;
    await db.collection('adminBookingCleanupPreviews').doc(receiptId(session.email)).set({
      nonce, expiresAtMs: now + 10 * 60_000, entries, cursor, scanned,
    });
    next = home + '?preview=' + nonce;
  } catch {
    // Do not print document contents, payment references or customer identifiers.
    console.error('Could not prepare unpaid booking cleanup');
  }
  redirect(next);
}

export async function clearUnpaidBookingAttempts(form: FormData) {
  const session = await cleanupSession();
  const nonce = safeCleanupId(form.get('nonce'));
  if (!nonce || form.get('confirm') !== 'clear') redirect(home + '?notice=confirm');
  let next = home + '?notice=failed';
  try {
    const db = adminFirestore();
    const preview = db.collection('adminBookingCleanupPreviews').doc(receiptId(session.email));
    const audit = db.collection('adminBookingCleanupAudit').doc(nonce);
    const result = await db.runTransaction(async tx => {
      const [ticket, prior] = await Promise.all([tx.get(preview), tx.get(audit)]);
      const data = ticket.data(), now = Date.now();
      if (prior.exists && prior.get('actor') === session.email) return Number(prior.get('cleared'));
      if (!data || data.nonce !== nonce || data.expiresAtMs <= now || !Array.isArray(data.entries)
        || !data.entries.length || data.entries.length > cleanupBatchLimit) return null;
      const candidates = await Promise.all((data.entries as Entry[]).map(entry =>
        safeCleanupId(entry?.storeId) && safeCleanupId(entry?.bookingId) ? eligible(db, entry, now, tx) : null));
      let cleared = 0;
      for (const row of candidates) {
        if (!row) continue;
        tx.delete(row.booking);
        tx.delete(row.mirror);
        if (row.hasState) tx.delete(row.state);
        if (row.link) tx.delete(row.link);
        cleared++;
      }
      tx.create(audit, { actor: session.email, actorRole: session.role, cleared,
        skipped: data.entries.length - cleared, createdAt: FieldValue.serverTimestamp() });
      tx.update(preview, { entries: [], cleared, used: true });
      return cleared;
    });
    next = result === null ? home + '?notice=expired' : home + '?preview=' + nonce;
  } catch {
    console.error('Could not clear unpaid booking attempts');
  }
  redirect(next);
}
