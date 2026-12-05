import { createHash } from 'node:crypto';
type Doc = Record<string,unknown>;
export const record=(v:unknown):Doc=>v&&typeof v==='object'&&!Array.isArray(v)?v as Doc:{};
export const str=(v:unknown)=>typeof v==='string'?v.trim():'';
export const validCode=(v:unknown)=>/^ACCT_[A-Za-z0-9_]{1,120}$/.test(str(v));
export function codes(store:Doc,settings:Doc,dedicated:Doc){
  const result=[dedicated.subaccountCode,record(store.paymentRouting).paystackSubaccountCode,record(store.paymentRouting).subaccountCode,store.paystackSubaccountCode,store.paystack_subaccount_code,record(settings.paymentRouting).paystackSubaccountCode,record(settings.paymentRouting).subaccountCode,settings.paystackSubaccountCode,settings.paystack_subaccount_code].map(str).filter(Boolean);
  return [...new Set(result)];
}
export function restricted(store:Doc,settings:Doc,dedicated:Doc){
  return [store,settings,record(store.paymentRouting),record(settings.paymentRouting),dedicated].some(d=>d.active===false||['blocked','disabled','suspended','inactive','restricted'].includes(str(d.status).toLowerCase()));
}
export function legacySync(store:Doc){
  const r=record(store.paymentRouting);
  return Boolean([r.accountNumber,r.settlementAccountNumber,r.paymentNumber,store.settlementAccountNumber,store.accountNumber].some(v=>str(v)||typeof v==='number'));
}
export function providerMatches(data:Doc,storeId:string,code:string){
  let metadata=data.metadata;
  if(typeof metadata==='string'){try{metadata=JSON.parse(metadata);}catch{return false;}}
  const m=record(metadata);
  return data.subaccount_code===code&&data.active===true&&data.currency==='GHS'&&m.storeId===storeId&&m.platform==='sedifex';
}
export function fingerprint(store:Doc,settings:Doc,dedicated:Doc,versions:string[]){
  return createHash('sha256').update(JSON.stringify([codes(store,settings,dedicated),versions])).digest('hex');
}
export function maskedAccount(data:Doc){const v=String(data.account_number??'');return /^\d{4,30}$/.test(v)?v.slice(-4):null;}
