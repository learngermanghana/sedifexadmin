import { bookingPresentation } from './record-status'
import { createHash } from 'node:crypto'

type RecordData = Record<string, unknown>

export function bookingText(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

export function bookingRecord(value: unknown): RecordData {
  return value && typeof value === 'object' ? value as RecordData : {}
}

export function bookingLinkHash(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

// Match the eligibility and amount checks in Sedifex Functions' bookingPaymentLinks.
export function bookingDetails(booking: RecordData) {
  const payment = bookingRecord(booking.payment)
  const status = bookingText(booking.paymentStatus ?? booking.payment_status ?? payment.status).toLowerCase()
  const appointment = bookingText(booking.bookingStatus ?? booking.status).toLowerCase()
  const amount = Number(booking.paymentAmount ?? booking.amount ?? booking.total ?? payment.amount ?? 0)
  const requestedCurrency = (bookingText(booking.currency ?? bookingRecord(booking.attributes).currency ?? payment.currency) || 'GHS').toUpperCase()
  const currency = /^[A-Z]{3}$/.test(requestedCurrency) ? requestedCurrency : 'GHS'
  const paid = ['paid', 'success', 'successful', 'succeeded', 'settled', 'verified'].includes(status) || payment.confirmed === true
  const cancelled = [appointment, bookingText(booking.status).toLowerCase()].some(value =>
    ['cancelled', 'canceled', 'completed', 'deleted', 'declined', 'rejected'].includes(value))
  const partial = ['partial', 'partially_paid', 'payment_partial', 'deposit_paid', 'part_paid'].includes(status)
  const savedBalance = booking.amountOutstanding ?? booking.amount_outstanding ?? payment.amountOutstanding
  const received = Number(booking.amountReceived ?? booking.amount_received ?? booking.amountPaid ?? payment.amountPaid
    ?? (partial ? booking.depositPaid ?? (savedBalance == null ? booking.depositAmount ?? payment.depositAmount : amount - Number(savedBalance)) : 0) ?? 0)
  const outstanding = Number(savedBalance ?? amount - received)
  const payable = !paid && !cancelled
    && ['', 'pending', 'unpaid', 'payment_pending', 'pending_payment', 'checkout_created', 'failed', 'payment_failed', 'partial', 'partially_paid', 'payment_partial', 'deposit_paid', 'part_paid'].includes(status)
    && Number.isFinite(amount) && Math.round(amount * 100) > 0 && currency === requestedCurrency
    && received >= 0 && Math.round(outstanding * 100) > 0 && Math.round((outstanding + received) * 100) === Math.round(amount * 100)
  return { amount, outstanding: paid ? 0 : outstanding, currency, paid, payable }
}


export function bookingCanBeApproved(booking: RecordData) {
  const status = bookingText(booking.bookingStatus ?? booking.booking_status ?? bookingRecord(booking.booking).status ?? booking.status).toLowerCase()
  return bookingPresentation(booking).state === 'pending' || ['booked', 'requested'].includes(status)
}
