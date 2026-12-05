'use server';
import { redirect } from 'next/navigation';
import { FieldValue } from 'firebase-admin/firestore';
import { getAuthenticatedAdminSession } from '@/lib/admin-session-server';
import { adminFirestore } from '@/lib/firebase-admin';
import { PAYMENT_LEDGER, PAYMENT_ROLES, paymentEntryId, parseMinor, safeId } from '@/lib/admin-payment-tools';
const clean=(v:unknown,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
export async function recordManualPayment(form:FormData) {
  const session=await getAuthenticatedAdminSession();
  if(!session||session.scope!=='platform'||!PAYMENT_ROLES.some(r=>r===session.role)) redirect('/admin');
  const storeId=safeId(form.get('storeId')), reference=clean(form.get('reference'),120), purpose=clean(form.get('purpose'));
  const amountMinor=parseMinor(form.get('amount')), method=clean(form.get('method')), currency=clean(form.get('currency'));
  const customer=clean(form.get('customer')), note=clean(form.get('note'),500);
  const date=clean(form.get('receivedOn'),10);
  const validDate=/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date&&date<=new Date().toISOString().slice(0,10);
  const back=purpose==='subscription'?'/admin/subscriptions':'/admin/payments';
  if(!storeId||!reference||!amountMinor||!validDate||!['merchant','subscription'].includes(purpose)||!['cash','bank_transfer','mobile_money','other'].includes(method)||!['GHS','USD','EUR','GBP'].includes(currency)||!note||form.get('confirmed')!=='on') redirect(back+'?notice=invalid');
  let result='recorded';
  try {
    const db=adminFirestore();
    const store=db.collection('stores').doc(storeId);
    const settings=db.collection('storeSettings').doc(storeId);
    const entry=settings.collection(PAYMENT_LEDGER).doc(paymentEntryId(storeId,purpose,reference));
    await db.runTransaction(async tx=>{
      const [s,t,e]=await tx.getAll(store,settings,entry);
      if(!s.exists&&!t.exists){result='unknown_store';return;}
      if(e.exists){result='duplicate';return;}
      tx.create(entry,{storeId,purpose,reference,paymentReference:reference,amountMinor,amount:amountMinor/100,amountPaid:amountMinor/100,currency,paymentMethod:method,paymentStatus:'paid',paymentEvidence:'admin_reported',recordType:'admin_manual_payment',storeOnly:true,customerName:customer,itemName:purpose==='subscription'?'Sedifex subscription':'External payment',note,receivedOn:date,recordedBy:session.email,recordedByRole:session.role,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});
    });
  }catch{result='failed';}
  redirect(back+'?notice='+result+'&store='+encodeURIComponent(storeId));
}
