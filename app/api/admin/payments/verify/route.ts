import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { authorizeAdminRequest } from '@/lib/admin-api-auth';
import { adminFirestore } from '@/lib/firebase-admin';
import { PAYMENT_ROLES,safeId,verificationMatches } from '@/lib/admin-payment-tools';
import { paymentRow } from '@/lib/unified-payments';
export const runtime='nodejs';
const response=(message:string,status=400)=>NextResponse.json({message},{status});
export async function POST(req:Request){
  const session=await authorizeAdminRequest(req,{roles:PAYMENT_ROLES,scopes:['platform']});
  if(!session)return response('Not authorized',403);
  if(req.headers.get('origin')!==new URL(req.url).origin)return response('Invalid origin',403);
  let body:Record<string,unknown>;
  try{body=await req.json();if(!body||typeof body!=='object')return response('Invalid request');}catch{return response('Invalid request');}
  const id=safeId(body.id),source=body.source;
  if(!id||(source!=='orders'&&source!=='checkout'))return response('Select an online payment record.');
  const secret=process.env.PAYSTACK_SECRET_KEY?.trim();
  if(!secret)return response('Paystack verification is not configured on this admin deployment.',503);
  try {
    const db=adminFirestore();
    const snap=await db.collection(source==='orders'?'integrationOrders':'checkoutIntents').doc(id).get();
    if(!snap.exists)return response('Payment record not found.',404);
    const d=snap.data()||{},row=paymentRow({source,doc:{...d,id:snap.id}});
    if(!safeId(row.storeId)||!safeId(row.explicitRef)||row.storeOnly||row.provider.toLowerCase()!=='paystack')return response('This record is not eligible for Paystack verification.');
    // Verify the actual checkout charge, not the booking total or a display-derived amount.
    const amountMinor=Number(d.amountMinor??d.amount_minor);
    if(!Number.isSafeInteger(amountMinor)||amountMinor<=0)return response('Original checkout amount in minor units is missing; reconcile in Paystack dashboard.');
    const currency=typeof d.currency==='string'?d.currency.toUpperCase():'';
    if(!/^[A-Z]{3}$/.test(currency))return response('Original checkout currency missing.');
    const res=await fetch('https://api.paystack.co/transaction/verify/'+encodeURIComponent(row.explicitRef),{headers:{Authorization:'Bearer '+secret},cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(!res.ok)return response('Paystack could not verify this reference with the configured account.',502);
    const result=await res.json(),actual=result?.data;
    if(!result?.status||!actual)return response('Paystack returned no transaction evidence.',502);
    const matched=verificationMatches({reference:row.explicitRef,amountMinor,currency},actual);
    await db.collection('storeSettings').doc(row.storeId).collection('adminPaymentVerifications').add({reference:row.explicitRef,source,sourceId:id,expectedAmountMinor:amountMinor,expectedCurrency:currency,matched,providerStatus:String(actual.status||'unknown').slice(0,50),actor:session.email,createdAt:FieldValue.serverTimestamp()});
    return NextResponse.json({message:matched?'Paystack confirmed matching reference, amount and currency. No booking, payment or payout status was changed.':'Paystack response did not match a successful payment of the expected amount and currency. Reconcile before taking action.',matched});
  }catch{return response('Verification unavailable. No payment status was changed.',502);}
}
