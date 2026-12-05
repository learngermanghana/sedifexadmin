// Run: npx tsc lib/unified-payments.ts lib/record-status.ts --ignoreConfig --outDir /tmp/sedifex-payments-test --module commonjs --target es2022 --skipLibCheck --strict && node --test tests/unified-payments.test.cjs
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {unifyPayments,paymentRow} = require(process.env.PAYMENTS_TEST_MODULE || '/tmp/sedifex-payments-test/unified-payments.js');
const input=(source,doc)=>({source,doc});
test('paid order supersedes pending checkout mirror for same store and reference',()=>{
 const rows=unifyPayments([input('checkout',{id:'intent',storeId:'a',paymentReference:'p1',paymentStatus:'pending',amount:100}),input('orders',{id:'order',storeId:'a',paymentReference:'p1',paymentStatus:'paid',amount:100})]);
 assert.equal(rows.length,1);assert.equal(rows[0].state,'paid');
});
test('same reference in different stores and separate booking attempts stay independent',()=>{
 const rows=unifyPayments([input('orders',{id:'x',storeId:'a',paymentReference:'p1',bookingId:'b'}),input('orders',{id:'y',storeId:'b',paymentReference:'p1',bookingId:'b'}),input('checkout',{id:'z',storeId:'a',paymentReference:'p2',bookingId:'b'}),input('booking',{id:'b',storeId:'a',paymentReference:'p1'})]);
 assert.equal(rows.length,4);
});
test('booking payment balance honors paid state and recorded deposit',()=>{
 assert.equal(paymentRow(input('booking',{id:'b',paymentStatus:'paid',paymentAmount:100,amountOutstanding:80})).outstanding,0);
 const row=paymentRow(input('booking',{id:'b',paymentStatus:'partial',paymentAmount:100,amountReceived:25,amountOutstanding:75}));
 assert.equal(row.received,25);assert.equal(row.outstanding,75);
});
test('pending cash and failed payment do not count as received',()=>{
 const row=paymentRow(input('cash',{id:'c',path:'stores/a/cashOrders/c',sourceChannel:'quick_pay_cash',paymentStatus:'pending_cash',amount:100}));
 assert.equal(row.storeId,'a');assert.equal(row.channel,'quick_pay');assert.equal(row.received,null);
 assert.equal(paymentRow(input('orders',{paymentStatus:'refunded',amount:100,amountPaid:100})).received,null);
});
test('merchant reported POS cash tender does not overstate received amount',()=>{
 const row=paymentRow(input('pos',{total:80,payment:{method:'cash',amountPaid:100,changeDue:20}}));
 assert.equal(row.received,80);assert.match(row.evidence,/not Paystack/);
});
test('unrelated IDs without a payment reference are not merged',()=>{
 assert.equal(unifyPayments([input('orders',{id:'same',storeId:'a'}),input('checkout',{id:'same',storeId:'a'})]).length,2);
});
