type Row = Record<string, unknown>
export const cleanupBatchLimit = 20
export const cleanupScanLimit = 60
export const minimumExpiredAgeMs = 24 * 60 * 60_000

const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const has = (value: unknown) => value != null && value !== '' && value !== false
const validId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,180}$/.test(id) && !/^__.*__$/.test(id)
export const safeCleanupId = (id: unknown) => validId(id) ? id : ''

export function cleanupBookingCandidate(data: Row | undefined, storeId: string, bookingId: string, now: number) {
  if (!data || !validId(storeId) || !validId(bookingId) ||
    data.storeId !== storeId || data.bookingId !== bookingId ||
    data.reference !== 'IB-' + bookingId.slice(0, 16).toUpperCase() ||
    data.source !== 'integration' || data.recordType !== 'service_booking' ||
    data.requireVerifiedOnlinePayment !== true || data.paymentInitializationRequested !== true ||
    data.paymentInitializationStatus !== 'failed' ||
    typeof data.onlineBookingHoldUntilMs !== 'number' || !Number.isFinite(data.onlineBookingHoldUntilMs) ||
    data.onlineBookingHoldUntilMs > now - minimumExpiredAgeMs ||
    data.bookingStatus !== 'pending_approval' || data.status !== 'pending' ||
    data.paymentStatus !== 'pending' || data.payment_status !== 'pending' || data.slotId ||
    typeof data.paymentAmount !== 'number' || !Number.isFinite(data.paymentAmount) || data.paymentAmount <= 0 ||
    data.amountOutstanding !== data.paymentAmount) return false

  const p = record(data.payment)
  if (p.confirmed !== false || p.status !== 'pending' || p.amount !== data.paymentAmount ||
    p.amountOutstanding !== data.paymentAmount || Number(p.depositAmount ?? 0) !== 0) return false
  if (['verifiedOnlinePaymentAt','paymentConfirmedAt','payment_confirmed_at','paymentVerifiedAt','payment_verified_at',
    'paidAt','paid_at','paymentReference','payment_reference','paystackReference','paymentUrl','payment_url',
    'checkoutUrl','checkout_url','authorizationUrl','authorization_url','sedifexOrderId','clientOrderId',
    'confirmedAt','rescheduledAt','cancelledAt','completedAt','customerPortalRequest','slot_id',
  ].some(key => has(data[key])) ||
    ['reference','paymentUrl','confirmedAt','verifiedAt','paidAt'].some(key => has(p[key])) ||
    ['amountPaid','amount_paid','amountReceived','amount_received','depositAmount','depositPaid','deposit_paid'].some(key => Number(data[key] ?? 0) !== 0)) return false
  return true
}

export function cleanupConsent(settings: Row | undefined) {
  return record(settings?.publicBooking).paidOnlineBookingsOnly === true
}

// A recovery link may have been prepared, but any invocation of its checkout
// must be retained for provider reconciliation, even if the provider timed out.
export function unusedRecoveryLinkState(state: Row | undefined) {
  if (!state) return true
  return typeof state.token === 'string' && /^[a-f0-9]{64}$/.test(state.token) &&
    !['checkoutReference','checkoutAttemptId','checkoutStartedAtMs','paymentReference','paidAt'].some(key => has(state[key]))
}
