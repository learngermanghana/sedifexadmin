const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cleanupBookingCandidate, cleanupConsent, unusedRecoveryLinkState, minimumExpiredAgeMs } = require('/tmp/sedifex-payments-test/unpaid-booking-cleanup.js');
const now = 200000000;
const row = {
  storeId:'store-a', bookingId:'booking-a', reference:'IB-BOOKING-A',
  source:'integration', recordType:'service_booking', requireVerifiedOnlinePayment:true,
  paymentInitializationRequested:true, paymentInitializationStatus:'failed',
  onlineBookingHoldUntilMs:now-minimumExpiredAgeMs-1, bookingStatus:'pending_approval',
  status:'pending', paymentStatus:'pending', payment_status:'pending', paymentAmount:100,
  amountOutstanding:100, payment:{status:'pending',confirmed:false,amount:100,amountOutstanding:100},
};
const eligible = data => cleanupBookingCandidate(data,'store-a','booking-a',now);
test('requires current store consent and strictly expired paid-only checkout', () => {
  assert.equal(cleanupConsent({ publicBooking:{paidOnlineBookingsOnly:true} }),true);
  for (const prefs of [undefined,{}, {publicBooking:{paidOnlineBookingsOnly:false}}, {publicBooking:{paidOnlineBookingsOnly:'true'}}])
    assert.equal(cleanupConsent(prefs),false);
  assert.equal(eligible(row),true);
  for (const change of [
    {storeId:'store-b'},{bookingId:'booking-b'},{requireVerifiedOnlinePayment:false},{source:'manual_admin'},
    {onlineBookingHoldUntilMs:now-1000},{slotId:'event-slot'},{bookingStatus:'confirmed'},
    {paymentInitializationStatus:'initialized'},{paymentInitializationStatus:'initializing'},
  ]) assert.equal(eligible({...row,...change}),false);
});
test('keeps payments, provider signals, and nonempty checkout claims for reconciliation', () => {
  for (const change of [{amountOutstanding:50},{amountReceived:1},{depositAmount:1},{paymentStatus:'paid'},{payment_status:'partially_paid'},
    {verifiedOnlinePaymentAt:now},{paymentConfirmedAt:now},{paymentReference:'paystack-ref'},
    {paymentUrl:'https://checkout.example.test'}, {payment:{...row.payment,reference:'nested-ref'}}])
    assert.equal(eligible({...row,...change}),false);
  const unused = {token:'f'.repeat(64),expiresAtMs:now+1000};
  assert.equal(unusedRecoveryLinkState(undefined),true);
  assert.equal(unusedRecoveryLinkState(unused),true);
  assert.equal(unusedRecoveryLinkState({...unused,checkoutStartedAtMs:now}),false);
  assert.equal(unusedRecoveryLinkState({...unused,checkoutReference:'provider-ref'}),false);
});
