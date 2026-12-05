import { createHash } from 'node:crypto';
export const PAYMENT_LEDGER = 'adminPaymentRecords';
export const PAYMENT_ROLES = ['super_admin','ops_admin'] as const;
export const PAYMENT_READ_ROLES = ['super_admin','ops_admin','support','analyst'] as const;
export function safeId(v:unknown) { return typeof v==='string' && /^[A-Za-z0-9._=-]{1,220}$/.test(v) && v!=='.' && v!=='..' ? v : ''; }
export function paymentEntryId(storeId:string,purpose:string,reference:string) { return createHash('sha256').update(JSON.stringify([storeId,purpose,reference.toLowerCase()])).digest('hex'); }
export function parseMinor(value:unknown) {
  if(typeof value!=='string'||!/^\d{1,9}(\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole,fraction='']=value.trim().split('.');
  const amount=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  return Number.isSafeInteger(amount)&&amount>0?amount:null;
}
export function csvCell(value:unknown) {
  const raw=String(value??'');
  // Prevent spreadsheet formula execution from customer-controlled fields.
  const safe=/^[\s]*[=+\-@]|^[\t\r\n]/.test(raw)?"'"+raw:raw;
  return '"'+safe.replaceAll('"','""')+'"';
}
export function verificationMatches(expected:{reference:string;amountMinor:number;currency:string},actual:{reference?:unknown;amount?:unknown;currency?:unknown;status?:unknown}) {
  return actual.reference===expected.reference && actual.amount===expected.amountMinor && actual.currency===expected.currency && actual.status==='success';
}
