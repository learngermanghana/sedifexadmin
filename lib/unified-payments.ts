import { paymentPresentation, recordAmounts } from './record-status';

export type PaymentSource = 'orders' | 'checkout' | 'booking' | 'cash' | 'pos' | 'admin_manual';
export type PaymentDoc = Record<string, unknown>;
export type PaymentInput = { source: PaymentSource; doc: PaymentDoc };
export type PaymentChannel = 'booking' | 'quick_pay' | 'manual' | 'website' | 'pos' | 'other';
export const CHANNEL_LABELS: Record<PaymentChannel, string> = {
  booking: 'Booking', quick_pay: 'Quick Pay', manual: 'Manual / cash', website: 'Website', pos: 'POS / recorded sale', other: 'Other payment',
};
function obj(value: unknown): PaymentDoc { return value && typeof value === 'object' && !Array.isArray(value) ? value as PaymentDoc : {}; }
function str(...values: unknown[]): string { for (const v of values) { if (typeof v === 'string' && v.trim()) return v.trim(); } return ''; }
function num(...values: unknown[]): number | null { for (const v of values) { if ((typeof v === 'number' || (typeof v === 'string' && v.trim())) && Number.isFinite(Number(v)) && Number(v) >= 0) return Number(v); } return null; }
function millis(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') return Date.parse(value) || 0;
  if (value instanceof Date) return value.getTime() || 0;
  const seconds = num(obj(value).seconds, obj(value)._seconds);
  return seconds === null ? 0 : seconds * 1000;
}
export function paymentRow({source, doc}: PaymentInput) {
  const p = obj(doc.payment), m = obj(doc.metadata), c = obj(doc.customer);
  const item = obj(Array.isArray(doc.items) ? doc.items[0] : null);
  const path = str(doc.path), id = str(doc.id);
  const storeId = str(doc.storeId, doc.store_id, doc.merchantId, m.storeId, path.startsWith('stores/') ? path.split('/')[1] : '');
  const explicitRef = str(doc.paymentReference, doc.payment_reference, doc.paystackReference, doc.paystack_reference, p.reference, doc.transactionReference, doc.reference);
  const reference = explicitRef || id;
  const bookingId = str(doc.bookingId, doc.booking_id, m.bookingId, m.booking_id, source === 'booking' ? id : '');
  const descriptor = [doc.sourceChannel, doc.source_channel, doc.source, doc.recordType, doc.orderType, m.sourceChannel, m.quickPayType].map(v => str(v).toLowerCase()).join(' ');
  const method = str(doc.paymentMethod, doc.payment_method, p.method, doc.paymentCollectionMode);
  const provider = str(doc.paymentProvider, doc.payment_provider, p.provider);
  const storeOnly = source === 'admin_manual' || source === 'cash' || source === 'pos' || doc.storeOnly === true || doc.excludedFromSedifexSettlement === true || /cash|offline|store_direct/.test(method.toLowerCase()) || /quick_pay_cash|manual_cash/.test(descriptor);
  const channel: PaymentChannel = source === 'admin_manual' ? 'manual' : source === 'booking' || bookingId || /booking|appointment/.test(descriptor) ? 'booking'
    : /quick[_ -]?pay/.test(descriptor) || m.quickPay === true ? 'quick_pay'
    : source === 'pos' ? 'pos' : storeOnly || /manual/.test(descriptor) ? 'manual'
    : /website|wordpress|client/.test(descriptor) ? 'website' : 'other';
  const amounts = recordAmounts(doc);
  const total = source === 'pos' ? num(doc.total, obj(doc.totals).total, amounts.total) : amounts.total;
  let state = paymentPresentation(doc);
  const explicitReceived = num(doc.amountReceived, doc.amount_received, p.amountReceived, p.amount_received, doc.amountPaid, doc.amount_paid, p.amountPaid, p.amount_paid, doc.confirmedAmount);
  if (source === 'pos') {
    const status = str(doc.status, doc.saleStatus, doc.paymentStatus).toLowerCase();
    if (doc.voided === true || doc.voidedAt || /void|cancel|refund/.test(status)) state = {state:'cancelled',label:'Voided / cancelled',tone:'danger'};
    else if (state.state === 'unknown' && explicitReceived !== null && total !== null && explicitReceived >= total) state = {state:'paid',label:'Recorded by store',tone:'success'};
  }
  const failed = ['failed','cancelled','refunded'].includes(state.state);
  const received = failed ? null : ['paid','partial'].includes(state.state) ? (source === 'pos' && total !== null && explicitReceived !== null ? Math.min(total, explicitReceived) : explicitReceived ?? amounts.received) : null;
  const outstanding = source === 'booking' ? (state.state === 'paid' ? 0 : num(doc.amountOutstanding, doc.amount_outstanding, p.amountOutstanding, total !== null && received !== null ? Math.max(0,total-received) : null)) : null;
  const evidence = source === 'admin_manual' ? 'Admin recorded · external receipt, not provider verified' : storeOnly || source === 'pos' ? 'Store recorded · not Paystack verification'
    : source === 'booking' ? 'Booking summary · may include multiple payments'
    : state.state === 'paid' && explicitRef && /paystack/i.test(provider) ? 'Paystack status recorded' : 'Payment record · not independently verified';
  const time = [doc.paymentUpdatedAt, doc.updatedAt, doc.updateTime, doc.createdAtServer, doc.createdAt, doc.createTime].map(millis).find(v=>v>0) || 0;
  return {id, recordedBy:str(doc.recordedBy), note:str(doc.note), receivedOn:str(doc.receivedOn), purpose:str(doc.purpose), key: path || source + ':' + id, source, storeId, storeName:str(doc.storeName,doc.merchantName), reference, explicitRef, bookingId, channel, method, provider, storeOnly,
    customer:str(c.name,doc.customerName,doc.name), contact:str(c.email,doc.customerEmail,c.phone,doc.customerPhone),
    item:str(doc.serviceName,doc.itemName,doc.productName,item.name,item.itemName),
    total,received,outstanding,currency:amounts.currency,state:state.state,status:state.label,tone:state.tone,evidence,time};
}
export type PaymentRow = ReturnType<typeof paymentRow>;
export function unifyPayments(inputs: PaymentInput[]): PaymentRow[] {
  const selected = new Map<string, PaymentRow>();
  const priority: Record<PaymentSource,number> = {checkout:1,orders:3,cash:4,booking:2,pos:2,admin_manual:5};
  for (const input of inputs) {
    const row = paymentRow(input);
    // Booking aggregates and POS receipts are not individual online payment attempts.
    // Never deduplicate across stores or based solely on a booking ID.
    const key = row.source === 'admin_manual' || row.source === 'booking' || row.source === 'pos' || !row.storeId || !row.explicitRef
      ? row.source + ':' + row.key
      : row.storeId + ':' + row.reference;
    const old = selected.get(key);
    if (!old || priority[row.source] > priority[old.source] || (priority[row.source] === priority[old.source] && row.time > old.time)) selected.set(key,row);
  }
  return [...selected.values()].sort((a,b)=>b.time-a.time);
}
